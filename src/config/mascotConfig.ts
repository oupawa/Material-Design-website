import type { MascotDialogueLine, MascotSubtitleLang } from '../data/mascotDialogues';
import { MARSHA_LOBBY_DIALOGUES } from '../data/mascotDialogues';
import { MASCOT_DEFAULTS, type MascotFramingMode } from './mascotDefaults';

export type { MascotFramingMode, MascotDialogueLine, MascotSubtitleLang };
export { MASCOT_DEFAULTS };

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
  ...MASCOT_DEFAULTS,
  dialogues: MARSHA_LOBBY_DIALOGUES,
};
