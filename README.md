# Sonetto_Library — Tranquil Repose

> May the peace be with us.

基于 **Astro 5 + Tailwind CSS 4 + TypeScript** 构建的个人空间（GitHub: [oupawa/Material-Design-website](https://github.com/oupawa/Material-Design-website)），完整融合 [CuteLeaf/Firefly](https://github.com/CuteLeaf/Firefly) 核心功能，遵循 **Google Material Design 3 Expressive（2025 版取色规范）**，搭配 **Google Sans Flex + Noto Sans SC Variable** 字体体系，开箱支持一键部署至 **Cloudflare Pages / Workers Static Assets**。

---

## 核心特性一览

### Google Material Design 3 Expressive (2025)
- **2025 版动态色彩规范 (`SpecVersion.SPEC_2025`)**：基于 `@materialx/material-color-utilities`，默认采用 `Variant.EXPRESSIVE` + `SPEC_2025`，提供 6 款 Pixel 风格种子色、**360° 自由色相滑块**、`Expressive / Vibrant / Tonal / Neutral` 四种色盘风格与 `0.0 / 0.5 / 1.0` 对比度等级。
- **Google Pixel 级可变字体体系**：自托管 **Google Sans Flex**（完整支持 `wght`、`opsz`、`ROND`、`wdth` 等可变轴，且侧边栏内置 `ROND` 圆润度实时滑块），中文采用 Pixel 同源 **Noto Sans SC Variable (`100..900`)**。
- **M3 Expressive 标志性视觉与交互**：
  - 有机形状（`Cookie-9` 头像框、`Flower-12` / `Soft-Burst` 徽章）与弹簧物理动效（CSS `linear(...)` Spring Curves）
  - 交互形态变形（按钮按压胶囊→圆角矩形、芯片选中圆角矩形→胶囊、图标按钮圆→超椭圆）
  - 2025 新组件：**Connected Button Group（连接式按钮组）**、**Split Button（分裂下拉按钮）** 与 **Floating Toolbar（文章阅读悬浮工具栏）**。

### CuteLeaf/Firefly 全功能对标
- **动态侧边栏与多布局**：支持双侧栏 / 单侧栏 / 极简无栏，首页支持单列 / 双列网格 / 瀑布流实时切换。
- **4 种壁纸模式**：横幅壁纸、全屏壁纸、毛玻璃半透明壁纸、纯粹 M3 表面。
- **内置小组件**：个人资料卡片、可关闭公告栏、站点统计、交互式文章日历、分类与标签云、文章目录（Scroll-Spy 滚动高亮）、近期发布。
- **全文检索与多语言**：基于 **Pagefind** 的静态分片全文搜索（`Ctrl + K` 或 `/` 呼出，开发模式自动降级至 JSON 索引），支持 简体中文 / 繁體中文 / English / 日本語 实时切换。
- **跨页持久化音乐播放器**：借助 Astro View Transitions (`transition:persist`) 实现页面切换不中断播放；内置柔和 Web Audio 环境音合成器，同时支持自定义 MP3 链接。
- **创作增强**：Shiki 双主题代码高亮与一键复制、KaTeX 数学公式、Mermaid 流程图、GitHub 风格 Callouts、**构建期 AES-256-GCM 静态加密文章**、**沉浸阅读模式**、**Material You 动态色彩分享海报（PNG 导出）**、多评论系统配置（Giscus / Twikoo / Waline / Artalk / Local）。
- **完整独立页面**：首页 (`/`)、归档 (`/archive`)、动态/说说 (`/moments`)、光影相册与灯箱 (`/gallery`)、追番记录 (`/anime`)、开源项目 (`/projects`)、友人帐 (`/friends`)、赞助支持 (`/sponsor`)、关于我 (`/about`)、RSS (`/rss.xml`)、Sitemap 与 404 页面。

---

## 本地开发

```bash
# 安装依赖
pnpm install

# 启动本地开发服务器
pnpm run dev

# 生产构建（自动运行 Astro 静态构建 + Pagefind 全文索引生成）
pnpm run build

# 本地预览构建产物
pnpm run preview
```

---

## 个性化定制指南

所有配置集中在 `src/config/` 目录，按需修改即可：

| 配置文件 | 作用 |
| --- | --- |
| `src/config/siteConfig.ts` | 站点标题、域名 (`url`)、默认主题色/语言、功能开关、Cloudflare Web Analytics Token |
| `src/config/profileConfig.ts` | 个人头像、昵称、简介、社交链接、技能栈与个人时间线 |
| `src/config/navBarConfig.ts` | 顶部导航栏菜单与二级下拉项 |
| `src/config/layoutConfig.ts` | 站点公告横幅、Hero 壁纸与打字机副标题 |
| `src/config/musicConfig.ts` | 播放列表（填入 `src` 即播放自定义音频 URL） |
| `src/config/commentConfig.ts` | 评论系统切换（`giscus` / `twikoo` / `waline` / `artalk` / `local`） |
| `src/config/friendsConfig.ts` | 友人帐列表与友链申请信息 |
| `src/config/galleryConfig.ts` | 光影相册图片与 EXIF 信息 |
| `src/config/animeConfig.ts` | 追番进度、评分与短评 |
| `src/config/projectsConfig.ts` | 开源项目与作品展示 |
| `src/config/sponsorConfig.ts` | 赞助方式、二维码与鸣谢列表 |
| `src/config/footerConfig.ts` | 页脚版权、备案号与自定义 HTML |

写作内容存放位置：
- **博客文章**：`src/content/posts/*.md`（或 `.mdx`）
- **动态/说说**：`src/content/moments/*.md`

---

## 挂载至 Cloudflare 部署指南

本项目已预置 `wrangler.jsonc`、`public/_headers`、`public/_redirects` 与 `.node-version`，提供以下三种挂载方式：

### 方式一：Cloudflare Pages 关联 GitHub 自动部署（最推荐）
1. 将本项目推送至你的 GitHub 仓库，并在 `src/config/siteConfig.ts` 中把 `url` 改为你的实际域名。
2. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**。
3. 选中你的仓库，配置构建参数：
   - **Framework preset**: `Astro`
   - **Build command**: `pnpm run build`
   - **Build output directory**: `dist`
4. 点击 **Save and Deploy**，部署完成后可在 **Custom domains** 绑定你托管在 Cloudflare 的自定义域名。

### 方式二：Wrangler CLI 一键部署到 Cloudflare Workers Static Assets
项目根目录的 `wrangler.jsonc` 已配置好 Workers Static Assets 与 404 路由：

```bash
# 首次使用先登录 Cloudflare 账号
npx wrangler login

# 构建并直接发布到 Cloudflare 全球边缘网络
pnpm run cf:deploy
```

### 方式三：GitHub Actions 自动化部署
仓库已附带 `.github/workflows/deploy-cloudflare.yml`，只需在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中添加：
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

之后每次推送到 `main` 分支即会自动构建并部署至 Cloudflare。
