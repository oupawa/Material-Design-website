import { endOfLocalDayMs, formatLocalDateKey, STATUS_CATEGORY_META,
  type ActivitySpan, type PresenceSnapshot, type StatusAppCategory } from '../utils/siteStatus';

const MINUTE = 60_000;
const BIN = 5 * MINUTE;
type Bucket = Partial<Record<StatusAppCategory, number>>;
export interface TimelineDay {
  date: string;
  since: number;
  buckets: Record<number, Bucket>;
}

// Store at most 288 category buckets for the current UTC+8 day. No titles, names or positions.
export function recordTimeline(day: TimelineDay | undefined, since: number | null, previous: PresenceSnapshot | null,
  now: number): TimelineDay | undefined {
  if (since == null) return;
  const date = formatLocalDateKey(now);
  if (day?.date !== date || day.since !== since) day = { date, since, buckets: {} };
  if (!previous?.online || !previous.appName || previous.expiresAt <= now || previous.updatedAt < since) return day;
  const start = endOfLocalDayMs(now) + 1 - 86_400_000;
  const category = previous.category && Object.hasOwn(STATUS_CATEGORY_META, previous.category) ? previous.category : 'other';
  let from = Math.max(start, previous.updatedAt);
  while (from < now) {
    const index = Math.floor((from - start) / BIN);
    const until = Math.min(now, start + (index + 1) * BIN);
    const bucket = day.buckets[index] ??= {};
    bucket[category] = (bucket[category] ?? 0) + until - from;
    from = until;
  }
  return day;
}

export function visibleSpans(day: TimelineDay | undefined, since: number, delay: number, now: number): ActivitySpan[] {
  const spans: ActivitySpan[] = [];
  if (!day || day.since !== since || day.date !== formatLocalDateKey(now)) return spans;
  const start = endOfLocalDayMs(now) + 1 - 86_400_000;
  const count = Math.floor((now - start - delay * MINUTE) / BIN);
  for (let i = 0; i < count; i++) {
    const bucket = day.buckets[i];
    if (!bucket) continue;
    const [key, duration] = Object.entries(bucket).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!key || !Object.hasOwn(STATUS_CATEGORY_META, key) || duration < MINUTE) continue;
    const category = key as StatusAppCategory;
    const prev = spans.at(-1);
    if (prev?.category === category && prev.end === i * 5) prev.end += 5;
    else spans.push({ start: i * 5, end: (i + 1) * 5, category });
  }
  return spans;
}
