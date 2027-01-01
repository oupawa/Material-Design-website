import { type StatusHealthPayload } from '../utils/siteStatus';
import { DEFAULT_GOALS, GOAL_KEYS, type GoalKey } from '../utils/statusGoals';
import { series } from '../utils/statusTrends';
import type { CalendarSelection } from './statusCalendar';

const labels = { steps: '步数', sleepMinutes: '睡眠', exerciseMinutes: '运动' };
function amount(n: number, key: GoalKey) {
  if (key === 'steps') return n.toLocaleString('en-US') + ' 步';
  if (key === 'exerciseMinutes') return n + ' 分钟';
  return Math.floor(n / 60) + ' 时 ' + n % 60 + ' 分';
}

// The native range and its single focus stop share a date axis with the calendar.
// Only the cursor changes while scrubbing. Missing values start a new line segment.
export function bindCurve(root: HTMLElement, data: StatusHealthPayload, signal: AbortSignal,
  select: (day: string, key: GoalKey) => void) {
  const plot = root.querySelector<HTMLElement>('#curve-svg')!;
  const slider = root.querySelector<HTMLInputElement>('#curve-position')!;
  const readout = root.querySelector<HTMLElement>('#curve-readout')!;
  const buttons = root.querySelectorAll<HTMLButtonElement>('[data-curve]');
  slider.max = String(data.days - 1);
  let active: GoalKey | undefined;
  let points: ReturnType<typeof series> = [];
  let max = 1;
  let positions = new Map<string, number>();
  const x = (index: number) => 44 + index * 310 / (data.days - 1);
  const y = (n: number) => 117 - 100 * n / max;
  function draw(key: GoalKey) {
    active = key;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.curve === key));
    points = series(data.daily, data.today, data.days, key);
    positions = new Map(points.map((point, index) => [point.date, index]));
    const goal = (data.goals ?? DEFAULT_GOALS)[key];
    const high = Math.max(goal, ...points.map(p => p.value ?? 0));
    const tick = key === 'sleepMinutes' ? 60 : 10 ** Math.floor(Math.log10(high));
    max = Math.ceil(high / tick) * tick;
    const ticks = [0, max / 2, max].map(n => {
      const label = key === 'sleepMinutes' ? n / 60 + 'h' : n >= 10000 ? (n / 1000) + 'k' : n.toLocaleString('en-US');
      return `<path d="M44 ${y(n)}H354" stroke="currentColor" stroke-opacity=".13"/><text x="38" y="${y(n) + 4}" text-anchor="end">${label}</text>`;
    });
    const path: string[] = [];
    const dots: string[] = [];
    points.forEach(({ value }, i) => {
      if (value == null) return;
      const start = points[i - 1]?.value == null;
      path.push(`${start ? 'M' : 'L'}${x(i)} ${y(value)}`);
      if (data.days <= 30 || (start && points[i + 1]?.value == null)) {
        dots.push(`<circle cx="${x(i)}" cy="${y(value)}" r="${data.days <= 30 ? 3 : 1.6}" fill="currentColor"/>`);
      }
    });
    plot.innerHTML = `<svg viewBox="0 0 360 148" class="w-full" role="img">
      <g fill="var(--md-sys-color-on-surface-variant)" font-size="11">
        ${ticks.join('')}
        <text x="44" y="140">${points[0].date.slice(5)}</text>
        <text x="354" y="140" text-anchor="end">${points[data.days - 1].date.slice(5)}</text>
      </g>
      <path d="M44 ${y(goal)}H354" stroke="var(--md-sys-color-tertiary)" stroke-dasharray="5 4" stroke-width="1.5" />
      <path d="${path.join(' ')}" fill="none" stroke="currentColor" stroke-width="${data.days > 90 ? 1.5 : 2.6}" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots.join('')}
      <g data-cursor><path d="M0 9V122" stroke="currentColor" stroke-width="2" stroke-opacity=".45"/>
      <rect width="12" height="12" rx="4" x="-6" fill="currentColor" stroke="var(--md-sys-color-surface-container)" stroke-width="2"/></g>
    </svg>`;
  }
  for (const key of GOAL_KEYS) {
    root.querySelector('[data-curve="' + key + '"]')!.addEventListener('click', () => select(points[slider.valueAsNumber].date, key), { signal });
  }
  slider.addEventListener('input', () => {
    if (active) select(points[slider.valueAsNumber].date, active);
  }, { signal });

  return ({ date, key }: CalendarSelection) => {
    if (active !== key) draw(key);
    const index = positions.get(date);
    if (index == null) return;
    const value = points[index].value;
    slider.valueAsNumber = index;
    readout.textContent = date + ' · ' + labels[key] + ' ' + (value == null ? '未同步' : amount(value, key));
    slider.setAttribute('aria-valuetext', readout.textContent);
    const cursor = plot.querySelector('[data-cursor]')!;
    cursor.setAttribute('transform', `translate(${x(index)} 0)`);
    const marker = cursor.querySelector('rect')!;
    marker.setAttribute('visibility', value == null ? 'hidden' : 'visible');
    if (value != null) marker.setAttribute('y', String(y(value) - 6));
  };
}
