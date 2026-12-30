# dsh-voice

[![check](https://github.com/alvenstar/dsh-voice/actions/workflows/check.yml/badge.svg)](https://github.com/alvenstar/dsh-voice/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/alvenstar/dsh-voice?display_name=tag)](https://github.com/alvenstar/dsh-voice/releases)

Voice mode for DeepSeek Harness: the agent answers out loud. The browser half is
platform-neutral; the Windows host half uses SAPI5/PowerShell, and a macOS port
lives in [`macos/`](macos/README.md) with a `say`/`afplay` host half.

```
/voice        turn spoken replies on
/voice off    turn them off and stop the current utterance
```

The composer gains a 通话 button: press it, talk, pause, and the transcript is
sent for you; capture re-arms once the turn settles, so the discussion keeps
going without the keyboard. A 暂停 button stops listening and releases the
microphone without ending the call: the half sentence is transcribed into the
input box as a draft, and 继续 re-arms the microphone so the rest joins it.
While the reply plays, the same microphone keeps listening: speak over it and
playback stops, and that interruption is recorded as the next utterance. Rain,
music or another voice can still trigger one false barge; the reply then resumes
from where it stopped, and short noise transcripts are ignored. A
hidden diagnostic journal records every stage of the call — microphone,
recorder, endpoint, transcription, audio route, decode, playback, barge-in and
echo; set `SHOW_DEBUG_UI = true` in `client.js` to show its buttons. Failures
still name their stage next to the control.

While the mode is on, a prompt section asks for short spoken-style replies and
a `speak` call at the end of each turn. The `speak` tool reads one passage and
interrupts whatever was playing before.

Speech comes from a resident Piper worker (local neural TTS, offline, 46-129 ms
per sentence) and falls back to Windows System.Speech when Piper is unavailable.

The input half is the official `voice-input` plugin; enable it under **Plugins**
to get a full spoken exchange. In DSH 0.4 the recogniser defaults to automatic
(DeepSeek cloud when an account or API key is available, local SenseVoice
otherwise); choose SenseVoice in the bundle details to keep recordings local.

See `docs/DETAIL.en.md` for behavior and limitations, and `INSTALL.md` for
installing this bundle together with the voice-input plugins it depends on.
Endpoint, barge-in window and level thresholds are tuned in
`~/.dsh/voice/settings.json` (see the Tuning section of `INSTALL.md`).

## macOS

A macOS port lives in [`macos/`](macos/README.md). It keeps the call loop,
barge-in and pause behavior, replaces the host half with the macOS system voice
(`say`) and `afplay`, prefers downloaded Premium voices, and re-asserts page
playback ownership during a call so a plugin reload cannot make the host speak
into an open microphone. Install it with the same **Plugins → Add plugin** flow,
choosing the `macos/` directory.

## Requirements

- Windows 10/11 for the root bundle; macOS 12+ for the port in `macos/`.
- DSH 0.4 (0.4.0-rc.1 or newer in the 0.4 line) with the shipped **Voice input**
  plugins enabled; they provide transcription (local SenseVoice or DeepSeek
  cloud, per the selected provider) and the speech remote this bundle uses.
- Optional: a Piper voice model at
  `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx` for the offline neural voice;
  without it the Windows system voice is used.

## Install

**Plugins → Add plugin**, or

```
plugin_manager { action: "install_bundle", target: "<absolute path to this directory>" }
```

Plain ESM, no build step, no runtime dependency beyond Node built-ins.

---

# dsh-voice（中文）

[![check](https://github.com/alvenstar/dsh-voice/actions/workflows/check.yml/badge.svg)](https://github.com/alvenstar/dsh-voice/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/alvenstar/dsh-voice?display_name=tag)](https://github.com/alvenstar/dsh-voice/releases)

DeepSeek Harness 的语音模式：让智能体开口说话。

```
/voice        开启语音模式
/voice off    关闭并立刻打断当前朗读
```

输入框会多出一个「通话」按钮：点一下、说话、停顿，转写会自动发送；一轮结束后自动重新开麦，不用碰键盘。「暂停」会停止听写并释放麦克风，但通话不挂断——已经说的半句会转写进输入框，点「继续」接着录后半句，下一次说完合成一句发送。回复播放期间同一路麦克风继续监听：你插话它就停，打断的那句话会成为下一句输入。雨声、音乐或别人说话仍可能误触一次：朗读会从断点接着念，很短的噪声转写会被忽略。诊断日志默认隐藏（`client.js` 里的 `SHOW_DEBUG_UI`），失败原因仍会显示在按钮旁，完整日志在控制台。

语音模式开启时，提示词会要求口语化、短句，并在每轮结尾调用 `speak` 朗读 1–3 句；再次调用会打断上一段。

朗读优先用常驻的 Piper worker（本地神经 TTS，离线，每句 46–129 毫秒），不可用时回退到 Windows System.Speech。

输入那一半是官方 `voice-input` 插件；在 **Plugins** 里启用它才能完成整段语音对话。DSH 0.4 的识别服务默认是“自动”（有 DeepSeek 账号或 API Key 时走云端，否则走本地 SenseVoice）；想让录音留在本机，在插件详情里选本地 SenseVoice。

行为与限制见 `docs/DETAIL.md`，安装与分享说明见 `INSTALL.md`。判停时长、打断窗口和各项阈值在 `~/.dsh/voice/settings.json` 里调（见 `INSTALL.md` 的「调参」一节）。

## macOS

macOS 移植版在 [`macos/`](macos/README.md)。通话、打断、暂停这些行为不变；宿主端换成
macOS 系统音色（`say`）加 `afplay`，优先用下载的 Premium 音色，并在通话期间持续重申
页面播放权，避免插件重载后宿主在开麦时自己出声。安装方式同样是 **Plugins → Add
plugin**，选 `macos/` 目录。

## 环境要求

- Windows 10/11 用根目录这个包；macOS 12+ 用 `macos/` 里的移植版。
- DSH 0.4（0.4.0-rc.1 起）并启用官方 **语音输入** 系列插件；它们提供转写（本地 SenseVoice 或 DeepSeek 云端，取决于所选识别服务）和本插件调用的语音服务。
- 可选：Piper 模型 `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx`；没有就用系统音色。

## 安装

**Plugins → Add plugin**，或

```
plugin_manager { action: "install_bundle", target: "<这个目录的绝对路径>" }
```

纯 ESM，无构建步骤，运行时只依赖 Node 内置模块。

