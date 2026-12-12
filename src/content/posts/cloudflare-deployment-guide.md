---
title: '将个人网站一键挂载至 Cloudflare Pages 与 Workers 边缘网络'
description: '完整介绍如何将本项目免费部署至 Cloudflare Pages 或 Cloudflare Workers Static Assets，涵盖自定义域名、Pagefind 全文搜索索引、缓存策略与边缘统计。'
pubDate: 2026-12-06
category: '云原生与边缘'
tags: ['Cloudflare', 'Astro', 'Workers', '部署']
cover: '/images/cover-edge.jpg'
pinned: false
---

> [!IMPORTANT]
> 本项目默认采用 Astro `output: 'static'` 纯静态输出，已预置 `wrangler.jsonc`、`public/_headers`、`public/_redirects` 与 `.node-version`，零配置即可直接部署到 Cloudflare 全球 300+ 边缘节点！

## 边缘部署架构

```mermaid
flowchart TD
  Dev[本地写作 Markdown / 修改 src/config] --> Git[推送至 GitHub 仓库]
  Git --> CFBuild[Cloudflare CI 自动构建]
  CFBuild --> Astro[astro build 生成静态站点]
  Astro --> Pagefind[pagefind --site dist 构建搜索索引]
  Pagefind --> Edge[分发至 Cloudflare 全球边缘节点]
  Edge --> User[访客就近毫秒级访问]
```

## 方式一：Cloudflare Pages 关联 GitHub 自动部署（推荐）

每次你向 GitHub 推送新文章，Cloudflare 都会自动重新构建、生成最新的 Pagefind 全文搜索索引并秒级上线：

1. 将本仓库推送至你的 GitHub（公开或私有仓库均可）。
2. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com)，进入 **Workers & Pages** → **Create** → **Pages** → **Connect to Git**。
3. 选择你的仓库，填写以下构建参数：
   - **Framework preset**：`Astro`
   - **Build command**：`pnpm run build`
   - **Build output directory**：`dist`
   - **Node version**：已通过 `.node-version` 自动指定为 `22`
4. 点击 **Save and Deploy**，等待约 1 分钟即可获得 `*.pages.dev` 免费 HTTPS 访问地址，随后可在 **Custom domains** 中绑定你自己的域名。

## 方式二：使用 Wrangler CLI 一键部署到 Workers Static Assets

如果你习惯命令行本地直接推送，项目根目录已经为你准备好了标准 `wrangler.jsonc`：

```json
{
  "name": "lumina-m3-blog",
  "compatibility_date": "2026-01-01",
  "assets": {
    "directory": "./dist",
    "not_found_handling": "404-page",
    "html_handling": "auto-trailing-slash"
  }
}
```

在本地终端运行两条命令即可完成认证与上线：

```bash
npx wrangler login
pnpm run cf:deploy
```

## 边缘安全头与缓存优化

我们在 `public/_headers` 中针对 Astro 静态指纹资源与安全响应头做了最佳实践配置：

- `/_astro/*`：`public, max-age=31536000, immutable`（永久强缓存，极速回访）
- `/pagefind/*`：`public, max-age=86400, stale-while-revalidate=604800`
- 全局注入 `X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN` 与 `Referrer-Policy`

## 开启 Cloudflare Web Analytics 无 Cookie 统计

在 Cloudflare Dashboard → **Analytics & Logs** → **Web Analytics** 添加你的域名获取 Token，随后将其粘贴到 `src/config/siteConfig.ts` 的 `analytics.cloudflareBeaconToken` 字段即可生效，不采集任何隐私 Cookie。
