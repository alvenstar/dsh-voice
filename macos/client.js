/**
 * Hands-free voice capture for the DeepSeek Harness composer.
 *
 * The host half of this bundle speaks; this half listens. It implements the
 * "voice discussion" loop: press 通话, talk, pause, and the transcript is sent
 * for you. When the turn finishes the composer unlocks and capture re-arms, so
 * a conversation continues without touching the keyboard.
 *
 * Deliberately dependency-free: the module table provides React, the speech
 * Remote is reached through `ctx.remote.speech` (mounted by the shipped voice
 * input bundle), and capture uses the browser's own MediaRecorder plus an
 * OfflineAudioContext resample to the 16 kHz PCM16 WAV the host validates.
 *
 * No JSX: this file is loaded as-is by the browser module loader, so elements
 * are built with React.createElement.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-voice-mac',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Samples per analysis frame for the silence detector. */
    const FFT_SIZE = 512
    /** RMS above this counts as speech. */
    const SPEECH_RMS = 0.012
    /** RMS below this counts as silence. */
    const SILENCE_RMS = 0.005
    /** How long silence must last before the utterance is considered finished.
     * Short thinking pauses (a few hundred ms) must not submit the sentence
     * before the user has finished it. */
    const SILENCE_MS = 1500
    /** Hard cap for one utterance; the host rejects recordings above 120 s. */
    const MAX_MS = 40000
    /** How often the level is sampled. */
    const TICK_MS = 100
    /** Sliding window in which speech energy is accumulated. */
    const BARGE_WINDOW_MS = 1000
    /** Total time above threshold inside that window before playback is cut.
     * A cough is a short burst and cannot fill it; real speech can, even with
     * the small dips between syllables. */
    const BARGE_ACTIVE_MS = 500
    /** Levels kept to estimate the echo/noise floor while the reply plays (2 s). */
    const ECHO_WINDOW = 20
    /** Warm-up after a reply ends, so its tail cannot trip the silence detector. */
    const TAIL_GUARD_MS = 300
    /** Development tools (diagnostic journal and echo probe). Hidden in normal
     * use; set true to bring the buttons back. */
    const SHOW_DEBUG_UI = false
    /** A transcription that never answers must not strand the call in "转写中". */
    const TRANSCRIBE_TIMEOUT_MS = 30000

    /**
     * Defaults for the tuning values served by `GET /voice/settings`.
     * A `~/.dsh/voice/settings.json` file overrides them per machine.
     */
    const SETTINGS_DEFAULTS = {
      silenceMs: SILENCE_MS,
      maxMs: MAX_MS,
      bargeWindowMs: BARGE_WINDOW_MS,
      bargeActiveMs: BARGE_ACTIVE_MS,
      tailGuardMs: TAIL_GUARD_MS,
      speechRms: SPEECH_RMS,
      silenceRms: SILENCE_RMS,
      bargeFloor: 0.005,
    }

    /**
     * Collect one microphone recording as 16 kHz mono PCM16 WAV bytes.
     * Mirrors the shipped voice-input pipeline: MediaRecorder for capture, then
     * decode and resample offline so the host receives its canonical format.
     */
    class Capture {
      constructor(maxMs = MAX_MS) {
        /** Per-utterance cap, from the user's tuning settings. */
        this.maxMs = maxMs
        this.stream = undefined
        this.recorder = undefined
        this.context = undefined
        this.analyser = undefined
        this.samples = new Float32Array(FFT_SIZE)
        this.chunks = []
        /** Set by dispose: an `open()` that resumes later must release what it
         * was granted instead of installing it on a dead call. */
        this.disposed = false
        /** Loudest frame seen since the stream opened; the number to look at
         * when a threshold never fires. */
        this.peak = 0
        /** Called once if the granted device goes away (unplugged, default
         * device switch); the call cannot keep listening on a dead track. */
        this.onLost = undefined
        /** One line describing the input actually granted, for the journal. */
        this.description = undefined
      }

      async open() {
        // One stream per call, opened once: reopening for every utterance is
        // what made the interrupt path depend on a second getUserMedia grant.
        if (this.stream !== undefined) return
        if (this.disposed) throw new Error('通话已结束')
        const devices = navigator.mediaDevices
        if (!devices) throw new Error('拿不到麦克风：这个界面没有 navigator.mediaDevices')
        if (window.isSecureContext === false) {
          throw new Error('页面不是安全上下文：只有 https 或 127.0.0.1 允许开麦')
        }
        const stream = await devices.getUserMedia({
          audio: {
            echoCancellation: { exact: true },
            // Chrome accepts this Chromium extension; 'system' asks for the
            // OS-level canceller instead of the in-browser one, which is the
            // closest a page can get to what a native client uses.
            echoCancellationType: 'system',
            noiseSuppression: true,
            autoGainControl: true,
            sampleRate: { ideal: 48000 },
          },
          video: false,
        })
        // Hanging up while the permission prompt was open must not leave a hot
        // microphone behind.
        if (this.disposed) {
          stream.getTracks().forEach((track) => track.stop())
          throw new Error('通话已结束')
        }
        this.stream = stream
        const [track] = stream.getAudioTracks()
        track?.addEventListener?.('ended', () => { this.onLost?.() })
        const settings = track !== undefined && typeof track.getSettings === 'function'
          ? track.getSettings()
          : {}
        // What the browser actually granted, not what was requested: a denied
        // constraint or a fallback device shows up here.
        this.description = [
          track?.label || '默认麦克风',
          `回声消除${settings.echoCancellation ? '开' : '关'}`,
          `降噪${settings.noiseSuppression ? '开' : '关'}`,
          `增益${settings.autoGainControl ? '开' : '关'}`,
          `${Math.round((settings.sampleRate ?? 0) / 100) / 10} kHz`,
        ].join(' · ')
        this.context = new AudioContext()
        this.analyser = this.context.createAnalyser()
        this.analyser.fftSize = FFT_SIZE
        this.context.createMediaStreamSource(this.stream).connect(this.analyser)
      }

      begin(keepPeak = false) {
        // A second arm must not leave the previous recorder pushing into the
        // new utterance's chunk list.
        if (this.recorder !== undefined && this.recorder.state !== 'inactive') {
          this.recorder.ondataavailable = null
          try { this.recorder.stop() } catch { /* already stopping */ }
        }
        this.recorder = undefined
        // The stream outlives each recording, so the buffers are per utterance.
        this.chunks = []
        // The barge-in pre-roll starts mid-playback and wants the peak that
        // covers the whole reply, not just the confirmed part.
        if (!keepPeak) this.peak = 0
        this.recorder = new MediaRecorder(this.stream)
        this.recorder.ondataavailable = (event) => {
          if (event.data.size > 0) this.chunks.push(event.data)
        }
        this.recorder.start()
      }

      /** Forget the loudest frame, so a reading covers this playback only. */
      resetPeak() {
        this.peak = 0
      }

      /**
       * Throw away an in-progress recording without decoding it.
       *
       * Used by the barge-in pre-roll: recording starts on the first loud
       * frame, and when the activity turns out to be a cough the recorder is
       * dropped and playback simply continues.
       */
      cancel() {
        const recorder = this.recorder
        this.recorder = undefined
        this.chunks = []
        if (recorder !== undefined && recorder.state !== 'inactive') {
          recorder.ondataavailable = null
          try { recorder.stop() } catch { /* already stopping */ }
        }
      }

      /** @returns {number} current RMS level, 0 outside capture. */
      amplitude() {
        if (!this.analyser) return 0
        this.analyser.getFloatTimeDomainData(this.samples)
        let sum = 0
        for (const sample of this.samples) sum += sample * sample
        return Math.sqrt(sum / this.samples.length)
      }

      /** @returns {Promise<Uint8Array>} WAV bytes. */
      async stop() {
        const recorder = this.recorder
        const context = this.context
        if (!recorder || recorder.state !== 'recording') {
          this.recorder = undefined
          throw new Error('没有录到声音')
        }
        try {
          await new Promise((resolve, reject) => {
            // A recorder that never fires `stop` would leave the call in
            // "转写中" forever; the timeout is the only way back.
            const timer = setTimeout(() => {
              // A recorder that ignores `stop()` must not keep its handler
              // alive for the next utterance.
              recorder.ondataavailable = null
              try { recorder.stop() } catch { /* already stopping */ }
              reject(new Error('录音器没有停下来'))
            }, 5000)
            recorder.onstop = () => { clearTimeout(timer); resolve() }
            recorder.onerror = () => { clearTimeout(timer); reject(new Error('录音中断')) }
            try { recorder.stop() } catch (error) { clearTimeout(timer); reject(error) }
          })
        } finally {
          if (this.recorder === recorder) this.recorder = undefined
        }
        const blob = new Blob(this.chunks, { type: recorder.mimeType })
        this.chunks = []
        if (blob.size === 0) throw new Error('没有录到声音')
        if (context === undefined) throw new Error('麦克风已关闭')
        const decoded = await context.decodeAudioData(await blob.arrayBuffer())
        const frames = Math.max(1, Math.floor(Math.min(decoded.duration, this.maxMs / 1000) * 16000))
        const offline = new OfflineAudioContext(1, frames, 16000)
        const source = offline.createBufferSource()
        source.buffer = decoded
        source.connect(offline.destination)
        source.start()
        const rendered = await offline.startRendering()
        return encodeWav(rendered.getChannelData(0))
      }

      async dispose() {
        // Never rejects: every caller is a fire-and-forget cleanup.
        this.disposed = true
        try {
          if (this.recorder !== undefined) this.recorder.ondataavailable = null
          if (this.recorder !== undefined && this.recorder.state !== 'inactive') this.recorder.stop()
        } catch { /* the stream teardown below still ends it */ }
        this.recorder = undefined
        try {
          if (this.stream) this.stream.getTracks().forEach((track) => track.stop())
        } catch { /* already stopped */ }
        this.stream = undefined
        const context = this.context
        this.context = undefined
        this.analyser = undefined
        this.chunks = []
        if (context && context.state !== 'closed') await context.close().catch(() => {})
      }
    }

    /**
     * Encode mono float samples as the PCM16 WAV the host validates.
     * @param {Float32Array} samples - 16 kHz mono samples.
     * @returns {Uint8Array} complete WAV file bytes.
     */
    function encodeWav(samples) {
      const bytes = new Uint8Array(44 + samples.length * 2)
      const view = new DataView(bytes.buffer)
      const text = (at, value) => {
        for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i)
      }
      text(0, 'RIFF')
      view.setUint32(4, bytes.length - 8, true)
      text(8, 'WAVE')
      text(12, 'fmt ')
      view.setUint32(16, 16, true)
      view.setUint16(20, 1, true)
      view.setUint16(22, 1, true)
      view.setUint32(24, 16000, true)
      view.setUint32(28, 32000, true)
      view.setUint16(32, 2, true)
      view.setUint16(34, 16, true)
      text(36, 'data')
      view.setUint32(40, samples.length * 2, true)
      for (let i = 0; i < samples.length; i++) {
        const value = Math.max(-1, Math.min(1, samples[i]))
        view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
      }
      return bytes
    }

    /**
     * Base64 for the JSON Remote carrier.
     * @param {Uint8Array} bytes - complete recording.
     * @returns {string} base64 without a data URL prefix.
     */
    function toBase64(bytes) {
      let text = ''
      for (let i = 0; i < bytes.length; i += 8192) {
        text += String.fromCharCode(...bytes.subarray(i, i + 8192))
      }
      return btoa(text)
    }

    /**
     * Join two fragments of one sentence: Chinese needs no separator, two
     * Latin words need one space.
     *
     * @param {string} left - text before the pause.
     * @param {string} right - text after the pause.
     * @returns {string} the combined sentence.
     */
    function joinSpoken(left, right) {
      const a = left.trim()
      const b = right.trim()
      if (a === '') return b
      if (b === '') return a
      const space = /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) ? ' ' : ''
      return `${a}${space}${b}`
    }

    /**
     * Whether a transcript is long enough to be a real interruption rather
     * than a noise burst transcribed as a word ("The", "嗯").
     *
     * @param {string} text - transcription result.
     * @returns {boolean} true when it should count as speech.
     */
    function isMeaningfulTranscript(text) {
      const value = text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
      if (value === '') return false
      // A cough or a hum can come back as kana or another script; this plugin's
      // voice UI is Chinese/English, so a transcript without Han or Latin is noise.
      if (!/[\u4e00-\u9fffA-Za-z0-9]/.test(value)) return false
      // A cough can come back as a mix of kana and a Han character ("は看");
      // kana or Hangul anywhere means this is not a Chinese/English command.
      if (/[\u3040-\u30ff\uac00-\ud7af]/.test(value)) return false
      // Repeats of one character ("嗯嗯", "哼哼", "啊啊") are a cough, a hum or a
      // laugh, not a turn.
      if (/^([\p{L}\p{N}])\1+$/u.test(value)) return false
      // Repeats of a filler ("嗯啊", "哦哦") are the same kind of noise.
      if (/^[嗯啊哦呃唉哎诶呀哈呜哼咳呵嘿嘻呼嗝嚏]+$/.test(value)) return false
      if (/^[\u4e00-\u9fff]+$/.test(value)) {
        if (value.length >= 2) return true
        return '停别不等慢改错换对'.includes(value)
      }
      if (/^[a-z]+$/.test(value)) return value.length >= 4
      return value.length >= 2
    }

    /**
     * Explain a failure in one sentence.
     *
     * Microphone failures arrive as a bare DOMException whose `name` carries
     * the whole cause and whose `message` is often empty, so a bare
     * "监听失败" hides the one fact the user needs. Every name worth meeting is
     * mapped to what it means here and what to do about it.
     *
     * @param {unknown} error - anything thrown by a browser API or a fetch.
     * @returns {string} a sentence naming the cause and the next step.
     */
    function explain(error) {
      if (error === undefined || error === null) return '未知原因'
      const name = typeof error.name === 'string' ? error.name : ''
      const message = typeof error.message === 'string' ? error.message.trim() : String(error)
      const known = {
        NotAllowedError: '麦克风权限被拒绝：系统设置 > 隐私与安全性 > 麦克风 里允许 DeepSeek Harness；如果页面开在浏览器里，再点地址栏左侧允许一次',
        PermissionDeniedError: '麦克风权限被拒绝',
        NotFoundError: '找不到麦克风设备，确认它已连接并在 系统设置 > 声音 > 输入 里启用',
        DevicesNotFoundError: '找不到麦克风设备',
        NotReadableError: '麦克风被别的程序占用（会议、录音或另一个页面正在录），关掉后重试',
        TrackStartError: '麦克风被别的程序占用',
        OverconstrainedError: `麦克风不满足约束 ${error.constraint ?? ''}，关掉回声消除后重试`,
        ConstraintNotSatisfiedError: '麦克风不满足约束',
        SecurityError: '页面不是安全上下文，只有 https 或 127.0.0.1 允许开麦',
        AbortError: '浏览器中断了这次请求，重试一次',
        InvalidStateError: '录音器状态不对，关掉通话重开一次',
        TimeoutError: '等待超时',
      }
      const hint = known[name]
      const detail = message === '' || message === name ? '' : `（${message}）`
      if (hint !== undefined) return `${hint}${name === '' ? '' : ` [${name}]`}${detail}`
      return name === '' ? (message || String(error)) : `${name}: ${message || '没有说明'}`
    }

    /** Session states that mean a turn is in flight. */
    const BUSY_STATES = new Set(['running', 'working', 'busy', 'streaming', 'thinking', 'active', 'queued'])

    /**
     * Whether a session status snapshot means the agent is still working.
     * The shape is not part of the slot's public contract, so every plausible
     * field is accepted and anything unknown counts as idle.
     *
     * @param {unknown} status - the value the status hook returned.
     * @returns {boolean} true while a turn is running.
     */
    function isBusy(status) {
      if (status === undefined || status === null) return false
      if (typeof status === 'string') return BUSY_STATES.has(status.toLowerCase())
      const record = /** @type {Record<string, unknown>} */ (status)
      // The slot's own status fact: `SessionStatus.running` is a boolean that is
      // absent until the first event establishes it.
      if (typeof record.running === 'boolean') return record.running
      if (typeof record.busy === 'boolean') return record.busy
      for (const key of ['state', 'status', 'kind', 'phase', 'activity', 'stage']) {
        const value = record[key]
        if (typeof value === 'string') return BUSY_STATES.has(value.toLowerCase())
      }
      return false
    }

    /**
     * Read the optional Session status hook without breaking hook order.
     *
     * `VoiceCall` must not call this hook conditionally: if the prop appeared
     * later, its hook count would change between renders. Mounting a child
     * that owns the call is safe — a later mount is an ordinary mount.
     *
     * @param {object} props - the hook, the Session id, and the change sink.
     */
    function StatusBridge({ useStatus, sessionId, onChange }) {
      const status = useStatus((snapshot) => (
        snapshot !== undefined && typeof snapshot.get === 'function'
          ? snapshot.get(sessionId)
          : undefined
      ))
      const busy = isBusy(status)
      React.useEffect(() => { onChange(busy) }, [busy, onChange])
      return null
    }

    /** Trae-style waveform glyph for the discussion control. */
    function WaveIcon() {
      const bars = [4, 8, 12, 8, 4]
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      }, bars.map((height, index) => h('rect', {
        key: index,
        x: 1 + index * 3,
        y: (16 - height) / 2,
        width: 2,
        height,
        rx: 1,
        fill: 'currentColor',
      })))
    }

    /** Stop glyph shown while capture is running. */
    function StopIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      }, h('rect', { x: 4, y: 4, width: 8, height: 8, rx: 2, fill: 'currentColor' }))
    }

    /** Two bars: pause listening. */
    function PauseIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      }, [
        h('rect', { key: 'a', x: 4, y: 3, width: 2.5, height: 10, rx: 1, fill: 'currentColor' }),
        h('rect', { key: 'b', x: 9.5, y: 3, width: 2.5, height: 10, rx: 1, fill: 'currentColor' }),
      ])
    }

    /** Triangle: resume listening. */
    function PlayIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      }, h('path', { d: 'M5 3.2v9.6L12.5 8z', fill: 'currentColor' }))
    }

    /** Up-arrow glyph for sending the current utterance. */
    function SendIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      }, h('path', {
        d: 'M8 13V3.5M4.2 7.3 8 3.5l3.8 3.8',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    /**
     * The call control: one button, two states.
     *
     * @param {object} props - composer slot props.
     */
    function VoiceCall(props) {
      const { inputActions } = props
      const [state, setState] = React.useState('idle')
      const [hint, setHint] = React.useState('')
      /** Stays visible across turns: a call with no spoken replies is probably
       * dictation only, or `/voice` was never turned on. */
      const [notice, setNotice] = React.useState('')
      const [level, setLevel] = React.useState(0)
      const [probeInfo, setProbeInfo] = React.useState('')
      /** Whether a MediaRecorder is actually running, so 发送 is only offered
       * while there is something to stop. */
      const [recorderLive, setRecorderLive] = React.useState(false)
      const [isPaused, setIsPaused] = React.useState(false)
      /** True between 暂停 and 继续: the call stays up, the microphone is released. */
      const paused = React.useRef(false)
      /** Text from a pause, waiting to be joined with the rest of the sentence. */
      const pending = React.useRef('')
      /** Playback offset to resume from if a barge-in turns out to be noise. */
      const resumeOffset = React.useRef(undefined)
      /** Turns in a row that produced no spoken audio. */
      const silentTurns = React.useRef(0)
      /** After a false barge, a short hold and a slightly higher floor let the
       * reply continue while a real interruption still works. */
      const bargeFloorOverride = React.useRef(0)
      const bargeHoldUntil = React.useRef(0)
      /** Effective tuning, overridden by /voice/settings when the host serves it. */
      const settings = React.useRef({ ...SETTINGS_DEFAULTS })
      const capture = React.useRef(undefined)
      const timer = React.useRef(undefined)
      const armed = React.useRef(false)
      const busy = React.useRef(false)
      const sawBusy = React.useRef(false)
      const fallback = React.useRef(undefined)
      const [journal, setJournal] = React.useState([])
      const [journalOpen, setJournalOpen] = React.useState(false)
      const journalRef = React.useRef([])
      /** Viewport box for the journal, measured off the control so no
       * composer ancestor can clip it. */
      const [anchor, setAnchor] = React.useState(undefined)
      const toggleRef = React.useRef(undefined)
      /** Bumped by every teardown; an await that resumes with a stale generation
       * must not speak, send, or re-arm. */
      const generation = React.useRef(0)
      /** Set when the user closes the journal, so the next failure does not
       * reopen a panel they just dismissed. */
      const dismissed = React.useRef(false)
      /** Aborts the in-flight transcription when the call ends. */
      const transcribeAbort = React.useRef(undefined)
      /** True while a listen() is still awaiting the microphone, so two arming
       * paths cannot start two recorders on the same stream. */
      const arming = React.useRef(false)

      /** Place the journal above the control, clamped to the viewport. */
      const placePanel = React.useCallback(() => {
        const node = toggleRef.current
        if (node === undefined || node === null) return
        const rect = node.getBoundingClientRect()
        const width = Math.max(280, Math.min(460, window.innerWidth - 16))
        setAnchor({
          width,
          left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
          bottom: Math.max(8, window.innerHeight - rect.top + 8),
        })
      }, [])

      /**
       * Append one stage outcome to the call journal.
       *
       * The call has many moving parts (microphone, recorder, transcription,
       * audio route, decoder, playback, the second stream used for barge-in)
       * and any of them can fail silently in a browser. This is the one place
       * that turns "nothing happened" into a named cause, shown in the panel
       * and mirrored to the console.
       *
       * @param {string} stage - the step, in the user's language.
       * @param {boolean} ok - whether it succeeded.
       * @param {string} detail - what happened, or why it did not.
       * @param {boolean} [fatal] - whether this stops the call; only those
       *   open the panel by themselves. Defaults to `!ok`.
       */
      const note = React.useCallback((stage, ok, detail, fatal = !ok) => {
        const entry = {
          at: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          stage,
          ok,
          fatal,
          detail,
        }
        const next = [entry, ...journalRef.current].slice(0, 40)
        journalRef.current = next
        setJournal(next)
        if (ok) console.info('[voice-call] %s ok — %s', stage, detail)
        else console.warn('[voice-call] %s failed — %s', stage, detail)
        // A fatal failure is the one thing the user must see, so the panel
        // opens itself unless they closed it for this call.
        if (!ok && fatal && !dismissed.current) {
          placePanel()
          setJournalOpen(true)
        }
      }, [placePanel])

      /**
       * Stop everything that makes noise or polls the microphone, but keep the
       * stream open: the next utterance, and the barge-in watcher, use the same
       * one stream, so interrupting never waits for a fresh getUserMedia grant.
       */
      const stopLoops = React.useCallback(() => {
        if (timer.current !== undefined) clearInterval(timer.current)
        timer.current = undefined
        if (fallback.current !== undefined) clearTimeout(fallback.current)
        fallback.current = undefined
        if (bargeTimer.current !== undefined) clearInterval(bargeTimer.current)
        bargeTimer.current = undefined
        if (playbackTimer.current !== undefined) clearTimeout(playbackTimer.current)
        playbackTimer.current = undefined
        const source = playback.current
        playback.current = undefined
        if (source !== undefined) {
          try { source.stop() } catch { /* already ended */ }
        }
        setRecorderLive(false)
      }, [])

      /** Hang up: silence everything, drop the generation, release the microphone. */
      const teardown = React.useCallback(() => {
        generation.current += 1
        transcribeAbort.current?.abort()
        transcribeAbort.current = undefined
        stopLoops()
        const active = capture.current
        capture.current = undefined
        if (active) void active.dispose()
      }, [stopLoops])

      /**
       * End the call after a fatal stage failure and hand playback back to the
       * host. Without `setCall(false)` the host would keep believing the page
       * owns playback, so every later reply would be silent until a restart.
       *
       * @param {string} reason - one line to show in the control.
       */
      const disarm = (reason) => {
        armed.current = false
        busy.current = false
        paused.current = false
        pending.current = ''
        resumeOffset.current = undefined
        bargeFloorOverride.current = 0
        bargeHoldUntil.current = 0
        setIsPaused(false)
        teardown()
        setCall(false)
        setState('idle')
        setHint(reason)
        setNotice('')
      }

      /**
       * Count a turn that produced no spoken audio. Two in a row usually means
       * `/voice` is off (the model never calls `speak`), or the user is using
       * the call as dictation; a persistent notice explains both without
       * ending the call.
       */
      const noteSilentTurn = () => {
        silentTurns.current += 1
        if (silentTurns.current < 2) return
        setNotice('要听朗读，请先发送 /voice')
      }

      /** Explain a playback-stage failure that only ends this turn. */
      const reportPlaybackFailure = (why) => setNotice(`这一轮没有播放：${why}`)

      /**
       * Open the call's microphone once and keep it for the whole call.
       *
       * This is the structural change that makes barge-in reliable: previously
       * playback had to open a second `getUserMedia` stream while the reply was
       * already playing, so a device that allows one stream, or a permission
       * prompt arriving late, silently removed the ability to interrupt.
       *
       * @returns {Promise<object>} the open capture.
       */
      const ensureCapture = React.useCallback(async () => {
        let active = capture.current
        // A cached stream can outlive its device (unplugged, default device
        // switched); `readyState` turns to `ended` while `analyser` keeps
        // reporting 0, which would fake a silent call forever.
        if (active !== undefined) {
          const track = active.stream?.getAudioTracks?.()[0]
          if (track === undefined || track.readyState !== 'live') {
            capture.current = undefined
            void active.dispose()
            active = undefined
          }
        }
        let justOpened = false
        if (active === undefined || active.stream === undefined) {
          active = new Capture(settings.current.maxMs)
          capture.current = active
          try {
            await active.open()
          } catch (error) {
            // `open()` can fail after the browser already granted the stream
            // (AudioContext construction, analyser wiring); releasing it here
            // is what keeps the microphone indicator from staying hot.
            if (capture.current === active) capture.current = undefined
            await active.dispose()
            throw error
          }
          justOpened = true
          // The call may have ended while the permission prompt was open; the
          // stream was granted to a dead call and must be released here.
          if (capture.current !== active) {
            await active.dispose()
            throw new Error('通话已结束')
          }
          if (!armed.current) {
            capture.current = undefined
            await active.dispose()
            throw new Error('通话已结束')
          }
        }
        // Also checked for a cached stream: a context can be suspended later
        // (background tab, device change), and a suspended analyser reads 0.
        const context = active.context
        if (context !== undefined && context.state !== 'running') {
          await context.resume().catch(() => {})
        }
        if (context !== undefined && context.state !== 'running') {
          capture.current = undefined
          await active.dispose()
          throw new Error(`AudioContext 仍是 ${context.state}，麦克风电平读不到`)
        }
        if (justOpened) {
          active.onLost = () => {
            if (capture.current !== active || !armed.current) return
            note('麦克风', false, '麦克风断开了（设备被拔掉或被系统切走）', false)
            disarm('麦克风已断开，重新点通话')
          }
        }
        if (capture.current !== active) {
          await active.dispose()
          throw new Error('通话已结束')
        }
        if (justOpened) note('麦克风', true, active.description ?? '已打开')
        return active
      }, [note])

      React.useEffect(() => {
        let live = true
        fetch('/voice/settings', { cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : undefined))
          .then((value) => {
            if (!live || value === undefined || value === null || typeof value !== 'object') return
            settings.current = { ...settings.current, ...value }
          })
          .catch(() => { /* defaults are fine */ })
        return () => { live = false }
      }, [])

      React.useEffect(() => () => {
        const wasArmed = armed.current
        armed.current = false
        teardown()
        // A slot remount (session switch) is not a pagehide: without this the
        // host would keep believing the page owns playback.
        if (wasArmed) setCall(false)
        // The shared playback context outlives individual calls; close it only
        // when the plugin unmounts.
        const context = audioContext.current
        audioContext.current = undefined
        if (context !== undefined && context.state !== 'closed') {
          void context.close().catch(() => {})
        }
      }, [teardown])

      // Refreshing or closing the tab during a call would leave the host
      // believing the page still owns playback, which silences every later
      // reply until it restarts. Tell it otherwise on the way out.
      React.useEffect(() => {
        const release = () => {
          if (!armed.current) return
          try {
            // keepalive lets this outlive the document; the host would
            // otherwise believe the page still owns playback.
            void fetch('/voice/playback?on=0', { keepalive: true, cache: 'no-store' }).catch(() => {})
          } catch { /* the host falls back to its own playback */ }
        }
        window.addEventListener('pagehide', release)
        return () => window.removeEventListener('pagehide', release)
      }, [])

      const finish = React.useCallback(async () => {
        const active = capture.current
        if (active === undefined || busy.current) return
        // Whatever the awaits below do, they belong to this call generation;
        // hanging up in the meantime must not send the transcript.
        const run = generation.current
        const abort = new AbortController()
        transcribeAbort.current = abort
        if (timer.current !== undefined) clearInterval(timer.current)
        timer.current = undefined
        setRecorderLive(false)
        busy.current = true
        setState('working')
        setHint('转写中…')
        try {
          let wav
          try {
            wav = await active.stop()
          } finally {
            // `stop()` throws for a degenerate recording, an unplugged device,
            // or a decode failure. The stream stays open either way: the next
            // utterance and the barge-in watcher share it.
            if (run !== generation.current) void active.dispose()
          }
          if (run !== generation.current) return
          // 16000 samples/s × 2 bytes; the 44-byte header is noise here.
          const seconds = Math.max(0, (wav.byteLength - 44) / 32000).toFixed(1)
          note('录音', true, `${seconds} 秒 · ${(wav.byteLength / 1024).toFixed(0)} KB · 峰值 ${active.peak.toFixed(4)}`)
          // `speech` is the transcription remote mounted by the shipped
          // voice-input bundle. It is resolved on demand: the service appears
          // only once that bundle's client half mounts, which can happen after
          // this registration.
          const speech = typeof props.resolveSpeech === 'function' ? props.resolveSpeech() : undefined
          if (!speech) {
            note('转写', false, '语音转写服务不可用：官方 Voice input 插件没启用，或它的客户端还没挂载')
            throw new Error('语音转写服务不可用，请先启用 Voice input 插件')
          }
          let result
          const transcribeTimer = setTimeout(() => abort.abort(), TRANSCRIBE_TIMEOUT_MS)
          try {
            result = await speech.transcribe({ audioBase64: toBase64(wav) }, abort.signal)
          } finally {
            clearTimeout(transcribeTimer)
          }
          if (run !== generation.current) return
          if (transcribeAbort.current === abort) transcribeAbort.current = undefined
          const text = result && result.ok ? String(result.value.text || '').trim() : ''
          const meaningful = isMeaningfulTranscript(text)
          note('转写', result?.ok === true,
            result?.ok === true ? (text === '' ? '返回了空文本' : text) : explain(result?.error))
          if (text === '' || !meaningful) {
            // A false barge from rain, music or another voice must not lose the
            // reply: resume it from where it stopped instead of just listening.
            if (text !== '') note('转写', false, `环境音被转写成「${text}」，按没听清处理`, false)
            busy.current = false
            if (resumeOffset.current !== undefined && armed.current && !paused.current) {
              const at = resumeOffset.current
              resumeOffset.current = undefined
              // The same environment just produced a false interruption: let
              // the resumed reply continue, but lift the floor a little and
              // ignore barges for 2 s so the same noise cannot cut it again.
              const ambient = Math.min(
                Math.max(settings.current.bargeFloor, active.peak * 1.2),
                settings.current.bargeFloor * 2,
              )
              bargeFloorOverride.current = Math.max(bargeFloorOverride.current, ambient)
              bargeHoldUntil.current = Date.now() + 2000
              note('通话', true, '没听清，从被打断处继续朗读（短暂降低打断灵敏度）')
              setState('speaking')
              setHint('没听清，继续朗读…')
              void playLatest(true, at)
              return
            }
            setState('listening')
            note('通话', true, '这一句没听清，通话继续')
            void listen(settings.current.tailGuardMs)
            setHint(pending.current === '' ? '没听清，继续说…' : '后半句没听清，前文还在输入框')
            return
          }
          resumeOffset.current = undefined
          // A pause may have put the first half of this sentence in the input
          // box already; submit the joined sentence instead of the tail alone.
          const combined = joinSpoken(pending.current, text)
          pending.current = ''
          setHint('转写完成，发送中…')
          if (!inputActions) throw new Error('输入框不可用')
          inputActions.setDraft(combined)
          // The editor applies the draft in its own transaction; submitting in
          // the same tick can race it and send the previous, empty draft.
          await new Promise((resolve) => setTimeout(resolve, 80))
          if (run !== generation.current) return
          inputActions.submit()
          note('发送', true, combined)
          busy.current = false
          setState('waiting')
          setHint('已发送')
          // Fallback re-arm: if the session never reports a running turn (a
          // status hook that is absent, or a turn that finished before the
          // next render), waiting forever would strand the call.
          sawBusy.current = false
          fallback.current = setTimeout(() => {
            fallback.current = undefined
            if (!armed.current || sawBusy.current) return
            note('复位', true, '会话状态没有报忙，20 秒后按兜底重新开麦')
            void listen(settings.current.tailGuardMs)
          }, 20000)
        } catch (error) {
          // A late rejection after a hangup is not a new failure: the hangup
          // already reset state, and this run no longer owns the call.
          if (run !== generation.current) return
          if (transcribeAbort.current === abort) transcribeAbort.current = undefined
          // The transcribe watchdog fired: lose this clip, not the call.
          if (error instanceof Error && error.name === 'AbortError') {
            note('转写', false, '转写超时，继续听', false)
            busy.current = false
            setState('listening')
            void listen(settings.current.tailGuardMs)
            setHint('转写超时，继续说…')
            return
          }
          // Stop the loop instead of silently re-listening: an erased error
          // leaves the user staring at "在听" with no idea why nothing happened.
          note('通话', false, explain(error))
          disarm(explain(error))
        }
      }, [inputActions, props.resolveSpeech, note])

      /**
       * Arm the microphone and record one utterance.
       *
       * The stream is already open for the call, so this starts recording
       * immediately instead of reopening the device. `settleMs` only delays the
       * silence detector, not the recorder: after a reply its audio tail must
       * not count as speech, but anything said in that window is still in the
       * recording rather than being lost.
       *
       * @param {number} [settleMs] - warm-up before speech detection starts.
       * @param {boolean} [resume] - true when a barge-in pre-roll already
       *   started a recorder on this capture; keep it instead of starting over.
       */
      const arm = React.useCallback(async (settleMs = 0, resume = false) => {
        if (!armed.current || busy.current) return
        const run = generation.current
        stopLoops()
        setState('listening')
        setHint('在听…')
        let active
        try {
          active = await ensureCapture()
        } catch (error) {
          // A hangup (and a new call) bumped the generation while the stream
          // was being opened; that failure belongs to the old call.
          if (run !== generation.current) return
          note('麦克风', false, explain(error))
          disarm(`麦克风打不开：${explain(error)}`)
          return
        }
        if (run !== generation.current || !armed.current || capture.current !== active) {
          // The call ended while the microphone was being opened.
          void active.dispose()
          return
        }
        // A reply started while this arming was awaiting the microphone: it
        // owns the only playback, so do not open a recorder underneath it.
        if (playback.current !== undefined) return
        // The pre-roll recorder can be gone (track ended, begin failed) even
        // though the barge fired; start a fresh one rather than failing stop().
        if (resume && (active.recorder === undefined || active.recorder.state !== 'recording')) {
          resume = false
        }
        setRecorderLive(true)
        if (resume) {
          note('录音', true, '接上打断时已经开始录的这一句')
        } else {
          try {
            active.begin()
            note('录音', true, '已开始录这一句')
          } catch (error) {
            if (run !== generation.current) return
            note('录音', false, explain(error))
            disarm(`录音打不开：${explain(error)}`)
            return
          }
        }
        let started = resume
        let silentSince = 0
        const began = Date.now()
        const guardUntil = began + settleMs

        timer.current = setInterval(() => {
          if (capture.current !== active || playback.current !== undefined) return
          const rms = active.amplitude()
          if (rms > active.peak) active.peak = rms
          setLevel(rms)
          const now = Date.now()
          // Warm-up: the recorder is already running, but the reply's own tail
          // must not be mistaken for the user starting to speak.
          if (now < guardUntil) return

          if (!started && rms > settings.current.speechRms) { started = true; silentSince = 0; setHint('听到声音了，继续说') }
          if (started) {
            if (rms < settings.current.silenceRms) {
              if (silentSince === 0) silentSince = now
            } else {
              silentSince = 0
              setHint('在听…')
            }
            if (silentSince !== 0 && now - silentSince > settings.current.silenceMs) {
              note('判停', true, `静音 ${settings.current.silenceMs} ms，结束这一句（峰值 ${active.peak.toFixed(3)}）`)
              void finish()
              return
            }
          }
          if (now - began > settings.current.maxMs) {
            note('判停', started,
              started
                ? `到达 ${settings.current.maxMs / 1000} 秒上限，先发送这一句（峰值 ${active.peak.toFixed(3)}）`
                : `${settings.current.maxMs / 1000} 秒内没有超过阈值 ${settings.current.speechRms} 的声音（峰值 ${active.peak.toFixed(3)}），仍按上限提交`)
            void finish()
          }
        }, TICK_MS)
      }, [finish, ensureCapture, stopLoops, note])

      /**
       * Single entry point for arming: refuses to run twice concurrently, so a
       * duplicate turn-end edge cannot start two recorders or two intervals on
       * the same stream.
       *
       * @param {number} [settleMs] - warm-up passed to {@link arm}.
       * @param {boolean} [resume] - keep the barge-in pre-roll recording.
       * @returns {Promise<void>} resolves once this arming attempt is over.
       */
      const listen = React.useCallback((settleMs = 0, resume = false) => {
        if (paused.current) {
          setState('paused')
          setHint('已暂停，点「继续」恢复')
          return Promise.resolve()
        }
        if (!armed.current || busy.current || arming.current || timer.current !== undefined) {
          return Promise.resolve()
        }
        arming.current = true
        return arm(settleMs, resume).finally(() => { arming.current = false })
      }, [arm])

      // The Session status hook is optional, so it is read by a child
      // component: calling it conditionally here would change this component's
      // hook order the moment the prop appeared.
      const wasBusy = React.useRef(false)
      const playLatestRef = React.useRef(undefined)
      const handleBusy = React.useCallback((busyNow) => {
        if (busyNow) {
          sawBusy.current = true
          // A turn means whatever was in the input box was sent (our joined
          // sentence or the user's own edit); a later tail must not append to it.
          pending.current = ''
        }
        const previous = wasBusy.current
        wasBusy.current = busyNow
        if (!previous || busyNow) return
        if (!armed.current) return
        if (fallback.current !== undefined) { clearTimeout(fallback.current); fallback.current = undefined }
        note('回合', true, '助手这一轮结束，去取刚生成的朗读音频')
        void playLatestRef.current?.()
      }, [note])

      /**
       * Echo probe: play a fixed utterance in the page while the microphone is
       * open, and report how much of it the microphone still hears. This is the
       * measurement that decides whether interruption can rely on the
       * browser's echo cancellation.
       */
      const echoTest = async () => {
        if (armed.current) {
          // The probe plays a tone; during a call that is exactly the signal
          // the barge watcher is listening for.
          setProbeInfo('通话中不做回声测试，先挂断')
          return
        }
        setProbeInfo('测试中…')
        const probe = new Capture(settings.current.maxMs)
        try {
          await probe.open()
          const measure = async (milliseconds) => {
            const levels = []
            const began = Date.now()
            while (Date.now() - began < milliseconds) {
              levels.push(probe.amplitude())
              await new Promise((resolve) => setTimeout(resolve, 100))
            }
            return levels.length === 0 ? 0 : Math.max(...levels)
          }

          // Baseline: what the microphone hears with nothing playing.
          const baseline = await measure(600)

          // A call started during the probe: its echo canceller and barge
          // watcher would be contaminated by this tone.
          if (armed.current) throw new Error('通话已开始，回声测试中止')

          // Page-originated tone: an oscillator is routed through the same
          // Web Audio graph the browser uses as its echo reference.
          const context = probe.context
          const gain = context.createGain()
          gain.gain.value = 0.2
          gain.connect(context.destination)
          const oscillator = context.createOscillator()
          oscillator.frequency.value = 220
          oscillator.connect(gain)
          oscillator.start()
          const tone = await measure(2500)
          oscillator.stop()
          gain.disconnect()

          // The real question: play the host's own reply through an
          // AudioContext and see whether the microphone still hears it.
          let played = 0
          let route = '无音频'
          if (armed.current) throw new Error('通话已开始，回声测试中止')
          try {
            const response = await fetch('/voice/utterance', { signal: AbortSignal.timeout(4000) })
            route = `路由 ${response.status}`
            if (response.ok) {
              const bytes = await response.arrayBuffer()
              const buffer = await probe.context.decodeAudioData(bytes)
              const source = probe.context.createBufferSource()
              source.buffer = buffer
              source.connect(probe.context.destination)
              const levels = []
              const startedAt = Date.now()
              source.start()
              while (Date.now() - startedAt < Math.min(6000, buffer.duration * 1000)) {
                levels.push(probe.amplitude())
                await new Promise((resolve) => setTimeout(resolve, 100))
              }
              played = levels.length === 0 ? 0 : Math.max(...levels)
            }
          } catch (error) {
            route = `路由失败：${explain(error)}`
          }

          const pct = (value) => Math.min(999, Math.round(value * 500))
          const summary = `底噪 ${pct(baseline)}% · 音调 ${pct(tone)}% · 回复回声 ${pct(played)}% · ${route}`
          setProbeInfo(summary)
          note('回声测试', true, summary)
        } catch (error) {
          const reason = explain(error)
          setProbeInfo(`测试失败：${reason}`)
          note('回声测试', false, reason)
        } finally {
          await probe.dispose()
        }
      }

      const audioContext = React.useRef(undefined)
      const playback = React.useRef(undefined)
      const bargeTimer = React.useRef(undefined)
      /** Fires if a playback never reports `ended`, so the loop can recover. */
      const playbackTimer = React.useRef(undefined)
      const lastRev = React.useRef('')

      /**
       * Play the newest host utterance in the page, then re-arm. Playback is
       * an AudioBufferSourceNode so the browser's echo canceller has a proper
       * reference and the sound can be stopped at any moment.
       */
      const playLatest = async (force = false, offset = 0) => {
        // Two turn-end edges close together must not start two sources: the
        // second would overwrite `playback.current`, orphaning the first
        // interval and stopping the wrong source when it later ends.
        if (playback.current !== undefined) return
        // A normal new reply discards any pending "resume after a false barge"
        // and re-enables barge-in.
        if (!force) {
          resumeOffset.current = undefined
          bargeFloorOverride.current = 0
          bargeHoldUntil.current = 0
        }
        if (timer.current !== undefined) {
          // An idle edge landed while an utterance is still being recorded (a
          // queued turn's status flap). Playing now would record the reply into
          // this utterance and the arming guard would then drop the re-arm.
          note('播放', false, '正在录这一句，这次朗读先跳过', false)
          return
        }
        let started = false
        // A hangup mid-fetch or mid-decode must not play into the next call,
        // overwrite its playback state, or re-arm its microphone.
        const run = generation.current
        try {
          let response
          try {
            response = await fetch('/voice/utterance', { signal: AbortSignal.timeout(4000) })
          } catch (error) {
            note('音频路由', false, `取不到 /voice/utterance：${explain(error)}`)
            reportPlaybackFailure('取不到朗读音频')
            return
          }
          if (run !== generation.current) return
          const rev = response.headers.get('x-voice-rev') ?? ''
          if (!response.ok) {
            const body = await response.text().catch(() => '')
            // 404 means "nothing spoken yet", which is a normal turn, not a
            // failure worth a red panel.
            note('音频路由', false,
              `HTTP ${response.status}${body === '' ? '' : ` · ${body.slice(0, 80)}`}`,
              response.status !== 404)
            if (response.status === 404) noteSilentTurn()
            else reportPlaybackFailure(`宿主返回 HTTP ${response.status}`)
            return
          }
          if (rev === '') {
            note('音频路由', false, '响应缺少 x-voice-rev 响应头，分不清这是不是新音频')
            reportPlaybackFailure('音频缺少版本号')
            return
          }
          note('音频路由', true, `HTTP 200 · rev ${rev}`)
          if (!force && rev === lastRev.current) {
            note('播放', true, '没有新音频，直接回去听')
            noteSilentTurn()
            return
          }
          const bytes = await response.arrayBuffer()
          if (run !== generation.current) return
          if (bytes.byteLength <= 44) {
            note('音频路由', false, `只返回 ${bytes.byteLength} 字节，不是有效 WAV`)
            reportPlaybackFailure('宿主返回的音频是空的')
            return
          }

          const context = audioContext.current ?? new AudioContext()
          audioContext.current = context
          if (context.state === 'suspended') {
            // Playback scheduled on a suspended context makes no sound and
            // never fires `ended`, which would stall this whole loop.
            await context.resume().catch(() => {})
          }
          if (run !== generation.current) return
          if (context.state !== 'running') {
            // Scheduling anyway would leave the call at 通话中 forever.
            note('播放', false, `AudioContext 仍是 ${context.state}，这一句放不出来`)
            reportPlaybackFailure('浏览器的音频上下文被挂起')
            return
          }
          let buffer
          try {
            buffer = await context.decodeAudioData(bytes)
          } catch (error) {
            note('解码', false, explain(error))
            reportPlaybackFailure('朗读音频解码失败')
            return
          }
          note('解码', true,
            `${buffer.duration.toFixed(2)} 秒 · ${buffer.sampleRate} Hz · ${buffer.numberOfChannels} 声道`)
          if (run !== generation.current) return

          // A false barge resumes the reply from where it stopped; a normal
          // playback starts at zero.
          const startOffset = Math.max(0, Math.min(force ? offset : 0, Math.max(0, buffer.duration - 0.05)))

          const source = context.createBufferSource()
          source.buffer = buffer
          source.connect(context.destination)
          playback.current = source
          /** Set when barge-in cut the source; its `ended` must not re-arm twice. */
          let barged = false
          // The call's own microphone, already running: barge-in must not open
          // a second stream while the reply is playing.
          const monitor = capture.current
          if (monitor !== undefined && monitor.context !== undefined && monitor.context.state !== 'running') {
            await monitor.context.resume().catch(() => {})
            if (run !== generation.current) return
            if (monitor.context.state !== 'running') {
              note('打断监听', false,
                `AudioContext 处于 ${monitor.context.state}，这一句的打断电平读不到`, false)
            }
          }
          source.onended = () => {
            if (playbackTimer.current !== undefined) {
              clearTimeout(playbackTimer.current)
              playbackTimer.current = undefined
            }
            if (barged || run !== generation.current) return
            note('播放', true, '朗读结束')
            playback.current = undefined
            if (bargeTimer.current !== undefined) clearInterval(bargeTimer.current)
            bargeTimer.current = undefined
            if (monitor !== undefined) {
              // The number that decides whether the threshold is reachable:
              // a peak far below it means speaking can never interrupt.
              note('打断', true, `这次朗读麦克风峰值 ${monitor.peak.toFixed(3)}`)
            }
            // Re-arm at once. The reply is played through an AudioContext, so
            // the echo canceller keeps it out of the recording; a short tail
            // guard is enough and the user's first words are not lost to a
            // quiet-gap wait.
            void listen(settings.current.tailGuardMs)
          }
          const startedAt = context.currentTime
          source.start(0, startOffset)
          // A source whose `ended` never fires (output device switched, context
          // interrupted) would otherwise leave `playback.current` set and every
          // later reply silently skipped.
          playbackTimer.current = setTimeout(() => {
            playbackTimer.current = undefined
            if (playback.current !== source || run !== generation.current) return
            note('播放', false, '播放没有正常结束，按超时收尾', false)
            reportPlaybackFailure('播放没有正常结束')
            barged = true
            if (bargeTimer.current !== undefined) clearInterval(bargeTimer.current)
            bargeTimer.current = undefined
            try { source.stop() } catch { /* already ended */ }
            playback.current = undefined
            void listen(settings.current.tailGuardMs)
          }, Math.max(0, buffer.duration - startOffset) * 1000 + 2000)
          // Only claim the revision once the node really started: a failure
          // before this point leaves the reply retryable on the next turn.
          started = true
          lastRev.current = rev
          silentTurns.current = 0
          setNotice('')
          note('播放', true, `AudioContext ${context.state} · ${buffer.duration.toFixed(1)} 秒`)
          setState('speaking')
          setHint('朗读中，随时可以说话打断')

          if (monitor === undefined) {
            if (!paused.current) note('打断监听', false, '麦克风没开，说话打断不可用', false)
            return
          }
          monitor.resetPeak()
          note('打断监听', true,
            `${monitor.description ?? '已打开'} · 1 秒窗口里累计 ${settings.current.bargeActiveMs} 毫秒就停，门槛按回声底噪自适应`)
          const loud = []
          const levels = []
          /** True while a pre-roll recorder started on the first audible frame. */
          let candidate = false
          /** When the pre-roll signal last dropped, to cancel a cough. */
          let preRollQuietSince = 0
          bargeTimer.current = setInterval(() => {
            if (capture.current !== monitor || playback.current !== source) return
            if (bargeHoldUntil.current > Date.now()) return
            const now = Date.now()
            const level = monitor.amplitude()
            if (level > monitor.peak) monitor.peak = level
            setLevel(level)
            levels.push(level)
            if (levels.length > ECHO_WINDOW) levels.shift()
            // The 30th percentile of the last 2 s approximates the noise floor
            // and steady rain or a fan raises it, so they stop counting as speech.
            // Start from the same floor the rest of the call uses: a fixed 0.03
            // here made speech at the very beginning of a reply invisible.
            const floorBase = Math.max(settings.current.bargeFloor, bargeFloorOverride.current)
            let threshold = floorBase
            let floor
            if (levels.length >= 4) {
              floor = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.3)]
              threshold = Math.max(floorBase, floor * 2.5)
            }
            loud.push(level > threshold ? 1 : 0)
            if (loud.length > Math.max(1, Math.round(settings.current.bargeWindowMs / TICK_MS))) loud.shift()
            let active = 0
            for (const flag of loud) active += flag
            // Pre-roll starts below the confirmation threshold, so a softer
            // lead-in word ("好的" before a louder "停吧") is not cut off.
            const preRollThreshold = Math.max(0.008, floorBase * 0.6)
            if (level > preRollThreshold) preRollQuietSince = 0
            else if (preRollQuietSince === 0) preRollQuietSince = now
            const preRollActive = preRollQuietSince === 0 || now - preRollQuietSince < 400
            // Pre-roll: start recording on the first audible frame, so the
            // confirmation window becomes part of the utterance instead of
            // being lost. If it stays quiet, it was a cough: drop the recording.
            if (preRollActive && !candidate) {
              try {
                monitor.begin(true)
                candidate = true
              } catch { candidate = false }
            } else if (!preRollActive && candidate) {
              monitor.cancel()
              candidate = false
              // The flags that started this pre-roll must go too, otherwise
              // the very next tick starts a second one and the recorder
              // oscillates for a full window.
              loud.length = 0
            }
            if (active * TICK_MS < settings.current.bargeActiveMs) return
            // Remember where the reply stopped: if the recorder ends up empty
            // (rain, music, another voice), the reply resumes from here.
            const reached = startOffset + Math.max(0, context.currentTime - startedAt)
            if (reached < buffer.duration - 0.05) resumeOffset.current = reached
            barged = true
            if (bargeTimer.current !== undefined) clearInterval(bargeTimer.current)
            bargeTimer.current = undefined
            try { source.stop() } catch { /* already ended */ }
            playback.current = undefined
            note('打断', true,
              `最近 ${settings.current.bargeWindowMs} ms 里累计 ${active * TICK_MS} ms 超过 ${threshold.toFixed(3)}`
              + `${floor === undefined ? '' : `（回声底 ${floor.toFixed(3)}）`}`
              + `，峰值 ${monitor.peak.toFixed(3)}，停止朗读`)
            // The stream is already open and the pre-roll has been capturing
            // since the first loud frame: keep it so the first word survives.
            void listen(0, candidate)
          }, TICK_MS)
        } catch (error) {
          // `arrayBuffer()` can reject on the fetch timeout, and a missing
          // AudioContext constructor throws: neither may escape as an
          // unhandled rejection with nothing in the journal.
          note('播放', false, `播放中断：${explain(error)}`)
          reportPlaybackFailure('播放中断')
          // A throw from `start()` would otherwise leave `playback.current`
          // pointing at a dead node and the control stuck on "朗读中".
          if (!started) {
            playback.current = undefined
          }
        } finally {
          if (!started && armed.current && run === generation.current) void listen(settings.current.tailGuardMs)
        }
      }

      // The status bridge fires after a render, so it always calls the newest
      // playback attempt.
      React.useEffect(() => { playLatestRef.current = playLatest })

      /** Serializes host syncs so a fast start/hang-up cannot land out of order. */
      const callChain = React.useRef(Promise.resolve())

      /** Tell the host whether the page owns playback for this call. */
      const setCall = (on, quiet = false) => {
        callChain.current = callChain.current
          .catch(() => {})
          .then(async () => {
            // GET with a query flag: the host route accepts both, and a
            // keepalive GET is the only form that survives a pagehide.
            const response = await fetch(`/voice/playback?on=${on ? 1 : 0}`, {
              cache: 'no-store',
              // A stalled request must not wedge the serialized chain: every
              // later sync (including the hangup's on=0) queues behind it.
              signal: AbortSignal.timeout(3000),
            })
            const body = await response.json().catch(() => undefined)
            // The status alone is not proof: an old `resource` route answers
            // 200 while ignoring the flag, which is exactly the bug that made
            // the host talk over the page.
            const accepted = response.ok && body !== undefined && body.callActive === on
            if (!quiet) {
              note('通话状态', accepted,
                accepted
                  ? `宿主已记录（${on ? '页面播放' : '宿主播放'}）`
                  : `宿主没接受：HTTP ${response.status}${body === undefined ? '' : ` · callActive ${body.callActive}`}`)
            }
          })
          .catch((error) => {
            if (!quiet) note('通话状态', false, `同步失败：${explain(error)}`)
          })
      }

      /** `setCall` is recreated on render; the heartbeat must use the newest. */
      const setCallRef = React.useRef(setCall)
      setCallRef.current = setCall

      // A host plugin reload forgets `callActive`. While a call is live, keep
      // re-asserting page ownership: if the host falls back to system playback
      // with the call's microphone open, it records its own tail and sends it.
      React.useEffect(() => {
        if (state === 'idle') return undefined
        const timer = setInterval(() => {
          if (armed.current) setCallRef.current(true, true)
        }, 5000)
        return () => clearInterval(timer)
      }, [state])

      /**
       * Pause listening without ending the call: release the microphone so the
       * OS indicator goes away, keep the call alive, and leave any playback
       * that is already running alone.
       */
      const pause = () => {
        if (!armed.current || paused.current) return
        paused.current = true
        resumeOffset.current = undefined
        setIsPaused(true)
        if (timer.current !== undefined) clearInterval(timer.current)
        timer.current = undefined
        if (bargeTimer.current !== undefined) clearInterval(bargeTimer.current)
        bargeTimer.current = undefined
        setRecorderLive(false)
        setState('paused')
        setHint('已暂停')
        note('通话', true, '已暂停')

        const active = capture.current
        capture.current = undefined
        if (active === undefined) return
        const recording = active.recorder !== undefined && active.recorder.state === 'recording'
        if (!recording) {
          void active.dispose()
          return
        }
        // Keep what was already said: stop the clip, transcribe it, and put it
        // in the input box as a draft. Nothing is submitted here.
        const run = generation.current
        void (async () => {
          try {
            const wav = await active.stop()
            await active.dispose()
            if (run !== generation.current) return
            const speech = typeof props.resolveSpeech === 'function' ? props.resolveSpeech() : undefined
            if (!speech) throw new Error('语音转写服务不可用，请先启用 Voice input 插件')
            const result = await speech.transcribe(
              { audioBase64: toBase64(wav) },
              AbortSignal.timeout(15000),
            )
            if (run !== generation.current) return
            const partial = result && result.ok ? String(result.value.text || '').trim() : ''
            if (partial === '') {
              setHint('已暂停（前半句没听清）')
              note('暂停', true, '前半句没听清，没有放进输入框', false)
              return
            }
            const combined = joinSpoken(pending.current, partial)
            pending.current = combined
            inputActions?.setDraft(combined)
            setHint('已暂停，前文已放进输入框')
            note('暂停', true, `前半句已放进输入框：${partial}`)
          } catch (error) {
            if (run !== generation.current) return
            note('暂停', false, `停止录音失败：${explain(error)}`, false)
            setHint('已暂停，但前半句没存下来')
            void active.dispose()
          }
        })()
      }

      /** Resume listening after a pause. */
      const resume = () => {
        if (!armed.current || !paused.current) return
        paused.current = false
        setIsPaused(false)
        note('通话', true, '继续听')
        if (playback.current !== undefined) {
          setState('speaking')
          setHint('朗读结束后继续听')
          return
        }
        if (state === 'waiting' || state === 'working') {
          setHint('这一轮结束后继续听')
          return
        }
        void listen(0)
      }

      const toggle = () => {
        if (armed.current) {
          disarm('')
          note('通话', true, '已结束')
          return
        }
        armed.current = true
        dismissed.current = false
        silentTurns.current = 0
        setNotice('')
        paused.current = false
        pending.current = ''
        resumeOffset.current = undefined
        bargeFloorOverride.current = 0
        bargeHoldUntil.current = 0
        setIsPaused(false)
        // A previous failure or turn may have left these set; a stale `busy`
        // would make the first listen() a silent no-op.
        busy.current = false
        sawBusy.current = false
        wasBusy.current = false
        arming.current = false
        note('通话', true, '已开始，打开麦克风')
        if (props.useSessionStatus === undefined) {
          // Without the status hook a finished turn is invisible here, so the
          // loop would sit in 通话中 until the 20-second fallback fires.
          note('会话状态', false,
            '这个输入框插槽没有 useSessionStatus：判断不了一轮是否结束，只能靠 20 秒兜底', false)
        }
        setCall(true)
        void listen()
      }

      const active = state === 'listening' || state === 'waiting' || state === 'working'
        || state === 'speaking' || state === 'paused'
      const pct = Math.min(99, Math.round(level * 500))
      const label = state === 'listening' ? `在听 ${pct}%`
        : state === 'working' ? '转写中'
          : state === 'speaking' ? `朗读中 ${pct}%`
            : state === 'waiting' ? '通话中'
              : state === 'paused' ? '已暂停'
                : '通话'
      // The newest entry decides whether the call is currently broken; an old
      // failure stays in the journal without colouring the whole control.
      const lastFailed = journal.length > 0 && journal[0].ok === false && journal[0].fatal !== false
        ? journal[0]
        : undefined
      const lastWarning = journal.length > 0 && journal[0].ok === false && journal[0].fatal === false
        ? journal[0]
        : undefined

      // Keep the panel next to the control when the window or composer moves.
      React.useEffect(() => {
        if (!journalOpen) return undefined
        const update = () => { placePanel() }
        window.addEventListener('resize', update)
        window.addEventListener('scroll', update, true)
        return () => {
          window.removeEventListener('resize', update)
          window.removeEventListener('scroll', update, true)
        }
      }, [journalOpen, placePanel])

      return h('span', {
        style: { display: 'inline-flex', alignItems: 'center', gap: '6px', position: 'relative' },
      }, [
        props.useSessionStatus === undefined
          ? null
          : h(StatusBridge, {
            key: 'status',
            useStatus: props.useSessionStatus,
            sessionId: props.sessionId,
            onChange: handleBusy,
          }),
        h('button', {
          key: 'toggle',
          type: 'button',
          ref: toggleRef,
          onClick: toggle,
          title: hint || '语音通话：点一下开始，说话停顿后自动发送',
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            // Fixed width: the label goes 0%→99% while listening, and a growing
            // button would shift the pause control next to it.
            width: '108px',
            boxSizing: 'border-box',
            justifyContent: 'center',
            gap: '6px',
            height: '28px',
            padding: '0 10px',
            borderRadius: '14px',
            fontVariantNumeric: 'tabular-nums',
            border: active ? '1px solid var(--dsw-alias-accent, #4d6bfe)' : '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
            background: active ? 'color-mix(in srgb, var(--dsw-alias-accent, #4d6bfe) 16%, transparent)' : 'transparent',
            color: active ? 'var(--dsw-alias-accent, #4d6bfe)' : 'var(--dsw-alias-text-secondary, #888)',
            fontSize: '12px',
            cursor: 'pointer',
          },
        }, [active ? h(StopIcon, { key: 'icon' }) : h(WaveIcon, { key: 'icon' }),
          h('span', { key: 'label' }, label)]),
        state !== 'idle' ? h('button', {
          key: 'pause',
          type: 'button',
          onClick: () => { if (paused.current) resume(); else pause() },
          title: isPaused ? '继续听' : '暂停听写，通话不挂断',
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            height: '28px',
            // Same fixed width as the call button, so both read as one group
            // and neither shifts as its label changes.
            width: '108px',
            boxSizing: 'border-box',
            padding: '0 18px',
            justifyContent: 'center',
            borderRadius: '14px',
            border: isPaused
              ? '1px solid var(--dsw-alias-accent, #4d6bfe)'
              : '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
            background: isPaused
              ? 'color-mix(in srgb, var(--dsw-alias-accent, #4d6bfe) 12%, transparent)'
              : 'transparent',
            color: isPaused
              ? 'var(--dsw-alias-accent, #4d6bfe)'
              : 'var(--dsw-alias-text-secondary, #888)',
            fontSize: '12px',
            cursor: 'pointer',
          },
        }, [h(isPaused ? PlayIcon : PauseIcon, { key: 'icon' }),
          h('span', { key: 'label' }, isPaused ? '继续' : '暂停')]) : null,
        hint === '' ? null : h('span', {
          key: 'hint',
          title: hint,
          style: {
            // One line, capped: a long transcript or error must never make the
            // composer row taller or push the buttons around. The full text
            // stays in the tooltip and the console.
            maxWidth: '160px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: '12px',
            color: lastFailed === undefined
              ? 'var(--dsw-alias-text-tertiary, #999)'
              : 'var(--dsw-alias-error, #d93025)',
          },
        }, hint),
        notice === '' ? null : h('span', {
          key: 'notice',
          title: notice,
          style: {
            maxWidth: '220px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: '12px',
            color: 'var(--dsw-alias-warning, #b26a00)',
          },
        }, notice),
        SHOW_DEBUG_UI && journal.length > 0 ? h('button', {
          key: 'journal',
          type: 'button',
          onClick: () => {
            if (journalOpen) {
              dismissed.current = true
              setJournalOpen(false)
              return
            }
            dismissed.current = false
            placePanel()
            setJournalOpen(true)
          },
          title: '这次通话每一步的结果和失败原因',
          style: {
            height: '24px',
            padding: '0 8px',
            borderRadius: '12px',
            border: lastFailed === undefined
              ? '1px dashed var(--dsw-alias-border, rgba(127,127,127,.35))'
              : '1px solid var(--dsw-alias-error, #d93025)',
            background: 'transparent',
            color: lastFailed !== undefined
              ? 'var(--dsw-alias-error, #d93025)'
              : lastWarning !== undefined
                ? 'var(--dsw-alias-warning, #b26a00)'
                : 'var(--dsw-alias-text-tertiary, #999)',
            fontSize: '11px',
            cursor: 'pointer',
          },
        }, journalOpen ? '收起诊断' : `诊断 ${journal.length}`) : null,
        SHOW_DEBUG_UI ? h('button', {
          key: 'probe',
          type: 'button',
          onClick: () => { void echoTest() },
          title: '页面播放一段测试语音，同时测量麦克风收到多少',
          style: {
            height: '24px',
            padding: '0 8px',
            borderRadius: '12px',
            border: '1px dashed var(--dsw-alias-border, rgba(127,127,127,.35))',
            background: 'transparent',
            color: 'var(--dsw-alias-text-tertiary, #999)',
            fontSize: '11px',
            cursor: 'pointer',
          },
        }, '回声测试') : null,
        SHOW_DEBUG_UI && probeInfo !== '' ? h('span', {
          key: 'probeInfo',
          style: { fontSize: '11px', color: 'var(--dsw-alias-text-tertiary, #999)', whiteSpace: 'nowrap' },
        }, probeInfo) : null,
        SHOW_DEBUG_UI && journalOpen && journal.length > 0 ? h('div', {
          key: 'journalPanel',
          style: {
            position: 'fixed',
            left: `${anchor?.left ?? 8}px`,
            bottom: `${anchor?.bottom ?? 80}px`,
            zIndex: 40,
            width: `${anchor?.width ?? 460}px`,
            maxWidth: 'calc(100vw - 16px)',
            maxHeight: '260px',
            overflowY: 'auto',
            overflowX: 'hidden',
            boxSizing: 'border-box',
            padding: '8px 10px',
            borderRadius: '10px',
            border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
            background: 'var(--dsw-alias-bg-primary, #fff)',
            color: 'var(--dsw-alias-text-primary, #222)',
            boxShadow: '0 8px 24px rgba(0,0,0,.18)',
            fontSize: '11px',
            lineHeight: 1.5,
            textAlign: 'left',
          },
        }, [
          h('div', {
            key: 'head',
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '4px',
              color: 'var(--dsw-alias-text-tertiary, #999)',
            },
          }, [
            h('span', { key: 'title' }, `调用诊断 · 最近 ${journal.length} 条`),
            h('span', { key: 'actions', style: { display: 'inline-flex', gap: '6px' } }, [
              h('button', {
                key: 'clear',
                type: 'button',
                onClick: () => {
                  journalRef.current = []
                  setJournal([])
                  dismissed.current = true
                  setJournalOpen(false)
                },
                style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: '11px' },
              }, '清空'),
              h('button', {
                key: 'close',
                type: 'button',
                onClick: () => {
                  dismissed.current = true
                  setJournalOpen(false)
                },
                style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: '11px' },
              }, '关闭'),
            ]),
          ]),
          ...journal.map((entry, index) => h('div', {
            key: `${entry.at}-${index}`,
            style: { display: 'flex', gap: '6px', alignItems: 'flex-start' },
          }, [
            h('span', {
              key: 'time',
              style: { flex: 'none', color: 'var(--dsw-alias-text-tertiary, #999)', fontVariantNumeric: 'tabular-nums' },
            }, entry.at),
            h('span', {
              key: 'stage',
              style: {
                flex: 'none',
                minWidth: '52px',
                fontWeight: 600,
                color: entry.ok
                  ? 'var(--dsw-alias-success, #188038)'
                  : entry.fatal === false
                    ? 'var(--dsw-alias-warning, #b26a00)'
                    : 'var(--dsw-alias-error, #d93025)',
              },
            }, entry.stage),
            h('span', {
              key: 'detail',
              style: { flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
            }, entry.detail),
          ])),
        ]) : null,
      ])
    }

    /**
     * Resolve the speech remote without tripping Cordis's injected-property
     * guard. A direct `ctx.remote.speech` read throws unless that exact path
     * was declared, and the path is mounted by another bundle, so it is looked
     * up lazily — at click time, when it certainly exists if it ever will.
     *
     * Cordis service keys for associated services use `:` since DSH 0.4
     * (`remote:speech`); property access stays dotted.
     *
     * @param {object} ctx - the client context owning the slot.
     * @returns {object | undefined} the speech remote, or undefined.
     */
    function resolveSpeech(ctx) {
      try {
        const direct = ctx.get('remote:speech')
        if (direct) return direct
      } catch { /* not a service key */ }
      try {
        const remote = ctx.get('remote')
        if (remote && remote.speech) return remote.speech
      } catch { /* still guarded */ }
      return undefined
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'voice-call-mac',
          order: 30,
          inject: () => ({ resolveSpeech: () => resolveSpeech(ctx) }),
        }, VoiceCall))
      },
    }
  },
})
