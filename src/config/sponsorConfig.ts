export interface SponsorMethod {
  id: string;
  name: string;
  description: string;
  accountHint: string;
  accent: string;
  url?: string;
  qrLabel: string;
}

export interface SponsorSupporter {
  name: string;
  amount: string;
  date: string;
  message: string;
}

export const sponsorConfig: {
  title: string;
  subtitle: string;
  usageNote: string;
  methods: SponsorMethod[];
  supporters: SponsorSupporter[];
} = {
  title: '赞助与支持',
  subtitle: '如果这里的文章或开源项目帮到了你，欢迎请我喝一杯手冲咖啡 ☕',
  usageNote: '所有赞助将用于域名续费、Cloudflare 周边服务实验及更多开源内容创作。',
  methods: [
    {
      id: 'wechat',
      name: '微信赞赏',
      description: '在 src/config/sponsorConfig.ts 中替换为您的收款二维码图片即可生效。',
      accountHint: 'WeChat Pay · 即时到账',
      accent: '#07C160',
      qrLabel: 'WECHAT PAY',
    },
    {
      id: 'alipay',
      name: '支付宝',
      description: '支持扫码赞赏，感谢每一份温暖鼓励。',
      accountHint: 'Alipay · 扫码支持',
      accent: '#1677FF',
      qrLabel: 'ALIPAY',
    },
    {
      id: 'afdian',
      name: '爱发电 / Ko-fi',
      description: '支持按月发电或海外信用卡赞助。',
      accountHint: 'afdian.com / ko-fi.com',
      accent: '#946CE6',
      url: 'https://afdian.com',
      qrLabel: 'AFDIAN / KO-FI',
    },
  ],
  supporters: [
    { name: 'Alex Wang', amount: '¥30', date: '2026-11-20', message: 'MD3 的动态配色太舒服了，感谢分享！' },
    { name: 'Mina', amount: '¥18', date: '2026-10-14', message: 'Cloudflare 部署教程帮我省了好多时间 ☕' },
    { name: 'Kenji', amount: '$5', date: '2026-09-02', message: 'Cleanest Astro blog theme I have seen!' },
  ],
};
