import {
  addDaysToDateKey, endOfLocalDayMs, formatLocalDateKey, type HealthDayParts,
} from '../utils/siteStatus';

// This dedicated object serializes mobile batches. It never serves public reads.
// Persist only normalized fragments, never the source payload or device IDs.
export function healthHistory(storage: DurableObjectStorage, now: number) {
  const days = new Map<string, HealthDayParts>();
  const today = formatLocalDateKey(now);
  const from = addDaysToDateKey(today, -13);
  const known = storage.kv.get<string[]>('health:active') ?? [];
  return {
    day(date: string) {
      let parts = days.get(date);
      if (!parts) {
        parts = storage.kv.get<HealthDayParts>('day:' + date) ?? {};
        days.set(date, parts);
      }
      return parts;
    },
    async commit() {
      const kept = new Set(known);
      for (const [date, parts] of days) {
        if (date < from || date > today) continue;
        if (date !== today) delete parts.heart;
        if (!Object.keys(parts).length) {
          storage.kv.delete('day:' + date);
          kept.delete(date);
          continue;
        }
        storage.kv.put('day:' + date, parts);
        kept.add(date);
      }
      storage.kv.put('health:active', [...kept]);
      await storage.setAlarm(endOfLocalDayMs(now) + 1000);
    },
  };
}

export async function expireHealthHistory(storage: DurableObjectStorage, now: number) {
  const today = formatLocalDateKey(now);
  const from = addDaysToDateKey(today, -13);
  const dates = storage.kv.get<string[]>('health:active') ?? [];
  const kept: string[] = [];
  for (const date of dates) {
    const key = 'day:' + date;
    if (date < from) {
      storage.kv.delete(key);
      continue;
    }
    if (date < today) {
      const day = storage.kv.get<HealthDayParts>(key);
      if (day?.heart) {
        delete day.heart;
        storage.kv.put(key, day);
      }
    }
    kept.push(date);
  }
  storage.kv.put('health:active', kept);
  if (kept.length) await storage.setAlarm(endOfLocalDayMs(now) + 1000);
}
