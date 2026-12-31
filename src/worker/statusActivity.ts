import {
  endOfLocalDayMs, formatLocalDateKey,
  type PresenceSnapshot, type TopAppStat,
} from '../utils/siteStatus';

export interface ActivityDay {
  date: string;
  activeMs: number;
  apps: Array<Omit<TopAppStat, 'minutes'> & { ms: number }>;
  seeded: boolean;
  dirty: boolean;
}

// Keep the exact start private, and never join sessions across a gap or device switch.
export function foregroundStart(previous: PresenceSnapshot | null, next: PresenceSnapshot | null,
  since: number | undefined, now: number): number | undefined {
  if (!next?.online || !next.appName) return;
  if (!previous?.online || previous.expiresAt <= now || previous.device !== next.device
    || previous.appId !== next.appId || previous.appName !== next.appName) return now;
  return since ?? previous.updatedAt;
}

// Credit only a confirmed interval. A timeout breaks the chain, as does a clear.
export function recordInterval(days: ActivityDay[], previous: PresenceSnapshot | null, now: number): void {
  if (!previous?.online || !previous.appName || now >= previous.expiresAt) return;
  let from = previous.updatedAt;
  while (from < now) {
    const date = formatLocalDateKey(from);
    const to = Math.min(now, endOfLocalDayMs(from) + 1);
    let day = days.find(d => d.date === date);
    if (!day) {
      day = { date, activeMs: 0, apps: [], seeded: false, dirty: true };
      days.push(day);
    }
    day.activeMs += to - from;
    day.dirty = true;
    addApp(day, previous.appName, previous.category || 'other', to - from);
    from = to;
  }
}

function addApp(day: ActivityDay, appName: string, category: TopAppStat['category'], ms: number): void {
  const app = day.apps.find(a => a.appName === appName);
  if (app) app.ms += ms;
  else day.apps.push({ appName, category, ms });
  day.apps.sort((a, b) => b.ms - a.ms);
  day.apps.length = Math.min(day.apps.length, 128);
}

// Import legacy minutes once. Save absolute totals so retrying a D1 write is safe.
export async function flushActivity(db: D1Database, days: ActivityDay[], now: number): Promise<void> {
  for (const day of days) {
    if (!day.dirty) continue;
    if (!day.seeded) {
      const row = await db.prepare('SELECT apps_json, active_minutes FROM presence_daily_summary WHERE date = ?')
        .bind(day.date).first<{ apps_json: string; active_minutes: number }>();
      if (row) {
        const apps = JSON.parse(row.apps_json) as TopAppStat[];
        day.activeMs += row.active_minutes * 60_000;
        for (const a of apps) addApp(day, a.appName, a.category, a.minutes * 60_000);
      }
      day.seeded = true;
    }
    const top = day.apps.slice(0, 12).map(({ appName, category, ms }) => ({
      appName, category, minutes: Math.round(ms / 60_000),
    })).filter(app => app.minutes > 0);
    await db.prepare(
      'INSERT INTO presence_daily_summary (date, apps_json, active_minutes, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET apps_json = excluded.apps_json, active_minutes = excluded.active_minutes, updated_at = excluded.updated_at'
    ).bind(day.date, JSON.stringify(top), Math.round(day.activeMs / 60_000), now).run();
    day.dirty = false;
  }
}
