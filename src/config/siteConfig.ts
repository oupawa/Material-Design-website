export type LanguageCode = 'zh-CN' | 'zh-TW' | 'en' | 'ja';
export type ThemeMode = 'light' | 'dark' | 'system';
export type WallpaperMode = 'banner' | 'fullscreen' | 'translucent' | 'solid';
export type PostLayoutMode = 'list' | 'grid' | 'masonry';
export type SidebarLayoutMode = 'left' | 'dual' | 'none';
export type FontPreset = 'sans' | 'rounded';

export interface SiteConfig {
  title: string;
  subtitle: string;
  description: string;
  author: string;
  url: string;
  lang: LanguageCode;
  favicon: string;
  startYear: number;
  startDate: string; // YYYY-MM-DD for site running days counter
  theme: {
    defaultMode: ThemeMode;
    defaultHue: number;
    defaultSeedHex: string;
    defaultVariant: 'tonalSpot' | 'fidelity' | 'expressive' | 'neutral';
    defaultContrast: 0 | 0.5 | 1;
    defaultRoundness: number; // Google Sans Flex ROND axis (0..100)
    fixedThemeColor: boolean;
  };
  layout: {
    defaultWallpaperMode: WallpaperMode;
    defaultPostLayout: PostLayoutMode;
    defaultSidebarLayout: SidebarLayoutMode;
    defaultFont: FontPreset;
    postsPerPage: number;
  };
  features: {
    search: boolean;
    musicPlayer: boolean;
    mascot: boolean;
    comments: boolean;
    moments: boolean;
    gallery: boolean;
    anime: boolean;
    projects: boolean;
    friends: boolean;
    sponsor: boolean;
    rss: boolean;
    status: boolean;
    sharePoster: boolean;
    immersiveReading: boolean;
  };
  analytics: {
    cloudflareBeaconToken?: string;
    googleAnalyticsId?: string;
    umamiWebsiteId?: string;
    umamiSrc?: string;
  };
}

export const siteConfig: SiteConfig = {
  title: 'Sonetto_Library',
  subtitle: 'Tranquil Repose',
  description: 'May the peace be with us. · Sonetto_Library — Google Material Design 3 Expressive 个人空间',
  author: 'oupawa',
  url: 'https://sonetto.wiki',
  lang: 'zh-CN',
  favicon: '/favicon.svg',
  startYear: 2026,
  startDate: '2026-12-12',
  theme: {
    defaultMode: 'system',
    defaultHue: 262,
    defaultSeedHex: '#1A56DB',
    defaultVariant: 'tonalSpot', // High-legibility Pixel 2025 Tonal Spot default
    defaultContrast: 0,
    defaultRoundness: 30, // Subtle Pixel Expressive Google Sans Flex ROND
    fixedThemeColor: false,
  },
  layout: {
    defaultWallpaperMode: 'banner',
    defaultPostLayout: 'list',
    defaultSidebarLayout: 'dual',
    defaultFont: 'sans',
    postsPerPage: 8,
  },
  features: {
    search: true,
    musicPlayer: true,
    mascot: true,
    comments: true,
    moments: true,
    gallery: true,
    anime: true,
    projects: true,
    friends: true,
    sponsor: true,
    rss: true,
    status: true,
    sharePoster: true,
    immersiveReading: true,
  },
  analytics: {
    cloudflareBeaconToken: '',
    googleAnalyticsId: '',
    umamiWebsiteId: '',
    umamiSrc: '',
  },
};

// Section switches control discovery, not access. Existing bookmarks remain valid.
const sections = ['moments', 'gallery', 'anime', 'projects', 'friends', 'sponsor', 'rss', 'status'] as const;

export function isPageEnabled(href: string, features = siteConfig.features): boolean {
  const path = href.split(/[?#]/, 1)[0];
  const section = sections.find((key) => path === `/${key}` || path.startsWith(`/${key}/`));
  return !section || features[section];
}
