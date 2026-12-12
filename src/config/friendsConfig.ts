export interface FriendItem {
  name: string;
  url: string;
  avatar: string;
  description: string;
  category: '技术开发' | '设计灵感' | '生活随笔' | '开源社区';
  tags?: string[];
  accentColor?: string;
}

export interface FriendsConfig {
  applyInfo: {
    name: string;
    url: string;
    avatar: string;
    description: string;
    rss: string;
  };
  requirements: string[];
  items: FriendItem[];
}

export const friendsConfig: FriendsConfig = {
  applyInfo: {
    name: 'Sonetto_Library',
    url: 'https://material-design-website.pages.dev',
    avatar: 'https://material-design-website.pages.dev/images/avatar.png',
    description: 'Tranquil Repose · May the peace be with us.',
    rss: 'https://material-design-website.pages.dev/rss.xml',
  },
  requirements: [
    '原创内容为主，保持稳定更新与整洁的阅读体验',
    '支持 HTTPS 访问，全站加载流畅且无恶意弹窗广告',
    '交换友链前请先将本站加入您的友链页面',
    '可通过页面下方评论区或邮件发送您的站点信息申请',
  ],
  items: [
    {
      name: 'Astro Official',
      url: 'https://astro.build',
      avatar: '/images/cover-edge.jpg',
      description: '面向内容驱动型网站的现代全能 Web 框架，零 JS 默认输出。',
      category: '开源社区',
      tags: ['Astro', 'SSG'],
    },
    {
      name: 'Material Design 3',
      url: 'https://m3.material.io',
      avatar: '/images/cover-m3.jpg',
      description: 'Google 新一代开放设计系统，以动态色彩、自适应布局与自然动效为核心。',
      category: '设计灵感',
      tags: ['M3', 'Design System'],
    },
    {
      name: 'CuteLeaf Firefly',
      url: 'https://github.com/CuteLeaf/Firefly',
      avatar: '/images/hero-banner.jpg',
      description: '本项目的功能灵感来源——清新强大的开源 Astro 博客主题。',
      category: '开源社区',
      tags: ['Firefly', 'Theme'],
    },
    {
      name: 'Cloudflare Developers',
      url: 'https://developers.cloudflare.com',
      avatar: '/images/cover-edge.jpg',
      description: 'Workers、Pages、R2 与 D1 全球边缘开发平台官方文档。',
      category: '技术开发',
      tags: ['Edge', 'Cloudflare'],
    },
    {
      name: 'Sora Design Notes',
      url: 'https://m3.material.io/blog',
      avatar: '/images/cover-m3.jpg',
      description: '探索色彩科学、HCT 色彩空间与排版美学的视觉笔记。',
      category: '设计灵感',
      tags: ['Color', 'UI/UX'],
    },
    {
      name: 'Kaze Wanderlog',
      url: 'https://astro.build/blog',
      avatar: '/images/hero-banner.jpg',
      description: '城市扫街、手冲咖啡与胶片模拟调色的慢生活随笔站。',
      category: '生活随笔',
      tags: ['摄影', '旅行'],
    },
  ],
};
