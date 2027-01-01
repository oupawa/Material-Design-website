import { addDaysToDateKey, inDateWindow, type HealthDailyPoint, type SleepNight } from './siteStatus';

export function metric(rows: HealthDailyPoint[], key: 'steps' | 'sleepMinutes' | 'exerciseMinutes') {
  const values = rows.map(d => d[key]).filter((n): n is number =>
    n != null && Number.isFinite(n) && (key === 'sleepMinutes' ? n > 0 : n >= 0));
  const days = values.length;
  const sum = days ? values.reduce((a, b) => a + b, 0) : null;
  return { days, sum, mean: sum == null ? null : Math.round(sum / days) };
}

export function series(rows: HealthDailyPoint[], today: string, count: number, key: 'steps' | 'sleepMinutes' | 'exerciseMinutes') {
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

export function summarizeSleepStages(night: SleepNight) {
  const totals = { deep: 0, light: 0, rem: 0, awake: 0 };
  for (const { stage, minutes } of night.stages) {
    if (Object.hasOwn(totals, stage) && Number.isFinite(minutes) && minutes > 0) totals[stage] += minutes;
  }
  return totals;
}

// Include nights with actual staging only. Waking minutes are outside the sleep total.
export function sleepBreakdown(nights: SleepNight[], end: string, days: 1 | 7) {
  const totals = { deep: 0, light: 0, rem: 0, awake: 0, unknown: 0 };
  let count = 0;
  let exceedsTotal = false;
  for (const night of inDateWindow(nights, end, days)) {
    const parts = summarizeSleepStages(night);
    const staged = parts.deep + parts.light + parts.rem;
    if (!staged) continue;
    totals.deep += parts.deep;
    totals.light += parts.light;
    totals.rem += parts.rem;
    totals.awake += parts.awake;
    totals.unknown += Math.max(0, night.totalMinutes - staged);
    if (staged > night.totalMinutes) exceedsTotal = true;
    count++;
  }
  const asleep = totals.deep + totals.light + totals.rem + totals.unknown;
  return { count, totals, asleep, exceedsTotal };
}
