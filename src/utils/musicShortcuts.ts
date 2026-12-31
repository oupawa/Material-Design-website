import type { SonettoMusicEngine } from './musicEngine';

export const MUSIC_PREFS_KEY = 'sonetto_music_prefs_v2';
type MusicCommand = 'fullscreen' | ((engine: SonettoMusicEngine) => void);

function shortcutsEnabled(engine?: SonettoMusicEngine): boolean {
  if (engine) return engine.getSnapshot().prefs.shortcutsEnabled;
  try {
    return JSON.parse(localStorage.getItem(MUSIC_PREFS_KEY) || '{}')?.shortcutsEnabled !== false;
  } catch {
    return true;
  }
}

// Keep this entry point small. Matching a key must not load the audio engine.
export function musicShortcut(e: KeyboardEvent, engine?: SonettoMusicEngine): MusicCommand | undefined {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey) return;
  const active = document.activeElement as HTMLElement | null;
  if (active?.matches('input, textarea, select') || active?.isContentEditable) return;

  if (!e.altKey) {
    if (e.code === 'Space' && engine?.getSnapshot().isFullscreenOpen && shortcutsEnabled(engine)) {
      return player => player.togglePlay();
    }
    return;
  }

  let command: MusicCommand | undefined;
  if (e.key.toLowerCase() === 'l') command = 'fullscreen';
  else if (e.key.toLowerCase() === 'p') command = player => player.togglePlay();
  else if (e.code === 'BracketLeft') command = player => player.prev();
  else if (e.code === 'BracketRight') command = player => player.next();
  else if (e.key.toLowerCase() === 'm') command = player => player.toggleMute();
  else if (e.key === 'ArrowUp') command = player => player.setVolume(Math.min(1, player.getSnapshot().volume + 0.05));
  else if (e.key === 'ArrowDown') command = player => player.setVolume(Math.max(0, player.getSnapshot().volume - 0.05));
  return command && shortcutsEnabled(engine) ? command : undefined;
}
