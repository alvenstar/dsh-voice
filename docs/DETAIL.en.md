# Voice conversation

Make the conversation go from reading text to hearing and speaking.

## Which half this fills

DSH already has the **input** half: the shipped `voice-input` plugins record the
microphone, transcribe (DSH 0.4 defaults to automatic: DeepSeek cloud when an
account or API key is available, local SenseVoice `sensevoice-onnx/model.int8.onnx`,
228 MB otherwise) and put the text in the composer. The missing half is **output** — the
agent saying the reply out loud.

This bundle adds the output half:

| Component | Role |
|---|---|
| `/voice` | Turns voice mode on; `/voice off` turns it off and stops the current utterance |
| `speak` tool | Reads one passage, up to 1200 characters; a second call interrupts the first |
| Prompt section | While on, asks for spoken-style replies, short sentences, one thing at a time, and a 1–3 sentence spoken conclusion at the end |

## Three engines, tried in this order

**1. Microsoft Xiaoxiao (natural, preferred)**

The Windows 11 natural voice, registered as a SAPI5 engine through
[NaturalVoiceSAPIAdapter](https://github.com/gexgd0419/NaturalVoiceSAPIAdapter).

| Item | Location |
|---|---|
| Voice package (extracted, not installed) | `~/.dsh/voice/xiaoxiao/MicrosoftWindows.Voice.zh-CN.Xiaoxiao.1/` |
| Adapter (local voice path points one level up) | `~/.dsh/voice/adapter/NaturalVoiceSAPIAdapter_v0.2.11/` |

**The MSIX cannot be installed directly.** Microsoft key-binds the Narrator
natural voices: installed that way only Narrator can use them, and third-party
APIs cannot see them. Extract the package to a folder and let the adapter read it.

Verify:

```powershell
Add-Type -AssemblyName System.Speech
(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() |
  ForEach-Object { $_.VoiceInfo.Name }
```

Seeing `Microsoft Xiaoxiao` means it works. To change the voice, extract another
package under the same parent; `DSH_VOICE_SAPI_VOICE` selects the name this
bundle asks for.

**2. Piper (local neural TTS, when Xiaoxiao is unavailable)**

A resident Python worker (`piper-worker.py`) loads the voice once, then each
sentence is one forward pass.

| Metric | Measured |
|---|---|
| Model load | 313 ms (once per session) |
| Per sentence | 46–129 ms |
| Model | `zh_CN-huayan-medium`, 63 MB |

The model lives at `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx` and needs `uv`.

**3. Windows System.Speech (last fallback)**

Used automatically when the first two are unavailable. Instant, zero
dependencies, but robotic (Huihui / Yaoyao / Kangkang tier).

**Excluded: Edge online voices.** On this machine the link to Microsoft was
throttled: 1.6–3.8 s per sentence, getting slower, unusable for a conversation.

## How to use

1. Enable **语音对话** (Voice conversation) under **Plugins**.
2. Enable the input half: the shipped **Voice input** plugins (they provide the
   transcription service).
3. Send `/voice` in a session; replies become spoken-style and are read aloud.

### The call (hands-free)

A **通话** (Call) button appears left of the composer and wires the whole loop:

```
Call → open the microphone once → 1.5 s of silence ends the utterance →
local transcription → auto-send → wait for the turn → speak through the page's
AudioContext → keep listening while it speaks; the moment you talk, playback
stops and your sentence is recorded …
```

- Detection uses RMS: above 0.012 counts as speech, below 0.005 for longer than
  1500 ms counts as finished (room for thinking pauses).
- One utterance is capped at 40 seconds; at the cap it is submitted and sent.
- **Barge-in**: while the reply plays the same microphone is measured. Once
  400–500 ms of a 1-second window is above the threshold (400 ms on this
  machine, 500 ms by default), playback stops and the same stream records your
  sentence — no second `getUserMedia`, no quiet-gap wait. The first frame uses
  the same floor, so speech at the very beginning counts.
- The threshold adapts: the 30th percentile of the last 2 seconds is the noise
  floor, threshold `max(bargeFloor, floor × 2.5)`; steady rain or a fan raises
  it instead of counting as speech. `bargeFloor` defaults to 0.005 and is 0.02
  on this machine.
- **Pre-roll**: recording starts at 60% of that threshold, so a softer lead-in
  word ("好的" before a louder "停吧") is kept; confirmation still needs the full
  threshold.
- **False-trigger rollback**: if the transcript is empty, too short, a filler
  repeat or another script ("The", "嗯嗯", "は看"), the reply resumes from the
  point where it stopped instead of losing the rest; a 2-second hold and a
  temporary floor bump (up to 2× `bargeFloor`) keep the same noise from cutting
  it again. Real speech still interrupts after the hold.
- After a reply, listening resumes after a 300 ms tail guard (it only affects
  detection, not recording) instead of a 1.1 s quiet wait.
- `useSessionStatus` decides when the turn is over; without the hook a 20 s
  fallback re-arms.
- A second **Call** click hangs up: it releases the microphone, stops the
  current playback and tells the host to take playback back.
- **Pause / Continue**: pause stops listening, transcribes the half sentence
  into the input box as a draft (not submitted), releases the microphone and
  keeps the call alive; continue re-arms, and the next completed utterance joins
  both halves and submits them as one sentence. While paused, the agent's reply
  still plays; it just no longer hears you.

Voice mode must be on with `/voice`; otherwise the call is input + auto-send
only and nothing is spoken.

## Technical notes

- **Speech goes through stdin, never a command line.** User text never enters a
  `powershell -Command` string; Piper uses a JSON-lines protocol.
- **Formatting is stripped first.** Code blocks are dropped, links keep their
  text, headings/lists/emphasis markers are removed, table pipes become pauses.
- **One microphone for the whole call.** `getUserMedia` runs once at call start;
  recording, detection and barge-in share that `MediaStream`, and each utterance
  only rebuilds the `MediaRecorder`. Barge-in therefore needs no second grant and
  works on devices that allow one stream.
- **Echo cancellation only trusts the page's AudioContext.** Measured: playing
  through the page's AudioContext leaves about 1% of the echo in the
  microphone; `<audio>` and system synthesis leave about 19%. So playback must be
  an `AudioBufferSourceNode`.
- **Barge-in stops playback, then keeps recording.** Pre-roll starts on the first
  loud frame; on confirmation `source.stop()` runs and the already-running
  recording joins the detection loop.
- **The host interrupts by default too.** A new `speak` kills the previous
  player; disabling the plugin kills the worker and playback.
- **No new event types.** Voice mode is derived from the `command/run` events
  the command service already records, cached by `session.seq`.
- **Tuning.** Endpoint, utterance cap, barge window and level thresholds live in
  `~/.dsh/voice/settings.json`; `settings.example.json` ships with the bundle and
  the field table is in `INSTALL.md`. Refresh the page after editing.

## Where to look when it fails

Every stage writes to one journal; a failing stage opens the panel by itself:

| Stage | What it records | Typical failure |
|---|---|---|
| Microphone | `getUserMedia` and the real parameters (device, echo cancellation, noise suppression, gain, sample rate) | permission denied, device busy, insecure page |
| Recorder | whether `MediaRecorder` started, clip length, peak | recorder in a bad state |
| Endpoint | why the sentence ended: 1500 ms silence, 40 s cap, or the threshold never crossed | peak always below `SPEECH_RMS` means a quiet mic or a muted one |
| Transcription | text from the selected recogniser (local SenseVoice or DeepSeek cloud), or the error | Voice input not enabled, model not ready, or no credential for cloud recognition |
| Audio route | `GET /voice/utterance` status, `x-voice-rev`, byte count | 404 (no spoken reply this turn), empty WAV |
| Decode | duration, sample rate, channels | corrupt WAV |
| Playback | AudioContext state and duration | suspended context (audio not unlocked) |
| Barge listener | whether the call's microphone is measured, the 1 s / 500 ms rule, the adaptive threshold | no microphone (call not established); suspended context reads 0 |
| Barge-in | 500 ms accumulated above the threshold stops playback; records echo floor, peak and threshold | a peak below the threshold can never interrupt |
| Echo | microphone peak during each reply | a peak hugging the threshold means headphones or a quieter room |

The diagnostic panel and echo probe are hidden by default (`SHOW_DEBUG_UI =
false`); set it to `true` to bring them back. Entries still go to the browser
console (`[voice-call] … ok/failed`), and a failure reason also shows next to
the call button.

## Progress and field results (2026-12-05/06)

**Done**: `/voice` switch, `speak` tool, Xiaoxiao voice, the voice discussion loop
(VAD endpoint → local transcription → auto-send → speech → re-arm) and the
diagnostic journal. Hanging up cancels in-flight transcription and playback;
late callbacks from an old turn cannot write a draft or grab the microphone.

**Barge-in work**:

- One microphone for the whole call; recording, endpoint and barge listener
  share the stream.
- Barge rule: 30th percentile of the last 2 s as the noise floor, threshold
  `max(bargeFloor, floor × 2.5)`; 400 ms (500 ms default) in a 1 s window stops
  playback and records on the same stream.
- Pre-roll starts at 60% of the barge threshold, keeping a softer first word.
- No 1.1 s quiet wait after a reply, only a 300 ms tail guard.
- Empty, filler, short or non-Chinese/English transcripts resume the reply from
  where it stopped; a 2 s hold and a temporary floor bump follow.
- A `keepalive` GET resets the host's page-playback flag on refresh/close.

**Host bug fixed**: `/voice/call` had been registered as a `resource`, which only
answers GET/HEAD; the page's POST got 405, `callActive` stayed false and the host
spoke over the page with its own player. It is now a raw `node:http` handler at
`/voice/playback` (GET `?on=1|0` or POST JSON); the audio route is
`/voice/utterance` and `x-voice-rev` is a run id plus a counter instead of a byte
length, so two equal-length replies cannot be mistaken for the same audio.

**Key measurement**: page AudioContext playback leaves ~1% echo in the
microphone; `speechSynthesis` leaves ~19%. Chromium's echo canceller only uses
AudioContext output as its reference.

**Conclusion**: for "interrupt any time", playback must go through the page's
AudioContext, not system synthesis.

**Field test (2026-12-06)**: final 0.02 floor, 400 ms confirmation. A 25.3 s
reply was interrupted at second 10 by a normally-spoken "明白"; a 15 s reply was
interrupted at second 9 with the full "好的停吧" (the softer "好的" was kept).
Earlier 600 ms was cough-safe but missed short words; 400 ms caught the word but
also the cough; a spectral-flatness gate rejected normal speech and was removed.
Rain could still trigger one false barge; the reply then resumes and a 2 s hold
keeps it from stuttering.

**Edges added**:

1. A microphone that is unplugged or switched away is reported and the call ends;
   it is never faked as listening.
2. A transcription that never answers is abandoned after 30 s and listening
   continues.
3. Empty transcription keeps the call alive.
4. Refresh/close resets the host's page-playback flag.

**Not covered**:

1. `callActive` is host-global: two tabs starting calls fight over playback.
2. Switching the output device (e.g. Bluetooth) can break the echo reference;
   start the call again.
3. The call button does not check voice mode: without `/voice` it only does
   input, no spoken replies.

## Limitations

- Windows only for now; see `../../macos/README.md` for the macOS port.
- The pause seam is a separate transcription; joining it can duplicate or drop a
  character, and edits made in the input box while paused are overwritten by the
  joined result.
- No true full duplex: barge-in stops playback on a threshold, it does not talk
  and listen at once; confirmation can take up to 0.4–0.5 s, during which the
  reply keeps playing over you. Pre-roll keeps the start of the recording.
- Voices are changed by swapping models; there is no voice picker in the plugin.
