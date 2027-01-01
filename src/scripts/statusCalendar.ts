import { addDaysToDateKey, inDateWindow, type StatusHealthPayload } from '../utils/siteStatus';
import { DEFAULT_GOALS, GOAL_KEYS, goalCount, goalState, type GoalKey } from '../utils/statusGoals';

const labels = { steps: '步数', sleepMinutes: '睡眠', exerciseMinutes: '运动' };
const text = { met: '已达标', below: '未达标', pending: '进行中', missing: '未同步' };

function format(key: GoalKey, value: number) {
  if (key === 'steps') return value.toLocaleString('en-US') + ' 步';
  if (key === 'exerciseMinutes' || value < 60) return value + ' 分钟';
  return Math.floor(value / 60) + ' 时' + (value % 60 ? ' ' + value % 60 + ' 分' : '');
}

export interface CalendarSelection {
  date: string;
  key: GoalKey;
}

export function bindCalendar(root: HTMLElement, data: StatusHealthPayload, selection: CalendarSelection, signal: AbortSignal,
  changed: (state: CalendarSelection) => void) {
  const get = (id: string) => root.querySelector<HTMLElement>('#' + id)!;
  const button = (id: string) => get(id) as HTMLButtonElement;
  const grid = get('status-heatmap-grid');
  const detail = get('status-heatmap-detail');
  const restoreFocus = grid.contains(document.activeElement);
  const goals = data.goals ?? DEFAULT_GOALS;
  const days = data.days;
  const first = addDaysToDateKey(data.today, 1 - days);
  const last = data.today;
  const rows = inDateWindow(data.daily, last, days);
  const byDate = new Map(rows.map(row => [row.date, row]));
  const initial = rows.findLast(r => GOAL_KEYS.some(key => goalState(r, key, goals, last) !== 'missing') || r.restingHr != null);
  // A drag across the trend changes the date, but never the period totals.
  const summaries = new Map<GoalKey, { countText: string; values: string }>();
  for (const key of GOAL_KEYS) {
    const { met, complete } = goalCount(rows, key, goals, last);
    const count = complete ? `${met} / ${complete} 天达标` : '暂无可统计日期';
    const countText = `近 ${days} 天 · ${labels[key]} ${count}`;
    const values = rows.map(d => d[key]).filter((n): n is number => n != null && (key !== 'sleepMinutes' || n > 0));
    const total = values.reduce((a, b) => a + b, 0);
    const average = values.length ? format(key, Math.round(total / values.length)) : '—';
    const sum = values.length && key !== 'sleepMinutes' ? '累计 ' + format(key, total) + ' · ' : '';
    summaries.set(key, { countText, values: sum + '日均 ' + average });
    const week = detail.querySelector<HTMLElement>('[data-goal="' + key + '"] [data-week]')!;
    week.replaceChildren();
    const names = [];
    for (let i = -6; i <= 0; i++) {
      const date = addDaysToDateKey(last, i);
      const state = goalState(byDate.get(date), key, goals, last);
      const dot = document.createElement('i');
      dot.className = 'goal-dot';
      dot.dataset.state = state;
      week.append(dot);
      names.push(date.slice(5) + ' ' + text[state]);
    }
    week.setAttribute('aria-label', '最近七天，' + names.join('，'));
  }
  const cells = new Map<string, HTMLButtonElement>();
  let month = '';
  let paintedKey: GoalKey | undefined;

  function buildMonth(prefix: string) {
    month = prefix;
    get('calendar-month').textContent = prefix.slice(0, 4) + ' 年 ' + Number(prefix.slice(5)) + ' 月';
    button('month-previous').disabled = prefix === first.slice(0, 7);
    button('month-next').disabled = prefix === last.slice(0, 7);
    const start = prefix + '-01';
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    const fragment = document.createDocumentFragment();
    cells.clear();
    for (let day = 1; day <= 31; day++) {
      const date = addDaysToDateKey(start, day - 1);
      if (!date.startsWith(prefix)) break;
      const allowed = date >= first && date <= last;
      const el = document.createElement(allowed ? 'button' : 'span');
      if (day === 1) el.style.gridColumnStart = String(offset + 1);
      el.textContent = String(day);
      el.className = allowed ? 'heat-cell' : 'outside';
      if (el instanceof HTMLButtonElement) {
        el.type = 'button';
        el.dataset.heatDate = date;
        if (date === last) el.setAttribute('aria-current', 'date');
        const mark = document.createElement('i');
        mark.className = 'goal-dot';
        el.append(mark);
        cells.set(date, el);
      } else el.setAttribute('aria-hidden', 'true');
      fragment.append(el);
    }
    grid.replaceChildren(fragment);
    paintedKey = undefined;
  }

  function select(date: string, key = selection.key) {
    if (date < first || date > last) return;
    const row = byDate.get(date);
    const prefix = date.slice(0, 7);
    if (prefix !== month) buildMonth(prefix);
    for (const [dk, cell] of cells) {
      if (paintedKey !== key) {
        const note = goalState(byDate.get(dk), key, goals, last);
        cell.dataset.note = note;
        cell.querySelector('i')!.dataset.state = note;
        cell.setAttribute('aria-label', dk + ' ' + labels[key] + text[note]);
      }
      if (paintedKey && dk !== selection.date && dk !== date) continue;
      const on = dk === date;
      cell.tabIndex = on ? 0 : -1;
      cell.setAttribute('aria-pressed', String(on));
    }
    paintedKey = key;
    selection.key = key;
    selection.date = date;
    get('heat-selection').textContent = date;
    button('heat-previous').disabled = date === first;
    button('heat-next').disabled = date === last;
    for (const k of GOAL_KEYS) {
      const el = detail.querySelector<HTMLButtonElement>('[data-goal="' + k + '"]')!;
      const state = goalState(row, k, goals, last);
      el.setAttribute('aria-pressed', String(k === key));
      el.classList.toggle('is-selected', k === key);
      el.querySelector('[data-target]')!.textContent = format(k, goals[k]);
      el.querySelector('[data-value]')!.textContent = state === 'missing' ? '—' : format(k, row![k]!);
      el.querySelector('[data-result]')!.textContent = text[state];
    }
    const hr = row?.restingHr == null ? '—' : Math.round(row.restingHr) + ' bpm';
    const summary = summaries.get(key)!;
    if (get('goal-count').textContent !== summary.countText) get('goal-count').textContent = summary.countText;
    get('goal-meta').textContent = `${summary.values} · 所选日静息心率 ${hr}`;
    changed(selection);
  }

  function jumpMonth(delta: number) {
    const target = new Date(month + '-01');
    target.setUTCMonth(target.getUTCMonth() + delta + 1, 0);
    const end = target.toISOString().slice(0, 10);
    const day = Math.min(Number(selection.date.slice(-2)), target.getUTCDate());
    const date = end.slice(0, 8) + String(day).padStart(2, '0');
    select(date < first ? first : date > last ? last : date);
  }

  const step = (by: number) => select(addDaysToDateKey(selection.date, by));
  for (const key of GOAL_KEYS) {
    detail.querySelector('[data-goal="' + key + '"]')!.addEventListener('click', () => select(selection.date, key), { signal });
  }
  button('heat-previous').addEventListener('click', () => step(-1), { signal });
  button('heat-next').addEventListener('click', () => step(1), { signal });
  button('month-previous').addEventListener('click', () => jumpMonth(-1), { signal });
  button('month-next').addEventListener('click', () => jumpMonth(1), { signal });
  button('calendar-today').addEventListener('click', () => select(last), { signal });
  grid.addEventListener('click', e => {
    const date = (e.target as Element).closest('button')?.dataset.heatDate;
    if (date) select(date);
  }, { signal });
  grid.addEventListener('keydown', e => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (Object.hasOwn(moves, e.key)) step(moves[e.key]);
    else if (e.key === 'PageUp' || e.key === 'PageDown') jumpMonth(e.key === 'PageUp' ? -1 : 1);
    else if (e.key === 'Home' || e.key === 'End') select(e.key === 'Home' ? first : last);
    else return;
    e.preventDefault();
    cells.get(selection.date)?.focus();
  }, { signal });
  let swipe: Touch | undefined;
  detail.addEventListener('touchstart', e => {
    swipe = e.touches.length === 1 ? e.touches[0] : undefined;
  }, { signal, passive: true });
  detail.addEventListener('touchend', e => {
    if (!swipe) return;
    const dx = e.changedTouches[0].clientX - swipe.clientX;
    const dy = e.changedTouches[0].clientY - swipe.clientY;
    swipe = undefined;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }, { signal, passive: true });

  select(selection.date >= first && selection.date <= last ? selection.date : initial?.date ?? last);
  if (restoreFocus) cells.get(selection.date)?.focus({ preventScroll: true });
  return select;
}
