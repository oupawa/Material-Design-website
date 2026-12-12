export interface FooterConfig {
  customHtml?: string;
  icp?: string;
  licenseName: string;
  licenseUrl: string;
  poweredBy: {
    name: string;
    url: string;
  }[];
  links: {
    label: string;
    href: string;
    external?: boolean;
  }[];
}

export const footerConfig: FooterConfig = {
  customHtml: '',
  icp: '',
  licenseName: 'CC BY-NC-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  poweredBy: [
    { name: 'Astro', url: 'https://astro.build' },
    { name: 'Material 3 Expressive (2025)', url: 'https://m3.material.io' },
    { name: 'Cloudflare', url: 'https://www.cloudflare.com' },
  ],
  links: [
    { label: 'RSS', href: '/rss.xml', external: true },
    { label: 'Sitemap', href: '/sitemap-index.xml', external: true },
    { label: '归档', href: '/archive' },
    { label: '友人帐', href: '/friends' },
    { label: '赞助', href: '/sponsor' },
  ],
};
