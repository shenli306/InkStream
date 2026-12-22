# InkStream 动效素材工厂（Remotion）

页面里的装饰性动效（首页墨色背景、搜索中 / 无结果 / 打包完成的小动画、榜单前三名流光）都由本目录的 Remotion 工程渲染成静音 loop 视频，放在 `../public/motion/` 由页面直接引用。渲染产物已提交进仓库，**平时改页面不需要装这个目录的依赖**；只有想改动画本身或重新出图时才需要它。

## 目录

- `src/Root.tsx` — 注册 6 个 Composition（尺寸 / 时长 / 默认 props）
- `src/compositions/*` — 每个动效一个文件（HeroInk / SearchingInk / EmptyInk / PackDone / RankShine / BookShare）
- `src/components/InkField.tsx`、`Sparkles.tsx` — 共用的墨色粒子底与星点
- `src/theme.ts` — 与 `app/globals.css` 同一套色板（`INK`）
- `props/rank-1..3.json` — 榜单前三名的流光配色（金 / 银 / 铜）
- `props/book-share.example.json` — 分享视频示例输入

## 产物对照

| Composition | 尺寸 · 时长 | 输出文件 | 页面位置 |
|---|---|---|---|
| HeroInk | 1920×1080 · 240f@30 | `public/motion/hero-ink.webm` + `hero-poster.webp` | `App.tsx` 顶层 `<HeroBackdrop>`：固定铺满视口的墨色流光，进入搜索 / 详情时压暗（`.hero-backdrop.is-dim`） |
| SearchingInk | 360×360 · 72f@30 · 循环 | `searching-ink.webm` | 搜索中状态（`<StateMotion name="searching">`），配文「正在翻遍各个书源…」 |
| EmptyInk | 560×420 · 120f@30 · 循环 | `empty-ink.webm` | 无结果（「未找到相关小说…」）时替换红色错误提示的插画位 |
| PackDone | 600×600 · 60f@30 · 一次性 | `pack-done.webm` | 下载完成时：详情页封面上的彩带（`<DetailCover celebrate>`） |
| RankShine | 320×320 · 循环 | `rank-1.webm` / `rank-2.webm` / `rank-3.webm` | 榜单前三名 `.ss-rank-num.is-top` 背后的流光环 |
| BookShare | 1080×1920 · 150f@30 | `out/book-share*.mp4`（不提交，按需渲染） | 书封分享竖屏小视频，独立导出用 |

## 重新渲染

```powershell
cd remotion
npm install
npm run render:all        # 重新生成 public/motion 下全部 webm / 封面图
npm run render:hero       # 或只渲染某一个（render:poster / render:searching / render:empty / render:pack / render:rank1..3）
npm run studio            # Remotion Studio 实时预览
npm run typecheck
```

BookShare 分享视频（按需渲染，不参与页面）：

```powershell
cd remotion
npm run render:share      # 用默认 props 出 out/book-share.mp4（H.264）
# 换成自己的书：
npx remotion render src/index.ts BookShare out/my-book.mp4 --codec=h264 --crf=20 --props='{"title":"书名","author":"作者","coverUrl":"https://.../cover.jpg","tagline":"InkStream"}'
```

`coverUrl` 需要是可被 Remotion 浏览器进程访问的图片地址（也支持本地文件路径），空字符串时用书名首字 + 渐变底占位。示例见 `props/book-share.example.json`。

## 改动画时注意

- webm 一律 VP9 + 透明通道（`--codec=vp9 --pixel-format=yuva420p`），循环动画首尾帧要能无缝衔接。
- 页面侧对 `prefers-reduced-motion: reduce` 做了降级：`HeroBackdrop` 只用静态 `hero-poster.webp`，其余 `video[data-motion]` 由 `app/globals.css` 的媒体查询隐藏；新增动效保持 `data-motion` 属性即可自动生效。
- 页面上所有动效都是 `muted playsInline preload="auto" aria-hidden`，纯装饰，不承载信息。
- 配色改 `src/theme.ts` 后重新 `npm run render:all`；页面侧对应色值在 `app/globals.css` 的 `.hero-backdrop*` / `.detail-cover*`。
- 根项目 `tsconfig.json` 的 `exclude` 已含 `"remotion"`，避免 Next 构建扫到这里的依赖；`remotion/` 自带一份 `tsconfig.json` 单独做类型检查。

## License 提示

Remotion 对个人与 3 人以内的小团队免费，更大规模的公司使用需要购买 Company License（<https://www.remotion.dev/license>）。仓库里提交的只是渲染好的 `.webm` 静态素材，网站运行时不依赖 Remotion；若要在商业团队中重新渲染，请先确认许可。
