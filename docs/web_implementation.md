# MultiAlign v1.0.0 实施与对接记录（基于 web_specs v2.1）

> 本文件依据 [web_specs.md](file:///d:/Dev/MultiAlign/docs/web_specs.md)（v2.1）与 [vocab_specs.md](file:///d:/Dev/MultiAlign/docs/vocab_specs.md)（v2.1）记录实际实施决策、模块清单、包集成方式与验收结果，不覆盖原有规格说明书。

---

## 1. 已确认实施决策

1. **宿主集成方式（方案 A）**：
   - `package.json` 通过 GitHub tag 归档包纯 HTTPS 引入 `context-vocab`：`"context-vocab": "https://github.com/JCAgain/ContextVocab/archive/refs/tags/v2.1.1.tar.gz"`（带 `sha512` 校验，CI 无需 SSH 密钥）。
   - `.github/workflows/deploy.yml` 保持单仓标准检出与构建流程（`npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `actions/deploy-pages`）。
2. **GitHub Pages 与共享词典路径**：
   - `vite.config.ts` 中 `base: '/MultiAlign/'`，PWA `start_url` 与 `scope` 为 `/MultiAlign/`，排除 `pdfjs` 预缓存改走 `CacheFirst` 运行时缓存。
   - `bootstrapVocab` 传入 `dictBaseUrl: '/ContextVocab/dict/'` 以在同域下共享 `ContextVocab` 部署的 Words.hk 分片。
3. **语言、样式与演示文本**：
   - 全站中文界面（`lockUiLang: 'zh'`），第一版仅对 `en` / `en-*` 版本开放阅读页划词查词（`supportedTargetLangs: ['en']`）。
   - 全套样式由 `:root` CSS 变量驱动，无暗色模式（不使用 `prefers-color-scheme`）。
   - `samples/demo-book.ts` 内置公版《爱丽丝梦游仙境》两章英汉对照节选，供空书架「打开演示文本」一键导入体验。

---

## 2. 已实现模块清单

- **核心纯函数（`src/core/`，零 DOM 依赖）**：
  - `types.ts`（含 `resolveEffectiveRefVersionId` 防自引用规则）、`paragraphs.ts`、`titles.ts`、`align-paragraphs.ts`（`MATCH_BASE = 0.35`、`> 500` 段 Banded DP）、`sentences.ts`、`align-sentences.ts`、`checks.ts`、`lang-detect.ts`、`pagination.ts`（章节分页及 `chapters = []` 时每 100 组分页）、`edit-ops.ts`（8 种修正操作）、`append-version.ts`、`delete-version.ts`、`relocate.ts`（6.10 重定位与 `manual: true` / 手工译文保护）、`merge-books.ts`（含 `mergeReaderSettings`）。
- **提取器与对齐 Worker**：
  - `src/extract/txt.ts`（UTF-8 `fatal: true` → GBK 回退）、`src/extract/pdf.ts`（`pdfjs-dist` + cMap/标准字体 + 8% 页眉页脚过滤 + 跨页续行）、`src/extract/epub.ts`（`jszip` + OPF `spine` + EPUB3 `nav`/EPUB2 NCX 目录）、`src/workers/align.worker.ts`。
- **宿主扩展与启动入口**：
  - `src/vocab-integration/storage-ext.ts`、`sync-ext.ts`、`state.ts`、`ui-ext.tsx`（`ExternalBookRefs`、`getBookJumpState`、`jumpToBookOccurrence`、`ReaderLineHeightControl`、`LookupParallelRefsSlot`）。
  - `src/main.tsx` 严格按 `web_specs.md` 2.2 节 1→6 顺序注册数据库名 `'multialign-vocab'`、存储扩展、同步文件扩展（`10` / `20` / `30`）、设置合并器与刷新监听后挂载 `<Shell />` 并调用 `bootstrapVocab`。
- **界面与样式**：
  - `src/ui/router.ts`、`Shell.tsx`、`BookshelfPage.tsx`、`ImportPage.tsx`、`ReviewAlignPage.tsx`、`ReaderPage.tsx`、`src/styles/reader.css`。

---

## 3. 单元测试与构建验证

- **依赖版本**：`node_modules/context-vocab/package.json` 锁定为 `2.1.1`（`https://github.com/JCAgain/ContextVocab/archive/refs/tags/v2.1.1.tar.gz`）。
- **Vitest 覆盖（`npm.cmd test`：8 个测试文件共 25 条用例全部通过）**：
  - `tests/paragraphs.test.ts`（4 tests）
  - `tests/titles.test.ts`（2 tests）
  - `tests/align-paragraphs.test.ts`（5 tests）
  - `tests/sentences-and-align.test.ts`（3 tests）
  - `tests/edit-ops.test.ts`（1 test）
  - `tests/versions-and-relocate.test.ts`（3 tests）
  - `tests/merge-and-integration.test.ts`（4 tests）
  - `tests/extract.test.ts`（3 tests）
- **类型检查与构建**：
  - `npm.cmd run typecheck`：退出码 `0`。
  - `npm.cmd run build`：`83` 个模块构建成功，生成 `dist/` 及 PWA `sw.js`。

---

## 4. 后续升级 `context-vocab` 依赖维护规范

由于 MultiAlign 通过 `package.json` 中的 GitHub tag 归档包 URL（而非浮动分支或 SSH Git URL）锁定 `context-vocab` 版本，上游 `ContextVocab` 更新时按以下流程同步：

### 4.1 常规发版升级（上游已打新 tag）

1. **确认上游已推送 tag**（在 `ContextVocab` 仓库执行）：
   - `git tag vX.Y.Z && git push origin vX.Y.Z`（例如 `v2.1.2`）。
2. **更新 MultiAlign 依赖并刷新锁文件**（在 `MultiAlign` 根目录）：
   - 修改 `package.json` 中的 `"context-vocab"` 为新 tag 归档地址：`"https://github.com/JCAgain/ContextVocab/archive/refs/tags/vX.Y.Z.tar.gz"`。
   - 执行 `npm.cmd install`（刷新 `package-lock.json` 与 `node_modules/context-vocab`），并核对 `node_modules/context-vocab/package.json` 的 `version` 字段。
3. **兼容性校验**：
   - 依次执行 `npm.cmd run typecheck`、`npm.cmd test`、`npm.cmd run build`。
   - 若上游调整了第 10 章导出签名或 CSS 类名，需同步适配 `src/vocab-integration/`、`src/ui/` 与 `src/styles/reader.css` 并补跑上述三项检查。
4. **提交与自动部署**：
   - 将更新后的 `package.json`、`package-lock.json`（及适配代码）提交并推送至 `main`，`.github/workflows/deploy.yml` 将按新锁定的 tag 构建并发布到 GitHub Pages。

### 4.2 双仓同时开发联调（临时）

1. 本地若需同步修改 `D:\Dev\ContextVocab` 并实时预览效果，可临时将 `package.json` 改为 `"context-vocab": "file:../ContextVocab"` 并运行 `npm.cmd install`。
2. 联调通过后，务必先在 `ContextVocab` 提交并推送新 tag，再将 MultiAlign 的 `package.json` 改回 `"https://github.com/JCAgain/ContextVocab/archive/refs/tags/vX.Y.Z.tar.gz"` 并重新 `npm.cmd install` 锁定 `package-lock.json` 后再提交推送（`file:../ContextVocab` 不能在单仓 CI 中直接构建）。

---

## 5. `v1.0.1` 对齐 `context-vocab@2.1.4` 实施记录（2026-12-14）

### 5.1 依赖版本锁定说明

- 上游 `ContextVocab` 的 `main` 分支已更新至 `2.1.4`（提交 `fb842a865eeee9fd3b4d9ebdbd582bd5860e164d`），但 GitHub 尚未推送 `v2.1.4` tag（远端最新 tag 仍为 `v2.1.1`）。
- 为确保本地与 GitHub Actions `npm ci` 均可稳定安装并校验完整性，本次在 `package.json` 中锁定该 `v2.1.4` 提交归档地址：`https://github.com/JCAgain/ContextVocab/archive/fb842a865eeee9fd3b4d9ebdbd582bd5860e164d.tar.gz`，并刷新 `package-lock.json`（`node_modules/context-vocab/package.json` 版本已核对为 `2.1.4`）。后续若上游补推 `v2.1.4` tag，可按第 4.1 节切换回 `refs/tags/v2.1.4.tar.gz`。

### 5.2 宿主侧对齐改动（覆盖 `v2.1.2 → v2.1.4` 变更）

1. **路由信号双向同步（`src/ui/router.ts`）**：
   - `context-vocab@2.1.3+` 中 `ReviewPage`（`?mode=due|new`）、`WordbookPage`（筛选/排序查询参数）与 `EntryDetailPage`（上一个/下一个词与返回原列表视图）均依赖内部 `currentRoute` 信号。
   - 在 `initRouterListener()` 与 `navigateReader()` 中同步更新 `context-vocab` 的 `currentRoute` 信号，并在 `parseHashRoute` 中解析 `review` 的 `mode` 参数，确保刷新、前进/后退及宿主导航后状态一致。
2. **顶栏导航与同步状态对齐（`src/ui/Shell.tsx`）**：
   - 同步 `context-vocab@2.1.3/2.1.4` 顶栏调整：移除独立的「背单词」顶栏按钮，将 `/review` 路由归入「生词本」标签高亮范围（在「生词本」页工具栏直接通过复选框选择范围并点击「到期复习」/「学习新词」）。
   - 同步状态徽章在 `kind === 'pending' && lastSyncAt === 0 && pendingCount === 0` 时显示「等待首次同步」，避免显示「待同步 (0)」。
3. **启动加载、存储异常与页面错误边界（`src/ui/Shell.tsx`、`src/main.tsx`）**：
   - 接入 `context-vocab@2.1.3` 新增导出的 `PageErrorBoundary`，以完整路由（`JSON.stringify(route)`）为 `key` 包裹主区域，切路由自动重置错误状态。
   - 启动时先渲染 `<Shell loading />`，待 `bootstrapVocab`（含 `verifyStorageReady`、`repairLocalData` 与初始刷新）完成后再渲染主界面；若 `fatalStorageErrorSignal` 有值则展示存储不可用提示页。

### 5.3 验证结果

- `npm.cmd run typecheck`：退出码 `0`。
- `npm.cmd test`：8 个测试文件共 25 条用例全部通过。
- `npm.cmd run build`：`87` 个模块构建成功，生成 `dist/` 及 PWA `sw.js`。
