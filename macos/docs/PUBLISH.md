# Publishing to a DSH plugin market / 发布到 DSH 插件市场

> English first, 中文在后。

DSH's Discover page is **index-driven**: the host reads the plugin-index URLs a
user configures. There is no central upload button and no verified third-party
submission process for the Official catalog (that list is curated by DeepSeek).
In practice you publish the package to npm or Git, publish a small JSON index,
and users add that index URL.

## Before publishing

- Pick a unique package name (`dsh-voice-mac` or `@your-scope/dsh-voice-mac`)
  and remove `"private": true`.
- Keep `version` in SemVer; each published version needs a new one.
- Keep compatibility declarations: `engines.dsh` and
  `dsh.bundle.platforms: ["darwin"]` (already set).
- Keep every runtime file in `files`; run `npm pack --dry-run` and check the
  list. The local smoke test under `test/` is not shipped.
- Ship a LICENSE and the bilingual `INSTALL.md`.
- Give credit to the original project in the README: this is a port of
  [alvenstar/dsh-voice](https://github.com/alvenstar/dsh-voice) (MIT).

## Option A — npm (simplest)

```bash
npm publish --access public
```

Users can install it directly, without an index:

```
plugin_manager { action: "install_bundle", target: "dsh-voice-mac@0.1.0" }
```

An index entry for it:

```json
{
  "name": "dsh-voice-mac",
  "title": { "en": "Voice mode for macOS", "zh": "语音对话（macOS）" },
  "versions": [{
    "version": "0.1.0",
    "publishTimestamp": 1765000000,
    "source": { "type": "npm" },
    "engines": { "dsh": ">=0.2.2-rc.5 <0.4.0-0" }
  }]
}
```

## Option B — Git

Publish the repository and pin a full 40-character commit; the index installs
exactly that commit:

```json
"source": {
  "type": "git",
  "url": "https://github.com/you/dsh-voice-mac",
  "commit": "<40 hex characters>",
  "path": "dsh-voice-mac"
}
```

## The index document

Format 1; a complete example is `market-index.example.json`:

```json
{
  "format": 1,
  "title": { "en": "My plugins", "zh": "我的插件" },
  "description": { "en": "…", "zh": "…" },
  "metadata": { "categories": {}, "labels": {}, "sortKeys": {} },
  "plugins": [ /* one entry per package */ ]
}
```

Host it at a stable `https://` URL without credentials. Users open
**Discover → Add index** (or Settings) and paste the URL; installing goes
through the normal plugin manager and its approval.

## Official catalog

The shipped Official catalog is curated and versioned with DSH; there is no
documented upload path for third-party bundles. Treat your own index as the
distribution channel.

---

# 发布到 DSH 插件市场

DSH 的 Discover 页面是**索引驱动**的：宿主只读用户配置的插件索引 URL。没有
「上传到官方市场」的入口，官方目录由 DeepSeek 维护，也没有公开的第三方提交流程。
实际做法是：把包发到 npm 或 Git，再发布一个小的 JSON 索引，用户添加索引 URL 即可。

## 发布前

- 取一个唯一的包名（`dsh-voice-mac` 或 `@你的scope/dsh-voice-mac`），去掉
  `"private": true`。
- 版本遵循 SemVer，每次发布递增。
- 保留兼容性声明：`engines.dsh` 和 `dsh.bundle.platforms: ["darwin"]`（已声明）。
- 把运行时文件都列进 `files`，用 `npm pack --dry-run` 核对；`test/` 下的冒烟测试
  不会打进包里。
- 带上 LICENSE 和双语的 `INSTALL.md`。
- 在 README 里标注来源：这是
  [alvenstar/dsh-voice](https://github.com/alvenstar/dsh-voice)（MIT）的移植版。

## 方案 A — npm（最简单）

```bash
npm publish --access public
```

用户可以不配索引，直接装：

```
plugin_manager { action: "install_bundle", target: "dsh-voice-mac@0.1.0" }
```

索引条目：

```json
{
  "name": "dsh-voice-mac",
  "title": { "en": "Voice mode for macOS", "zh": "语音对话（macOS）" },
  "versions": [{
    "version": "0.1.0",
    "publishTimestamp": 1765000000,
    "source": { "type": "npm" },
    "engines": { "dsh": ">=0.2.2-rc.5 <0.4.0-0" }
  }]
}
```

## 方案 B — Git

把仓库发出去，并在索引里钉一个完整的 40 位 commit：

```json
"source": {
  "type": "git",
  "url": "https://github.com/you/dsh-voice-mac",
  "commit": "<40 位十六进制>",
  "path": "dsh-voice-mac"
}
```

## 索引文档

格式 1，完整例子见 `market-index.example.json`：

```json
{
  "format": 1,
  "title": { "en": "My plugins", "zh": "我的插件" },
  "description": { "en": "…", "zh": "…" },
  "metadata": { "categories": {}, "labels": {}, "sortKeys": {} },
  "plugins": [ /* 每个包一条 */ ]
}
```

把索引放在稳定的 `https://` 地址（不能带凭据）。用户打开 **Discover → 添加索引**
粘贴 URL；安装仍然走插件管理器和它的确认流程。

## 官方目录

随 DSH 发布的 Official 目录是策展的、跟版本绑定，没有公开的第三方上传入口。把
自己的索引当作分发渠道。
