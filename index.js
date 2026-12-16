/**
 * Voice mode (语音对话) for DeepSeek Harness.
 *
 * The input half of a voice conversation already exists in DSH: the shipped
 * `voice-input` bundle records the microphone and transcribes locally with
 * SenseVoice. This plugin adds the output half — the agent answering out loud.
 *
 * Two synthesisers are supported, tried in this order:
 *
 *   1. Piper, a local neural TTS, driven by a resident Python worker
 *      (`piper-worker.py`) so the voice loads once and each utterance is a
 *      forward pass. Measured on this machine: 313 ms to load, 46-129 ms per
 *      sentence, fully offline.
 *   2. Windows System.Speech, used when Piper is unavailable. Instant, but
 *      audibly robotic.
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

/**
 * Preferred SAPI5 voice. The NaturalVoiceSAPIAdapter registers downloaded
 * Windows natural voices as local SAPI5 engines; Xiaoxiao is the one this
 * bundle looks for. `DSH_VOICE_SAPI_VOICE` overrides the choice.
 */
const PREMIUM_VOICE = process.env.DSH_VOICE_SAPI_VOICE ?? 'Microsoft Xiaoxiao'

/**
 * Build the System.Speech program for one utterance.
 *
 * @param {string | undefined} voice - voice to select, when it is installed.
 * @returns {string} the PowerShell program.
 */
function sapiScript(voice) {
  const select = voice === undefined
    ? ''
    : `$wanted = '${voice.replace(/'/g, "''")}'\n`
      + '$names = @($synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name })\n'
      + 'if ($names -contains $wanted) { $synth.SelectVoice($wanted) }\n'
  return [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Speech',
    '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    select.trim(),
    '$synth.Rate = 0',
    '$text = [Console]::In.ReadToEnd()',
    'if ($text.Trim().Length -gt 0) { $synth.Speak($text) }',
  ].filter(line => line !== '').join('\n')
}

/**
 * Build the System.Speech program that writes one utterance to a WAV file
 * instead of playing it, so the page can play it through an AudioContext.
 *
 * @param {string | undefined} voice - voice to select, when it is installed.
 * @param {string} out - absolute output path.
 * @returns {string} the PowerShell program.
 */
function sapiWaveScript(voice, out) {
  const select = voice === undefined
    ? ''
    : `$wanted = '${voice.replace(/'/g, "''")}'\n`
      + '$names = @($synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name })\n'
      + 'if ($names -contains $wanted) { $synth.SelectVoice($wanted) }\n'
  return [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Speech',
    '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    select.trim(),
    '$synth.Rate = 0',
    '$text = [Console]::In.ReadToEnd()',
    `$synth.SetOutputToWaveFile('${out.replace(/'/g, "''")}')`,
    'if ($text.Trim().Length -gt 0) { $synth.Speak($text) }',
    '$synth.Dispose()',
  ].filter(line => line !== '').join('\n')
}
const SAPI_LIST_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName System.Speech',
  '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }',
].join('\n')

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
   * Start the resident synthesiser once.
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
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
    )

    const handle = { child }
    worker = handle

    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // A worker that never says "ready" must not keep a uv/python process
        // around while every speak falls back to SAPI with it still attached.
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
      return true
    }
    stopPlaying()
    const escaped = file.replace(/'/g, "''")
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command',
        `$ErrorActionPreference='Stop'; $p = New-Object Media.SoundPlayer '${escaped}'; $p.PlaySync()`],
      { stdio: 'ignore', windowsHide: true },
    )
    const entry = { child }
    playing = entry
    child.on('error', () => { if (playing === entry) playing = undefined })
    child.on('exit', () => { if (playing === entry) playing = undefined })
    return true
  }

  /** Cached SAPI5 voice names, probed once per plugin lifetime. */
  let sapiProbe

  /**
   * List the SAPI5 voices once, so the engine can prefer a natural one.
   *
   * @returns {Promise<string[]>} installed voice names; empty when unknown.
   */
  function sapiVoices() {
    if (sapiProbe !== undefined) return sapiProbe
    sapiProbe = new Promise((resolve) => {
      if (process.platform !== 'win32') {
        resolve([])
        return
      }
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', SAPI_LIST_SCRIPT],
        { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
      )
      let text = ''
      child.stdout.on('data', (chunk) => { text += chunk.toString() })
      child.on('error', () => resolve([]))
      child.on('exit', () => {
        resolve(text.split(/\r?\n/).map(line => line.trim()).filter(line => line !== ''))
      })
    })
    return sapiProbe
  }

  /**
   * Speak through System.Speech: one process reads the text on stdin.
   *
   * @param {string} text - cleaned prose.
   * @param {string | undefined} voice - voice to select, when it is installed.
   * @returns {boolean} whether a process was started.
   */
  /**
   * Render one utterance to a WAV file with System.Speech.
   *
   * @param {string} text - cleaned prose.
   * @param {string | undefined} voice - voice to select, when installed.
   * @returns {Promise<string>} the WAV path.
   */
  async function sapiToFile(text, voice) {
    const out = join(tmpdir(), `dsh-voice-${process.pid}-${utterance++}.wav`)
    await new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', sapiWaveScript(voice, out)],
        { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true },
      )
      child.on('error', reject)
      child.on('exit', (code) => {
        if (code === 0) resolve()
        else reject(new Error(`speech synthesis exited with ${code}`))
      })
      child.stdin.on('error', () => { /* the process may exit before the write lands */ })
      child.stdin.end(text, 'utf8')
    })
    return out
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
   * Play a WAV by rendering it first. Returns as soon as playback starts.
   *
   * @param {string} text - cleaned prose.
   * @param {string | undefined} voice - voice to select, when installed.
   * @returns {Promise<boolean>} whether playback started.
   */
  async function speakWithSapi(text, voice) {
    const file = await sapiToFile(text, voice)
    publishWav(file)
    playWav(file)
    return true
  }

  async function speak(text) {
    if (text === '') {
      return { ok: false, characters: 0, reason: 'nothing to speak after stripping formatting' }
    }

    // A downloaded Windows natural voice sounds better than anything local
    // else here, so it wins whenever the adapter has registered one.
    const voices = await sapiVoices()
    if (voices.includes(PREMIUM_VOICE)) {
      try {
        await speakWithSapi(text, PREMIUM_VOICE)
        return { ok: true, characters: text.length, engine: PREMIUM_VOICE }
      } catch (error) {
        ctx.logger?.warn?.('dsh-voice: the natural voice failed, falling back: %s', error)
      }
    }

    if (piperFault === undefined) {
      try {
        const file = await synthesise(text)
        publishWav(file)
        playWav(file)
        return { ok: true, characters: text.length, engine: 'piper' }
      } catch (error) {
        piperFault = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.('dsh-voice: piper unavailable, falling back to the system voice: %s', piperFault)
      }
    }

    if (process.platform !== 'win32') {
      return { ok: false, characters: 0, reason: piperFault ?? 'speech synthesis is only wired for Windows' }
    }
    try {
      await speakWithSapi(text, undefined)
      return { ok: true, characters: text.length, engine: 'system' }
    } catch (error) {
      return { ok: false, characters: 0, reason: error instanceof Error ? error.message : String(error) }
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
      'Say one passage out loud on the user\'s machine. Use it in voice mode at the end of a reply, '
      + 'with the 1-3 sentences the user should hear rather than the whole message. '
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
        if (requested !== undefined) callActive = requested
        response.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(JSON.stringify({ callActive }))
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
      definitionId: '@local/dsh-voice',
      name: COMMAND_NAME,
      description: '开启或关闭语音模式：智能体把关键结论念给你听',
      input: { hint: '[off]', attachments: false },
      handler: ({ rawInput }) => {
        const message = rawInput.trim()
        if (message === 'off') {
          stopPlaying()
          return { kind: 'success', text: '语音模式已关闭。' }
        }
        return {
          kind: 'success',
          text: piperFault === undefined
            ? '语音模式已开启：本地神经语音朗读。输入 /voice off 关闭。'
            : `语音模式已开启，但本地语音不可用（${piperFault}），退回系统音色。`,
        }
      },
    }))
  })
}
