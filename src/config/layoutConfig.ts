import { galleryConfig } from './galleryConfig';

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

export interface WallpaperPreset {
  id: string;
  name: string;
  url: string;
}

export interface RandomWallpaperApiSource {
  id: string;
  name: string;
  description: string;
  pc: string;
  mobile: string;
  builtin?: boolean;
}

export interface WallpaperConfig {
  bannerImage: string;
  bannerTitle: string;
  bannerSubtitle: string;
  typewriterLines: string[];
  fullscreenImage: string;
  overlayOpacity: number;
  presets: WallpaperPreset[];
  randomApi: {
    pc: string;
    mobile: string;
  };
  randomApis: RandomWallpaperApiSource[];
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

const defaultR1999Landscape =
  galleryConfig.reverse1999.fallbackWallpapers.find((w) => w.orientation === 'landscape')?.url ||
  '/images/hero-banner.jpg';

export const wallpaperConfig: WallpaperConfig = {
  bannerImage: defaultR1999Landscape,
  bannerTitle: 'Sonetto_Library',
  bannerSubtitle: 'Each moment, now night.',
  typewriterLines: [
    'Each moment, now night.',
    'Tranquil Repose · May the peace be with us.',
    'Greetings! Today your shirt matches the color of your eyes very well.',
  ],
  fullscreenImage: defaultR1999Landscape,
  overlayOpacity: 0.45,
  presets: [
    { id: 'default', name: '默认流体', url: '/images/hero-banner.jpg' },
    { id: 'm3', name: 'M3 质感', url: '/images/cover-m3.jpg' },
    { id: 'edge', name: '边缘光影', url: '/images/cover-edge.jpg' },
  ],
  randomApi: {
    pc: 'https://t.alcy.cc/pc',
    mobile: 'https://t.alcy.cc/mp',
  },
  randomApis: [
    {
      id: 'alcy',
      name: '栗次元 Alcy',
      description: 'PC 横屏 / 手机竖屏自动区分',
      pc: 'https://t.alcy.cc/pc',
      mobile: 'https://t.alcy.cc/mp',
      builtin: true,
    },
    {
      id: 'loliapi',
      name: 'LoliAPI 二次元',
      description: 'docs.loliapi.com · acg/pc 与 acg/pe 双端适配',
      pc: 'https://www.loliapi.com/acg/pc/',
      mobile: 'https://www.loliapi.com/acg/pe/',
      builtin: true,
    },
    {
      id: 'likefirefly',
      name: 'LikeFirefly 流萤图库',
      description: 'img.likefirefly.com · 安全分级直链 (limit=safe)',
      pc: 'https://img.likefirefly.com/like.Firefly?type=url&limit=safe',
      mobile: 'https://img.likefirefly.com/like.Firefly?type=url&limit=safe',
      builtin: true,
    },
  ],
};

export const sidebarConfig: SidebarConfig = {
  leftWidgets: ['profile', 'announcement', 'categories', 'tags'],
  rightWidgets: ['stats', 'calendar', 'toc', 'recent'],
};
