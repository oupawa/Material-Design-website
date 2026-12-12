export interface AnnouncementConfig {
  enabled: boolean;
  dismissible: boolean;
  title: string;
  content: string;
  link?: {
    text: string;
    href: string;
  };
}

export interface WallpaperConfig {
  bannerImage: string;
  bannerTitle: string;
  bannerSubtitle: string;
  typewriterLines: string[];
  fullscreenImage: string;
  overlayOpacity: number;
}

export interface SidebarConfig {
  leftWidgets: ('profile' | 'announcement' | 'categories' | 'tags')[];
  rightWidgets: ('stats' | 'calendar' | 'toc' | 'recent')[];
}

export const announcementConfig: AnnouncementConfig = {
  enabled: true,
  dismissible: true,
  title: 'Sonetto_Library · Tranquil Repose',
  content: 'May the peace be with us. 点击右上角调色板可实时切换 2025 版 Material 3 Expressive 主题色、明暗模式、壁纸与 Google Sans Flex 圆润度。',
  link: {
    text: '查看设计系统详解',
    href: '/posts/material-design-3-guide',
  },
};

export const wallpaperConfig: WallpaperConfig = {
  bannerImage: '/images/hero-banner.jpg',
  bannerTitle: 'Sonetto_Library',
  bannerSubtitle: 'Tranquil Repose',
  typewriterLines: [
    'Tranquil Repose · May the peace be with us.',
    'Google Material Design 3 Expressive · 2025 Color Spec',
    '基于 Astro 5 静态生成 · Cloudflare 全球边缘网络驱动',
  ],
  fullscreenImage: '/images/hero-banner.jpg',
  overlayOpacity: 0.45,
};

export const sidebarConfig: SidebarConfig = {
  leftWidgets: ['profile', 'announcement', 'categories', 'tags'],
  rightWidgets: ['stats', 'calendar', 'toc', 'recent'],
};
