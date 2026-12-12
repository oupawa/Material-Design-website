export interface SocialLink {
  name: string;
  url: string;
  icon: 'github' | 'twitter' | 'mail' | 'rss' | 'bilibili' | 'telegram' | 'globe';
  label: string;
}

export interface ProfileConfig {
  name: string;
  handle: string;
  identityTags: string[];
  avatar: string;
  /** Optional default header banner image for the profile card (empty = M3 Expressive tonal gradient) */
  headerImage?: string;
  /** Optional vertical focal position % (0..100, default 50) for headerImage */
  headerPosY?: number;
  bio: string;
  location: string;
  socials: SocialLink[];
  skills: {
    group: string;
    items: string[];
  }[];
  timeline: {
    period: string;
    title: string;
    org: string;
    summary: string;
  }[];
}

export const profileConfig: ProfileConfig = {
  name: 'oupawa',
  handle: '@oupawa',
  identityTags: ['sonetto', 'reverse 1999'],
  avatar: '/images/avatar.png',
  headerImage: '',
  headerPosY: 50,
  bio: 'May the peace be with us.',
  location: 'Changsha · UTC+8',
  socials: [
    { name: 'GitHub', url: 'https://github.com/oupawa', icon: 'github', label: 'GitHub' },
    {
      name: 'Bilibili',
      url: 'https://space.bilibili.com/275297352?spm_id_from=333.1007.0.0',
      icon: 'bilibili',
      label: 'Bilibili',
    },
  ],
  skills: [],
  timeline: [],
};
