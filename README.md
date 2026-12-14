# 多语对照阅读与文本对齐工具 · MultiAlign (v1.0.1)

一个部署在 GitHub Pages（[https://jcagain.github.io/MultiAlign/](https://jcagain.github.io/MultiAlign/)）上的纯静态多语对照阅读与文本对齐网页：在电脑端导入同一作品的多个语言 / 多个版本（TXT / PDF / EPUB / 粘贴），自动完成段落与句子级对齐并支持人工修正；在电脑 / 平板 / 手机上对照阅读，并在英文原文中直接划词唤起 `context-vocab` 查词保存、复习与跳回原文。

## 功能概览

- **无后端纯静态**：文本提取（UTF-8 / GBK、PDF `pdfjs-dist`、EPUB `jszip`）、Web Worker 对齐、生词查询、FSRS 背词与 GitHub 同步全部在浏览器内完成。
- **段落与句子级自动对齐（电脑端 ≥ 1024px）**：
  - 优先按三级中英文章节标题或 EPUB 目录锚定对齐，章节识别失败自动降级全书智能对齐；
  - 采用 `MATCH_BASE = 0.35` 的动态规划对齐（`> 500` 段自动开启 Banded DP），支持三版本及以上重叠合并与句级对齐；
  - 对齐审阅页支持可疑标记筛选、章节标题编辑、8 种人工修正操作、多步撤销/重做及已有生词出处自动重定位（保护手动锁定对照句与手工译文）。
- **多端对照阅读与打印**：
  - 支持章节分页（超 300 组按二级或每 100 组拆页）及无章节书每 100 组自动分页；
  - 上下堆叠排版、版本三态显隐（常显 / 点击展开 / 隐藏）、分书配色、字号与全局行距（`--reader-line-height`）调节及防抖阅读进度同步；
  - 支持 `@media print` 导出纯净版面（自动展开点击展开版本、隐藏隐藏版本、移除生词下划线）。
- **内嵌 `context-vocab@2.1.4` 生词本与背词**：
  - 第一版开放英文（`en` / `en-*`）正文划词（单句最多 20 词），支持多版本对照句预选与相邻多句手动修改；
  - 书内下划线回显与点击详情浮卡，条目详情与复习背面支持折叠查看全部版本对照句并一键「跳转原文」。
- **多端同步与 PWA**：通过个人 GitHub 私有数据仓库同步书籍、书架索引、阅读进度与生词本；支持 JSON 备份导出/导入与 PWA 安装。

## 目录结构

```
MultiAlign/
├── docs/
│   ├── web_specs.md              产品规格说明书（v2.1）
│   ├── vocab_specs.md            ContextVocab 扩展规格说明书（v2.1）
│   └── web_implementation.md     MultiAlign v1.0.0 实施与升级维护记录
├── samples/
│   └── demo-book.ts              内置公版演示文本（《爱丽丝梦游仙境》两章英汉节选）
├── scripts/
│   └── copy-pdfjs-assets.mjs     postinstall 自动复制 pdfjs cMap 与标准字体至 public/pdfjs/
├── src/
│   ├── core/                     零 DOM 依赖对齐与数据合并纯函数
│   ├── extract/                  TXT / PDF / EPUB 提取器
│   ├── workers/align.worker.ts   Web Worker 对齐执行器
│   ├── vocab-integration/        context-vocab 存储 / 同步 / 设置合并 / UI 扩展注册
│   ├── ui/                       Preact 页面（书架、导入、审阅、阅读、Hash 路由与主壳层）
│   ├── styles/reader.css         全 :root CSS 变量主题与打印样式（无暗色模式）
│   └── main.tsx                  应用入口与严格初始化顺序
├── tests/                        Vitest 单元测试（core、提取器、存储扩展与重定位）
├── .github/workflows/deploy.yml  GitHub Actions 自动构建部署
└── vite.config.ts                base 设为 '/MultiAlign/'
```

## 本地开发、测试与部署

```bash
npm ci
npm run typecheck   # TypeScript 严格类型检查
npm test            # 运行 Vitest 单元测试
npm run dev         # 启动本地开发服务器
npm run build       # 构建生产静态产物（dist/）
```

推送到 GitHub `main` 分支后，[.github/workflows/deploy.yml](file:///d:/Dev/MultiAlign/.github/workflows/deploy.yml) 会自动执行 `npm ci` → `npm run typecheck` → `npm test` → `npm run build` 并部署到 GitHub Pages（首次上线前需在仓库 **Settings → Pages → Source** 中选择 **GitHub Actions**）。

## 上游 `context-vocab` 依赖说明

- 本项目通过 [package.json](file:///d:/Dev/MultiAlign/package.json) 锁定 `context-vocab` 的 GitHub 归档包 URL（当前 `v2.1.4` / commit `fb842a8`，带 `sha512` 校验）。
- 后续上游发版升级步骤见 [docs/web_implementation.md](file:///d:/Dev/MultiAlign/docs/web_implementation.md) 第 4 章。

## GitHub 私有数据仓库与 `ContextVocab` 互通说明

- 请在「设置」页配置自己的 **GitHub 私有仓库** 与 Fine-grained PAT（仅授予目标私有仓库 `Contents: Read and write` 权限；令牌仅保存在本机浏览器 `IndexedDB` 中，永不同步）。
- 若与独立版 [ContextVocab](https://jcagain.github.io/ContextVocab/) 配置**同一个私有仓库**，两者的单词本、生词条目、FSRS 复习进度与通用设置将双向互通，且互不删改扩展文件；若配置**不同私有仓库**，数据完全隔离。

## 规格与实施文档

- [docs/web_specs.md](file:///d:/Dev/MultiAlign/docs/web_specs.md)
- [docs/vocab_specs.md](file:///d:/Dev/MultiAlign/docs/vocab_specs.md)
- [docs/web_implementation.md](file:///d:/Dev/MultiAlign/docs/web_implementation.md)
