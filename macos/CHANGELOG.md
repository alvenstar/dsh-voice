# Changelog / 更新日志

## 0.2.1 — 2026-12-30

- DSH 0.4 compatibility, mirroring the Windows bundle's 0.6.1: `engines.dsh`
  becomes `^0.4.0-rc.1` (accepts 0.4.0-rc.1, 0.4.0-rc.2 and later 0.4.x releases
  below 0.5.0), and the client resolves the speech remote with the Cordis 0.4
  service key `remote:speech` (the dotted form is deprecated). The 0.2.0
  prompt-section fix (`context.session` with the old `context.agent.session`
  fallback) is kept.
- Checked against the DSH 0.4.0-rc.1 and 0.4.0-rc.2 packages for API
  compatibility. Re-run on macOS 26.6.2 with DSH 0.4.0-rc.2 on 2026-12-30: the
  bundle loads, `/voice` injects the prompt section, `speak` works and the
  client slot registers. The last live call (barge-in, pause/continue) was on
  DSH 0.3.0-rc.3.
- Docs note that DSH 0.4's speech-input default is automatic recognition
  (DeepSeek cloud with an account or API key, local SenseVoice otherwise), and
  how to pin local SenseVoice in the plugin details.

### 中文

- 兼容 DSH 0.4，对应 Windows 包的 0.6.1：`engines.dsh` 改为 `^0.4.0-rc.1`（接受 0.4.0-rc.1、0.4.0-rc.2 以及低于 0.5.0 的后续 0.4.x）；客户端改用 Cordis 0.4 的关联服务键 `remote:speech` 取语音服务（点号写法已弃用）。0.2.0 的提示段修复（优先 `context.session`，保留 `context.agent.session` 兜底）保留。
- 已对照 DSH 0.4.0-rc.1 和 0.4.0-rc.2 的安装包核对接口兼容性。2026-12-30 在 macOS 26.6.2、DSH 0.4.0-rc.2 上重新实测：插件加载成功、`/voice` 提示段注入、`speak` 正常、客户端插槽注册成功。上一次完整的真实通话测试（打断、暂停/继续）是在 DSH 0.3.0-rc.3 上。
- 文档补充：DSH 0.4 的语音输入默认识别服务是“自动”（有 DeepSeek 账号或 API Key 时走云端，否则本地 SenseVoice），以及在插件详情里固定本地 SenseVoice 的方法。

## 0.2.0 — 2026-12-17

- DSH 0.3.0-rc.3 compatibility: the voice-mode prompt section now reads the
  Session from `AssembleContext.session` (0.3's shape) and falls back to
  `context.agent.session` (0.2.2's). Without this, `/voice` on 0.3 never
  injected the spoken-reply protocol.
- Voice-name matching accepts the localized display suffix macOS now adds
  (`Samantha (英语（美国）)`, `Tingting (中文（中国大陆）)`) as well as the short
  name.
- `engines.dsh` widened to `>=0.2.2-rc.5 <0.4.0-0`; re-tested end to end on
  DSH 0.3.0-rc.3: call, transcription, reply, read-aloud, barge-in and
  pause/continue.

### 中文

- 兼容 DSH 0.3.0-rc.3：语音模式的提示段改为从 `AssembleContext.session` 读取
  会话（0.3 的形状），并保留 `context.agent.session` 兜底（0.2.2 的形状）。不改
  的话，0.3 上 `/voice` 不会注入口语回复协议。
- 音色名匹配同时接受短名字和 macOS 现在的本地化显示名（`Samantha (英语（美国）)`、
  `Tingting (中文（中国大陆）)`）。
- `engines.dsh` 放宽到 `>=0.2.2-rc.5 <0.4.0-0`；在 DSH 0.3.0-rc.3 上完整重测了
  通话、转写、回复、朗读、打断和暂停/继续。

## 0.1.0 — 2026-12-06

macOS port of [dsh-voice 0.4.1](https://github.com/alvenstar/dsh-voice).

- Host half rewritten: `say` renders each utterance to WAV through the macOS
  system voice, `afplay` plays it when no voice call owns playback, and Piper
  stays available as an optional resident worker and fallback.
- Chinese passages prefer Tingting (then Li-mu / Yu-shu); other languages use
  the system default voice. `DSH_VOICE_MAC_VOICE` pins a voice.
- New engine switch `DSH_VOICE_MAC_ENGINE` (`auto` / `say` / `piper`).
- The browser half keeps the original call loop, barge-in, pause/resume and
  diagnostics; only the microphone permission hint is macOS-specific.
- Bundle id is `@local/dsh-voice-mac`, the loader row is `voice-mode-mac`, and
  the client slot entry is `voice-call-mac`, so it can coexist with the Windows
  package in a profile.
- Declared `dsh.bundle.platforms: ["darwin"]`; added a host smoke test
  (`node test/host-smoke.mjs`) and a macOS CI job.
- A default voice that renders Chinese as silence is detected from the WAV
  duration and treated as a failure, so Piper or an actionable message replaces
  a silent reply.
- The call button label is 通话 again (the original docs and the mode used that
  name); two turns in a row without speech show a persistent hint (the call
  keeps working for dictation-only use).
- Automatic voice choice prefers a downloaded Premium/Enhanced Chinese voice;
  `~/.dsh/voice/settings.json` gained a `voice` field (read per utterance) and
  a Premium voice in it beats the compact built-in ones.

### 中文

- 移植 [dsh-voice 0.4.1](https://github.com/alvenstar/dsh-voice) 到 macOS。
- 宿主端重写：`say` 用系统音色把每句合成成 WAV，没有通话时用 `afplay` 播放；
  Piper 保留为可选的常驻 worker 和兜底。
- 中文优先婷婷（再 Li-mu / Yu-shu），其它语言用系统默认音色；
  `DSH_VOICE_MAC_VOICE` 可以指定音色。
- 新增引擎开关 `DSH_VOICE_MAC_ENGINE`（`auto` / `say` / `piper`）。
- 浏览器端保留原版的通话、打断、暂停/继续和诊断，只把麦克风权限提示改成 macOS。
- 包名 `@local/dsh-voice-mac`、加载行 `voice-mode-mac`、客户端插槽项
  `voice-call-mac`，可以和 Windows 版在同一个 profile 里共存。
- 声明 `dsh.bundle.platforms: ["darwin"]`；新增宿主端冒烟测试
  （`node test/host-smoke.mjs`）和 macOS CI。
- 系统默认音色把中文合成成静音时，按 WAV 时长识别并当作失败，改走 Piper 或给出
  可操作的提示，不再「念」出一片安静。
- 通话按钮恢复成文档一直使用的「通话」；连续两轮没有朗读会在按钮旁给出可见提示
  （只想转写的通话照常继续）。
- 自动选音色优先下载的 Premium/Enhanced 中文音色；`~/.dsh/voice/settings.json`
  新增 `voice` 字段（每次朗读都读取），可固定音色。
