/**
 * Voice mode (语音对话) for DeepSeek Harness — macOS port.
 *
 * The input half of a voice conversation already exists in DSH: the shipped
 * `voice-input` bundle records the microphone and transcribes locally with
 * SenseVoice. This plugin adds the output half — the agent answering out loud.
 *
 * Two synthesisers are supported, tried in this order:
 *
 *   1. macOS `say`, which renders the selected system voice (Tingting on a
 *      Chinese system) or the system default voice to a temporary WAV through
 *      AVSpeechSynthesizer. `afplay` plays it when the page has not taken over
 *      playback for a live call.
 *   2. Piper, a local neural TTS, driven by a resident Python worker
 *      (`piper-worker.py`) so the voice loads once and each utterance is a
 *      forward pass. It is opt-in here: `DSH_VOICE_MAC_ENGINE=piper` makes it
 *      the primary engine, and it is used as the fallback when `say` fails.
 *
 * `/voice` turns spoken replies on, `/voice off` turns them off and cuts the
 * current utterance. The `speak` tool reads one short passage; a new call
 * interrupts the previous one. Mode state is derived from the `command/run`
 * events the commands service already logs, so resume and fork agree with what
 * the user last chose and no new session event type is introduced.
 *
 * Runtime imports are Node built-ins only: a bundle installed from a workspace
 * directory is linked rather than copied, and bare specifiers for
 * `@deepseek-ai/dsh-*` do not resolve from there.
 */

import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Services this plugin reads. Cordis refuses a property access on a service
 * that was not declared here; `commands` is optional and injected separately.
 */
export const inject = ['tools', 'systemPrompt']

/** The slash command that toggles the mode. */
const COMMAND_NAME = 'voice'

/** Longest passage one `speak` call accepts; spoken turns stay short. */
const MAX_CHARS = 1200

/** How long to wait for the Piper worker's `ready` line before giving up. */
const WORKER_START_TIMEOUT_MS = 20000

/** How long one synthesis request may take before it is treated as a failure. */
const WORKER_SYNTH_TIMEOUT_MS = 30000

/** Bundled worker script and the voice model it loads. */
const WORKER_SCRIPT = fileURLToPath(new URL('./piper-worker.py', import.meta.url))
const PIPER_MODEL = process.env.DSH_VOICE_PIPER_MODEL
  ?? join(homedir(), '.dsh', 'voice', 'piper', 'zh_CN-huayan-medium.onnx')

/** The system voice binaries used for rendering and playback. */
const SAY = '/usr/bin/say'
const AFPLAY = '/usr/bin/afplay'

/** The WAV sample format both `say` and the page's decoder understand. */
const SAY_FORMAT = 'LEI16@22050'

/** Voice this bundle asks for when a passage is Chinese, unless overridden. */
const MANDARIN_VOICES = Object.freeze(['Tingting', 'Li-mu', 'Yu-shu'])

/**
 * Voice forced on every passage through `DSH_VOICE_MAC_VOICE`. Only used when
 * the name is actually installed; an unknown name would silently fall back to
 * the system default.
 */
const VOICE_OVERRIDE = (process.env.DSH_VOICE_MAC_VOICE ?? '').trim()

/**
 * Engine preference:
 *   `auto`  — the macOS voice for the passage's language, then Piper, then the
 *             system default voice (the default).
 *   `piper` — Piper first, then the macOS system default voice.
 *   `say`   — the macOS voice only.
 */
const ENGINE_MODE = (() => {
  const raw = (process.env.DSH_VOICE_MAC_ENGINE ?? 'auto').trim().toLowerCase()
  return raw === 'piper' || raw === 'say' ? raw : 'auto'
})()

/**
 * Guidance injected while voice mode is on. Written for speech, not for print.
 */
const PROTOCOL = [
  '你正在「语音模式」下与用户对话。用户听着你的回复，不是在读屏幕。',
  '',
  '1. 用口语说话：短句、少术语、不用表格和长代码块。需要细节时先说结论，再问用户要不要看文字版。',
  '2. 每次回复结束前，调用 speak 工具朗读你希望用户「听到」的那一段——通常是 1-3 句关键结论，不是整段回复。',
  '3. 一次只推进一件事。说完一个判断就停下来，等用户回应，不要一口气铺开五个方向。',
  '4. 需要用户做选择时，把选项念出来（「一是……，二是……」），并给出你的推荐。',
  '',
  '用户要求「别念了」「安静」时，直接停止调用 speak，但继续正常回复。',
].join('\n')

/** Han characters, and kana that mark a passage as Japanese rather than Chinese. */
const HAS_HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const HAS_KANA = /[\u3040-\u30ff]/

/**
 * Whether a passage should be read with a Mandarin voice.
 *
 * Japanese mixes kanji with kana, so a passage containing kana keeps the
 * system default voice instead of picking a Mandarin reading.
 *
 * @param {string} text - cleaned prose.
 * @returns {boolean} true for Chinese (Han without kana).
 */
function prefersMandarin(text) {
  return HAS_HAN.test(text) && !HAS_KANA.test(text)
}

/**
 * Read the mode's first token from a logged `/voice` invocation.
 *
 * @param {unknown} raw - the command's raw argument string, if any.
 * @returns {string} the lower-cased first token, or an empty string.
 */
function firstToken(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  const [head] = trimmed.split(/\s+/)
  return head.toLowerCase()
}

/**
 * Turn formatted text into something worth listening to: Markdown that reads
 * fine on screen becomes noise when spoken.
 *
 * @param {string} raw - the text the model asked to speak.
 * @returns {string} plain prose, trimmed to {@link MAX_CHARS}.
 */
function toSpeech(raw) {
  let text = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*[#>*-]+[ \t]*/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS)}…`
  return text
}

/**
 * Parse `say -v '?'` output into installed voices.
 *
 * Each line is `Name<padding>locale<padding># sample`, and a name may contain
 * spaces ("Eddy (中文（中国大陆）)"), so the locale is matched from the end.
 *
 * @param {string} output - stdout of `say -v '?'`.
 * @returns {{ name: string, locale: string }[]} installed voices.
 */
function parseVoices(output) {
  const voices = []
  for (const line of output.split(/\r?\n/)) {
    const hash = line.indexOf('#')
    const head = (hash >= 0 ? line.slice(0, hash) : line).trimEnd()
    if (head === '') continue
    const match = head.match(/^(.*?)\s{2,}([a-z]{2,3}[-_][A-Za-z]{2,4})$/)
    if (match === null) continue
    voices.push({ name: match[1].trim(), locale: match[2] })
  }
  return voices
}

/**
 * Duration of a RIFF/WAVE file in seconds, or undefined when it cannot be
 * parsed. Used to catch a default voice that renders Chinese as silence.
 *
 * @param {string} file - absolute WAV path.
 * @returns {number | undefined} duration in seconds.
 */
function wavSeconds(file) {
  let buffer
  try { buffer = readFileSync(file) } catch { return undefined }
  if (buffer.length < 44) return undefined
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') return undefined
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') return undefined
  let byteRate
  let dataSize
  let offset = 12
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    if (id === 'fmt ' && offset + 20 <= buffer.length) {
      byteRate = buffer.readUInt32LE(offset + 16)
    } else if (id === 'data') {
      dataSize = Math.min(size, buffer.length - offset - 8)
      break
    }
    offset += 8 + size + (size % 2)
  }
  if (byteRate === undefined || byteRate === 0 || dataSize === undefined) return undefined
  return dataSize / byteRate
}

/**
 * Whether a voice answers to a name.
 *
 * macOS lists some voices with a localized suffix ("Samantha (英语（美国）)",
 * "Tingting (中文（中国大陆）)") while `say -v` and users still write the base
 * name. Match the full name or the base before a trailing "(…)".
 *
 * @param {{ name: string }} voice - an installed voice.
 * @param {string} wanted - the name from settings, env or the built-in list.
 * @returns {boolean} whether this voice is the wanted one.
 */
function voiceMatches(voice, wanted) {
  const target = wanted.toLowerCase()
  const name = voice.name.toLowerCase()
  if (name === target) return true
  return name.replace(/\s*\([^()]*\)\s*$/, '').trim() === target
}

/**
 * Register the mode, its prompt section, the `speak` tool, and `/voice`.
 *
 * @param {object} ctx - the plugin's Cordis context.
 */
export function apply(ctx) {
  /** Last mode decision per session, memoised against the log position. */
  const decisions = new WeakMap()

  /** Playback process currently audible. */
  let playing = undefined

  /** Resident Piper worker, once started. */
  let worker = undefined

  /** Why Piper is unusable, if it is. */
  let piperFault = existsSync(PIPER_MODEL) ? undefined : `voice model not found at ${PIPER_MODEL}`

  /** FIFO of synthesis requests awaiting their worker response line. */
  const waiting = []

  /** Monotonic counter for temp file names. */
  let utterance = 0

  // Last utterance, offered to the page so playback can run through an
  // AudioContext: Chromium's echo canceller only subtracts output it takes
  // from an AudioContext, not from an <audio> element or the system voice.
  const lastWav = join(tmpdir(), 'dsh-voice-last.wav')

  /** User tuning, read from ~/.dsh/voice/settings.json on every request. */
  const SETTINGS_FILE = join(homedir(), '.dsh', 'voice', 'settings.json')
  const SETTINGS_DEFAULTS = Object.freeze({
    /** Fixed `say` voice name; empty means "choose automatically". */
    voice: '',
    silenceMs: 1500,
    maxMs: 40000,
    bargeWindowMs: 1000,
    bargeActiveMs: 500,
    tailGuardMs: 300,
    speechRms: 0.012,
    silenceRms: 0.005,
    bargeFloor: 0.005,
  })
  const SETTINGS_RANGE = {
    silenceMs: [300, 5000],
    maxMs: [5000, 120000],
    bargeWindowMs: [300, 5000],
    bargeActiveMs: [100, 5000],
    tailGuardMs: [0, 3000],
    speechRms: [0.001, 0.2],
    silenceRms: [0.0005, 0.1],
    bargeFloor: [0.001, 0.2],
  }

  /**
   * Read the tuning file, keeping only known numeric fields inside range.
   *
   * @returns {object} effective settings.
   */
  function readSettings() {
    const settings = { ...SETTINGS_DEFAULTS }
    try {
      const saved = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'))
      for (const [key, [min, max]] of Object.entries(SETTINGS_RANGE)) {
        const value = saved?.[key]
        if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) {
          settings[key] = value
        }
      }
      if (typeof saved?.voice === 'string' && saved.voice.trim() !== '') {
        settings.voice = saved.voice.trim()
      }
    } catch { /* missing or malformed file keeps the defaults */ }
    return settings
  }

  /**
   * Revision of {@link lastWav}, bumped on every publish.
   *
   * The page uses it to tell "new reply" from "same audio as last turn". A byte
   * length cannot do that: two different sentences of the same length produce
   * the same size, and the page would go back to listening without speaking.
   */
  let audioRev = 0

  /** Distinguishes revisions across a plugin reload, where the counter restarts. */
  const audioRunId = Date.now().toString(36)

  // A previous run may have left an utterance behind; serving it as revision 0
  // would make the first turn of a new call play stale audio.
  try { rmSync(lastWav, { force: true }) } catch { /* best effort */ }

  function isOn(session) {
    const seq = session.seq
    const cached = decisions.get(session)
    if (cached !== undefined && cached.seq === seq) return cached.on

    let on = false
    for (const event of session.ownEvents()) {
      if (event.type !== 'command/run') continue
      if (event.data.name !== COMMAND_NAME) continue
      on = firstToken(event.data.args) !== 'off'
    }

    decisions.set(session, { seq, on })
    return on
  }

  function stopPlaying() {
    if (playing === undefined) return
    // `playing` is the entry wrapper, not the process: interruption must kill
    // the child, and doing it on the wrapper threw every earlier call.
    playing.child.kill()
    playing = undefined
  }

  function failWaiting(reason) {
    while (waiting.length > 0) {
      const entry = waiting.shift()
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
    }
  }

  /**
   * Start the resident Piper synthesiser once.
   *
   * @returns {Promise<object>} the worker handle.
   */
  function startWorker() {
    if (worker !== undefined) return Promise.resolve(worker)
    if (piperFault !== undefined) return Promise.reject(new Error(piperFault))

    const child = spawn(
      'uv',
      ['run', '--with', 'piper-tts', 'python', WORKER_SCRIPT,
        PIPER_MODEL, `${PIPER_MODEL}.json`],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    )

    const handle = { child }
    worker = handle

    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // A worker that never says "ready" must not keep a uv/python process
        // around while every speak falls back to the system voice with it
        // still attached.
        if (worker === handle) worker = undefined
        piperFault = 'the synthesiser did not become ready in time'
        handle.settleReady = undefined
        try { child.kill() } catch { /* already gone */ }
        failWaiting(piperFault)
        reject(new Error(piperFault))
      }, WORKER_START_TIMEOUT_MS)
      handle.settleReady = (error) => {
        clearTimeout(timer)
        if (error) reject(error)
        else resolve(handle)
      }
    })

    createInterface({ input: child.stdout }).on('line', (line) => {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (message.ready !== undefined) {
        if (message.ready) handle.settleReady?.(undefined)
        else handle.settleReady?.(new Error(message.error ?? 'the synthesiser failed to load'))
        return
      }
      const entry = waiting.shift()
      if (entry === undefined) return
      clearTimeout(entry.timer)
      if (message.ok) entry.resolve(message.ms ?? 0)
      else entry.reject(new Error(message.error ?? 'synthesis failed'))
    })

    child.on('error', (error) => {
      piperFault = `could not start the synthesiser: ${error.message}`
      if (worker === handle) worker = undefined
      handle.settleReady?.(new Error(piperFault))
      failWaiting(piperFault)
    })

    child.on('exit', () => {
      if (worker === handle) {
        worker = undefined
        piperFault = 'the synthesiser stopped unexpectedly'
      }
      handle.settleReady?.(new Error(piperFault ?? 'the synthesiser stopped unexpectedly'))
      failWaiting(piperFault ?? 'the synthesiser stopped unexpectedly')
    })

    child.stderr.on('data', () => { /* startup diagnostics are not user-facing */ })

    return ready
  }

  /**
   * Synthesise one passage to a temporary WAV through the resident worker.
   *
   * @param {string} text - cleaned prose.
   * @returns {Promise<string>} the WAV path.
   */
  async function synthesise(text) {
    const handle = await startWorker()
    const out = join(tmpdir(), `dsh-voice-${process.pid}-${utterance++}.wav`)
    await new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: undefined }
      // A timed-out request must leave the FIFO, or the next worker response
      // resolves it and every later request reads one response late.
      const drop = () => {
        const index = waiting.indexOf(entry)
        if (index >= 0) waiting.splice(index, 1)
        if (entry.timer !== undefined) clearTimeout(entry.timer)
      }
      entry.timer = setTimeout(() => {
        drop()
        reject(new Error('synthesis timed out'))
      }, WORKER_SYNTH_TIMEOUT_MS)
      waiting.push(entry)
      handle.child.stdin.write(`${JSON.stringify({ text, out })}\n`, 'utf8', (error) => {
        if (error) {
          drop()
          reject(error)
        }
      })
    })
    return out
  }

  /** Cached `say -v '?'` result, probed once per plugin lifetime. */
  let voiceProbe

  /** Whether an unusable voice override has already been reported. */
  let warnedUnknownVoice = false

  /**
   * List the installed macOS voices once.
   *
   * @returns {Promise<{ name: string, locale: string }[]>} installed voices;
   *   empty when they cannot be listed.
   */
  function macVoices() {
    if (voiceProbe !== undefined) return voiceProbe
    voiceProbe = new Promise((resolve) => {
      if (process.platform !== 'darwin') {
        resolve([])
        return
      }
      const child = spawn(SAY, ['-v', '?'], { stdio: ['ignore', 'pipe', 'ignore'] })
      let text = ''
      child.stdout.on('data', (chunk) => { text += chunk.toString() })
      child.on('error', () => resolve([]))
      child.on('exit', () => resolve(parseVoices(text)))
    })
    return voiceProbe
  }

  /**
   * Choose the macOS voice for one passage.
   *
   * Chinese passages prefer a Mandarin voice, since the system default may be
   * English; everything else uses the system default, which already matches
   * the user's language settings. Novelty voices are never chosen implicitly.
   *
   * @param {string} text - cleaned prose.
   * @returns {Promise<string | undefined>} an installed voice name, or
   *   undefined to let `say` use the system default.
   */
  async function voiceFor(text) {
    const voices = await macVoices()
    // A launch-time override wins; otherwise the voice chosen in settings.json
    // applies, so it can change without a restart.
    const settings = readSettings()
    const wanted = VOICE_OVERRIDE !== '' ? VOICE_OVERRIDE : settings.voice
    if (wanted !== '') {
      const match = voices.find(voice => voiceMatches(voice, wanted))
      if (match === undefined && !warnedUnknownVoice) {
        warnedUnknownVoice = true
        ctx.logger?.warn?.(
          'dsh-voice-mac: the configured voice %s is not installed; choosing automatically',
          wanted,
        )
      }
      return match?.name
    }
    if (!prefersMandarin(text)) return undefined
    // A downloaded Premium/Enhanced voice is the best local option, so it wins
    // over the compact built-in voices when one is installed.
    const premium = voices.find(voice => voice.locale === 'zh_CN'
      && /\((Premium|Enhanced)\)/i.test(voice.name))
    if (premium !== undefined) return premium.name
    for (const name of MANDARIN_VOICES) {
      const match = voices.find(voice => voiceMatches(voice, name))
      if (match !== undefined) return match.name
    }
    return undefined
  }

  /**
   * Render one passage to a WAV file with the macOS system voice.
   *
   * The text goes to stdin, never into the argument list, so user content
   * cannot reach a shell or be read as an option.
   *
   * @param {string} text - cleaned prose.
   * @param {string | undefined} voice - installed voice name, or undefined.
   * @returns {Promise<string>} the WAV path.
   */
  async function sayToFile(text, voice) {
    const out = join(tmpdir(), `dsh-voice-${process.pid}-${utterance++}.wav`)
    await new Promise((resolve, reject) => {
      const args = []
      if (voice !== undefined) args.push('-v', voice)
      args.push('-o', out, `--data-format=${SAY_FORMAT}`)
      const child = spawn(SAY, args, { stdio: ['pipe', 'ignore', 'pipe'] })
      let stderr = ''
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 4096) stderr += chunk.toString()
      })
      child.on('error', reject)
      child.on('exit', (code) => {
        if (code === 0 && existsSync(out)) resolve()
        else reject(new Error(stderr.trim() || `speech synthesis exited with ${code}`))
      })
      child.stdin.on('error', () => { /* the process may exit before the write lands */ })
      child.stdin.end(text, 'utf8')
    })
    return out
  }

  /**
   * Play a WAV file. Resolves as soon as playback starts, not when it ends.
   *
   * @param {string} file - absolute WAV path.
   * @returns {boolean} whether a player was started.
   */
  function playWav(file) {
    // While a voice call is live the page owns playback, so it can be stopped
    // mid-sentence; otherwise the host speaker stays the only output.
    if (callActive) {
      // A host player started before the call took over would talk under the
      // page's AudioContext, outside the echo reference it cancels against.
      stopPlaying()
      // The page fetches its own copy from /voice/utterance, so the rendered
      // file is no longer needed.
      try { rmSync(file, { force: true }) } catch { /* best effort */ }
      return true
    }
    stopPlaying()
    const child = spawn(AFPLAY, [file], { stdio: 'ignore' })
    const entry = { child }
    playing = entry
    const done = () => {
      if (playing === entry) playing = undefined
      try { rmSync(file, { force: true }) } catch { /* best effort */ }
    }
    child.on('error', done)
    child.on('exit', done)
    return true
  }

  /**
   * Publish one rendered utterance for the page and give it a new revision.
   *
   * @param {string} file - freshly rendered WAV.
   */
  function publishWav(file) {
    try {
      // The page fetches /voice/utterance concurrently; an in-place write can
      // be read half-finished and logged as a decode failure. Publish by
      // rename so a reader sees either the old file or the complete new one.
      const tmp = `${lastWav}.tmp`
      writeFileSync(tmp, readFileSync(file))
      renameSync(tmp, lastWav)
      audioRev += 1
    } catch { /* page playback is optional */ }
  }

  /**
   * Render one utterance with the system voice, then play it.
   *
   * @param {string} text - cleaned prose.
   * @param {string | undefined} voice - installed voice name, or undefined.
   * @returns {Promise<boolean>} whether playback started.
   */
  async function speakWithSay(text, voice) {
    const file = await sayToFile(text, voice)
    // An English system voice asked to read Chinese exits 0 and writes a few
    // milliseconds of silence. Speaking that as a reply would leave the call
    // looping with no sound and no explanation, so treat it as a failure and
    // let Piper take over (or report an actionable reason).
    const seconds = wavSeconds(file)
    if (prefersMandarin(text) && seconds !== undefined && seconds < 0.15) {
      try { rmSync(file, { force: true }) } catch { /* best effort */ }
      throw new Error(
        'the selected voice rendered Chinese as silence; install a Mandarin voice (Tingting) '
        + 'under System Settings > Accessibility > Spoken Content > System Voice, '
        + 'or choose one with DSH_VOICE_MAC_VOICE',
      )
    }
    publishWav(file)
    playWav(file)
    return true
  }

  /**
   * Speak one passage, choosing an engine in the documented order.
   *
   * @param {string} text - cleaned prose.
   * @returns {Promise<object>} the tool result.
   */
  async function speak(text) {
    if (text === '') {
      return { ok: false, characters: 0, reason: 'nothing to speak after stripping formatting' }
    }

    if (process.platform !== 'darwin' && ENGINE_MODE !== 'piper') {
      return { ok: false, characters: 0, reason: 'the macOS system voice is only available on darwin' }
    }

    let sayTried = false
    let sayFault
    if (ENGINE_MODE !== 'piper') {
      sayTried = true
      try {
        const voice = await voiceFor(text)
        await speakWithSay(text, voice)
        return {
          ok: true,
          characters: text.length,
          engine: voice === undefined ? 'say' : `say:${voice}`,
        }
      } catch (error) {
        sayFault = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.('dsh-voice-mac: the system voice failed, trying Piper: %s', sayFault)
      }
    }

    // `say` mode is exactly that; `auto` and `piper` may reach for the worker.
    if (ENGINE_MODE !== 'say' && piperFault === undefined) {
      try {
        const file = await synthesise(text)
        publishWav(file)
        playWav(file)
        return { ok: true, characters: text.length, engine: 'piper' }
      } catch (error) {
        piperFault = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.('dsh-voice-mac: piper unavailable: %s', piperFault)
      }
    }

    if (sayTried) {
      return {
        ok: false,
        characters: 0,
        reason: ENGINE_MODE === 'say'
          ? (sayFault ?? 'the macOS system voice failed')
          : [sayFault, piperFault].filter(part => part !== undefined).join('; '),
      }
    }

    // ENGINE_MODE === 'piper' and Piper is unusable: fall back to the best
    // macOS voice for the passage so the user still hears the reply.
    try {
      const voice = await voiceFor(text)
      await speakWithSay(text, voice)
      return {
        ok: true,
        characters: text.length,
        engine: voice === undefined ? 'say' : `say:${voice}`,
      }
    } catch (error) {
      return {
        ok: false,
        characters: 0,
        reason: error instanceof Error ? error.message : String(error),
      }
    }
  }

  ctx.effect(() => () => {
    stopPlaying()
    if (worker !== undefined) worker.child.kill()
    worker = undefined
  })

  ctx.systemPrompt.section({
    name: 'voice:protocol',
    order: 46,
    text: (context) => {
      // DSH 0.3 passes the Session on AssembleContext; 0.2.2 exposed it through
      // context.agent. Accept both so one file serves either release.
      const session = context.session ?? context.agent?.session
      if (session === undefined) return ''
      return isOn(session) ? PROTOCOL : ''
    },
  })

  ctx.tools.register({
    name: 'speak',
    description:
      'Say one passage out loud on the user\'s machine with the macOS system voice. '
      + 'Use it in voice mode at the end of a reply, with the 1-3 sentences the user '
      + 'should hear rather than the whole message. '
      + 'Calling it again interrupts the previous utterance; formatting is stripped before speaking.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Plain prose to read aloud. Keep it short; markdown, links and code fences are removed.',
        },
      },
      required: ['text'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          characters: { type: 'number' },
          engine: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['ok', 'characters'],
      },
      render: (_args, result) => [{
        type: 'text',
        text: result.ok
          ? `Speaking ${result.characters} characters (${result.engine ?? 'unknown engine'}).`
          : `Not spoken: ${result.reason ?? 'unknown reason'}.`,
      }],
    },
    execute: async (args) => {
      const text = typeof args.text === 'string' ? toSpeech(args.text) : ''
      return speak(text)
    },
    presentCall: (args) => ({
      card: 'generic',
      title: '🔊 朗读',
      kind: 'other',
      content: [{ type: 'text', text: toSpeech(String(args.text ?? '')).slice(0, 200) }],
    }),
  })

  /** Whether the page has taken over playback for a live voice call. */
  let callActive = false

  /**
   * Read a request body with a small cap.
   *
   * @param {import('node:http').IncomingMessage} request - the request.
   * @returns {Promise<string>} the body text, empty on failure.
   */
  function readBody(request) {
    return new Promise((resolve) => {
      let text = ''
      request.setEncoding('utf8')
      request.on('data', (chunk) => {
        if (text.length < 8192) text += chunk
      })
      request.on('end', () => resolve(text))
      request.on('error', () => resolve(''))
    })
  }

  ctx.inject(['webServer'], (scope) => {
    /** Playback ownership diagnostics, exposed so a live call can be audited. */
    const playback = { requests: 0, last: '' }

    // A route `resource` only ever answers GET and HEAD; every other method is
    // answered 405 without its body being read. The page's POST never reached
    // this plugin, so `callActive` stayed false and the host played each reply
    // itself while the page played the same WAV through an AudioContext — two
    // overlapping voices, with the host's output outside the echo canceller's
    // reference. A raw node:http handler owns every method and closes that gap.
    //
    // Both registrations are effects: disabling and re-enabling this bundle
    // disposes them, so the same paths can be registered again.
    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: '/voice/playback',
      handler: async (request, response) => {
        playback.requests += 1
        playback.last = new Date().toISOString()
        let requested
        if (request.method === 'POST') {
          try {
            const body = JSON.parse(await readBody(request))
            if (body !== null && typeof body === 'object' && typeof body.on === 'boolean') {
              requested = body.on
            }
          } catch { /* a malformed body leaves the state unchanged */ }
        } else {
          // GET /voice/playback?on=1|0 is what the page uses now: a keepalive
          // request needs no body and survives a pagehide.
          const url = new URL(request.url ?? '/', 'http://voice.invalid')
          const flag = url.searchParams.get('on')
          if (flag === '1' || flag === 'true') requested = true
          else if (flag === '0' || flag === 'false') requested = false
        }
        // A page taking over must not leave a host player talking under the
        // call's echo reference.
        if (requested === true && !callActive) stopPlaying()
        if (requested !== undefined) callActive = requested
        response.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(JSON.stringify({ callActive, requests: playback.requests, last: playback.last }))
      },
    }))

    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: '/voice/utterance',
      resource: async () => {
        try {
          const bytes = readFileSync(lastWav)
          return new Response(bytes, {
            headers: {
              'content-type': 'audio/wav',
              'cache-control': 'no-store',
              'x-voice-rev': `${audioRunId}-${audioRev}`,
            },
          })
        } catch {
          return new Response('no audio yet', { status: 404 })
        }
      },
    }))

    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: '/voice/settings',
      resource: async () => Response.json(readSettings()),
    }))
  })

  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.effect(() => commandCtx.commands.register({
      definitionId: '@local/dsh-voice-mac',
      name: COMMAND_NAME,
      description: '开启或关闭语音模式：智能体用 macOS 系统音色把关键结论念给你听',
      input: { hint: '[off]', attachments: false },
      handler: ({ rawInput }) => {
        const message = rawInput.trim()
        if (message === 'off') {
          stopPlaying()
          return { kind: 'success', text: '语音模式已关闭。' }
        }
        return {
          kind: 'success',
          text: ENGINE_MODE === 'piper'
            ? '语音模式已开启：Piper 本地神经语音，不可用时退回 macOS 系统音色。点输入框旁的「通话」开始免按键对话；输入 /voice off 关闭。'
            : '语音模式已开启：用 macOS 系统音色朗读。点输入框旁的「通话」开始免按键对话；输入 /voice off 关闭。',
        }
      },
    }))
  })
}
