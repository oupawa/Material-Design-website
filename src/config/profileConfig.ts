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
