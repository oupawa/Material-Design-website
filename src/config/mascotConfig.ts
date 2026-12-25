export type MascotFramingMode = 'upper' | 'full' | 'closeup';

export interface MascotConfig {
  enabled: boolean;
  statusEndpoint: string;
  localDevModelUrl: string;
  defaultFraming: MascotFramingMode;
  defaultScale: number;
  minScale: number;
  maxScale: number;
  greetings: string[];
}

export const mascotConfig: MascotConfig = {
  enabled: true,
  statusEndpoint: '/api/model-asset/status',
  localDevModelUrl: '',
  defaultFraming: 'upper',
  defaultScale: 100,
  minScale: 60,
  maxScale: 160,
  greetings: [
    '愿和平与你同在。',
    '要听一首曲子再继续阅读吗？',
    'Keep on, keeping on.',
  ],
};
