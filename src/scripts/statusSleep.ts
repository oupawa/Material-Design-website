import { inDateWindow, type StatusHealthPayload } from '../utils/siteStatus';
import { sleepBreakdown } from '../utils/statusTrends';

const stages = [
  ['deep', '深睡', 'primary'],
  ['light', '浅睡', 'primary-container'],
  ['rem', 'REM', 'tertiary'],
  ['unknown', '未分期', 'outline-variant'],
] as const;

function minutes(value: number) {
  const rounded = Math.round(value);
  return rounded >= 60 ? `${Math.floor(rounded / 60)} 时 ${rounded % 60} 分` : rounded + ' 分';
}

export function bindSleep(root: HTMLElement, data: StatusHealthPayload, signal: AbortSignal, select: (date: string) => void) {
  const caption = root.querySelector<HTMLElement>('#sleep-caption')!;
  const content = root.querySelector<HTMLElement>('#sleep-content')!;
  const meta = root.querySelector<HTMLElement>('#sleep-meta')!;
  const latest = root.querySelector<HTMLButtonElement>('#sleep-latest')!;
  const switches = root.querySelectorAll<HTMLButtonElement>('[data-nights]');
  const recent = inDateWindow(data.sleepNights, data.today, data.days)
    .findLast(n => n.stages.some(s => s.stage !== 'awake' && s.minutes > 0));
  let days: 1 | 7 = root.querySelector('[data-nights="7"][aria-pressed="true"]') ? 7 : 1;
  let date = '';

  function show(day: string) {
    date = day;
    const { totals, asleep, count, exceedsTotal } = sleepBreakdown(data.sleepNights, date, days);
    const average = days === 7;
    for (const btn of switches) btn.setAttribute('aria-pressed', String(Number(btn.dataset.nights) === days));
    caption.textContent = average ? `截至 ${date} · ${count} 晚有分期记录` : date + ' · 按醒来日期';
    latest.hidden = !recent || recent.date === date;
    if (!count) {
      const duration = data.daily.find(r => r.date === date)?.sleepMinutes;
      const total = !average && duration ? '睡眠 ' + minutes(duration) + '，' : '';
      content.textContent = total + '暂无睡眠分期';
      meta.textContent = '仅展示近 14 天的分期记录。';
      return;
    }
    const arcs: string[] = ['transparent 0deg'];
    const legend: string[] = [];
    let angle = 0;
    for (const [key, label, token] of stages) {
      const value = totals[key];
      if (!value) continue;
      const color = `var(--md-sys-color-${token})`;
      const end = angle + value / asleep * 360;
      const gap = Math.min(1.4, (end - angle) / 5);
      arcs.push(`${color} ${angle + gap}deg ${end - gap}deg, transparent ${end - gap}deg ${end}deg`);
      angle = end;
      legend.push(`<li class="flex items-center gap-1.5">
        <i class="h-3 w-3 rounded-full" style="background:${color}"></i>
        <span>${label}</span><b class="ml-auto">${Math.round(value / count)} 分</b>
        <span class="w-9 text-right text-on-surface-variant">${Math.round(value * 100 / asleep)}%</span>
      </li>`);
    }
    content.innerHTML = `<div class="grid h-32 w-32 shrink-0 place-items-center rounded-full"
        style="background:conic-gradient(${arcs.join(',')})">
        <div class="grid h-24 w-24 place-content-center gap-1 rounded-full bg-surface-container text-center">
          <span class="text-xs text-on-surface-variant">${average ? '每晚平均' : '当晚睡眠'}</span>
          <strong class="text-sm">${minutes(asleep / count)}</strong>
        </div>
      </div><ul class="flex-1 basis-36 space-y-2 text-xs max-sm:pr-3">${legend.join('')}</ul>`;
    const awake = totals.awake ? `清醒 ${Math.round(totals.awake / count)} 分，单独统计` : '清醒时间不计入睡眠';
    meta.textContent = exceedsTotal ? '分期合计超过上报总时长，按分期合计展示。' : awake + '。';
  }

  for (const btn of switches) btn.addEventListener('click', () => {
    days = btn.dataset.nights === '7' ? 7 : 1;
    show(date);
  }, { signal });
  latest.addEventListener('click', () => {
    if (!recent) return;
    days = 1;
    select(recent.date);
    switches[0].focus({ preventScroll: true });
  }, { signal });
  return show;
}
