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

export const galleryConfig: {
  title: string;
  subtitle: string;
  photos: GalleryPhoto[];
} = {
  title: '光影相册',
  subtitle: '收集设计灵感、桌面角落与旅途中的柔和瞬间',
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
};
