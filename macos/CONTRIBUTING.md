# Contributing / 参与贡献

Thanks for helping. This bundle is plain ESM with no build step.

## Before a pull request

1. Run `node --check index.js`, `node --check client.js` and `npm test`.
2. Test on macOS 12+ with DSH 0.2.2-rc.5: `/voice`, a call, barge-in, pause and
   resume.
3. Update `README.md` / `INSTALL.md` when behavior, prerequisites or tuning
   changes; keep the English and Chinese sections in sync.
4. Add an entry to `CHANGELOG.md`.

Open an issue first for behavior changes or new dependencies. Do not include
machine-specific paths, credentials or session logs in a PR.

## 中文

这个插件是纯 ESM，没有构建步骤。

提 PR 前：

1. `node --check index.js`、`node --check client.js`、`npm test`；
2. 在 macOS 12+、DSH 0.2.2-rc.5 上测 `/voice`、通话、打断、暂停/继续；
3. 行为、前置条件或参数有变时同步更新 `README.md` / `INSTALL.md`，中英文都要改；
4. 在 `CHANGELOG.md` 加一条。

行为变更或新增依赖先开 issue。PR 里不要带本机路径、凭据或会话日志。
