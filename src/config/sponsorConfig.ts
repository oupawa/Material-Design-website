export interface SponsorMethod {
  id: string;
  name: string;
  description: string;
  accountHint: string;
  accent: string;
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
      description: '支持微信 / 支付宝单次或按月发电赞助，完成后将自动同步至支持者列表。',
      accountHint: 'afdian.com/a/oupawaa',
      accent: '#946CE6',
      url: 'https://afdian.com/a/oupawaa',
      qrLabel: 'AFDIAN',
    },
    {
      id: 'wechat',
      name: '微信赞赏',
      description: '在 src/config/sponsorConfig.ts 中配置 qrImage 收款码图片即可启用。',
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
  ],
  supporters: [],
};
