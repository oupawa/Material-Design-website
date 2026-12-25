export type SponsorBadgeTone = 'tone-primary' | 'tone-secondary' | 'tone-tertiary';

export interface SponsorMethod {
  id: string;
  name: string;
  description: string;
  accountHint: string;
  tone: SponsorBadgeTone;
  url?: string;
  qrLabel: string;
  qrImage?: string;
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
      id: 'afdian',
      name: '爱发电',
      description: '支持微信 / 支付宝单次或按月赞助。',
      accountHint: 'afdian.com/a/oupawaa',
      tone: 'tone-primary',
      url: 'https://afdian.com/a/oupawaa',
      qrLabel: 'AFDIAN',
    },
    {
      id: 'wechat',
      name: '微信赞赏',
      description: '微信扫码赞赏支持。',
      accountHint: 'WeChat Pay',
      tone: 'tone-tertiary',
      qrLabel: 'WECHAT PAY',
    },
    {
      id: 'alipay',
      name: '支付宝',
      description: '支付宝扫码赞赏支持。',
      accountHint: 'Alipay',
      tone: 'tone-secondary',
      qrLabel: 'ALIPAY',
    },
  ],
  supporters: [],
};
