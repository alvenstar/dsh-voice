# Installation and sharing guide / 安装与分享说明

> English first, 中文在后。 / English first, Chinese below.

For whoever receives this folder. The bundle is the **output half only** — it
makes the agent speak, and adds the call loop and barge-in. Speech input, the
recognition model, and the voices are **not included** and must be prepared on
the target machine.

Re-verified on: macOS 26.6.2 (arm64), DSH **0.3.0-rc.3** (2026-12-17), with the
shipped voice input plugins enabled. Scope: installation and activation, the
`/voice` prompt section, the `speak` tool through `say`, the client slot, and a
live call (barge-in and pause/continue). The Piper engine was not exercised; see
the README's verification status. DSH 0.2.2-rc.5 was verified for 0.1.0.
DSH 0.4 support (0.2.1) changes the manifest range to `^0.4.0-rc.1` and the
client to the `remote:speech` service key. Re-run on macOS 26.6.2 with DSH
0.4.0-rc.2 on 2026-12-30: the bundle loads, the `/voice` prompt section is
injected, `speak` works and the client slot registers. The last live call
(barge-in, pause/continue) was on DSH 0.3.0-rc.3.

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
5. Ask the human to allow the microphone in **System Settings → Privacy & Security → Microphone**, and, if local recognition is selected, to let SenseVoice download its model on first use — neither can be done from the CLI.
   DSH 0.4's speech-input default is automatic recognition (DeepSeek cloud when an account or API key is available, local SenseVoice otherwise); pick the local provider in the bundle details to keep recordings on this machine.
6. Verify: `/voice`, click 通话, speak a sentence, pause, then interrupt while it speaks.

## 1. DSH and speech input

1. Install and open DSH.
2. Open **Plugins** and enable the shipped speech-input plugins:
   - **Speech recognition** (`@deepseek-ai/dsh-experimental-speech-to-text`)
   - **Local SenseVoice recognition** (`...-speech-to-text-sensevoice`)
   - **DeepSeek cloud recognition** (`...-speech-to-text-deepseek`, new in DSH 0.4)
   - **Speech transcription API** (`...-api-speech-to-text`)
   - **Voice recording** (`...-client-ui-voice-input`)
3. DSH 0.4's default recogniser is automatic: DeepSeek cloud recognition when a DeepSeek account or API key is configured, otherwise local SenseVoice. To keep recordings on this machine, open the **Voice input** bundle details and choose **SenseVoiceSmall (INT8) local recognition**; that writes `speech-to-text.defaultProvider: sensevoice-local` to the profile patch (`$DSH_HOME/profiles/<profile>/cordis.patch.yml`). With local recognition, the first transcription downloads the SenseVoice model (a few hundred MB; network required); retry or switch the download source in the recording UI.

Without these plugins, the bundle can still speak, but cannot hear you; the call button reports that the transcription service is unavailable.

## 2. Install this bundle

1. Unzip `dsh-voice-mac-0.2.1.zip` to get the `dsh-voice-mac` directory.
2. DSH → **Plugins → Add plugin**, select that directory, then enable **语音对话（macOS）** (Voice mode for macOS).
3. Open any session, send `/voice`, then click **通话** (Call) next to the composer.

## 3. Microphone permission

macOS asks once, when the page first calls `getUserMedia`. Allow it:

- **System Settings → Privacy & Security → Microphone** → enable **DeepSeek Harness**
  (or the browser showing the page).
- In the page itself, allow microphone access for the origin — the page must be
  `https://` or `127.0.0.1`, which the desktop app's local server already is.
- If the prompt never appears, reset it with
  `tccutil reset Microphone com.deepseek.dsh` and reload. The bundle id is
  DSH's (`com.deepseek.dsh` for the tested Desktop build); resetting affects
  every app with that id, and other builds may use another id.

The plugin does not request Screen Recording, Accessibility or Automation.

## 4. Optional: better voices

The default is the built-in macOS voice — instant, but TTS-grade.

- **More system voices**: **System Settings → Accessibility → Spoken Content →
  System Voice → Manage Voices**, download Chinese (China) → Tingting (or a
  Premium/Enhanced variant) or English voices. `say -v '?'` lists what is
  installed; `say -v Tingting "你好"` auditions one.
- **A specific voice**: put `"voice": "Lilian (Premium)"` in
  `~/.dsh/voice/settings.json` — it is read on every utterance. The name must
  match `say -v '?'` exactly; an unknown name is reported in the host log and the
  plugin chooses automatically. `DSH_VOICE_MAC_VOICE` in the launch environment
  also works and wins over the file, but needs a restart. Restart DSH after
  adding a voice: the installed-voice list is probed once per run.
- **Piper (offline neural)**: install [uv](https://docs.astral.sh/uv/), place
  `zh_CN-huayan-medium.onnx` (and its `.onnx.json`) at `~/.dsh/voice/piper/`,
  then set `DSH_VOICE_MAC_ENGINE=piper`. Without the model or `uv` the bundle
  falls back to `say` and the tool result names the fallback.

## 5. Verify

1. Send `/voice`; ask for a short reply — it should be spoken.
2. Click **Call**, say a sentence, pause ~1.5 s — it should submit by itself.
3. While it is speaking, say 「明白」 — playback should stop and recording should start.
4. Press **Pause**: listening stops and the microphone is released; **Continue** resumes.

Host-half smoke test (no browser, no sound; source checkout only, `test/` is
not packed):

```bash
node test/host-smoke.mjs
```

The diagnostic journal and echo probe are hidden (`SHOW_DEBUG_UI` in `client.js`). Failures still show next to the control, and the full journal goes to the browser console (`[voice-call] …`).

## 6. Troubleshooting

| Symptom | Check first |
|---|---|
| No speech output | Did you send `/voice`? System volume/output device? After `/voice off`, turn it on again |
| A hint appears after two quiet turns | Voice mode is off or the model did not call `speak`: send `/voice`; a dictation-only call can ignore it |
| `Not spoken: … speech synthesis exited with …` | Run `/usr/bin/say -v '?'`; the selected voice may be gone. Try `DSH_VOICE_MAC_VOICE=` (unset) or engine `say` |
| No transcript | Are the speech-input plugins enabled? If local SenseVoice is selected, has its model finished downloading? If cloud recognition is selected, is a DeepSeek account or API key available? |
| Microphone does not open | macOS **Privacy & Security → Microphone**; browser site permission; page must be `https://` or `127.0.0.1` |
| Mic works but the page says permission denied | Electron may hold a stale denial: reset the Microphone entry for DeepSeek Harness and reload the page |
| Barge-in too eager / too dull | `bargeActiveMs` and `bargeFloor` in `~/.dsh/voice/settings.json` |
| Sentences submitted too early | Raise `silenceMs` (default 1500 ms) |
| Long sentences cut | Raise `maxMs` (default 40 s) |
| Double playback / 405 | DSH version mismatch or the host did not reload; restart DSH |
| Piper never used | `uv` not on DSH's PATH, or the model/`.onnx.json` is missing; check the tool result's engine |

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
| `voice` | `""` | Fixed `say` voice name (for example `Lilian (Premium)`); read on every utterance, no restart. Empty means automatic: Premium/Enhanced first, then Tingting |

Out-of-range values are ignored and the default is used.

## 8. Compatibility

- Re-tested on DSH **0.4.0-rc.2** (macOS 26.6.2, arm64, 2026-12-30): bundle activation, the `/voice` prompt section, `speak` and the client slot. The last live call (barge-in, pause/continue) was on 0.3.0-rc.3; 0.2.2-rc.5 was tested for 0.1.0.
- `package.json` declares `engines.dsh: "^0.4.0-rc.1"` and
  `dsh.bundle.platforms: ["darwin"]`; DSH's plugin manager reports or refuses
  versions outside them. A local `link:` install can bypass the platform check,
  so treat the declaration as the contract.
- The Host half uses `ctx.tools`, `ctx.systemPrompt`, `ctx.webServer` and
  `ctx.commands`; the client half uses the module loader, the
  `conversation.input.left` slot, `inputActions`, `useSessionStatus` and the
  `speech` remote (`ctx.get('remote:speech')`; DSH 0.4 service keys use `:`).
  Slots and remotes are internal APIs; a DSH release may rename or change them.
- After a DSH upgrade: test `/voice`, a call, barge-in and pause. If a slot or
  remote changed, update the plugin and widen the range only after that test.

## 9. Sharing boundaries

- The package contains only the plugin code, docs, icon and license (MIT). It
  does **not** contain DSH, SenseVoice/Piper models, or macOS voice assets.
- `say` renders locally. Recordings stay in memory and the local temp directory,
  but transcription follows the **Voice input** provider you select: DSH 0.4
  defaults to automatic recognition, which sends audio to DeepSeek cloud ASR when
  an account or API key is available. Choose the local SenseVoice provider to keep
  recordings on this machine.
- Large DSH version differences may break the client-plugin API; prefer a DSH
  close to the tested version.
- To publish this bundle, see `docs/PUBLISH.md`.

---

# 安装与分享说明

给拿到这个压缩包的人。插件本体只包含「输出这一半」——让 Agent 开口说话、支持
通话和打断；**语音输入、语音识别模型、音色都不在包里**，需要对方在自己机器上
准备好。

重新验证环境：macOS 26.6.2（arm64）、DSH **0.3.0-rc.3**（2026-12-17），官方语音
输入插件已启用；覆盖安装启用、`/voice` 提示段、`speak` 工具、客户端插槽，以及真实
通话中的打断和暂停/继续。Piper 引擎未验证。0.2.2-rc.5 是在 0.1.0 时验证的。
0.2.1 把清单范围改为 `^0.4.0-rc.1`、客户端改用 `remote:speech` 服务键。2026-12-30 在
macOS 26.6.2、DSH 0.4.0-rc.2 上重新实测：插件加载成功、`/voice` 提示段注入、`speak`
正常、客户端插槽注册成功。上一次完整的真实通话（打断、暂停/继续）是在 0.3.0-rc.3 上。

## 给智能体的安装清单

1. 先读 `README.md` 和本文件；这个包是插件，不是完整产品。
2. 检查 DSH 版本；版本差异过大时客户端插件 API 可能不兼容。
3. 如果有 Plugin Manager 工具，先把下面五个官方行启用（会改动整个 profile，先
   征求用户同意）：
   - `include:speech-to-text`
   - `include:speech-to-text-sensevoice`
   - `include:speech-to-text-deepseek`
   - `include:api-speech-to-text`
   - `include:ui-voice-input`
4. 安装本目录：
   `plugin_manager { action: "install_bundle", target: "<本目录的绝对路径>" }`
5. 请用户到 **系统设置 → 隐私与安全性 → 麦克风** 允许 DeepSeek Harness；如果选的是
   本地识别，再让 SenseVoice 在第一次使用时下载模型——这两步命令行做不了。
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

1. 解压 `dsh-voice-mac-0.2.1.zip`，得到 `dsh-voice-mac` 目录。
2. DSH → **Plugins → Add plugin**，选择这个目录；启用「**语音对话（macOS）**」。
3. 打开任意会话，输入 `/voice`，然后点输入框左侧的「**通话**」。

## 三、麦克风权限

第一次开麦时 macOS 会弹窗，允许即可：

- **系统设置 → 隐私与安全性 → 麦克风** 里打开 **DeepSeek Harness**（或在浏览器里
  打开对应浏览器）。
- 页面里也要允许麦克风；页面必须是 `https://` 或 `127.0.0.1`，桌面版自带的本地
  服务满足这一条。
- 如果弹窗一直没出现，可以 `tccutil reset Microphone com.deepseek.dsh` 后刷新
  页面（测试所用桌面版的 bundle id 是 `com.deepseek.dsh`，其它构建可能不同；
  重置会影响同一 id 的所有应用）。

插件不申请屏幕录制、辅助功能或自动化权限。

## 四、可选：更好的音色

默认用 macOS 自带音色，即时但机械。

- **更多系统音色**：**系统设置 → 辅助功能 → 朗读内容 → 系统声音 → 管理声音**，
  下载「中文（中国大陆）→ 婷婷」或英文音色；`say -v '?'` 查看已安装，
  `say -v Tingting "你好"` 试听。
- **指定音色**：在 `~/.dsh/voice/settings.json` 里写
  `"voice": "Lilian (Premium)"`，每次朗读都会重新读。名字要和 `say -v '?'` 完全
  一致；写错会在宿主日志里提示并自动选音色。也可以在启动环境里设
  `DSH_VOICE_MAC_VOICE`（优先于文件，但需要重启）。
- **Piper（离线神经语音）**：装 [uv](https://docs.astral.sh/uv/)，把
  `zh_CN-huayan-medium.onnx`（连同 `.onnx.json`）放到
  `~/.dsh/voice/piper/`，再设 `DSH_VOICE_MAC_ENGINE=piper`。模型或 `uv` 缺失时
  自动回退 `say`，工具结果里会写明实际引擎。

## 五、验证

1. 发 `/voice`，让助手随便回一句，看是否朗读。
2. 点「通话」，正常说一句，停顿约 1.5 秒应自动提交。
3. 助手朗读时插一句「明白」，应立刻停下并开始录你的话。
4. 通话中按「暂停」应停止听写并释放麦克风；「继续」接着听。

宿主端冒烟测试（不开浏览器、不出声；只在源码目录里有，`test/` 不会打进 npm 包）：

```bash
node test/host-smoke.mjs
```

诊断面板和「回声测试」默认隐藏（`client.js` 里的 `SHOW_DEBUG_UI`），排查时改成
`true`；失败原因也会直接显示在按钮旁，完整日志在浏览器控制台（`[voice-call] …`）。

## 六、常见问题

| 现象 | 先看这里 |
|---|---|
| 没有朗读 | 是否发过 `/voice`；系统音量和输出设备；`/voice off` 后需重新开 |
| 通话两轮没有朗读，按钮旁出现提示 | 语音模式没开，或模型没调用 `speak`：先发 `/voice`；只想转写可以忽略这条提示 |
| `Not spoken: … speech synthesis exited with …` | `/usr/bin/say -v '?'` 看音色是否还在；把 `DSH_VOICE_MAC_VOICE` 清空或改用 `say` 引擎 |
| 没有转写 | 语音输入插件是否启用；用本地 SenseVoice 时模型是否下载完；用云端识别时是否有可用的 DeepSeek 账号或 API Key |
| 麦克风打不开 | macOS 隐私与安全性 → 麦克风；浏览器站点权限；页面须是 `https://` 或 `127.0.0.1` |
| 麦克风正常但页面报权限被拒 | Electron 可能缓存了拒绝：把 DeepSeek Harness 的麦克风权限重置后刷新页面 |
| 打断太灵敏 / 太钝 | `~/.dsh/voice/settings.json` 里的 `bargeActiveMs`、`bargeFloor` |
| 说话老被提前提交 | `silenceMs`（默认 1500 毫秒）往上加 |
| 长句被切 | `maxMs`（默认 40 秒）往上加 |
| 宿主与页面双重朗读 / 405 | DSH 版本不匹配或宿主没重载，重启 DSH |
| Piper 一直不生效 | DSH 进程的 PATH 里没有 `uv`，或者模型/`.onnx.json` 不全；看工具结果里的 engine |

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
| `voice` | `""` | 固定的 `say` 音色名（例如 `Lilian (Premium)`）；每次朗读都会重新读，不用重启。留空则自动：优先 Premium/Enhanced，其次婷婷 |

超出范围的值会被忽略，回落默认值。

## 八、版本兼容

- 重新实测版本：DSH **0.4.0-rc.2**（macOS 26.6.2、arm64，2026-12-30）：插件加载、`/voice` 提示段、`speak` 和客户端插槽；上一次完整的真实通话（打断、暂停/继续）是在 0.3.0-rc.3 上，0.2.2-rc.5 是 0.1.0 时实测的。
- `package.json` 声明 `engines.dsh: "^0.4.0-rc.1"` 和
  `dsh.bundle.platforms: ["darwin"]`；版本不符时插件管理器会提示或拒绝。本地
  `link:` 安装可能绕过检查，所以把这些声明当作约定。
- 宿主端用 `ctx.tools`、`ctx.systemPrompt`、`ctx.webServer`、`ctx.commands`；
  客户端用模块加载器、`conversation.input.left` 插槽、`inputActions`、
  `useSessionStatus` 和 `speech` remote（`ctx.get('remote:speech')`，DSH 0.4 的关联服务键用冒号）。
  插槽和 remote 属于内部接口，DSH 版本升级可能改名或改协议。
- DSH 升级后：先测 `/voice`、通话、打断、暂停；确认没问题再把版本范围放宽。

## 九、分享边界

- 包里只有插件代码、文档、图标和许可证（MIT）；**不含** DSH、SenseVoice/Piper
  模型和 macOS 音色资源。
- `say` 在本机合成。录音只存在内存和本机临时目录，但转写走你所选的 **语音输入** 服务：DSH 0.4 默认“自动”，有 DeepSeek 账号或 API Key 时会把音频发到 DeepSeek 云端识别。想让录音不出本机，请选择本地 SenseVoice 识别服务。
- 对方机器上的 DSH 版本差异较大时，客户端插件的 API 可能不兼容；优先用与测试
  版本接近的 DSH。
- 想发布这个包，见 `docs/PUBLISH.md`。
