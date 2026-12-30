# dsh-voice-mac

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A macOS port of [alvenstar/dsh-voice](https://github.com/alvenstar/dsh-voice) for
DeepSeek Harness: the agent answers out loud.

The browser half — the call loop, barge-in, pause/resume, diagnostics — is the
original platform-neutral code, with three port-level changes: the macOS
microphone hint, the idle button label 通话 (the name the docs always used), and
a notice after two turns with no spoken audio. The host half was
rewritten: Windows SAPI5/PowerShell became the built-in `say` command for
synthesis and `afplay` for playback.

```
/voice        turn spoken replies on
/voice off    turn them off and stop a host-side utterance (a reply already playing in a call stops when you end the call)
```

The composer gains a 通话 button: press it, talk, pause, and the transcript is
sent for you; capture re-arms once the turn settles, so the discussion keeps
going without the keyboard. A 暂停 button stops listening and releases the
microphone without ending the call: the half sentence is transcribed into the
input box as a draft, and 继续 re-arms the microphone. While the reply plays, the
same microphone keeps listening: speak over it and playback stops, and that
interruption is recorded as the next utterance. A cough, rain or another voice
can still trigger one false barge; the reply then resumes from where it stopped,
and short noise transcripts are ignored. A hidden diagnostic journal records
every stage and mirrors it to the console; the panel is hidden by default
(`SHOW_DEBUG_UI = true` in `client.js` shows it). A failure that ends the call
shows a short reason next to the control (full text in its tooltip); a playback
or route failure that only ends one turn leaves a notice. Two silent turns in a
row add a reminder to send `/voice`, while a dictation-only call keeps running.

While the mode is on, a prompt section asks for short spoken-style replies and a
`speak` call at the end of each turn. The `speak` tool reads one passage and
interrupts whatever was playing before.

## Engines

1. **macOS system voice** — `say` renders one utterance to a temporary WAV and
   publishes it for the page. Chinese passages prefer a downloaded
   Premium/Enhanced voice (Lilian, Yue, …), then Tingting / Li-mu / Yu-shu;
   other languages use the system default voice, which already follows the
   Mac's language settings. Measured here: 0.6–1.2 s per sentence, depending on
   the voice.
2. **Piper** (optional) — a resident Python worker (`piper-worker.py`) loads a
   local neural voice once and synthesises offline. It is used when
   `DSH_VOICE_MAC_ENGINE=piper`, or as the fallback when `say` fails. It needs
   `uv` and a model at `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx`.
3. **System default voice** — the same `say` path without a selected voice; the
   last fallback when Piper is unavailable.

## Requirements

- macOS 12 or newer (`say`, `afplay`).
- DSH **0.4.0-rc.1** or newer in the 0.4 line (checked against 0.4.0-rc.2; last
  re-tested on macOS at 0.3.0-rc.3) with the shipped **Voice input** plugins
  enabled; they provide transcription (local SenseVoice or DeepSeek cloud, per
  the selected provider) and the `speech` remote this bundle uses. In DSH 0.4
  the recogniser defaults to automatic cloud recognition when an account or API
  key is available; choose SenseVoice in the bundle details to keep recordings
  local.
- Optional: [uv](https://docs.astral.sh/uv/) plus a Piper model for the neural
  voice.

## Verification status

Re-verified on this machine after the DSH **0.3.0-rc.3** upgrade (macOS 26.6.2,
arm64, 2026-12-17): the bundle is active, the `/voice` prompt section is
injected, the `speak` tool works (`say:Lilian (Premium)`), the client slot entry
`voice-call-mac` is registered, and a live hands-free call ran end to end —
speak → transcribe → reply → read aloud, barge-in, and pause/continue. The
earlier 0.2.2-rc.5 verification covered the HTTP routes, page-owned playback
skipping `afplay`, and the client slot. The silent-WAV guard is covered by
`test/silent-voice.mjs`; `npm test` runs the host smoke tests and that guard.

0.2.1 adds DSH 0.4 support: the manifest range becomes `^0.4.0-rc.1` and the
client resolves the speech remote with the `remote:speech` service key. It was
re-run on macOS 26.6.2 with DSH 0.4.0-rc.2 on 2026-12-30: the bundle loads, the
`/voice` prompt section is injected, `speak` works and the client slot
registers. The last live call (barge-in, pause/continue) was on 0.3.0-rc.3.

Not exercised here: the Piper engine (no `uv` or model installed) and the
plugin-detail page/screenshots (the authenticated page is not reachable from
outside the app).

## Install

**Plugins → Add plugin**, or

```
plugin_manager { action: "install_bundle", target: "<absolute path to this directory>" }
```

Plain ESM, no build step, no runtime dependency beyond Node built-ins.

## Configuration

| Variable | Default | Effect |
|---|---|---|
| `DSH_VOICE_MAC_VOICE` | unset | Force one installed voice name (see `say -v '?'`); it wins over the settings file. Unset means automatic: a Chinese Premium/Enhanced voice, then Tingting; other languages use the system default |
| `DSH_VOICE_MAC_ENGINE` | `auto` | `auto`, `say` (system voice only) or `piper` (Piper first) |
| `DSH_VOICE_PIPER_MODEL` | `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx` | Piper model path |

Endpoint, barge-in window and level thresholds are tuned in
`~/.dsh/voice/settings.json` (see `INSTALL.md`). The same file accepts a
`voice` field — a name from `say -v '?'` such as `Lilian (Premium)` — read on
every utterance, so switching voices needs no restart. Add extra macOS voices under
**System Settings → Accessibility → Spoken Content → System Voice → Manage
Voices**, then restart DSH: the installed-voice list is probed once per run.
`DSH_VOICE_MAC_VOICE` must match `say -v '?'`; an unknown name is ignored and
reported in the host log.

See `docs/DETAIL.en.md` (English) or `docs/DETAIL.md` (中文) for behavior and
limitations, `INSTALL.md` for installing this bundle together with the
voice-input plugins it depends on, and run `node test/host-smoke.mjs` from a
source checkout for the host-half smoke test (`test/` is not included in npm
packs).

---

# dsh-voice-mac（中文）

[alvenstar/dsh-voice](https://github.com/alvenstar/dsh-voice) 的 macOS 移植版：
让 DeepSeek Harness 的智能体开口说话。

浏览器那一半（通话、打断、暂停/继续、诊断）沿用原版与平台无关的代码，只做了
三处移植改动：macOS 的麦克风提示、空闲时按钮改回文档一直使用的「通话」、连续
两轮没有朗读时在按钮旁显示提示；宿主端重写为 macOS 内置的 `say` 合成、`afplay`
播放。

```
/voice        开启语音模式
/voice off    关闭并停止宿主端的朗读（通话中页面正在播的回复，挂断后停止）
```

输入框会多出一个「通话」按钮：点一下、说话、停顿，转写会自动发送；一轮结束后
自动重新开麦，不用碰键盘。「暂停」会停止听写并释放麦克风，但通话不挂断——已经
说的半句会转写进输入框，点「继续」接着录后半句，下一次说完合成一句发送。回复
播放期间同一路麦克风继续监听：你插话它就停，打断的那句话会成为下一句输入。
咳嗽、雨声或别人说话仍可能误触一次：朗读会从断点接着念，很短的噪声转写会被
忽略。所有阶段都会写进浏览器控制台；诊断面板默认隐藏（把 `client.js` 里的
`SHOW_DEBUG_UI` 改成 `true` 显示）。致命失败会结束通话，并在按钮旁显示一句原因
（悬停看全文）；只影响这一轮的播放/音频路由失败会留下一条提示。连续两轮没有朗读
会在按钮旁提示发送 `/voice`，只想转写不用朗读时通话照常继续。

语音模式开启时，提示词会要求口语化、短句，并在每轮结尾调用 `speak` 朗读 1–3
句；再次调用会打断上一段。

## 朗读引擎

1. **macOS 系统音色**：`say` 先把一句合成到临时 WAV，再发布给页面。中文优先用
   下载的 Premium/Enhanced 音色（如 Lilian、Yue），其次婷婷（再 Li-mu / Yu-shu），
   其它语言用系统默认音色（跟随 Mac 的语言设置）。本机实测每句约 0.6–1.2 秒，
   取决于音色。
2. **Piper（可选）**：常驻 Python worker（`piper-worker.py`），本地神经 TTS、
   完全离线。设 `DSH_VOICE_MAC_ENGINE=piper` 时优先用它，`say` 失败时也会回退
   到它。需要 `uv` 和
   `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx`。
3. **系统默认音色**：同一个 `say` 路径、不指定音色，作为最后的兜底。

## 环境要求

- macOS 12 或更新版本（`say`、`afplay`）。
- DSH **0.4.0-rc.1** 起的 0.4 线（已对照 0.4.0-rc.2 核对；上一次在 macOS 上重新验证是
  0.3.0-rc.3），并启用官方 **语音输入** 系列插件；它们提供转写（本地 SenseVoice 或
  DeepSeek 云端，取决于所选识别服务）和本插件调用的 `speech` remote。DSH 0.4 默认在有
  DeepSeek 账号或 API Key 时走云端识别；想让录音留在本机，在插件详情里选本地 SenseVoice。
- 可选：[uv](https://docs.astral.sh/uv/) 和 Piper 模型，用于神经音色。

## 验证情况

升级到 DSH **0.3.0-rc.3** 后已重新验证（macOS 26.6.2、arm64，2026-12-17）：插件
已启用，`/voice` 提示段正常注入，`speak` 工具正常（`say:Lilian (Premium)`），客户端
插槽项 `voice-call-mac` 已注册；并且实际跑通了一次完整的免手通话——说话、转写、
回复、朗读，以及插话打断和暂停/继续。更早的 0.2.2-rc.5 验证覆盖了 HTTP 路由、页面
接管播放时不调用 `afplay` 和客户端插槽。静音 WAV 的保护由 `test/silent-voice.mjs`
覆盖；`npm test` 会跑宿主冒烟测试和这条保护。

0.2.1 增加 DSH 0.4 支持：清单范围改为 `^0.4.0-rc.1`，客户端改用 `remote:speech` 服务键取
语音服务。2026-12-30 在 macOS 26.6.2、DSH 0.4.0-rc.2 上重新实测：插件加载成功、
`/voice` 提示段注入、`speak` 正常、客户端插槽注册成功。上一次完整的真实通话（打断、
暂停/继续）是在 0.3.0-rc.3 上测的。

本机未验证：Piper 引擎（没装 `uv` 和模型），以及插件详情页和截图（认证页面无法
从应用外部打开）。

## 安装

**Plugins → Add plugin**，或

```
plugin_manager { action: "install_bundle", target: "<这个目录的绝对路径>" }
```

纯 ESM，无构建步骤，运行时只依赖 Node 内置模块。

## 配置

| 环境变量 | 默认 | 作用 |
|---|---|---|
| `DSH_VOICE_MAC_VOICE` | 未设置 | 强制指定一个已安装的音色名（可用 `say -v '?'` 查看），优先于设置文件；不设置时中文优先 Premium/Enhanced，其次婷婷，其它语言用系统默认 |
| `DSH_VOICE_MAC_ENGINE` | `auto` | `auto`、`say`（只用系统音色）或 `piper`（优先 Piper） |
| `DSH_VOICE_PIPER_MODEL` | `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx` | Piper 模型路径 |

判停时长、打断窗口和各项阈值在 `~/.dsh/voice/settings.json` 里调（见
`INSTALL.md`）。同一个文件还可以写 `voice` 字段（`say -v '?'` 里的名字，例如
`Lilian (Premium)`），每次朗读都会重新读取，换音色不用重启。想加音色去 **系统设置 → 辅助功能 → 朗读内容 → 系统声音 → 管理
声音** 下载，然后重启 DSH（已安装音色列表每次运行只探测一次）。
`DSH_VOICE_MAC_VOICE` 的名字必须和 `say -v '?'` 完全一致；写错会被忽略并在宿主
日志里提示。更多说明见 `docs/DETAIL.md`；在源码目录里可以跑
`node test/host-smoke.mjs` 做宿主端冒烟测试（`test/` 不会打进 npm 包）。
