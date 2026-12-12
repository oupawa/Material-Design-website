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
  content: 'Welcome to my website! I hope you enjoy it.',
  link: {
    text: '阅读 Hello World!',
    href: '/posts/hello-world',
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
