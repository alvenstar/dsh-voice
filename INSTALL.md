# Installation and sharing guide / 安装与分享说明

> English first, 中文在后。 / English first, Chinese below.

For whoever receives this zip. The bundle is the **output half only** — it makes the agent speak, and adds the call loop and barge-in. Speech input, the recognition model, and the natural voices are **not included** and must be prepared on the target machine.

Targets DSH **0.4.0-rc.1** and was also checked against **0.4.0-rc.2** (2026-12-30). The
plugin loaded and the resident voice reply was verified on Windows 11 with
0.4.0-rc.1; the previous full hardware test of the call loop was on 0.2.2-rc.5
(2026-12-06). 0.6.0 added the shared DSH 0.3 prompt-context fix (verified through
the macOS port on 0.3.0-rc.3). 0.6.1 adds DSH 0.4 support; the macOS port was re-run on
macOS 26.6.2 with DSH 0.4.0-rc.2: bundle loads, `/voice` prompt section, `speak` and the
client slot work (the live call was last tested on 0.3.0-rc.3).

## For an agent given this folder

1. Read `README.md` and this file first; the bundle is code, not a complete product.
2. Check the DSH version. A very different release may break the client-plugin API.
3. With the Plugin Manager tool, enable these shipped rows if they are disabled (confirm with the user first — this changes the whole profile):
   - `include:speech-to-text`
   - `include:speech-to-text-sensevoice`
   - `include:speech-to-text-deepseek`
   - `include:api-speech-to-text`
   - `include:ui-voice-input`
4. Install this directory:
   `plugin_manager { action: "install_bundle", target: "<absolute path to this folder>" }`
5. Ask the human to allow the microphone; if local recognition is selected, let SenseVoice download its model on first use — neither can be done from the CLI.
   DSH 0.4's speech-input default is automatic recognition (DeepSeek cloud when an account or API key is available, local SenseVoice otherwise); pick the local provider in the bundle details to keep recordings on this machine.
6. Verify: `/voice`, click 通话, speak a sentence, pause, then interrupt while it speaks.

## 1. DSH and speech input

1. Install and open DSH.
2. Open **Plugins** and enable the shipped speech-input plugins:
   - **Speech recognition** (`@deepseek-ai/dsh-experimental-speech-to-text`)
   - **SenseVoice local recognition** (`...-speech-to-text-sensevoice`)
   - **DeepSeek cloud recognition** (`...-speech-to-text-deepseek`, new in DSH 0.4)
   - **Speech transcription API** (`...-api-speech-to-text`)
   - **Voice input** (`...-client-ui-voice-input`)
3. DSH 0.4's default recogniser is automatic: DeepSeek cloud recognition when a DeepSeek account or API key is configured, otherwise local SenseVoice. To keep recordings on this machine, open the **Voice input** bundle details and choose **SenseVoiceSmall (INT8) local recognition**; that writes `speech-to-text.defaultProvider: sensevoice-local` to the profile patch (`$DSH_HOME/profiles/<profile>/cordis.patch.yml`). With local recognition, the first transcription downloads the SenseVoice model (a few hundred MB; network required); retry or switch the download source in the recording UI.

Without these plugins, the bundle can still speak, but cannot hear you; the call button reports that the transcription service is unavailable.

## 2. Install this bundle

1. Unzip `dsh-voice-0.6.1.zip` to get the `dsh-voice` directory.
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
| No transcript | Are the speech-input plugins enabled? If local SenseVoice is selected, has its model finished downloading? If cloud recognition is selected, is a DeepSeek account or API key available? |
| Microphone does not open | Windows privacy settings allow desktop apps; allow the browser; the page must be `https://` or `127.0.0.1` |
| Barge-in too eager / too dull | `BARGE_ACTIVE_MS` (accumulated window) and the threshold `max(0.005, echoFloor × 2)` in `client.js` |
| Sentences submitted too early | Raise `SILENCE_MS` (default 1500 ms) |
| Long sentences cut | Raise `MAX_MS` (default 40 s) |
| Double playback / 405 | DSH version mismatch or the host did not reload; restart DSH |

## 6. macOS

Use the macOS port in [`macos/`](macos/README.md). It keeps the same browser half
and replaces the host half with the macOS system voice (`say`) and `afplay`; its
own `INSTALL.md` covers voice downloads, microphone permission and tuning. The
Windows bundle does not run on macOS.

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

- Targets DSH **0.4.0-rc.1** (also checked against 0.4.0-rc.2; Windows 11). The plugin loaded and the resident voice reply was verified on 0.4.0-rc.1; the last full hardware test of the call loop was on 0.2.2-rc.5. The shared prompt-context fix was verified through the macOS port on DSH 0.3.0-rc.3; the Windows host half was not re-run there. The macOS port was re-run on macOS 26.6.2 with DSH 0.4.0-rc.2: bundle loads, `/voice` prompt section, `speak` and the client slot work (the live call was last tested on 0.3.0-rc.3).
- `package.json` declares `engines.dsh: "^0.4.0-rc.1"` (accepts 0.4.0 prereleases from rc.1 and 0.4.x releases, below 0.5.0); DSH's plugin manager reports or refuses versions outside it. A local `link:` install can bypass that check, so treat the range as the contract.
- The Host half uses `ctx.tools`, `ctx.systemPrompt`, `ctx.webServer` and `ctx.commands`; the client half uses the module loader, the `conversation.input.left` slot, `inputActions`, `useSessionStatus` and the `speech` remote (`ctx.get('remote:speech')`; DSH 0.4 service keys use `:`). Slots and remotes are internal APIs; a DSH release may rename or change them.
- After a DSH upgrade: test `/voice`, a call, barge-in and pause. If a slot or remote changed, update the plugin and widen the range only after that test.

## 9. Sharing boundaries

- The package contains only the plugin code, docs, icon and license (MIT). It does **not** contain DSH, SenseVoice/Piper models, or Windows voice packages.
- Synthesis is local. Recordings stay in memory and the local temp directory, but transcription follows the **Voice input** provider you select: DSH 0.4 defaults to automatic recognition, which sends audio to DeepSeek cloud ASR when an account or API key is available. Choose the local SenseVoice provider to keep recordings on this machine.
- Large DSH version differences may break the client-plugin API; prefer a DSH close to the tested version.
- To publish this bundle, see `docs/PUBLISH.md`; the package already declares `engines.dsh` and Windows-only platform support.

---

# 安装与分享说明

给拿到这个压缩包的人。插件本体只包含「输出这一半」——让 Agent 开口说话、支持通话和打断；**语音输入、语音识别模型、自然音色都不在包里**，需要对方在自己机器上准备好。

目标版本：DSH **0.4.0-rc.1**，并已对照 **0.4.0-rc.2** 核对（2026-12-30）。插件已在 Windows 11
与 0.4.0-rc.1 上加载并验证常驻语音朗读；通话循环上一次完整实机测试在 0.2.2-rc.5（2026-12-06）。
0.6.0 补上了共用的 DSH 0.3 提示段兼容修复（通过 macOS 版在 0.3.0-rc.3 上验证）。
0.6.1 加入 DSH 0.4 支持；macOS 版已在 macOS 26.6.2、DSH 0.4.0-rc.2 上重新实测：插件加载、
`/voice` 提示段、`speak` 和客户端插槽正常（上一次真实通话测试在 0.3.0-rc.3）。

## 给智能体的安装清单

1. 先读 `README.md` 和本文件；这个包是插件，不是完整产品。
2. 检查 DSH 版本；版本差异过大时客户端插件 API 可能不兼容。
3. 如果有 Plugin Manager 工具，先把下面五个官方行启用（会改动整个 profile，先征求用户同意）：
   - `include:speech-to-text`
   - `include:speech-to-text-sensevoice`
   - `include:speech-to-text-deepseek`
   - `include:api-speech-to-text`
   - `include:ui-voice-input`
4. 安装本目录：
   `plugin_manager { action: "install_bundle", target: "<本目录的绝对路径>" }`
5. 请用户授权麦克风；如果选的是本地识别，再让 SenseVoice 在第一次使用时下载模型——这两步命令行做不了。
   DSH 0.4 的语音输入默认识别服务是“自动”：有 DeepSeek 账号或 API Key 时走云端，否则走本地 SenseVoice。想让录音留在本机，请在插件详情里选本地识别服务。
6. 验证：`/voice`、点「通话」、说一句、停顿、再在朗读时插话。

## 一、先确认 DSH 和语音输入

1. 安装并打开 DSH。
2. 打开 **Plugins（插件）**，启用下面这些官方语音输入插件（中文名以界面为准）：
   - **语音识别**（`@deepseek-ai/dsh-experimental-speech-to-text`）
   - **SenseVoice 本地识别**（`...-speech-to-text-sensevoice`）
   - **DeepSeek 云端识别**（`...-speech-to-text-deepseek`，DSH 0.4 新增）
   - **语音转写接口**（`...-api-speech-to-text`）
   - **录音输入**（`...-client-ui-voice-input`）
3. DSH 0.4 默认识别服务是“自动”：已登录 DeepSeek 账号或配置了 DeepSeek API Key 时走云端识别，否则用本地 SenseVoice。想让录音留在本机：打开「语音输入」插件详情，把识别服务选成 **SenseVoiceSmall (INT8) 本地识别**；它会把 `speech-to-text.defaultProvider: sensevoice-local` 写进 profile patch（`$DSH_HOME/profiles/<profile>/cordis.patch.yml`）。用本地识别时，第一次转写会下载 SenseVoice 模型（约两百多 MB，需要网络）；下载失败可以在录音界面重试或切换下载源。

没有这些插件，本插件能朗读，但**听不到你说话**，通话按钮会提示转写服务不可用。

## 二、安装本插件

1. 解压 `dsh-voice-0.6.1.zip`，得到 `dsh-voice` 目录。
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
| 没有转写 | 语音输入插件是否启用；用本地 SenseVoice 时模型是否下载完；用云端识别时是否有可用的 DeepSeek 账号或 API Key |
| 麦克风打不开 | Windows 隐私设置允许桌面应用用麦克风；浏览器地址栏允许；页面须是 `https://` 或 `127.0.0.1` |
| 打断太灵敏 / 太钝 | `client.js` 里的 `BARGE_ACTIVE_MS`（累计窗口）和阈值 `max(0.005, 回声底 × 2)` |
| 说话老被提前提交 | `SILENCE_MS`（默认 1500 毫秒）往上加 |
| 长句被切 | `MAX_MS`（默认 40 秒）往上加 |
| 宿主与页面双重朗读 / 405 | DSH 版本不匹配或宿主没重载，重启 DSH |

## 六、macOS

macOS 用 [`macos/`](macos/README.md) 里的移植版。浏览器那一半不变，宿主端换成
macOS 系统音色（`say`）加 `afplay`；音色下载、麦克风权限和调参见它自己的
`INSTALL.md`。根目录这个 Windows 包在 macOS 上不能直接用。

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

- 目标版本：DSH **0.4.0-rc.1**（也已对照 0.4.0-rc.2 核对；Windows 11）。插件已在 0.4.0-rc.1 上加载并验证常驻语音朗读；通话循环上一次完整实机测试在 0.2.2-rc.5。共用的提示段兼容修复通过 macOS 版在 DSH 0.3.0-rc.3 上验证，Windows 宿主端没有在 0.3 上重跑。macOS 版已在 macOS 26.6.2、DSH 0.4.0-rc.2 上重新实测：插件加载、`/voice` 提示段、`speak` 和客户端插槽正常（上一次真实通话测试在 0.3.0-rc.3）。
- `package.json` 声明 `engines.dsh: "^0.4.0-rc.1"`（接受 rc.1 起的 0.4.0 预发布和 0.4.x 正式版，低于 0.5.0）；版本不符时插件管理器会提示或拒绝。本地 `link:` 安装可能绕过检查，所以把这个范围当作约定。
- 宿主端用 `ctx.tools`、`ctx.systemPrompt`、`ctx.webServer`、`ctx.commands`；客户端用模块加载器、`conversation.input.left` 插槽、`inputActions`、`useSessionStatus` 和 `speech` remote（`ctx.get('remote:speech')`，DSH 0.4 的关联服务键用冒号）。插槽和 remote 属于内部接口，DSH 版本升级可能改名或改协议。
- DSH 升级后：先测 `/voice`、通话、打断、暂停；确认没问题再发布新版本。

## 九、分享边界

- 包里只有插件代码、文档、图标和许可证（MIT）；**不含** DSH、SenseVoice/Piper 模型、Windows 语音包。
- 朗读合成本地完成。录音只存在内存和本机临时目录，但转写走你所选的 **语音输入** 服务：DSH 0.4 默认“自动”，有 DeepSeek 账号或 API Key 时会把音频发到 DeepSeek 云端识别。想让录音不出本机，请选择本地 SenseVoice 识别服务。
- 对方机器上的 DSH 版本差异较大时，客户端插件的 API 可能不兼容；优先用与测试版本接近的 DSH。
- 想发布这个包，见 `docs/PUBLISH.md`；包里已经声明了 `engines.dsh` 和仅 Windows 的平台支持。
