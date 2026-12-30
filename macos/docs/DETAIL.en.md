# Voice mode for macOS

This is the macOS port of [dsh-voice](https://github.com/alvenstar/dsh-voice):
the output half of a voice conversation, so the agent answers out loud.

## Which half this fills

DSH already has the **input** half: the shipped `voice-input` plugins record the
microphone, transcribe (DSH 0.4 defaults to automatic: DeepSeek cloud when an
account or API key is available, local SenseVoice otherwise) and put the text in
the composer. The missing half is **output** — the agent saying the reply out loud.

| Component | Role |
|---|---|
| `/voice` | Turns voice mode on; `/voice off` turns it off and stops a host-side utterance (a reply already playing in a call stops when you hang up) |
| `speak` tool | Reads one passage, up to 1200 characters; a second call interrupts the first |
| Prompt section | While on, asks for spoken-style replies, short sentences, one thing at a time, and a 1–3 sentence spoken conclusion |

## Engines, tried in this order

**1. macOS system voice (default)**

`say` renders one utterance through AVSpeechSynthesizer to a temporary WAV, and
the page plays it through an AudioContext. Chinese passages prefer a downloaded
Premium/Enhanced voice (Lilian, Yue, …), then Tingting / Li-mu / Yu-shu; other
languages use the system default voice. Fix one with the `voice` field in
`~/.dsh/voice/settings.json`. Everything is local and offline.

Measured here: a ~20-character Chinese sentence takes about 0.6 s to render,
process startup included.

When the selected voice cannot read Chinese, `say` still exits 0 but writes a
few milliseconds of silence. The plugin measures the rendered WAV (Chinese under
0.15 s counts as silence) and treats that as a failure, falling back to Piper;
when Piper is unavailable it returns an actionable reason (install Tingting
under System Settings → Accessibility → Spoken Content → System Voice) instead
of pretending the reply was spoken. After adding a voice, restart DSH:
the installed-voice list is probed once per run.

**2. Piper (optional local neural TTS)**

A resident Python worker (`piper-worker.py`) loads the voice once, then each
sentence is one forward pass. It is used when `DSH_VOICE_MAC_ENGINE=piper`, or
when `say` fails.

It needs `uv` and a model at `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx`
together with `.onnx.json`. It was **not tested on this machine** (neither is
installed); without them the plugin falls back to the system voice.

**3. System default voice**

`say` without a selected voice, following the Mac's language settings; the last
fallback.

**Excluded:** the Windows SAPI5 / NaturalVoiceSAPIAdapter / Edge online voices
do not exist on macOS. The macOS equivalents are `say` plus system voices, or
Piper.

## How to use

1. Enable **Voice mode for macOS** under **Plugins**.
2. Enable the input half: the shipped **Voice input** plugins.
3. Send `/voice` in a session; replies become spoken-style and are read aloud.

### The call (hands-free)

A **通话** (Call) button appears left of the composer and wires the whole loop:

```
press Call → open the microphone once → pause 1.5 s ends the sentence
          → local transcription → auto-send → wait for the turn
          → speak through the page's AudioContext
          → keep listening; speech cuts playback and becomes the next turn …
```

- Endpointing uses RMS: above 0.012 starts speech, below 0.005 for 1500 ms ends it.
- One utterance is capped at 40 s; barge-in needs 500 ms above threshold inside a 1 s window.
- The barge threshold adapts: the 30th percentile of the last 2 s is the echo floor, and the threshold is `max(bargeFloor, floor × 2.5)`.
- Pre-roll, false-trigger rollback, short-noise filtering and pause/resume are
  the same as the original; see the README.
- Two turns in a row without new speech show a persistent hint that `/voice` may
  be off; the call keeps running for dictation-only use.

## Technical notes

- **Speech text goes through stdin.** User content never enters the `say`
  argument list; the voice and output path are passed separately. Piper uses a
  JSON line protocol.
- **Formatting is stripped first.** Code fences are dropped, links keep their
  text, headings/lists/emphasis markers are removed.
- **One microphone stream for the whole call.** Recording, listening and
  barge-in reuse the `MediaStream` opened when the call starts.
- **Echo cancellation only trusts the page's AudioContext.** In the original
  Windows measurements a page AudioContext was about 1% of the mic input, while
  an `<audio>` element or system speech was picked up fully (~19%). This port
  reuses the same page-playback mechanism but did not re-measure those numbers
  on macOS. So a reply is rendered to WAV and played by the page; the host uses
  `afplay` only outside a call.
- **Barge-in stops playback before it records.** The decision calls
  `source.stop()` and continues the recording already in progress.
- **A new `speak` interrupts the previous one.** Disposing the plugin kills the
  `afplay` child and the Piper worker.
- **Mode state comes from the existing log.** It is derived from `command/run`
  events, cached per `session.seq`; no new session event type is introduced.
- **Tuning lives in `~/.dsh/voice/settings.json`**, read on every request.

## Where to look when listening fails

| Stage | Typical cause |
|---|---|
| Microphone | Permission denied (`NotAllowedError`), device busy (`NotReadableError`), insecure origin |
| Recorder | Recorder state error |
| Endpoint | Peak stays below `speechRms`: the mic is muted or too quiet |
| Transcription | Voice input plugins disabled, model not prepared, or no credential for cloud recognition |
| Audio route | `GET /voice/utterance` 404 (nothing spoken this turn) or an empty WAV |
| Decode | Corrupt WAV or unsupported sample format |
| Playback | AudioContext suspended (audio not unlocked) |
| Barge-in | The peak never clears the threshold; check the echo floor first |
| Echo | Records the mic peak during each reply |

The diagnostic journal and the echo probe are hidden by default
(`SHOW_DEBUG_UI = false` in `client.js`). Every entry still goes to the browser
console (`[voice-call] … ok/failed`). A failure that ends the call shows a short
reason next to the control, with the full text in its tooltip; a playback or
route failure that only ends one turn leaves a notice.

## Limitations

- Wired for macOS only; use the original
  [dsh-voice](https://github.com/alvenstar/dsh-voice) on Windows.
- The Piper path was not tested here (no `uv`, no model); without them the
  plugin falls back to `say`.
- No voice-picker UI: choose a voice with `DSH_VOICE_MAC_VOICE` or download one
  under System Settings → Accessibility → Spoken Content → System Voice.
- Multiple tabs share one playback owner (known limitation); switching output
  devices (for example to Bluetooth) can invalidate the echo reference.
- Pause/resume stitches two transcriptions; the seam may repeat or drop a word,
  and edits made in the composer while paused are overwritten.
- Not full duplex: barge-in stops playback after up to 1 s, so the voices overlap
  briefly.
