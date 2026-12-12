export interface FriendItem {
  name: string;
  url: string;
  avatar: string;
  description: string;
  category: '技术开发' | '设计灵感' | '生活随笔' | '开源社区' | '同好站点';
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
    url: 'https://sonetto.wiki',
    avatar: 'https://sonetto.wiki/images/avatar.png',
    description: 'Tranquil Repose · May the peace be with us.',
    rss: 'https://sonetto.wiki/rss.xml',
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
      name: '雨幕档案',
      url: 'https://rain-archive.pages.dev/',
      avatar: '/images/friend-rain-archive.png',
      description: '《重返未来：1999》中英双语剧情档案，支持中文、英文及双语对照在线阅读。',
      category: '同好站点',
      tags: ['Reverse 1999', '双语剧情'],
    },
  ],
};
