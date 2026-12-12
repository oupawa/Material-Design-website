---
title: '以 Google Material Design 3 Expressive（2025 规范）重塑个人网站'
description: '深入解析 2025 版 Material 3 Expressive 的 SPEC_2025 动态色彩算法、有机形状变形、弹簧物理动效，以及 Google Sans Flex + Pixel 中文排版实践。'
pubDate: 2026-12-10
updatedDate: 2026-12-12
category: '设计系统'
tags: ['Material 3 Expressive', 'SPEC_2025', 'Google Sans Flex', 'Astro']
cover: '/images/cover-m3.jpg'
pinned: true
---

> [!TIP]
> 点击右上角 **调色板图标**，实时体验 **2025 取色规范 (`SPEC_2025`)** 下的 `Expressive / Vibrant / Tonal / Neutral` 四种色盘策略、标准/中等/高对比度分级，以及 **Google Sans Flex `ROND` 圆润轴（0–100）** 的连续变化！

## 什么是 Material Design 3 Expressive（2025）？

2025 年发布的 **Material 3 Expressive** 并非简单微调，而是对 M3 的情感化与表现力全面演进：

- **2025 取色规范（`SpecVersion.SPEC_2025`）**：相比 2021 规范，`Variant.EXPRESSIVE` 引入更富活力的互补辅助色（如蓝主色搭配清透薄荷绿 `Secondary / Tertiary Container`）、更深邃的暗色层次与严格的对比度曲线（支持 `0.0 / 0.5 / 1.0` 三阶无障碍对比度）。
- **有机形状与形态变形（Shape Morphing）**：引入 `Cookie-9`、`Flower-12`、`Soft-Burst` 等有机几何轮廓，并且按钮在按压、芯片在选中、连接式按钮组（Connected Button Group）在切换时都会以物理弹簧弹性在圆角矩形与全胶囊之间平滑形变。
- **弹簧物理动效（Spring Physics）**：使用 CSS `linear(...)` 弹簧曲线替代单一缓动，带来如 Pixel Android 16 般的轻盈回弹手感。
- **Google Pixel 字体体验**：拉丁字符与数字采用自托管 **Google Sans Flex**（支持 `wght`、`opsz`、`ROND` 等可变轴），中文搭配 Google Pixel 同源 **Noto Sans SC Variable（100–900）**，呈现清晰通透的强调型层级排版。

## HCT 色彩空间与对比度数学

Google 提出 **HCT（Hue, Chroma, Tone）** 色彩模型，将 CAM16 的感知色相与色度与 CIE $L^*$ 的亮度（Tone）结合。在任意亮度差下，WCAG 相对亮度对比度满足：

$$
CR = \frac{L_1 + 0.05}{L_2 + 0.05} \ge 4.5
$$

在 `SpecVersion.SPEC_2025` 中，当用户切换对比度等级（`0.0` / `0.5` / `1.0`）时，算法会自动放大前景与容器的 Tone 间距，在任意 0°–360° 色相下稳定保障可读性。

## 2025 动态主题渲染流水线

```mermaid
flowchart LR
  A[选择 Seed Color / Hue] --> B[HCT 感知色彩空间]
  B --> C[DynamicScheme.from SPEC_2025]
  C --> D[生成 38 个 M3E 语义变量]
  D --> E[同步至 documentElement + ROND 轴]
  D --> F[写入 localStorage 缓存]
  F --> G[下次首屏零闪烁还原]
```

## 核心 TypeScript 实现（2025 规范）

本站采用 `@materialx/material-color-utilities` 驱动真实 2025 色彩规范：

```typescript
import {
  DynamicScheme,
  Hct,
  SpecVersion,
  Variant,
  argbFromHex,
  hexFromArgb,
} from '@materialx/material-color-utilities';

export function buildM3Expressive2025(seedHex: string, isDark: boolean) {
  const scheme = DynamicScheme.from({
    sourceColorHct: Hct.fromInt(argbFromHex(seedHex)),
    isDark,
    variant: Variant.EXPRESSIVE,
    contrastLevel: 0,
    specVersion: SpecVersion.SPEC_2025,
  });

  return {
    primary: hexFromArgb(scheme.primary),
    primaryContainer: hexFromArgb(scheme.primaryContainer),
    secondaryContainer: hexFromArgb(scheme.secondaryContainer),
    tertiaryContainer: hexFromArgb(scheme.tertiaryContainer),
    surface: hexFromArgb(scheme.surface),
  };
}
```

## 表面层级速查表

| M3 Expressive 表面角色 | CSS 变量 | 典型使用场景 |
| --- | --- | --- |
| Surface | `--md-sys-color-surface` | 页面底层画布（2025 规范带更丰富的色彩倾向） |
| Surface Container Low | `--md-sys-color-surface-container-low` | Elevated 卡片、侧边栏抽屉 |
| Surface Container | `--md-sys-color-surface-container` | Filled 卡片、顶栏滚动背景、代码块顶栏 |
| Surface Container Highest | `--md-sys-color-surface-container-highest` | Floating Toolbar、音乐播放器 |
| Tertiary Container | `--md-sys-color-tertiary-container` | Expressive FAB、强调型有机徽章 |

> [!NOTE]
> 所有站点配置均已解耦到 `src/config/` 目录，你可以像使用 Firefly 一样通过编辑 TypeScript 配置文件完成全站个性化定制。
