import type { MascotDialogueLine, MascotSubtitleLang } from '../data/mascotDialogues';
import { MARSHA_LOBBY_DIALOGUES } from '../data/mascotDialogues';

export type MascotFramingMode = 'upper' | 'full' | 'closeup';
export type { MascotDialogueLine, MascotSubtitleLang };

export interface MascotConfig {
  enabled: boolean;
  statusEndpoint: string;
  localDevModelUrl: string;
  defaultFraming: MascotFramingMode;
  defaultSubtitleLang: MascotSubtitleLang;
  defaultScale: number;
  minScale: number;
  maxScale: number;
  dialogues: MascotDialogueLine[];
}

export const mascotConfig: MascotConfig = {
  enabled: true,
  statusEndpoint: '/api/model-asset/status',
  localDevModelUrl: '',
  defaultFraming: 'upper',
  defaultSubtitleLang: 'both',
  defaultScale: 100,
  minScale: 60,
  maxScale: 160,
  dialogues: MARSHA_LOBBY_DIALOGUES,
};
