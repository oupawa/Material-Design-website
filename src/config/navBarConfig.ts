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
          key: 'nav.gallery',
          label: '光影相册',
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
          description: '个人作品、工具与实验仓库',
          href: '/projects',
          icon: 'code',
        },
      ],
    },
    {
      key: 'nav.friends',
      label: '友人帐',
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
          description: '通过阅读器实时获取更新',
          href: '/rss.xml',
          icon: 'rss',
          external: true,
        },
      ],
    },
  ],
};
