# Installation and sharing guide / 安装与分享说明

> English first, 中文在后。 / English first, Chinese below.

For whoever receives this zip. The bundle is the **output half only** — it makes the agent speak, and adds the call loop and barge-in. Speech input, the recognition model, and the natural voices are **not included** and must be prepared on the target machine.

Tested on: Windows 11, DSH **0.2.2-rc.5** (2026-12-06).

## For an agent given this folder

1. Read `README.md` and this file first; the bundle is code, not a complete product.
2. Check the DSH version. A very different release may break the client-plugin API.
3. With the Plugin Manager tool, enable these shipped rows if they are disabled (confirm with the user first — this changes the whole profile):
   - `include:speech-to-text`
   - `include:speech-to-text-sensevoice`
   - `include:api-speech-to-text`
   - `include:ui-voice-input`
4. Install this directory:
   `plugin_manager { action: "install_bundle", target: "<absolute path to this folder>" }`
5. Ask the human to allow the microphone and to let SenseVoice download its model on first use — neither can be done from the CLI.
6. Verify: `/voice`, click 通话, speak a sentence, pause, then interrupt while it speaks.

## 1. DSH and speech input

1. Install and open DSH.
2. Open **Plugins** and enable the four shipped speech-input plugins:
   - **Speech recognition** (`@deepseek-ai/dsh-experimental-speech-to-text`)
   - **SenseVoice local recognition** (`...-speech-to-text-sensevoice`)
   - **Speech transcription API** (`...-api-speech-to-text`)
   - **Voice input** (`...-client-ui-voice-input`)
3. On the first transcription SenseVoice downloads its local model (a few hundred MB; network required). Retry or switch the download source in the recording UI; a fully offline deployment needs its own model directory.

Without these four, the bundle can still speak, but cannot hear you; the call button reports that the transcription service is unavailable.

## 2. Install this bundle

1. Unzip `dsh-voice-0.4.0.zip` to get the `dsh-voice` directory.
2. DSH → **Plugins → Add plugin**, select that directory, then enable **语音对话** (Voice conversation).
3. Open any session, send `/voice`, then click **通话** (Call) next to the composer.

## 3. Optional: better voices

The default is the Windows system voice — instant, but robotic.

- **Microsoft Xiaoxiao (natural)**: download the Windows natural voice, extract the MSIX (it cannot be installed directly) and register it with [NaturalVoiceSAPIAdapter](https://github.com/gexgd0419/NaturalVoiceSAPIAdapter). Exact paths are in `docs/DETAIL.md`.
- **Piper (offline neural)**: install [uv](https://docs.astral.sh/uv/) and place `zh_CN-huayan-medium.onnx` at `~/.dsh/voice/piper/`; the bundle falls back to the system voice when it is unavailable.

## 4. Verify

1. Send `/voice`; a reply should be spoken.
2. Click **Call**, say a sentence, pause ~1.5 s — it should submit by itself.
3. While it is speaking, say 「明白」 — playback should stop and recording should start.
4. Press **Pause**: listening stops and the microphone is released; **Continue** resumes.

The diagnostic journal and echo probe are hidden (`SHOW_DEBUG_UI` in `client.js`). Failures still show next to the control, and the full journal goes to the browser console (`[voice-call] …`).

## 5. Troubleshooting

| Symptom | Check first |
|---|---|
| No speech output | Did you send `/voice`? System volume/output device? After `/voice off`, turn it on again |
| No transcript | Are the four speech-input plugins enabled? Has the SenseVoice model finished downloading? |
| Microphone does not open | Windows privacy settings allow desktop apps; allow the browser; the page must be `https://` or `127.0.0.1` |
| Barge-in too eager / too dull | `BARGE_ACTIVE_MS` (accumulated window) and the threshold `max(0.005, echoFloor × 2)` in `client.js` |
| Sentences submitted too early | Raise `SILENCE_MS` (default 1500 ms) |
| Long sentences cut | Raise `MAX_MS` (default 40 s) |
| Double playback / 405 | DSH version mismatch or the host did not reload; restart DSH |

## 6. macOS (untested)

This bundle is wired for Windows. It can be ported, but not by simply reading the docs:

- `playWav` in `index.js` spawns PowerShell; on macOS it must play with `afplay <file>` or another player.
- SAPI/System.Speech is unavailable; use Piper (`uv run --with piper-tts`) or another local CLI voice.
- The browser half (call loop, barge-in, pause) is platform-neutral and should work unchanged.
- Verify that the SenseVoice provider ships a working sherpa-onnx build for macOS before promising speech input.

A capable agent with file access can make these changes, but the result is **not tested**; treat the list above as the porting checklist, not as an automatic adaptation.

## 7. Tuning (optional)

The plugin reads `~/.dsh/voice/settings.json` on every request. Copy
`settings.example.json` there and edit it; then refresh the page (a call keeps
the values it started with).

| Field | Default | Effect |
|---|---|---|
| `silenceMs` | 1500 | Silence before auto-submit; raise it for longer thinking pauses |
| `maxMs` | 40000 | Hard cap per utterance (max 120000) |
| `bargeWindowMs` | 1000 | Sliding window used for barge-in |
| `bargeActiveMs` | 500 | Speech needed inside the window to cut playback; raise it to resist coughs |
| `tailGuardMs` | 300 | Warm-up after a reply before listening |
| `speechRms` | 0.012 | Level that starts an utterance while listening |
| `silenceRms` | 0.005 | Level that counts as silence |
| `bargeFloor` | 0.005 | Lowest barge threshold; raise it in a noisy room |

Out-of-range values are ignored and the default is used.

## 8. Compatibility

- Tested on DSH **0.2.2-rc.5** (Windows 11).
- `package.json` declares `engines.dsh: ">=0.2.2-rc.5 <0.3.0"`; DSH's plugin manager reports or refuses versions outside it. A local `link:` install can bypass that check, so treat the range as the contract.
- The Host half uses `ctx.tools`, `ctx.systemPrompt`, `ctx.webServer` and `ctx.commands`; the client half uses the module loader, the `conversation.input.left` slot, `inputActions`, `useSessionStatus` and the `speech` remote. Slots and remotes are internal APIs; a DSH release may rename or change them.
- After a DSH upgrade: test `/voice`, a call, barge-in and pause. If a slot or remote changed, update the plugin and widen the range only after that test.

## 9. Sharing boundaries

- The package contains only the plugin code, docs, icon and license (MIT). It does **not** contain DSH, SenseVoice/Piper models, or Windows voice packages.
- Everything runs locally: audio stays in memory and the local temp directory; transcription runs on the host, not in the cloud.
- Large DSH version differences may break the client-plugin API; prefer a DSH close to the tested version.
- To publish this bundle, see `docs/PUBLISH.md`; the package already declares `engines.dsh` and Windows-only platform support.

---

# 安装与分享说明

给拿到这个压缩包的人。插件本体只包含「输出这一半」——让 Agent 开口说话、支持通话和打断；**语音输入、语音识别模型、自然音色都不在包里**，需要对方在自己机器上准备好。

测试环境：Windows 11、DSH **0.2.2-rc.5**（2026-12-06）。

## 给智能体的安装清单

1. 先读 `README.md` 和本文件；这个包是插件，不是完整产品。
2. 检查 DSH 版本；版本差异过大时客户端插件 API 可能不兼容。
3. 如果有 Plugin Manager 工具，先把下面四个官方行启用（会改动整个 profile，先征求用户同意）：
   - `include:speech-to-text`
   - `include:speech-to-text-sensevoice`
   - `include:api-speech-to-text`
   - `include:ui-voice-input`
4. 安装本目录：
   `plugin_manager { action: "install_bundle", target: "<本目录的绝对路径>" }`
5. 请用户授权麦克风，并让 SenseVoice 在第一次使用时下载模型——这两步命令行做不了。
6. 验证：`/voice`、点「通话」、说一句、停顿、再在朗读时插话。

## 一、先确认 DSH 和语音输入

1. 安装并打开 DSH。
2. 打开 **Plugins（插件）**，启用下面四个官方插件（中文名以界面为准）：
   - **语音识别**（`@deepseek-ai/dsh-experimental-speech-to-text`）
   - **SenseVoice 本地识别**（`...-speech-to-text-sensevoice`）
   - **语音转写接口**（`...-api-speech-to-text`）
   - **录音输入**（`...-client-ui-voice-input`）
3. 第一次转写时，SenseVoice 会下载本地模型（约两百多 MB，需要网络）。下载失败可以在录音界面重试或切换下载源；完全离线部署需要自己准备模型目录并配置路径。

没有这四个插件，本插件能朗读，但**听不到你说话**，通话按钮会提示转写服务不可用。

## 二、安装本插件

1. 解压 `dsh-voice-0.4.0.zip`，得到 `dsh-voice` 目录。
2. DSH → **Plugins → Add plugin**，选择这个目录；启用「**语音对话**」。
3. 打开任意会话，输入 `/voice`，然后点输入框左侧的「**通话**」。

## 三、可选：更好的音色

不装也能用，默认走 Windows 系统音色（机械但即时）。

- **微软晓晓（推荐，自然）**：需要下载 Windows 自然语音包，并用 [NaturalVoiceSAPIAdapter](https://github.com/gexgd0419/NaturalVoiceSAPIAdapter) 把它挂成 SAPI5 引擎。语音的 MSIX 不能直接安装，要解压成文件夹由适配器读取；详细路径见包内 `docs/DETAIL.md`。
- **Piper（离线神经语音）**：安装 [uv](https://docs.astral.sh/uv/)，把 `zh_CN-huayan-medium.onnx` 放到 `~/.dsh/voice/piper/zh_CN-huayan-medium.onnx`（约 63 MB）。插件会优先用 Piper，失败自动回退系统音色。

## 四、验证

1. 发 `/voice`，让助手随便回一句，看是否朗读。
2. 点「通话」，正常说一句，停顿约 1.5 秒应自动提交。
3. 助手朗读时插一句「明白」，应立刻停下并开始录你的话。
4. 通话中按「暂停」应停止听写并释放麦克风；「继续」接着听。

诊断面板和「回声测试」默认隐藏（`client.js` 里的 `SHOW_DEBUG_UI`），排查时改成 `true`；失败原因也会直接显示在按钮旁，完整日志在浏览器控制台（`[voice-call] …`）。

## 五、常见问题

| 现象 | 先看这里 |
|---|---|
| 没有朗读 | 是否发过 `/voice`；系统音量和输出设备；`/voice off` 后需重新开 |
| 没有转写 | 上面四个语音输入插件是否启用；SenseVoice 模型是否下载完 |
| 麦克风打不开 | Windows 隐私设置允许桌面应用用麦克风；浏览器地址栏允许；页面须是 `https://` 或 `127.0.0.1` |
| 打断太灵敏 / 太钝 | `client.js` 里的 `BARGE_ACTIVE_MS`（累计窗口）和阈值 `max(0.005, 回声底 × 2)` |
| 说话老被提前提交 | `SILENCE_MS`（默认 1500 毫秒）往上加 |
| 长句被切 | `MAX_MS`（默认 40 秒）往上加 |
| 宿主与页面双重朗读 / 405 | DSH 版本不匹配或宿主没重载，重启 DSH |

## 六、macOS（未实测）

这个包是按 Windows 接线的。可以移植，但不是「读一下文档就自动适配」：

- `index.js` 的 `playWav` 调用 PowerShell；macOS 上要改用 `afplay <file>` 或别的播放器。
- 没有 SAPI/System.Speech；要用 Piper（`uv run --with piper-tts`）或其他本地命令行音色。
- 浏览器那半（通话、打断、暂停）与平台无关，理论上不用改。
- 语音输入要先确认 SenseVoice 的 sherpa-onnx 有可用的 macOS 构建。

有文件权限、能力足够的智能体可以自己改，但结果**没有实测过**；上面是移植清单，不是自动适配保证。

## 七、调参（可选）

插件每次请求都会读 `~/.dsh/voice/settings.json`。把 `settings.example.json`
复制过去改成自己的值，然后刷新页面（已经开始的通话沿用启动时的值）。

| 字段 | 默认 | 作用 |
|---|---|---|
| `silenceMs` | 1500 | 说完多久自动提交；思考停顿长就往上加 |
| `maxMs` | 40000 | 单句最长时长（最多 120000） |
| `bargeWindowMs` | 1000 | 打断判定的滑动窗口 |
| `bargeActiveMs` | 500 | 窗口里要累计多少毫秒才停朗读；咳嗽多就往上加 |
| `tailGuardMs` | 300 | 朗读结束后先忽略多久再听 |
| `speechRms` | 0.012 | 开始一句话的音量门槛 |
| `silenceRms` | 0.005 | 算作静音的音量门槛 |
| `bargeFloor` | 0.005 | 打断的最低门槛；环境吵就往上加 |

超出范围的值会被忽略，回落默认值。

## 八、版本兼容

- 实测版本：DSH **0.2.2-rc.5**（Windows 11）。
- `package.json` 声明 `engines.dsh: ">=0.2.2-rc.5 <0.3.0"`；版本不符时插件管理器会提示或拒绝。本地 `link:` 安装可能绕过检查，所以把这个范围当作约定。
- 宿主端用 `ctx.tools`、`ctx.systemPrompt`、`ctx.webServer`、`ctx.commands`；客户端用模块加载器、`conversation.input.left` 插槽、`inputActions`、`useSessionStatus` 和 `speech` remote。插槽和 remote 属于内部接口，DSH 版本升级可能改名或改协议。
- DSH 升级后：先测 `/voice`、通话、打断、暂停；确认没问题再把版本范围放宽，并发布新版本。

## 九、分享边界

- 包里只有插件代码、文档、图标和许可证（MIT）；**不含** DSH、SenseVoice/Piper 模型、Windows 语音包。
- 插件全程本地：录音只在内存和本机临时目录，转写在 Host 本地完成，不经过云端。
- 对方机器上的 DSH 版本差异较大时，客户端插件的 API 可能不兼容；优先用与测试版本接近的 DSH。
- 想发布这个包，见 `docs/PUBLISH.md`；包里已经声明了 `engines.dsh` 和仅 Windows 的平台支持。
