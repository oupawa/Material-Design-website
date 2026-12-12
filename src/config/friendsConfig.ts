import friendItemsData from '../data/friends.json';

export interface FriendItem {
  name: string;
  url: string;
  avatar: string;
  description: string;
  category: string;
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
  items: friendItemsData as FriendItem[],
};
