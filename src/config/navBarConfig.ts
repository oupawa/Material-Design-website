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
          href: '/music',
          icon: 'music_note',
        },
        {
          key: 'nav.gallery',
          label: '图片展览室',
          href: '/gallery',
          icon: 'photo_library',
        },
        {
          key: 'nav.anime',
          label: '追番与观影',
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
        {
          key: 'nav.rss',
          label: 'RSS 订阅',
          href: '/rss',
          icon: 'rss',
        },
        {
          key: 'nav.status',
          label: '实时状态',
          href: '/status',
          icon: 'monitoring',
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
          href: '/about',
          icon: 'badge',
        },
        {
          key: 'nav.sponsor',
          label: '赞助支持',
          href: '/sponsor',
          icon: 'favorite',
        },
      ],
    },
  ],
};
