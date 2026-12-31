import { STATUS_CATEGORY_META, type StatusAppCategory, type StatusOverviewPayload } from '../utils/siteStatus';

const headlines: Record<StatusAppCategory, string> = {
  coding: '正在编写代码', browser: '正在浏览网页', music: '正在使用音乐应用',
  creative: '正在创作', chat: '正在聊天', game: '正在玩游戏', writing: '正在写作',
  system: '正在使用系统工具', other: '正在使用电脑',
};

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} 分钟`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} 小时` + (rest ? ` ${rest} 分钟` : '');
}

export function bindStatusOverview(root: HTMLElement) {
  const card = root.querySelector<HTMLElement>('#status-overview')!;
  const state = card.querySelector<HTMLElement>('#status-state')!;
  const until = card.querySelector<HTMLElement>('#status-notice-until')!;
  const headline = card.querySelector<HTMLElement>('#status-headline')!;
  const foreground = card.querySelector<HTMLElement>('#status-foreground')!;
  const icon = card.querySelector<SVGUseElement>('#status-activity-icon')!;
  const highlights = card.querySelector<HTMLElement>('#status-highlights')!;
  const active = card.querySelector<HTMLElement>('#status-active')!;
  const playing = card.querySelector<HTMLElement>('#status-playing')!;
  const setText = (el: Element, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };

  return (data: StatusOverviewPayload | null) => {
    const showPC = data && !data.hidden.includes('now');
    const notice = data && !data.hidden.includes('notice') ? data.notice : null;
    const pc = showPC && data.presence?.online ? data.presence : null;
    const category = pc?.appName ? pc.category || 'other' : 'other';
    const media = pc?.media;
    const listening = media?.playing && (category === 'music' || category === 'other');
    const minutes = showPC ? data.activeMinutesToday : null;
    const visible = Boolean(showPC || notice?.text);

    card.classList.toggle('hidden', !visible);
    card.dataset.live = String(Boolean(pc));
    card.dataset.tone = !pc ? 'quiet' : listening || ['game', 'music', 'creative'].includes(category) ? 'creative' : 'active';
    setText(state, [notice?.text ? '近况留言' : '', showPC ? (pc ? '电脑在线' : '电脑离线') : ''].filter(Boolean).join(' · '));
    setText(until, notice?.untilMs && data
      ? `· ${duration(Math.max(1, Math.ceil((notice.untilMs - data.serverNow) / 60_000)))}后自动撤下` : '');
    setText(headline, notice?.text || (!pc ? (showPC ? '暂时离开电脑' : '') : listening ? '正在听音乐' : headlines[category]));
    const detail = pc?.appName || (pc ? '当前应用未公开' : '');
    const elapsed = pc?.appName && pc.foregroundMinutes ? ` · 已持续 ${duration(pc.foregroundMinutes)}` : '';
    setText(foreground, detail + elapsed);
    const glyph = notice ? 'campaign' : !pc ? 'bedtime' : listening ? 'music_note' : STATUS_CATEGORY_META[category].icon;
    icon.setAttribute('href', '#ic-' + glyph);
    active.hidden = !minutes;
    setText(active.querySelector('span')!, minutes ? '今日活跃 ' + duration(minutes) : '');
    playing.hidden = !media?.title;
    setText(playing.querySelector('span')!, media?.title
      ? [media.playing ? '正在播放' : '已暂停', media.title, media.artist].filter(Boolean).join(' · ') : '');
    highlights.hidden = active.hidden && playing.hidden;
  };
}
