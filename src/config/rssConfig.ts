import rssSubscriptionsData from '../data/rss.json';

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
  subscriptions: rssSubscriptionsData as RssSubscriptionSource[],
};
