export interface TrackStatEntry {
  id: string;
  title: string;
  artist: string;
  cover: string;
  plays: number;
  seconds: number;
  lastPlayed: number;
}

export interface PersistedMusicStats {
  version: 1;
  totalSeconds: number;
  totalPlays: number;
  daily: Record<string, number>; // YYYY-MM-DD -> seconds
  hours: number[]; // length 24, seconds per hour of day
  weekdays: number[]; // length 7 (0=Sun .. 6=Sat), seconds per weekday
  tracks: Record<string, TrackStatEntry>;
}

export interface ListeningStatsSummary {
  totalSeconds: number;
  todaySeconds: number;
  weekSeconds: number;
  monthSeconds: number;
  totalPlays: number;
  streakDays: number;
  hours: number[];
  weekdays: number[];
  topTracks: TrackStatEntry[];
  topArtists: Array<{ artist: string; plays: number; seconds: number }>;
}

const STATS_KEY = 'sonetto_music_stats_v1';

function dateKeyLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createEmptyStats(): PersistedMusicStats {
  return {
    version: 1,
    totalSeconds: 0,
    totalPlays: 0,
    daily: {},
    hours: new Array(24).fill(0),
    weekdays: new Array(7).fill(0),
    tracks: {},
  };
}

const FORBIDDEN_STAT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function loadMusicStats(): PersistedMusicStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return createEmptyStats();
    const parsed = JSON.parse(raw) as Partial<PersistedMusicStats>;
    const empty = createEmptyStats();

    const safeDaily: Record<string, number> = {};
    if (parsed.daily && typeof parsed.daily === 'object' && !Array.isArray(parsed.daily)) {
      for (const [k, v] of Object.entries(parsed.daily)) {
        if (FORBIDDEN_STAT_KEYS.has(k) || !/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
        const num = Number(v);
        if (Number.isFinite(num) && num >= 0) safeDaily[k] = Math.floor(num);
      }
    }

    const safeTracks: Record<string, TrackStatEntry> = {};
    if (parsed.tracks && typeof parsed.tracks === 'object' && !Array.isArray(parsed.tracks)) {
      for (const [k, v] of Object.entries(parsed.tracks)) {
        if (FORBIDDEN_STAT_KEYS.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
        const rec = v as Partial<TrackStatEntry>;
        const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 120) : k.slice(0, 120);
        if (!id || FORBIDDEN_STAT_KEYS.has(id)) continue;
        safeTracks[id] = {
          id,
          title: typeof rec.title === 'string' ? rec.title.slice(0, 160) : 'Unknown',
          artist: typeof rec.artist === 'string' ? rec.artist.slice(0, 120) : 'Unknown',
          cover: typeof rec.cover === 'string' ? rec.cover.slice(0, 500) : '',
          plays: Number.isFinite(Number(rec.plays)) ? Math.max(0, Math.floor(Number(rec.plays))) : 0,
          seconds: Number.isFinite(Number(rec.seconds)) ? Math.max(0, Math.floor(Number(rec.seconds))) : 0,
          lastPlayed: Number.isFinite(Number(rec.lastPlayed)) ? Math.max(0, Math.floor(Number(rec.lastPlayed))) : 0,
        };
      }
    }

    return {
      version: 1,
      totalSeconds: Number.isFinite(parsed.totalSeconds) ? Math.max(0, Number(parsed.totalSeconds)) : 0,
      totalPlays: Number.isFinite(parsed.totalPlays) ? Math.max(0, Math.floor(Number(parsed.totalPlays))) : 0,
      daily: safeDaily,
      hours: Array.isArray(parsed.hours) && parsed.hours.length === 24 ? parsed.hours.map((v) => Math.max(0, Number(v) || 0)) : empty.hours,
      weekdays:
        Array.isArray(parsed.weekdays) && parsed.weekdays.length === 7
          ? parsed.weekdays.map((v) => Math.max(0, Number(v) || 0))
          : empty.weekdays,
      tracks: safeTracks,
    };
  } catch {
    return createEmptyStats();
  }
}

function saveMusicStats(stats: PersistedMusicStats): void {
  try {
    // Keep daily map bounded to recent 180 days & top 120 tracks
    const dailyEntries = Object.entries(stats.daily)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 180);
    const trackEntries = Object.values(stats.tracks)
      .sort((a, b) => b.seconds - a.seconds || b.lastPlayed - a.lastPlayed)
      .slice(0, 120);
    const pruned: PersistedMusicStats = {
      ...stats,
      daily: Object.fromEntries(dailyEntries),
      tracks: Object.fromEntries(trackEntries.map((t) => [t.id, t])),
    };
    localStorage.setItem(STATS_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordTrackPlay(track: { id: string; title: string; artist: string; cover: string }): void {
  if (!track.id) return;
  const stats = loadMusicStats();
  stats.totalPlays += 1;
  const key = track.id;
  const existing = stats.tracks[key];
  stats.tracks[key] = {
    id: key,
    title: track.title,
    artist: track.artist,
    cover: track.cover,
    plays: (existing?.plays || 0) + 1,
    seconds: existing?.seconds || 0,
    lastPlayed: Date.now(),
  };
  saveMusicStats(stats);
}

export function recordListeningSeconds(
  track: { id: string; title: string; artist: string; cover: string },
  deltaSeconds: number
): void {
  if (!track.id || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return;
  const add = Math.min(30, Math.round(deltaSeconds));
  if (add <= 0) return;

  const now = new Date();
  const dk = dateKeyLocal(now);
  const stats = loadMusicStats();
  stats.totalSeconds += add;
  stats.daily[dk] = (stats.daily[dk] || 0) + add;
  stats.hours[now.getHours()] = (stats.hours[now.getHours()] || 0) + add;
  stats.weekdays[now.getDay()] = (stats.weekdays[now.getDay()] || 0) + add;

  const existing = stats.tracks[track.id];
  stats.tracks[track.id] = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    cover: track.cover,
    plays: Math.max(1, existing?.plays || 1),
    seconds: (existing?.seconds || 0) + add,
    lastPlayed: Date.now(),
  };
  saveMusicStats(stats);
}

export function getListeningStatsSummary(): ListeningStatsSummary {
  const stats = loadMusicStats();
  const now = new Date();
  const todayKey = dateKeyLocal(now);
  const todaySeconds = stats.daily[todayKey] || 0;

  let weekSeconds = 0;
  let monthSeconds = 0;
  for (let i = 0; i < 30; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const sec = stats.daily[dateKeyLocal(d)] || 0;
    monthSeconds += sec;
    if (i < 7) weekSeconds += sec;
  }

  // Consecutive listening streak (allows today or yesterday as start)
  let streakDays = 0;
  const cursor = new Date(now);
  if ((stats.daily[dateKeyLocal(cursor)] || 0) < 10) {
    cursor.setDate(cursor.getDate() - 1);
  }
  for (let i = 0; i < 365; i++) {
    const sec = stats.daily[dateKeyLocal(cursor)] || 0;
    if (sec >= 10) {
      streakDays += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  const allTracks = Object.values(stats.tracks);
  const topTracks = [...allTracks]
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, 6);

  const artistMap = new Map<string, { artist: string; plays: number; seconds: number }>();
  for (const t of allTracks) {
    const artist = (t.artist || 'Unknown').trim();
    const cur = artistMap.get(artist) || { artist, plays: 0, seconds: 0 };
    cur.plays += t.plays;
    cur.seconds += t.seconds;
    artistMap.set(artist, cur);
  }
  const topArtists = Array.from(artistMap.values())
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, 5);

  return {
    totalSeconds: stats.totalSeconds,
    todaySeconds,
    weekSeconds,
    monthSeconds,
    totalPlays: stats.totalPlays,
    streakDays,
    hours: stats.hours,
    weekdays: stats.weekdays,
    topTracks,
    topArtists,
  };
}

export function clearListeningStats(): void {
  try {
    localStorage.removeItem(STATS_KEY);
  } catch {}
}

export function formatDurationZh(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h} 小时 ${remM} 分` : `${h} 小时`;
}
