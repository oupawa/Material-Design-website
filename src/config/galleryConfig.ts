export interface GalleryPhoto {
  id: string;
  title: string;
  category: '设计美学' | '架构灵感' | '光影风景' | '桌面装备';
  date: string;
  location: string;
  camera?: string;
  aspect: 'landscape' | 'portrait' | 'square';
  src: string;
  description: string;
}

export interface Reverse1999FallbackWallpaper {
  id: number;
  title: string;
  resolution: string;
  orientation: 'landscape' | 'portrait';
  date: string;
  url: string;
}

export const galleryConfig: {
  title: string;
  subtitle: string;
  photos: GalleryPhoto[];
  reverse1999: {
    title: string;
    subtitle: string;
    officialUrl: string;
    fallbackWallpapers: Reverse1999FallbackWallpaper[];
  };
} = {
  title: '光影相册',
  subtitle: '收集设计灵感、桌面角落、《重返未来：1999》官方壁纸与旅途中的柔和瞬间',
  photos: [
    {
      id: 'tonal-horizon',
      title: 'Tonal Horizon · 动态色彩地平线',
      category: '设计美学',
      date: '2026-11-18',
      location: 'Lumina Studio',
      camera: 'Material You Palette',
      aspect: 'landscape',
      src: '/images/hero-banner.jpg',
      description: '以 Material Design 3 柔和层次与半透明有机形态绘制的抽象视觉壁纸。',
    },
    {
      id: 'm3-cards-study',
      title: 'M3 Surface Elevation Study',
      category: '设计美学',
      date: '2026-10-29',
      location: 'Design Lab',
      camera: 'Digital Render',
      aspect: 'landscape',
      src: '/images/cover-m3.jpg',
      description: '探索 Surface Container 从 Lowest 到 Highest 的五阶色调层级。',
    },
    {
      id: 'edge-constellation',
      title: 'Edge Network Constellation',
      category: '架构灵感',
      date: '2026-10-12',
      location: 'Cloudflare Global Mesh',
      camera: 'Concept Art',
      aspect: 'landscape',
      src: '/images/cover-edge.jpg',
      description: '跨越 300+ 全球边缘节点的低延迟内容分发网络意象。',
    },
    {
      id: 'creator-portrait',
      title: 'Sonetto_Library · Avatar',
      category: '桌面装备',
      date: '2026-12-12',
      location: 'Changsha',
      camera: 'Digital Illustration',
      aspect: 'square',
      src: '/images/avatar.png',
      description: 'May the peace be with us.',
    },
    {
      id: 'mist-dawn',
      title: '晨雾与天际线',
      category: '光影风景',
      date: '2026-08-14',
      location: 'Hangzhou West Lake',
      camera: 'Sony A7C II · 35mm f/1.8',
      aspect: 'landscape',
      src: '/images/gallery-landscape.svg',
      description: '清晨六点的薄雾与温柔靛蓝，灵感化作站点默认的 Google Blue 种子色。',
    },
    {
      id: 'minimal-desk',
      title: '极简工作台色彩构图',
      category: '桌面装备',
      date: '2026-07-30',
      location: 'Home Office',
      camera: 'Ricoh GR IIIx',
      aspect: 'portrait',
      src: '/images/gallery-desk.svg',
      description: '低饱和度鼠尾草绿与浅陶土色的物理桌面配色实验。',
    },
  ],
  reverse1999: {
    title: 'Reverse 1999',
    subtitle: '同步自《重返未来：1999》官网壁纸库（re.bluepoch.com），支持横屏/竖屏筛选、大图鉴赏与一键设为本站背景。',
    officialUrl: 'https://re.bluepoch.com/home/detail.html#wallpaper',
    // Verified official latest wallpapers from re.bluepoch.com/activity/official/websites/picture/query
    // Used as instant SSR seed & offline fallback; live production page auto-syncs & paginates via /api/reverse1999-wallpapers
    fallbackWallpapers: [
      {
        id: 1106,
        title: '重返未来：1999 #1106',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1106.横版-1125x2436_2a6e8d7bb5954fcc9c4559ca0bf8bcd0.jpg',
      },
      {
        id: 1105,
        title: '重返未来：1999 #1105',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1105.竖版-2560x1440_8c07edb6a64a469d902194be7fbeadfb.jpg',
      },
      {
        id: 1104,
        title: '重返未来：1999 #1104',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1104.横版-1125x2436_b3fb925821e14de597391170719e9daf.jpg',
      },
      {
        id: 1103,
        title: '重返未来：1999 #1103',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1103.横版-1125x2436_3ee2115dbbb54f43b900528c18cf084f.jpg',
      },
      {
        id: 1102,
        title: '重返未来：1999 #1102',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1102.横版-1125x2436_0b3da1a8c41f45c3be7f189f3506f6b2.jpg',
      },
      {
        id: 1101,
        title: '重返未来：1999 #1101',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1101.竖版-2560x1440_a20a44cc24a74c82b957184f9327866b.jpg',
      },
      {
        id: 1100,
        title: '重返未来：1999 #1100',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-12-02',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261202/1100.横版-1125x2436_700687d0cd56454798efa277b229ad5c.jpg',
      },
      {
        id: 1099,
        title: '重返未来：1999 #1099',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1099.竖版-2560x1440_cae85cfc860a479fa1b2fce93905b0ca.jpg',
      },
      {
        id: 1098,
        title: '重返未来：1999 #1098',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1098.竖版-2560x1440_b475185e86e549caa89712a125590438.jpg',
      },
      {
        id: 1097,
        title: '重返未来：1999 #1097',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1097.横版-1125x2436_5bb638ffa7bd4a6caaa4fae8f4e798f0.jpg',
      },
      {
        id: 1096,
        title: '重返未来：1999 #1096',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1096.竖版-2560x1440_bf98456039df4466b5b4f1f8a54b1548.jpg',
      },
      {
        id: 1095,
        title: '重返未来：1999 #1095',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1095.横版-1125x2436_0e16f3949f294f4bbb34b66fb1103a95.jpg',
      },
      {
        id: 1094,
        title: '重返未来：1999 #1094',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1094.竖版-2560x1440_244daa4c33cc410bbf08d25734ea3e9b.jpg',
      },
      {
        id: 1093,
        title: '重返未来：1999 #1093',
        resolution: '2436 × 1125',
        orientation: 'landscape',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1093.横版-1125x2436_7bd04bace717493faa5a62e56eaadd6f.jpg',
      },
      {
        id: 1092,
        title: '重返未来：1999 #1092',
        resolution: '1440 × 2560',
        orientation: 'portrait',
        date: '2026-11-30',
        url: 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE/20261130/1092.竖版-2560x1440_3a9bf4aed5174c70b5a6b83178a4ffd6.jpg',
      },
    ],
  },
};
