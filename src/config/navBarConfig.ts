export interface NavItem {
  key: string; // i18n key
  label: string;
  href?: string;
  icon: string;
  external?: boolean;
  children?: {
    key: string;
    label: string;
    description?: string;
    href: string;
    icon: string;
    external?: boolean;
  }[];
}

export const navBarConfig: {
  showLogoText: boolean;
  items: NavItem[];
} = {
  showLogoText: true,
  items: [
    {
      key: 'nav.home',
      label: '首页',
      href: '/',
      icon: 'home',
    },
    {
      key: 'nav.archive',
      label: '归档',
      href: '/archive',
      icon: 'inventory',
    },
    {
      key: 'nav.moments',
      label: '动态',
      href: '/moments',
      icon: 'bolt',
    },
    {
      key: 'nav.explore',
      label: '探索',
      icon: 'apps',
      children: [
        {
          key: 'nav.music',
          label: 'Netease Music(雾',
          description: '沉浸流光歌词、多歌单、听歌统计与一起听',
          href: '/music',
          icon: 'music_note',
        },
        {
          key: 'nav.gallery',
          label: '图片展览室',
          description: '摄影作品与视觉灵感收集',
          href: '/gallery',
          icon: 'photo_library',
        },
        {
          key: 'nav.anime',
          label: '追番与观影',
          description: 'Bangumi / 动画与剧集进度记录',
          href: '/anime',
          icon: 'movie',
        },
        {
          key: 'nav.projects',
          label: '开源项目',
          description: '开源项目合集',
          href: '/projects',
          icon: 'code',
        },
      ],
    },
    {
      key: 'nav.friends',
      label: '社交',
      href: '/friends',
      icon: 'group',
    },
    {
      key: 'nav.about',
      label: '关于',
      icon: 'person',
      children: [
        {
          key: 'nav.aboutMe',
          label: '关于我',
          description: '个人简介、技能栈与时间线',
          href: '/about',
          icon: 'badge',
        },
        {
          key: 'nav.sponsor',
          label: '赞助支持',
          description: '请我喝一杯手冲咖啡',
          href: '/sponsor',
          icon: 'favorite',
        },
        {
          key: 'nav.rss',
          label: 'RSS 订阅',
          description: '本站订阅与橘鸦 AI 早报等外部订阅源',
          href: '/rss',
          icon: 'rss',
        },
      ],
    },
  ],
};
