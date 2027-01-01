import { addDaysToDateKey, inDateWindow, type HealthDailyPoint } from './siteStatus';

// A display goal, independent of whether a watch has sent a reading.
export const STEP_GOAL = 8000;

export function metric(rows: HealthDailyPoint[], key: 'steps' | 'sleepMinutes' | 'exerciseMinutes') {
  const values = rows.map(d => d[key]).filter((n): n is number =>
    n != null && Number.isFinite(n) && (key === 'sleepMinutes' ? n > 0 : n >= 0));
  const days = values.length;
  const sum = days ? values.reduce((a, b) => a + b, 0) : null;
  return { days, sum, mean: sum == null ? null : Math.round(sum / days) };
}

export function series(rows: HealthDailyPoint[], today: string, count: number, key: 'steps' | 'sleepMinutes') {
  const byDate = new Map(rows.map(row => [row.date, row[key]]));
  return Array.from({ length: count }, (_, i) => {
    const date = addDaysToDateKey(today, i + 1 - count);
    const n = byDate.get(date);
    return { date, value: n == null || (key === 'sleepMinutes' && n <= 0) ? null : n };
  });
}

export function compareWeeks(rows: HealthDailyPoint[], today: string) {
  const current = inDateWindow(rows, today, 7);
  const previous = inDateWindow(rows, addDaysToDateKey(today, -7), 7);
  return (['steps', 'sleepMinutes', 'exerciseMinutes'] as const).map(key => {
    const a = metric(current, key);
    const b = metric(previous, key);
    return { key, current: a, previous: b, delta: a.mean == null || b.mean == null ? null : a.mean - b.mean };
  });
}
