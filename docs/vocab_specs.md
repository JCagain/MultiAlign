# 语境生词与背词工具（ContextVocab）- 产品与扩展规格说明书（v2.1）

> **文档状态**：v2.1（基于已发布的 `v2.0.0` 现网实现，补充并锁定面向多语对照阅读工具 `web_specs.md` 的全套嵌入式包导出与 4 类扩展口契约，计划对应 `context-vocab@2.1.0`）。

## 0. 概述

### 0.1 一句话

一个部署在 GitHub Pages 上的纯静态语境生词本与间隔重复（FSRS）背词工具（PWA + 可嵌入核心库）：手动粘贴或输入一段英文或粤语上下文，点选词元查询离线粤典（Words.hk）或韦氏词典（Learner's / 可选 Collegiate），按单语种单词本分类保存（支持同本同键追加出处或拆分为独立条目），并用 FSRS 算法进行两阶段复习。

本工具既可作为独立 PWA（[https://jcagain.github.io/ContextVocab/](https://jcagain.github.io/ContextVocab/)）单独运行，也可作为宿主集成库（方案 A，见第 2、10 章）被外部应用（如 `docs/web_specs.md` 中的多语对照阅读工具 `multialign`）直接引入，复用全部核心逻辑、词典查询、IndexedDB 存储扩展、GitHub 同步引擎与生词/复习/设置页面。

### 0.2 使用场景与设备支持

* **全端完整可用**：手机 / 平板 / 电脑全响应式，所有功能（录入粘贴、划词查词、管理单词本、背单词、同步）均无设备限制。
* 多设备之间通过使用者自己的 **GitHub 私有数据仓库** 同步（第 4 章；是否与外部宿主工具共用同一私有仓库由设置页配置决定）。

### 0.3 关键约束

* **无后端**：所有处理（词元切分、韦氏 API 请求、离线粤典分片读取、FSRS 计算、GitHub 同步）都在浏览器里完成。Node.js 仅用于构建期词典分片生成、本地开发、Vitest 单元测试与 GitHub Actions 静态构建。
* **只存上下文，不建文章库**：本工具自身不保存整本书或长文档（整书导入、多语对齐与排版阅读由 `web_specs.md` 负责），只在保存生词时将上下文片段作为出处（`Occurrence`）随词条存入。
* **支持多单词本与语种严格隔离**：每个单词本固定单一目标语种（`lang: 'en' | 'yue'`），对应独立的云端 JSON 文件。跨本移动条目仅允许同语种单词本之间移动。
* **支持的词种与词典**：
  * **英文（`'en'`）**：Merriam-Webster's Learner's Dictionary（主词典）+ 可选 Merriam-Webster's Collegiate Dictionary（未填时仅用 Learner's）；支持音标与发音音频；支持「手动录入/编辑释义」。
  * **粤语（`'yue'`）**：离线静态分片版 **Words.hk（粵典）**，纯本地 JSON 分片按需加载（支持简繁归一与粤拼反查），返英释义与粤英双语例句；支持「手动录入/编辑释义」。**粤语不提供音频发音、不设拼写输入框**（第 7 章两阶段均采用认读模式）。
* **界面语言可切换与宿主锁定**：独立版支持中文（`zh`）与英文（`en`）界面热切换（同步至 `settings.uiLang`）。嵌入宿主应用时，宿主可通过 `VocabUIConfig.lockUiLang` 锁定界面语言（如阅读器第一版固定 `'zh'`）并保持仓库内 `settings.uiLang` 原样不覆写。
* **无暗色模式、全 CSS 变量驱动**：所有颜色、字号、间距、桌面端容器最大宽与阅读行距均通过 `:root` CSS 变量控制，无 `prefers-color-scheme` 暗色分支。
* **代码仓库公开，数据与密钥不进代码仓库**：每个访客使用自己的本机存储、私有 GitHub 仓库与个人词典密钥。

### 0.4 范围外（本工具不做）

* 整本书 / 整篇文章的导入、排版、翻页与多语对齐（见 `docs/web_specs.md`）
* 粤语语音合成（TTS）、录音跟读或粤拼默写打字测试
* 自动抓取外部网页或机器翻译 API
* Anki（`.apkg`）导出
* 多用户协作 / 账号体系

---

## 1. 术语

| 术语 | 含义 |
| :--- | :--- |
| 单词本（Wordbook） | 独立的生词集合（单语种 `'en'` 或 `'yue'`），对应一个云端数据文件 `wordbooks/<id>.json`。可自建、改名、删除，背词时可按语种或自由多选 |
| 生词条目（Entry） | 某个单词本内的一条生词，以**条目键** `key` 标识；同本内默认按条目键聚合出处，也允许同键拆存为多个独立条目以区分义项 |
| 出处（Occurrence） | 条目在某段上下文中的一次划选记录，保存原文快照、词元位置 `ranges`、原文词形 `surface`、拼写分段 `spellingParts`、可选对照译文/句 `translation`、勾选义项 `senses`、笔记及 `source` |
| 上下文（Context） | 使用者手动录入或由外部宿主（如对照阅读页）传入的原句/段落文本 |
| 词元（Token） | 英文按正则切分后的词；粤语按 Words.hk 正向最大匹配分词（或单字模式）切分后的词/字 |
| 英文认读卡 / 拼写卡 | 英文条目的两阶段复习形态：Stage 1 认读（正面词头+发音），Stage 2 拼写（按 `spellingParts` 逐段输入原文词形） |
| 粤语一阶 / 二阶认读卡 | 粤语条目的两阶段复习形态：Stage 1 仅显示词头认读，Stage 2 正面同时展示词头与粤拼（`jyutping`）认读（均无拼写输入与音频） |
| 宿主扩展（Extension） | 外部应用通过 `registerStorageExtension` / `registerSyncFileExtension` / `registerSettingsMerger` / `configureVocabUI` 注入的表结构、文件同步、设置合并与 UI 回调 |

---

## 2. 技术架构与可复用包导出

### 2.1 技术栈

| 层 | 选型 | 说明 |
| :--- | :--- | :--- |
| 构建 | Vite + TypeScript（`strict: true`） | — |
| UI | Preact（JSX + hooks）+ `@preact/signals` | 轻量响应式状态 |
| 路由 | Hash 路由（`#/add`、`#/wordbooks/:id`、`#/entries/:id`、`#/review`、`#/settings`） | 宿主集成时可由 `setCustomNavigate` 接管 |
| 本地存储 | IndexedDB（`idb` ^8.0.0） | 默认库名 `'context-vocab'`，支持 `configureDatabase` 与 `StorageExtension` |
| 间隔重复 | `ts-fsrs` ^4.5.1 | FSRS 调度 |
| PWA | `vite-plugin-pwa`（`registerType: 'prompt'`） | 粤典分片走运行时 `CacheFirst` |
| 构建期分词依赖 | `opencc-js`（`devDependencies`） | 仅构建期生成简繁映射表进 `wordshk-index.json` |
| 测试 | Vitest | `core/`、同步、扩展点单元测试 |
| 部署 | GitHub Actions → GitHub Pages（`actions/deploy-pages`） | `base: '/ContextVocab/'` |

不引入额外运行时依赖；如需新增须说明理由。

### 2.2 目录结构与包导出入口（`package.json`）

```
<repo>/
├── public/
│   ├── icons/                   PWA 图标
│   └── dict/                    构建脚本生成的 Words.hk 静态分片（不进 Git 或按发布流程生成）
│       ├── wordshk-index.json
│       ├── wordshk-jp.json
│       └── shards/00.json .. 31.json
├── scripts/
│   └── build-wordshk.mjs        解析 Words.hk CSV 并生成分片
├── src/
│   ├── index.ts                 [v2.1 新增] 供外部宿主应用引入的总入口（等价 exports "."）
│   ├── main.tsx                 独立版 PWA 入口（调用 bootstrapVocab + render(<App />)）
│   ├── styles.css               基础样式与 :root CSS 变量定义（exports "./styles.css"）
│   ├── core/                    零 DOM 依赖纯函数（exports "./core"）
│   │   ├── index.ts             core 统一导出
│   │   ├── types.ts             核心类型、常量与扩展契约类型
│   │   ├── tokenize.ts          英文与粤语分词、选区与 spellingParts 构建
│   │   ├── occurrences.ts       [v2.1 新增] selectOccurrencesByBook 纯查询器
│   │   ├── review.ts            队列生成、FSRS 序列化、拼写比对、升降级
│   │   ├── merge.ts             多单词本 / 设置（含未知字段保留与自定义合并器）/ 用量合并
│   │   ├── csv.ts               CSV 导出
│   │   └── wordshkTags.ts       粤典词性/标签中英翻译映射
│   ├── dict/
│   │   ├── mw.ts                韦氏 Learner's & Collegiate 请求与解析
│   │   ├── wordshk.ts           离线粤典加载与查词（含 setWordshkDictBaseUrl）
│   │   └── backfill.ts          pending 条目自动/手动补查
│   ├── i18n/                    中英双语字典与 useI18n / setRuntimeLocaleOverride
│   ├── storage/
│   │   ├── db.ts                IndexedDB 管理（configureDatabase / registerStorageExtension / VersionError 兼容）
│   │   └── repo.ts              CRUD、outbox、导出导入、按书查/改出处 API
│   ├── sync/
│   │   ├── github.ts            GitHub REST & Git Data API 封装（仅私有库）
│   │   └── engine.ts            同步引擎（registerSyncFileExtension / prettyJson）
│   └── ui/
│       ├── bootstrap.ts         [v2.1 新增] 提取可复用的启动流 bootstrapVocab
│       ├── config.ts            [v2.1 新增] VocabUIConfig 全局配置信号（configureVocabUI）
│       ├── router.ts            Hash 路由 + setCustomNavigate
│       ├── state.ts             全局 signals、CSS 变量应用、onAppStateRefresh
│       ├── App.tsx              独立版主壳层
│       ├── components/
│       │   ├── LookupModal.tsx       支持 source、renderSlot、统一 onSaved(result)
│       │   ├── LookupModalHost.tsx   [v2.1 新增] 命令式弹窗宿主与 openLookupModal/closeLookupModal
│       │   ├── ExtraRefsHost.tsx     [v2.1 新增] 隔离 Preact hooks 边界的外部扩展渲染宿主
│       │   ├── HighlightedContext.tsx
│       │   ├── ManualDictEditor.tsx
│       │   ├── ConfirmDialog.tsx
│       │   ├── TopBar.tsx
│       │   └── Toast.tsx
│       └── pages/
│           ├── HomePage.tsx
│           ├── AddPage.tsx
│           ├── WordbookPage.tsx
│           ├── EntryDetailPage.tsx
│           ├── ReviewPage.tsx
│           └── SettingsPage.tsx
└── tests/
```

`package.json` 导出声明（供 Monorepo / Git Submodule / 本地包直接按 TS 源码或构建产物引用）：

```json
{
  "exports": {
    ".": "./src/index.ts",
    "./core": "./src/core/index.ts",
    "./styles.css": "./src/styles.css"
  }
}
```

### 2.3 样式与 `:root` CSS 变量规范

无暗色模式。`src/styles.css` 在 `:root` 中定义全套可覆盖主题变量，且不强制锁死宿主页面的专属布局：

* `--font-size`：全局基准字号（默认 `18px`，范围 `8–24px`，由 `applyAppearanceVars` 动态写入）。
* `--container-max-width`：桌面端内容区最大宽（默认 `800px`，范围 `600–1280px`，由 `applyAppearanceVars` 动态写入）。
* `--reader-line-height`：正文阅读行距变量（默认 `1.7`，范围 `1.0–2.0`，当 `settings.appearance.lineHeight` 存在时由 `applyAppearanceVars` 同步写入 `:root`；独立版 UI 自身 `html` 仍维持 `line-height: 1.6`，宿主阅读器正文容器消费 `var(--reader-line-height, 1.7)`）。
* 色板与间距变量：`--bg`、`--surface`、`--surface-subtle`、`--text`、`--text-muted`、`--border`、`--border-strong`、`--primary`、`--primary-hover`、`--primary-soft`、`--primary-border`、`--success`、`--success-soft`、`--warning`、`--warning-soft`、`--danger`、`--danger-soft`、`--highlight-bg`、`--highlight-text`、`--space-xs/sm/md/lg/xl`、`--radius-sm/md/lg`、`--shadow-sm/md/lg`、`--font-sans`、`--font-mono`。

### 2.4 部署与 PWA

* 推到 `main` 触发 Actions：`npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `actions/deploy-pages`。
* Manifest（独立版）：`name: 'ContextVocab · 语境背词'`、`display: 'standalone'`、`start_url` 与 `scope` 为 `/ContextVocab/`。
* Service Worker：`globIgnores: ['**/dict/**']`，不预缓存 12MB+ 粤典目录；`dict/*.json` 采用 `CacheFirst` 运行时缓存（`maxEntries: 64`）。
* 跨站点共享粤典：外部宿主如无需复制分片文件，可在同一域名下调用 `setWordshkDictBaseUrl('/ContextVocab/dict/')` 直接读取已部署的分片。

---

## 3. 数据模型（`src/core/types.ts`）

所有 ID 用 `crypto.randomUUID()`；时间戳为毫秒数（`Date.now()`）。

```ts
export type WordbookKind = 'manual' | 'external'
export type TargetLang = 'en' | 'yue'
export type UiLang = 'zh' | 'en'

export interface WordbookMeta {
  id: string
  name: string
  description?: string
  kind: WordbookKind
  lang?: TargetLang               // 缺省按 'en' 处理（getWordbookLang）
  createdAt: number
  updatedAt: number
  deleted?: boolean
  deletedAt?: number
}

export type EntryStatus = 'ok' | 'pending' | 'notfound'
export type MwDictSource = 'mw-learners' | 'mw-collegiate'
export type DictSource = MwDictSource | 'wordshk' | 'manual'

export interface DictExample {
  yue: string
  eng: string
}

export interface DictItem {
  entryId: string
  hw: string
  fl: string
  posTags?: string[]
  labelTags?: string[]
  unreviewed?: boolean
  ipa?: string                    // 英文为 IPA，粤典条目复用为粤拼 Jyutping
  audioUrl?: string               // 仅英文韦氏词条存在
  defs: string[]
  examples?: (DictExample | null)[]
}

export interface DictData {
  source: DictSource
  fetchedAt: number
  headword: string
  items: DictItem[]
}

export interface OccurrenceSense {
  entryId: string
  defIndex: number
  text: string
}

export type OccurrenceSource =
  | { kind: 'manual'; label?: string }
  | {
      kind: 'external'
      app: string                 // 对照阅读工具固定传 'multialign'
      refId: string               // 对照阅读工具固定传 book.id
      label: string               // 对照阅读工具固定传 book.title
      payload?: Record<string, unknown>
    }

export interface Occurrence {
  id: string
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts: string[]
  translation?: string
  source: OccurrenceSource
  senses?: OccurrenceSense[]
  note: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
  deletedAt?: number
}

export interface CardState {
  stage: 'recognition' | 'spelling'
  streak: number
  fsrs: SerializedFsrsCard        // due / last_review 序列化为毫秒时间戳 number
  updatedAt: number
}

export interface Entry {
  id: string
  wordbookId: string
  lang?: TargetLang               // 缺省按 'en' 处理（getEntryLang）
  key: string
  status: EntryStatus
  query: string
  dict?: DictData
  metaUpdatedAt: number
  occurrences: Occurrence[]
  card: CardState
  createdAt: number
  deleted?: boolean
  deletedAt?: number
}
```

### 3.1 设置与本机状态（含宿主扩展字段）

```ts
export const DEFAULT_FONT_SIZE = 18
export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 24
export const DEFAULT_MAX_WIDTH = 800
export const MIN_MAX_WIDTH = 600
export const MAX_MAX_WIDTH = 1280
export const DEFAULT_LINE_HEIGHT = 1.7
export const MIN_LINE_HEIGHT = 1.0
export const MAX_LINE_HEIGHT = 2.0
export const MAX_CONTEXT_LENGTH = 2000
export const MAX_SELECTED_TOKENS = 20
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000
export const DAILY_MW_WARN_LIMIT = 900
export const DAILY_MW_HARD_LIMIT = 1000

export interface SyncedSettings {
  mwKey: string
  mwKeyUpdatedAt: number
  mwCollegiateKey?: string
  mwCollegiateKeyUpdatedAt?: number
  uiLang?: UiLang
  uiLangUpdatedAt?: number
  appearance: {
    fontSize: number
    maxWidth?: number
    lineHeight?: number           // [v2.1 扩展] 阅读行距 1.0–2.0（默认 1.7），跟随 appearance.updatedAt 合并
    updatedAt: number
  }
  savedLabels: {
    items: string[]
    updatedAt: number
  }
  fsrs: {
    requestRetention: number
    maximumInterval: number
    updatedAt: number
  }
  lastWordbookId?: string
  lastYueWordbookId?: string
  reviewScopeIds?: string[]
  prefsUpdatedAt: number
  // [v2.1 扩展] 宿主扩展字段：例如阅读器的 bookPrefs: Record<string, BookPrefs>
  bookPrefs?: Record<string, unknown>
  lineHeight?: number             // 兼容保留顶层可选字段（推荐存入 appearance.lineHeight）
  [key: string]: unknown
}

export interface DeviceLocal {
  deviceId: string
  github: { owner: string; repo: string; token: string; branch: string }
  syncedShas: Record<string, string>
  lastPullAt: number
  lastPushAt: number
  mwQuotaBlockedDate?: string
  mwCollegiateQuotaBlockedDate?: string
}

export interface ExportBundle {
  version: number
  exportedAt: number
  wordbooks: WordbookMeta[]
  entries: Entry[]
  settings: SyncedSettings
  usage: UsageRecord[]
  // [v2.1 新增] 存储扩展导出的附加数据，键为 StorageExtension.id（如 'multialign'）
  extensions?: Record<string, Record<string, unknown>>
}
```

### 3.2 IndexedDB 布局与高版本兼容（`src/storage/db.ts`）

基础库名默认 `'context-vocab'`（可通过 `configureDatabase({ name })` 修改，例如对照阅读工具设置为 `'multialign-vocab'`），基础版本 `DB_VERSION = 1`，内置 7 个对象仓库：

| 仓库 | 主键 | 索引 / 说明 |
| :--- | :--- | :--- |
| `wordbooks` | `id` | `WordbookMeta` |
| `entries` | `id` | 索引：`wordbookId`、`wordbookId_key`（`['wordbookId', 'key']`）、`status`、`due`（`card.fsrs.due`） |
| `settings` | 固定键 `'synced'` | `SyncedSettings` |
| `local` | 固定键 `'device'` | `DeviceLocal` |
| `dictCache` | `query` | 韦氏原始响应缓存（Collegiate 前缀 `mw-collegiate:`），仅本机，不同步 |
| `usage` | `date`（YYYY-MM-DD） | `{ date, devices, collegiateDevices? }` |
| `outbox` | 自增 `id` | `{ id?, path, createdAt }` |

**扩展机制与版本兼容**：
1. 宿主在首次 `getDB()` / `bootstrapVocab()` 前调用 `registerStorageExtension(ext)` 注册扩展对象仓库（如 `books`、`bookIndex`、`progress`）。
2. `getDB()` 计算目标版本号：`targetVersion = Math.max(DB_VERSION, ...extensions.map(e => e.version ?? 2))`。
3. 升级回调中先确保内置 7 个仓库创建完毕，再按注册顺序为每个 `StorageExtension` 自动创建其 `stores`（不存在时 `createObjectStore` 并创建缺失 `indexes`）及执行可选 `ext.upgrade(db, oldVersion, newVersion, tx)`。
4. **同库名高版本 `VersionError` 回退**：若因同一域名下其他应用曾将同一库升级到更高版本导致 `openDB(dbName, targetVersion, ...)` 抛出 `VersionError`，`getDB()` 自动捕获并改以不传版本号的 `openDB(dbName)` 重新打开，确保独立版 `ContextVocab` 不会崩坏。

---

## 4. 存储与同步

### 4.1 仓库安全与数据隔离

* **仅允许私有仓库**：设置页「测试连接 / 保存配置」与每轮同步前均验证远端仓库元数据 `private === true`，遇到公开仓库立即拒绝并停止同步。
* **互通与隔离完全由仓库配置决定**：若独立版 `ContextVocab` 与外部宿主工具指向同一个 GitHub 私有数据仓库，两者的单词本、生词、FSRS 进度、用量与可识别设置自动双向互通；独立版对扩展目录（如 `books/`、`progress.json`）在拉取与推送时原样忽略、不删改。若指向不同仓库则完全隔离。

### 4.2 数据仓库文件布局

```
wordbooks/index.json          { wordbooks: WordbookMeta[] }
wordbooks/<wordbookId>.json   { wordbookId: string, entries: Entry[] }
settings.json                 SyncedSettings
usage.json                    { days: UsageRecord[] }
（扩展路径由 SyncFileExtension 声明，如 books/index.json、books/<id>.json、progress.json）
```

JSON 统一使用 `prettyJson(data)`（UTF-8、2 空格缩进、末尾换行 `\n`）。

### 4.3 Git Data API 批量同步、排序拉取与远端删除

* **拉取（变更 + 删除）**：
  1. 获取 `default_branch` 最新 `commitSha` 与 `git/trees/{commitSha}?recursive=1` 的完整 `tree.blobShas`。
  2. **排序变更路径**：对所有 `isManagedPath(path) && local.syncedShas[path] !== sha` 的路径，按内置优先级排序执行（`wordbooks/index.json` 优先级 `10`，其余内置路径 `15`，扩展路径取 `ext.priority ?? 100`），确保索引文件先于详情文件合并。
  3. **单词本墓碑清理联动**：当 `wordbooks/index.json` 拉取合并后出现 `wb.deleted === true` 的单词本，本机同时将该 `wordbookId` 下未删除词条补充标为 `deleted: true`（避免已删单词本的旧词条继续在阅读页回显下划线或参与复习统计）。
  4. **远端已删除文件检测**：遍历 `local.syncedShas`，若某路径满足 `isManagedPath(path) && !(path in tree.blobShas)`：
     * 内置 `wordbooks/<id>.json`：检查本地单词本状态，若已墓碑化则清理对应本地未删词条；
     * 扩展路径：调用匹配扩展的 `ext.onRemoteDelete?.(path, now)`；
     * 最后统一执行 `delete current.syncedShas[path]`，触发 `notifyDataChanged()`。
* **推送（单次 Commit）**：
  * 写 `outbox` 时按路径去重并捕获 `outboxIdsToClear`；推送成功后仅清除发送前捕获的 ID，推送中途产生的新修改保留在 `outbox` 待下一轮防抖推送。
  * 扩展路径调用 `ext.serializeForPush(path, { remoteExists: Boolean(remoteShas[path]), now })`；返回 `{ content: null }` 且远端存在该文件时在 Git tree 中传递 `sha: null` 执行远端删除；返回 `{ content: undefined }`（或扩展函数返回 `undefined`）时跳过本文件。
* **空仓库初始化**：首次同步发现 `emptyRepo === true` 时，收集 `allPaths`（含扩展 `ext.getInitialPaths?.()` 返回路径）写入 `outbox`，先通过 Contents API 提交 `wordbooks/index.json` 建立默认分支，随后立即读取新 `tree` 将其余 `allPaths` 打包为单次 Git Data commit 推送。
* **冲突与退避**：`422` 非 fast-forward 自动重新拉取合并并重试（最多 3 次）；`401/403/404` 停止同步；网络错误保留 `outbox`，按 `30s / 2min / 10min` 退避并在 `online` 事件时立即重试。

### 4.4 合并规则（`src/core/merge.ts`）与设置扩展保护

| 数据 | 合并单位 | 规则 |
| :--- | :--- | :--- |
| 单词本索引 | 每本 | `updatedAt` LWW；`deletedAt > updatedAt` 时删除胜出；保留 `lang` |
| 条目元信息 / 复习卡 | 每条 | `metaUpdatedAt` LWW / `card.updatedAt` LWW；不同 `id` 永不自动合并 |
| 出处 | 每条 `occ.id` | 并集；同 `id` 取 `updatedAt` LWW；`deletedAt >= updatedAt` 删除胜出 |
| 条目删除 | 条目 | `deletedAt` 晚于自身及所有子字段时间则删除胜出 |
| 用量 | 每天 × 每设备 | 各自取 `Math.max`；仅保留最近 7 天 |
| 设置 | 分域 LWW | `mwKeyUpdatedAt`、`mwCollegiateKeyUpdatedAt`、`uiLangUpdatedAt`、`appearance.updatedAt`、`savedLabels.updatedAt`、`fsrs.updatedAt`、`prefsUpdatedAt` 各自 LWW |

**未知/扩展设置字段保护与自定义合并链（v2.1 核心修正）**：
1. `mergeSettings(local, remote)` 先收集双方所有非内置已知键的额外属性：
   * 若存在同名时间戳 `<key>UpdatedAt`（数值），按时间戳 LWW 决定取 `remote[key]` 还是 `local[key]`；
   * 否则若双方值为含数值 `.updatedAt` 的普通对象，按 `.updatedAt` LWW；
   * 否则按 `prefsUpdatedAt` LWW。
2. 随后依次执行通过 `registerSettingsMerger(merger)` 注册的全部自定义合并器（如 `multialign` 对 `bookPrefs` 按每本书各自 `BookPrefs.updatedAt` 合并），并将最终结果存入 `settings`。
3. 在 `SettingsPage` 保存局部外观（字号、最大宽等）时，必须通过 `{ ...current.appearance, fontSize, maxWidth, updatedAt }` 保留 `appearance.lineHeight` 等扩展属性。

### 4.5 手动备份与清空（联动 `StorageExtension`）

* `exportAllDataBundle()`：收集全部 `StorageExtension.onExport?.(db)` 的返回值存入 `bundle.extensions[ext.id]`（**永不包含 `local` 中的 GitHub PAT**）。
* `importDataBundle(bundle)`：合并核心数据后，若存在 `StorageExtension.onImport`，依次调用 `ext.onImport(bundle.extensions?.[ext.id], bundle, db)`，将其返回的 `outboxPaths` 一并加入 `enqueueOutbox`，随后调用 `refreshAppState(true)` 通知 UI 与宿主刷新。
* `clearAllLocalData()`：清空 7 个内置表后，对每个 `StorageExtension` 调用 `ext.onClear(db)`（未提供时默认清空其 `stores` 声明的所有对象仓库）。

---

## 5. 录入上下文与划词查词

### 5.1 录入与分词（`src/core/tokenize.ts`）

* 上下文标准化：`normalizeContext` 统一换行为 `\n`、去首尾空白行；手动输入上限 `2000` 字符（底层数据结构与外部传入不限长）。
* **英文词元切分（`tokenizeContext`）**：正则 `TOKEN_REGEX = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g`，保留标点与空白为不可点 `text` 段；支持不连续及跨行点选；单次最多选 `MAX_SELECTED_TOKENS = 20` 个词元。
* **粤语词元切分（`tokenizeCantoneseContext`）**：支持 `'word'`（基于 `wordshk-index.json` 的正向最大匹配，含 `opencc-js` 生成的简繁映射表 `normalizeS2T`）与 `'char'` 单字模式；内嵌英文词整词切分；严格保留代理对与 UTF-16 `start`/`end` 偏移。
* **自动语种识别与分段辅助**：
  * `detectContextLang(text)`：含汉字（`\p{Script=Han}`）返回 `'yue'`，否则 `'en'`。
  * `buildSpellingPartsFromRanges(context, ranges, surface?, lang?)`：依据 `ranges` 之间是否仅为空白字符判断是否连续，连续选词合并为单个 `spellingParts` 元素（如 `gave up` → `['gave up']`），不连续处分段（如 `picked … up` → `['picked', 'up']`）。

### 5.2 英文韦氏查词与额度计数

* 支持 **Merriam-Webster's Learner's Dictionary**（主词典）与可选 **Merriam-Webster's Collegiate Dictionary**（两词典分别缓存、分别计每日 `900` 预警 / `1000` 硬上限及 `mwQuotaBlockedDate` / `mwCollegiateQuotaBlockedDate`）。
* 命中本机 `dictCache` 不发请求、不计额度；离线/无密钥/额度满走 `pending`；返回建议/空结果可手动录入释义或记为 `notfound`。

### 5.3 粤语 Words.hk 离线查词（`src/dict/wordshk.ts`）

* 分片文件位于 `${getDictBaseUrl()}wordshk-index.json`、`wordshk-jp.json` 与 `shards/00..31.json`，支持 `setWordshkDictBaseUrl(url)` 覆盖路径。
* 支持粤字原词、简体自动转繁体查询、带声调/无声调粤拼反查（如 `sik6` / `sik`）及前缀/子串建议。
* 条目按 `(posTags, labelTags)` 聚合义项，含粤拼 `ipa`（展示但不发声）与双语例句 `examples: { yue, eng }[]`。

### 5.4 查词保存弹窗（`LookupModal` & `LookupModalHost`）

查词弹窗同时支持在 `AddPage` 中声明式挂载（`<LookupModal />`）及在宿主应用根节点挂载 `<LookupModalHost />` 后从任意页面通过 `openLookupModal(params)` 命令式唤起：

* 初始化防抖保护：已打开且选中键值 `[context, ranges, query, mode, lang]` 未变化时，宿主父组件普通重渲染**不得重置**弹窗内的 `translation`、`source`、`note`、勾选义项等草稿状态。
* 省略可推算参数时的默认值：
  * `lang` 省略 → `detectContextLang(context)`；
  * `spellingParts` 省略 → `buildSpellingPartsFromRanges(context, ranges, surface, effectiveLang)`；
  * `query` 省略 → 由 `surface` 按语种自动拼接（英文空格连接转小写）。
* 目标单词本：仅筛选同语种 `getWordbookLang(wb) === effectiveLang` 的单词本，默认选中上次使用的同语种单词本（`lastWordbookId` / `lastYueWordbookId`），若尚无同语种单词本则自动创建默认本；支持弹窗内「+ 新建单词本」。
* **自定义插槽 `renderSlot`**：位置位于拼写分段/条目键区之后、笔记输入框之前。`LookupModal` 内部维护 `draftTranslation` 与 `draftSource` state，并将 `{ translation, setTranslation, source, setSource }` 传给 `renderSlot`；保存时直接将最新 `draftTranslation`（`trim() || undefined`）与 `draftSource` 写入 `Occurrence`。
* **统一保存回调**：无论是 `openLookupModal` 还是 `<LookupModal>`，保存后均触发 `onSaved?.(result: LookupSaveResult)`，返回 `{ wordbookId, wordbookName, entry, occurrence, mode: 'append' | 'new' }`。

---

## 6. 单词本与生词管理

* **首页（`HomePage`）**：
  * 受 `VocabUIConfig.supportedTargetLangs` 控制：仅配置 `['en']` 时新建单词本弹窗隐藏语种选择并固定创建 `'en'` 单词本；若云端仓库已同步来 `'yue'` 单词本则列表正常展示并可复习。
  * 当所有单词本均为 0 条目时展示引导卡片：若配置了 `VocabUIConfig.emptyWelcomeAction`，使用自定义文案与跳转按钮（例如「打开演示书 / 导入文本」），否则显示默认的「粘贴第一段上下文」跳转到 `/add`。
* **生词列表（`WordbookPage`）**：支持单本与「全部单词本」视图，支持搜索（`key` / `context` / `source.label`）、筛选与排序。
* **条目详情（`EntryDetailPage`）**：
  * 支持修改条目键（同本同键冲突可合并或拆立）、同语种跨本移动、重查或手动编辑释义、重置 FSRS 状态。
  * **外部出处扩展示槽（v2.1）**：
    * 对 `occ.source.kind === 'external'` 的每条出处卡片，当配置了 `onJumpToSource` 时，在卡片操作栏渲染「跳转原文 / Jump to Source」按钮；若同时配置了 `getJumpToSourceState?.(occ)` 且返回 `null` 则隐藏该按钮，返回 `{ disabled: true, reason }` 则置灰禁用按钮并显示原因文本。
    * 当配置了 `renderExtraRefs` 且 `occ.source.kind === 'external'` 时，在出处正文/译文下方通过独立组件边界 `<ExtraRefsHost occ={occ} renderExtraRefs={renderExtraRefs} />` 挂载外部对照句（确保宿主内部可安全使用 Preact `hooks` 异步读库或响应式订阅 Signals，返回 `null` 时不占任何垂直间距）。
    * 编辑外部出处时，保留原 `{ ...o.source }`（含 `app`、`refId`、`payload`），仅更新可编辑字段。
* **CSV 导出（`src/core/csv.ts`）**：UTF-8 带 BOM、CRLF 换行、支持导出当前筛选项。

---

## 7. 背单词（`ReviewPage`）

* **范围与队列**：按选中单词本过滤，分别生成「到期复习」与「新词」队列；无新词/复习上限。会话内评分后若 FSRS 下次到期时间在合理短间隔内（重学步长），暂存于待回插列表并在当前实际时间达到 `due` 时插回队列。
* **英文复习卡**：
  * Stage 1（`recognition`）：正面词头 + 发音按钮，「认识 / 提示 / 忘记」，点「提示」展示轮换出处上下文；
  * Stage 2（`spelling`）：正面提示参考译文 + 挖空上下文 + 挖空释义 + 发音，按 `spellingParts` 渲染对应数量输入框逐段校验（大小写不敏感、弯直引号等同）。
* **粤语复习卡**：
  * Stage 1（`recognition`）：正面仅显示粤字词头，无发音按钮、无拼写框；
  * Stage 2（`spelling` 标记复用，UI 为二阶认读）：正面显示粤字词头 + 粤拼（`jyutping`），交互仍为「认识 / 提示 / 忘记」，连续阶段规则与英文一致。
* **复习背面的外部出处扩展（v2.1）**：
  * 无论背面展示「当前出处卡片」还是展开「全部出处」列表，只要某条出处 `occ.source.kind === 'external'`：
    1. 支持通过 `getJumpToSourceState` + `onJumpToSource` 在卡片头部渲染「跳转原文」按钮（含禁用态与原因提示）；
    2. 支持通过 `<ExtraRefsHost />` 渲染 `renderExtraRefs(occ)`。

---

## 8. 设置页与 9. 错误处理

### 8.1 设置页（`SettingsPage`）扩展能力

1. **同步与仓库检验**：owner / repo / token / branch；测试连接与保存时强制私有库检查（`private === true`）。
2. **词典设置**：Learner's 密钥、Collegiate 密钥与各自今日用量。
3. **复习 FSRS**：目标记忆保留率（`0.75–0.97`）与最大间隔天数。
4. **标签**：常用来源标签 CRUD。
5. **外观**：
   * 当 `VocabUIConfig.lockUiLang` **未设置**时显示界面语言（中文 / English）下拉框；锁定时隐藏该下拉框但同步仍不抹除已有 `uiLang`。
   * 字号（`8–24px`）与桌面端最大宽（`600–1280px`）。
   * **外观插槽**：在外观卡片末尾挂载 `VocabUIConfig.renderExtraAppearance?.()`（或 `SettingsPageProps.renderExtraAppearance?.()`），供宿主阅读器插入全局行距（`1.0–2.0`）等外观滑块并写入 `settings.appearance.lineHeight`。
6. **数据备份**：导出 JSON（含 `extensions`）、导入 JSON（含 `extensions` 合并与入队 outbox）、导出全部 CSV、清除本机数据（联动 `StorageExtension.onClear`）。
7. **其他与关于**：在「数据」卡片前后预留 `renderExtraSettings?.()`；当 `supportedTargetLangs` 仅含 `'en'` 且本地无粤语条目时自动隐藏 Words.hk 开源声明块。

### 8.2 错误处理

保留 `v2.0` 全部错误分类（手动上下文空/`>2000` 字、选词 `>20`、单词本空/重名、韦氏无密钥/401/429 额度阻断/查无、GitHub 私有库校验失败/401/403/404/422 冲突重试、IndexedDB 不可用或配额溢出全屏阻断），提示语随当前界面语言自动切换中/英文。

---

## 10. 外部扩展与宿主接入契约（v2.1 锁定 TypeScript API）

以下导出清单由 `src/index.ts`（及对应纯函数由 `src/core/index.ts`）提供，阅读器（`docs/web_specs.md`）按此签名精确对接。

### 10.1 启动配置、数据库命名、路由、词典路径与状态订阅

```ts
export interface VocabEmptyWelcomeAction {
  title?: string
  description?: string
  buttonLabel: string
  onClick: () => void
}

export interface JumpToSourceState {
  disabled?: boolean
  reason?: string
}

export interface VocabUIConfig {
  lockUiLang?: UiLang
  supportedTargetLangs?: TargetLang[] // 默认 ['en', 'yue']
  emptyWelcomeAction?: VocabEmptyWelcomeAction
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
  onJumpToSource?: (occurrence: Occurrence) => void
  getJumpToSourceState?: (occurrence: Occurrence) => JumpToSourceState | null
  renderExtraAppearance?: () => ComponentChildren
  renderExtraSettings?: () => ComponentChildren
}

export interface BootstrapVocabOptions {
  ensureDefaultWordbook?: boolean // 默认 true
  startSync?: boolean             // 默认 true
  autoBackfill?: boolean          // 默认 true
  dictBaseUrl?: string
  customNavigate?: (vocabPath: string, route: Route) => void
  ui?: VocabUIConfig
}

export function configureDatabase(options: { name?: string }): void
export function configureVocabUI(config: VocabUIConfig): void
export function bootstrapVocab(options?: BootstrapVocabOptions): Promise<void>
export function setCustomNavigate(fn: ((vocabPath: string, route: Route) => void) | null): void
export function setWordshkDictBaseUrl(url: string | null): void
export function onAppStateRefresh(fn: () => void | Promise<void>): () => void
```

> **调用时序约束**：`configureDatabase`、`registerStorageExtension`、`registerSyncFileExtension`、`registerSettingsMerger` 必须在 `bootstrapVocab()` 或首次 `getDB()` 之前完成注册（在宿主 `main.tsx` 顶层同步执行）。

### 10.2 存储扩展、文件同步扩展与设置自定义合并

```ts
export interface ExtraStoreSpec {
  name: string
  options?: IDBObjectStoreParameters
  indexes?: {
    name: string
    keyPath: string | string[]
    options?: IDBIndexParameters
  }[]
}

export interface StorageExtension {
  id: string
  version?: number
  stores?: ExtraStoreSpec[]
  upgrade?: (
    db: IDBPDatabase<any>,
    oldVersion: number,
    newVersion: number | null,
    tx: IDBPTransaction<any, string[], 'versionchange'>
  ) => void
  onExport?: (db: IDBPDatabase<any>) => Promise<Record<string, unknown>>
  onImport?: (
    extData: Record<string, unknown> | undefined,
    bundle: ExportBundle,
    db: IDBPDatabase<any>
  ) => Promise<{ outboxPaths?: string[] } | void>
  onClear?: (db: IDBPDatabase<any>) => Promise<void>
}

export function registerStorageExtension(ext: StorageExtension): () => void

export interface SyncPushResult {
  content: string | null // 非 null 写入/更新文件；null 从远端 tree 删除该文件
  summaryLabel?: string
}

export interface SyncFileExtension {
  id: string
  priority?: number // 默认 100；数字小者优先拉取执行（books/index.json 用 10，books/<id>.json 用 20）
  match: (path: string) => boolean
  getInitialPaths?: () => Promise<string[]> | string[]
  pullAndMerge: (path: string, remoteData: unknown, now: number) => Promise<void>
  onRemoteDelete?: (path: string, now: number) => Promise<void>
  serializeForPush: (
    path: string,
    ctx: { remoteExists: boolean; now: number }
  ) => Promise<SyncPushResult | undefined>
}

export function registerSyncFileExtension(ext: SyncFileExtension): () => void
export function prettyJson(data: unknown): string

export type SettingsExtensionMerger = (
  local: SyncedSettings,
  remote: SyncedSettings,
  baseMerged: SyncedSettings
) => SyncedSettings

export function registerSettingsMerger(merger: SettingsExtensionMerger): () => void
```

### 10.3 查词弹窗、宿主与分词纯函数导出

```ts
export interface LookupModalSlotContext {
  translation: string
  setTranslation: (next: string) => void
  source: OccurrenceSource
  setSource: (
    next: OccurrenceSource | ((prev: OccurrenceSource) => OccurrenceSource)
  ) => void
}

export interface LookupSaveResult {
  wordbookId: string
  wordbookName: string
  entry: Entry
  occurrence: Occurrence
  mode: 'append' | 'new'
}

export interface OpenLookupModalParams {
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts?: string[]
  translation?: string
  source: OccurrenceSource
  lang?: TargetLang
  query?: string
  mode?: 'lookup' | 'direct-pending'
  renderSlot?: (ctx: LookupModalSlotContext) => ComponentChildren
  onSaved?: (result: LookupSaveResult) => void
  onClose?: () => void
}

export function LookupModalHost(): VNode | null
export function openLookupModal(params: OpenLookupModalParams): void
export function closeLookupModal(): void
```

同步导出核心分词与选词函数（`.` 与 `./core` 均导出）：
* `TOKEN_REGEX`、`normalizeContext`、`tokenizeContext`、`tokenizeCantoneseContext`、`extractTokens`、`areTokensContiguous`、`buildSpellingPartsFromRanges`、`buildSelectionFromTokens`、`detectContextLang`（主入口 `.` 另导出 `ensureWordshkIndex`）。

### 10.4 按书查/改出处的读写方法

```ts
export interface BookOccurrenceRecord {
  entryId: string
  wordbookId: string
  key: string
  lang: TargetLang
  status: EntryStatus
  entry: Entry
  occurrence: Occurrence
}

export interface QueryBookOccurrencesOptions {
  app?: string
  includeDeleted?: boolean
  activeWordbookIds?: ReadonlySet<string>
}

export function selectOccurrencesByBook(
  entries: Entry[],
  bookId: string,
  options?: QueryBookOccurrencesOptions
): BookOccurrenceRecord[]

export function getOccurrencesByBook(
  bookId: string,
  options?: Omit<QueryBookOccurrencesOptions, 'activeWordbookIds'>
): Promise<BookOccurrenceRecord[]>

export type OccurrencePatch = Partial<
  Pick<
    Occurrence,
    | 'context' | 'ranges' | 'surface' | 'spellingParts' | 'translation'
    | 'source' | 'senses' | 'note' | 'deleted' | 'deletedAt'
  >
>

export interface BatchUpdateOccurrencesResult {
  updatedOccurrenceCount: number
  updatedEntryIds: string[]
}

export function updateOccurrencesByBook(
  bookId: string,
  updater: (occurrence: Occurrence, entry: Entry) => OccurrencePatch | null | undefined,
  options?: { app?: string; syncOutbox?: boolean }
): Promise<BatchUpdateOccurrencesResult>

export interface OccurrenceUpdateItem {
  occurrenceId: string
  entryId?: string
  patch: OccurrencePatch
}

export function batchUpdateOccurrences(
  updates: OccurrenceUpdateItem[],
  options?: { syncOutbox?: boolean }
): Promise<BatchUpdateOccurrencesResult>
```

**批量更新事务不变量**：
1. 两个写入方法均在**单一 IndexedDB `'entries'` 读写事务**内完成变更写入；
2. 每条被修改的 `occurrence` 自动递增 `updatedAt = Math.max(now, occ.updatedAt + 1)`；
3. 按受影响条目的 `wordbookId` 去重，若 `options.syncOutbox !== false` 则自动调用 `enqueueOutbox(['wordbooks/<wbId>.json', ...])`；
4. 自动通过内部监听器同步刷新内存 `entriesSignal.value`，调用方无需手动再读全表。

### 10.5 UI 页面、组件与响应式状态导出清单

* **页面组件**：`HomePage`、`AddPage`、`WordbookPage`、`EntryDetailPage`（支持可选覆盖 props：`renderExtraRefs`、`onJumpToSource`、`getJumpToSourceState`）、`ReviewPage`（同上覆盖 props）、`SettingsPage`（支持可选覆盖 props：`renderExtraAppearance`、`renderExtraSettings`）。
* **公共 UI 组件**：`LookupModal`、`LookupModalHost`、`Toast`、`TopBar`、`HighlightedContext`、`ConfirmDialog`、`ManualDictEditor`。
* **状态与存储同步导出**：`wordbooksSignal`、`entriesSignal`、`settingsSignal`、`todayUsageSignal`、`todayCollegiateUsageSignal`、`syncStatusSignal`、`toastSignal`、`fatalStorageErrorSignal`、`refreshAppState`、`applyAppearanceVars`、`showToast`、`getDB`、`verifyStorageReady`、`enqueueOutbox`、`getDeviceLocal`、`getSyncedSettings`、`saveSyncedSettings`、`syncEngine`、`runPendingBackfill`、`useI18n`、`getMessages`。

---

## 11. `v2.0.0 → v2.1.0` 代码实施清单（待确认执行）

按模块拆解待改动文件（确保独立版 Zero Regression + 宿主集成 100% 契合）：

1. **`package.json`**：增加 `"exports"`（`.`、`./core`、`./styles.css`），版本号升至 `2.1.0`。
2. **`src/core/types.ts`**：增加 `DEFAULT_LINE_HEIGHT` / `MIN_LINE_HEIGHT` / `MAX_LINE_HEIGHT`、`SyncedSettings.appearance.lineHeight`、`bookPrefs`、`[key: string]: unknown`、`ExportBundle.extensions`。
3. **`src/core/occurrences.ts` & `src/core/index.ts`**：实现 `BookOccurrenceRecord`、`QueryBookOccurrencesOptions` 与 `selectOccurrencesByBook` 并在 `src/core/index.ts` 重导出全部核心纯函数与类型。
4. **`src/core/merge.ts`**：更新 `mergeSettings` 通用未知字段 LWW 保留逻辑 + 实现 `registerSettingsMerger` 与导出 `applySettingsExtensionMergers`；在 `mergeExportBundles` 中自动串联。
5. **`src/storage/db.ts`**：实现 `configureDatabase`、`ExtraStoreSpec`、`StorageExtension`、`registerStorageExtension`、`getRegisteredStorageExtensions`、`VersionError` 无版本号重开兼容、测试辅助重置 `resetDBForTests`。
6. **`src/storage/repo.ts`**：
   * 扩展 `exportAllDataBundle` / `importDataBundle` / `clearAllLocalData` 联动 `StorageExtension`；
   * 实现 `getOccurrencesByBook`、`updateOccurrencesByBook`、`batchUpdateOccurrences` 与内存条目刷新回调 `registerEntryStateSync`。
7. **`src/sync/engine.ts`**：导出 `prettyJson`、`SyncPushResult`、`SyncFileExtension`、`registerSyncFileExtension`；实现拉取优先级排序、单词本墓碑联动清理本地条目、远端文件删除扫描与 `onRemoteDelete` 调用、空仓库初始化集成 `getInitialPaths`。
8. **`src/dict/wordshk.ts` & `src/i18n/*`**：添加 `setWordshkDictBaseUrl`、`setRuntimeLocaleOverride`（支持 `lockUiLang` 时强制文案切换但不覆盖设置页底层值）；新增 `jumpToSourceBtn`（`'跳转原文'` / `'Jump to Source'`）。
9. **`src/ui/router.ts`、`src/ui/config.ts`、`src/ui/state.ts`、`src/ui/bootstrap.ts`、`src/main.tsx`**：
   * `router.ts` 增加 `setCustomNavigate`；
   * `config.ts` 实现 `configureVocabUI`；
   * `state.ts` 实现 `applyAppearanceVars` 同步写入 `--reader-line-height`、实现 `onAppStateRefresh` 并在 `refreshAppState` 末尾执行、注册 `repo.ts` 的条目刷新监听；
   * `bootstrap.ts` 封装 `bootstrapVocab`，`main.tsx` 简化为调用 `bootstrapVocab` + `render(<App />)`。
10. **`src/styles.css` & UI 组件/页面**：
    * `:root` 新增 `--reader-line-height: 1.7`；
    * `LookupModal.tsx` 支持可选 `mode` / `lang` / `spellingParts` / `initialQuery` / `source` / `renderSlot`、统一 `onSaved(result)` 与草稿防重置锁；
    * 新增 `LookupModalHost.tsx`（含 `openLookupModal` / `closeLookupModal`）与 `ExtraRefsHost.tsx`；
    * `EntryDetailPage.tsx` & `ReviewPage.tsx` 挂载 `onJumpToSource` + `getJumpToSourceState` 与 `<ExtraRefsHost />`；
    * `HomePage.tsx`、`SettingsPage.tsx`、`AddPage.tsx` 适配 `supportedTargetLangs`、`emptyWelcomeAction`、`lockUiLang`、`renderExtraAppearance`、`renderExtraSettings` 与展开保留 `...current.appearance`。
11. **`src/index.ts`**：完整导出第 10 章锁定的全部公共 API、页面、组件与类型。

---

## 12. 验收标准

### 12.1 单元测试（Vitest）

除既有 `v2.0` 用例（英语/粤语分词、双词典、两阶段 FSRS 升降级、多单词本合并、CSV）全部通过外，须新增 `tests/extensions.test.ts` 全覆盖：

* `mergeSettings` 未知字段（`bookPrefs`、`appearance.lineHeight`、`lineHeight`）保留与 `registerSettingsMerger`；
* `selectOccurrencesByBook`（过滤 `deleted`、已删除单词本、`app` 标识）；
* `StorageExtension` 建表、高版本回退、导出 `extensions`、导入合并及清空清理；
* `updateOccurrencesByBook` 与 `batchUpdateOccurrences`（单事务递增 `updatedAt`、受影响单词本入队 `outbox`、`entriesSignal` 即时同步）；
* `SyncFileExtension`（`priority` 拉取排序、`serializeForPush` 写入与 `null` 删远端、远端删除触发 `onRemoteDelete`、单词本墓碑联动清除本地未删词条）；
* `LookupModal` 省略 `spellingParts` 时连续词组自动合并及 `openLookupModal` 签名兼容。

### 12.2 集成与端到端验证

* **独立模式回归**：`npm run typecheck`、`npm test`、`npm run build` 零错误；独立 PWA 打开不报错，原有英文与粤语查词、复习、中英切换及 GitHub 同步全正常。
* **同源与互通验证**：独立版与阅读器指向同一 GitHub 私有仓库时，划词与复习互通互不抹除扩展字段；配置不同仓库时完全隔离。
