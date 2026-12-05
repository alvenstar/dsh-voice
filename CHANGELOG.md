# Changelog / 更新日志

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
