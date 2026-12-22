export interface RssSubscriptionSource {
  id: string;
  name: string;
  feedUrl: string;
  siteUrl: string;
  iconUrl?: string;
  category: string;
  description: string;
  tone: 'tone-primary' | 'tone-secondary' | 'tone-tertiary' | 'tone-mix-pt' | 'tone-mix-st';
}

export const rssConfig: {
  title: string;
  subtitle: string;
  siteFeedPath: string;
  subscriptions: RssSubscriptionSource[];
} = {
  title: 'RSS 订阅',
  subtitle: '订阅 Sonetto_Library 本站更新，或直接在这里浏览我常看的精选 RSS 订阅源。',
  siteFeedPath: '/rss.xml',
  subscriptions: [
    {
      id: 'juya-ai-daily',
      name: '橘鸦 AI 早报',
      feedUrl: 'https://daily.juya.uk/rss.xml',
      siteUrl: 'https://daily.juya.uk/',
      iconUrl: 'https://daily.juya.uk/icon.png?v=8ab67844cce08d64',
      category: 'AI 资讯',
      description: '每日精选全球 AI 前沿模型发布、论文速览与行业动态，支持站内无干扰阅读全文。',
      tone: 'tone-primary',
    },
  ],
};
