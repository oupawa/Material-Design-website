import { STATUS_CATEGORY_META, type ActivitySpan, type StatusOverviewPayload } from '../utils/siteStatus';

const time = (minute: number) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
const tones = {
  coding: 'primary', music: 'tertiary', browser: 'secondary', writing: 'primary-fixed-dim', creative: 'tertiary',
  chat: 'secondary-fixed', game: 'tertiary-fixed', system: 'outline', other: 'on-surface-variant',
};

export function bindTimeline(root: HTMLElement, signal: AbortSignal) {
  const section = root.querySelector<HTMLElement>('#status-timeline')!;
  const badge = section.querySelector<HTMLElement>('#timeline-delay')!;
  const hint = section.querySelector<HTMLElement>('#timeline-hint')!;
  const content = section.querySelector<HTMLElement>('#timeline-content')!;
  const track = section.querySelector<HTMLButtonElement>('#timeline-track')!;
  const choice = section.querySelector<HTMLSelectElement>('#timeline-choice')!;
  const icon = section.querySelector<SVGUseElement>('#timeline-icon')!;
  const [name, interval] = section.querySelectorAll<HTMLElement>('#timeline-label span');
  const prev = section.querySelector<HTMLButtonElement>('#timeline-prev')!;
  const next = section.querySelector<HTMLButtonElement>('#timeline-next')!;
  let spans: ActivitySpan[] = [];
  let current = -1;
  let signature = '';

  const select = (index: number) => {
    if (!spans[index]) return;
    current = choice.selectedIndex = index;
    const { start, end, category } = spans[index];
    icon.setAttribute('href', '#ic-' + STATUS_CATEGORY_META[category].icon);
    name.textContent = STATUS_CATEGORY_META[category].label;
    interval.textContent = time(start) + '–' + time(end);
    prev.disabled = index === 0;
    next.disabled = index === spans.length - 1;
    track.setAttribute('aria-label', '活动色带 · ' + choice.options[index].text + '，左右方向键切换');
    for (const [i, bar] of Array.from(track.children).entries()) {
      (bar as HTMLElement).style.insetBlock = i === index ? '0' : '10px';
    }
  };
  prev.addEventListener('click', () => select(current - 1), { signal });
  next.addEventListener('click', () => select(current + 1), { signal });
  choice.addEventListener('change', () => select(choice.selectedIndex), { signal });
  track.addEventListener('click', e => {
    if (e.detail === 0) return select((current + 1) % spans.length);
    const rect = track.getBoundingClientRect();
    const minute = (e.clientX - rect.left) * 1440 / rect.width;
    const idx = spans.findIndex(s => minute >= s.start && minute < s.end);
    if (idx >= 0) select(idx);
  }, { signal });
  track.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    select(current + (e.key === 'ArrowRight' ? 1 : -1));
  }, { signal });

  return (data: StatusOverviewPayload | null) => {
    const timeline = data && !data.hidden.includes('now') ? data.timeline : undefined;
    const key = timeline ? JSON.stringify(timeline) : '';
    if (key === signature) return;
    signature = key;
    const selected = spans[current]?.start;
    spans = timeline?.spans ?? [];
    current = -1;
    section.classList.toggle('hidden', !timeline);
    content.classList.toggle('hidden', !spans.length);
    track.replaceChildren();
    choice.replaceChildren();
    track.removeAttribute('aria-label');
    icon.removeAttribute('href');
    name.textContent = interval.textContent = '';
    badge.textContent = hint.textContent = '';
    if (!timeline) return;
    badge.textContent = timeline.delay ? `北京时间 · 延迟 ${timeline.delay} 分钟` : '北京时间';
    hint.classList.toggle('sr-only', spans.length > 0);
    hint.textContent = spans.length
      ? '北京时间 · 每 5 分钟显示主要活动分类，点选色带查看时段。空白处没有公开记录。'
      : '今天暂无可展示的活动。';
    spans.forEach(({ start, end, category }) => {
      const label = `${time(start)}–${time(end)} · ${STATUS_CATEGORY_META[category].label}`;
      choice.add(new Option(label, String(start)));
      const bar = document.createElement('span');
      bar.title = label;
      Object.assign(bar.style, {
        position: 'absolute', left: start / 14.4 + '%', width: (end - start) / 14.4 + '%',
        background: 'var(--md-sys-color-' + tones[category] + ')', borderRadius: '5px',
      });
      track.append(bar);
    });
    const restored = spans.findIndex(s => s.start === selected);
    if (spans.length) select(restored < 0 ? spans.length - 1 : restored);
  };
}
