import { DEFAULT_GOALS, parseGoals } from '../utils/statusGoals';
import { recordTimeline, visibleSpans, type TimelineDay } from './statusTimeline';
import { flushActivity, foregroundStart, recordInterval, type ActivityDay } from './statusActivity';
import { healthHistory, expireHealthHistory } from './statusHealth';
import { DurableObject } from 'cloudflare:workers';
import {
  DEFAULT_STATUS_TZ_OFFSET_MIN,
  MAX_HEALTH_BYTES,
  MAX_NOTICE_CHARS,
  MAX_PLACE_BYTES,
  MAX_PRESENCE_BYTES,
  PRESENCE_TTL_MS,
  STATUS_SECTIONS,
  VALID_SECTION_SET,
  addDaysToDateKey,
  cleanText,
  endOfLocalDayMs,
  formatLocalDateKey,
  inDateWindow,
  isValidLatLon,
  quantizeCoord,
  sanitizeHealthPayload,
  sanitizePlacePayload,
  sanitizePresencePayload,
  type ActivitySpan,
  type ActivityRollup,
  type ReceiptActivity,
  type HealthDailyPoint,
  type HealthRecords,
  type HeartRateBucket,
  type NoticeState,
  type PlaceState,
  type PresenceSnapshot,
  type SleepNight,
  type SleepStageSpan,
  type StatusAdminPayload,
  type StatusHealthPayload,
  type StatusMapPayload,
  type StatusOverviewPayload,
  type StatusSection,
  type StatusSummaryPayload,
  type TopAppStat,
} from '../utils/siteStatus';

export interface StatusEnv {
  WORKER_PREVIEW?: string;
  STATUS_DB?: D1Database;
  STATUS_PRESENCE_DO?: DurableObjectNamespace;
  STATUS_INGEST_TOKEN?: string;
}

const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const OPENFREEMAP_FALLBACK_TPL = 'https://tiles.openfreemap.org/planet/latest/{z}/{x}/{y}.pbf';
const MAX_MAP_TILE_BYTES = 2 * 1024 * 1024;
const MAP_EDGE_CACHE_TTL_SEC = 7 * 24 * 3600;
const HOUR_MS = 3_600_000;
const PUBLIC_PLACE_TTL_MS = 24 * HOUR_MS;
const PRESENCE_ROLLUP_INTERVAL_MS = 5 * 60_000;

function jsonRes(body: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function constantTimeEq(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function readJsonWithLimit(request: Request, maxBytes: number): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const contentLen = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    return { ok: false, status: 413, error: `Payload exceeds ${Math.round(maxBytes / 1024)} KB limit` };
  }
  if (!request.body) {
    return { ok: false, status: 400, error: 'Empty request body' };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: `Payload exceeds ${Math.round(maxBytes / 1024)} KB limit` };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Failed to read request body' };
  }
  if (total === 0) return { ok: false, status: 400, error: 'Empty request body' };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(merged)) };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }
}

function getEdgeCache(): Cache | null {
  try {
    const cs = caches as unknown as { default?: Cache };
    return cs?.default ?? null;
  } catch {
    return null;
  }
}

/* ============================================================================
   StatusPresenceDO — Ephemeral SQLite-backed Durable Object
   Persists latest Windows presence in embedded DO SQLite KV (survives isolate
   eviction during 120s TTL; 0 Workers KV / 0 D1 writes on heartbeats!).
   ============================================================================ */
interface DoPresenceStored {
  timeline?: TimelineDay;
  lastReportAt?: number;
  foregroundSince?: number;
  snapshot: PresenceSnapshot | null;
  lastSeq: number;
  lastRollupAt: number;
  days: ActivityDay[];
}

export class StatusPresenceDO extends DurableObject<StatusEnv> {
  private readState(): DoPresenceStored {
    const raw = this.ctx.storage.kv.get<DoPresenceStored>('presence_state');
    if (raw && typeof raw.lastSeq === 'number') {
      return {
        timeline: raw.timeline,
        lastReportAt: raw.lastReportAt,
        foregroundSince: raw.foregroundSince,
        days: raw.days ?? [],
        snapshot: raw.snapshot ?? null,
        lastSeq: raw.lastSeq,
        lastRollupAt: typeof raw.lastRollupAt === 'number' ? raw.lastRollupAt : 0,
      };
    }
    return { snapshot: null, lastSeq: 0, lastRollupAt: 0, days: [] };
  }

  private writeState(state: DoPresenceStored): void {
    this.ctx.storage.kv.put('presence_state', state);
  }

  private readActive(nowMs: number): { state: DoPresenceStored; active: PresenceSnapshot | null } {
    const state = this.readState();
    if (!state.snapshot || !state.snapshot.online || nowMs >= state.snapshot.expiresAt) {
      if (state.snapshot !== null) {
        state.snapshot = null;
        state.foregroundSince = undefined;
        this.writeState(state);
      }
      return { state, active: null };
    }
    return { state, active: state.snapshot };
  }

  private async persist(state: DoPresenceStored, now: number): Promise<void> {
    const db = this.env.STATUS_DB;
    const due = !state.snapshot || now - state.lastRollupAt >= PRESENCE_ROLLUP_INTERVAL_MS;
    const today = formatLocalDateKey(now);
    if (db && (due || state.days.some(d => d.dirty && d.date !== today)) && state.days.some(d => d.dirty)) {
      try {
        await flushActivity(db, state.days, now);
        state.lastRollupAt = now;
        await setStatusMeta(db, 'last_presence', String(now), now);
      } catch {
        // Keep unconfirmed totals for the next heartbeat or alarm.
      }
    }
    if (state.timeline && state.timeline.date !== today) state.timeline = undefined;
    state.days = state.days.filter(d => d.dirty || d.date === today);
    this.writeState(state);
    if (state.snapshot || (db && state.days.some(d => d.dirty))) {
      await this.ctx.storage.setAlarm(state.snapshot ? state.snapshot.expiresAt + 1000 : now + 60_000);
    } else if (state.timeline) {
      await this.ctx.storage.setAlarm(endOfLocalDayMs(now) + 1000);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' || request.method === 'HEAD') {
      const now = Date.now();
      const { state, active } = this.readActive(now);
      const since = Number(url.searchParams.get('since'));
      const delay = Number(url.searchParams.get('delay'));
      const spans = since > 0 && DELAYS.includes(delay) ? visibleSpans(state.timeline, since, delay, now) : undefined;
      return jsonRes({ ok: true, presence: active, lastReportAt: state.lastReportAt ?? null, spans });
    }

    const clear = request.method === 'DELETE' || url.pathname === '/clear';
    if (!clear && request.method !== 'POST') return jsonRes({ ok: false, error: 'Method Not Allowed' }, 405);
    const body = clear ? null : await request.json().catch(() => null);
    if (url.pathname === '/health') {
      return this.ctx.blockConcurrencyWhile(() => ingestHealth(this.ctx.storage, this.env, body, Date.now()));
    }
    const parsed = body as { sequence: number; clear: boolean; snapshot: PresenceSnapshot; timelineSince?: number; resumedAt?: number } | null;
    if (!clear && (!parsed?.snapshot || typeof parsed.sequence !== 'number')) {
      return jsonRes({ ok: false, error: 'Invalid DO payload' }, 400);
    }

    // Serialize updates including D1 flushes. Two simultaneous requests must not
    // credit the same interval or publish the older totals last.
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const state = this.readState();
      const sequence = clear ? state.lastSeq + 1 : parsed!.sequence;
      if (sequence <= state.lastSeq) {
        return jsonRes({ ok: false, error: 'Stale sequence ignored', lastSeq: state.lastSeq }, 409);
      }
      // Do not bridge a pause with an otherwise valid short heartbeat interval.
      if (state.snapshot && parsed?.resumedAt && state.snapshot.updatedAt < parsed.resumedAt) {
        state.snapshot = null;
        state.foregroundSince = undefined;
      }
      state.timeline = recordTimeline(state.timeline, parsed?.timelineSince ?? null, state.snapshot, now);
      if (!clear) state.lastReportAt = now;
      recordInterval(state.days, state.snapshot, now);
      state.lastSeq = sequence;
      const next = clear || !parsed || parsed.clear || !parsed.snapshot.online ? null : {
        ...parsed.snapshot, sequence, updatedAt: now, expiresAt: now + PRESENCE_TTL_MS,
      };
      state.foregroundSince = foregroundStart(state.snapshot, next, state.foregroundSince, now);
      if (next && state.foregroundSince != null) {
        next.foregroundMinutes = Math.floor((now - state.foregroundSince) / 60_000);
      }
      state.snapshot = next;
      if (!state.lastRollupAt) state.lastRollupAt = now;
      await this.persist(state, now);
      return jsonRes({ ok: true, presence: state.snapshot, cleared: !state.snapshot });
    });
  }

  async alarm(): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      if (this.ctx.storage.kv.get('health:active')) {
        await expireHealthHistory(this.ctx.storage, now);
        return;
      }
      const state = this.readState();
      if (state.snapshot && now >= state.snapshot.expiresAt) state.snapshot = null;
      await this.persist(state, now);
    });
  }
}

/* ============================================================================
   D1 Persistence Helpers (all fail cleanly when STATUS_DB is unbound)
   ============================================================================ */
const SOURCES = ['now', 'place', 'health'] as const;
const DELAYS = [0, 15, 30, 60, 120];

// A single read resolves saved visibility, device pauses and the temporary privacy override.
async function readAccess(db?: D1Database) {
  const saved = new Set<StatusSection>(db ? [] : STATUS_SECTIONS);
  const paused = new Set<StatusSection>();
  let stealth = false;
  let delay: number | null = null;
  let since = 0;
  let resumedAt = 0;
  let goals = DEFAULT_GOALS;
  try {
    if (db) {
      const res = await db.prepare(`
        SELECT section AS key, CAST(hidden AS TEXT) AS value, updated_at FROM status_visibility
        UNION ALL SELECT key, value, updated_at FROM status_meta WHERE key IN ('timeline_mode', 'health_goals')
      `).all<{ key: string; value: string; updated_at: number }>();
      if (!res.success || !Array.isArray(res.results)) return null;
      for (const { key, value, updated_at } of res.results) {
        if (['now', 'pause_now', 'stealth', 'timeline_mode'].includes(key)) since = Math.max(since, updated_at);
        if (key === 'pause_now' && value === '0') resumedAt = updated_at;
        if (key === 'timeline_mode' && DELAYS.some(n => String(n) === value)) delay = Number(value);
        if (key === 'health_goals') {
          try { goals = parseGoals(JSON.parse(value)) ?? DEFAULT_GOALS; } catch { /* Keep defaults for malformed settings. */ }
        }
        if (value !== '1') continue;
        if (VALID_SECTION_SET.has(key)) saved.add(key as StatusSection);
        if (key === 'stealth') stealth = true;
        for (const name of SOURCES) if (key === 'pause_' + name) paused.add(name);
      }
    }
    const hidden = new Set<StatusSection>(stealth ? STATUS_SECTIONS : [...saved, ...paused]);
    const timeline = delay != null && since > 0 && !hidden.has('now') ? { since, delay } : null;
    return { hidden, saved, paused, stealth, delay, timeline, resumedAt, goals };
  } catch {
    return null;
  }
}

async function readActiveNotice(db: D1Database, nowMs: number): Promise<NoticeState | null> {
  try {
    const row = await db
      .prepare('SELECT text, until_ms, updated_at FROM status_notice WHERE id = 1')
      .first<{ text: string; until_ms: number | null; updated_at: number }>();
    if (!row || !row.text) return null;
    if (row.until_ms !== null && row.until_ms <= nowMs) return null;
    return { text: row.text, untilMs: row.until_ms ?? null, updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

async function readPlace(db: D1Database, includeUpdatedAt = false): Promise<PlaceState | null> {
  try {
    const row = await db
      .prepare('SELECT lat_cell, lon_cell, city, region, updated_at FROM status_place WHERE id = 1')
      .first<{ lat_cell: number; lon_cell: number; city: string; region: string; updated_at: number }>();
    if (!row) return null;
    // Do not reveal when the phone last reported its position.
    const expiresAt = Math.floor((row.updated_at + PUBLIC_PLACE_TTL_MS) / HOUR_MS) * HOUR_MS;
    if (!includeUpdatedAt && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) return null;
    return {
      latCell: quantizeCoord(row.lat_cell),
      lonCell: quantizeCoord(row.lon_cell),
      city: row.city || '',
      region: row.region || '',
      ...(includeUpdatedAt ? { updatedAt: row.updated_at } : { expiresAt }),
    };
  } catch {
    return null;
  }
}

async function setStatusMeta(db: D1Database, key: string, value: string, nowMs: number): Promise<void> {
  await db
    .prepare(
      'INSERT INTO status_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    )
    .bind(key, value, nowMs)
    .run();
}

async function readStatusMeta(db: D1Database): Promise<{ lastPresenceAt: number | null; lastHealthAt: number | null; lastPlaceAt: number | null }> {
  try {
    const res = await db.prepare('SELECT key, updated_at FROM status_meta').all<{ key: string; updated_at: number }>();
    const map = new Map<string, number>();
    for (const row of res.results || []) map.set(row.key, row.updated_at);
    return {
      lastPresenceAt: map.get('last_presence') ?? null,
      lastHealthAt: map.get('last_health') ?? null,
      lastPlaceAt: map.get('last_place') ?? null,
    };
  } catch {
    return { lastPresenceAt: null, lastHealthAt: null, lastPlaceAt: null };
  }
}

async function readDevice(env: StatusEnv, resumedAt: number, timeline: { since: number; delay: number } | null = null) {
  const empty = { presence: null, lastReportAt: null, spans: [] as ActivitySpan[] };
  if (!env.STATUS_PRESENCE_DO) return empty;
  try {
    const stub = env.STATUS_PRESENCE_DO.get(env.STATUS_PRESENCE_DO.idFromName('primary'));
    const params = timeline ? '?since=' + timeline.since + '&delay=' + timeline.delay : '';
    const res = await stub.fetch('https://status-presence.internal/state' + params);
    if (!res.ok) return empty;
    const data = await res.json() as { presence: PresenceSnapshot | null; lastReportAt?: number | null; spans?: ActivitySpan[] };
    if (data.presence && data.presence.updatedAt < resumedAt) data.presence = null;
    return data;
  } catch {
    return empty;
  }
}

/* ============================================================================
   Minimal Zero-Dependency MVT (Mapbox Vector Tile v2) Decoder + OpenFreeMap
   ============================================================================ */
interface PbValue {
  stringVal?: string;
}

interface MvtFeature {
  type: number;
  tags: number[];
  geom: number[];
}

interface MvtLayer {
  name: string;
  extent: number;
  keys: string[];
  values: PbValue[];
  features: MvtFeature[];
}

function readVarint(buf: Uint8Array, pos: { i: number }): number {
  let result = 0;
  let shift = 0;
  while (pos.i < buf.length && shift < 49) {
    const byte = buf[pos.i++];
    result += (byte & 0x7f) * Math.pow(2, shift);
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return result;
}

function readVarint32(buf: Uint8Array, pos: { i: number }): number {
  return readVarint(buf, pos) | 0;
}

function readPackedUint32(buf: Uint8Array, end: number): number[] {
  const out: number[] = [];
  const p = { i: 0 };
  const slice = buf.subarray(0, end);
  while (p.i < slice.length) out.push(readVarint(slice, p) >>> 0);
  return out;
}

function zigzagDecode(n: number): number {
  return (n >>> 1) ^ -(n & 1);
}

function decodePbValue(buf: Uint8Array): PbValue {
  const pos = { i: 0 };
  const dec = new TextDecoder();
  while (pos.i < buf.length) {
    const tag = readVarint(buf, pos);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 2) {
      const len = readVarint(buf, pos);
      const start = pos.i;
      pos.i += len;
      if (field === 1) return { stringVal: dec.decode(buf.subarray(start, pos.i)) };
    } else if (wire === 0) {
      readVarint(buf, pos);
    } else if (wire === 1) {
      pos.i += 8;
    } else if (wire === 5) {
      pos.i += 4;
    } else {
      break;
    }
  }
  return {};
}

function decodeMvtFeature(buf: Uint8Array): MvtFeature {
  const pos = { i: 0 };
  let type = 0;
  let tags: number[] = [];
  let geom: number[] = [];
  while (pos.i < buf.length) {
    const tag = readVarint(buf, pos);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 2 && wire === 2) {
      const len = readVarint(buf, pos);
      tags = readPackedUint32(buf.subarray(pos.i, pos.i + len), len);
      pos.i += len;
    } else if (field === 3 && wire === 0) {
      type = readVarint32(buf, pos);
    } else if (field === 4 && wire === 2) {
      const len = readVarint(buf, pos);
      geom = readPackedUint32(buf.subarray(pos.i, pos.i + len), len);
      pos.i += len;
    } else if (wire === 0) {
      readVarint(buf, pos);
    } else if (wire === 2) {
      const len = readVarint(buf, pos);
      pos.i += len;
    } else if (wire === 1) {
      pos.i += 8;
    } else if (wire === 5) {
      pos.i += 4;
    } else {
      break;
    }
  }
  return { type, tags, geom };
}

function decodeMvtTile(buf: Uint8Array, wantedLayers: Set<string>): MvtLayer[] {
  const pos = { i: 0 };
  const dec = new TextDecoder();
  const layers: MvtLayer[] = [];

  while (pos.i < buf.length) {
    const tag = readVarint(buf, pos);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 3 && wire === 2) {
      const len = readVarint(buf, pos);
      const lBuf = buf.subarray(pos.i, pos.i + len);
      pos.i += len;
      const lp = { i: 0 };
      let name = '';
      let extent = 4096;
      const keys: string[] = [];
      const values: PbValue[] = [];
      const features: MvtFeature[] = [];
      while (lp.i < lBuf.length) {
        const lt = readVarint(lBuf, lp);
        const lf = lt >>> 3;
        const lw = lt & 7;
        if (lf === 1 && lw === 2) {
          const sl = readVarint(lBuf, lp);
          name = dec.decode(lBuf.subarray(lp.i, lp.i + sl));
          lp.i += sl;
          if (!wantedLayers.has(name)) break;
        } else if (lf === 2 && lw === 2) {
          const fl = readVarint(lBuf, lp);
          features.push(decodeMvtFeature(lBuf.subarray(lp.i, lp.i + fl)));
          lp.i += fl;
        } else if (lf === 3 && lw === 2) {
          const kl = readVarint(lBuf, lp);
          keys.push(dec.decode(lBuf.subarray(lp.i, lp.i + kl)));
          lp.i += kl;
        } else if (lf === 4 && lw === 2) {
          const vl = readVarint(lBuf, lp);
          values.push(decodePbValue(lBuf.subarray(lp.i, lp.i + vl)));
          lp.i += vl;
        } else if (lf === 5 && lw === 0) {
          extent = readVarint(lBuf, lp) || 4096;
        } else if (lw === 0) {
          readVarint(lBuf, lp);
        } else if (lw === 2) {
          lp.i += readVarint(lBuf, lp);
        } else if (lw === 1) {
          lp.i += 8;
        } else if (lw === 5) {
          lp.i += 4;
        } else {
          break;
        }
      }
      if (wantedLayers.has(name)) {
        layers.push({ name, extent, keys, values, features });
      }
    } else if (wire === 2) {
      pos.i += readVarint(buf, pos);
    } else if (wire === 0) {
      readVarint(buf, pos);
    } else {
      break;
    }
  }
  return layers;
}

function getFeatureProps(layer: MvtLayer, f: MvtFeature): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < f.tags.length; i += 2) {
    const k = layer.keys[f.tags[i]];
    const v = layer.values[f.tags[i + 1]];
    if (k && typeof v?.stringVal === 'string') out[k] = v.stringVal;
  }
  return out;
}

function decodeGeometryToPath(
  geom: number[],
  extent: number,
  tileX: number,
  tileY: number,
  originX: number,
  originY: number,
  tileSizePx: number,
  width: number,
  height: number,
  isPolygon: boolean
): string {
  let x = 0;
  let y = 0;
  let idx = 0;
  const parts: string[] = [];
  let inBounds = false;
  let cmdCount = 0;

  while (idx < geom.length) {
    const header = geom[idx++];
    const cmd = header & 0x7;
    const count = header >>> 3;
    if (cmd === 1 || cmd === 2) {
      for (let i = 0; i < count && idx + 1 < geom.length; i++) {
        x += zigzagDecode(geom[idx++]);
        y += zigzagDecode(geom[idx++]);
        const px = (tileX + x / extent) * tileSizePx - originX;
        const py = (tileY + y / extent) * tileSizePx - originY;
        if (px >= -40 && px <= width + 40 && py >= -40 && py <= height + 40) inBounds = true;
        const sx = (Math.round(px * 10) / 10).toString();
        const sy = (Math.round(py * 10) / 10).toString();
        parts.push(`${cmd === 1 ? 'M' : 'L'}${sx} ${sy}`);
        cmdCount++;
        if (cmdCount > 1200) return '';
      }
    } else if (cmd === 7 && isPolygon) {
      parts.push('Z');
    }
  }
  if (!inBounds || parts.length < 2) return '';
  return parts.join('');
}

async function resolveOpenFreeMapTemplate(): Promise<string> {
  const edgeCache = getEdgeCache();
  const key = 'https://map-cache.sonetto.internal/tilejson';
  if (edgeCache) {
    try {
      const hit = await edgeCache.match(key);
      if (hit) {
        const j = (await hit.json()) as { tpl?: string };
        if (typeof j.tpl === 'string' && j.tpl.startsWith('https://tiles.openfreemap.org/')) return j.tpl;
      }
    } catch {}
  }
  try {
    const res = await fetch(OPENFREEMAP_TILEJSON_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const tj = (await res.json()) as { tiles?: string[] };
      const first = tj.tiles?.[0];
      if (typeof first === 'string' && first.startsWith('https://tiles.openfreemap.org/') && first.includes('{z}')) {
        if (edgeCache) {
          edgeCache.put(key, jsonRes({ tpl: first }, 200, 'public, max-age=86400')).catch(() => {});
        }
        return first;
      }
    }
  } catch {}
  return OPENFREEMAP_FALLBACK_TPL;
}

async function fetchAndDecodeTile(tpl: string, z: number, x: number, y: number): Promise<MvtLayer[] | null> {
  const tileUrl = tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const res = await fetch(tileUrl, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  let bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_MAP_TILE_BYTES) return null;
  if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const decompressed = new Response(new Blob([bytes]).stream().pipeThrough(ds));
    bytes = new Uint8Array(await decompressed.arrayBuffer());
    if (bytes.byteLength > MAX_MAP_TILE_BYTES * 3) return null;
  }
  return decodeMvtTile(bytes, new Set(['water', 'park', 'waterway', 'transportation', 'place']));
}

function latLonToTileFloat(lat: number, lon: number, z: number): { fx: number; fy: number } {
  const n = Math.pow(2, z);
  const latRad = (lat * Math.PI) / 180;
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { fx, fy };
}

async function handleStatusMapRoute(request: Request, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonRes({ ok: false, error: 'Method Not Allowed' }, 405);
  }
  const latRaw = Number(url.searchParams.get('lat'));
  const lonRaw = Number(url.searchParams.get('lon'));
  if (!isValidLatLon(latRaw, lonRaw)) {
    return jsonRes({ ok: false, error: 'Invalid lat/lon' }, 400);
  }
  // Always quantize to 0.1° before caching or fetching so precise locations are never leaked upstream.
  const latCell = quantizeCoord(Math.max(-80, Math.min(80, latRaw)));
  const lonCell = quantizeCoord(lonRaw);

  const edgeCache = getEdgeCache();
  const cacheKey = `https://map-cache.sonetto.internal/v1/${latCell.toFixed(1)}_${lonCell.toFixed(1)}`;
  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    } catch {}
  }

  const width = 440;
  const height = 240;
  const z = 10;
  const tileSizePx = 256;
  const { fx, fy } = latLonToTileFloat(latCell, lonCell, z);
  const originX = fx * tileSizePx - width / 2;
  const originY = fy * tileSizePx - height / 2;
  const pxPerMeter = (256 * Math.pow(2, z)) / (40_075_016.686 * Math.cos((latCell * Math.PI) / 180));
  const radiusPx = Math.max(18, Math.min(48, Math.round(5500 * pxPerMeter)));

  const minTx = Math.floor(originX / tileSizePx);
  const maxTx = Math.floor((originX + width) / tileSizePx);
  const minTy = Math.floor(originY / tileSizePx);
  const maxTy = Math.floor((originY + height) / tileSizePx);
  const n = Math.pow(2, z);

  const payload: StatusMapPayload = {
    ok: true,
    latCell,
    lonCell,
    source: 'fallback',
    width,
    height,
    centerX: width / 2,
    centerY: height / 2,
    radiusPx,
    water: [],
    parks: [],
    waterways: [],
    roads: [],
    labels: [],
  };

  try {
    const tpl = await resolveOpenFreeMapTemplate();
    const seenLabels = new Set<string>();
    const tileJobs: Promise<void>[] = [];
    let anyLoaded = false;

    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        if (ty < 0 || ty >= n) continue;
        const wrappedX = ((tx % n) + n) % n;
        tileJobs.push(
          (async () => {
            const layers = await fetchAndDecodeTile(tpl, z, wrappedX, ty);
            if (!layers) return;
            anyLoaded = true;
            for (const layer of layers) {
              for (const f of layer.features) {
                if (layer.name === 'water' && f.type === 3 && payload.water.length < 180) {
                  const d = decodeGeometryToPath(f.geom, layer.extent, tx, ty, originX, originY, tileSizePx, width, height, true);
                  if (d) payload.water.push(d);
                } else if (layer.name === 'park' && f.type === 3 && payload.parks.length < 120) {
                  const d = decodeGeometryToPath(f.geom, layer.extent, tx, ty, originX, originY, tileSizePx, width, height, true);
                  if (d) payload.parks.push(d);
                } else if (layer.name === 'waterway' && f.type === 2 && payload.waterways.length < 120) {
                  const d = decodeGeometryToPath(f.geom, layer.extent, tx, ty, originX, originY, tileSizePx, width, height, false);
                  if (d) payload.waterways.push(d);
                } else if (layer.name === 'transportation' && f.type === 2 && payload.roads.length < 220) {
                  const props = getFeatureProps(layer, f);
                  const cls = props.class || '';
                  if (cls === 'motorway' || cls === 'trunk' || cls === 'primary' || cls === 'secondary' || cls === 'rail') {
                    const d = decodeGeometryToPath(f.geom, layer.extent, tx, ty, originX, originY, tileSizePx, width, height, false);
                    if (d) payload.roads.push(d);
                  }
                } else if (layer.name === 'place' && f.type === 1 && payload.labels.length < 6 && f.geom.length >= 3) {
                  const props = getFeatureProps(layer, f);
                  const cls = props.class || '';
                  if (cls !== 'city' && cls !== 'town' && cls !== 'suburb') continue;
                  const label = cleanText(props['name:zh'] || props.name || props['name:en'], 18);
                  if (!label || seenLabels.has(label)) continue;
                  const lx = zigzagDecode(f.geom[1]);
                  const ly = zigzagDecode(f.geom[2]);
                  const px = (tx + lx / layer.extent) * tileSizePx - originX;
                  const py = (ty + ly / layer.extent) * tileSizePx - originY;
                  if (px >= 28 && px <= width - 28 && py >= 22 && py <= height - 22) {
                    seenLabels.add(label);
                    payload.labels.push({ name: label, x: Math.round(px), y: Math.round(py) });
                  }
                }
              }
            }
          })()
        );
      }
    }
    await Promise.allSettled(tileJobs);
    if (anyLoaded) payload.source = 'openfreemap';
  } catch {
    // Graceful fallback keeps payload.source = 'fallback'
  }

  const cacheControl =
    payload.source === 'openfreemap'
      ? `public, max-age=3600, s-maxage=${MAP_EDGE_CACHE_TTL_SEC}`
      : 'public, max-age=120';
  const response = jsonRes(payload, 200, cacheControl);
  if (edgeCache && payload.source === 'openfreemap') {
    edgeCache.put(cacheKey, response.clone()).catch(() => {});
  }
  return response;
}

/* ============================================================================
   Public Routes: GET /api/status, /api/status/summary, /api/status/activity, /api/status/health, /api/status/map
   ============================================================================ */
function summarizeActivity(rows: Array<{ active_minutes: number; apps_json: string }>): ActivityRollup {
  let activeMinutes = 0;
  const totals = new Map<string, number>();
  for (const row of rows) {
    activeMinutes += row.active_minutes;
    try {
      const apps: TopAppStat[] = JSON.parse(row.apps_json);
      if (!Array.isArray(apps)) continue;
      for (const app of apps) {
        if (!app?.appName || !Number.isFinite(app.minutes)) continue;
        totals.set(app.appName, (totals.get(app.appName) ?? 0) + app.minutes);
      }
    } catch {
      // Retain the daily total even if an older app list cannot be read.
    }
  }
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1])[0];
  return { activeMinutes, topApp: top ? { name: top[0], minutes: top[1] } : null };
}

export async function handleStatusPublicRoute(request: Request, env: StatusEnv, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/api/status/map') {
    return handleStatusMapRoute(request, url);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonRes({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const now = Date.now();
  const db = env.STATUS_DB;
  const configured = Boolean(db || env.STATUS_PRESENCE_DO);
  const access = await readAccess(db);
  if (!access) return jsonRes({ ok: false, error: 'Status temporarily unavailable' }, 503);

  const hiddenSet = access.hidden;
  if (path === '/api/status/summary') {
    const [device, notice] = await Promise.all([
      hiddenSet.has('now') ? null : readDevice(env, access.resumedAt),
      hiddenSet.has('notice') || !db ? null : readActiveNotice(db, now),
    ]);
    const presence = device?.presence;
    const summary: StatusSummaryPayload = {
      serverNow: now,
      presence: presence?.online ? {
        appName: presence.appName || '在线',
        expiresAt: presence.expiresAt,
        title: presence.media?.playing ? presence.media.title : undefined,
      } : null,
      notice: notice ? { text: notice.text, untilMs: notice.untilMs ?? null } : null,
    };
    return jsonRes(summary);
  }

  // Only receipt totals are public. No per-day computer history is needed by the health charts.
  if (path === '/api/status/activity') {
    if (!db || hiddenSet.has('receipt') || hiddenSet.has('now')) {
      return jsonRes({ ok: true, hidden: true });
    }
    const today = formatLocalDateKey(now, DEFAULT_STATUS_TZ_OFFSET_MIN);
    try {
      const { results } = await db
        .prepare('SELECT date, apps_json, active_minutes FROM presence_daily_summary WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 30')
        .bind(addDaysToDateKey(today, -29), today)
        .all<{ date: string; apps_json: string; active_minutes: number }>();
      const activity: ReceiptActivity = {
        today,
        week: summarizeActivity(inDateWindow(results, today, 7)),
        month: summarizeActivity(results),
      };
      return jsonRes({ ok: true, hidden: false, ...activity });
    } catch {
      return jsonRes({ ok: false, error: 'Activity temporarily unavailable' }, 502);
    }
  }

  if (path === '/api/status/health') {
    const rawDays = Number(url.searchParams.get('days') || '30');
    const days = rawDays === 90 ? 90 : rawDays > 60 ? 371 : Math.max(7, Math.min(60, Math.round(rawDays) || 30));
    const today = formatLocalDateKey(now, DEFAULT_STATUS_TZ_OFFSET_MIN);
    if (hiddenSet.has('health') || !db) {
      const empty: StatusHealthPayload = {
        ok: true,
        configured: Boolean(db),
        hidden: hiddenSet.has('health'),
        days,
        today,
        daily: [],
        sleepNights: [],
        heartRateToday: [],
      };
      return jsonRes(empty, 200, 'no-store');
    }

    const fromDate = addDaysToDateKey(today, -(days - 1));
    const sleepFrom = addDaysToDateKey(today, -13);

    try {
      const [dailyRes, sleepRes, hrRes, records] = await Promise.all([
        db
          .prepare(
            'SELECT date, steps, sleep_minutes, exercise_minutes, resting_hr FROM health_daily WHERE date BETWEEN ? AND ? ORDER BY date ASC'
          )
          .bind(fromDate, today)
          .all<{ date: string; steps: number | null; sleep_minutes: number | null; exercise_minutes: number | null; resting_hr: number | null }>(),
        db
          .prepare('SELECT date, stages_json, total_minutes FROM health_sleep_stages WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 14')
          .bind(sleepFrom, today)
          .all<{ date: string; stages_json: string; total_minutes: number }>(),
        db
          .prepare('SELECT bucket_start, date, avg_bpm, min_bpm, max_bpm FROM health_heart_rate WHERE date = ? ORDER BY bucket_start ASC')
          .bind(today)
          .all<{ bucket_start: number; date: string; avg_bpm: number; min_bpm: number; max_bpm: number }>(),
        // Keep lifetime records and the calendar month independent of the selected chart range.
        // Count consecutive positive days only. If today hasn't synced yet, end at yesterday.
        db.prepare(`
          WITH RECURSIVE anchor(d) AS (
            SELECT CASE WHEN EXISTS (SELECT 1 FROM health_daily WHERE date = ?1 AND exercise_minutes IS NOT NULL)
              THEN ?1 ELSE date(?1, '-1 day') END
          ), streak(d) AS (
            SELECT date FROM health_daily WHERE date = (SELECT d FROM anchor) AND exercise_minutes > 0
            UNION ALL
            SELECT h.date FROM health_daily h JOIN streak s ON h.date = date(s.d, '-1 day') WHERE h.exercise_minutes > 0
          )
          SELECT MAX(steps) bestSteps, MAX(exercise_minutes) bestExercise,
            (SELECT COUNT(*) FROM streak) streakDays, (SELECT d FROM anchor) streakEnd,
            SUM(CASE WHEN date >= ?2 THEN steps END) monthSteps,
            SUM(CASE WHEN date >= ?2 THEN exercise_minutes END) monthExercise,
            COUNT(CASE WHEN date >= ?2 AND (exercise_minutes IS NOT NULL OR steps IS NOT NULL) THEN 1 END) monthDays
          FROM health_daily WHERE date <= ?1
        `).bind(today, today.slice(0, 7) + '-01').first<HealthRecords>(),
      ]);

      const daily: HealthDailyPoint[] = (dailyRes.results || []).map((r) => ({
        date: r.date,
        steps: r.steps,
        sleepMinutes: r.sleep_minutes,
        exerciseMinutes: r.exercise_minutes,
        restingHr: r.resting_hr,
      }));
      const sleepNights: SleepNight[] = (sleepRes.results || [])
        .map((r) => {
          let stages: SleepStageSpan[] = [];
          try {
            const p = JSON.parse(r.stages_json);
            if (Array.isArray(p)) stages = p;
          } catch {}
          return { date: r.date, totalMinutes: r.total_minutes, stages };
        })
        .reverse();
      const heartRateToday: HeartRateBucket[] = (hrRes.results || []).map((r) => ({
        bucketStart: r.bucket_start,
        date: r.date,
        avgBpm: r.avg_bpm,
        minBpm: r.min_bpm,
        maxBpm: r.max_bpm,
      }));
      const body: StatusHealthPayload = {
        ok: true,
        configured: true,
        hidden: false,
        days,
        today,
        daily,
        sleepNights,
        heartRateToday,
        goals: access.goals,
        records: records ?? undefined,
      };
      return jsonRes(body);
    } catch {
      return jsonRes({ ok: false, error: 'Failed to read health data' }, 502);
    }
  }

  // Default: GET /api/status overview
  const today = formatLocalDateKey(now, DEFAULT_STATUS_TZ_OFFSET_MIN);
  const [device, notice, place, latestHealth, topAppsRow] = await Promise.all([
    hiddenSet.has('now') ? Promise.resolve(null) : readDevice(env, access.resumedAt, access.timeline),
    hiddenSet.has('notice') || !db ? Promise.resolve(null) : readActiveNotice(db, now),
    hiddenSet.has('place') || !db ? Promise.resolve(null) : readPlace(db, false),
    hiddenSet.has('health') || !db
      ? Promise.resolve(null)
      : db
          .prepare('SELECT date, steps, sleep_minutes, exercise_minutes, resting_hr FROM health_daily WHERE date <= ? ORDER BY date DESC LIMIT 1')
          .bind(today)
          .first<{ date: string; steps: number | null; sleep_minutes: number | null; exercise_minutes: number | null; resting_hr: number | null }>()
          .catch(() => null),
    hiddenSet.has('now') || !db
      ? Promise.resolve(null)
      : db
          .prepare('SELECT apps_json, active_minutes FROM presence_daily_summary WHERE date = ?')
          .bind(today)
          .first<{ apps_json: string; active_minutes: number }>()
          .catch(() => null),
  ]);

  let topAppsToday: TopAppStat[] | null = null;
  let activeMinutesToday: number | null = null;
  if (!hiddenSet.has('now') && topAppsRow) {
    if (topAppsRow.apps_json) {
      try {
        const parsed = JSON.parse(topAppsRow.apps_json);
        if (Array.isArray(parsed)) topAppsToday = parsed.slice(0, 6);
      } catch {}
    }
    if (Number.isFinite(Number(topAppsRow.active_minutes)) && Number(topAppsRow.active_minutes) > 0) {
      activeMinutesToday = Math.round(Number(topAppsRow.active_minutes));
    }
  }

  const overview: StatusOverviewPayload = {
    ok: true,
    configured,
    serverNow: now,
    hidden: Array.from(hiddenSet),
    presence: device?.presence ?? null,
    ...(access.timeline ? { timeline: { delay: access.timeline.delay, spans: device?.spans ?? [] } } : {}),
    notice,
    place,
    healthToday: latestHealth?.date === today
      ? {
          date: latestHealth.date,
          steps: latestHealth.steps,
          sleepMinutes: latestHealth.sleep_minutes,
          exerciseMinutes: latestHealth.exercise_minutes,
          restingHr: latestHealth.resting_hr,
        }
      : null,
    topAppsToday,
    activeMinutesToday,
    hasAnyHealth: Boolean(latestHealth),
  };

  return jsonRes(overview, 200, 'no-store');
}

/* ============================================================================
   Device Ingest Routes (Bearer Token Auth — runs BEFORE Turnstile HTML gate)
   POST /api/status/ingest/presence
   POST /api/status/ingest/place
   POST /api/status/ingest/health
   ============================================================================ */
export async function handleStatusIngestRoute(request: Request, env: StatusEnv, url: URL): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonRes({ ok: false, error: 'Method Not Allowed' }, 405);
  }
  const expectedToken = env.STATUS_INGEST_TOKEN?.trim() || '';
  if (!expectedToken) {
    return jsonRes({ ok: false, error: 'STATUS_INGEST_TOKEN is not configured' }, 503);
  }
  const authHeader = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const provided = match ? match[1].trim() : '';
  if (!provided || !constantTimeEq(provided, expectedToken)) {
    return jsonRes({ ok: false, error: 'Unauthorized device token' }, 401);
  }

  const path = url.pathname.replace(/\/+$/, '');
  const now = Date.now();

  // Paused sources accept no new data. Existing senders can resume without retry storms.
  const source = path === '/api/status/ingest/presence' ? 'now' : path === '/api/status/ingest/place' ? 'place' : 'health';
  const access = await readAccess(env.STATUS_DB);
  if (!access) return jsonRes({ ok: false, error: 'Device settings unavailable' }, 503);
  if (access.paused.has(source)) return jsonRes({ ok: true, paused: true }, 202);

  if (path === '/api/status/ingest/presence') {
    const raw = await readJsonWithLimit(request, MAX_PRESENCE_BYTES);
    if (!raw.ok) return jsonRes({ ok: false, error: raw.error }, raw.status);
    const parsed = sanitizePresencePayload(raw.data, now);
    if (!parsed.ok) return jsonRes({ ok: false, error: parsed.error }, 422);
    if (!env.STATUS_PRESENCE_DO) {
      return jsonRes({ ok: false, error: 'STATUS_PRESENCE_DO is not bound' }, 503);
    }

    const stub = env.STATUS_PRESENCE_DO.get(env.STATUS_PRESENCE_DO.idFromName('primary'));
    const doRes = await stub.fetch('https://status-presence.internal/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...parsed.value, timelineSince: access.timeline?.since, resumedAt: access.resumedAt }),
    });
    const doBody = (await doRes.json()) as {
      ok?: boolean;
      error?: string;
      presence?: PresenceSnapshot | null;
    };
    if (!doRes.ok) {
      return jsonRes({ ok: false, error: doBody.error || 'Rejected by presence store' }, doRes.status);
    }

    return jsonRes({ ok: true, presence: doBody.presence ?? null });
  }

  if (path === '/api/status/ingest/place') {
    const raw = await readJsonWithLimit(request, MAX_PLACE_BYTES);
    if (!raw.ok) return jsonRes({ ok: false, error: raw.error }, raw.status);
    const parsed = sanitizePlacePayload(raw.data);
    if (!parsed.ok) return jsonRes({ ok: false, error: parsed.error }, 422);
    if (!env.STATUS_DB) return jsonRes({ ok: false, error: 'STATUS_DB is not bound' }, 503);

    await env.STATUS_DB
      .prepare(
        'INSERT INTO status_place (id, lat_cell, lon_cell, city, region, updated_at) VALUES (1, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET lat_cell = excluded.lat_cell, lon_cell = excluded.lon_cell, city = excluded.city, region = excluded.region, updated_at = excluded.updated_at'
      )
      .bind(parsed.value.latCell, parsed.value.lonCell, parsed.value.city, parsed.value.region, now)
      .run();
    await setStatusMeta(env.STATUS_DB, 'last_place', String(now), now).catch(() => {});
    return jsonRes({ ok: true, place: parsed.value });
  }

  if (path === '/api/status/ingest/health') {
    const raw = await readJsonWithLimit(request, MAX_HEALTH_BYTES);
    if (!raw.ok) return jsonRes({ ok: false, error: raw.error }, raw.status);
    if (!env.STATUS_DB || !env.STATUS_PRESENCE_DO) return jsonRes({ ok: false, error: 'Health storage unavailable' }, 503);
    const health = env.STATUS_PRESENCE_DO.get(env.STATUS_PRESENCE_DO.idFromName('health'));
    return health.fetch('https://status-presence.internal/health', { method: 'POST', body: JSON.stringify(raw.data) });
  }

  return jsonRes({ ok: false, error: 'Not Found' }, 404);
}

/* ============================================================================
   Admin Control Route (/api/admin/status — already guarded by Admin Session)
   ============================================================================ */
export async function handleAdminStatusRoute(request: Request, env: StatusEnv): Promise<Response> {
  const now = Date.now();
  const db = env.STATUS_DB;

  if (request.method === 'GET') {
    const access = await readAccess(db);
    if (!access) return jsonRes({ ok: false, error: '无法读取公开范围，请稍后刷新' }, 503);
    const [notice, place, device, meta] = await Promise.all([
      db ? readActiveNotice(db, now) : Promise.resolve(null),
      db ? readPlace(db, true) : Promise.resolve(null),
      readDevice(env, access.resumedAt),
      db ? readStatusMeta(db) : Promise.resolve({ lastPresenceAt: null, lastHealthAt: null, lastPlaceAt: null }),
    ]);

    const body: StatusAdminPayload = {
      ok: true,
      dbConfigured: Boolean(db),
      doConfigured: Boolean(env.STATUS_PRESENCE_DO),
      tokenConfigured: Boolean(env.STATUS_INGEST_TOKEN?.trim()),
      notice,
      place,
      serverNow: now,
      presence: device.presence,
      hidden: Array.from(access.saved),
      paused: Array.from(access.paused),
      stealth: access.stealth,
      timelineDelay: access.delay,
      goals: access.goals,
      meta: { ...meta, lastPresenceAt: device.lastReportAt ?? device.presence?.updatedAt ?? meta.lastPresenceAt },
    };
    return jsonRes(body);
  }

  if (request.method === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ ok: false, error: '请求格式错误' }, 400);
    }
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (action === 'set_notice') {
      if (!db) return jsonRes({ ok: false, error: '尚未绑定 STATUS_DB (D1)' }, 503);
      const ttl = typeof body.ttl === 'string' ? body.ttl : 'today';
      const text = cleanText(body.text, MAX_NOTICE_CHARS);
      if (ttl === 'clear' || !text) {
        await db.prepare('DELETE FROM status_notice WHERE id = 1').run();
        return jsonRes({ ok: true, notice: null });
      }
      const untilMs =
        ttl === '1h'
          ? now + 3_600_000
          : ttl === 'today'
            ? endOfLocalDayMs(now, DEFAULT_STATUS_TZ_OFFSET_MIN)
            : null;
      await db
        .prepare(
          'INSERT INTO status_notice (id, text, until_ms, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET text = excluded.text, until_ms = excluded.until_ms, updated_at = excluded.updated_at'
        )
        .bind(text, untilMs, now)
        .run();
      return jsonRes({ ok: true, notice: { text, untilMs, updatedAt: now } });
    }

    if (action === 'set_stealth' || action === 'set_device') {
      if (!db) return jsonRes({ ok: false, error: '尚未配置状态存储' }, 503);
      const source = SOURCES.find(key => body.source === key);
      if (typeof body.enabled !== 'boolean' || (action === 'set_device' && !source)) {
        return jsonRes({ ok: false, error: '请选择设备与开关状态' }, 400);
      }
      const section = action === 'set_stealth' ? 'stealth' : 'pause_' + source;
      const value = action === 'set_stealth' ? body.enabled : !body.enabled;
      await db.prepare(`
        INSERT INTO status_visibility (section, hidden, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(section) DO UPDATE SET hidden = excluded.hidden, updated_at = excluded.updated_at
        WHERE status_visibility.hidden <> excluded.hidden
      `).bind(section, value ? 1 : 0, now).run();
      return jsonRes({ ok: true });
    }

    if (action === 'set_goals') {
      if (!db) return jsonRes({ ok: false, error: '尚未配置状态存储' }, 503);
      const goals = parseGoals(body.goals);
      if (!goals) return jsonRes({ ok: false, error: '请检查步数、睡眠与运动目标' }, 400);
      await setStatusMeta(db, 'health_goals', JSON.stringify(goals), now);
      return jsonRes({ ok: true, goals });
    }

    if (action === 'set_timeline') {
      if (!db) return jsonRes({ ok: false, error: '尚未配置状态存储' }, 503);
      if (body.delay !== null && (typeof body.delay !== 'number' || !DELAYS.includes(body.delay))) {
        return jsonRes({ ok: false, error: '不支持的延迟时间' }, 400);
      }
      await setStatusMeta(db, 'timeline_mode', body.delay == null ? 'off' : String(body.delay), now);
      return jsonRes({ ok: true });
    }

    if (action === 'set_visibility') {
      if (!db) return jsonRes({ ok: false, error: '尚未绑定 STATUS_DB (D1)' }, 503);
      if (!Array.isArray(body.hidden) || body.hidden.some((x) => !VALID_SECTION_SET.has(x))) {
        return jsonRes({ ok: false, error: '请提供完整的可见性设置' }, 400);
      }
      const hidden = new Set<StatusSection>(body.hidden);
      const stmts = STATUS_SECTIONS.map((sec) =>
        db
          .prepare(
            'INSERT INTO status_visibility (section, hidden, updated_at) VALUES (?, ?, ?) ON CONFLICT(section) DO UPDATE SET hidden = excluded.hidden, updated_at = CASE WHEN status_visibility.hidden <> excluded.hidden THEN excluded.updated_at ELSE status_visibility.updated_at END'
          )
          .bind(sec, hidden.has(sec) ? 1 : 0, now)
      );
      await db.batch(stmts);
      return jsonRes({ ok: true, hidden: Array.from(hidden) });
    }

    if (action === 'clear_place') {
      if (!db) return jsonRes({ ok: false, error: '尚未绑定 STATUS_DB (D1)' }, 503);
      await db.prepare('DELETE FROM status_place WHERE id = 1').run();
      return jsonRes({ ok: true, place: null });
    }

    if (action === 'clear_presence') {
      if (!env.STATUS_PRESENCE_DO) return jsonRes({ ok: false, error: '尚未绑定 STATUS_PRESENCE_DO' }, 503);
      const stub = env.STATUS_PRESENCE_DO.get(env.STATUS_PRESENCE_DO.idFromName('primary'));
      await stub.fetch('https://status-presence.internal/clear', { method: 'DELETE' });
      return jsonRes({ ok: true, presence: null });
    }

    return jsonRes({ ok: false, error: '不支持的状态管理操作' }, 400);
  }

  return jsonRes({ ok: false, error: 'Method Not Allowed' }, 405);
}

async function ingestHealth(storage: DurableObjectStorage, env: StatusEnv, raw: unknown, now: number): Promise<Response> {
  const history = healthHistory(storage, now);
  const parsed = sanitizeHealthPayload(raw, now, DEFAULT_STATUS_TZ_OFFSET_MIN, history);
  if (!parsed.ok) return jsonRes({ ok: false, error: parsed.error }, 422);
  if (!env.STATUS_DB) return jsonRes({ ok: false, error: 'STATUS_DB is not bound' }, 503);
  if (parsed.value.ignored) {
    return jsonRes({
      ok: true,
      ignored: true,
      dailyCount: 0,
      sleepNightCount: 0,
      heartRateBucketCount: 0,
    });
  }

  const stmts: D1PreparedStatement[] = [];
  const incrementalStepsDates = new Set(parsed.value.incrementalStepsDates || []);
  for (const d of parsed.value.daily) {
    const stepsExpr = incrementalStepsDates.has(d.date)
      ? 'CASE WHEN excluded.steps IS NULL THEN health_daily.steps WHEN health_daily.steps IS NULL THEN excluded.steps ELSE MAX(health_daily.steps, excluded.steps) END'
      : 'COALESCE(excluded.steps, health_daily.steps)';
    stmts.push(
      env.STATUS_DB
        .prepare(
          `INSERT INTO health_daily (date, steps, sleep_minutes, exercise_minutes, resting_hr, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET
             steps = ${stepsExpr},
             sleep_minutes = COALESCE(excluded.sleep_minutes, health_daily.sleep_minutes),
             exercise_minutes = COALESCE(excluded.exercise_minutes, health_daily.exercise_minutes),
             resting_hr = COALESCE(excluded.resting_hr, health_daily.resting_hr),
             updated_at = excluded.updated_at`
        )
        .bind(d.date, d.steps, d.sleepMinutes, d.exerciseMinutes, d.restingHr, now)
    );
  }
  for (const n of parsed.value.sleepNights) {
    stmts.push(
      env.STATUS_DB
        .prepare(
          `INSERT INTO health_sleep_stages (date, stages_json, total_minutes, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET
             stages_json = excluded.stages_json,
             total_minutes = excluded.total_minutes,
             updated_at = excluded.updated_at`
        )
        .bind(n.date, JSON.stringify(n.stages), n.totalMinutes, now)
    );
  }
  if (parsed.value.heartRateBuckets.length > 0) {
    const latestDate = parsed.value.heartRateBuckets[parsed.value.heartRateBuckets.length - 1].date;
    // Only keep the latest day's half-hour heart rate buckets for privacy & compactness.
    stmts.push(env.STATUS_DB.prepare('DELETE FROM health_heart_rate WHERE date < ?').bind(latestDate));
    for (const b of parsed.value.heartRateBuckets) {
      if (b.date !== latestDate) continue;
      stmts.push(
        env.STATUS_DB
          .prepare(
            `INSERT INTO health_heart_rate (bucket_start, date, avg_bpm, min_bpm, max_bpm)
             SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM health_heart_rate WHERE date > ?)
             ON CONFLICT(bucket_start) DO UPDATE SET
               avg_bpm = excluded.avg_bpm, min_bpm = excluded.min_bpm, max_bpm = excluded.max_bpm`
          )
          .bind(b.bucketStart, b.date, b.avgBpm, b.minBpm, b.maxBpm, b.date)
      );
    }
  }

  // D1 batch cap safety: execute in chunks of 100 statements
  for (let i = 0; i < stmts.length; i += 100) {
    await env.STATUS_DB.batch(stmts.slice(i, i + 100));
  }
  await history.commit();
  await setStatusMeta(env.STATUS_DB, 'last_health', String(now), now).catch(() => {});

  return jsonRes({
    ok: true,
    dailyCount: parsed.value.daily.length,
    sleepNightCount: parsed.value.sleepNights.length,
    heartRateBucketCount: parsed.value.heartRateBuckets.length,
  });
}
