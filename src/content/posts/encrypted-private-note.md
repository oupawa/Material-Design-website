---
title: '加密私密手记：AES-256-GCM 静态加密文章演示'
description: '本文演示构建期 AES-256-GCM 静态加密保护功能，静态 HTML 产物中不含任何明文内容，输入正确口令后在浏览器本地解密渲染。'
pubDate: 2026-11-19
category: '私密随笔'
tags: ['加密文章', 'Web Crypto', '安全']
cover: '/images/gallery-desk.svg'
encrypted: true
password: 'lumina'
passwordHint: '本站英文名小写：lumina'
---

## 恭喜解锁成功！

当你看到这段文字时，说明你的浏览器刚刚使用标准 Web Crypto API（`PBKDF2-SHA256` 100,000 次密钥派生 + `AES-256-GCM` 认证解密）成功解开了构建期封装的密文载荷。

### 为什么这种加密方式适合 Cloudflare 静态托管？

1. **零后端依赖**：不需要配置任何数据库或鉴权服务器，纯静态文件即可发布私密笔记、读书感悟或内部文档。
2. **真正不泄露明文**：在 `dist/` 生成的 HTML 文件中，正文完全替换为加密后的 Base64 密文与随机 Salt/IV，即便是查看网页源代码或抓取静态资源也无法还原原文。
3. **优雅的 Material Design 3 解锁卡片**：输错密码会触发柔和的 Error Container 提示，解锁状态可保存在当前会话中。

你可以在任意文章的 Markdown Frontmatter 中这样启用加密：

```yaml
---
title: '我的私密日记'
encrypted: true
password: 'your-secret-password'
passwordHint: '密码提示语'
---
```
