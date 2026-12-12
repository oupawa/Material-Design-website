---
title: 'Firefly 全功能生态在 Material Design 3 中的完整落地指南'
description: '逐项盘点 CuteLeaf/Firefly 的核心功能清单：多壁纸模式、动态双侧栏、三种文章排版、多语言 i18n、音乐播放器、动态/相册/追番/友链/赞助与分享海报。'
pubDate: 2026-11-28
category: '站点文档'
tags: ['Firefly', '功能清单', '个性化', '教程']
cover: '/images/hero-banner.jpg'
---

如果你熟悉开源社区备受喜爱的 **CuteLeaf/Firefly** 主题，那么你会发现这里几乎保留了它全部的高频能力，并将每一处交互细节都按照 **Google Material Design 3** 设计规范进行了彻底重构。

## 模块化配置文件（`src/config/`）

你不需要深入页面组件，只需要修改 `src/config/` 中的 TypeScript 文件即可定制全站：

- `siteConfig.ts`：站点名称、描述、域名、默认主题色相、语言及功能模块开关
- `profileConfig.ts`：个人头像、简介、状态标签、社交链接、技能栈与个人履历
- `navBarConfig.ts`：顶部导航栏胶囊菜单与二级下拉菜单
- `layoutConfig.ts`：全局公告横幅、壁纸文案与侧边栏小组件编排
- `musicConfig.ts`：歌单配置（支持内置 Web Audio 环境音与自定义 MP3 音频链接）
- `commentConfig.ts`：支持 Giscus / Twikoo / Waline / Artalk 一键切换
- `friendsConfig.ts` / `galleryConfig.ts` / `animeConfig.ts` / `projectsConfig.ts` / `sponsorConfig.ts`

## 文章阅读体验增强

在每一篇文章的详情页中，我们为你准备了完整的创作者与读者工具栏：

1. **沉浸阅读模式（Focus Mode）**：点击工具栏的沉浸按钮，自动隐藏导航栏与双侧栏，让视线聚焦于舒适的 820px 居中正文宽度。
2. **动态色彩分享海报**：点击「生成分享海报」，纯前端 Canvas 自动读取当前页面的 Material You 主题色盘，渲染高清可下载的文章分享卡片。
3. **文章端到端静态加密**：只需在 Frontmatter 中添加 `encrypted: true` 与 `password`，构建时会自动以 AES-256-GCM 加密正文，纯静态 HTML 也不泄露任何明文。
4. **代码复制、目录滚动联动与数学/图表支持**：内置 Shiki 双主题高亮、一键复制按钮、KaTeX 公式、Mermaid 流程图以及 GitHub 风格 Callouts。

> [!TIP]
> 试着打开文章列表顶部的排版切换器，或在右下角悬浮操作栏中点击搜索（快捷键 `Ctrl + K` 或 `/`），体验丝滑的 Astro View Transitions 无刷新转场！
