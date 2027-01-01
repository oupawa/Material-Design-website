import type { StatusOverviewPayload } from '../utils/siteStatus';

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} 分钟`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} 小时` + (rest ? ` ${rest} 分钟` : '');
}

export function bindStatusOverview(root: HTMLElement) {
  const card = root.querySelector<HTMLElement>('#status-overview')!;
  const headline = card.querySelector<HTMLElement>('#status-headline')!;
  const foreground = card.querySelector<HTMLElement>('#status-foreground')!;
  const note = card.querySelector<HTMLElement>('#status-notice')!;
  const playing = card.querySelector<HTMLElement>('#status-playing')!;
  const setText = (el: Element, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };

  return (data: StatusOverviewPayload | null) => {
    const showPC = data && !data.hidden.includes('now');
    const notice = data && !data.hidden.includes('notice') ? data.notice : null;
    const pc = showPC && data.presence?.online ? data.presence : null;
    const media = pc?.media;
    card.classList.toggle('hidden', !showPC && !notice?.text);
    card.dataset.live = String(Boolean(pc));
    setText(headline, showPC ? (pc ? '电脑在线' : '电脑离线') : notice?.text ? '近况留言' : '');
    // Only show the reported name. A category cannot tell us what someone is doing.
    const elapsed = pc?.foregroundMinutes ? ' · ' + duration(pc.foregroundMinutes) : '';
    setText(foreground, pc?.appName ? pc.appName + elapsed : '');
    note.hidden = !notice?.text;
    const until = notice?.untilMs && data
      ? ` · ${duration(Math.max(1, Math.ceil((notice.untilMs - data.serverNow) / 60_000)))}后自动撤下` : '';
    setText(note, notice?.text ? notice.text + until : '');
    playing.hidden = !media?.title;
    setText(playing.querySelector('span')!, media?.title
      ? [media.playing ? '' : '已暂停', media.title, media.artist].filter(Boolean).join(' · ') : '');
  };
}
