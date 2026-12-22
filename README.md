# 📚 InkStream

> 全网搜书 · 智能分章 · EPUB 打包

小说下载器：多书源并行搜索 → 详情预览 → 抓目录与正文 → 分章 → 前端打包成 EPUB。**Next.js 15 App Router** 全栈，可部署在 Vercel。

![InkStream 首页](docs/screenshots/home.png)

## ✨ 功能

| 模块 | 说明 |
|---|---|
| 🔍 **搜索** | `auto` 模式并行聚合多个书源，跨源去重、按相关度过滤，搜索进度实时播报 |
| 📖 **详情预览** | 封面、作者、简介、章节数量、数据来源与可用状态 |
| 📚 **抓取与打包** | 抓目录 → 按源限流并行抓正文 → 分章 → 纯前端 EPUB 打包（JSZip） |
| ⏹ **随时取消** | 下载中可中断，`AbortSignal` 一路传到抓取循环与限流闸门 |
| 📱 **灵动岛** | 按状态形变（空闲 / 搜索 / 下载 / 打包 / 完成），进度环 + 百分比，点击展开面板看进度并可取消 |
| 📕 **阅读器** | 内置阅读，主题（暗 / 米黄 / 纯黑 / 护眼绿）、栏宽、字号、行距、段距可调并本地持久化 |
| 🎨 **视觉** | 黑穹顶 + 底部双角紫辉背景（令牌驱动）、玻璃胶囊、水墨装饰层 |

## 🚀 快速开始

需要 **Node.js 22.x**（见 `package.json` 的 `engines`）。无需任何环境变量，书源抓取都走服务端路由。

```bash
npm install
npm run dev
```

打开 **http://localhost:3000**。改端口：`npx next dev -p 4000`。

## 📜 脚本

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发服务器，热更新 |
| `npm run build` | 生产构建 |
| `npm run start` | 运行生产构建产物（需先 build） |
| `npm run lint` | `next lint` |

> ⚠️ `next.config.ts` 里设了 `typescript.ignoreBuildErrors` 与 `eslint.ignoreDuringBuilds`（迁移历史代码时不希望被 strict 报错挡住构建），所以 **`npm run build` 不会报类型错误**。改完代码请单独跑一次 `npx tsc --noEmit`。

## 🗂️ 项目结构

```
app/
├── layout.tsx               根布局（字体 / metadata）
├── page.tsx                 入口 → components/AppShell
├── tokens.css               设计令牌：色板 / 背景氛围 / 语义变量
├── globals.css              Tailwind 指令 + 全局样式 + 阅读主题类
├── reader.css               阅读器排版样式
├── api/                     Route Handlers（见下表）
├── downloads|video|photo/   本机媒体文件的静态读取路由
App.tsx                      主应用：搜索 / 预览 / 下载状态机
components/
├── AppShell.tsx             客户端挂载壳（原 SPA 只在浏览器渲染）
├── DynamicIsland.tsx        灵动岛：状态 → 尺寸档 / 进度环 / 展开面板
├── BookCard.tsx             搜索结果卡片
├── ChapterDrawer.tsx        章节目录抽屉
├── CuteProgress.tsx         取书进度条
├── HeroBackdrop.tsx         首页墨色流光背景（hero-ink.webm，减速偏好时退回静态 poster）
├── StateMotion.tsx          搜索中 / 无结果 / 打包完成的状态小动效
├── DetailCover.tsx          详情页封面：3D 倾斜 + 主色光晕 + 扫光 + 完成彩带
├── Reader.tsx               阅读器
├── ReaderSettingsPanel.tsx  阅读设置面板
├── SourceSelector.tsx       书源管理面板（搜索框输入 `3068` 打开）：书源开关 + 点击书源进入排行榜单
├── SourceRankings.tsx       书源排行榜单（分段切换榜单 / 分页 / 点击书籍直接进详情下载）
├── LightPillar.tsx          Three.js 光柱实验组件（当前未挂载，见 docs/lightpillar-analysis.md）
├── LightPillar.css          光柱组件样式（同上，当前未挂载）
├── reactbits/               react-bits 移植组件（AnimatedContent / ClickSpark / SpotlightCard）
dynamic-island.css           灵动岛样式（@property --island-progress 驱动进度环）
source-selector.css          书源选择器样式
services/
├── source.ts                书源统一出口（re-export ./sources）
├── epub.ts                  纯前端 EPUB 生成（JSZip）
├── gemini.ts                预留空壳，当前无引用
└── sources/
    ├── index.ts             聚合出口（调用方 from "./source" 无需改动）
    ├── registry.ts          书源注册表 / 启用配置 / 不可用原因
    ├── api.ts               搜索 / 详情 / 下载聚合：限流、重试、可取消
    ├── smart.ts             规则驱动的智能抓取（走 scrapling）
    ├── cover.ts             封面获取与占位图
    ├── providers/           六个书源实现（wanbenge / shukuge / bqgui / alicesw / qbwx / dingdian）
    └── shared/              常量、类型、DOM、抓取、限流、缓存、文本清洗
scrapling/                    自适应抓取基础设施（SmartSelector / AdaptiveFetcher / SelectorRegistry / ElementTracker）
hooks/useReaderSettings.ts    阅读设置（localStorage 持久化）
hooks/usePrefersReducedMotion.ts  系统「减弱动态效果」监听
public/motion/                页面用的动效静音视频（webm）+ hero-poster.webp
remotion/                     Remotion 动效素材工厂（渲染上面这些视频，见 remotion/README.md）
utils/cover.ts                封面 URL 解析
types.ts                      Novel / Chapter / AppState
sources/huanmengacg.json      Legado 书源规则样例
```

### API 路由

| 路由 | 作用 |
|---|---|
| `/api/proxy` | 跨域代理：SSRF 私网校验、重定向跟随、按**原始协议**改写 HTML 相对 URL |
| `/api/browser-search` | 服务端抓搜索页 + 各书源解析（GBK / GB18030 编码判定） |
| `/api/browser-details` | 书籍详情抓取（反爬检测 + 编码判定） |
| `/api/browser-cover` | 封面查询（best-effort） |
| `/api/gbk-search` | 关键词 GBK 编码后转发搜索（完本阁用） |
| `/api/bqg` | 笔趣阁(GUI) 服务端桥接：apibi.cc 搜索 / 详情 / 目录 / 章节（AES 令牌 `enaes` 换取正文） |
| `/api/alice` | 爱丽丝书屋服务端桥接：JSON API 搜索 / 目录 / 正文（阅读票据签名 + 密文解码）；`action=rankings` 走主站运营位榜单 JSON API（`/api/v1/operations/blocks`，支持 `period` 周期与 `category` 分类筛选）；`action=rank_filters` 返回该榜单的周期 / 分类选项与说明文案；`mirror-book` / `mirror-chapter` 走 alicesw.cc 镜像的目录 / 正文 |
| `/api/scraper/proxy` · `/api/scraper/extract` · `/api/scraper/gbk-search` | AdaptiveFetcher + SmartSelector 的自适应抓取三件套 |

> 本地书库功能（`/api/list-downloads`、`/api/save-epub`、`/api/cover/[...file]`、`/downloads/[...file]`、`lib/paths.ts`）已移除：Vercel 文件系统只读，该功能在云端不可用。

## 🔌 书源

**默认参与聚合搜索**（`services/sources/registry.ts` 的 `PROVIDERS`）：

| 书源 | 站点 | 备注 |
|---|---|---|
| 完本阁 | https://www.jizai22.com | GBK 搜索 `/api/gbk-search`；详情 / 目录 / 正文走 `/api/proxy`（GB18030）；正文容器 `#htmlContent`，过滤站群广告行 |
| 书库阁 | http://www.shukuge.com | 仅 http；搜索 `/Search?wd=`，详情跳 `www.shukuge.info`；目录 `/book/ID/index.html`；章节页取内层 `#content` 避开嵌套翻页导航 |
| 笔趣阁(GUI) | https://www.bqgicq.cc → apibi.cc | 旧 HTML 页失效，改走 apibi.cc JSON 接口（经 `/api/bqg`），AES 令牌取正文 |
| 全本文学 | https://www.qbwx.org | 正则解析，不做 DOM |
| 爱丽丝书屋 | https://www.alicesw.com | JSON API（经 `/api/alice`）：搜索 `/api/v1/search/books`、目录 `/api/v1/books/{id}/chapters`、正文 `/api/v1/chapters/{no}`；阅读票据签名 + `content_encoded` RC4 变体解码。排行榜单走主站运营位接口 `/api/v1/operations/blocks`（`/api/alice?action=rankings`，支持 `period` 日榜 / 周榜 / 月榜 / 总榜与 `category` 分类筛选），周期与 27 个分类选项来自 `/api/v1/operations/blocks` 与 `/api/v1/categories`（`action=rank_filters`）；说明条文案（更新频率、更新时间）本地按站点同款规则生成。镜像站 alicesw.cc 还提供镜像书籍的详情 / 目录 / 正文（`mirror-book` / `mirror-chapter`，自动合并同章 `_n.html` 分页） |

**代码保留但默认置灰**（`SOURCE_UNAVAILABLE_REASONS`）：顶点小说网（原域名 DNS 失效）。它仍可通过 `getProviderByName` 单独调用。

> 爱丽丝书屋在部分网络环境下本机直连会超时：让**本机整机流量**走你自己的代理即可（浏览器侧的事），代码里不配置任何服务端代理；部署到 Vercel 后直连可达。

书源开关存在 `localStorage` 的 `inkstream_source_config_v2`；新增书源：在 `services/sources/providers/` 写实现 → 在 `registry.ts` 的 `PROVIDERS` 注册 → 在 `services/sources/index.ts` 按需导出。

### 书源管理 & 排行榜单（`3068`）

搜索框输入 `3068` 打开「书源」面板（Apple Settings 风格的分组列表）：

- 每行一个书源：右侧开关控制是否参与聚合搜索（`localStorage` 持久化）；置灰项显示不可用原因。
- 点击书源行进入该源的**排行榜单**页：顶部滑动分段控件切换榜单类型（爱丽丝书屋：飙升榜 / 热度榜 / 连载榜 / 新书榜 / 收藏榜 / 字数榜），下方按站点原样提供**周期**（日榜 / 周榜 / 月榜 / 总榜，按榜单而定）与**分类**（全部 + 27 个站点分类）筛选，以及说明条（上榜规则 + 更新于 HH:mm）；底部上一页 / 下一页翻页，右上角刷新按钮清缓存重拉；切换榜单时周期回到该榜单默认值、分类保留，筛选结果同样按「榜单 + 周期 + 分类 + 页码」缓存与预取，返回榜单时记住上次视野。
- 点击榜单里的任意书籍：直接进入详情并自动拉取完整目录，点「开始抓取并打包」即可整本下载为 EPUB；详情页的返回按钮会回到刚才的榜单页（「返回书源榜单」），Esc / 返回「书源」可回书源列表。
- 新增书源榜单：在 `SourceProvider` 上实现可选的 `rankings: RankingCapability`（`types` + `fetchPage(type, page, options?)`，返回 `RankingPageData`（可带 `period` / `description` / `updatedText`）；可选实现 `getFilters(type)` 返回 `RankingFilters` 提供周期 / 分类选项）。

## 🛡️ 抓取层

- **统一出口**：浏览器端一律经 `/api/proxy` 取页，避开 CORS；带 UA / Referer、15s 超时、Cloudflare 拦截页过滤；上游连接复用（Keep-Alive Agent）+ DNS 5 分钟缓存 + GET 响应内存缓存（`X-Proxy-Cache: HIT/MISS`，48MB 上限 LRU）。
- **限流**：`services/sources/shared/ratelimit.ts` —— 按 host 并发窗口（`HOST_CONCURRENCY`：qbwx 4 / shukuge 2 / alicesw 4，其余 1）+ 最小请求间隔，排队可被 `AbortSignal` 取消。
- **可取消**：`AbortSignal` 从 UI 传到 `fetchText` 与限流队列（`registerAbortSignal` / `DownloadCancelledError`）。
- **抗抖动与提速**：`/api/alice` 的章节请求对 408 / 429 / 5xx / 超时做指数退避重试（最多 3 次，尊重 `Retry-After`），票据失效时合并并发刷新（single-flight）；章节列表与正文走进程内 TTL 缓存，整本下载走 `action=chapter_batch`（一次最多 32 章并发取回）；服务端 `/api/bqg`、`/api/gbk-search`、`/api/browser-search` 带进程内缓存与 `Cache-Control`；客户端搜索 5 分钟缓存 + single-flight + 后台补全并发 4；整本下载第一轮结束后对失败章节再做一轮并发 4 的「补下载」。
- **书源侧并发**：qbwx 目录探测改为 8 路窗口并发并复用已取目录页；顶点分页间隔 250ms。
- **文本清洗**：`services/sources/shared/textClean.ts` 清掉站点导航残渣（`←` `→`、上一页 / 加入书签一类），只保留正文；爱丽丝书屋正文若夹带 `<p><img …></p>` 类 HTML 会先剥标签再入库；EPUB 正文以 DEFLATE 无损压缩打包。

## 🌌 视觉

- **背景**：`app/tokens.css` 的 `--bg-atmosphere` —— 纯黑底 + 左右下角紫辉 + 底部紫晕，参数是按设计稿做数值拟合（不是手调）出来的，实测区域 MAE 1.4~2.9 / 255。
- **灵动岛**：状态驱动的尺寸分档 + `@property --island-progress` 平滑进度环 + 展开面板；玻璃底色用 `color-mix` 真半透明（74%），带内高光描边与噪点层。
- **Remotion 动效**：`remotion/` 工程把 6 个动效渲染成静音 VP9 透明视频放在 `public/motion/`，由页面直接 `<video>` 引用（生成命令、尺寸与调参见 [`remotion/README.md`](./remotion/README.md)）：
  - 首页背景 `<HeroBackdrop>`：`hero-ink.webm` 铺满视口，进入搜索 / 详情时自动压暗到 38%；
  - 搜索中 `searching-ink.webm`、无结果 `empty-ink.webm`、打包完成 `pack-done.webm`（`<StateMotion>` / `<DetailCover celebrate>`）；
  - 榜单前三名 `.ss-rank-num.is-top` 的流光环 `rank-1/2/3.webm`；
  - 详情页封面 `<DetailCover>`：鼠标悬停 3D 倾斜 + 从封面采样主色的光晕 + 扫光，下载完成时叠加彩带；
  - 分享竖屏视频 `BookShare`（`npm run render:share`，按需导出 mp4）。
- **减弱动态效果**：系统开启 `prefers-reduced-motion: reduce` 时只保留静态 `hero-poster.webp`，其余动效视频全部不加载 / 不显示。
- 移动端：

<img src="docs/screenshots/mobile.png" width="260" alt="移动端首页">

## 📖 文档

- `docs/git-auth.md` — Git / GitHub 认证方式
- `remotion/README.md` — 动效素材工厂：产物对照 / 重新渲染 / 调参 / 许可提示
- `docs/source-vercel-options.md` — 书源在 Vercel 上的可用方案对比
- `docs/lightpillar-analysis.md` — LightPillar 光柱组件技术分析
- `docs/legado-source-converter.md` — Legado 书源规则转换
- `docs/agents/` — issue tracker / triage 标签 / 领域文档约定
- `CLAUDE.md` — agent 技能与仓库约定
- `CONTEXT.md` — 领域术语表（InkStream / Source / Provider / Chapter / EPUB / DynamicIsland …）

## ☁️ 部署到 Vercel

1. 把仓库推到 GitHub。
2. Vercel 新建项目，框架选 **Next.js**（自动识别）。
3. 部署即可 —— 不需要配置任何环境变量。

`vercel.json` 已配好 CORS 与安全响应头。

> 📌 **Serverless 文件系统只读**：EPUB 在前端用 JSZip 生成，用户直接下载，不依赖服务端写盘；原本写 `downloads/` 的本地书库功能已移除。

## 📄 License

见 [LICENSE](./LICENSE)。
