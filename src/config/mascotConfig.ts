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
  greetings: [],
};
