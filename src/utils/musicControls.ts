import type { MusicSnapshot } from './musicEngine';

export function syncModeButton(button: HTMLElement | null, mode: MusicSnapshot['prefs']['playbackMode']) {
  if (!button) return;
  button.querySelector('.mode-repeat')?.classList.toggle('hidden', mode !== 'repeat');
  button.querySelector('.mode-shuffle')?.classList.toggle('hidden', mode !== 'shuffle');
  button.querySelector('.mode-repeat-one')?.classList.toggle('hidden', mode !== 'repeat_one');
  button.classList.toggle('tonal', mode !== 'repeat');
  const labels = { repeat: '顺序循环', shuffle: '随机播放', repeat_one: '单曲循环' };
  button.title = labels[mode];
  button.setAttribute('aria-label', `切换播放模式，当前为${labels[mode]}`);
}

export function syncMusicToggle(button: HTMLElement | null, enabled: boolean) {
  if (!button) return;
  button.classList.toggle('active', enabled);
  if (button.getAttribute('aria-pressed') !== String(enabled)) {
    button.setAttribute('aria-pressed', String(enabled));
  }
}
