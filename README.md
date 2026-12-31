# Sonetto_Library — Tranquil Repose

> May the peace be with us.

在线站点：**[https://sonetto.wiki](https://sonetto.wiki)**

基于 **Astro 7 + Vite 8 + Tailwind CSS 4 + TypeScript + Cloudflare Workers (KV & R2)** 构建的个人网站空间，遵循 **Google Material Design 3 Expressive（2025 动态色彩规范）**，统一搭载 **Google Sans** 可变字体体系，集成跨页音乐空间、WebGL 3D MMD 角色交互舞台、全屏 RSS 订阅阅读器、私有在线管理工作台与边缘人机验证。

---

## 核心特性

### 1. Google Material Design 3 Expressive (2025)
- **SPEC_2025 动态色彩引擎**：基于 `@materialx/material-color-utilities`，内置 6 款 Pixel 高可读种子色、360° HCT 自由色相滑块、`Tonal / Fidelity / Expressive / Neutral` 四种色盘风格、`0.0 / 0.5 / 1.0` 对比度等级，支持**跟随壁纸自动提取莫奈主题色**与动态主题色 Favicon。
- **纯 Google Sans 字体体系**：自托管 **Google Sans Flex** 可变字体（支持 `标准 / 柔圆` 与 `ROND` 圆润度实时滑块），配合边缘代理的 **Google Sans Code** 与 **Noto Sans SC**，不随系统默认字体漂移。
- **全站视觉与交互规范**：Expressive 分段列表、有机形态徽章（`Cookie-9` 等）、零过冲滑动指示条、单帧无闪烁浅色/深色模式切换；移动端配备 5 项对称底部导航栏（首页 / 归档 / 动态 / 展览 / 更多）与文章阅读悬浮工具栏。

### 2. 动态壁纸与智能取景
- **4 种壁纸显示模式**：横幅壁纸、全屏壁纸、毛玻璃壁纸、纯粹 M3 表面。
- **全量官方壁纸库与智能焦点**：默认自动同步《重返未来：1999》全量横竖屏官方壁纸库，内置画面人物/主体焦点自动识别与手动拖拽微调、遮罩浓度/模糊度调节、壁纸锁定、本地上传、个人资料栏背景自定义及外部随机图 API 管理器。

### 3. Netease Music(雾 跨页音乐空间 (`/music`)
- **跨页无缝播放**：基于 Astro View Transitions (`transition:persist`) 实现页面跳转音乐不中断，支持网易云等多平台歌单在线解析与 SWR 缓存。
- **沉浸播放与精准歌词**：GPU 驱动波浪播放进度条、与播放条等粗的无级 M3 直线音量条、逐行平滑对齐歌词、防跳动桌面悬浮歌词、沉浸全屏视图与动态色彩音乐海报导出。
- **系统媒体控件与多人「一起听」**：完整适配浏览器与 Windows 系统 Media Session 跨标签页控制；内置基于 Cloudflare KV 的云端多人实时「一起听」房间，支持成员列表展示与播放状态同步。

### 4. WebGL 3D MMD 交互舞台（Babylon.js 9 + 私有 R2）
- **实时 3D 角色渲染**：基于 `Babylon.js 9` + `babylon-mmd` + `fflate`，在桌面端与移动端自适应展示；模型文件托管于 Cloudflare 私有 R2 存储桶并通过同源 Worker 代理（`/api/model-asset/*`）防直链盗取，同时支持本地 `.zip` 模型包即时预览。
- **自然交互与双语字幕**：支持呼吸、随机眨眼及鼠标视线追踪（头/颈/眼/上身 Look-At），点击或键盘聚焦回车即可切换模型表情与语音台词，提供 `仅中文 / 仅英文 / 中英双语` 三模式字幕并自动翻转避障。
- **自由布局与低功耗**：支持按住底部透明区域自由拖拽定位、外观定制面板 60%–160% 缩放持久化、暂停/切后台自动停止渲染循环及 WebGL 上下文恢复。

### 5. 全屏 RSS 订阅阅读器 (`/rss` & `/rss/read`)
- 通过 Cloudflare Worker 边缘抓取、清洗并缓存 RSS / Atom 订阅源，提供与站内文章一致的全屏无干扰阅读体验、沉浸阅读模式与文章目录导航。

### 6. 内容创作、独立页面与 PWA
- **创作与阅读增强**：**Pagefind** 静态分片全文检索（`Ctrl + K` / `/`）、Shiki 双主题代码高亮与一键复制、KaTeX 数学公式、Mermaid 流程图、构建期 **AES-256-GCM 静态加密文章**、沉浸阅读模式、Material You 动态色彩分享海报（PNG 导出）与多评论系统支持（Giscus / Twikoo / Waline / Artalk / Local）。
- **完整页面矩阵**：首页 (`/`)、归档 (`/archive`)、动态 (`/moments`)、图片展览室 (`/gallery`)、追番与观影 (`/anime`)、开源项目 (`/projects`)、社交友链 (`/friends`)、赞助支持 (`/sponsor`，支持爱发电实时赞助墙与 Webhook)、关于 (`/about`)、RSS 订阅 (`/rss` & `/rss.xml`)、Sitemap、PWA (`manifest.webmanifest` + `sw.js`) 与 404 页面。

### 7. 私有在线管理工作台 (`/admin`) 与边缘安全
- **一站式后台**：HttpOnly HMAC 会话鉴权，支持在线撰写/编辑/删除 Markdown 文章与动态（图片自动压缩 WebP 直传 GitHub）、可视化维护图片展览室、追番（集成 Bangumi 自动检索填充）、开源项目、社交友链、音乐歌单、RSS 订阅源与站点公告，以及浏览器端解包并一键部署 3D `.zip` 模型至私有 Cloudflare R2。
- **人机验证与安全防护**：内置可选 **Cloudflare Turnstile** 全站首次访问验证门禁（`/verify`），本地未配置密钥时自动放行；所有代理、后台与模型端点均实施同源校验、SSRF 重定向防护与流式体积限制。

---

## 本地开发与构建

需要 **Node.js >= 22.23.4**（推荐 Node 24）与 **pnpm**。仓库用 `packageManager` 固定 pnpm 版本。

```bash
# 安装依赖
pnpm install --frozen-lockfile

# 启动本地开发服务器
pnpm run dev

# 生成 Astro 和 Cloudflare 类型，分别检查前端与 Worker
pnpm run check

# 本地回归测试（Node 24，使用 Miniflare 模拟 KV 和 R2，GitHub 请求由测试替身处理）
pnpm test

# 生产构建（Astro 静态构建 + Pagefind 全文索引）
pnpm run build

# 本地预览构建产物
pnpm run preview

# 检查类型、单元测试、站点构建和 Worker 打包预演
pnpm run verify

# 在上一步生成的 dist 上运行浏览器回归测试
pnpm run test:browser
```

提交到 `main` 或向它发起 PR 时，GitHub Actions 会在 Node 24 下依次执行 `pnpm run verify` 和 `pnpm run test:browser`。前者检查类型和 Astro 组件，运行测试，构建静态网站与 Pagefind 索引，最后执行 `wrangler deploy --dry-run`。实际预览和部署仍由 Workers Builds 负责。

浏览器测试用 Playwright Core 启动本机 Chrome，拦截外部请求并模拟 API，无需生产密钥。使用非标准安装路径时，将 `CHROME_PATH` 设为 Chrome 或 Chromium 可执行文件的绝对路径。单独运行前请先用 `pnpm run build` 更新构建产物。测试会延迟或阻断部分脚本，检查音乐、搜索、3D 模型、状态页、壁纸和顶部导航栏。

前端使用 `tsconfig.json`，Worker 使用 `tsconfig.worker.json`。修改 `wrangler.jsonc` 后运行 `pnpm run check:worker`，即可重新生成本地的 `generated-worker.d.ts` 并检查 Worker。该文件由 Wrangler 管理，已加入 Git 忽略列表。R2 模型清单、版本清理和资源发现逻辑位于 `src/worker/modelAssets.ts`。

如果使用 Codex 和 Antigravity 协作，可参考[本地自动交接说明](docs/handoff.md)。两份工作区可以共享同一份本地记录，协作内容不会随站点发布。

---

## 目录与配置说明

所有站点配置集中在 `src/config/`，动态数据集中在 `src/data/`，边缘接口集中在 `src/worker.ts`：

### 搜索与栏目开关

修改 `src/config/siteConfig.ts` 的 `features` 后执行 `pnpm run build`。

- 关闭 `search` 会移除搜索入口、快捷键和弹窗，跳过 Pagefind 构建，并让 `/search-index.json` 返回空数组。
- 关闭 `moments`、`gallery`、`anime`、`projects`、`friends`、`sponsor` 或 `rss` 会隐藏对应的导航和快捷入口，从搜索索引与站点地图排除该栏目，并给页面添加 `noindex`。原有公开直链仍可使用，私密内容需要另行设置访问权限。
- `rss` 控制站内订阅阅读器，站点文章订阅源 `/rss.xml` 保持可用。`musicPlayer` 控制悬浮播放器，音乐页面独立保留。

### 配置文件

| 路径 | 说明 |
| --- | --- |
| `src/config/siteConfig.ts` | 站点标题、域名 (`url`)、默认主题色/语言、功能总开关、统计配置 |
| `src/config/profileConfig.ts` | 个人资料、头像、简介、社交链接、技能栈与时间线 |
| `src/config/navBarConfig.ts` | 顶部导航栏菜单与探索/关于下拉项 |
| `src/config/layoutConfig.ts` | 站点公告、壁纸预设、随机图 API 源与打字机副标题 |
| `src/config/musicConfig.ts` | 音乐空间与播放器默认配置（歌单数据在 `src/data/playlists.json`） |
| `src/config/mascotConfig.ts` | 3D 模型舞台开关、缩放范围、镜头视角与默认字幕语言 |
| `src/config/rssConfig.ts` | RSS 订阅中心配置（订阅源列表在 `src/data/rss.json`） |
| `src/config/galleryConfig.ts` | 图片展览室配置与《重返未来：1999》兜底壁纸池 |
| `src/config/animeConfig.ts` | 追番与观影记录配置（数据在 `src/data/anime.json`） |
| `src/config/projectsConfig.ts` | 开源项目配置（数据在 `src/data/projects.json`） |
| `src/config/friendsConfig.ts` | 社交友链配置（数据在 `src/data/friends.json`） |
| `src/config/sponsorConfig.ts` | 赞助方式与 M3 语义徽章色调配置 |
| `src/config/commentConfig.ts` | 评论系统切换（`giscus` / `twikoo` / `waline` / `artalk` / `local`） |
| `src/config/footerConfig.ts` | 页脚版权、运行时间与链接配置 |
| `src/worker.ts` | Cloudflare Worker 入口（静态资源、管理后台、R2 模型代理、音乐/RSS/壁纸/赞助/Turnstile 接口） |

Markdown 内容目录：
- **博客文章**：`src/content/posts/*.md`（或 `.mdx`）
- **生活动态**：`src/content/moments/*.md`

---

## Cloudflare Workers 部署指南

本项目基于 **Cloudflare Workers + Static Assets** 运行（见根目录 `wrangler.jsonc`，启用了 `keep_vars: true` 以保留控制台运行时变量与机密）。

### 1. 绑定资源
在 Cloudflare Dashboard 或 `wrangler.jsonc` 中配置：
- `SITE_KV` 存放密码保护文章的正文和密码校验信息、历史点赞数以及 RSS、壁纸、赞助等缓存。
- `MUSIC_ROOM_DO` 绑定 `MusicRoomDO`，负责「一起听」房间状态和 WebSocket 同步。未绑定时使用 KV 和轮询。
- `MOMENT_LIKES_DO` 绑定 `MomentLikesDO`。部署时保留 `wrangler.jsonc` 里的 `v1` 和 `v2-moment-likes` 两项迁移。每条动态在第一次成功写入时从 KV 继承原有计数，后续读写使用 Durable Object。原 KV 值保留，回退旧版本前需核对并同步新增计数。缺少绑定时仅允许读取历史数据。
- `MODEL_R2` 绑定关闭公开访问的模型存储桶。后台只清理对应 `mmd/v-…/` 版本清单中的模型和贴图。手动上传的文件请在 R2 中管理。

#### 发布密码保护文章

- 后台访问密码去除两端空白后为 1 至 128 个字符。正文以 Markdown 和 HTML 存入私有 KV。标题、描述、封面和密码提示仍在 GitHub 中公开。草稿只控制网站展示，普通草稿的正文也会提交到仓库。
- 新建私密文章时，本地自动保存只记录发布选项。离开页面前请先保存到后台，或自行备份正文和密码。
- 每次保存会先写入新的 KV 版本，再把 `privateRevision` 提交到 GitHub。发布结果不明时先刷新内容列表核对版本。未确认提交失败的正文会保留，避免误删。清理失败时根据后台提示核对 KV 记录。
- 旧版无版本号的 KV 文章仍能解锁，下次保存时迁移。更新已发布的私密文章后，旧版本键只保留 15 分钟的跳转信息，使用新版本的密码校验。若旧页面提示未同步，请刷新页面。
- 旧版内联密文和构建时密码仍可用于生成静态解锁页。后台暂停编辑这两种格式，迁移前请先备份原文。私密配置不完整时构建会失败。

### 2. 运行时变量与机密（Workers Settings → Variables and Secrets）
按需添加以下 Secret / Variable（切勿写入代码仓库）：
- **管理后台**：`ADMIN_PASSWORD`、`GITHUB_TOKEN`（可选 `GITHUB_REPO`、`GITHUB_BRANCH`）
- **爱发电实时赞助**：`AFDIAN_USER_ID`、`AFDIAN_TOKEN`（可选 `AFDIAN_WEBHOOK_SECRET`）
- **Turnstile 全站门禁（可选）**：`TURNSTILE_ENABLED`、`TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`、`TURNSTILE_TTL_HOURS`

### 3. 自动构建或 CLI 发布
- **Workers Builds（推荐）**：关联 GitHub 仓库后，构建命令填写 `pnpm run build`，每次推送至 `main` 分支自动构建并上线。
- **Wrangler CLI**：
  ```bash
  npx wrangler login
  pnpm run cf:deploy
  ```

### 4. Pull Request 预览

Workers Builds 在非生产分支执行 `pnpm run build` 和 `npx wrangler preview`。生产分支 `main` 继续使用 `npx wrangler deploy`。预览地址由 Cloudflare 中的自定义域名设置提供，仓库保留 `workers_dev: false` 和 `preview_urls: false`。

每个预览使用独立的「一起听」房间和点赞计数，点赞从零开始。预览不绑定生产 KV、R2 或后台发布凭据，因此不能解锁生产私密文章、读取线上模型或向仓库发布内容。Turnstile 沿用 Cloudflare 的预览基础配置。

预览页面返回 `X-Robots-Tag: noindex, nofollow`。链接默认公开，需要限制访问时请配置 [Cloudflare Access](https://developers.cloudflare.com/workers/previews/custom-domains/)。
