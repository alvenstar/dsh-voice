# Security / 安全

## What this plugin touches

- Microphone audio while a call is active. Audio stays in memory and the local
  temp directory; transcription runs on the DSH host (SenseVoice), not in the
  cloud.
- The macOS speech stack: `/usr/bin/say` renders each utterance to a local WAV,
  and `/usr/bin/afplay` plays it when no call owns playback. An optional local
  Piper worker (via `uv`) can render instead.
- `~/.dsh/voice/settings.json` for tuning; it never leaves the machine.
- No analytics, no outbound requests of its own. The speech-input plugins may
  download the SenseVoice model from Hugging Face or HF-Mirror on first use.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private
[Security Advisories](https://github.com/alvenstar/dsh-voice/security/advisories/new)
and include the DSH version, macOS version, and reproduction steps.

## 中文

- 通话期间会读取麦克风。录音只在内存和本机临时目录，转写在 DSH 本机完成，不上云。
- 播放走 macOS 的 `/usr/bin/say`（合成到本地 WAV）和 `/usr/bin/afplay`；也可以
  选用本地 Piper worker。
- 参数文件 `~/.dsh/voice/settings.json` 只在本机。
- 插件本身没有遥测、没有外发请求；语音输入插件首次使用时会从 Hugging Face 或
  HF-Mirror 下载 SenseVoice 模型。

发现安全问题请不要开公开 issue，用 GitHub 的
[Security Advisories](https://github.com/alvenstar/dsh-voice/security/advisories/new)
私密报告，附上 DSH 版本、macOS 版本和复现步骤。
