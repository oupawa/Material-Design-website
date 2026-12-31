export type MascotFramingMode = 'upper' | 'full' | 'closeup';
export type MascotSubtitleLang = 'zh' | 'en' | 'both';

export const MASCOT_DEFAULTS = {
  enabled: true,
  statusEndpoint: '/api/model-asset/status',
  localDevModelUrl: '',
  defaultFraming: 'upper' as MascotFramingMode,
  defaultSubtitleLang: 'both' as MascotSubtitleLang,
  defaultScale: 100,
  minScale: 60,
  maxScale: 160,
} as const;
