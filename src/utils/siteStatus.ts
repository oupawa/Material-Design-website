import type { HealthGoals } from './statusGoals';

export const STATUS_SECTIONS = ['now', 'notice', 'place', 'health', 'receipt'] as const;
export type StatusSection = (typeof STATUS_SECTIONS)[number];

export const PRESENCE_TTL_MS = 120_000;
export const MAX_NOTICE_CHARS = 60;
export const MAX_PRESENCE_BYTES = 16 * 1024;
export const MAX_PLACE_BYTES = 4 * 1024;
export const MAX_HEALTH_BYTES = 1024 * 1024;
export const DEFAULT_STATUS_TZ_OFFSET_MIN = 480; // UTC+8 (Asia/Shanghai)

export type StatusAppCategory = 'coding' | 'browser' | 'music' | 'creative' | 'chat' | 'game' | 'writing' | 'system' | 'other';

export interface StatusMediaState {
  title: string;
  artist?: string;
  playing: boolean;
}

export interface StatusSystemLoad {
  cpuPercent: number;
  memoryPercent: number;
  memoryUsedGb?: number;
  memoryTotalGb?: number;
  gpuPercent?: number;
  gpuMemoryUsedGb?: number;
  gpuMemoryTotalGb?: number;
  gpuTempC?: number;
  gpuName?: string;
  uptimeMinutes?: number;
  batteryPercent?: number;
  batteryCharging?: boolean;
  osName?: string;
}

export interface StatusRunningApp {
  appId?: string;
  appName: string;
  category: StatusAppCategory;
}

export interface PresenceSnapshot {
  sequence: number;
  /** Whole minutes confirmed by consecutive heartbeats for the same visible app. */
  foregroundMinutes?: number;
  online: boolean;
  appId?: string;
  appName?: string;
  category?: StatusAppCategory;
  device?: string;
  runningApps?: StatusRunningApp[];
  media?: StatusMediaState | null;
  load?: StatusSystemLoad | null;
  updatedAt: number;
  expiresAt: number;
}

export interface NoticeState {
  text: string;
  untilMs: number | null;
  updatedAt: number;
}

export interface PlaceState {
  latCell: number;
  lonCell: number;
  city: string;
  region: string;
  /** Public expiration is rounded down to the hour. Exact update time is admin-only. */
  expiresAt?: number;
  updatedAt?: number;
}

export type SleepStageKind = 'deep' | 'light' | 'rem' | 'awake';

export interface SleepStageSpan {
  stage: SleepStageKind;
  minutes: number;
}

export interface SleepNight {
  date: string;
  totalMinutes: number;
  stages: SleepStageSpan[];
}

export interface HealthDailyPoint {
  date: string;
  steps: number | null;
  sleepMinutes: number | null;
  exerciseMinutes: number | null;
  restingHr: number | null;
}

export interface HeartRateBucket {
  bucketStart: number;
  date: string;
  avgBpm: number;
  minBpm: number;
  maxBpm: number;
}

export interface TopAppStat {
  appName: string;
  category: StatusAppCategory;
  minutes: number;
}

export interface StatusSummaryPayload {
  serverNow: number;
  presence: { appName: string; expiresAt: number; title?: string } | null;
  notice: { text: string; untilMs: number | null } | null;
}

export function inDateWindow<T extends { date: string }>(rows: T[], today: string, days: number): T[] {
  const first = addDaysToDateKey(today, 1 - days);
  return rows.filter(row => row.date >= first && row.date <= today);
}

export interface ActivitySpan {
  /** Start inclusive, end exclusive. Minutes since UTC+8 midnight in five-minute blocks. */
  start: number;
  end: number;
  category: StatusAppCategory;
}

export interface StatusOverviewPayload {
  timeline?: { delay: number; spans: ActivitySpan[] };
  ok: true;
  configured: boolean;
  serverNow: number;
  hidden: StatusSection[];
  presence: PresenceSnapshot | null;
  notice: NoticeState | null;
  place: PlaceState | null;
  healthToday: HealthDailyPoint | null;
  topAppsToday: TopAppStat[] | null;
  activeMinutesToday?: number | null;
  hasAnyHealth: boolean;
}

export interface HealthRecords {
  bestSteps: number | null;
  bestExercise: number | null;
  streakDays: number;
  streakEnd: string;
  monthSteps: number | null;
  monthExercise: number | null;
  monthDays: number;
}

export interface StatusHealthPayload {
  goals?: HealthGoals;
  records?: HealthRecords;
  ok: true;
  configured: boolean;
  hidden: boolean;
  days: number;
  today: string;
  daily: HealthDailyPoint[];
  sleepNights: SleepNight[];
  heartRateToday: HeartRateBucket[];
}

export interface ActivityRollup {
  activeMinutes: number;
  topApp: { name: string; minutes: number } | null;
}

export interface ReceiptActivity {
  today: string;
  week: ActivityRollup;
  month: ActivityRollup;
}

export interface StatusMapPayload {
  ok: true;
  latCell: number;
  lonCell: number;
  source: 'openfreemap' | 'fallback';
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  radiusPx: number;
  water: string[];
  parks: string[];
  waterways: string[];
  roads: string[];
  labels: Array<{ name: string; x: number; y: number }>;
}

export interface StatusAdminPayload {
  goals?: HealthGoals;
  serverNow: number;
  paused: StatusSection[];
  stealth: boolean;
  timelineDelay: number | null;
  ok: true;
  dbConfigured: boolean;
  doConfigured: boolean;
  tokenConfigured: boolean;
  notice: NoticeState | null;
  place: PlaceState | null;
  presence: PresenceSnapshot | null;
  hidden: StatusSection[];
  meta: {
    lastPresenceAt: number | null;
    lastHealthAt: number | null;
    lastPlaceAt: number | null;
  };
}

export interface StatusAppMeta {
  name: string;
  category: StatusAppCategory;
  icon: string;
}

export const STATUS_CATEGORY_META: Record<StatusAppCategory, { label: string; icon: string }> = {
  coding: { label: '编程开发', icon: 'code' },
  browser: { label: '浏览网页', icon: 'globe' },
  music: { label: '聆听音乐', icon: 'music_note' },
  creative: { label: '影音创作', icon: 'palette' },
  chat: { label: '聊天交流', icon: 'forum' },
  game: { label: '游戏放松', icon: 'bolt' },
  writing: { label: '写作笔记', icon: 'book' },
  system: { label: '系统工具', icon: 'inventory' },
  other: { label: '日常使用', icon: 'devices' },
};

export const STATUS_APP_CATALOG: Record<string, StatusAppMeta> = {
  antigravity: { name: 'Antigravity', category: 'coding', icon: 'auto_awesome' },
  codex: { name: 'Codex', category: 'coding', icon: 'code' },
  code: { name: 'VS Code', category: 'coding', icon: 'code' },
  cursor: { name: 'Cursor', category: 'coding', icon: 'code' },
  windsurf: { name: 'Windsurf', category: 'coding', icon: 'code' },
  githubdesktop: { name: 'GitHub Desktop', category: 'coding', icon: 'github' },
  webstorm: { name: 'WebStorm', category: 'coding', icon: 'code' },
  idea: { name: 'IntelliJ IDEA', category: 'coding', icon: 'code' },
  pycharm: { name: 'PyCharm', category: 'coding', icon: 'code' },
  zed: { name: 'Zed', category: 'coding', icon: 'code' },
  terminal: { name: 'Windows Terminal', category: 'coding', icon: 'code' },
  powershell: { name: 'PowerShell', category: 'coding', icon: 'code' },
  chrome: { name: 'Chrome', category: 'browser', icon: 'globe' },
  edge: { name: 'Edge', category: 'browser', icon: 'globe' },
  firefox: { name: 'Firefox', category: 'browser', icon: 'globe' },
  arc: { name: 'Arc', category: 'browser', icon: 'globe' },
  cloudmusic: { name: '网易云音乐', category: 'music', icon: 'music_note' },
  qqmusic: { name: 'QQ 音乐', category: 'music', icon: 'music_note' },
  spotify: { name: 'Spotify', category: 'music', icon: 'music_note' },
  blender: { name: 'Blender', category: 'creative', icon: 'auto_awesome' },
  photoshop: { name: 'Photoshop', category: 'creative', icon: 'palette' },
  figma: { name: 'Figma', category: 'creative', icon: 'palette' },
  jianying: { name: '剪映', category: 'creative', icon: 'movie' },
  bilibili: { name: '哔哩哔哩', category: 'creative', icon: 'bilibili' },
  potplayer: { name: 'PotPlayer', category: 'creative', icon: 'movie' },
  vlc: { name: 'VLC', category: 'creative', icon: 'movie' },
  obsidian: { name: 'Obsidian', category: 'writing', icon: 'book' },
  notion: { name: 'Notion', category: 'writing', icon: 'article' },
  typora: { name: 'Typora', category: 'writing', icon: 'edit' },
  wps: { name: 'WPS Office', category: 'writing', icon: 'article' },
  word: { name: 'Word', category: 'writing', icon: 'article' },
  chatgpt: { name: 'ChatGPT', category: 'writing', icon: 'auto_awesome' },
  claude: { name: 'Claude', category: 'writing', icon: 'auto_awesome' },
  discord: { name: 'Discord', category: 'chat', icon: 'forum' },
  telegram: { name: 'Telegram', category: 'chat', icon: 'send' },
  wechat: { name: '微信', category: 'chat', icon: 'forum' },
  qq: { name: 'QQ', category: 'chat', icon: 'forum' },
  steam: { name: 'Steam', category: 'game', icon: 'bolt' },
  reverse1999: { name: '重返未来：1999', category: 'game', icon: 'auto_awesome' },
  genshin: { name: '原神', category: 'game', icon: 'auto_awesome' },
  starrail: { name: '崩坏：星穹铁道', category: 'game', icon: 'auto_awesome' },
  explorer: { name: '文件资源管理器', category: 'system', icon: 'inventory' },
  moonlight: { name: 'Moonlight', category: 'system', icon: 'devices' },
};

const VALID_CATEGORIES = new Set<StatusAppCategory>([
  'coding', 'browser', 'music', 'creative', 'chat', 'game', 'writing', 'system', 'other',
]);

export const VALID_SECTION_SET = new Set<string>(STATUS_SECTIONS);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** Quantizes a latitude/longitude to a fixed 0.1 degree grid (~11 km lat / ~7-10 km lon). */
export function quantizeCoord(val: number): number {
  return Math.round(val * 10) / 10;
}

export function isValidLatLon(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

export function formatLocalDateKey(tsMs: number, tzOffsetMinutes = DEFAULT_STATUS_TZ_OFFSET_MIN): string {
  const shifted = new Date(tsMs + tzOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function isValidDateKey(val: unknown): val is string {
  if (typeof val !== 'string' || !DATE_KEY_RE.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function endOfLocalDayMs(nowMs: number, tzOffsetMinutes = DEFAULT_STATUS_TZ_OFFSET_MIN): number {
  const shiftedMs = nowMs + tzOffsetMinutes * 60_000;
  const dayMs = 86_400_000;
  const endShifted = (Math.floor(shiftedMs / dayMs) + 1) * dayMs - 1;
  return endShifted - tzOffsetMinutes * 60_000;
}

export interface ParsedPresenceIngest {
  sequence: number;
  clear: boolean;
  snapshot: PresenceSnapshot;
}

export function sanitizePresencePayload(raw: unknown, nowMs: number): { ok: true; value: ParsedPresenceIngest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid JSON payload' };
  }
  const obj = raw as Record<string, unknown>;
  const rawSeq = Number(obj.sequence);
  if (!Number.isSafeInteger(rawSeq) || rawSeq < 1) {
    return { ok: false, error: 'sequence must be a positive integer' };
  }

  const clear = obj.clear === true || obj.online === false;
  if (clear) {
    return {
      ok: true,
      value: {
        sequence: rawSeq,
        clear: true,
        snapshot: {
          sequence: rawSeq,
          online: false,
          media: null,
          load: null,
          updatedAt: nowMs,
          expiresAt: nowMs,
        },
      },
    };
  }

  // Strictly ignore any windowTitle / title / url / path fields so sensitive data is never stored.
  const rawAppId = cleanText(obj.appId, 40).toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const catalogHit = rawAppId ? STATUS_APP_CATALOG[rawAppId] : undefined;
  const appName = cleanText(obj.appName, 40) || catalogHit?.name || (rawAppId ? rawAppId : '');
  const rawCat = typeof obj.category === 'string' ? obj.category.trim().toLowerCase() : '';
  const category: StatusAppCategory = VALID_CATEGORIES.has(rawCat as StatusAppCategory)
    ? (rawCat as StatusAppCategory)
    : catalogHit?.category || 'other';
  const device = cleanText(obj.device, 32) || 'Windows';

  let media: StatusMediaState | null = null;
  if (obj.media && typeof obj.media === 'object' && !Array.isArray(obj.media)) {
    const m = obj.media as Record<string, unknown>;
    const title = cleanText(m.title, 80);
    if (title) {
      media = {
        title,
        artist: cleanText(m.artist, 60) || undefined,
        playing: m.playing !== false,
      };
    }
  }

  let load: StatusSystemLoad | null = null;
  if (obj.load && typeof obj.load === 'object' && !Array.isArray(obj.load)) {
    const l = obj.load as Record<string, unknown>;
    const cpu = Number(l.cpuPercent);
    const mem = Number(l.memoryPercent);
    if (Number.isFinite(cpu) || Number.isFinite(mem)) {
      const uptime = Number(l.uptimeMinutes);
      const batPct = Number(l.batteryPercent);
      const osName = cleanText(l.osName, 24);
      const gpuPct = Number(l.gpuPercent);
      const gpuMemUsed = Number(l.gpuMemoryUsedGb);
      const gpuMemTotal = Number(l.gpuMemoryTotalGb);
      const gpuTemp = Number(l.gpuTempC);
      const gpuName = cleanText(l.gpuName, 40);
      load = {
        cpuPercent: Number.isFinite(cpu) ? Math.max(0, Math.min(100, Math.round(cpu * 10) / 10)) : 0,
        memoryPercent: Number.isFinite(mem) ? Math.max(0, Math.min(100, Math.round(mem * 10) / 10)) : 0,
        memoryUsedGb: Number.isFinite(Number(l.memoryUsedGb)) && Number(l.memoryUsedGb) >= 0
          ? Math.round(Number(l.memoryUsedGb) * 10) / 10
          : undefined,
        memoryTotalGb: Number.isFinite(Number(l.memoryTotalGb)) && Number(l.memoryTotalGb) > 0
          ? Math.round(Number(l.memoryTotalGb) * 10) / 10
          : undefined,
        gpuPercent: l.gpuPercent !== undefined && l.gpuPercent !== null && Number.isFinite(gpuPct)
          ? Math.max(0, Math.min(100, Math.round(gpuPct * 10) / 10))
          : undefined,
        gpuMemoryUsedGb: l.gpuMemoryUsedGb !== undefined && l.gpuMemoryUsedGb !== null && Number.isFinite(gpuMemUsed) && gpuMemUsed >= 0
          ? Math.round(gpuMemUsed * 10) / 10
          : undefined,
        gpuMemoryTotalGb: l.gpuMemoryTotalGb !== undefined && l.gpuMemoryTotalGb !== null && Number.isFinite(gpuMemTotal) && gpuMemTotal > 0
          ? Math.round(gpuMemTotal * 10) / 10
          : undefined,
        gpuTempC: l.gpuTempC !== undefined && l.gpuTempC !== null && Number.isFinite(gpuTemp) && gpuTemp >= 0 && gpuTemp <= 125
          ? Math.round(gpuTemp)
          : undefined,
        gpuName: gpuName || undefined,
        uptimeMinutes: Number.isFinite(uptime) && uptime > 0 && uptime <= 525_600 ? Math.round(uptime) : undefined,
        batteryPercent: Number.isFinite(batPct) && batPct >= 0 && batPct <= 100 ? Math.round(batPct) : undefined,
        batteryCharging: typeof l.batteryCharging === 'boolean' ? l.batteryCharging : undefined,
        osName: osName || undefined,
      };
    }
  }

  const rawRunning = Array.isArray(obj.runningApps)
    ? obj.runningApps
    : obj.runningApps && typeof obj.runningApps === 'object'
      ? [obj.runningApps]
      : [];
  const runningApps: StatusRunningApp[] = [];
  const seenRunning = new Set<string>();
  if (rawAppId) seenRunning.add(`id:${rawAppId}`);
  if (appName) seenRunning.add(`name:${appName.toLowerCase()}`);
  for (const item of rawRunning.slice(0, 12)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const rId = cleanText(r.appId, 40).toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const rHit = rId ? STATUS_APP_CATALOG[rId] : undefined;
    const rName = cleanText(r.appName, 36) || rHit?.name || '';
    if (!rName) continue;
    const idKey = rId ? `id:${rId}` : '';
    const nameKey = `name:${rName.toLowerCase()}`;
    if ((idKey && seenRunning.has(idKey)) || seenRunning.has(nameKey)) continue;
    if (idKey) seenRunning.add(idKey);
    seenRunning.add(nameKey);
    const rRawCat = typeof r.category === 'string' ? r.category.trim().toLowerCase() : '';
    const rCat: StatusAppCategory = VALID_CATEGORIES.has(rRawCat as StatusAppCategory)
      ? (rRawCat as StatusAppCategory)
      : rHit?.category || 'other';
    runningApps.push({
      ...(rId ? { appId: rId } : {}),
      appName: rName,
      category: rCat,
    });
    if (runningApps.length >= 10) break;
  }

  return {
    ok: true,
    value: {
      sequence: rawSeq,
      clear: false,
      snapshot: {
        sequence: rawSeq,
        online: true,
        appId: rawAppId || undefined,
        appName: appName || undefined,
        category,
        device,
        ...(runningApps.length > 0 ? { runningApps } : {}),
        media,
        load,
        updatedAt: nowMs,
        expiresAt: nowMs + PRESENCE_TTL_MS,
      },
    },
  };
}

export function sanitizePlacePayload(raw: unknown): { ok: true; value: { latCell: number; lonCell: number; city: string; region: string } } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid JSON payload' };
  }
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj.latitude ?? obj.lat);
  const lon = Number(obj.longitude ?? obj.lon ?? obj.lng);
  if (!isValidLatLon(lat, lon)) {
    return { ok: false, error: 'Valid latitude and longitude are required' };
  }
  return {
    ok: true,
    value: {
      latCell: quantizeCoord(lat),
      lonCell: quantizeCoord(lon),
      city: cleanText(obj.city, 40),
      region: cleanText(obj.region ?? obj.country, 40),
    },
  };
}

const VALID_SLEEP_STAGES = new Set<SleepStageKind>(['deep', 'light', 'rem', 'awake']);

function mapHcSleepStage(stageRaw: unknown): SleepStageKind | null {
  if (typeof stageRaw === 'string') {
    const s = stageRaw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (s === 'deep' || s === 'stage_type_deep' || s === '5') return 'deep';
    if (s === 'rem' || s === 'stage_type_rem' || s === '6') return 'rem';
    if (
      s === 'light' ||
      s === 'core' ||
      s === 'stage_type_light' ||
      s === '4' ||
      s === 'sleeping' ||
      s === 'stage_type_sleeping' ||
      s === '2'
    ) {
      return 'light';
    }
    if (
      s === 'awake' ||
      s === 'stage_type_awake' ||
      s === '1' ||
      s === 'out_of_bed' ||
      s === 'stage_type_out_of_bed' ||
      s === '3' ||
      s === 'awake_in_bed' ||
      s === 'stage_type_awake_in_bed' ||
      s === '7'
    ) {
      return 'awake';
    }
  } else if (typeof stageRaw === 'number') {
    if (stageRaw === 5) return 'deep';
    if (stageRaw === 6) return 'rem';
    if (stageRaw === 4 || stageRaw === 2) return 'light';
    if (stageRaw === 1 || stageRaw === 3 || stageRaw === 7) return 'awake';
  }
  return null;
}

export interface ParsedSleepSession {
  order: number;
  recordId: string;
  spanStart: number | null;
  spanEnd: number | null;
  asleepMinutes: number;
  stages: SleepStageSpan[];
}

type IntervalCounts = Map<number, { end: number; count: number }>;
export interface HealthDayParts {
  stepsComplete?: boolean;
  sleepComplete?: boolean;
  exerciseComplete?: boolean;
  steps?: IntervalCounts;
  exercise?: IntervalCounts;
  sleep?: ParsedSleepSession[];
  heart?: Map<number, HeartAggregate>;
}
interface HeartAggregate {
  date: string;
  sum: number;
  count: number;
  min: number;
  max: number;
  seen: Set<number>;
  complete?: boolean;
}
export interface HealthHistory {
  day: (date: string) => HealthDayParts;
}

function totalIntervals(parts: IntervalCounts, max: number): number {
  // One source may resend an interval or expand a running total from midnight.
  // Prefer the wider interval; never add overlapping counts together.
  let sum = 0;
  let until = -Infinity;
  for (const [start, value] of [...parts].sort((a, b) => a[0] - b[0])) {
    if (start < until) continue;
    until = value.end;
    sum += value.count;
  }
  return Math.min(max, sum);
}

function rememberInterval(parts: IntervalCounts, start: number, end: number | null, count: number) {
  const prev = parts.get(start);
  const until = end && end > start ? end : start + 1;
  if (!prev || prev.end <= until) parts.set(start, { end: until, count });
}

export interface NormalizedHealthIngest {
  daily: HealthDailyPoint[];
  sleepNights: SleepNight[];
  heartRateBuckets: HeartRateBucket[];
  incrementalStepsDates?: string[];
  ignored?: boolean;
}

function clampNullableInt(val: unknown, min: number, max: number): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampNullableNum(val: unknown, min: number, max: number): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10));
}

function parseDurationSecondsToMinutes(raw: unknown, maxMin: number): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  return Math.max(1, Math.min(maxMin, Math.round(sec / 60)));
}

function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum)) return asNum < 1e12 ? Math.round(asNum * 1000) : Math.round(asNum);
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Accepts:
 * 1) Compact schema: { daily: [...], sleepNights: [...], heartRate: [...] }
 * 2) HC Webhook (`mcnaveen/health-connect-webhook`) JSON payloads:
 *    { timestamp, app_version, steps, sleep: [{ session_end_time, duration_seconds, stages }], heart_rate: [{ time, avg, min, max, bpm }], resting_heart_rate, exercise }
 * 3) AndroidX / TaskerHealthConnect raw Health Connect payloads (snake_case & camelCase, optional `records`/`data` wrapper).
 */
export function sanitizeHealthPayload(raw: unknown, nowMs: number, tzOffsetMinutes = DEFAULT_STATUS_TZ_OFFSET_MIN, history?: HealthHistory): { ok: true; value: NormalizedHealthIngest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid JSON payload' };
  }
  const root = raw as Record<string, unknown>;
  const nestedWrapper =
    root.records && typeof root.records === 'object' && !Array.isArray(root.records)
      ? (root.records as Record<string, unknown>)
      : root.data && typeof root.data === 'object' && !Array.isArray(root.data)
        ? (root.data as Record<string, unknown>)
        : null;
  const obj: Record<string, unknown> = nestedWrapper ? { ...nestedWrapper, ...root } : root;

  const dailyMap = new Map<string, HealthDailyPoint>();
  const sleepMap = new Map<string, SleepNight>();
  const incrementalStepsSet = new Set<string>();
  const hrBucketMap = new Map<number, HeartAggregate>();
  const partsMap = new Map<string, HealthDayParts>();
  const parts = (date: string) => {
    if (!partsMap.has(date)) partsMap.set(date, history?.day(date) ?? {});
    return partsMap.get(date)!;
  };

  const touchDaily = (date: string): HealthDailyPoint => {
    let entry = dailyMap.get(date);
    if (!entry) {
      entry = { date, steps: null, sleepMinutes: null, exerciseMinutes: null, restingHr: null };
      dailyMap.set(date, entry);
    }
    return entry;
  };

  // 1. Compact `daily` array
  if (Array.isArray(obj.daily)) {
    for (const item of obj.daily.slice(0, 400)) {
      if (!item || typeof item !== 'object') continue;
      const d = item as Record<string, unknown>;
      if (!isValidDateKey(d.date)) continue;
      const entry = touchDaily(d.date);
      const steps = clampNullableInt(d.steps, 0, 250_000);
      const sleepMinutes = clampNullableInt(d.sleepMinutes ?? d.sleep_minutes, 0, 1440);
      const exerciseMinutes = clampNullableInt(d.exerciseMinutes ?? d.exercise_minutes, 0, 1440);
      const restingHr = clampNullableNum(d.restingHr ?? d.resting_hr, 25, 220);
      if (steps !== null) entry.steps = steps;
      if (sleepMinutes !== null) entry.sleepMinutes = sleepMinutes;
      if (exerciseMinutes !== null) entry.exerciseMinutes = exerciseMinutes;
      if (restingHr !== null) entry.restingHr = restingHr;
    }
  }

  // 2. Single-day shorthand (`{ date, steps, sleepMinutes, exerciseMinutes, restingHr }`)
  if (obj.steps !== undefined && !Array.isArray(obj.steps)) {
    const dk = isValidDateKey(obj.date) ? obj.date : formatLocalDateKey(nowMs, tzOffsetMinutes);
    const entry = touchDaily(dk);
    const s = clampNullableInt(obj.steps, 0, 250_000);
    if (s !== null) entry.steps = s;
    const sl = clampNullableInt(obj.sleepMinutes ?? obj.sleep_minutes, 0, 1440);
    if (sl !== null) entry.sleepMinutes = sl;
    const ex = clampNullableInt(obj.exerciseMinutes ?? obj.exercise_minutes, 0, 1440);
    if (ex !== null) entry.exerciseMinutes = ex;
    const rhr = clampNullableNum(obj.restingHr ?? obj.resting_hr, 25, 220);
    if (rhr !== null) entry.restingHr = rhr;
  }

  // 3. Health Connect webhook `steps` records array
  if (Array.isArray(obj.steps)) {
    const touched = new Set<string>();
    for (const item of obj.steps.slice(0, 5000)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const count = clampNullableInt(r.count ?? r.value, 0, 250_000);
      const startTs = parseTimestampMs(r.start_time ?? r.startTime);
      const endTs = parseTimestampMs(r.end_time ?? r.endTime);
      const ts = startTs ?? endTs ?? parseTimestampMs(r.time);
      if (count === null || ts === null) continue;
      const dk = formatLocalDateKey(ts, tzOffsetMinutes);
      const entry = touchDaily(dk);
      const fullDay = startTs !== null && endTs !== null &&
        startTs === endOfLocalDayMs(startTs, tzOffsetMinutes) + 1 - 86_400_000 &&
        Math.abs(endTs - startTs - 86_400_000) <= 1000;
      if (fullDay) {
        entry.steps = count;
      } else {
        if (parts(dk).stepsComplete) continue;
        const ranges = parts(dk).steps ??= new Map();
        rememberInterval(ranges, ts, endTs, count);
        touched.add(dk);
      }
    }
    for (const date of touched) {
      const entry = touchDaily(date);
      if (entry.steps !== null) continue;
      entry.steps = totalIntervals(parts(date).steps!, 250_000);
      incrementalStepsSet.add(date);
    }
  }

  // 4. Compact `sleepNights` array
  const rawSleepNights = Array.isArray(obj.sleepNights)
    ? obj.sleepNights
    : Array.isArray(obj.sleep_nights)
      ? obj.sleep_nights
      : [];
  for (const item of rawSleepNights.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (!isValidDateKey(s.date) || !Array.isArray(s.stages)) continue;
    const stages: SleepStageSpan[] = [];
    for (const sp of s.stages.slice(0, 240)) {
      if (!sp || typeof sp !== 'object') continue;
      const rec = sp as Record<string, unknown>;
      const kind = VALID_SLEEP_STAGES.has(rec.stage as SleepStageKind)
        ? (rec.stage as SleepStageKind)
        : mapHcSleepStage(rec.stage);
      const minutes = clampNullableInt(rec.minutes, 1, 720);
      if (!kind || minutes === null) continue;
      stages.push({ stage: kind, minutes });
    }
    if (!stages.length) continue;
    const asleepTotal = stages.filter((x) => x.stage !== 'awake').reduce((a, b) => a + b.minutes, 0);
    const totalMinutes = clampNullableInt(s.totalMinutes ?? s.total_minutes, 1, 1440) ?? Math.max(1, asleepTotal);
    sleepMap.set(s.date, { date: s.date, totalMinutes, stages });
    const d = touchDaily(s.date);
    if (d.sleepMinutes === null) d.sleepMinutes = asleepTotal;
  }

  // 5. Health Connect webhook `sleep_sessions` / `sleepSessions` / `sleep` array
  // Deduplicate overlapping multi-app writes, then chronologically merge split segments of the same night
  // (e.g. Nothing X / CMF Watch Pro 2 splitting a night across a brief awakening) so sleepNights matches daily.sleepMinutes.
  const rawSleepSessions = Array.isArray(obj.sleep_sessions)
    ? obj.sleep_sessions
    : Array.isArray(obj.sleepSessions)
      ? obj.sleepSessions
      : Array.isArray(obj.sleep)
        ? obj.sleep
        : [];
  const sessionsByDate = new Map<string, ParsedSleepSession[]>();
  for (let idx = 0; idx < Math.min(rawSleepSessions.length, 200); idx++) {
    const sess = rawSleepSessions[idx];
    if (!sess || typeof sess !== 'object') continue;
    const s = sess as Record<string, unknown>;
    const endTs = parseTimestampMs(s.session_end_time ?? s.sessionEndTime ?? s.end_time ?? s.endTime);
    const startTs = parseTimestampMs(s.start_time ?? s.startTime);
    const durationMin = parseDurationSecondsToMinutes(s.duration_seconds ?? s.durationSeconds, 1440);
    const metaObj = s.metadata && typeof s.metadata === 'object' && !Array.isArray(s.metadata)
      ? (s.metadata as Record<string, unknown>)
      : null;
    const recordId = metaObj ? cleanText(metaObj.id, 120) : '';

    const stages: SleepStageSpan[] = [];
    let earliestStageStart: number | null = null;
    let latestStageEnd: number | null = null;
    if (Array.isArray(s.stages)) {
      for (const st of s.stages.slice(0, 240)) {
        if (!st || typeof st !== 'object') continue;
        const stObj = st as Record<string, unknown>;
        const kind = mapHcSleepStage(stObj.stage);
        const stStart = parseTimestampMs(stObj.start_time ?? stObj.startTime);
        const stEnd = parseTimestampMs(stObj.end_time ?? stObj.endTime);
        if (stStart !== null && (earliestStageStart === null || stStart < earliestStageStart)) earliestStageStart = stStart;
        if (stEnd !== null && (latestStageEnd === null || stEnd > latestStageEnd)) latestStageEnd = stEnd;
        let minutes = clampNullableInt(stObj.minutes, 1, 720);
        if (minutes === null) {
          minutes = parseDurationSecondsToMinutes(stObj.duration_seconds ?? stObj.durationSeconds, 720);
        }
        if (minutes === null && stStart !== null && stEnd !== null && stEnd > stStart) {
          minutes = Math.max(1, Math.min(720, Math.round((stEnd - stStart) / 60_000)));
        }
        if (!kind || minutes === null) continue;
        const prev = stages[stages.length - 1];
        if (prev && prev.stage === kind) prev.minutes = Math.min(720, prev.minutes + minutes);
        else stages.push({ stage: kind, minutes });
      }
    }

    const spanEnd = endTs ?? latestStageEnd;
    const spanStart =
      startTs ??
      earliestStageStart ??
      (spanEnd !== null && durationMin !== null ? spanEnd - durationMin * 60_000 : null);
    const dk = isValidDateKey(s.date)
      ? s.date
      : spanEnd !== null
        ? formatLocalDateKey(spanEnd, tzOffsetMinutes)
        : spanStart !== null
          ? formatLocalDateKey(spanStart, tzOffsetMinutes)
          : null;
    if (!dk) continue;

    let asleepMinutes: number | null = null;
    if (stages.length > 0) {
      const asleepSum = stages.filter((x) => x.stage !== 'awake').reduce((a, b) => a + b.minutes, 0);
      asleepMinutes = asleepSum > 0 ? asleepSum : (durationMin ?? 1);
    } else if (durationMin !== null) {
      asleepMinutes = durationMin;
    } else if (spanStart !== null && spanEnd !== null && spanEnd > spanStart) {
      asleepMinutes = Math.max(1, Math.min(1440, Math.round((spanEnd - spanStart) / 60_000)));
    }
    if (!asleepMinutes || asleepMinutes <= 0) continue;

    let list = sessionsByDate.get(dk);
    if (!list) {
      list = [];
      sessionsByDate.set(dk, list);
    }
    list.push({ order: idx, recordId, spanStart, spanEnd, asleepMinutes, stages });
  }

  for (const [dk, rawList] of sessionsByDate) {
    if (touchDaily(dk).sleepMinutes !== null) {
      delete parts(dk).sleep;
      parts(dk).sleepComplete = true;
      continue;
    }
    if (parts(dk).sleepComplete) continue;
    const prior = parts(dk).sleep ?? [];
    rawList.unshift(...prior);
    rawList.sort((a, b) => {
      const ta = a.spanStart ?? a.spanEnd ?? a.order;
      const tb = b.spanStart ?? b.spanEnd ?? b.order;
      return ta - tb;
    });

    const kept: ParsedSleepSession[] = [];
    for (const cand of rawList) {
      let dupIdx = -1;
      for (let i = 0; i < kept.length; i++) {
        const cur = kept[i];
        const undated = cand.spanStart === null && cand.spanEnd === null &&
          cur.spanStart === null && cur.spanEnd === null && cand.order === cur.order;
        if (undated || (cand.recordId && cur.recordId && cand.recordId === cur.recordId)) {
          dupIdx = i;
          break;
        }
        if (
          cand.spanStart !== null &&
          cand.spanEnd !== null &&
          cur.spanStart !== null &&
          cur.spanEnd !== null &&
          cand.spanEnd > cand.spanStart &&
          cur.spanEnd > cur.spanStart
        ) {
          const overlapMs = Math.min(cand.spanEnd, cur.spanEnd) - Math.max(cand.spanStart, cur.spanStart);
          const minDurMs = Math.min(cand.spanEnd - cand.spanStart, cur.spanEnd - cur.spanStart);
          if (overlapMs > 0 && overlapMs >= minDurMs * 0.5) {
            dupIdx = i;
            break;
          }
        } else if (cand.spanEnd !== null && cur.spanEnd !== null && Math.abs(cand.spanEnd - cur.spanEnd) < 60_000) {
          dupIdx = i;
          break;
        }
      }
      if (dupIdx >= 0) {
        const prev = kept[dupIdx];
        const candBetter =
          cand.stages.length > prev.stages.length ||
          (cand.stages.length === prev.stages.length && cand.asleepMinutes > prev.asleepMinutes);
        if (candBetter) kept[dupIdx] = cand;
      } else {
        kept.push(cand);
      }
    }

    parts(dk).sleep = kept.map(session => ({
      ...session, recordId: '',
      spanStart: session.spanStart === null ? null : Math.floor(session.spanStart / 60000) * 60000,
      spanEnd: session.spanEnd === null ? null : Math.ceil(session.spanEnd / 60000) * 60000,
    }));
    const totalAsleep = Math.min(1440, kept.reduce((acc, s) => acc + s.asleepMinutes, 0));
    if (totalAsleep > 0) {
      touchDaily(dk).sleepMinutes = totalAsleep;
    }

    const mergedStages: SleepStageSpan[] = [];
    for (const sess of kept) {
      const segs: SleepStageSpan[] =
        sess.stages.length > 0 ? sess.stages : [{ stage: 'light', minutes: Math.min(720, sess.asleepMinutes) }];
      for (const sp of segs) {
        const last = mergedStages[mergedStages.length - 1];
        if (last && last.stage === sp.stage) {
          last.minutes = Math.min(720, last.minutes + sp.minutes);
        } else if (mergedStages.length < 360) {
          mergedStages.push({ stage: sp.stage, minutes: sp.minutes });
        }
      }
    }
    const hasAnyRealStages = kept.some((s) => s.stages.length > 0);
    if (hasAnyRealStages && mergedStages.length > 0 && totalAsleep > 0) {
      sleepMap.set(dk, { date: dk, totalMinutes: totalAsleep, stages: mergedStages });
    }
  }

  // 6. Heart rate buckets (compact `heartRate`, Health Connect `heart_rate`, or TaskerHealthConnect `heartRate` records)
  const addHrPoint = (ts: number, avg: number, minVal: number | null, maxVal: number | null, explicitDate?: unknown, complete = false) => {
    const bucketStart = Math.floor(ts / 1_800_000) * 1_800_000;
    const dk = isValidDateKey(explicitDate) ? explicitDate : formatLocalDateKey(bucketStart, tzOffsetMinutes);
    const lo = Math.min(minVal ?? avg, avg);
    const hi = Math.max(maxVal ?? avg, avg);
    const buckets = parts(dk).heart ??= new Map();
    const old = buckets.get(bucketStart);
    const b: HeartAggregate = (!complete && old) || {
      date: dk, sum: 0, count: 0, min: lo, max: hi, seen: new Set(), complete,
    };
    // Keep sums and sample identities, not individual heart rate readings.
    if (complete || (!b.complete && !b.seen.has(ts))) {
      b.seen.add(ts);
      b.sum += avg;
      b.count++;
      b.min = Math.min(b.min, lo);
      b.max = Math.max(b.max, hi);
    }
    buckets.set(bucketStart, b);
    hrBucketMap.set(bucketStart, b);
  };

  const rawHrCompact = Array.isArray(obj.heartRate) ? obj.heartRate : Array.isArray(obj.heart_rate_buckets) ? obj.heart_rate_buckets : [];
  for (const item of rawHrCompact.slice(0, 5000)) {
    if (!item || typeof item !== 'object') continue;
    const h = item as Record<string, unknown>;
    if (Array.isArray(h.samples)) {
      for (const sample of h.samples.slice(0, 2000)) {
        if (!sample || typeof sample !== 'object') continue;
        const sm = sample as Record<string, unknown>;
        const ts = parseTimestampMs(sm.time ?? sm.timestamp);
        const avg = clampNullableNum(sm.avg ?? sm.beats_per_minute ?? sm.beatsPerMinute ?? sm.bpm ?? sm.value, 25, 240);
        if (ts === null || avg === null) continue;
        addHrPoint(ts, avg, clampNullableNum(sm.min, 25, 240), clampNullableNum(sm.max, 25, 240));
      }
      continue;
    }
    const ts = parseTimestampMs(h.bucketStart ?? h.bucket_start ?? h.start ?? h.time);
    const avg = clampNullableNum(
      h.avgBpm ?? h.avg_bpm ?? h.average ?? h.avg ?? h.beats_per_minute ?? h.beatsPerMinute ?? h.bpm,
      25,
      240
    );
    if (ts === null || avg === null) continue;
    const min = clampNullableNum(h.minBpm ?? h.min_bpm ?? h.min, 25, 240);
    const max = clampNullableNum(h.maxBpm ?? h.max_bpm ?? h.max, 25, 240);
    addHrPoint(ts, avg, min, max, h.date, h.bucketStart != null || h.bucket_start != null);
  }

  if (Array.isArray(obj.heart_rate)) {
    for (const rec of obj.heart_rate.slice(0, 5000)) {
      if (!rec || typeof rec !== 'object') continue;
      const r = rec as Record<string, unknown>;
      const samples = Array.isArray(r.samples)
        ? r.samples
        : [
            {
              time: r.time ?? r.start_time ?? r.startTime,
              avg: r.avg,
              min: r.min,
              max: r.max,
              beats_per_minute: r.beats_per_minute ?? r.beatsPerMinute ?? r.bpm ?? r.value,
            },
          ];
      for (const sample of samples.slice(0, 2000)) {
        if (!sample || typeof sample !== 'object') continue;
        const sm = sample as Record<string, unknown>;
        const ts = parseTimestampMs(sm.time ?? sm.timestamp);
        const avg = clampNullableNum(sm.avg ?? sm.beats_per_minute ?? sm.beatsPerMinute ?? sm.bpm ?? sm.value, 25, 240);
        if (ts === null || avg === null) continue;
        addHrPoint(ts, avg, clampNullableNum(sm.min, 25, 240), clampNullableNum(sm.max, 25, 240));
      }
    }
  }

  // 7. Resting heart rate array (Health Connect `resting_heart_rate` / `restingHeartRate`)
  const rawRestingHr = Array.isArray(obj.resting_heart_rate)
    ? obj.resting_heart_rate
    : Array.isArray(obj.restingHeartRate)
      ? obj.restingHeartRate
      : [];
  for (const rec of rawRestingHr.slice(0, 400)) {
    if (!rec || typeof rec !== 'object') continue;
    const r = rec as Record<string, unknown>;
    const ts = parseTimestampMs(r.time ?? r.start_time ?? r.startTime ?? r.end_time ?? r.endTime);
    const bpm = clampNullableNum(r.beats_per_minute ?? r.beatsPerMinute ?? r.bpm ?? r.value, 25, 200);
    if (ts === null || bpm === null) continue;
    touchDaily(formatLocalDateKey(ts, tzOffsetMinutes)).restingHr = bpm;
  }

  // 8. Exercise sessions array (Health Connect `exercise_sessions` / `exerciseSessions` / `exercise`)
  const rawExercise = Array.isArray(obj.exercise_sessions)
    ? obj.exercise_sessions
    : Array.isArray(obj.exerciseSessions)
      ? obj.exerciseSessions
      : Array.isArray(obj.exercise)
        ? obj.exercise
        : [];
  const exerciseDates = new Set<string>();
  if (rawExercise.length > 0) {
    for (const rec of rawExercise.slice(0, 400)) {
      if (!rec || typeof rec !== 'object') continue;
      const r = rec as Record<string, unknown>;
      const st = parseTimestampMs(r.start_time ?? r.startTime);
      const en = parseTimestampMs(r.end_time ?? r.endTime);
      const fallbackTs = parseTimestampMs(r.time);
      let mins = clampNullableInt(r.minutes, 1, 1440);
      if (mins === null) {
        mins = parseDurationSecondsToMinutes(r.duration_seconds ?? r.durationSeconds, 1440);
      }
      if (mins === null && st !== null && en !== null && en > st) {
        mins = Math.max(1, Math.min(1440, Math.round((en - st) / 60_000)));
      }
      const tsForDate = en ?? st ?? fallbackTs;
      if (mins === null || tsForDate === null) continue;
      const dk = formatLocalDateKey(tsForDate, tzOffsetMinutes);
      if (touchDaily(dk).exerciseMinutes !== null || parts(dk).exerciseComplete) continue;
      const intervals = parts(dk).exercise ??= new Map();
      rememberInterval(intervals, st ?? tsForDate, en, mins);
      exerciseDates.add(dk);
    }
    for (const dk of exerciseDates) {
      touchDaily(dk).exerciseMinutes = totalIntervals(parts(dk).exercise!, 1440);
    }
  }

  // Snapshot fields replace any outstanding partial history for the same field only.
  for (const d of dailyMap.values()) {
    if (d.steps !== null && !incrementalStepsSet.has(d.date)) {
      delete parts(d.date).steps;
      parts(d.date).stepsComplete = true;
    }
    if (d.exerciseMinutes !== null && !exerciseDates.has(d.date)) {
      delete parts(d.date).exercise;
      parts(d.date).exerciseComplete = true;
    }
    if (d.sleepMinutes !== null && !sessionsByDate.has(d.date)) {
      delete parts(d.date).sleep;
      parts(d.date).sleepComplete = true;
    }
  }
  const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const sleepNights = Array.from(sleepMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const heartRateBuckets: HeartRateBucket[] = Array.from(hrBucketMap.entries())
    .map(([bucketStart, b]) => ({
      bucketStart,
      date: b.date,
      avgBpm: Math.round((b.sum / b.count) * 10) / 10,
      minBpm: Math.round(b.min * 10) / 10,
      maxBpm: Math.round(b.max * 10) / 10,
    }))
    .sort((a, b) => a.bucketStart - b.bucketStart);

  if (!daily.length && !sleepNights.length && !heartRateBuckets.length) {
    const isHcWebhookEnvelope =
      (typeof root.app_version === 'string' && typeof root.timestamp === 'string') ||
      Array.isArray(root.deleted) ||
      root.test === true;
    if (isHcWebhookEnvelope) {
      return { ok: true, value: { daily: [], sleepNights: [], heartRateBuckets: [], ignored: true } };
    }
    return { ok: false, error: 'No recognized health metrics found in payload' };
  }

  return {
    ok: true,
    value: {
      daily,
      sleepNights,
      heartRateBuckets,
      ...(incrementalStepsSet.size > 0 ? { incrementalStepsDates: Array.from(incrementalStepsSet) } : {}),
    },
  };
}
