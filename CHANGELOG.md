# Changelog / 更新日志

## 0.6.1 — 2026-12-30

- DSH 0.4 compatibility: `engines.dsh` is now `^0.4.0-rc.1` (accepts
  0.4.0-rc.1, 0.4.0-rc.2 and later 0.4.x releases below 0.5.0). The client
  resolves the speech remote with the Cordis 0.4 service key `remote:speech`
  (the dotted form is still normalized by the runtime, but it is deprecated).
- Verified on Windows 11 with DSH 0.4.0-rc.1: the bundle loads and the resident
  voice reply works. The 0.4.0-rc.2 package was checked for API compatibility,
  but the call loop was not re-run end to end on 0.4 (the last full hardware
  test was on 0.2.2-rc.5; see INSTALL.md). The macOS port was re-run on macOS
  26.6.2 with DSH 0.4.0-rc.2: the bundle loads, the `/voice` prompt section is
  injected, `speak` works and the client slot registers (the live call was last
  tested on 0.3.0-rc.3).
- Docs note that DSH 0.4's speech-input default is automatic recognition
  (DeepSeek cloud with an account or API key, local SenseVoice otherwise), and
  how to pin local SenseVoice in the plugin details.

### 中文

- 兼容 DSH 0.4：`engines.dsh` 改为 `^0.4.0-rc.1`（接受 0.4.0-rc.1、0.4.0-rc.2 以及低于 0.5.0 的后续 0.4.x）。客户端改用 Cordis 0.4 的关联服务键 `remote:speech` 取语音服务（点号写法运行时仍会规范化，但已弃用）。
- 已在 Windows 11 + DSH 0.4.0-rc.1 验证：插件加载成功，常驻语音朗读正常。0.4.0-rc.2 已对照安装包核对接口兼容性，但通话循环没有在 0.4 上端到端重跑（上一次完整实机测试在 0.2.2-rc.5，见 INSTALL.md）。macOS 版已在 macOS 26.6.2、DSH 0.4.0-rc.2 上重新实测：插件加载、`/voice` 提示段注入、`speak` 正常、客户端插槽注册（上一次真实通话测试在 0.3.0-rc.3）。
- 文档补充：DSH 0.4 的语音输入默认识别服务是“自动”（有 DeepSeek 账号或 API Key 时走云端，否则本地 SenseVoice），以及在插件详情里固定本地 SenseVoice 的方法。

## 0.6.0 — 2026-12-17

- DSH 0.3.0-rc.3 compatibility: the voice-mode prompt section reads the Session
  from `AssembleContext.session` and falls back to `context.agent.session` for
  0.2.2. `engines.dsh` is widened to `>=0.2.2-rc.5 <0.4.0-0`.
- The macOS port was re-tested end to end on DSH 0.3.0-rc.3 (call, barge-in,
  pause/continue). The Windows host half shares the prompt-section fix and the
  same manifest range, but was not re-run on 0.3 in this update.

### 中文

- 兼容 DSH 0.3.0-rc.3：语音模式提示段改为从 `AssembleContext.session` 取会话，
  并保留 0.2.2 的 `context.agent.session` 兜底；`engines.dsh` 放宽到
  `>=0.2.2-rc.5 <0.4.0-0`。
- macOS 版在 DSH 0.3.0-rc.3 上完整重测了通话、打断和暂停/继续。Windows 宿主端
  共用同一处提示段修复和版本范围，但这次没有在 0.3 上重跑 Windows 端。

## 0.5.0 — 2026-12-06

- Added a macOS port under `macos/` (`@local/dsh-voice-mac` 0.1.0): the browser
  half is shared, the host half uses `say`/`afplay`, downloaded Premium voices
  are preferred, and a call-ownership heartbeat prevents a host reload from
  speaking into an open microphone. The Windows bundle is unchanged.

### 中文

- 新增 macOS 移植版，放在 `macos/`（`@local/dsh-voice-mac` 0.1.0）：浏览器端共用，
  宿主端改用 `say`/`afplay`，优先下载的 Premium 音色，并加入通话播放权心跳，避免
  插件重载后宿主在开麦时自己出声。Windows 插件本身未改。

## 0.4.1 — 2026-12-06

- Barge-in is noise-resistant: the floor is the 30th percentile of the last 2 s
  (×2.5), and the first frame uses it too, so speech right at the start of a
  reply is heard.
- Pre-roll starts at 60% of the barge threshold, keeping a softer first word
  ("好的" before a louder "停吧").
- A false trigger resumes the reply from the interrupted offset; a 2 s hold and a
  temporary floor bump keep the same noise from cutting it again, while real
  speech still interrupts after the hold.
- Short noise transcripts (`The`, `嗯嗯`, kana/Hangul) are treated as "didn't
  catch that" and roll back instead of being sent.
- Windows-only platform declaration and the tuning file are documented.

### 中文

- 打断抗噪：底噪取最近 2 秒的 30 分位（×2.5），第一帧也用同一门槛，开头说话不再被漏掉。
- 预录提前到打断门槛的 60%，较轻的第一个词（「好的」在「停吧」前面）也能留住。
- 误触回滚：转写为空/噪声时从断点继续朗读；冷却 2 秒并临时抬高门槛，之后真说话仍能打断。
- 短噪声转写（`The`、`嗯嗯`、假名/韩文）按没听清处理并回滚，不再当成你说的话提交。
- 补充 Windows 平台声明和可调参数文档。

## 0.4.0 — 2026-12-06

- Barge-in while the reply plays: 1 s window, 500 ms accumulated speech, adaptive
  echo-floor threshold; a cough no longer cuts the reply.
- Pre-roll recording and empty-transcript recovery: an interruption keeps its
  first words, and a short cough no longer ends the call.
- Pause / Continue: pause stops listening, transcribes the half sentence into the
  input box, and resume joins the rest before submitting.
- Configurable tuning via `~/.dsh/voice/settings.json`; `settings.example.json`
  and the tuning table in `INSTALL.md`.
- Windows-only platform declaration (`dsh.bundle.platforms`) and
  `engines.dsh` compatibility range.
- Bilingual README / INSTALL / PUBLISH; publish guide and a market-index example.

### 中文

- 朗读时支持打断：1 秒窗口累计 500 毫秒、门槛按回声底噪自适应，咳嗽不再误触。
- 预录 + 空文本恢复：打断保留开头，短促咳嗽不再结束通话。
- 暂停 / 继续：暂停把半句转写进输入框，继续后合并后半句再发送。
- 参数可通过 `~/.dsh/voice/settings.json` 调整，附示例和说明。
- 声明仅 Windows 平台和 `engines.dsh` 兼容范围。
- README / INSTALL / PUBLISH 中英对照；新增发布指南和市场索引示例。
