export interface MascotCredits {
  character: string;
  copyright: string;
  author: string;
  authorUrl: string;
  physicsRig: string;
  notice: string;
}

export interface MascotConfig {
  enabled: boolean;
  /** Worker status endpoint checking if private R2 MODEL_R2 has the authorized model uploaded */
  statusEndpoint: string;
  /** Optional local development override URL (never commit models to public Git!) */
  localDevModelUrl: string;
  /** Default camera framing preset */
  defaultFraming: 'upper' | 'full' | 'closeup';
  credits: MascotCredits;
  greetings: string[];
}

export const mascotConfig: MascotConfig = {
  enabled: true,
  statusEndpoint: '/api/model-asset/status',
  localDevModelUrl: '',
  defaultFraming: 'upper',
  credits: {
    character: '玛尔莎 · Marsha Rosenhart',
    copyright: '深蓝互动（重返未来：1999）',
    author: '红豆奶绿BLY',
    authorUrl: 'https://search.bilibili.com/upuser?keyword=%E7%BA%A2%E8%B1%86%E5%A5%B6%E7%BB%BFBLY',
    physicsRig: '林槿丶 / 永眠配信 / CicloO',
    notice: '获作者授权后仅作个人非商用在线展示，私有托管且不提供下载，禁止任何形式再发布与二次配布。',
  },
  greetings: [
    '愿和平与你同在。',
    '要听一首曲子再继续阅读吗？',
    '拖动我可以换个角度看看哦。',
    'Keep on, keeping on.',
    '点击下方按钮可以切换视角或表情。',
  ],
};
