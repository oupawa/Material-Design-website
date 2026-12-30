/**
 * Cloudflare Worker entrypoint for Sonetto_Library (Static Assets + Live Sponsor API + Private Admin CMS).
 *
 * Routes handled by Worker (`run_worker_first: ["/*", ...]` in wrangler.jsonc):
 *  - GET    /api/sponsors           -> Live Afdian sponsors (KV or Edge Cache)
 *  - POST   /api/afdian-webhook     -> Afdian order webhook (refreshes cache, returns {"ec":200,"em":""})
 *  - GET    /api/admin/session      -> Check Admin configuration & login session
 *  - POST   /api/admin/login        -> Authenticate with ADMIN_PASSWORD, issue HttpOnly HMAC cookie
 *  - POST   /api/admin/logout       -> Clear Admin session cookie
 *  - GET    /api/admin/content      -> List Markdown posts or moments in GitHub repo
 *  - GET    /api/admin/file         -> Read a single Markdown post/moment from GitHub repo
 *  - POST   /api/admin/publish      -> Create or update a post/moment directly via GitHub Contents API
 *  - DELETE /api/admin/file         -> Delete a post/moment from GitHub repo
 *  - POST   /api/admin/upload-image -> Upload an image to public/images/uploads/ via GitHub Contents API
 *  - All other routes               -> Served directly by Cloudflare Static Assets (env.ASSETS)
 *
 * Cloudflare Worker Secrets (Dashboard -> Settings -> Variables and Secrets):
 *  [Admin Publishing]
 *   - ADMIN_PASSWORD : Your private password for https://sonetto.wiki/admin
 *   - GITHUB_TOKEN   : GitHub Fine-grained PAT with Contents (Read and write) on oupawa/Material-Design-website
 *   - GITHUB_REPO    : Optional (defaults to "oupawa/Material-Design-website")
 *   - GITHUB_BRANCH  : Optional (defaults to "main")
 *  [Afdian Live Sponsors]
 *   - AFDIAN_USER_ID        : Afdian developer user_id
 *   - AFDIAN_TOKEN          : Afdian developer API token
 *   - AFDIAN_WEBHOOK_SECRET : Optional shared secret for ?secret=... on webhook URL
 *  [Human Verification (Cloudflare Turnstile Full-Site First-Visit Gate)]
 *   - TURNSTILE_SITE_KEY    : Public Turnstile Site Key from Cloudflare Dashboard -> Turnstile
 *   - TURNSTILE_SECRET_KEY  : Secret Turnstile Key (encrypted Worker Secret; also signs HttpOnly clearance cookie)
 *   - TURNSTILE_ENABLED     : Optional ("false" pauses gate without removing keys; defaults to active when keys exist)
 *   - TURNSTILE_TTL_HOURS   : Optional clearance cookie lifetime in hours (1..168, defaults to 24)
 */

import {
  DurableObject,
  type CfWebSocket,
  type DurableObjectNamespace,
  type DurableObjectState,
} from 'cloudflare:workers';
import { parse as parseYaml } from 'yaml';
import { readLegacyCount, requestLikeCount } from './worker/momentLikes';
import { MAX_LIKE_IDS_PER_QUERY } from './utils/momentLikes';
import {
  INLINE_PLACEHOLDER, KV_PLACEHOLDER, POST_PASSWORD_MAX, REVISION_PATTERN,
  isPostPlaceholder, protectionError,
} from './utils/postPolicy';

export { MomentLikesDO } from './worker/momentLikes';

interface FetcherLike {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

interface R2ObjectLike {
  key: string;
  size: number;
  etag?: string;
  uploaded?: Date;
  httpMetadata?: {
    contentType?: string;
  };
}

interface R2ObjectBodyLike {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag?: string;
  httpMetadata?: {
    contentType?: string;
  };
}

interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head(key: string): Promise<{ size: number; etag?: string; httpMetadata?: { contentType?: string } } | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<R2ObjectLike | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{
    objects: R2ObjectLike[];
    truncated: boolean;
    cursor?: string;
  }>;
}

interface Env {
  ASSETS: FetcherLike;
  WORKER_PREVIEW?: string;
  SITE_KV?: KVNamespaceLike;
  SPONSORS_KV?: KVNamespaceLike;
  MUSIC_ROOM_DO?: DurableObjectNamespace;
  MOMENT_LIKES_DO?: DurableObjectNamespace;
  MODEL_R2?: R2BucketLike;
  'sonetto-model-base'?: R2BucketLike;
  MODEL_ASSET_ENTRY?: string;
  AFDIAN_USER_ID?: string;
  AFDIAN_TOKEN?: string;
  AFDIAN_WEBHOOK_SECRET?: string;
  ADMIN_PASSWORD?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_ENABLED?: string;
  TURNSTILE_TTL_HOURS?: string;
}

export interface PublicSponsor {
  name: string;
  avatar: string;
  amount: string;
  plan: string;
  date: string;
  lastPayTime: number;
  source: 'afdian';
}

interface SponsorsPayload {
  enabled: boolean;
  source: 'afdian' | 'unconfigured';
  updatedAt: string;
  sponsors: PublicSponsor[];
  error?: string;
}

const AFDIAN_QUERY_SPONSOR_URL = 'https://afdian.com/api/open/query-sponsor';
const REVERSE1999_WALLPAPER_API = 'https://re.bluepoch.com/activity/official/websites/picture/query';
const REVERSE1999_CACHE_TTL_SEC = 600;
const REVERSE1999_POOL_CACHE_TTL_SEC = 1800;
import rssSubscriptionsJson from './data/rss.json';

const RSS_FEED_CACHE_TTL_SEC = 900;
const BUILTIN_RSS_SUBSCRIPTIONS: Record<string, { name: string; feedUrl: string; siteUrl: string }> =
  Object.fromEntries(
    (
      Array.isArray(rssSubscriptionsJson)
        ? (rssSubscriptionsJson as Array<{ id?: string; name?: string; feedUrl?: string; siteUrl?: string }>)
        : []
    )
      .filter((s) => s && typeof s.id === 'string' && typeof s.feedUrl === 'string')
      .map((s) => [
        s.id!,
        {
          name: String(s.name || s.id),
          feedUrl: String(s.feedUrl),
          siteUrl: String(s.siteUrl || s.feedUrl),
        },
      ])
  );
const BUILTIN_RANDOM_WALLPAPER_APIS: Record<string, { pc: string; mobile: string }> = {
  alcy: {
    pc: 'https://t.alcy.cc/pc',
    mobile: 'https://t.alcy.cc/mp',
  },
  loliapi: {
    pc: 'https://www.loliapi.com/acg/pc/',
    mobile: 'https://www.loliapi.com/acg/pe/',
  },
  likefirefly: {
    pc: 'https://img.likefirefly.com/like.Firefly?type=url&limit=safe',
    mobile: 'https://img.likefirefly.com/like.Firefly?type=url&limit=safe',
  },
};
const CACHE_TTL_SECONDS = 300;
const KV_CACHE_KEY = 'afdian_sponsors_v1';
const EDGE_CACHE_URL = 'https://sponsors-cache.sonetto.internal/v1/afdian';

const DEFAULT_GITHUB_REPO = 'oupawa/Material-Design-website';
const DEFAULT_GITHUB_BRANCH = 'main';
const ADMIN_COOKIE_NAME = 'sonetto_admin_session';
const ADMIN_SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days
const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const HUMAN_COOKIE_NAME = 'sonetto_human_v1';
const DEFAULT_HUMAN_TTL_HOURS = 24;
const STATIC_BYPASS_EXT_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|eot|json|xml|txt|webmanifest|mp3|ogg|wav|flac|mp4|webm|pdf|zip)$/i;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif']);

/* ============================================================================
   Zero-dependency RFC 1321 MD5 (UTF-8 safe, verified against Afdian sign spec)
   ============================================================================ */
const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);

function rotl32(val: number, bits: number): number {
  return ((val << bits) | (val >>> (32 - bits))) >>> 0;
}

function toHexLE(n: number): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 8) >> 6) + 1) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl32(F, MD5_SHIFTS[i])) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
}

/* ============================================================================
   Afdian Open API Client & Helpers
   ============================================================================ */
export function buildAfdianSign(token: string, paramsJson: string, ts: number, userId: string): string {
  return md5Hex(`${token}params${paramsJson}ts${ts}user_id${userId}`);
}

function formatCnyAmount(raw: unknown): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return '¥0';
  return `¥${Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '')}`;
}

function formatDateUtc8(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '';
  const shifted = new Date((unixSeconds + 8 * 3600) * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^http:\/\//i, 'https://');
}

interface AfdianSponsorRecord {
  all_sum_amount?: string;
  create_time?: number;
  last_pay_time?: number;
  current_plan?: { name?: string };
  sponsor_plans?: Array<{ name?: string }>;
  user?: {
    name?: string;
    avatar?: string;
  };
}

interface AfdianQuerySponsorResponse {
  ec?: number;
  em?: string;
  data?: {
    list?: AfdianSponsorRecord[];
    total_page?: number;
    total_count?: number;
  };
}

async function queryAfdianPage(
  userId: string,
  token: string,
  page: number
): Promise<AfdianQuerySponsorResponse> {
  const ts = Math.floor(Date.now() / 1000);
  const paramsJson = JSON.stringify({ page, per_page: 50 });
  const sign = buildAfdianSign(token, paramsJson, ts, userId);

  const res = await fetch(AFDIAN_QUERY_SPONSOR_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_id: userId,
      params: paramsJson,
      ts,
      sign,
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`Afdian HTTP ${res.status}`);
  }
  const data = (await res.json()) as AfdianQuerySponsorResponse;
  if (data.ec !== 200) {
    throw new Error(`Afdian API ec=${String(data.ec)} em=${String(data.em || '')}`);
  }
  return data;
}

async function fetchAfdianSponsors(userId: string, token: string): Promise<PublicSponsor[]> {
  const firstPage = await queryAfdianPage(userId, token, 1);
  const rawList: AfdianSponsorRecord[] = [...(firstPage.data?.list || [])];
  const totalPages = Math.min(Number(firstPage.data?.total_page || 1), 5);

  if (totalPages > 1) {
    const restPromises: Promise<AfdianQuerySponsorResponse>[] = [];
    for (let page = 2; page <= totalPages; page++) {
      restPromises.push(queryAfdianPage(userId, token, page));
    }
    const restPages = await Promise.all(restPromises);
    for (const p of restPages) {
      if (Array.isArray(p.data?.list)) {
        rawList.push(...p.data.list);
      }
    }
  }

  return rawList
    .map((item): PublicSponsor => {
      const lastPay = Number(item.last_pay_time || item.create_time || 0);
      const planName =
        item.current_plan?.name?.trim() ||
        item.sponsor_plans?.find((p) => Boolean(p?.name?.trim()))?.name?.trim() ||
        '爱发电支持';
      return {
        name: item.user?.name?.trim() || '匿名支持者',
        avatar: toHttpsUrl(item.user?.avatar),
        amount: formatCnyAmount(item.all_sum_amount),
        plan: planName,
        date: formatDateUtc8(lastPay),
        lastPayTime: lastPay,
        source: 'afdian',
      };
    })
    .sort((a, b) => b.lastPayTime - a.lastPayTime);
}

/* ============================================================================
   Dual-tier Cache (Cloudflare KV if bound, fallback to Edge Cache API)
   ============================================================================ */
function getSiteKv(env: Env): KVNamespaceLike | null {
  return env.SITE_KV ?? env.SPONSORS_KV ?? null;
}

function getEdgeCache(): Cache | null {
  const globalCaches = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return globalCaches?.default ?? null;
}

async function readCachedPayload(env: Env): Promise<SponsorsPayload | null> {
  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      const cachedRes = await edgeCache.match(EDGE_CACHE_URL);
      if (cachedRes) return (await cachedRes.json()) as SponsorsPayload;
    } catch {
      // Ignore cache miss
    }
  }

  const kv = getSiteKv(env);
  if (kv) {
    try {
      const raw = await kv.get(KV_CACHE_KEY);
      if (raw) {
        if (edgeCache) {
          edgeCache
            .put(
              EDGE_CACHE_URL,
              new Response(raw, {
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
                },
              })
            )
            .catch(() => {});
        }
        return JSON.parse(raw) as SponsorsPayload;
      }
    } catch {
      // Fall through to origin fetch
    }
  }
  return null;
}

async function writeCachedPayload(env: Env, payload: SponsorsPayload): Promise<void> {
  const serialized = JSON.stringify(payload);
  const kv = getSiteKv(env);

  if (kv) {
    try {
      await kv.put(KV_CACHE_KEY, serialized, { expirationTtl: CACHE_TTL_SECONDS });
    } catch {
      // Ignore KV write failure
    }
  }

  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      await edgeCache.put(
        EDGE_CACHE_URL,
        new Response(serialized, {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
          },
        })
      );
    } catch {
      // Ignore Edge cache write failure
    }
  }
}

async function clearCachedPayload(env: Env): Promise<void> {
  const kv = getSiteKv(env);
  if (kv) {
    try {
      await kv.delete(KV_CACHE_KEY);
    } catch {
      // Ignore KV delete failure
    }
  }
  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      await edgeCache.delete(EDGE_CACHE_URL);
    } catch {
      // Ignore Edge cache delete failure
    }
  }
}

function jsonResponse(
  body: unknown,
  status = 200,
  cacheControl = 'no-store',
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      ...(extraHeaders || {}),
    },
  });
}

async function refreshSponsorsCache(env: Env): Promise<SponsorsPayload> {
  const userId = env.AFDIAN_USER_ID?.trim();
  const token = env.AFDIAN_TOKEN?.trim();
  if (!userId || !token) {
    return {
      enabled: false,
      source: 'unconfigured',
      updatedAt: new Date().toISOString(),
      sponsors: [],
    };
  }
  const sponsors = await fetchAfdianSponsors(userId, token);
  const payload: SponsorsPayload = {
    enabled: true,
    source: 'afdian',
    updatedAt: new Date().toISOString(),
    sponsors,
  };
  await writeCachedPayload(env, payload);
  return payload;
}

/* ============================================================================
   Private Admin Auth (HMAC-SHA256 HttpOnly Cookie) & GitHub Publishing Helpers
   ============================================================================ */
async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyAdminPassword(input: string, expected: string): Promise<boolean> {
  const [h1, h2] = await Promise.all([
    hmacSha256Hex('sonetto-admin-pw-v1', input),
    hmacSha256Hex('sonetto-admin-pw-v1', expected),
  ]);
  return timingSafeEqualStr(h1, h2);
}

const ADMIN_REVOKED_JTI_PREFIX = 'admin_revoked_jti_v1:';
const ADMIN_LOGIN_FAIL_PREFIX = 'admin_login_fail_v1:';
const ADMIN_LOGIN_MAX_FAILS = 8;
const ADMIN_LOGIN_WINDOW_SEC = 900; // 15 minutes

export async function createAdminSessionToken(secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const exp = nowSec + ADMIN_SESSION_TTL_SEC;
  const jti = Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const sig = await hmacSha256Hex(secret, `sonetto-admin-session-v2:${exp}:${jti}`);
  return `${exp}.${jti}.${sig}`;
}

function parseAdminSessionParts(token: string): { exp: number; jti: string; sig: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [expStr, jti, sig] = parts;
  if (!/^\d+$/.test(expStr) || !/^[0-9a-f]{16,48}$/.test(jti) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp)) return null;
  return { exp, jti, sig };
}

export async function verifyAdminSessionToken(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  const parsed = parseAdminSessionParts(token);
  if (!parsed || parsed.exp <= nowSec) return false;
  const msg = `sonetto-admin-session-v2:${parsed.exp}:${parsed.jti}`;
  const expectedSig = await hmacSha256Hex(secret, msg);
  return timingSafeEqualStr(parsed.sig, expectedSig);
}

async function isAdminSessionActive(token: string, secret: string, env: Env): Promise<boolean> {
  if (!token || !(await verifyAdminSessionToken(token, secret))) return false;
  const parsed = parseAdminSessionParts(token);
  const kv = getSiteKv(env);
  if (parsed?.jti && kv) {
    try {
      const revoked = await kv.get(`${ADMIN_REVOKED_JTI_PREFIX}${parsed.jti}`);
      if (revoked) return false;
    } catch {}
  }
  return true;
}

async function revokeAdminSessionToken(token: string, env: Env): Promise<void> {
  const parsed = parseAdminSessionParts(token);
  const kv = getSiteKv(env);
  if (!parsed?.jti || !kv) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(ADMIN_SESSION_TTL_SEC, parsed.exp - nowSec));
  try {
    await kv.put(`${ADMIN_REVOKED_JTI_PREFIX}${parsed.jti}`, '1', { expirationTtl: ttl });
  } catch {}
}

function getCookie(request: Request, name: string): string {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return '';
      }
    }
  }
  return '';
}

function isSameOriginBrowserRequest(request: Request, url: URL, requireSignal = false): boolean {
  const origin = request.headers.get('Origin');
  if (origin) {
    if (origin !== url.origin) return false;
    return true;
  }
  const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite) {
    return secFetchSite === 'same-origin' || secFetchSite === 'none';
  }
  const referer = request.headers.get('Referer');
  if (referer) {
    try {
      return new URL(referer).origin === url.origin;
    } catch {
      return false;
    }
  }
  return !requireSignal;
}

async function readBytesWithLimit(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length') || '0');
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {}
        return null;
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function readTextWithLimit(res: Response, maxBytes: number): Promise<string | null> {
  const bytes = await readBytesWithLimit(res, maxBytes);
  if (bytes === null) return null;
  return new TextDecoder().decode(bytes);
}

async function checkRefreshCooldown(scope: string, cooldownSec = 30): Promise<boolean> {
  const edgeCache = getEdgeCache();
  if (!edgeCache) return true;
  const key = new Request(`https://refresh-lock.sonetto.internal/v1/${encodeURIComponent(scope)}`);
  try {
    const hit = await edgeCache.match(key);
    if (hit) return false;
    await edgeCache.put(
      key,
      new Response('1', { headers: { 'Cache-Control': `public, max-age=${cooldownSec}` } })
    );
  } catch {}
  return true;
}

function buildSessionCookieHeader(value: string, maxAge: number, isHttps: boolean): string {
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/api/admin',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j]);
    }
  }
  return btoa(binary);
}

function utf8ToBase64(str: string): string {
  return bytesToBase64(new TextEncoder().encode(str));
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function formatNowPartsUtc8(date = new Date()): { iso: string; stamp: string } {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const mo = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const h = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  const s = String(shifted.getUTCSeconds()).padStart(2, '0');
  return {
    iso: `${y}-${mo}-${d}T${h}:${mi}:${s}+08:00`,
    stamp: `${y}${mo}${d}-${h}${mi}${s}`,
  };
}

export function sanitizeSlug(raw: string, fallbackStamp: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return cleaned || fallbackStamp;
}

export function isAllowedContentPath(path: string): boolean {
  if (!/^src\/content\/(posts|moments)\/[a-zA-Z0-9._-]+\.(md|mdx)$/.test(path)) return false;
  if (path.includes('..')) return false;
  return true;
}

function yamlStr(val: string): string {
  return JSON.stringify(val);
}

function normalizeStringArray(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof input === 'string') {
    return input
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export interface EncryptedPostPayload {
  salt: string;
  iv: string;
  ciphertext: string;
  iterations?: number;
}

export interface PublishPostInput {
  title: string;
  description?: string;
  pubDate?: string;
  updatedDate?: string;
  category?: string;
  tags?: string[] | string;
  cover?: string;
  pinned?: boolean;
  draft?: boolean;
  encrypted?: boolean;
  encryptedStorage?: 'kv' | 'inline';
  privateRevision?: string;
  password?: string;
  passwordHint?: string;
  encryptedPayload?: EncryptedPostPayload;
  body: string;
}

export interface PublishMomentInput {
  pubDate?: string;
  location?: string;
  mood?: string;
  tags?: string[] | string;
  images?: string[] | string;
  pinned?: boolean;
  body: string;
}

function sanitizeFrontmatterDate(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || '').replace(/[\r\n]/g, '').trim();
  if (!cleaned) return fallback;
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(cleaned)) {
    return cleaned;
  }
  return yamlStr(cleaned.slice(0, 64));
}

function sanitizeEncryptedPayload(raw: unknown): EncryptedPostPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const salt = typeof obj.salt === 'string' ? obj.salt.trim() : '';
  const iv = typeof obj.iv === 'string' ? obj.iv.trim() : '';
  const ciphertext = typeof obj.ciphertext === 'string' ? obj.ciphertext.trim() : '';
  const b64Re = /^[A-Za-z0-9+/=]+$/;
  if (!salt || !iv || !ciphertext) return undefined;
  if (!b64Re.test(salt) || !b64Re.test(iv) || !b64Re.test(ciphertext)) return undefined;
  if (salt.length > 64 || iv.length > 64 || ciphertext.length > 2_000_000) return undefined;
  const iterNum = Number(obj.iterations);
  const iterations =
    Number.isFinite(iterNum) && iterNum >= 100_000 && iterNum <= 2_000_000
      ? Math.floor(iterNum)
      : 600_000;
  return { salt, iv, ciphertext, iterations };
}

function renderEncryptedMarkdownInWorker(rawMd: string): string {
  const normalized = (rawMd || '').replace(/\r\n?/g, '\n');
  const escaped = normalized.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const codeBlocks: string[] = [];
  let html = escaped.replace(/```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g, (_, rawLang, code) => {
    const idx = codeBlocks.length;
    const lang = (String(rawLang || 'text').trim().toLowerCase() || 'text').replace(/[^a-z0-9_-]/g, '');
    const cleanCode = String(code || '').replace(/\n$/, '');
    codeBlocks.push(`<pre class="astro-code" data-language="${lang}"><code>${cleanCode}</code></pre>`);
    return `\n\n@@CODEBLOCK_${idx}@@\n\n`;
  });
  html = html
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');
  html = html
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^@@CODEBLOCK_\d+@@$/.test(trimmed) || /^<h[1-3]>/.test(trimmed)) return trimmed;
      const lines = trimmed.split('\n');
      if (lines.every((l) => /^&gt;\s?/.test(l))) {
        return `<blockquote><p>${lines.map((l) => l.replace(/^&gt;\s?/, '')).join('<br/>')}</p></blockquote>`;
      }
      if (lines.every((l) => /^[-*]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${l.replace(/^[-*]\s+/, '')}</li>`).join('')}</ul>`;
      }
      if (lines.every((l) => /^\d+\.\s+/.test(l))) {
        return `<ol>${lines.map((l) => `<li>${l.replace(/^\d+\.\s+/, '')}</li>`).join('')}</ol>`;
      }
      return `<p>${trimmed.replace(/\n/g, '<br/>')}</p>`;
    })
    .filter(Boolean)
    .join('\n');
  codeBlocks.forEach((blk, idx) => {
    html = html.replace(`@@CODEBLOCK_${idx}@@`, () => blk);
  });
  return html;
}

const PRIVATE_POST_KV_PREFIX = 'private_post_v1:';
const WORKER_PBKDF2_ITERATIONS = 100_000;

interface PrivateKvPostRecord {
  version: 1;
  slug: string;
  passwordSalt: string;
  passwordHash: string;
  bodyMarkdown: string;
  bodyHtml: string;
  updatedAt: string;
}

function decodeBase64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64.replace(/\s+/g, ''));
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function hashPrivatePostPassword(
  password: string,
  existingSaltB64?: string
): Promise<{ salt: string; hash: string }> {
  const encoder = new TextEncoder();
  const saltBytes: Uint8Array<ArrayBuffer> = existingSaltB64
    ? decodeBase64Bytes(existingSaltB64)
    : crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const keyMat = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: WORKER_PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMat,
    256
  );
  const hashHex = Array.from(new Uint8Array(derived))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return {
    salt: existingSaltB64 || bytesToBase64(saltBytes),
    hash: hashHex,
  };
}

export async function verifyPrivatePostPassword(
  password: string,
  saltB64: string,
  expectedHash: string
): Promise<boolean> {
  if (!password || !saltB64 || !expectedHash) return false;
  try {
    const { hash } = await hashPrivatePostPassword(password, saltB64);
    return timingSafeEqualStr(hash, expectedHash);
  } catch {
    return false;
  }
}

async function encryptPostMarkdownInWorker(rawMd: string, password: string): Promise<EncryptedPostPayload> {
  const plainHtml = renderEncryptedMarkdownInWorker(rawMd);
  const encoder = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = WORKER_PBKDF2_ITERATIONS;
  const keyMat = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plainHtml));
  return {
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ct)),
    iterations,
  };
}

export function buildPostMarkdown(input: PublishPostInput, nowIso: string): string {
  const title = input.title.trim();
  const body = input.body.trim();
  const encrypted = Boolean(input.encrypted);
  const isKvPrivate = Boolean(encrypted && input.encryptedStorage === 'kv');
  const encryptedPayload = isKvPrivate ? undefined : sanitizeEncryptedPayload(input.encryptedPayload);
  const isPreEncrypted = Boolean(encrypted && encryptedPayload);
  const isZeroLeakEncrypted = isKvPrivate || isPreEncrypted;
  if (encrypted && !isZeroLeakEncrypted) throw new Error('Missing private post content');
  const autoDesc = isZeroLeakEncrypted
    ? '该文章已加密，请输入访问密码解锁阅读。'
    : body
        .replace(/```[\s\S]*?```/g, '')
        .replace(/[#>*_`[\]()!-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
  const description = (input.description || '').trim() || autoDesc || title;
  const pubDate = sanitizeFrontmatterDate(input.pubDate, nowIso);
  const category = (input.category || '').trim() || '随笔';
  const tags = normalizeStringArray(input.tags);
  const cover = (input.cover || '').trim();
  const pinned = Boolean(input.pinned);
  const draft = Boolean(input.draft);
  const passwordHint = (input.passwordHint || '').trim();

  const lines: string[] = [
    '---',
    `title: ${yamlStr(title)}`,
    `description: ${yamlStr(description)}`,
    `pubDate: ${pubDate}`,
  ];
  if (input.updatedDate?.trim()) {
    lines.push(`updatedDate: ${sanitizeFrontmatterDate(input.updatedDate, nowIso)}`);
  }
  lines.push(`category: ${yamlStr(category)}`);
  if (tags.length > 0) {
    lines.push('tags:');
    for (const tag of tags) lines.push(`  - ${yamlStr(tag)}`);
  } else {
    lines.push('tags: []');
  }
  if (cover) lines.push(`cover: ${yamlStr(cover)}`);
  lines.push(`pinned: ${pinned ? 'true' : 'false'}`);
  lines.push(`draft: ${draft ? 'true' : 'false'}`);
  if (isKvPrivate) {
    lines.push('encrypted: true');
    lines.push('encryptedStorage: "kv"');
    if (input.privateRevision) lines.push(`privateRevision: ${yamlStr(input.privateRevision)}`);
    if (passwordHint) lines.push(`passwordHint: ${yamlStr(passwordHint)}`);
  } else if (isPreEncrypted && encryptedPayload) {
    lines.push('encrypted: true');
    lines.push('encryptedStorage: "inline"');
    lines.push('encryptedPayload:');
    lines.push(`  salt: ${yamlStr(encryptedPayload.salt)}`);
    lines.push(`  iv: ${yamlStr(encryptedPayload.iv)}`);
    lines.push(`  ciphertext: ${yamlStr(encryptedPayload.ciphertext)}`);
    lines.push(`  iterations: ${encryptedPayload.iterations || WORKER_PBKDF2_ITERATIONS}`);
    if (passwordHint) lines.push(`passwordHint: ${yamlStr(passwordHint)}`);
  }
  const finalBody = isKvPrivate ? KV_PLACEHOLDER : isPreEncrypted ? INLINE_PLACEHOLDER : body;
  lines.push('---', '', finalBody, '');
  return lines.join('\n');
}

export function buildMomentMarkdown(input: PublishMomentInput, nowIso: string): string {
  const body = input.body.trim();
  const pubDate = sanitizeFrontmatterDate(input.pubDate, nowIso);
  const location = (input.location || '').trim();
  const mood = (input.mood || '').trim();
  const tags = normalizeStringArray(input.tags);
  const images = normalizeStringArray(input.images);
  const pinned = Boolean(input.pinned);

  const lines: string[] = ['---', `pubDate: ${pubDate}`];
  if (location) lines.push(`location: ${yamlStr(location)}`);
  if (mood) lines.push(`mood: ${yamlStr(mood)}`);
  if (tags.length > 0) {
    lines.push('tags:');
    for (const tag of tags) lines.push(`  - ${yamlStr(tag)}`);
  } else {
    lines.push('tags: []');
  }
  if (images.length > 0) {
    lines.push('images:');
    for (const img of images) lines.push(`  - ${yamlStr(img)}`);
  } else {
    lines.push('images: []');
  }
  lines.push(`pinned: ${pinned ? 'true' : 'false'}`);
  lines.push('---', '', body, '');
  return lines.join('\n');
}

function getGitHubConfig(env: Env): { token: string; repo: string; branch: string } {
  return {
    token: env.GITHUB_TOKEN?.trim() || '',
    repo: env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO,
    branch: env.GITHUB_BRANCH?.trim() || DEFAULT_GITHUB_BRANCH,
  };
}

function encodeGitHubPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

async function githubRequest(
  token: string,
  endpoint: string,
  init?: RequestInit
): Promise<Response> {
  return fetch(`https://api.github.com${endpoint}`, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(12000),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Sonetto-Library-Admin-Worker',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
}

function privatePostKey(slug: string, revision?: string): string {
  return revision ? `private_post_v2:${slug}:${revision}` : `${PRIVATE_POST_KV_PREFIX}${slug}`;
}

interface AdminFile {
  path: string;
  sha: string;
  raw: string;
  htmlUrl: string;
  privateKey?: string;
  record?: PrivateKvPostRecord;
}

// Resolve the exact committed version again before saving. GitHub's conditional PUT
// then protects against another edit between this read and the commit.
async function readAdminFile(
  env: Env,
  path: string,
  expectedSha?: string,
  deleting = false
): Promise<AdminFile | Response> {
  const gh = getGitHubConfig(env);
  const res = await githubRequest(
    gh.token,
    `/repos/${gh.repo}/contents/${encodeGitHubPath(path)}?ref=${encodeURIComponent(gh.branch)}`
  );
  if (!res.ok) return jsonResponse({ error: `读取文件失败 (${res.status})` }, res.status === 404 ? 404 : 502);
  const data = (await res.json()) as { sha?: string; content?: string; html_url?: string };
  if (!data.content || !data.sha) return jsonResponse({ error: '文件正文或版本缺失，无法安全编辑。' }, 422);
  if (expectedSha && expectedSha !== data.sha) return jsonResponse({ error: '文章已有新版本，请重新加载。' }, 409);

  const file: AdminFile = { path, sha: data.sha, raw: base64ToUtf8(data.content), htmlUrl: data.html_url || '' };
  if (!path.startsWith('src/content/posts/')) return file;
  const frontmatter = file.raw.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!frontmatter) return jsonResponse({ error: '文章头部信息缺失，无法安全编辑。' }, 422);
  let meta: PublishPostInput;
  try {
    meta = parseYaml(frontmatter[1], { maxAliasCount: 0 });
    if (!meta || typeof meta !== 'object') throw new Error();
    const issue = protectionError(meta);
    if (issue) return jsonResponse({ error: issue }, 422);
  } catch {
    return jsonResponse({ error: '无法解析文章配置，请检查 Markdown 头部信息。' }, 422);
  }
  if (!meta.encrypted) return file;
  if (meta.encryptedStorage !== 'kv') {
    if (deleting) return file;
    return jsonResponse({ error: '旧版加密文章暂不支持后台编辑，请先在本地备份并迁移正文。' }, 409);
  }
  const kv = getSiteKv(env);
  if (!kv) return jsonResponse({ error: '私有 KV 未绑定，已暂停修改。' }, 503);
  const slug = path.slice('src/content/posts/'.length).replace(/\.(md|mdx)$/i, '');
  file.privateKey = privatePostKey(slug, meta.privateRevision);
  if (deleting) return file;
  let raw: string | null;
  try {
    raw = await kv.get(file.privateKey);
  } catch {
    return jsonResponse({ error: '私有正文读取失败，请稍后重试。' }, 503);
  }
  if (!raw) return jsonResponse({ error: '私有正文缺失或尚未同步，请稍后重新加载。' }, 409);
  try {
    const record = JSON.parse(raw) as PrivateKvPostRecord;
    if (record.version !== 1 || record.slug !== slug || !record.bodyMarkdown.trim() ||
        isPostPlaceholder(record.bodyMarkdown) || !record.passwordHash || !record.passwordSalt) {
      throw new Error();
    }
    file.record = record;
  } catch {
    return jsonResponse({ error: '私有正文记录不完整，已暂停编辑，请检查备份。' }, 422);
  }
  return file;
}

async function retirePrivateVersion(env: Env, key?: string, nextRevision?: string): Promise<string | undefined> {
  if (!key) return;
  const kv = getSiteKv(env);
  if (!kv) return '私有 KV 未绑定，旧版本未清理。';
  try {
    // Cached HTML can still request the prior revision during a rebuild. Keep
    // only a temporary pointer, never its body or the old password verifier.
    if (nextRevision) {
      await kv.put(key, JSON.stringify({ nextRevision }), { expirationTtl: 900 });
    } else {
      await kv.delete(key);
    }
  } catch {
    console.warn('Private post cleanup failed', { key });
    return `旧版本清理失败，请检查私有 KV 记录 ${key}。`;
  }
}

async function requireAdminAuth(request: Request, env: Env, requireGitHub = true): Promise<Response | null> {
  const adminPw = env.ADMIN_PASSWORD?.trim();
  const ghToken = env.GITHUB_TOKEN?.trim();
  if (!adminPw || (requireGitHub && !ghToken)) {
    return jsonResponse(
      {
        error: requireGitHub
          ? '后台尚未配置完整密钥，请在 Cloudflare Worker Secrets 中设置 ADMIN_PASSWORD 与 GITHUB_TOKEN'
          : '后台尚未配置管理密码，请在 Cloudflare Worker Secrets 中设置 ADMIN_PASSWORD',
      },
      503
    );
  }
  const cookieToken = getCookie(request, ADMIN_COOKIE_NAME);
  if (!cookieToken || !(await isAdminSessionActive(cookieToken, adminPw, env))) {
    return jsonResponse({ error: '登录已过期或未登录，请重新输入管理密码' }, 401);
  }
  return null;
}

async function handleAdminRoute(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '');
  const adminPw = env.ADMIN_PASSWORD?.trim() || '';
  const gh = getGitHubConfig(env);
  const missing: string[] = [];
  if (!adminPw) missing.push('ADMIN_PASSWORD');
  if (!gh.token) missing.push('GITHUB_TOKEN');
  const configured = missing.length === 0;
  const isHttps = url.protocol === 'https:';

  // Enforce same-origin CSRF defense-in-depth on all mutating admin routes
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (!isSameOriginBrowserRequest(request, url, true)) {
      return jsonResponse({ error: 'Cross-origin admin request rejected' }, 403);
    }
  }

  // 1. GET /api/admin/session (never leak repo/branch/secret names to unauthenticated callers)
  if (path === '/api/admin/session') {
    if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    const cookieToken = getCookie(request, ADMIN_COOKIE_NAME);
    const authenticated =
      Boolean(adminPw) && Boolean(cookieToken) && (await isAdminSessionActive(cookieToken, adminPw, env));
    return jsonResponse(
      authenticated
        ? {
            configured,
            missing,
            authenticated: true,
            repo: gh.repo,
            branch: gh.branch,
          }
        : {
            configured,
            authenticated: false,
          }
    );
  }

  // 2. POST /api/admin/login
  if (path === '/api/admin/login') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    if (!adminPw) {
      return jsonResponse({ error: '后台尚未配置管理密码，请检查 Cloudflare Secrets' }, 503);
    }
    if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
      return jsonResponse({ error: '请先完成人机安全验证后再登录' }, 403);
    }
    const kv = getSiteKv(env);
    const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim();
    const failKey = `${ADMIN_LOGIN_FAIL_PREFIX}${md5Hex(clientIp)}`;
    let failCount = 0;
    if (kv) {
      try {
        failCount = Math.max(0, Number(await kv.get(failKey)) || 0);
      } catch {}
      if (failCount >= ADMIN_LOGIN_MAX_FAILS) {
        return jsonResponse({ error: '登录尝试过于频繁，请 15 分钟后再试' }, 429);
      }
    }

    let body: { password?: string };
    try {
      body = (await request.json()) as { password?: string };
    } catch {
      return jsonResponse({ error: '请求格式错误' }, 400);
    }
    const inputPw = typeof body.password === 'string' ? body.password : '';
    if (!inputPw || !(await verifyAdminPassword(inputPw, adminPw))) {
      if (kv) {
        try {
          await kv.put(failKey, String(failCount + 1), { expirationTtl: ADMIN_LOGIN_WINDOW_SEC });
        } catch {}
      }
      return jsonResponse({ error: '管理密码错误' }, 401);
    }
    if (kv && failCount > 0) {
      try {
        await kv.delete(failKey);
      } catch {}
    }
    const sessionToken = await createAdminSessionToken(adminPw);
    return jsonResponse(
      { ok: true, repo: gh.repo, branch: gh.branch },
      200,
      'no-store',
      { 'Set-Cookie': buildSessionCookieHeader(sessionToken, ADMIN_SESSION_TTL_SEC, isHttps) }
    );
  }

  // 3. POST /api/admin/logout
  if (path === '/api/admin/logout') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    const existingCookie = getCookie(request, ADMIN_COOKIE_NAME);
    if (existingCookie && adminPw && (await verifyAdminSessionToken(existingCookie, adminPw))) {
      await revokeAdminSessionToken(existingCookie, env);
    }
    return jsonResponse(
      { ok: true },
      200,
      'no-store',
      { 'Set-Cookie': buildSessionCookieHeader('', 0, isHttps) }
    );
  }

  // All routes below require authenticated Admin session (R2 model routes do not require GITHUB_TOKEN)
  const isModelAdminRoute = path === '/api/admin/model' || path.startsWith('/api/admin/model/');
  const authErr = await requireAdminAuth(request, env, !isModelAdminRoute);
  if (authErr) return authErr;

  // 4. GET /api/admin/content?type=posts|moments
  if (path === '/api/admin/content') {
    if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    const type = url.searchParams.get('type') === 'moments' ? 'moments' : 'posts';
    const dir = `src/content/${type}`;
    const res = await githubRequest(
      gh.token,
      `/repos/${gh.repo}/contents/${encodeGitHubPath(dir)}?ref=${encodeURIComponent(gh.branch)}`
    );
    if (res.status === 404) {
      return jsonResponse({ type, items: [] });
    }
    if (!res.ok) {
      const errText = await res.text();
      return jsonResponse({ error: `读取 GitHub 目录失败 (${res.status})`, detail: errText.slice(0, 240) }, 502);
    }
    const rawItems = (await res.json()) as Array<{
      name?: string;
      path?: string;
      sha?: string;
      size?: number;
      type?: string;
      html_url?: string;
    }>;
    const items = (Array.isArray(rawItems) ? rawItems : [])
      .filter((item) => item.type === 'file' && item.name && /\.(md|mdx)$/i.test(item.name))
      .map((item) => ({
        name: item.name || '',
        slug: (item.name || '').replace(/\.(md|mdx)$/i, ''),
        path: item.path || '',
        sha: item.sha || '',
        size: Number(item.size || 0),
        htmlUrl: item.html_url || '',
      }))
      .sort((a, b) => b.name.localeCompare(a.name));
    return jsonResponse({ type, items });
  }

  // 5. GET /api/admin/file?path=... or DELETE /api/admin/file
  if (path === '/api/admin/file') {
    if (request.method === 'GET') {
      const targetPath = (url.searchParams.get('path') || '').trim();
      if (!isAllowedContentPath(targetPath)) {
        return jsonResponse({ error: '不允许访问该路径' }, 400);
      }
      const file = await readAdminFile(env, targetPath);
      if (file instanceof Response) return file;
      const { path, sha, raw, htmlUrl, record } = file;
      return jsonResponse({
        path, sha, raw, htmlUrl,
        ...(record ? { encryptedStorage: 'kv', privateBody: record.bodyMarkdown, hasStoredPassword: true } : {}),
      });
    }

    if (request.method === 'DELETE') {
      let body: { path?: string; sha?: string };
      try {
        body = (await request.json()) as { path?: string; sha?: string };
      } catch {
        return jsonResponse({ error: '请求格式错误' }, 400);
      }
      const targetPath = (body.path || '').trim();
      const sha = (body.sha || '').trim();
      if (!isAllowedContentPath(targetPath) || !sha) {
        return jsonResponse({ error: '缺少有效文件路径或 SHA' }, 400);
      }
      const file = targetPath.startsWith('src/content/posts/') ? await readAdminFile(env, targetPath, sha, true) : null;
      if (file instanceof Response) return file;
      const res = await githubRequest(
        gh.token,
        `/repos/${gh.repo}/contents/${encodeGitHubPath(targetPath)}`,
        {
          method: 'DELETE',
          body: JSON.stringify({
            message: `chore(admin): delete ${targetPath}`,
            sha,
            branch: gh.branch,
          }),
        }
      );
      if (!res.ok) {
        const errText = await res.text();
        return jsonResponse({ error: `删除失败 (${res.status})`, detail: errText.slice(0, 240) }, 502);
      }
      const warning = await retirePrivateVersion(env, file?.privateKey);
      const data = (await res.json()) as { commit?: { html_url?: string } };
      return jsonResponse({ ok: true, path: targetPath, commitUrl: data.commit?.html_url || '', warning });
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  // 6. POST /api/admin/publish
  if (path === '/api/admin/publish') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: '请求格式错误' }, 400);
    }

    const kind = payload.kind === 'moment' ? 'moment' : payload.kind === 'post' ? 'post' : null;
    if (!kind) return jsonResponse({ error: '无效的发布类型' }, 400);

    const { iso: nowIso, stamp } = formatNowPartsUtc8();
    const existingPath = typeof payload.existingPath === 'string' ? payload.existingPath.trim() : '';
    const existingSha = typeof payload.sha === 'string' ? payload.sha.trim() : '';
    if (Boolean(existingPath) !== Boolean(existingSha)) return jsonResponse({ error: '缺少文件路径或版本。' }, 400);
    const isEditing = Boolean(existingPath && existingSha);

    if (isEditing) {
      const expectedPrefix = kind === 'post' ? 'src/content/posts/' : 'src/content/moments/';
      if (!isAllowedContentPath(existingPath) || !existingPath.startsWith(expectedPrefix)) {
        return jsonResponse({ error: '不允许修改该文件路径或类型不匹配' }, 400);
      }
    }

    let targetPath: string;
    let markdown: string;
    let commitMsg: string;
    let sitePath: string;
    let pendingKvRecord: { kv: KVNamespaceLike; key: string; value: string } | null = null;
    let previousPrivateKey: string | undefined;
    let privateRevision: string | undefined;

    if (kind === 'post') {
      const title = typeof payload.title === 'string' ? payload.title.trim() : '';
      const bodyText = typeof payload.body === 'string' ? payload.body.trim() : '';
      const wantsEncrypted = Boolean(payload.encrypted);
      const rawPassword = typeof payload.password === 'string' ? payload.password.trim() : '';
      const requestedStorage = payload.storage === 'inline' ? 'inline' : 'kv';
      let encryptedPayload = sanitizeEncryptedPayload(payload.encryptedPayload);

      if (!title) return jsonResponse({ error: '请填写文章标题' }, 400);
      if (isPostPlaceholder(bodyText)) {
        return jsonResponse({ error: '无法保存私密文章占位符，请重新读取正文。' }, 422);
      }
      if (wantsEncrypted && rawPassword.length > POST_PASSWORD_MAX) {
        return jsonResponse({ error: `访问密码最多 ${POST_PASSWORD_MAX} 个字符。` }, 400);
      }

      const rawSlug = typeof payload.slug === 'string' ? payload.slug : '';
      const slug = sanitizeSlug(rawSlug, `post-${stamp}`);
      targetPath = isEditing ? existingPath : `src/content/posts/${slug}.md`;
      const finalSlug = targetPath.replace(/^src\/content\/posts\//, '').replace(/\.(md|mdx)$/i, '');
      sitePath = `/posts/${finalSlug}`;

      const kv = getSiteKv(env);
      const previous = isEditing ? await readAdminFile(env, targetPath, existingSha) : null;
      if (previous instanceof Response) return previous;
      previousPrivateKey = previous?.privateKey;
      if (previousPrivateKey && !wantsEncrypted && payload.confirmPublic !== true) {
        return jsonResponse({ error: '请确认将私密正文提交到公开仓库。' }, 409);
      }
      let resolvedStorage: 'kv' | 'inline' | undefined;

      if (wantsEncrypted) {
        if (requestedStorage === 'kv') {
          if (!kv) return jsonResponse({ error: '私有 KV 未绑定，请配置后重新提交。' }, 503);
          if (!bodyText) return jsonResponse({ error: '请填写文章正文' }, 400);
          let passwordSalt = '';
          let passwordHash = '';
          if (rawPassword) {
            const hashed = await hashPrivatePostPassword(rawPassword);
            passwordSalt = hashed.salt;
            passwordHash = hashed.hash;
          } else if (previous?.record) {
            passwordSalt = previous.record.passwordSalt;
            passwordHash = previous.record.passwordHash;
          }
          if (!passwordSalt || !passwordHash) {
            return jsonResponse({ error: '加密文章请填写访问密码' }, 400);
          }
          const kvRecord: PrivateKvPostRecord = {
            version: 1,
            slug: finalSlug,
            passwordSalt,
            passwordHash,
            bodyMarkdown: bodyText,
            bodyHtml: renderEncryptedMarkdownInWorker(bodyText),
            updatedAt: nowIso,
          };
          privateRevision = crypto.randomUUID().replaceAll('-', '');
          pendingKvRecord = { kv, key: privatePostKey(finalSlug, privateRevision), value: JSON.stringify(kvRecord) };
          resolvedStorage = 'kv';
        } else {
          if (!encryptedPayload) {
            if (!rawPassword) return jsonResponse({ error: '加密文章请填写访问密码' }, 400);
            if (!bodyText) return jsonResponse({ error: '请填写文章正文' }, 400);
            encryptedPayload = await encryptPostMarkdownInWorker(bodyText, rawPassword);
          }
          resolvedStorage = 'inline';
        }
      } else {
        if (!bodyText) return jsonResponse({ error: '请填写文章正文' }, 400);
      }

      markdown = buildPostMarkdown(
        {
          title,
          description: typeof payload.description === 'string' ? payload.description : '',
          pubDate: typeof payload.pubDate === 'string' && payload.pubDate.trim() ? payload.pubDate : nowIso,
          updatedDate: isEditing ? nowIso : undefined,
          category: typeof payload.category === 'string' ? payload.category : '随笔',
          tags: (payload.tags as string[] | string | undefined) || [],
          cover: typeof payload.cover === 'string' ? payload.cover : '',
          pinned: Boolean(payload.pinned),
          draft: Boolean(payload.draft),
          encrypted: wantsEncrypted,
          encryptedStorage: resolvedStorage,
          privateRevision,
          encryptedPayload: resolvedStorage === 'inline' ? encryptedPayload : undefined,
          passwordHint: typeof payload.passwordHint === 'string' ? payload.passwordHint : '',
          body: wantsEncrypted ? '' : bodyText,
        },
        nowIso
      );
      commitMsg = isEditing ? `content(post): update ${title}` : `content(post): publish ${title}`;
    } else {
      const bodyText = typeof payload.body === 'string' ? payload.body.trim() : '';
      if (!bodyText) return jsonResponse({ error: '请填写动态内容' }, 400);

      targetPath = isEditing ? existingPath : `src/content/moments/${stamp}.md`;
      sitePath = '/moments';

      markdown = buildMomentMarkdown(
        {
          pubDate: typeof payload.pubDate === 'string' && payload.pubDate.trim() ? payload.pubDate : nowIso,
          location: typeof payload.location === 'string' ? payload.location : '',
          mood: typeof payload.mood === 'string' ? payload.mood : '',
          tags: (payload.tags as string[] | string | undefined) || [],
          images: (payload.images as string[] | string | undefined) || [],
          pinned: Boolean(payload.pinned),
          body: bodyText,
        },
        nowIso
      );
      const previewText = bodyText.replace(/\s+/g, ' ').slice(0, 32);
      commitMsg = isEditing ? `content(moment): update ${targetPath}` : `content(moment): ${previewText}`;
    }

    // Prevent accidental overwrite when creating a brand-new post with an existing slug
    if (!isEditing) {
      const checkRes = await githubRequest(
        gh.token,
        `/repos/${gh.repo}/contents/${encodeGitHubPath(targetPath)}?ref=${encodeURIComponent(gh.branch)}`
      );
      if (checkRes.ok) {
        return jsonResponse(
          { error: `文件 ${targetPath} 已存在，请更换自定义链接名（Slug）或在「内容管理」中编辑` },
          409
        );
      }
      if (checkRes.status !== 404) return jsonResponse({ error: '无法确认文件是否已存在，请重试。' }, 502);
    }

    const putBody: Record<string, string> = {
      message: commitMsg,
      content: utf8ToBase64(markdown),
      branch: gh.branch,
    };
    if (isEditing) putBody.sha = existingSha;

    // Stage an immutable version first. A failed KV write cannot create a broken
    // GitHub entry, and a rejected GitHub write cannot overwrite the active body.
    if (pendingKvRecord) {
      try {
        await pendingKvRecord.kv.put(pendingKvRecord.key, pendingKvRecord.value);
      } catch {
        return jsonResponse({ error: '写入私有正文失败，尚未提交到 GitHub，请重试。' }, 502);
      }
    }
    let putRes: Response;
    try {
      putRes = await githubRequest(gh.token, `/repos/${gh.repo}/contents/${encodeGitHubPath(targetPath)}`, {
        method: 'PUT',
        body: JSON.stringify(putBody),
      });
    } catch {
      // A lost response does not prove that GitHub rejected the commit.
      return jsonResponse({ error: '提交结果未知，请先刷新内容列表确认版本，已保留私有正文。' }, 502);
    }
    if (!putRes.ok) {
      const warning = putRes.status < 500
        ? await retirePrivateVersion(env, pendingKvRecord?.key)
        : '提交结果未知，请刷新内容列表确认版本。';
      const error = `提交到 GitHub 失败 (${putRes.status})${warning || ''}`;
      return jsonResponse({ error }, putRes.status === 409 ? 409 : 502);
    }

    const putData = (await putRes.json()) as {
      content?: { path?: string; sha?: string };
      commit?: { html_url?: string };
    };
    const warning = await retirePrivateVersion(env, previousPrivateKey, payload.draft ? undefined : privateRevision);
    return jsonResponse({
      ok: true,
      path: putData.content?.path || targetPath,
      sha: putData.content?.sha || '',
      commitUrl: putData.commit?.html_url || '',
      sitePath,
      encryptedStorage: pendingKvRecord ? 'kv' : undefined,
      warning,
    });
  }

  // 7. POST /api/admin/upload-image
  if (path === '/api/admin/upload-image') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    let bytes: Uint8Array;
    let origName = 'image.png';

    const contentType = request.headers.get('Content-Type') || '';
    if (contentType.includes('multipart/form-data')) {
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return jsonResponse({ error: '表单数据解析失败' }, 400);
      }
      const file = form.get('file');
      if (!file || typeof file === 'string') {
        return jsonResponse({ error: '未选择图片文件' }, 400);
      }
      origName = file.name || 'image.png';
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      let body: { filename?: string; base64?: string };
      try {
        body = (await request.json()) as { filename?: string; base64?: string };
      } catch {
        return jsonResponse({ error: '请求格式错误' }, 400);
      }
      origName = body.filename || 'image.png';
      const rawB64 = (body.base64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      if (!rawB64) return jsonResponse({ error: '缺少图片数据' }, 400);
      try {
        const bin = atob(rawB64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } catch {
        return jsonResponse({ error: '图片 Base64 数据格式无效' }, 400);
      }
    }

    if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
      return jsonResponse({ error: '图片大小须在 1B ~ 5MB 之间' }, 400);
    }

    const extMatch = origName.toLowerCase().match(/\.([a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : 'png';
    if (!ALLOWED_IMAGE_EXTS.has(ext)) {
      return jsonResponse({ error: `仅支持上传 ${Array.from(ALLOWED_IMAGE_EXTS).join(', ')} 格式图片` }, 400);
    }

    const { stamp } = formatNowPartsUtc8();
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const filename = `${stamp}-${rand}.${ext}`;
    const targetPath = `public/images/uploads/${filename}`;
    const publicUrl = `/images/uploads/${filename}`;

    const putRes = await githubRequest(
      gh.token,
      `/repos/${gh.repo}/contents/${encodeGitHubPath(targetPath)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: `assets(admin): upload ${filename}`,
          content: bytesToBase64(bytes),
          branch: gh.branch,
        }),
      }
    );

    if (!putRes.ok) {
      const errText = await putRes.text();
      return jsonResponse({ error: `上传图片到 GitHub 失败 (${putRes.status})`, detail: errText.slice(0, 240) }, 502);
    }

    const putData = (await putRes.json()) as { commit?: { html_url?: string } };
    return jsonResponse({
      ok: true,
      path: targetPath,
      url: publicUrl,
      commitUrl: putData.commit?.html_url || '',
    });
  }

  // 8. GET & POST /api/admin/collection (gallery | anime | projects | friends)
  if (path === '/api/admin/collection') {
    if (request.method === 'GET') {
      const name = parseCollectionName(url.searchParams.get('name'));
      if (!name) return jsonResponse({ error: '无效的数据模块名称' }, 400);
      const meta = ADMIN_COLLECTION_META[name];
      const loaded = await readGitHubJsonCollection(gh, meta.filePath);
      if (!loaded.ok) return jsonResponse({ error: loaded.error }, loaded.status);
      return jsonResponse({
        ok: true,
        name,
        path: meta.filePath,
        sitePath: meta.sitePath,
        sha: loaded.sha,
        items: loaded.items,
      });
    }

    if (request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: '请求格式错误' }, 400);
      }

      const name = parseCollectionName(body.name);
      if (!name) return jsonResponse({ error: '无效的数据模块名称' }, 400);
      const action = typeof body.action === 'string' ? body.action.trim() : 'upsert';
      const matchKey = typeof body.matchKey === 'string' ? body.matchKey.trim() : '';
      const meta = ADMIN_COLLECTION_META[name];

      const loaded = await readGitHubJsonCollection(gh, meta.filePath);
      if (!loaded.ok) return jsonResponse({ error: loaded.error }, loaded.status);

      const nextItems = [...loaded.items];
      const { iso: nowIso, stamp } = formatNowPartsUtc8();
      let commitMsg = '';

      if (action === 'delete') {
        if (!matchKey) return jsonResponse({ error: '缺少待删除条目 ID/标识' }, 400);
        const idx = nextItems.findIndex((entry) => getCollectionMatchKey(name, entry) === matchKey);
        if (idx === -1) return jsonResponse({ error: '未找到要删除的条目，可能已被移除' }, 404);
        const removed = nextItems.splice(idx, 1)[0];
        const removedLabel = String(removed.title || removed.name || matchKey);
        commitMsg = `content(${name}): remove ${removedLabel}`;
      } else if (action === 'bump-episode') {
        if (name !== 'anime') return jsonResponse({ error: '仅追番模块支持快捷 +1 集' }, 400);
        if (!matchKey) return jsonResponse({ error: '缺少番剧 ID' }, 400);
        const idx = nextItems.findIndex((entry) => getCollectionMatchKey('anime', entry) === matchKey);
        if (idx === -1) return jsonResponse({ error: '未找到该番剧条目' }, 404);
        const cur = { ...nextItems[idx] };
        const total = Number(cur.totalEpisodes) || 0;
        const curWatched = Number(cur.watchedEpisodes) || 0;
        const nextWatched = total > 0 ? Math.min(total, curWatched + 1) : curWatched + 1;
        cur.watchedEpisodes = nextWatched;
        if (total > 0 && nextWatched >= total) {
          cur.status = 'completed';
        } else if (cur.status === 'planned' || cur.status === 'onhold') {
          cur.status = 'watching';
        }
        nextItems[idx] = cur;
        commitMsg = `content(anime): ${String(cur.title || matchKey)} ep ${nextWatched}${total > 0 ? `/${total}` : ''}`;
      } else if (action === 'upsert') {
        const rawItem = body.item && typeof body.item === 'object' ? (body.item as Record<string, unknown>) : null;
        if (!rawItem) return jsonResponse({ error: '缺少条目数据' }, 400);

        const existingIdx = matchKey
          ? nextItems.findIndex((entry) => getCollectionMatchKey(name, entry) === matchKey)
          : -1;
        const preserveId =
          existingIdx >= 0 && name !== 'friends' ? getCollectionMatchKey(name, nextItems[existingIdx]) : undefined;

        const sanitized = sanitizeCollectionItem(name, rawItem, nowIso, stamp, preserveId);
        if (sanitized.error || !sanitized.item) {
          return jsonResponse({ error: sanitized.error || '数据校验未通过' }, 400);
        }

        const newItem = sanitized.item;
        const newKey = getCollectionMatchKey(name, newItem);

        if (existingIdx >= 0) {
          // Ensure friends URL edit doesn't duplicate another entry
          if (
            name === 'friends' &&
            nextItems.some((entry, i) => i !== existingIdx && getCollectionMatchKey('friends', entry) === newKey)
          ) {
            return jsonResponse({ error: '该站点链接已存在于社交列表中' }, 409);
          }
          nextItems[existingIdx] = newItem;
          commitMsg = `content(${name}): update ${sanitized.label || newKey}`;
        } else {
          if (name === 'friends') {
            if (nextItems.some((entry) => getCollectionMatchKey('friends', entry) === newKey)) {
              return jsonResponse({ error: '该站点链接已存在于社交列表中' }, 409);
            }
          } else if (nextItems.some((entry) => getCollectionMatchKey(name, entry) === newKey)) {
            newItem.id = `${newKey}-${stamp.slice(-6)}`;
          }
          nextItems.unshift(newItem);
          commitMsg = `content(${name}): add ${sanitized.label || newKey}`;
        }
      } else {
        return jsonResponse({ error: '不支持的操作类型' }, 400);
      }

      const jsonText = `${JSON.stringify(nextItems, null, 2)}\n`;
      const putBody: Record<string, string> = {
        message: commitMsg,
        content: utf8ToBase64(jsonText),
        branch: gh.branch,
      };
      if (loaded.sha) putBody.sha = loaded.sha;

      const putRes = await githubRequest(
        gh.token,
        `/repos/${gh.repo}/contents/${encodeGitHubPath(meta.filePath)}`,
        {
          method: 'PUT',
          body: JSON.stringify(putBody),
        }
      );

      if (!putRes.ok) {
        const errText = await putRes.text();
        return jsonResponse({ error: `保存到 GitHub 失败 (${putRes.status})`, detail: errText.slice(0, 240) }, 502);
      }

      const putData = (await putRes.json()) as {
        content?: { sha?: string; path?: string };
        commit?: { html_url?: string };
      };
      return jsonResponse({
        ok: true,
        name,
        path: putData.content?.path || meta.filePath,
        sitePath: meta.sitePath,
        sha: putData.content?.sha || '',
        commitUrl: putData.commit?.html_url || '',
        items: nextItems,
      });
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  // 9. GET /api/admin/bangumi-search?q=...&kind=anime|all
  if (path === '/api/admin/bangumi-search') {
    if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    const q = (url.searchParams.get('q') || '').trim();
    const kind = url.searchParams.get('kind') === 'all' ? 'all' : 'anime';
    return handleBangumiSearch(q, kind);
  }

  // 10. POST /api/admin/rss-probe — auto-detect title, siteUrl, icon, description from RSS/Atom URL
  if (path === '/api/admin/rss-probe') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    let body: { feedUrl?: string };
    try {
      body = (await request.json()) as { feedUrl?: string };
    } catch {
      return jsonResponse({ error: '请求格式错误' }, 400);
    }
    const rawFeedUrl = typeof body.feedUrl === 'string' ? body.feedUrl.trim() : '';
    const safeUrl = toHttpsUrl(rawFeedUrl);
    if (!safeUrl || !isSafePublicHttpsUrl(safeUrl)) {
      return jsonResponse({ error: '请输入有效的公网 HTTPS RSS/Atom 地址' }, 400);
    }
    try {
      let currentUrl = safeUrl;
      let upstream: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        if (!isSafePublicHttpsUrl(currentUrl)) {
          return jsonResponse({ error: '拦截到不安全的重定向目标地址' }, 400);
        }
        const res = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(9000),
          headers: {
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
            'User-Agent': 'SonettoLibraryRSS/1.0 (+https://sonetto.wiki/rss)',
          },
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc) {
            upstream = res;
            break;
          }
          currentUrl = toHttpsUrl(new URL(loc, currentUrl).toString());
          continue;
        }
        upstream = res;
        break;
      }
      if (!upstream || !upstream.ok) {
        return jsonResponse({ error: `拉取订阅源失败 (HTTP ${upstream?.status ?? 502})` }, 502);
      }
      const xml = await readTextWithLimit(upstream, 2 * 1024 * 1024);
      if (!xml) return jsonResponse({ error: '订阅源响应超出 2MB 安全上限' }, 413);
      const finalUrl = currentUrl;
      const origin = new URL(finalUrl).origin;
      const parsed = parseRssOrAtomXml(xml, 'probe', finalUrl, origin);
      return jsonResponse({
        ok: true,
        feedUrl: finalUrl,
        name: parsed.title || new URL(finalUrl).hostname,
        siteUrl: parsed.siteUrl || origin,
        iconUrl: parsed.icon || '',
        description: parsed.description || '',
        itemCount: parsed.items.length,
        latestTitle: parsed.items[0]?.title || '',
      });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : '无法解析该 RSS 地址' },
        502
      );
    }
  }

  // 11. GET & POST /api/admin/announcement — read/edit src/data/announcement.json
  if (path === '/api/admin/announcement') {
    const filePath = 'src/data/announcement.json';
    if (request.method === 'GET') {
      const res = await githubRequest(
        gh.token,
        `/repos/${gh.repo}/contents/${encodeGitHubPath(filePath)}?ref=${encodeURIComponent(gh.branch)}`
      );
      if (res.status === 404) {
        return jsonResponse({
          ok: true,
          path: filePath,
          sha: '',
          announcement: { enabled: true, dismissible: true, title: '站点公告', content: '', link: undefined },
        });
      }
      if (!res.ok) {
        return jsonResponse({ error: `读取 ${filePath} 失败 (${res.status})` }, 502);
      }
      const data = (await res.json()) as { sha?: string; content?: string };
      let parsed: Record<string, unknown> = {};
      try {
        parsed = data.content ? (JSON.parse(base64ToUtf8(data.content)) as Record<string, unknown>) : {};
      } catch {
        return jsonResponse({ error: `${filePath} JSON 格式损坏` }, 500);
      }
      return jsonResponse({ ok: true, path: filePath, sha: data.sha || '', announcement: parsed });
    }

    if (request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: '请求格式错误' }, 400);
      }
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
      const content = typeof body.content === 'string' ? body.content.trim().slice(0, 400) : '';
      if (!title) return jsonResponse({ error: '请填写公告标题' }, 400);
      if (!content) return jsonResponse({ error: '请填写公告正文' }, 400);
      const linkText = typeof body.linkText === 'string' ? body.linkText.trim().slice(0, 60) : '';
      const linkHref = typeof body.linkHref === 'string' ? body.linkHref.trim().slice(0, 300) : '';
      if (linkHref && !isSafeAssetOrHttpUrl(linkHref)) {
        return jsonResponse({ error: '公告按钮链接须以 / 或 http(s):// 开头' }, 400);
      }

      const nextAnnouncement: Record<string, unknown> = {
        enabled: body.enabled !== false,
        dismissible: body.dismissible !== false,
        title,
        content,
      };
      if (linkText && linkHref) {
        nextAnnouncement.link = { text: linkText, href: linkHref };
      }

      let currentSha = '';
      const curRes = await githubRequest(
        gh.token,
        `/repos/${gh.repo}/contents/${encodeGitHubPath(filePath)}?ref=${encodeURIComponent(gh.branch)}`
      );
      if (curRes.ok) {
        const curData = (await curRes.json()) as { sha?: string };
        currentSha = curData.sha || '';
      }

      const putBody: Record<string, string> = {
        message: `content(announcement): update ${title}`,
        content: utf8ToBase64(`${JSON.stringify(nextAnnouncement, null, 2)}\n`),
        branch: gh.branch,
      };
      if (currentSha) putBody.sha = currentSha;

      const putRes = await githubRequest(
        gh.token,
        `/repos/${gh.repo}/contents/${encodeGitHubPath(filePath)}`,
        { method: 'PUT', body: JSON.stringify(putBody) }
      );
      if (!putRes.ok) {
        const errText = await putRes.text();
        return jsonResponse({ error: `保存公告失败 (${putRes.status})`, detail: errText.slice(0, 240) }, 502);
      }
      const putData = (await putRes.json()) as { commit?: { html_url?: string }; content?: { sha?: string } };
      return jsonResponse({
        ok: true,
        path: filePath,
        sitePath: '/',
        sha: putData.content?.sha || '',
        commitUrl: putData.commit?.html_url || '',
        announcement: nextAnnouncement,
      });
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  // 12. GET & DELETE /api/admin/model — inspect or clear private Cloudflare R2 3D model
  if (path === '/api/admin/model') {
    const modelBucket = getModelR2Bucket(env);
    if (request.method === 'GET') {
      if (!modelBucket) {
        return jsonResponse({
          ok: true,
          r2Bound: false,
          available: false,
          manifest: null,
          fallbackEntry: env.MODEL_ASSET_ENTRY?.trim() || DEFAULT_MODEL_R2_ENTRY,
          modelUrl: '',
        });
      }
      const resolved = await resolveActiveModelStatus(env);
      return jsonResponse({
        ok: true,
        r2Bound: true,
        available: resolved.available,
        manifest: resolved.manifest,
        fallbackEntry: resolved.entryKey,
        managed: Boolean(resolved.manifest && modelVersionPrefix(resolved.manifest.entryKey)),
        modelUrl: resolved.modelUrl,
      });
    }

    if (request.method === 'DELETE') {
      if (!modelBucket) {
        return jsonResponse({ error: '尚未在 Cloudflare 绑定 R2 存储桶（变量名：MODEL_R2）' }, 503);
      }
      try {
        // Only remove explicitly listed files inside a managed version. Manual
        // models discovered elsewhere in the bucket never imply ownership.
        const manifest = await readModelR2Manifest(modelBucket, true);
        const prefix = url.searchParams.get('prefix');
        if (prefix !== null) {
          if (!MODEL_VERSION_DIR.test(prefix)) return jsonResponse({ error: '非法版本目录' }, 400);
          if (manifest?.entryKey.startsWith(prefix)) {
            return jsonResponse({ error: '当前模型正在使用此版本，无法清理。' }, 409);
          }
          const body = await request.json().catch(() => null) as { keys?: unknown } | null;
          if (!Array.isArray(body?.keys) || body.keys.length > MAX_MODEL_MANIFEST_FILES) {
            return jsonResponse({ error: '请指定本次上传的文件清单。' }, 400);
          }
          const deletedCount = await deleteModelFiles(modelBucket, prefix, body.keys);
          return jsonResponse({ ok: true, deletedCount });
        }

        const activePrefix = manifest && modelVersionPrefix(manifest.entryKey);
        if (!manifest || !activePrefix) {
          return jsonResponse({ error: '没有可由后台删除的版本，手动上传的文件请在 R2 中管理。' }, 409);
        }
        if (url.searchParams.get('entryKey') !== manifest.entryKey) {
          return jsonResponse({ error: '当前版本已变更，请刷新后重新确认。' }, 409);
        }
        const deletedCount = await removeManifestFiles(modelBucket, manifest);
        await modelBucket.delete(MODEL_R2_MANIFEST_KEY);
        return jsonResponse({ ok: true, deletedCount });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? `清空失败：${err.message}` : '清空 R2 模型文件失败' },
          502
        );
      }
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  // 13. PUT /api/admin/model/file?key=mmd/... — upload a single extracted model/texture file to R2
  if (path === '/api/admin/model/file') {
    const modelBucket = getModelR2Bucket(env);
    if (request.method !== 'PUT' && request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }
    if (!modelBucket) {
      return jsonResponse({ error: '尚未在 Cloudflare 绑定 R2 存储桶（变量名：MODEL_R2）' }, 503);
    }
    const rawKey = url.searchParams.get('key') || '';
    const key = normalizeModelR2Key(rawKey, true);
    if (!key || !modelVersionPrefix(key)) {
      return jsonResponse({ error: '非法文件路径或不支持的文件扩展名' }, 400);
    }
    const contentLen = Number(request.headers.get('Content-Length') || '0');
    if (Number.isFinite(contentLen) && contentLen > MAX_MODEL_FILE_BYTES) {
      return jsonResponse({ error: `单文件体积超出限制（最大 ${Math.round(MAX_MODEL_FILE_BYTES / 1024 / 1024)} MB）` }, 413);
    }
    try {
      const contentType = guessModelAssetContentType(key);
      // Stream directly to R2 when Content-Length is known & bounded (avoids 2x RAM spike on large .pmx files)
      if (request.body && Number.isFinite(contentLen) && contentLen > 0 && contentLen <= MAX_MODEL_FILE_BYTES) {
        const { readable, writable } = new FixedLengthStream(contentLen);
        await Promise.all([
          request.body.pipeTo(writable),
          modelBucket.put(key, readable, { httpMetadata: { contentType } }),
        ]);
        return jsonResponse({ ok: true, key, size: contentLen });
      }

      const bytes = await readBytesWithLimit(new Response(request.body), MAX_MODEL_FILE_BYTES);
      if (bytes === null) {
        return jsonResponse({ error: `单文件体积超出限制（最大 ${Math.round(MAX_MODEL_FILE_BYTES / 1024 / 1024)} MB）` }, 413);
      }
      if (bytes.byteLength === 0) {
        return jsonResponse({ error: '文件内容为空' }, 400);
      }
      await modelBucket.put(key, bytes, {
        httpMetadata: { contentType },
      });
      return jsonResponse({ ok: true, key, size: bytes.byteLength });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? `写入 R2 失败：${err.message}` : '写入 R2 失败' },
        502
      );
    }
  }

  // 14. POST /api/admin/model/manifest — atomically activate uploaded model & clean up stale files
  if (path === '/api/admin/model/manifest') {
    const modelBucket = getModelR2Bucket(env);
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }
    if (!modelBucket) {
      return jsonResponse({ error: '尚未在 Cloudflare 绑定 R2 存储桶（变量名：MODEL_R2）' }, 503);
    }
    let body: {
      modelName?: string;
      entryKey?: string;
      files?: Array<{ key?: string; size?: number }>;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: '请求格式错误' }, 400);
    }

    const entryKey = normalizeModelR2Key(typeof body.entryKey === 'string' ? body.entryKey : '', true);
    const versionDir = entryKey && modelVersionPrefix(entryKey);
    if (!entryKey || !versionDir || !/\.(pmx|pmd)$/i.test(entryKey)) {
      return jsonResponse({ error: '入口模型必须位于独立的上传版本目录。' }, 400);
    }

    if (Array.isArray(body.files) && body.files.length > MAX_MODEL_MANIFEST_FILES) {
      return jsonResponse({ error: `模型资源文件数量超出上限（最多 ${MAX_MODEL_MANIFEST_FILES} 个）` }, 400);
    }

    const entryHead = await modelBucket.head(entryKey);
    if (!entryHead) {
      return jsonResponse({ error: '入口模型文件尚未上传到 R2，请重试' }, 400);
    }

    const cleanFiles: Array<{ key: string; size: number }> = [];
    const seenFiles = new Set<string>();
    if (Array.isArray(body.files)) {
      for (const item of body.files) {
        if (!item || typeof item.key !== 'string') continue;
        const normalized = normalizeModelR2Key(item.key, true);
        if (!normalized || !normalized.startsWith(versionDir)) {
          return jsonResponse({ error: '清单中的文件必须属于同一版本。' }, 400);
        }
        if (seenFiles.has(normalized)) continue;
        seenFiles.add(normalized);
        cleanFiles.push({
          key: normalized,
          size: Math.max(0, Math.round(Number(item.size) || 0)),
        });
      }
    }
    if (!seenFiles.has(entryKey)) {
      cleanFiles.unshift({ key: entryKey, size: entryHead.size });
    }

    const totalBytes = cleanFiles.reduce((sum, f) => sum + f.size, 0);
    const modelName = (typeof body.modelName === 'string' ? body.modelName.trim().slice(0, 80) : '') || '3D 模型';
    const manifest: ModelR2Manifest = {
      version: 1,
      modelName,
      entryKey,
      files: cleanFiles,
      totalBytes,
      updatedAt: new Date().toISOString(),
    };

    let previous: ModelR2Manifest | null;
    try {
      previous = await readModelR2Manifest(modelBucket, true);
      await modelBucket.put(MODEL_R2_MANIFEST_KEY, JSON.stringify(manifest), {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
      });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? `保存模型清单失败：${err.message}` : '保存模型清单失败' },
        502
      );
    }

    let cleanedCount = 0;
    try {
      if (previous && modelVersionPrefix(previous.entryKey) !== versionDir) {
        cleanedCount = await removeManifestFiles(modelBucket, previous);
      }
    } catch {
      // Non-fatal: active manifest already points to the new versioned folder
    }

    return jsonResponse({
      ok: true,
      manifest,
      modelUrl: buildModelAssetUrl(entryKey),
      cleanedCount,
    });
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}

const ADMIN_COLLECTION_META = {
  gallery: { filePath: 'src/data/gallery.json', sitePath: '/gallery', label: '图片展览室' },
  anime: { filePath: 'src/data/anime.json', sitePath: '/anime', label: '追番与观影' },
  projects: { filePath: 'src/data/projects.json', sitePath: '/projects', label: '开源项目' },
  friends: { filePath: 'src/data/friends.json', sitePath: '/friends', label: '社交友链' },
  playlists: { filePath: 'src/data/playlists.json', sitePath: '/music', label: '音乐歌单' },
  rss: { filePath: 'src/data/rss.json', sitePath: '/rss', label: 'RSS 订阅源' },
} as const;

type AdminCollectionName = keyof typeof ADMIN_COLLECTION_META;

const ALLOWED_PROJECT_ICONS = new Set([
  'palette',
  'code',
  'auto_awesome',
  'cloud',
  'apps',
  'bolt',
  'globe',
  'book',
  'star',
  'music_note',
  'photo_library',
  'movie',
  'share',
  'tune',
]);

function isSafeAssetOrHttpUrl(raw: string): boolean {
  const s = raw.trim();
  return /^https?:\/\/\S+$/i.test(s) || /^\/\S*$/.test(s);
}

function isSafeHttpOnlyUrl(raw: string): boolean {
  return /^https?:\/\/\S+$/i.test(raw.trim());
}

function parseCollectionName(raw: unknown): AdminCollectionName | null {
  if (
    raw === 'gallery' ||
    raw === 'anime' ||
    raw === 'projects' ||
    raw === 'friends' ||
    raw === 'playlists' ||
    raw === 'rss'
  ) {
    return raw;
  }
  return null;
}

function sanitizeCollectionItem(
  name: AdminCollectionName,
  raw: Record<string, unknown>,
  nowIso: string,
  stamp: string,
  existingId?: string
): { item?: Record<string, unknown>; label?: string; error?: string } {
  const str = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string).trim() : '');

  if (name === 'gallery') {
    const title = str('title');
    const src = str('src');
    if (!title) return { error: '请填写图片标题' };
    if (!src || !isSafeAssetOrHttpUrl(src)) return { error: '请上传图片或输入有效的图片地址（https:// 或 /...）' };
    const aspectRaw = str('aspect');
    const aspect = aspectRaw === 'portrait' || aspectRaw === 'square' ? aspectRaw : 'landscape';
    const item: Record<string, unknown> = {
      id: existingId || sanitizeSlug(str('id') || title, `photo-${stamp}`),
      title,
      category: str('category') || '日常随拍',
      date: /^\d{4}-\d{2}-\d{2}$/.test(str('date')) ? str('date') : nowIso.slice(0, 10),
      location: str('location') || 'Changsha',
      aspect,
      src,
      description: str('description'),
    };
    const camera = str('camera');
    if (camera) item.camera = camera;
    return { item, label: title };
  }

  if (name === 'anime') {
    const title = str('title');
    const cover = str('cover');
    if (!title) return { error: '请填写番剧/作品名称' };
    if (!cover || !isSafeAssetOrHttpUrl(cover)) return { error: '请上传封面图或输入有效的封面地址' };
    const statusRaw = str('status');
    const status =
      statusRaw === 'watching' || statusRaw === 'completed' || statusRaw === 'planned' || statusRaw === 'onhold'
        ? statusRaw
        : 'watching';
    const totalNum = Number(raw.totalEpisodes);
    const totalEpisodes = Number.isFinite(totalNum) && totalNum >= 0 ? Math.floor(totalNum) : 12;
    const watchedNum = Number(raw.watchedEpisodes);
    let watchedEpisodes = Number.isFinite(watchedNum) && watchedNum >= 0 ? Math.floor(watchedNum) : 0;
    if (totalEpisodes > 0 && watchedEpisodes > totalEpisodes) watchedEpisodes = totalEpisodes;
    const ratingNum = Number(raw.rating);
    const rating = Number.isFinite(ratingNum)
      ? Math.round(Math.max(0, Math.min(10, ratingNum)) * 10) / 10
      : 0;
    const link = str('link');
    if (link && !isSafeHttpOnlyUrl(link)) {
      return { error: 'Bangumi / 详情链接须以 http:// 或 https:// 开头' };
    }
    const item: Record<string, unknown> = {
      id: existingId || sanitizeSlug(str('id') || title, `anime-${stamp}`),
      title,
      originalTitle: str('originalTitle') || title,
      cover,
      status,
      watchedEpisodes,
      totalEpisodes,
      rating,
      year: str('year') || nowIso.slice(0, 4),
      genres: normalizeStringArray(raw.genres),
      review: str('review'),
    };
    if (link) item.link = link;
    return { item, label: title };
  }

  if (name === 'projects') {
    const projName = str('name');
    const tagline = str('tagline');
    if (!projName) return { error: '请填写项目名称' };
    if (!tagline) return { error: '请填写项目一句话标语' };
    const statusRaw = str('status');
    const status =
      statusRaw === 'Active' || statusRaw === 'Maintained' || statusRaw === 'Experimental' || statusRaw === 'Archived'
        ? statusRaw
        : 'Active';
    const repoUrl = str('repoUrl');
    const demoUrl = str('demoUrl');
    if (repoUrl && !isSafeHttpOnlyUrl(repoUrl)) {
      return { error: '源码地址须以 http:// 或 https:// 开头' };
    }
    if (demoUrl && !isSafeAssetOrHttpUrl(demoUrl)) {
      return { error: '预览地址须以 http://、https:// 或 / 开头' };
    }
    const iconRaw = str('icon');
    const icon = ALLOWED_PROJECT_ICONS.has(iconRaw) ? iconRaw : 'code';
    const item: Record<string, unknown> = {
      id: existingId || sanitizeSlug(str('id') || projName, `proj-${stamp}`),
      name: projName,
      tagline,
      description: str('description') || tagline,
      status,
      featured: Boolean(raw.featured),
      techStack: normalizeStringArray(raw.techStack),
      icon,
    };
    if (repoUrl) item.repoUrl = repoUrl;
    if (demoUrl) item.demoUrl = demoUrl;
    const stats = str('stats');
    if (stats) item.stats = stats;
    return { item, label: projName };
  }

  if (name === 'playlists') {
    const plName = str('name');
    const rawMetingId = str('metingId');
    const extractedId =
      rawMetingId.match(/[?&]id=([a-zA-Z0-9_-]{3,40})/)?.[1] ||
      rawMetingId.match(/playlist\/(\d{3,20})/)?.[1] ||
      rawMetingId.replace(/[^\w-]/g, '');
    if (!plName) return { error: '请填写歌单名称' };
    if (!extractedId || extractedId.length < 3 || extractedId.length > 40) {
      return { error: '请填写有效的歌单 ID 或网易云歌单链接' };
    }
    const serverRaw = str('server').toLowerCase();
    const server =
      serverRaw === 'tencent' || serverRaw === 'kugou' || serverRaw === 'baidu' || serverRaw === 'kuwo'
        ? serverRaw
        : 'netease';
    const typeRaw = str('type').toLowerCase();
    const type = typeRaw === 'song' || typeRaw === 'album' || typeRaw === 'artist' ? typeRaw : 'playlist';
    const item: Record<string, unknown> = {
      id: existingId || sanitizeSlug(str('id') || plName, `playlist-${stamp}`),
      name: plName,
      description: str('description'),
      server,
      type,
      metingId: extractedId,
      tag: str('tag') || '精选',
    };
    return { item, label: plName };
  }

  if (name === 'rss') {
    const feedName = str('name');
    const feedUrl = str('feedUrl');
    const siteUrl = str('siteUrl');
    const iconUrl = str('iconUrl');
    if (!feedName) return { error: '请填写订阅源名称' };
    if (!feedUrl || !isSafeHttpOnlyUrl(feedUrl)) return { error: '请填写有效的 RSS/Atom 地址（https://...）' };
    if (siteUrl && !isSafeHttpOnlyUrl(siteUrl)) return { error: '原站地址须以 http:// 或 https:// 开头' };
    if (iconUrl && !isSafeAssetOrHttpUrl(iconUrl)) return { error: '图标地址须以 https:// 或 / 开头' };
    const toneRaw = str('tone');
    const tone =
      toneRaw === 'tone-secondary' ||
      toneRaw === 'tone-tertiary' ||
      toneRaw === 'tone-mix-pt' ||
      toneRaw === 'tone-mix-st'
        ? toneRaw
        : 'tone-primary';
    let resolvedSite = siteUrl;
    if (!resolvedSite) {
      try {
        resolvedSite = new URL(feedUrl).origin + '/';
      } catch {
        resolvedSite = feedUrl;
      }
    }
    const item: Record<string, unknown> = {
      id: existingId || sanitizeSlug(str('id') || feedName, `rss-${stamp}`),
      name: feedName,
      feedUrl,
      siteUrl: resolvedSite,
      category: str('category') || '精选订阅',
      description: str('description'),
      tone,
    };
    if (iconUrl) item.iconUrl = iconUrl;
    return { item, label: feedName };
  }

  // friends
  const friendName = str('name');
  const friendUrl = str('url');
  const avatar = str('avatar');
  const description = str('description');
  if (!friendName) return { error: '请填写站点名称' };
  if (!friendUrl || !isSafeHttpOnlyUrl(friendUrl)) return { error: '请填写有效的站点链接（以 http:// 或 https:// 开头）' };
  if (!avatar || !isSafeAssetOrHttpUrl(avatar)) return { error: '请上传头像图标或输入有效的图标地址' };
  if (!description) return { error: '请填写站点简介' };
  const item: Record<string, unknown> = {
    name: friendName,
    url: friendUrl,
    avatar,
    description,
    category: str('category') || '同好站点',
    tags: normalizeStringArray(raw.tags),
  };
  return { item, label: friendName };
}

async function readGitHubJsonCollection(
  gh: { token: string; repo: string; branch: string },
  filePath: string
): Promise<{ ok: true; items: Record<string, unknown>[]; sha: string } | { ok: false; status: number; error: string }> {
  const res = await githubRequest(
    gh.token,
    `/repos/${gh.repo}/contents/${encodeGitHubPath(filePath)}?ref=${encodeURIComponent(gh.branch)}`
  );
  if (res.status === 404) {
    return { ok: true, items: [], sha: '' };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `读取 ${filePath} 失败 (${res.status})` };
  }
  const data = (await res.json()) as { sha?: string; content?: string };
  let parsed: unknown = [];
  if (data.content) {
    try {
      parsed = JSON.parse(base64ToUtf8(data.content));
    } catch {
      return { ok: false, status: 500, error: `${filePath} JSON 格式损坏` };
    }
  }
  const items = Array.isArray(parsed)
    ? (parsed.filter((entry) => entry && typeof entry === 'object') as Record<string, unknown>[])
    : [];
  return { ok: true, items, sha: data.sha || '' };
}

function getCollectionMatchKey(name: AdminCollectionName, item: Record<string, unknown>): string {
  if (name === 'friends') return typeof item.url === 'string' ? item.url.trim() : '';
  return typeof item.id === 'string' ? item.id.trim() : '';
}

const BGM_NOISE_TAG_RE =
  /^(\d{4}年?(\d{1,2}月)?|TV|OVA|OAD|WEB|SP|日本|中国|欧美|美国|动画|未确定|已完结|连载中|待定|漫画改|轻小说改|小说改|游戏改|漫改|轻改|游改)$/i;

function pickCleanBangumiGenres(rawTags: unknown, rawMetaTags: unknown): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (name: string) => {
    const clean = name.trim();
    if (!clean || clean.length > 10 || seen.has(clean) || BGM_NOISE_TAG_RE.test(clean)) return;
    seen.add(clean);
    result.push(clean);
  };

  if (Array.isArray(rawTags)) {
    for (const t of rawTags) {
      if (result.length >= 4) break;
      const name = typeof t === 'string' ? t : (t as { name?: string })?.name;
      if (typeof name === 'string') push(name);
    }
  }
  if (result.length < 4 && Array.isArray(rawMetaTags)) {
    for (const mt of rawMetaTags) {
      if (result.length >= 4) break;
      if (typeof mt === 'string') push(mt);
    }
  }
  return result;
}

function cleanBangumiSummary(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function handleBangumiSearch(q: string, kind: string): Promise<Response> {
  const keyword = q.trim().slice(0, 80);
  if (!keyword) return jsonResponse({ ok: true, items: [] });

  const types = kind === 'all' ? [2, 6] : [2];
  const headers = {
    'User-Agent': 'oupawa/Sonetto_Library (https://sonetto.wiki)',
    Accept: 'application/json',
    'Content-Type': 'application/json; charset=utf-8',
  };

  try {
    const v0Res = await fetch('https://api.bgm.tv/v0/search/subjects?limit=8', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        keyword,
        sort: 'match',
        filter: { type: types },
      }),
      signal: AbortSignal.timeout(7000),
    });

    if (v0Res.ok) {
      const payload = (await v0Res.json()) as {
        data?: Array<{
          id?: number;
          type?: number;
          name?: string;
          name_cn?: string;
          summary?: string;
          date?: string;
          platform?: string;
          eps?: number;
          total_episodes?: number;
          image?: string;
          images?: { large?: string; common?: string; medium?: string; small?: string };
          rating?: { score?: number };
          tags?: Array<{ name?: string }>;
          meta_tags?: string[];
        }>;
      };
      const items = (Array.isArray(payload.data) ? payload.data : [])
        .filter((s) => Number.isFinite(Number(s.id)))
        .map((s) => {
          const id = Number(s.id);
          const origName = (s.name || '').trim();
          const cnName = (s.name_cn || '').trim();
          const title = cnName || origName;
          const cover = toHttpsUrl(s.images?.large || s.images?.common || s.images?.medium || s.image || '');
          const thumb = toHttpsUrl(s.images?.common || s.images?.medium || s.images?.small || cover);
          const eps = Number(s.eps) || Number(s.total_episodes) || 0;
          const date = (s.date || '').trim();
          const year = /^\d{4}/.test(date) ? date.slice(0, 4) : '';
          const bgmScore = Math.round((Number(s.rating?.score) || 0) * 10) / 10;
          return {
            id,
            title,
            originalTitle: origName || title,
            cover,
            thumb,
            totalEpisodes: eps,
            year,
            date,
            platform: (s.platform || '').trim() || (s.type === 6 ? '剧集' : 'TV'),
            bgmScore,
            rating: bgmScore,
            genres: pickCleanBangumiGenres(s.tags, s.meta_tags),
            summary: cleanBangumiSummary(s.summary || ''),
            link: `https://bgm.tv/subject/${id}`,
          };
        });
      return jsonResponse({ ok: true, source: 'v0', items }, 200, 'private, max-age=120');
    }

    // Legacy fallback if v0 is momentarily unavailable
    const legacyRes = await fetch(
      `https://api.bgm.tv/search/subject/${encodeURIComponent(keyword)}?type=2&responseGroup=medium&max_results=8`,
      {
        headers: {
          'User-Agent': headers['User-Agent'],
          Accept: 'application/json',
        },
      }
    );
    if (!legacyRes.ok) {
      return jsonResponse({ error: `Bangumi 检索失败 (${v0Res.status})` }, 502);
    }
    const legacyData = (await legacyRes.json()) as {
      list?: Array<{
        id?: number;
        name?: string;
        name_cn?: string;
        summary?: string;
        air_date?: string;
        eps?: number;
        eps_count?: number;
        images?: { large?: string; common?: string; medium?: string; small?: string };
        rating?: { score?: number };
      }>;
    };
    const items = (Array.isArray(legacyData.list) ? legacyData.list : [])
      .filter((s) => Number.isFinite(Number(s.id)))
      .map((s) => {
        const id = Number(s.id);
        const origName = (s.name || '').trim();
        const cnName = (s.name_cn || '').trim();
        const cover = toHttpsUrl(s.images?.large || s.images?.common || s.images?.medium || '');
        const thumb = toHttpsUrl(s.images?.common || s.images?.medium || s.images?.small || cover);
        const date = (s.air_date || '').trim();
        const year = /^\d{4}/.test(date) ? date.slice(0, 4) : '';
        const bgmScore = Math.round((Number(s.rating?.score) || 0) * 10) / 10;
        return {
          id,
          title: cnName || origName,
          originalTitle: origName || cnName,
          cover,
          thumb,
          totalEpisodes: Number(s.eps) || Number(s.eps_count) || 0,
          year,
          date,
          platform: 'TV',
          bgmScore,
          rating: bgmScore,
          genres: [],
          summary: cleanBangumiSummary(s.summary || ''),
          link: `https://bgm.tv/subject/${id}`,
        };
      });
    return jsonResponse({ ok: true, source: 'legacy', items }, 200, 'private, max-age=120');
  } catch {
    return jsonResponse({ error: '连接 Bangumi 接口超时，请稍后重试' }, 502);
  }
}

/* ============================================================================
   Real-Time Moment Likes API (Cloudflare KV persistent counter)
   ============================================================================ */
async function checkIpRateLimit(scope: string, ip: string, maxRequests: number, windowSec: number): Promise<boolean> {
  const edgeCache = getEdgeCache();
  if (!edgeCache) return true;
  const bucket = Math.floor(Date.now() / (windowSec * 1000));
  const key = new Request(
    `https://rl-cache.sonetto.internal/v1/${encodeURIComponent(scope)}/${md5Hex(ip)}/${bucket}`
  );
  try {
    const hit = await edgeCache.match(key);
    const count = hit ? Math.max(0, Number(await hit.text()) || 0) : 0;
    if (count >= maxRequests) return false;
    await edgeCache.put(
      key,
      new Response(String(count + 1), {
        headers: { 'Cache-Control': `public, max-age=${windowSec}` },
      })
    );
  } catch {}
  return true;
}

export function isValidLikeId(id: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id) && !id.includes('..');
}

async function handleLikesRoute(request: Request, env: Env, url: URL): Promise<Response> {
  const kv = getSiteKv(env);
  const counters = env.MOMENT_LIKES_DO;

  // GET /api/likes?ids=id1,id2,...
  if (request.method === 'GET' || request.method === 'HEAD') {
    const idsParam = (url.searchParams.get('ids') || '').trim();
    const ids = Array.from(
      new Set(
        idsParam
          .split(',')
          .map((s) => s.trim())
          .filter(isValidLikeId)
      )
    ).slice(0, MAX_LIKE_IDS_PER_QUERY);

    const counts: Record<string, number> = {};
    if (!kv && !counters) return jsonResponse({ persisted: false, counts });
    try {
      const values = await Promise.all(ids.map(id =>
        counters ? requestLikeCount(counters, id) : readLegacyCount(env, id)
      ));
      ids.forEach((id, i) => { counts[id] = values[i]; });
    } catch {
      return jsonResponse({ persisted: false, error: '暂时无法读取点赞数' }, 503);
    }
    return jsonResponse({ persisted: true, counts }, 200, 'no-store');
  }

  // POST /api/likes  { id: string, action: 'like' | 'unlike' }
  if (request.method === 'POST') {
    if (!isSameOriginBrowserRequest(request, url, true)) {
      return jsonResponse({ error: 'Cross-origin request rejected' }, 403);
    }

    const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim();
    const allowed = await checkIpRateLimit('likes', clientIp, 20, 60);
    if (!allowed) {
      return jsonResponse({ error: '操作过于频繁，请稍后再试' }, 429);
    }

    let body: { id?: string; action?: string; operation?: string };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    if (!isValidLikeId(id) || (body.action !== 'like' && body.action !== 'unlike')) {
      return jsonResponse({ error: 'Invalid moment or action' }, 400);
    }
    if (body.operation !== undefined && (typeof body.operation !== 'string' || !/^[a-f0-9-]{36}$/.test(body.operation))) {
      return jsonResponse({ error: 'Invalid operation' }, 400);
    }
    if (!counters) return jsonResponse({ persisted: false, error: '点赞计数服务未配置' }, 503);
    try {
      const count = await requestLikeCount(counters, id, body.action, body.operation);
      return jsonResponse({ persisted: true, id, count });
    } catch {
      return jsonResponse({ persisted: false, error: '暂时无法保存点赞' }, 503);
    }
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

/* ============================================================================
   Universal Random Wallpaper Resolver (302 Redirect / Plain-text URL / JSON)
   Resolves exact permanent image URL so the client can lock any random wallpaper.
   ============================================================================ */
export function isSafePublicHttpsUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return false;
  }
  // Reject raw IPv4 / IPv6 / decimal / hex IP literals to prevent SSRF to private or metadata endpoints
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^\d+$/.test(host) || host.includes(':')) {
    return false;
  }
  return true;
}

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function isAllowedMusicCdnHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    matchesDomain(h, 'music.126.net') ||
    matchesDomain(h, 'gtimg.cn') ||
    matchesDomain(h, 'y.qq.com') ||
    matchesDomain(h, 'qqmusic.qq.com') ||
    matchesDomain(h, 'kugou.com') ||
    matchesDomain(h, 'kuwo.cn') ||
    matchesDomain(h, 'qianqian.com')
  );
}

function isAllowedMetingHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'api.injahow.cn' || h === 'api.qijieya.cn' || h === 'api.i-meto.com' || h === 'music.163.com';
}

function isAllowedMusicCoverProxyUrl(raw: string): boolean {
  if (!isSafePublicHttpsUrl(raw)) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return isAllowedMusicCdnHost(host) || isAllowedMetingHost(host);
  } catch {
    return false;
  }
}

function extractImageUrlFromJson(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const obj = data as Record<string, unknown>;
  const candidates: unknown[] = [
    obj.url,
    obj.imgurl,
    obj.img,
    obj.pic,
    obj.image,
    obj.link,
    (obj.data as Record<string, unknown> | undefined)?.url,
    (obj.data as Record<string, unknown> | undefined)?.imgurl,
    (obj.data as Record<string, unknown> | undefined)?.pic,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && /^https?:\/\//i.test(val.trim())) {
      return toHttpsUrl(val.trim());
    }
  }
  return '';
}

async function resolveWallpaperEndpoint(startUrl: string): Promise<{ url: string; resolved: boolean }> {
  let current = startUrl;
  let hopped = false;

  for (let hop = 0; hop < 5; hop++) {
    if (!isSafePublicHttpsUrl(current)) {
      throw new Error('Blocked unsafe upstream URL');
    }
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(6500),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Sonetto-Library-Wallpaper/1.0)',
        Accept: 'application/json, text/plain, image/avif, image/webp, image/*;q=0.9, */*;q=0.8',
      },
    });

    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      const nextUrl = toHttpsUrl(new URL(loc, current).toString());
      if (!isSafePublicHttpsUrl(nextUrl)) {
        throw new Error('Blocked unsafe redirect target');
      }
      current = nextUrl;
      hopped = true;
      continue;
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('application/json')) {
      const text = await readTextWithLimit(res, 64 * 1024);
      if (text) {
        try {
          const extracted = extractImageUrlFromJson(JSON.parse(text));
          if (extracted && isSafePublicHttpsUrl(extracted)) return { url: extracted, resolved: true };
        } catch {}
      }
    } else if (res.ok && (ct.startsWith('text/plain') || ct.startsWith('text/html'))) {
      const rawText = await readTextWithLimit(res, 64 * 1024);
      const text = (rawText || '').trim();
      const firstLine = text.split(/\r?\n/)[0]?.trim() || '';
      if (firstLine.length <= 1024 && /^https?:\/\/\S+$/i.test(firstLine)) {
        const candidate = toHttpsUrl(firstLine);
        if (isSafePublicHttpsUrl(candidate)) return { url: candidate, resolved: true };
      }
      if (text.startsWith('{') && text.endsWith('}')) {
        try {
          const extracted = extractImageUrlFromJson(JSON.parse(text));
          if (extracted && isSafePublicHttpsUrl(extracted)) return { url: extracted, resolved: true };
        } catch {
          // Not JSON
        }
      }
    }
    break;
  }

  const normalized = toHttpsUrl(current) || current;
  return { url: normalized, resolved: hopped && normalized !== startUrl };
}

async function handleRandomWallpaperRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  if (!isSameOriginBrowserRequest(request, url, true)) {
    return jsonResponse({ ok: false, error: 'Cross-origin wallpaper request forbidden' }, 403, 'no-store');
  }
  const device = url.searchParams.get('device') === 'mobile' ? 'mobile' : 'pc';
  const sourceId = (url.searchParams.get('source') || 'alcy').trim().toLowerCase();
  const customUrl = (url.searchParams.get('url') || '').trim();

  let startUrl: string;
  if (customUrl) {
    if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
      return jsonResponse({ ok: false, error: 'Human verification required' }, 403, 'no-store');
    }
    if (!isSafePublicHttpsUrl(customUrl)) {
      return jsonResponse({ ok: false, error: '仅支持公网 HTTPS 图片 API 地址' }, 400);
    }
    startUrl = customUrl;
  } else {
    const builtin = BUILTIN_RANDOM_WALLPAPER_APIS[sourceId] || BUILTIN_RANDOM_WALLPAPER_APIS.alcy;
    startUrl = device === 'mobile' ? builtin.mobile : builtin.pc;
  }

  try {
    const { url: finalUrl, resolved } = await resolveWallpaperEndpoint(startUrl);
    return jsonResponse({ ok: true, source: customUrl ? 'custom' : sourceId, device, resolved, url: finalUrl }, 200, 'no-store');
  } catch {
    return jsonResponse({ ok: false, source: customUrl ? 'custom' : sourceId, device, resolved: false, url: startUrl }, 200, 'no-store');
  }
}

/* ============================================================================
   CORS-Safe Image Proxy for Client-Side Smart Portrait/Face Focal Detection
   ============================================================================ */
const ALLOWED_PROXY_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);
const MAX_PROXY_IMAGE_BYTES = 15 * 1024 * 1024;

async function handleImageCorsProxyRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  // Restrict CORS image proxy strictly to same-origin browser usage (prevents open-proxy abuse)
  if (!isSameOriginBrowserRequest(request, url, true)) {
    return jsonResponse({ error: 'Cross-origin image proxy forbidden' }, 403);
  }
  if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
    return jsonResponse({ error: 'Human verification required' }, 403);
  }
  const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim();
  if (!(await checkIpRateLimit('image-cors', clientIp, 90, 60))) {
    return jsonResponse({ error: 'Too many image proxy requests' }, 429);
  }
  const rawTarget = (url.searchParams.get('url') || '').trim();
  const target = toHttpsUrl(rawTarget);
  if (!target || !isSafePublicHttpsUrl(target)) {
    return jsonResponse({ error: 'Invalid image URL' }, 400);
  }

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(`https://image-cors-cache.sonetto.internal/v2?url=${encodeURIComponent(target)}`);
  if (edgeCache && request.method === 'GET') {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        const hitHeaders = new Headers(hit.headers);
        hitHeaders.set('Access-Control-Allow-Origin', url.origin);
        hitHeaders.set('Vary', 'Origin');
        return new Response(hit.body, { status: hit.status, headers: hitHeaders });
      }
    } catch {}
  }

  try {
    let current = target;
    let upstream: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      if (!isSafePublicHttpsUrl(current)) {
        return jsonResponse({ error: 'Blocked unsafe upstream URL' }, 400);
      }
      const parsedHost = new URL(current).hostname.toLowerCase();
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
      };
      if (parsedHost.endsWith('sl916.com') || parsedHost.endsWith('bluepoch.com')) {
        headers.Referer = 'https://re.bluepoch.com/';
      }
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(8500),
        headers,
      });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        current = toHttpsUrl(new URL(loc, current).toString());
        continue;
      }
      upstream = res;
      break;
    }

    if (!upstream || !upstream.ok) {
      return jsonResponse({ error: 'Upstream image fetch failed' }, 502);
    }

    const mime = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_PROXY_IMAGE_MIMES.has(mime)) {
      return jsonResponse({ error: 'Unsupported content type' }, 415);
    }

    const declaredLen = Number(upstream.headers.get('content-length') || '0');
    if (declaredLen > MAX_PROXY_IMAGE_BYTES) {
      return jsonResponse({ error: 'Image too large' }, 413);
    }

    let body: Uint8Array | null = null;
    if (request.method !== 'HEAD') {
      body = await readBytesWithLimit(upstream, MAX_PROXY_IMAGE_BYTES);
      if (body === null) {
        return jsonResponse({ error: 'Image too large' }, 413);
      }
    }

    const outHeaders = new Headers({
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=86400, s-maxage=604800',
      'Access-Control-Allow-Origin': url.origin,
      Vary: 'Origin',
      'X-Content-Type-Options': 'nosniff',
    });
    if (body) outHeaders.set('Content-Length', String(body.byteLength));

    const response = new Response(body ? (body.buffer as ArrayBuffer) : null, { status: 200, headers: outHeaders });
    if (edgeCache && request.method === 'GET' && body && body.byteLength <= 6 * 1024 * 1024) {
      try {
        await edgeCache.put(cacheKey, response.clone());
      } catch {}
    }
    return response;
  } catch {
    return jsonResponse({ error: 'Image proxy error' }, 502);
  }
}

/* ============================================================================
   Reverse: 1999 Official Wallpaper Sync API (re.bluepoch.com)
   ============================================================================ */
export interface Reverse1999WallpaperItem {
  id: number;
  title: string;
  resolution: string;
  orientation: 'landscape' | 'portrait';
  date: string;
  url: string;
}

interface Reverse1999WallpapersPayload {
  ok: boolean;
  source: 'bluepoch';
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  syncedAt: string;
  items: Reverse1999WallpaperItem[];
}

export interface Reverse1999WallpaperPoolPayload {
  ok: boolean;
  source: 'bluepoch';
  mode: 'pool';
  total: number;
  landscape: string[];
  portrait: string[];
  syncedAt: string;
}

export function parseReverse1999WallpaperRecord(rec: Record<string, unknown>): Reverse1999WallpaperItem | null {
  const url = toHttpsUrl(rec.pictureUrl);
  if (!url || !/^https:\/\//i.test(url)) return null;

  const id = Number(rec.id || 0);
  const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
  let decodedUrl = url;
  try {
    decodedUrl = decodeURIComponent(url);
  } catch {}

  const dimMatch =
    rawTitle.match(/(\d{3,4})\s*[x×*]\s*(\d{3,4})/i) || decodedUrl.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
  const d1 = dimMatch ? Number(dimMatch[1]) : 2560;
  const d2 = dimMatch ? Number(dimMatch[2]) : 1440;

  // Bluepoch CMS filenames accurately indicate 横版 (landscape) vs 竖版 (portrait),
  // while `title` often lists dimensions in swapped order (e.g. "横版-1125x2436" is 2436x1125 landscape).
  let orientation: 'landscape' | 'portrait';
  if (/横版|横屏/.test(decodedUrl) || /横版|横屏/.test(rawTitle)) {
    orientation = 'landscape';
  } else if (/竖版|竖屏/.test(decodedUrl) || /竖版|竖屏/.test(rawTitle)) {
    orientation = 'portrait';
  } else {
    orientation = d2 > d1 ? 'portrait' : 'landscape';
  }

  const width = orientation === 'landscape' ? Math.max(d1, d2) : Math.min(d1, d2);
  const height = orientation === 'landscape' ? Math.min(d1, d2) : Math.max(d1, d2);
  const resolution = dimMatch ? `${width} × ${height}` : rawTitle || '高清壁纸';

  const rawDate = String(rec.onlineTime || rec.updateTime || '').trim();
  const dateMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
  const date = dateMatch ? dateMatch[1] : '';

  const label = orientation === 'portrait' ? `竖屏手机壁纸 · ${resolution}` : `横屏桌面壁纸 · ${resolution}`;
  return {
    id,
    title: id > 0 ? `重返未来：1999 #${id}` : label,
    resolution,
    orientation,
    date,
    url,
  };
}

async function fetchReverse1999WallpapersPage(page: number, pageSize: number): Promise<Reverse1999WallpapersPayload> {
  const res = await fetch(REVERSE1999_WALLPAPER_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: 'https://re.bluepoch.com',
      Referer: 'https://re.bluepoch.com/home/detail.html',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    body: JSON.stringify({ current: page, pageSize }),
    signal: AbortSignal.timeout(9000),
  });

  if (!res.ok) {
    throw new Error(`Bluepoch HTTP ${res.status}`);
  }
  const raw = (await res.json()) as {
    code?: number;
    msg?: string;
    data?: {
      pageData?: Array<Record<string, unknown>>;
      total?: number;
      current?: number;
      pageSize?: number;
    };
  };
  if (raw.code !== 200 || !raw.data || !Array.isArray(raw.data.pageData)) {
    throw new Error(`Bluepoch API code=${String(raw.code)}`);
  }

  const items = raw.data.pageData
    .map(parseReverse1999WallpaperRecord)
    .filter((item): item is Reverse1999WallpaperItem => item !== null);
  const total = Number(raw.data.total || items.length);
  const current = Number(raw.data.current || page);
  const size = Number(raw.data.pageSize || pageSize);

  return {
    ok: true,
    source: 'bluepoch',
    page: current,
    pageSize: size,
    total,
    hasMore: current * size < total && items.length > 0,
    syncedAt: new Date().toISOString(),
    items,
  };
}

export async function fetchAllReverse1999WallpaperPool(): Promise<Reverse1999WallpaperPoolPayload> {
  const seen = new Set<string>();
  const landscape: string[] = [];
  const portrait: string[] = [];

  const appendItems = (items: Reverse1999WallpaperItem[]) => {
    for (const item of items) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      if (item.orientation === 'portrait') {
        portrait.push(item.url);
      } else {
        landscape.push(item.url);
      }
    }
  };

  // Bluepoch CMS supports fetching the full catalog in one call (e.g. 1092/1092 with pageSize=2000).
  // Keep a bounded pagination fallback in case the upstream ever caps pageSize or grows beyond 2000.
  const first = await fetchReverse1999WallpapersPage(1, 2000);
  appendItems(first.items);

  const expectedTotal = Math.max(first.total, first.items.length);
  if (first.items.length > 0 && seen.size < expectedTotal) {
    const stepSize = Math.max(1, first.items.length);
    const maxPages = Math.min(20, Math.ceil(expectedTotal / stepSize));
    for (let page = 2; page <= maxPages && seen.size < expectedTotal; page++) {
      const next = await fetchReverse1999WallpapersPage(page, stepSize);
      if (next.items.length === 0) break;
      appendItems(next.items);
    }
  }

  return {
    ok: true,
    source: 'bluepoch',
    mode: 'pool',
    total: landscape.length + portrait.length,
    landscape,
    portrait,
    syncedAt: new Date().toISOString(),
  };
}

async function handleReverse1999WallpapersRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const mode = (url.searchParams.get('mode') || '').trim().toLowerCase();
  const wantsRefresh = url.searchParams.get('refresh') === '1';
  const forceRefresh =
    wantsRefresh &&
    isSameOriginBrowserRequest(request, url, false) &&
    (await checkRefreshCooldown(`r1999:${mode || 'page'}`, 45));
  const kv = getSiteKv(env);
  const edgeCache = getEdgeCache();

  if (mode === 'pool') {
    const poolKvKey = 'r1999_wp_pool_v1';
    const poolCacheUrl = 'https://r1999-cache.sonetto.internal/v1/pool';

    if (!forceRefresh) {
      if (edgeCache) {
        try {
          const hit = await edgeCache.match(poolCacheUrl);
          if (hit) {
            return jsonResponse(await hit.json(), 200, 'public, max-age=300, s-maxage=1800');
          }
        } catch {}
      }
      if (kv) {
        try {
          const cached = await kv.get(poolKvKey);
          if (cached) {
            if (edgeCache) {
              edgeCache
                .put(
                  poolCacheUrl,
                  new Response(cached, {
                    headers: {
                      'Content-Type': 'application/json; charset=utf-8',
                      'Cache-Control': `public, max-age=${REVERSE1999_POOL_CACHE_TTL_SEC}`,
                    },
                  })
                )
                .catch(() => {});
            }
            return jsonResponse(JSON.parse(cached), 200, 'public, max-age=300, s-maxage=1800');
          }
        } catch {}
      }
    }

    try {
      const freshPool = await fetchAllReverse1999WallpaperPool();
      const serialized = JSON.stringify(freshPool);
      if (kv) {
        try {
          await kv.put(poolKvKey, serialized, { expirationTtl: REVERSE1999_POOL_CACHE_TTL_SEC });
        } catch {}
      }
      if (edgeCache) {
        try {
          await edgeCache.put(
            poolCacheUrl,
            new Response(serialized, {
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': `public, max-age=${REVERSE1999_POOL_CACHE_TTL_SEC}`,
              },
            })
          );
        } catch {}
      }
      return jsonResponse(freshPool, 200, 'public, max-age=300, s-maxage=1800');
    } catch {
      return jsonResponse(
        {
          ok: false,
          source: 'bluepoch',
          mode: 'pool',
          total: 0,
          landscape: [],
          portrait: [],
          syncedAt: new Date().toISOString(),
        } satisfies Reverse1999WallpaperPoolPayload,
        200,
        'no-store'
      );
    }
  }

  const page = Math.max(1, Math.min(50, Math.floor(Number(url.searchParams.get('page') || '1') || 1)));
  const pageSize = Math.max(6, Math.min(30, Math.floor(Number(url.searchParams.get('pageSize') || '18') || 18)));

  const kvKey = `r1999_wp_v1:p${page}_s${pageSize}`;
  const cacheUrl = `https://r1999-cache.sonetto.internal/v1/p${page}_s${pageSize}`;

  if (!forceRefresh) {
    if (edgeCache) {
      try {
        const hit = await edgeCache.match(cacheUrl);
        if (hit) {
          return jsonResponse(await hit.json(), 200, 'public, max-age=120, s-maxage=600');
        }
      } catch {}
    }
    if (kv) {
      try {
        const cached = await kv.get(kvKey);
        if (cached) {
          if (edgeCache) {
            edgeCache
              .put(
                cacheUrl,
                new Response(cached, {
                  headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': `public, max-age=${REVERSE1999_CACHE_TTL_SEC}`,
                  },
                })
              )
              .catch(() => {});
          }
          return jsonResponse(JSON.parse(cached), 200, 'public, max-age=120, s-maxage=600');
        }
      } catch {}
    }
  }

  try {
    const fresh = await fetchReverse1999WallpapersPage(page, pageSize);
    const serialized = JSON.stringify(fresh);
    if (kv) {
      try {
        await kv.put(kvKey, serialized, { expirationTtl: REVERSE1999_CACHE_TTL_SEC });
      } catch {}
    }
    if (edgeCache) {
      try {
        await edgeCache.put(
          cacheUrl,
          new Response(serialized, {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': `public, max-age=${REVERSE1999_CACHE_TTL_SEC}`,
            },
          })
        );
      } catch {}
    }
    return jsonResponse(fresh, 200, 'public, max-age=120, s-maxage=600');
  } catch {
    return jsonResponse(
      {
        ok: false,
        source: 'bluepoch',
        page,
        pageSize,
        total: 0,
        hasMore: false,
        syncedAt: new Date().toISOString(),
        items: [],
      } satisfies Reverse1999WallpapersPayload,
      200,
      'no-store'
    );
  }
}

/* ============================================================================
   External RSS / Atom Subscription Proxy & Sanitized Reader API (/api/rss-feed)
   ============================================================================ */
export interface ParsedRssItem {
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  cover: string;
  contentHtml: string;
}

export interface ParsedRssFeedPayload {
  ok: boolean;
  id: string;
  feedUrl: string;
  title: string;
  siteUrl: string;
  description: string;
  icon: string;
  updatedAt: string;
  syncedAt: string;
  items: ParsedRssItem[];
  error?: string;
}

function safeFromCodePoint(code: number): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    return '';
  }
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function decodeXmlEntitiesOnly(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]{1,8});/g, (_m, hex) => safeFromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d{1,10});/g, (_m, dec) => safeFromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function decodeXmlEntities(input: string): string {
  if (!input) return '';
  let out = '';
  let lastIdx = 0;
  const cdataRe = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let m: RegExpExecArray | null;
  while ((m = cdataRe.exec(input)) !== null) {
    if (m.index > lastIdx) {
      out += decodeXmlEntitiesOnly(input.slice(lastIdx, m.index));
    }
    // Preserve raw CDATA content verbatim so HTML entities like &lt;script&gt; inside code examples stay escaped
    out += m[1];
    lastIdx = cdataRe.lastIndex;
  }
  if (lastIdx < input.length) {
    out += decodeXmlEntitiesOnly(input.slice(lastIdx));
  }
  return out;
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RSS_ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'code', 'pre',
  'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'span', 'div', 'sup', 'sub', 'small', 'abbr', 'details', 'summary',
]);
const RSS_VOID_TAGS = new Set(['br', 'hr', 'img']);
const RSS_DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'svg', 'math', 'iframe', 'object', 'embed',
  'noscript', 'template', 'form', 'input', 'button', 'textarea', 'select',
]);

function sanitizeRssAttrUrl(raw: string, allowMailto: boolean, baseUrl?: string): string {
  const decoded = decodeXmlEntitiesOnly(raw)
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim();
  if (!decoded) return '';
  if (allowMailto && /^mailto:[^\s]+$/i.test(decoded)) {
    return decoded;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded) && !/^https?:/i.test(decoded)) {
    return '';
  }
  try {
    const resolved = /^https?:\/\//i.test(decoded)
      ? new URL(decoded)
      : baseUrl && /^https?:\/\//i.test(baseUrl)
        ? new URL(decoded, baseUrl)
        : null;
    if (!resolved) return '';
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return '';
    return toHttpsUrl(resolved.toString());
  } catch {
    return '';
  }
}

function escapeHtmlAttrSafe(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseTagAttributes(attrSrc: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([a-zA-Z0-9:_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrSrc)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    if (!attrs.has(key)) attrs.set(key, val);
  }
  return attrs;
}

export function sanitizeRssHtml(rawHtml: string, baseUrl?: string): string {
  if (!rawHtml) return '';
  let out = '';
  const dropStack: string[] = [];
  const tokenRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:(?:"[^"]*"|'[^']*'|[^<>"'])*)?)\s*(\/?)>/g;
  const escapeTextChunk = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(rawHtml)) !== null) {
    if (dropStack.length === 0 && match.index > lastIndex) {
      out += escapeTextChunk(rawHtml.slice(lastIndex, match.index));
    }
    lastIndex = tokenRe.lastIndex;

    const full = match[0];
    if (full.startsWith('<!--')) continue;

    const isClose = match[1] === '/';
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    const isSelfClose = match[4] === '/';

    if (RSS_DROP_SUBTREE_TAGS.has(tag)) {
      if (isClose) {
        const idx = dropStack.lastIndexOf(tag);
        if (idx !== -1) dropStack.length = idx;
      } else if (!isSelfClose) {
        dropStack.push(tag);
      }
      continue;
    }
    if (dropStack.length > 0) continue;
    if (!RSS_ALLOWED_TAGS.has(tag)) continue;

    if (isClose) {
      if (!RSS_VOID_TAGS.has(tag)) {
        out += `</${tag}>`;
      }
      continue;
    }

    const attrs = parseTagAttributes(rawAttrs);
    const cleanAttrs: string[] = [];

    if (tag === 'a') {
      const safeHref = sanitizeRssAttrUrl(attrs.get('href') || '', true, baseUrl);
      if (safeHref) cleanAttrs.push(`href="${escapeHtmlAttrSafe(safeHref)}"`);
      const title = (attrs.get('title') || '').trim();
      if (title) cleanAttrs.push(`title="${escapeHtmlAttrSafe(decodeXmlEntitiesOnly(title).slice(0, 200))}"`);
      cleanAttrs.push('target="_blank"', 'rel="noopener noreferrer"');
    } else if (tag === 'img') {
      const safeSrc = sanitizeRssAttrUrl(attrs.get('src') || '', false, baseUrl);
      if (!safeSrc) continue;
      cleanAttrs.push(`src="${escapeHtmlAttrSafe(safeSrc)}"`);
      const alt = (attrs.get('alt') || '').trim();
      if (alt) cleanAttrs.push(`alt="${escapeHtmlAttrSafe(decodeXmlEntitiesOnly(alt).slice(0, 240))}"`);
      const title = (attrs.get('title') || '').trim();
      if (title) cleanAttrs.push(`title="${escapeHtmlAttrSafe(decodeXmlEntitiesOnly(title).slice(0, 200))}"`);
      const width = (attrs.get('width') || '').trim();
      const height = (attrs.get('height') || '').trim();
      if (/^\d{1,4}$/.test(width)) cleanAttrs.push(`width="${width}"`);
      if (/^\d{1,4}$/.test(height)) cleanAttrs.push(`height="${height}"`);
      cleanAttrs.push('loading="lazy"', 'decoding="async"', 'referrerpolicy="no-referrer"');
    } else if (tag === 'th' || tag === 'td') {
      const colspan = (attrs.get('colspan') || '').trim();
      const rowspan = (attrs.get('rowspan') || '').trim();
      if (/^\d{1,2}$/.test(colspan)) cleanAttrs.push(`colspan="${colspan}"`);
      if (/^\d{1,2}$/.test(rowspan)) cleanAttrs.push(`rowspan="${rowspan}"`);
    } else if (tag === 'abbr') {
      const title = (attrs.get('title') || '').trim();
      if (title) cleanAttrs.push(`title="${escapeHtmlAttrSafe(decodeXmlEntitiesOnly(title).slice(0, 200))}"`);
    }

    const attrStr = cleanAttrs.length > 0 ? ` ${cleanAttrs.join(' ')}` : '';
    out += `<${tag}${attrStr}>`;
  }

  if (dropStack.length === 0 && lastIndex < rawHtml.length) {
    out += escapeTextChunk(rawHtml.slice(lastIndex));
  }
  return out.trim();
}

function extractXmlTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]).trim() : '';
}

function extractFirstImageSrc(html: string): string {
  const m = html.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const candidate = (m?.[1] || m?.[2] || '').trim();
  return /^https?:\/\//i.test(candidate) ? toHttpsUrl(candidate) : '';
}

function extractAtomPreferredLink(block: string, baseUrl?: string): string {
  const linkRe = /<link\b([^>]*)\/?>/gi;
  let fallback = '';
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(block)) !== null) {
    const attrs = parseTagAttributes(m[1] || '');
    const href = sanitizeRssAttrUrl(attrs.get('href') || '', false, baseUrl);
    if (!href) continue;
    const rel = (attrs.get('rel') || '').trim().toLowerCase();
    if (!rel || rel === 'alternate') {
      return href;
    }
    if (!fallback && rel !== 'self' && rel !== 'enclosure' && rel !== 'hub' && rel !== 'replies') {
      fallback = href;
    }
  }
  return fallback;
}

function extractImageEnclosureUrl(block: string, baseUrl?: string): string {
  const encRe = /<(?:enclosure|media:content|media:thumbnail)\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = encRe.exec(block)) !== null) {
    const fullTag = m[0].toLowerCase();
    const attrs = parseTagAttributes(m[1] || '');
    const rawUrl = attrs.get('url') || '';
    const safeUrl = sanitizeRssAttrUrl(rawUrl, false, baseUrl);
    if (!safeUrl) continue;
    const type = (attrs.get('type') || '').trim().toLowerCase();
    const medium = (attrs.get('medium') || '').trim().toLowerCase();
    const isThumbnail = fullTag.startsWith('<media:thumbnail');
    const isImageMime = type.startsWith('image/');
    const isNonImageMime = Boolean(type) && !isImageMime;
    const isImageExt = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i.test(safeUrl);
    if (isThumbnail || isImageMime || medium === 'image' || (!isNonImageMime && isImageExt)) {
      return safeUrl;
    }
  }
  return '';
}

export function parseRssOrAtomXml(xml: string, id: string, feedUrl: string, fallbackSiteUrl = ''): ParsedRssFeedPayload {
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const channelHeader = isAtom
    ? xml.split(/<entry[\s>]/i)[0] || xml
    : xml.split(/<item[\s>]/i)[0] || xml;

  const safeFallbackSite = sanitizeRssAttrUrl(fallbackSiteUrl || feedUrl, false);
  const title = extractXmlTag(channelHeader, 'title') || id;
  let rawSiteUrl = '';
  if (isAtom) {
    rawSiteUrl = extractAtomPreferredLink(channelHeader, safeFallbackSite);
  } else {
    rawSiteUrl = sanitizeRssAttrUrl(extractXmlTag(channelHeader, 'link'), false, safeFallbackSite);
  }
  const siteUrl = rawSiteUrl || safeFallbackSite;
  const description = stripHtmlTags(extractXmlTag(channelHeader, 'description') || extractXmlTag(channelHeader, 'subtitle'));
  const imageBlock = channelHeader.match(/<image\b[^>]*>([\s\S]*?)<\/image>/i)?.[1] || '';
  const icon = sanitizeRssAttrUrl(
    extractXmlTag(imageBlock, 'url') || extractXmlTag(channelHeader, 'icon') || extractXmlTag(channelHeader, 'logo'),
    false,
    siteUrl
  );
  const updatedAt = extractXmlTag(channelHeader, 'lastBuildDate') || extractXmlTag(channelHeader, 'updated') || extractXmlTag(channelHeader, 'pubDate');

  const itemRegex = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items: ParsedRssItem[] = [];
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && items.length < 20) {
    const block = match[1];
    const itemTitle = stripHtmlTags(extractXmlTag(block, 'title')) || '无标题';
    let link = '';
    if (isAtom) {
      link = extractAtomPreferredLink(block, siteUrl);
    } else {
      link =
        sanitizeRssAttrUrl(extractXmlTag(block, 'link'), false, siteUrl) ||
        sanitizeRssAttrUrl(extractXmlTag(block, 'guid'), false, siteUrl);
    }
    const safeLink = link || siteUrl;
    const pubDate = extractXmlTag(block, 'pubDate') || extractXmlTag(block, 'published') || extractXmlTag(block, 'updated');
    const rawDesc = extractXmlTag(block, 'description') || extractXmlTag(block, 'summary');
    const rawEncoded = extractXmlTag(block, 'content:encoded') || extractXmlTag(block, 'content');
    const richRaw = rawEncoded || rawDesc;
    const sanitized = sanitizeRssHtml(richRaw, safeLink || feedUrl);

    const cover = extractFirstImageSrc(sanitized) || extractImageEnclosureUrl(block, safeLink || feedUrl);

    const plainSummary = stripHtmlTags(rawDesc || sanitized);
    const summary = plainSummary.length > 220 ? `${plainSummary.slice(0, 220).trim()}…` : plainSummary;

    items.push({
      title: itemTitle,
      link: safeLink,
      pubDate,
      summary,
      cover,
      contentHtml: sanitized,
    });
  }

  return {
    ok: true,
    id,
    feedUrl,
    title,
    siteUrl,
    description,
    icon,
    updatedAt,
    syncedAt: new Date().toISOString(),
    items,
  };
}

async function handleRssFeedRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  const id = (url.searchParams.get('id') || 'juya-ai-daily').trim();
  const wantsRefresh = url.searchParams.get('refresh') === '1';
  const builtin = BUILTIN_RSS_SUBSCRIPTIONS[id];
  if (!builtin) {
    return jsonResponse({ ok: false, error: 'Unknown RSS subscription id' }, 404, 'no-store');
  }
  if (!isSafePublicHttpsUrl(builtin.feedUrl)) {
    return jsonResponse({ ok: false, error: 'Unsafe feed URL' }, 400, 'no-store');
  }
  const forceRefresh =
    wantsRefresh &&
    isSameOriginBrowserRequest(request, url, false) &&
    (await checkRefreshCooldown(`rss:${id}`, 30));

  const kvKey = `rss_feed_v1:${id}`;
  const cacheUrl = `https://rss-cache.sonetto.internal/v1/${encodeURIComponent(id)}`;
  const kv = getSiteKv(env);
  const edgeCache = getEdgeCache();

  if (!forceRefresh) {
    if (edgeCache) {
      try {
        const hit = await edgeCache.match(cacheUrl);
        if (hit) {
          return jsonResponse(await hit.json(), 200, 'public, max-age=180, s-maxage=900');
        }
      } catch {}
    }
    if (kv) {
      try {
        const cached = await kv.get(kvKey);
        if (cached) {
          if (edgeCache) {
            edgeCache
              .put(
                cacheUrl,
                new Response(cached, {
                  headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': `public, max-age=${RSS_FEED_CACHE_TTL_SEC}`,
                  },
                })
              )
              .catch(() => {});
          }
          return jsonResponse(JSON.parse(cached), 200, 'public, max-age=180, s-maxage=900');
        }
      } catch {}
    }
  }

  try {
    const upstream = await fetch(builtin.feedUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(9000),
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
        'User-Agent': 'SonettoLibraryRSS/1.0 (+https://sonetto.wiki/rss)',
      },
    });
    if (!upstream.ok) {
      throw new Error(`RSS upstream HTTP ${upstream.status}`);
    }
    const xml = await readTextWithLimit(upstream, 2 * 1024 * 1024);
    if (xml === null) {
      throw new Error('RSS payload exceeded 2MB safety limit');
    }
    const parsed = parseRssOrAtomXml(xml, id, builtin.feedUrl, builtin.siteUrl);
    const serialized = JSON.stringify(parsed);

    if (kv) {
      try {
        await kv.put(kvKey, serialized, { expirationTtl: RSS_FEED_CACHE_TTL_SEC });
      } catch {}
    }
    if (edgeCache) {
      try {
        await edgeCache.put(
          cacheUrl,
          new Response(serialized, {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': `public, max-age=${RSS_FEED_CACHE_TTL_SEC}`,
            },
          })
        );
      } catch {}
    }
    return jsonResponse(parsed, 200, 'public, max-age=180, s-maxage=900');
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        id,
        feedUrl: builtin.feedUrl,
        title: builtin.name,
        siteUrl: builtin.siteUrl,
        description: '',
        icon: '',
        updatedAt: '',
        syncedAt: new Date().toISOString(),
        items: [],
        error: err instanceof Error ? err.message : 'RSS fetch failed',
      } satisfies ParsedRssFeedPayload,
      200,
      'no-store'
    );
  }
}

/* ============================================================================
   Music Edge Proxy (Meting Playlist + NetEase Rich YRC/Translation Lyrics)
   & Lightweight KV Co-listening Sync Room ("一起听")
   ============================================================================ */
const MUSIC_METING_MIRRORS = [
  'https://api.injahow.cn/meting/?server=:server&type=:type&id=:id',
  'https://api.qijieya.cn/meting/?server=:server&type=:type&id=:id',
  'https://api.i-meto.com/meting/api?server=:server&type=:type&id=:id',
];
const ALLOWED_MUSIC_SERVERS = new Set(['netease', 'tencent', 'kugou', 'baidu', 'kuwo']);
const ALLOWED_MUSIC_TYPES = new Set(['playlist', 'song', 'album', 'artist']);
const MUSIC_PLAYLIST_TTL_SEC = 1800; // 30m
const MUSIC_LYRIC_TTL_SEC = 86400; // 24h
const MUSIC_COVER_TTL_SEC = 604800; // 7d
const COLISTEN_ROOM_TTL_SEC = 14400; // 4h
const COLISTEN_KEY_PREFIX = 'colisten_room_v1:';

interface WorkerMusicTrack {
  id: string;
  songId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  src: string;
  lrc: string;
}

function upgradeMusicCoverUrl(rawUrl: string, size = 800): string {
  const safeSize = Math.max(80, Math.min(1200, Math.round(size)));
  const cleaned = toHttpsUrl(rawUrl);
  if (!cleaned) return '';
  try {
    const u = new URL(cleaned);
    const host = u.hostname.toLowerCase();
    if (host.endsWith('music.126.net')) {
      u.protocol = 'https:';
      u.searchParams.set('param', `${safeSize}y${safeSize}`);
      return u.toString();
    }
    if (host.endsWith('gtimg.cn') || host.endsWith('y.qq.com')) {
      const qqSize = safeSize >= 700 ? 800 : safeSize >= 420 ? 500 : safeSize >= 220 ? 300 : 150;
      u.pathname = u.pathname.replace(/T002R\d+x\d+/i, `T002R${qqSize}x${qqSize}`);
      return u.toString();
    }
    if (host.endsWith('kugou.com')) {
      const kgSize = safeSize >= 400 ? 480 : 240;
      u.pathname = u.pathname.replace(/\/stdmusic\/\d+\//i, `/stdmusic/${kgSize}/`);
      return u.toString();
    }
  } catch {
    // Keep original URL on parse failure
  }
  return cleaned;
}

function isDirectCoverCdnUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (
      host.endsWith('music.126.net') ||
      host.endsWith('gtimg.cn') ||
      host.endsWith('y.qq.com') ||
      host.endsWith('kugou.com') ||
      host.endsWith('kuwo.cn')
    ) {
      return true;
    }
    return /\.(jpg|jpeg|png|webp|avif)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

async function enrichNeteaseTracksMetadata(tracks: WorkerMusicTrack[]): Promise<void> {
  const numericIds = Array.from(
    new Set(tracks.map((t) => t.songId).filter((id) => /^\d{4,16}$/.test(id)))
  );
  if (numericIds.length === 0) return;

  const metaMap = new Map<string, { picUrl: string; album: string; duration: number }>();
  const chunkSize = 250;
  const maxChunks = 3;
  const chunks: string[][] = [];
  for (let c = 0; c < Math.min(maxChunks, Math.ceil(numericIds.length / chunkSize)); c++) {
    chunks.push(numericIds.slice(c * chunkSize, (c + 1) * chunkSize));
  }

  // Run chunks in parallel with a tight 2.6s cap so cold playlist fetches stay fast
  await Promise.allSettled(
    chunks.map(async (chunk) => {
      try {
        const body = new URLSearchParams({
          c: JSON.stringify(chunk.map((id) => ({ id: Number(id) }))),
        });
        const res = await fetch('https://music.163.com/api/v3/song/detail', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: 'https://music.163.com/',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json',
          },
          body: body.toString(),
          signal: AbortSignal.timeout(2600),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          songs?: Array<{
            id?: number | string;
            dt?: number;
            al?: { name?: string; picUrl?: string };
          }>;
        };
        for (const song of json.songs || []) {
          const sid = String(song?.id || '').trim();
          const picUrl = toHttpsUrl(song?.al?.picUrl || '');
          if (!sid) continue;
          metaMap.set(sid, {
            picUrl,
            album: typeof song?.al?.name === 'string' ? song.al.name.trim() : '',
            duration: typeof song?.dt === 'number' && song.dt > 0 ? Math.round(song.dt / 1000) : 0,
          });
        }
      } catch {
        // Fail open; remaining covers upgrade on-demand via /api/music/cover
      }
    })
  );

  for (const track of tracks) {
    const meta = track.songId ? metaMap.get(track.songId) : undefined;
    if (meta?.picUrl) {
      track.cover = upgradeMusicCoverUrl(meta.picUrl, 800);
    }
    if (meta?.album && (!track.album || track.album === '网易云歌单')) {
      track.album = meta.album;
    }
    if (meta?.duration && !track.duration) {
      track.duration = meta.duration;
    }
  }
}

async function fetchNeteasePlaylistOfficialFallback(playlistId: string): Promise<WorkerMusicTrack[]> {
  if (!/^\d{3,16}$/.test(playlistId)) return [];
  try {
    const detailRes = await fetch(
      `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}&n=100`,
      {
        headers: {
          Referer: 'https://music.163.com/',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!detailRes.ok) return [];
    const detailJson = (await detailRes.json()) as {
      playlist?: {
        name?: string;
        trackIds?: Array<{ id?: number | string }>;
        tracks?: Array<{
          id?: number | string;
          name?: string;
          dt?: number;
          ar?: Array<{ name?: string }>;
          al?: { name?: string; picUrl?: string };
        }>;
      };
    };
    const plName = String(detailJson?.playlist?.name || '网易云歌单').trim();
    const rawIds = (detailJson?.playlist?.trackIds || [])
      .map((x) => String(x?.id || '').trim())
      .filter((x) => /^\d{4,16}$/.test(x))
      .slice(0, 250);

    let songs = detailJson?.playlist?.tracks || [];
    if (rawIds.length > songs.length) {
      try {
        const body = new URLSearchParams({
          c: JSON.stringify(rawIds.map((id) => ({ id: Number(id) }))),
        });
        const songRes = await fetch('https://music.163.com/api/v3/song/detail', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: 'https://music.163.com/',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json',
          },
          body: body.toString(),
          signal: AbortSignal.timeout(4500),
        });
        if (songRes.ok) {
          const songJson = (await songRes.json()) as { songs?: typeof songs };
          if (Array.isArray(songJson?.songs) && songJson.songs.length > 0) {
            songs = songJson.songs;
          }
        }
      } catch {}
    }

    return songs
      .map((s, idx) => {
        const sid = String(s?.id || '').trim();
        if (!/^\d{4,16}$/.test(sid)) return null;
        const artists = Array.isArray(s?.ar)
          ? s.ar.map((a) => String(a?.name || '').trim()).filter(Boolean).join('/')
          : '';
        const coverRaw = toHttpsUrl(s?.al?.picUrl || '');
        return {
          id: `netease-${sid}-${idx}`,
          songId: sid,
          title: String(s?.name || `Track ${idx + 1}`).trim(),
          artist: artists || 'Unknown Artist',
          album: String(s?.al?.name || plName).trim(),
          duration: typeof s?.dt === 'number' && s.dt > 0 ? Math.round(s.dt / 1000) : 0,
          cover: coverRaw ? upgradeMusicCoverUrl(coverRaw, 800) : '/images/cover-m3.jpg',
          src: `https://api.injahow.cn/meting/?server=netease&type=url&id=${sid}`,
          lrc: `https://api.injahow.cn/meting/?server=netease&type=lrc&id=${sid}`,
        } satisfies WorkerMusicTrack;
      })
      .filter((t): t is WorkerMusicTrack => t !== null);
  } catch {
    return [];
  }
}

function finalizeTrackCoverUrl(rawCover: string): string {
  const cleaned = toHttpsUrl(rawCover);
  if (!cleaned) return '/images/cover-m3.jpg';
  if (cleaned.startsWith('/')) return cleaned;
  if (isDirectCoverCdnUrl(cleaned)) {
    return upgradeMusicCoverUrl(cleaned, 800);
  }
  if (isSafePublicHttpsUrl(cleaned)) {
    return `/api/music/cover?url=${encodeURIComponent(cleaned)}&size=800`;
  }
  return cleaned;
}

function extractSongIdFromMeting(item: Record<string, unknown>, fallbackIdx: number): string {
  const candidates = [String(item.id || ''), String(item.url || ''), String(item.lrc || '')];
  for (const cand of candidates) {
    const qMatch = cand.match(/[?&]id=(\d{4,16})/i);
    if (qMatch?.[1]) return qMatch[1];
    if (/^\d{4,16}$/.test(cand.trim())) return cand.trim();
  }
  return `track-${fallbackIdx}`;
}

async function handleMusicPlaylistRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const server = (url.searchParams.get('server') || 'netease').trim().toLowerCase();
  const type = (url.searchParams.get('type') || 'playlist').trim().toLowerCase();
  const id = (url.searchParams.get('id') || '').trim();
  const wantsRefresh = url.searchParams.get('refresh') === '1';

  if (!ALLOWED_MUSIC_SERVERS.has(server) || !ALLOWED_MUSIC_TYPES.has(type) || !/^[a-zA-Z0-9_-]{3,40}$/.test(id)) {
    return jsonResponse({ ok: false, error: '无效的音乐歌单参数' }, 400);
  }
  const forceRefresh =
    wantsRefresh &&
    isSameOriginBrowserRequest(request, url, false) &&
    (await checkRefreshCooldown(`music_pl:${server}:${type}:${id}`, 30));

  const kv = getSiteKv(env);
  const kvKey = `music_playlist_v2:${server}:${type}:${id}`;
  const edgeCache = getEdgeCache();
  const cacheUrl = new Request(`https://music-cache.sonetto.internal/v2/playlist/${server}/${type}/${id}`);

  if (!forceRefresh && edgeCache && request.method === 'GET') {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit && hit.ok) return hit;
    } catch {}
  }
  if (!forceRefresh && kv) {
    try {
      const raw = await kv.get(kvKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.ok && Array.isArray(parsed.tracks) && parsed.tracks.length > 0) {
          return jsonResponse(parsed, 200, 'public, max-age=300, s-maxage=900');
        }
      }
    } catch {}
  }

  const persistAndRespond = async (tracks: WorkerMusicTrack[]): Promise<Response> => {
    const payload = {
      ok: true,
      server,
      type,
      id,
      total: tracks.length,
      syncedAt: new Date().toISOString(),
      tracks,
    };
    const serialized = JSON.stringify(payload);
    if (kv) {
      try {
        await kv.put(kvKey, serialized, { expirationTtl: MUSIC_PLAYLIST_TTL_SEC });
      } catch {}
    }
    if (edgeCache) {
      try {
        await edgeCache.put(
          cacheUrl,
          new Response(serialized, {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': `public, max-age=${MUSIC_PLAYLIST_TTL_SEC}`,
            },
          })
        );
      } catch {}
    }
    return jsonResponse(payload, 200, 'public, max-age=300, s-maxage=900');
  };

  for (const tpl of MUSIC_METING_MIRRORS) {
    const endpoint = tpl
      .replace(':server', encodeURIComponent(server))
      .replace(':type', encodeURIComponent(type))
      .replace(':id', encodeURIComponent(id));
    try {
      const res = await fetch(endpoint, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5500),
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) continue;

      const tracks: WorkerMusicTrack[] = data
        .map((rawItem: unknown, idx: number) => {
          const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<string, unknown>;
          const songId = extractSongIdFromMeting(item, idx);
          return {
            id: `${server}-${songId}-${idx}`,
            songId: /^\d+$/.test(songId) ? songId : '',
            title: String(item.name || item.title || `Track ${idx + 1}`).trim(),
            artist: String(item.artist || item.author || 'Unknown Artist').trim(),
            album: String(item.album || (server === 'netease' ? '网易云歌单' : server.toUpperCase())).trim(),
            duration: 0,
            cover: toHttpsUrl(item.pic || item.cover) || '/images/cover-m3.jpg',
            src: toHttpsUrl(item.url),
            lrc: toHttpsUrl(item.lrc),
          };
        })
        .filter((t) => Boolean(t.src));

      if (tracks.length === 0) continue;

      // Upgrade NetEase covers to direct 800x800 CDN URLs (+ real album names & durations) in parallel
      if (server === 'netease') {
        await enrichNeteaseTracksMetadata(tracks);
      }
      for (const track of tracks) {
        track.cover = finalizeTrackCoverUrl(track.cover);
      }

      return persistAndRespond(tracks);
    } catch {
      // Try next mirror
    }
  }

  // 4th resilient fallback: official NetEase public playlist detail API when Meting mirrors are down
  if (server === 'netease' && type === 'playlist') {
    const officialTracks = await fetchNeteasePlaylistOfficialFallback(id);
    if (officialTracks.length > 0) {
      return persistAndRespond(officialTracks);
    }
  }

  return jsonResponse({ ok: false, server, type, id, tracks: [], error: '歌单上游镜像暂时不可用' }, 502, 'no-store');
}

async function handleMusicCoverRoute(request: Request, _env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const rawTarget = toHttpsUrl(url.searchParams.get('url') || '');
  // Restrict strictly to music CDN & configured Meting mirror hosts (prevents CWE-601 open redirect & KV spam)
  if (!rawTarget || !isAllowedMusicCoverProxyUrl(rawTarget)) {
    return jsonResponse({ error: 'Invalid or disallowed cover URL' }, 400);
  }
  const reqSize = Number(url.searchParams.get('size') || '800');
  const size = Number.isFinite(reqSize) ? Math.max(80, Math.min(1200, Math.round(reqSize))) : 800;

  if (isAllowedMusicCdnHost(new URL(rawTarget).hostname)) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: upgradeMusicCoverUrl(rawTarget, size),
        'Cache-Control': `public, max-age=${MUSIC_COVER_TTL_SEC}, s-maxage=${MUSIC_COVER_TTL_SEC}`,
      },
    });
  }

  const edgeCache = getEdgeCache();
  const hash = md5Hex(rawTarget);
  const cacheUrl = new Request(`https://music-cache.sonetto.internal/v2/cover/${hash}`);

  let resolvedBase = '';
  if (edgeCache && request.method === 'GET') {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit) resolvedBase = (await hit.text()).trim();
    } catch {}
  }

  if (!resolvedBase) {
    let current = rawTarget;
    for (let hop = 0; hop < 3; hop++) {
      if (!isAllowedMusicCoverProxyUrl(current)) break;
      try {
        const res = await fetch(current, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          },
          signal: AbortSignal.timeout(5000),
        });
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          const next = toHttpsUrl(new URL(loc, current).toString());
          if (!isAllowedMusicCoverProxyUrl(next)) break;
          current = next;
          if (isAllowedMusicCdnHost(new URL(current).hostname)) {
            resolvedBase = current;
            break;
          }
          continue;
        }
        break;
      } catch {
        break;
      }
    }

    if (resolvedBase && edgeCache) {
      try {
        await edgeCache.put(
          cacheUrl,
          new Response(resolvedBase, {
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': `public, max-age=${MUSIC_COVER_TTL_SEC}`,
            },
          })
        );
      } catch {}
    }
  }

  const finalTarget =
    resolvedBase && isAllowedMusicCoverProxyUrl(resolvedBase)
      ? upgradeMusicCoverUrl(resolvedBase, size)
      : rawTarget;
  return new Response(null, {
    status: 302,
    headers: {
      Location: finalTarget,
      'Cache-Control': resolvedBase
        ? `public, max-age=${MUSIC_COVER_TTL_SEC}, s-maxage=${MUSIC_COVER_TTL_SEC}`
        : 'no-store',
    },
  });
}

async function handleMusicLyricRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const songId = (url.searchParams.get('songId') || '').trim();
  const fallbackLrc = toHttpsUrl(url.searchParams.get('lrc') || '');
  const hasNumericId = /^\d{4,16}$/.test(songId);
  const safeFallbackLrc =
    fallbackLrc &&
    isSafePublicHttpsUrl(fallbackLrc) &&
    isAllowedMetingHost(new URL(fallbackLrc).hostname)
      ? fallbackLrc
      : '';
  if (!hasNumericId && !safeFallbackLrc) {
    return jsonResponse({ ok: false, error: '缺少有效歌曲 ID 或受信任的歌词地址' }, 400);
  }

  const kv = getSiteKv(env);
  const edgeCache = getEdgeCache();
  const cacheIdentity = hasNumericId ? `netease:${songId}` : `url:${md5Hex(safeFallbackLrc)}`;
  const kvKey = `music_lyric_v1:${cacheIdentity}`;
  const cacheUrl = new Request(`https://music-cache.sonetto.internal/v1/lyric/${encodeURIComponent(cacheIdentity)}`);

  if (edgeCache && request.method === 'GET') {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit) return hit;
    } catch {}
  }
  if (hasNumericId && kv) {
    try {
      const cached = await kv.get(kvKey);
      if (cached) {
        return jsonResponse(JSON.parse(cached), 200, 'public, max-age=3600, s-maxage=86400');
      }
    } catch {}
  }

  let lrc = '';
  let tlyric = '';
  let romalrc = '';
  let yrc = '';
  let source = 'none';

  // 1. Query NetEase official public lyric endpoint for rich YRC + translation + romaji
  if (hasNumericId) {
    try {
      const neRes = await fetch(
        `https://music.163.com/api/song/lyric?id=${encodeURIComponent(songId)}&lv=1&kv=1&tv=-1&rv=-1&yv=1`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
            Referer: 'https://music.163.com/',
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(6500),
        }
      );
      if (neRes.ok) {
        const text = await readTextWithLimit(neRes, 512 * 1024);
        if (text) {
          const neJson = JSON.parse(text) as {
            lrc?: { lyric?: string };
            tlyric?: { lyric?: string };
            romalrc?: { lyric?: string };
            yrc?: { lyric?: string };
          };
          lrc = typeof neJson.lrc?.lyric === 'string' ? neJson.lrc.lyric : '';
          tlyric = typeof neJson.tlyric?.lyric === 'string' ? neJson.tlyric.lyric : '';
          romalrc = typeof neJson.romalrc?.lyric === 'string' ? neJson.romalrc.lyric : '';
          yrc = typeof neJson.yrc?.lyric === 'string' ? neJson.yrc.lyric : '';
          if (lrc || yrc) source = 'netease';
        }
      }
    } catch {
      // Fall through to Meting fallback LRC URL
    }
  }

  // 2. Fallback to allowlisted Meting LRC URL if NetEase rich API yielded empty lyrics
  if (!lrc && !yrc && safeFallbackLrc) {
    try {
      const mRes = await fetch(safeFallbackLrc, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (mRes.ok) {
        const text = await readTextWithLimit(mRes, 256 * 1024);
        if (text && text.trim()) {
          lrc = text;
          source = 'meting';
        }
      }
    } catch {}
  }

  const payload = { ok: Boolean(lrc || yrc), source, songId, lrc, tlyric, romalrc, yrc };
  if (payload.ok) {
    const serialized = JSON.stringify(payload);
    if (hasNumericId && kv) {
      try {
        await kv.put(kvKey, serialized, { expirationTtl: MUSIC_LYRIC_TTL_SEC });
      } catch {}
    }
    if (edgeCache) {
      try {
        await edgeCache.put(
          cacheUrl,
          new Response(serialized, {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': `public, max-age=${MUSIC_LYRIC_TTL_SEC}`,
            },
          })
        );
      } catch {}
    }
  }

  return jsonResponse(payload, 200, payload.ok ? 'public, max-age=3600, s-maxage=86400' : 'no-store');
}

interface CoListenMemberProfile {
  peerId: string;
  name: string;
  role: 'host' | 'guest';
  device: string;
  status?: string;
  joinedAt: number;
  lastSeen: number;
}

interface CoListenReaction {
  id: string;
  peerId: string;
  peerName: string;
  emoji: string;
  at: number;
}

interface CoListenQueueItem {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  src: string;
  lrc: string;
  songId: string;
  requestedByPeerId: string;
  requestedByName: string;
  requestedAt: number;
  votes: string[];
}

interface CoListenRoomState {
  code: string;
  playlistId: string;
  server: string;
  metingId: string;
  trackId: string;
  trackTitle: string;
  trackArtist: string;
  trackCover: string;
  trackSrc: string;
  trackLrc: string;
  trackSongId: string;
  isPlaying: boolean;
  positionSec: number;
  updatedAt: number;
  updatedBy: string;
  seq: number;
  hostPeerId?: string;
  members: Record<string, number>;
  memberProfiles?: Record<string, CoListenMemberProfile>;
  peerSecrets?: Record<string, string>;
  reactions?: CoListenReaction[];
  queue?: CoListenQueueItem[];
}

const ALLOWED_ROOM_REACTIONS = new Set(['🎵', '❤️', '✨', '🔥', '🌙']);
const COLISTEN_REACTION_TTL_MS = 25_000;
const COLISTEN_MAX_REACTIONS = 16;
const COLISTEN_MAX_QUEUE = 20;
const FORBIDDEN_PROTO_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
  'isprototypeof',
  'propertyisenumerable',
  'tolocalestring',
  '__definegetter__',
  '__definesetter__',
  '__lookupgetter__',
  '__lookupsetter__',
]);

function hasOwn(obj: unknown, key: string): boolean {
  return Boolean(obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key));
}

function sanitizePeerId(raw: unknown): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[a-zA-Z0-9_-]{3,40}$/.test(cleaned)) return '';
  if (FORBIDDEN_PROTO_KEYS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

function generatePeerSecret(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPeerSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`sonetto-room-peer-v1:${secret}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyRoomPeerSecret(room: CoListenRoomState, peerId: string, provided: unknown): Promise<boolean> {
  if (typeof provided !== 'string' || provided.length < 16 || provided.length > 128) return false;
  if (!room.peerSecrets || !hasOwn(room.peerSecrets, peerId)) return false;
  const expected = room.peerSecrets[peerId];
  if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected)) return false;
  const actual = await hashPeerSecret(provided);
  return timingSafeEqualStr(actual, expected);
}

function toPublicRoomState(room: CoListenRoomState): Omit<CoListenRoomState, 'peerSecrets'> {
  const { peerSecrets: _omit, ...publicRoom } = room;
  return publicRoom;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function generateRoomItemId(prefix: string): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}

function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{4,10}$/.test(code);
}

function sanitizePeerName(raw: unknown, peerId: string): string {
  const cleaned = typeof raw === 'string' ? raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24) : '';
  if (cleaned) return cleaned;
  const suffix = peerId.replace(/^p-/i, '').slice(0, 4).toUpperCase() || '0000';
  return `听众 ${suffix}`;
}

function sanitizePeerDevice(raw: unknown): string {
  const cleaned = typeof raw === 'string' ? raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 32) : '';
  return cleaned || 'Web';
}

function sanitizePeerStatus(raw: unknown): string {
  return typeof raw === 'string'
    ? raw.replace(/[\r\n\t<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24)
    : '';
}

function sanitizeRoomMediaUrl(raw: string, maxLen: number, kind: 'cover' | 'audio' | 'lrc' = 'audio'): string {
  const cleaned = toHttpsUrl(raw).slice(0, maxLen);
  if (!cleaned) return '';
  if (cleaned.startsWith('/') && !cleaned.startsWith('//') && !cleaned.includes('..')) {
    if (kind === 'cover' && (cleaned.startsWith('/images/') || cleaned.startsWith('/api/music/cover?'))) {
      return cleaned;
    }
    return '';
  }
  if (!isSafePublicHttpsUrl(cleaned)) return '';
  try {
    const host = new URL(cleaned).hostname.toLowerCase();
    if (isAllowedMusicCdnHost(host) || isAllowedMetingHost(host)) {
      return cleaned;
    }
  } catch {}
  return '';
}

function pruneRoomReactions(raw: unknown, now: number): CoListenReaction[] {
  if (!Array.isArray(raw)) return [];
  const valid: CoListenReaction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const emoji = typeof rec.emoji === 'string' ? rec.emoji.trim() : '';
    const at = Number(rec.at);
    const peerId = typeof rec.peerId === 'string' ? rec.peerId.trim().slice(0, 40) : '';
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 48) : '';
    if (!id || !peerId || !ALLOWED_ROOM_REACTIONS.has(emoji)) continue;
    if (!Number.isFinite(at) || now - at > COLISTEN_REACTION_TTL_MS || at > now + 5_000) continue;
    valid.push({
      id,
      peerId,
      peerName: sanitizePeerName(rec.peerName, peerId),
      emoji,
      at,
    });
  }
  return valid.slice(-COLISTEN_MAX_REACTIONS);
}

function sortRoomQueue(items: CoListenQueueItem[]): CoListenQueueItem[] {
  return items.sort((a, b) => {
    if (b.votes.length !== a.votes.length) return b.votes.length - a.votes.length;
    return a.requestedAt - b.requestedAt;
  });
}

function sanitizeRoomQueue(raw: unknown): CoListenQueueItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: CoListenQueueItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 40) : '';
    const title = typeof rec.title === 'string' ? rec.title.replace(/[\r\n\t<>]/g, '').trim().slice(0, 140) : '';
    const src = sanitizeRoomMediaUrl(typeof rec.src === 'string' ? rec.src.trim() : '', 600, 'audio');
    if (!id || !title || !src) continue;
    const requestedByPeerId = sanitizePeerId(rec.requestedByPeerId) || 'peer-guest';
    const rawVotes = Array.isArray(rec.votes) ? rec.votes : [];
    const voteSet = new Set<string>();
    for (const v of rawVotes) {
      const safeVoter = sanitizePeerId(v);
      if (safeVoter) {
        voteSet.add(safeVoter);
        if (voteSet.size >= 8) break;
      }
    }
    cleaned.push({
      id,
      trackId: typeof rec.trackId === 'string' ? rec.trackId.trim().slice(0, 80) : '',
      title,
      artist: typeof rec.artist === 'string' ? rec.artist.replace(/[\r\n\t<>]/g, '').trim().slice(0, 120) : '',
      album: typeof rec.album === 'string' ? rec.album.replace(/[\r\n\t<>]/g, '').trim().slice(0, 120) : '',
      cover: sanitizeRoomMediaUrl(typeof rec.cover === 'string' ? rec.cover.trim() : '', 400, 'cover'),
      src,
      lrc: sanitizeRoomMediaUrl(typeof rec.lrc === 'string' ? rec.lrc.trim() : '', 600, 'lrc'),
      songId: typeof rec.songId === 'string' ? rec.songId.trim().slice(0, 24) : '',
      requestedByPeerId,
      requestedByName: sanitizePeerName(rec.requestedByName, requestedByPeerId),
      requestedAt: Number.isFinite(Number(rec.requestedAt)) ? Number(rec.requestedAt) : Date.now(),
      votes: Array.from(voteSet),
    });
    if (cleaned.length >= COLISTEN_MAX_QUEUE) break;
  }
  return sortRoomQueue(cleaned);
}

function syncRoomMembers(
  room: CoListenRoomState,
  now: number,
  peer?: {
    peerId: string;
    name?: unknown;
    device?: unknown;
    status?: unknown;
    hasStatus?: boolean;
    isHost?: boolean;
    forceWrite?: boolean;
  }
): { changed: boolean; memberList: CoListenMemberProfile[] } {
  const activeTimestamps: Record<string, number> = Object.create(null);
  const existingProfiles = room.memberProfiles || {};
  const existingSecrets = room.peerSecrets || {};
  const nextProfiles: Record<string, CoListenMemberProfile> = Object.create(null);
  const nextSecrets: Record<string, string> = Object.create(null);
  let changed = false;

  for (const [rawId, seenAt] of Object.entries(room.members || {})) {
    const id = sanitizePeerId(rawId);
    if (!id) {
      changed = true;
      continue;
    }
    if (typeof seenAt === 'number' && Number.isFinite(seenAt) && now - seenAt < 45_000) {
      activeTimestamps[id] = seenAt;
      const old = hasOwn(existingProfiles, id) ? existingProfiles[id] : undefined;
      const oldStatus = sanitizePeerStatus(old?.status);
      nextProfiles[id] = {
        peerId: id,
        name: sanitizePeerName(old?.name, id),
        role: old?.role === 'host' ? 'host' : 'guest',
        device: sanitizePeerDevice(old?.device),
        ...(oldStatus ? { status: oldStatus } : {}),
        joinedAt: typeof old?.joinedAt === 'number' && old.joinedAt > 0 ? old.joinedAt : seenAt,
        lastSeen: seenAt,
      };
      if (hasOwn(existingSecrets, id) && typeof existingSecrets[id] === 'string') {
        nextSecrets[id] = existingSecrets[id];
      }
    } else {
      changed = true;
    }
  }

  const candidateHost = sanitizePeerId(room.hostPeerId);
  let hostId = candidateHost && hasOwn(activeTimestamps, candidateHost) ? candidateHost : '';
  const safePeerId = peer?.peerId ? sanitizePeerId(peer.peerId) : '';
  if (!hostId && peer?.isHost && safePeerId) {
    hostId = safePeerId;
  }

  if (peer && safePeerId) {
    const id = safePeerId;
    const prevSeen = hasOwn(activeTimestamps, id) ? activeTimestamps[id] : undefined;
    const isExisting = typeof prevSeen === 'number';
    if (isExisting || Object.keys(activeTimestamps).length < 8) {
      const prevProfile = hasOwn(nextProfiles, id) ? nextProfiles[id] : undefined;
      const incomingName = typeof peer.name === 'string' ? peer.name.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24) : '';
      const incomingDevice = typeof peer.device === 'string' ? peer.device.replace(/[\r\n\t<>]/g, '').trim().slice(0, 32) : '';
      const nextName = incomingName || prevProfile?.name || sanitizePeerName('', id);
      const nextDevice = incomingDevice || prevProfile?.device || 'Web';
      const nextStatus = peer.hasStatus ? sanitizePeerStatus(peer.status) : prevProfile?.status || '';
      const joinedAt = prevProfile?.joinedAt || now;
      const shouldRefreshSeen = !isExisting || peer.forceWrite || now - prevSeen >= 15_000;

      if (
        !isExisting ||
        peer.forceWrite ||
        nextName !== prevProfile?.name ||
        nextDevice !== prevProfile?.device ||
        nextStatus !== (prevProfile?.status || '') ||
        shouldRefreshSeen
      ) {
        changed = true;
      }

      const effectiveSeen = shouldRefreshSeen ? now : prevSeen;
      activeTimestamps[id] = effectiveSeen;
      nextProfiles[id] = {
        peerId: id,
        name: nextName,
        role: id === hostId ? 'host' : 'guest',
        device: nextDevice,
        ...(nextStatus ? { status: nextStatus } : {}),
        joinedAt,
        lastSeen: effectiveSeen,
      };
      if (hasOwn(existingSecrets, id) && typeof existingSecrets[id] === 'string') {
        nextSecrets[id] = existingSecrets[id];
      }
    }
  }

  if (!hostId) {
    const earliest = Object.values(nextProfiles).sort((a, b) => a.joinedAt - b.joinedAt)[0];
    hostId = earliest?.peerId || '';
  }

  for (const profile of Object.values(nextProfiles)) {
    const nextRole: 'host' | 'guest' = profile.peerId === hostId ? 'host' : 'guest';
    if (profile.role !== nextRole) {
      profile.role = nextRole;
      changed = true;
    }
  }

  room.hostPeerId = hostId;
  room.members = activeTimestamps;
  room.memberProfiles = nextProfiles;
  room.peerSecrets = nextSecrets;

  const memberList = Object.values(nextProfiles).sort((a, b) => {
    if (a.role !== b.role) return a.role === 'host' ? -1 : 1;
    return a.joinedAt - b.joinedAt;
  });

  return { changed, memberList };
}

async function handlePostUnlockRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405, 'no-store');
  }
  if (!isSameOriginBrowserRequest(request, url, true)) {
    return jsonResponse({ ok: false, error: 'Cross-origin request rejected' }, 403, 'no-store');
  }
  if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
    return jsonResponse({ ok: false, error: '请先完成人机验证后再解锁文章' }, 403, 'no-store');
  }
  const kv = getSiteKv(env);
  if (!kv) {
    return jsonResponse({ ok: false, error: '站点尚未配置私有 KV 存储' }, 503, 'no-store');
  }
  let body: { slug?: string; password?: string; revision?: string };
  try {
    body = (await request.json()) as { slug?: string; password?: string; revision?: string };
  } catch {
    return jsonResponse({ ok: false, error: '请求格式错误' }, 400, 'no-store');
  }
  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const password = typeof body.password === 'string' ? body.password.trim() : '';
  if (!slug || !/^[a-zA-Z0-9._-]{1,80}$/.test(slug) || slug.includes('..')) {
    return jsonResponse({ ok: false, error: '文章标识无效' }, 400, 'no-store');
  }
  if (!password || password.length > POST_PASSWORD_MAX) {
    return jsonResponse({ ok: false, error: `请输入 1 至 ${POST_PASSWORD_MAX} 个字符的访问密码。` }, 400);
  }
  if (body.revision !== undefined && (typeof body.revision !== 'string' || !REVISION_PATTERN.test(body.revision))) {
    return jsonResponse({ ok: false, error: '文章版本无效' }, 400);
  }

  const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim();
  if (!(await checkIpRateLimit(`post-unlock:${slug}`, clientIp, 8, 300))) {
    return jsonResponse({ ok: false, error: '密码尝试次数过多，请 5 分钟后再试' }, 429, 'no-store');
  }

  let record: PrivateKvPostRecord | null = null;
  try {
    let revision = body.revision;
    // Only follow same-article redirects and bound the work on rapid edits.
    for (let hop = 0; hop < 4; hop++) {
      const raw = await kv.get(privatePostKey(slug, revision));
      if (!raw) break;
      const value = JSON.parse(raw) as PrivateKvPostRecord | { nextRevision: string };
      if ('nextRevision' in value) {
        if (typeof value.nextRevision !== 'string' || !REVISION_PATTERN.test(value.nextRevision)) break;
        revision = value.nextRevision;
        continue;
      }
      if (value.version === 1 && value.slug === slug) record = value;
      break;
    }
  } catch {
    return jsonResponse({ ok: false, error: '读取私密文章失败，请稍后重试' }, 500, 'no-store');
  }
  if (!record || !record.passwordSalt || !record.passwordHash) {
    return jsonResponse({ ok: false, error: '私密文章不存在或尚未同步' }, 404, 'no-store');
  }

  const ok = await verifyPrivatePostPassword(password, record.passwordSalt, record.passwordHash);
  if (!ok) {
    return jsonResponse({ ok: false, error: '密码不正确，请重试' }, 403, 'no-store');
  }

  return jsonResponse({ ok: true, html: record.bodyHtml || '' }, 200, 'no-store');
}

interface CoListenActionResult {
  status: number;
  payload: Record<string, unknown>;
  nextRoom?: CoListenRoomState;
  mutated: boolean;
  shouldBroadcast?: boolean;
  reaction?: CoListenReaction;
}

function buildCoListenExtractState(
  src: Record<string, unknown>,
  peerId: string,
  now: number,
  prev?: CoListenRoomState,
  forcedCode?: string
): CoListenRoomState {
  const str = (k: string, fb = '') => (typeof src[k] === 'string' ? (src[k] as string).trim() : fb);
  const pos = Number(src.positionSec);
  const hasPeerStatus = typeof src.peerStatus === 'string';
  const base: CoListenRoomState = {
    code: prev?.code || (forcedCode && isValidRoomCode(forcedCode) ? forcedCode : generateRoomCode()),
    playlistId: str('playlistId', prev?.playlistId || 'sonetto-default').slice(0, 64),
    server: str('server', prev?.server || 'netease').slice(0, 24),
    metingId: str('metingId', prev?.metingId || '8049684015').slice(0, 40),
    trackId: str('trackId', prev?.trackId || '').slice(0, 80),
    trackTitle: str('trackTitle', prev?.trackTitle || '').slice(0, 140),
    trackArtist: str('trackArtist', prev?.trackArtist || '').slice(0, 120),
    trackCover: sanitizeRoomMediaUrl(str('trackCover', prev?.trackCover || ''), 400, 'cover'),
    trackSrc: sanitizeRoomMediaUrl(str('trackSrc', prev?.trackSrc || ''), 600, 'audio'),
    trackLrc: sanitizeRoomMediaUrl(str('trackLrc', prev?.trackLrc || ''), 600, 'lrc'),
    trackSongId: str('trackSongId', prev?.trackSongId || '').slice(0, 24),
    isPlaying: typeof src.isPlaying === 'boolean' ? src.isPlaying : Boolean(prev?.isPlaying),
    positionSec: Number.isFinite(pos) && pos >= 0 ? Math.round(pos * 100) / 100 : prev?.positionSec || 0,
    updatedAt: now,
    updatedBy: peerId,
    seq: (prev?.seq || 0) + 1,
    hostPeerId: prev?.hostPeerId || peerId,
    members: { ...(prev?.members || {}) },
    memberProfiles: { ...(prev?.memberProfiles || {}) },
    peerSecrets: { ...(prev?.peerSecrets || {}) },
    reactions: pruneRoomReactions(prev?.reactions, now),
    queue: sanitizeRoomQueue(prev?.queue),
  };
  syncRoomMembers(base, now, {
    peerId,
    name: src.peerName,
    device: src.peerDevice,
    status: src.peerStatus,
    hasStatus: hasPeerStatus,
    isHost: !prev,
    forceWrite: true,
  });
  return base;
}

const ALLOWED_COLISTEN_MUTATION_ACTIONS = new Set([
  'leave',
  'rename',
  'heartbeat',
  'react',
  'queue-add',
  'queue-vote',
  'queue-remove',
  'queue-play',
  'queue-pop',
  'sync',
]);

async function processCoListenRoomMutation(
  existingInput: CoListenRoomState | null,
  action: string,
  body: Record<string, unknown>,
  peerId: string,
  now: number,
  options?: { forcedCode?: string; skipSecretCheck?: boolean }
): Promise<CoListenActionResult> {
  const providedSecret = body.peerSecret;
  const peerName = body.peerName;
  const peerDevice = body.peerDevice;
  const hasPeerStatus = typeof body.peerStatus === 'string';
  const peerStatus = body.peerStatus;

  if (action === 'create') {
    const room = buildCoListenExtractState(body, peerId, now, undefined, options?.forcedCode);
    const peerSecret = generatePeerSecret();
    const secretHash = await hashPeerSecret(peerSecret);
    room.peerSecrets = Object.assign(Object.create(null), room.peerSecrets || {}, { [peerId]: secretHash });
    const { memberList } = syncRoomMembers(room, now);
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: room,
      payload: {
        ok: true,
        persisted: true,
        peerSecret,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(room),
      },
    };
  }

  if (!existingInput) {
    return { status: 404, mutated: false, payload: { ok: false, error: '房间不存在或已过期' } };
  }

  const existing: CoListenRoomState & { reactions: CoListenReaction[]; queue: CoListenQueueItem[] } = {
    ...existingInput,
    members: { ...(existingInput.members || {}) },
    memberProfiles: { ...(existingInput.memberProfiles || {}) },
    peerSecrets: { ...(existingInput.peerSecrets || {}) },
    reactions: pruneRoomReactions(existingInput.reactions, now),
    queue: sanitizeRoomQueue(existingInput.queue),
  };
  const { changed: membershipChanged } = syncRoomMembers(existing, now);

  if (action === 'join') {
    const alreadyActive = hasOwn(existing.members, peerId);
    const hasExistingSecret = Boolean(existing.peerSecrets && hasOwn(existing.peerSecrets, peerId));
    let issuedSecret: string | undefined;

    if (alreadyActive && hasExistingSecret) {
      if (!options?.skipSecretCheck) {
        const valid = await verifyRoomPeerSecret(existing, peerId, providedSecret);
        if (!valid) {
          return { status: 403, mutated: false, payload: { ok: false, error: '成员身份校验失败，请刷新重连' } };
        }
      }
    } else {
      if (!alreadyActive && Object.keys(existing.members || {}).length >= 8) {
        return { status: 409, mutated: false, payload: { ok: false, error: '房间已满（最多 8 人）' } };
      }
      issuedSecret = generatePeerSecret();
      const secretHash = await hashPeerSecret(issuedSecret);
      existing.peerSecrets = Object.assign(Object.create(null), existing.peerSecrets || {}, {
        [peerId]: secretHash,
      });
    }

    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
      status: peerStatus,
      hasStatus: hasPeerStatus,
      forceWrite: true,
    });
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      payload: {
        ok: true,
        persisted: true,
        ...(issuedSecret ? { peerSecret: issuedSecret } : {}),
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(existing),
      },
    };
  }

  if (!ALLOWED_COLISTEN_MUTATION_ACTIONS.has(action)) {
    return { status: 400, mutated: false, payload: { ok: false, error: '不支持的房间操作' } };
  }

  if (!options?.skipSecretCheck) {
    const authedPeer = await verifyRoomPeerSecret(existing, peerId, providedSecret);
    if (!authedPeer) {
      return { status: 403, mutated: false, payload: { ok: false, error: '房间身份校验失败，请重新加入房间' } };
    }
  }

  if (action === 'leave') {
    if (existing.members) delete existing.members[peerId];
    if (existing.memberProfiles) delete existing.memberProfiles[peerId];
    if (existing.peerSecrets) delete existing.peerSecrets[peerId];
    const { memberList } = syncRoomMembers(existing, now);
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      payload: { ok: true, persisted: true, listenerCount: memberList.length, members: memberList },
    };
  }

  if (action === 'rename' || action === 'heartbeat') {
    const prevMembersSig = Object.keys(existing.members || {}).sort().join(',');
    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
      status: peerStatus,
      hasStatus: hasPeerStatus,
      forceWrite: true,
    });
    const nextMembersSig = Object.keys(existing.members || {}).sort().join(',');
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: membershipChanged || action === 'rename' || prevMembersSig !== nextMembersSig,
      nextRoom: existing,
      payload: {
        ok: true,
        persisted: true,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(existing),
      },
    };
  }

  if (action === 'react') {
    const emoji = typeof body.emoji === 'string' ? body.emoji.trim() : '';
    if (!ALLOWED_ROOM_REACTIONS.has(emoji)) {
      return { status: 400, mutated: false, payload: { ok: false, error: '不支持的表情符号' } };
    }
    const lastByPeer = [...existing.reactions].reverse().find((r) => r.peerId === peerId);
    if (lastByPeer && now - lastByPeer.at < 900) {
      return { status: 429, mutated: false, payload: { ok: false, error: '互动太频繁，请稍候再试' } };
    }
    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
      status: peerStatus,
      hasStatus: hasPeerStatus,
    });
    const senderName =
      (existing.memberProfiles && hasOwn(existing.memberProfiles, peerId) && existing.memberProfiles[peerId]?.name) ||
      sanitizePeerName(peerName, peerId);
    const reaction: CoListenReaction = {
      id: generateRoomItemId(`rx-${now}`),
      peerId,
      peerName: senderName,
      emoji,
      at: now,
    };
    existing.reactions = [...existing.reactions, reaction].slice(-COLISTEN_MAX_REACTIONS);
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      reaction,
      payload: {
        ok: true,
        persisted: true,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        reaction,
        room: toPublicRoomState(existing),
      },
    };
  }

  if (action === 'queue-add') {
    const trackObj =
      body.track && typeof body.track === 'object' ? (body.track as Record<string, unknown>) : body;
    const trackId = typeof trackObj.trackId === 'string' ? trackObj.trackId.trim().slice(0, 80) : '';
    const title =
      typeof trackObj.title === 'string' ? trackObj.title.replace(/[\r\n\t<>]/g, '').trim().slice(0, 140) : '';
    const artist =
      typeof trackObj.artist === 'string' ? trackObj.artist.replace(/[\r\n\t<>]/g, '').trim().slice(0, 120) : '';
    const album =
      typeof trackObj.album === 'string' ? trackObj.album.replace(/[\r\n\t<>]/g, '').trim().slice(0, 120) : '';
    const cover = sanitizeRoomMediaUrl(typeof trackObj.cover === 'string' ? trackObj.cover.trim() : '', 400, 'cover');
    const src = sanitizeRoomMediaUrl(typeof trackObj.src === 'string' ? trackObj.src.trim() : '', 600, 'audio');
    const lrc = sanitizeRoomMediaUrl(typeof trackObj.lrc === 'string' ? trackObj.lrc.trim() : '', 600, 'lrc');
    const songId = typeof trackObj.songId === 'string' ? trackObj.songId.trim().slice(0, 24) : '';
    if (!title || !src) {
      return { status: 400, mutated: false, payload: { ok: false, error: '无效的曲目信息或不受信任的音频源' } };
    }

    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
      status: peerStatus,
      hasStatus: hasPeerStatus,
    });
    const requesterName =
      (existing.memberProfiles && hasOwn(existing.memberProfiles, peerId) && existing.memberProfiles[peerId]?.name) ||
      sanitizePeerName(peerName, peerId);

    const dup = existing.queue.find(
      (q) => (songId && q.songId === songId) || (trackId && q.trackId === trackId) || q.src === src
    );
    let deduplicated = false;
    let targetItem: CoListenQueueItem;
    if (dup) {
      deduplicated = true;
      if (!dup.votes.includes(peerId) && dup.votes.length < 8) {
        dup.votes.push(peerId);
      }
      targetItem = dup;
    } else {
      if (existing.queue.length >= COLISTEN_MAX_QUEUE) {
        return { status: 400, mutated: false, payload: { ok: false, error: '点歌队列已满（最多 20 首）' } };
      }
      const prevMaxRequestedAt = existing.queue.reduce((mx, q) => Math.max(mx, q.requestedAt), 0);
      targetItem = {
        id: generateRoomItemId('q'),
        trackId,
        title,
        artist,
        album,
        cover,
        src,
        lrc,
        songId,
        requestedByPeerId: peerId,
        requestedByName: requesterName,
        requestedAt: Math.max(now, prevMaxRequestedAt + 1),
        votes: [peerId],
      };
      existing.queue.push(targetItem);
    }

    existing.queue = sortRoomQueue(existing.queue);
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      payload: {
        ok: true,
        persisted: true,
        deduplicated,
        item: targetItem,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(existing),
      },
    };
  }

  if (action === 'queue-vote') {
    const queueId = typeof body.queueId === 'string' ? body.queueId.trim().slice(0, 40) : '';
    const item = existing.queue.find((q) => q.id === queueId);
    if (!item) {
      return { status: 404, mutated: false, payload: { ok: false, error: '队列中未找到该曲目' } };
    }
    const idx = item.votes.indexOf(peerId);
    if (idx >= 0) {
      item.votes.splice(idx, 1);
    } else if (item.votes.length < 8) {
      item.votes.push(peerId);
    }
    existing.queue = sortRoomQueue(existing.queue);
    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
    });
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      payload: {
        ok: true,
        persisted: true,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(existing),
      },
    };
  }

  if (action === 'queue-remove') {
    const queueId = typeof body.queueId === 'string' ? body.queueId.trim().slice(0, 40) : '';
    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
    });
    const idx = existing.queue.findIndex((q) => q.id === queueId);
    if (idx < 0) {
      return { status: 404, mutated: false, payload: { ok: false, error: '队列中未找到该曲目' } };
    }
    const target = existing.queue[idx];
    const isHost = existing.hostPeerId === peerId;
    if (!isHost && target.requestedByPeerId !== peerId) {
      return { status: 403, mutated: false, payload: { ok: false, error: '仅房主或点歌人可移除该曲目' } };
    }
    existing.queue.splice(idx, 1);
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      payload: {
        ok: true,
        persisted: true,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(existing),
      },
    };
  }

  if (action === 'queue-play' || action === 'queue-pop') {
    const { memberList } = syncRoomMembers(existing, now, {
      peerId,
      name: peerName,
      device: peerDevice,
    });
    const isHost = existing.hostPeerId === peerId || memberList.length <= 1;
    if (!isHost) {
      return { status: 403, mutated: false, payload: { ok: false, error: '仅房主可切换播放点歌队列' } };
    }
    const queueId = typeof body.queueId === 'string' ? body.queueId.trim().slice(0, 40) : '';
    const idx =
      action === 'queue-play' && queueId
        ? existing.queue.findIndex((q) => q.id === queueId)
        : existing.queue.length > 0
          ? 0
          : -1;
    if (idx < 0) {
      return { status: 404, mutated: false, payload: { ok: false, error: '点歌队列为空' } };
    }
    const [picked] = existing.queue.splice(idx, 1);
    existing.trackId = picked.trackId;
    existing.trackTitle = picked.title;
    existing.trackArtist = picked.artist;
    existing.trackCover = picked.cover;
    existing.trackSrc = picked.src;
    existing.trackLrc = picked.lrc;
    existing.trackSongId = picked.songId;
    existing.isPlaying = true;
    existing.positionSec = 0;
    existing.updatedAt = now;
    existing.updatedBy = peerId;
    existing.seq = (existing.seq || 0) + 1;
    return {
      status: 200,
      mutated: true,
      shouldBroadcast: true,
      nextRoom: existing,
      payload: {
        ok: true,
        persisted: true,
        playedItem: picked,
        serverNow: now,
        listenerCount: Math.max(1, memberList.length),
        members: memberList,
        room: toPublicRoomState(existing),
      },
    };
  }

  // action === 'sync' — restricted to the active room host
  const { memberList: preSyncMembers } = syncRoomMembers(existing, now, undefined);
  const isSyncHost = existing.hostPeerId === peerId || preSyncMembers.length <= 1;
  if (!isSyncHost) {
    return { status: 403, mutated: false, payload: { ok: false, error: '仅房主可同步房间播放进度' } };
  }

  const updated = buildCoListenExtractState(body, peerId, now, existing);
  const { memberList } = syncRoomMembers(updated, now);
  return {
    status: 200,
    mutated: true,
    shouldBroadcast: true,
    nextRoom: updated,
    payload: {
      ok: true,
      persisted: true,
      serverNow: now,
      listenerCount: Math.max(1, memberList.length),
      members: memberList,
      room: toPublicRoomState(updated),
    },
  };
}

/* ============================================================================
   Cloudflare SQLite Durable Object + Hibernation WebSocket Room (MusicRoomDO)
   Provides strongly-consistent single-threaded mutations & sub-50ms realtime push
   ============================================================================ */
export class MusicRoomDO extends DurableObject<Env> {
  private roomCache: CoListenRoomState | null | undefined = undefined;
  private mutationChain: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.mutationChain.then(fn, fn);
    this.mutationChain = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  }

  private async loadRoom(): Promise<CoListenRoomState | null> {
    if (this.roomCache === undefined) {
      const stored = await this.ctx.storage.get<CoListenRoomState>('room');
      this.roomCache = stored ?? null;
    }
    if (this.roomCache) {
      const expired = Date.now() - (this.roomCache.updatedAt || 0) > COLISTEN_ROOM_TTL_SEC * 1000;
      if (expired && this.ctx.getWebSockets().length === 0) {
        this.roomCache = null;
        await this.ctx.storage.deleteAll();
      }
    }
    return this.roomCache;
  }

  private async saveRoom(room: CoListenRoomState): Promise<void> {
    this.roomCache = room;
    await this.ctx.storage.put('room', room);
    try {
      await this.ctx.storage.setAlarm(Date.now() + COLISTEN_ROOM_TTL_SEC * 1000);
    } catch {}
  }

  private buildRoomBroadcastPayload(room: CoListenRoomState, now: number, reaction?: CoListenReaction): string {
    const { memberList } = syncRoomMembers(room, now, undefined);
    room.reactions = pruneRoomReactions(room.reactions, now);
    room.queue = sanitizeRoomQueue(room.queue);
    return JSON.stringify({
      type: 'room',
      realtime: true,
      backend: 'do',
      serverNow: now,
      listenerCount: Math.max(1, memberList.length),
      members: memberList,
      ...(reaction ? { reaction } : {}),
      room: toPublicRoomState(room),
    });
  }

  private broadcastRoom(room: CoListenRoomState, now: number, reaction?: CoListenReaction): void {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;
    const msg = this.buildRoomBroadcastPayload(room, now, reaction);
    for (const ws of sockets) {
      try {
        ws.send(msg);
      } catch {
        try {
          ws.close(1011, 'Send failed');
        } catch {}
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();

    // 1. Hibernatable WebSocket upgrade (/api/music/room/ws?code=...&peerId=...&peerSecret=...)
    if ((request.headers.get('Upgrade') || '').toLowerCase() === 'websocket') {
      const peerId = sanitizePeerId(url.searchParams.get('peerId'));
      const peerSecret = url.searchParams.get('peerSecret') || '';
      if (!peerId || !peerSecret) {
        return jsonResponse({ ok: false, error: '缺少 WebSocket 身份凭据' }, 400, 'no-store');
      }
      const room = await this.loadRoom();
      if (!room) {
        return jsonResponse({ ok: false, error: '房间不存在或已过期' }, 404, 'no-store');
      }
      const authed = await verifyRoomPeerSecret(room, peerId, peerSecret);
      if (!authed) {
        return jsonResponse({ ok: false, error: '房间身份校验失败' }, 403, 'no-store');
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1] as CfWebSocket;
      server.serializeAttachment?.({ peerId });
      this.ctx.acceptWebSocket(server, [peerId]);

      syncRoomMembers(room, now, { peerId, forceWrite: true });
      await this.saveRoom(room);

      const snapshotMsg = this.buildRoomBroadcastPayload(room, now);
      try {
        server.send(snapshotMsg);
      } catch {}
      // Notify other peers immediately of updated presence
      for (const ws of this.ctx.getWebSockets()) {
        if (ws === server) continue;
        try {
          ws.send(snapshotMsg);
        } catch {}
      }

      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }

    // 2. Strictly read-only GET / HEAD snapshot
    if (request.method === 'GET' || request.method === 'HEAD') {
      const room = await this.loadRoom();
      if (!room) {
        return jsonResponse({ ok: false, error: '房间不存在或已过期' }, 404, 'no-store');
      }
      const clone: CoListenRoomState = {
        ...room,
        members: { ...(room.members || {}) },
        memberProfiles: { ...(room.memberProfiles || {}) },
        reactions: pruneRoomReactions(room.reactions, now),
        queue: sanitizeRoomQueue(room.queue),
      };
      const { memberList } = syncRoomMembers(clone, now, undefined);
      return jsonResponse(
        {
          ok: true,
          persisted: true,
          realtime: true,
          backend: 'do',
          serverNow: now,
          listenerCount: Math.max(1, memberList.length),
          members: memberList,
          room: toPublicRoomState(clone),
        },
        200,
        'no-store'
      );
    }

    // 3. Strongly-consistent single-threaded POST mutation
    if (request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, 'no-store');
      }
      const action = typeof body.action === 'string' ? body.action.trim() : '';
      const peerId = sanitizePeerId(body.peerId);
      if (!peerId) {
        return jsonResponse({ ok: false, error: '无效的客户端标识' }, 400, 'no-store');
      }
      const forcedCode = typeof body.code === 'string' ? body.code.trim().toUpperCase() : undefined;
      return this.runSerialized(async () => {
        const mutNow = Date.now();
        const existing = action === 'create' ? null : await this.loadRoom();
        const result = await processCoListenRoomMutation(existing, action, body, peerId, mutNow, {
          forcedCode,
        });

        if (result.mutated && result.nextRoom) {
          await this.saveRoom(result.nextRoom);
          if (result.shouldBroadcast) {
            this.broadcastRoom(result.nextRoom, mutNow, result.reaction);
          }
          if (action === 'leave') {
            for (const ws of this.ctx.getWebSockets(peerId)) {
              try {
                ws.close(1000, 'Left room');
              } catch {}
            }
          }
        }

        return jsonResponse(
          {
            ...result.payload,
            realtime: true,
            backend: 'do',
          },
          result.status,
          'no-store'
        );
      });
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405, 'no-store');
  }

  async webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > 16384) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    const now = Date.now();
    const type = typeof parsed.type === 'string' ? parsed.type : '';
    if (type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', serverNow: now }));
      } catch {}
      return;
    }

    const att = ws.deserializeAttachment?.() as { peerId?: string } | null | undefined;
    const peerId = sanitizePeerId(att?.peerId);
    if (!peerId) {
      try {
        ws.close(4403, 'Unauthorized');
      } catch {}
      return;
    }

    const action = type === 'heartbeat' ? 'heartbeat' : typeof parsed.action === 'string' ? parsed.action.trim() : '';
    if (!action) return;

    await this.runSerialized(async () => {
      const mutNow = Date.now();
      const room = await this.loadRoom();
      if (!room) {
        try {
          ws.send(JSON.stringify({ type: 'closed', reason: 'expired' }));
          ws.close(4404, 'Room expired');
        } catch {}
        return;
      }

      const result = await processCoListenRoomMutation(room, action, parsed, peerId, mutNow, {
        forcedCode: room.code,
        skipSecretCheck: true,
      });
      if (result.mutated && result.nextRoom) {
        await this.saveRoom(result.nextRoom);
        if (result.shouldBroadcast) {
          this.broadcastRoom(result.nextRoom, mutNow, result.reaction);
        }
      }
      if (action === 'heartbeat') {
        try {
          ws.send(JSON.stringify({ type: 'pong', serverNow: mutNow }));
        } catch {}
      } else if (result.status >= 400) {
        try {
          ws.send(JSON.stringify({ type: 'error', status: result.status, error: result.payload.error || '操作失败' }));
        } catch {}
      }
    });
  }

  async webSocketClose(ws: CfWebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code || 1000, reason || 'Closed');
    } catch {}
  }

  async webSocketError(ws: CfWebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {}
  }

  async alarm(): Promise<void> {
    const room = await this.loadRoom();
    if (!room) return;
    const now = Date.now();
    const expired = now - (room.updatedAt || 0) >= COLISTEN_ROOM_TTL_SEC * 1000;
    if (expired && this.ctx.getWebSockets().length === 0) {
      this.roomCache = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    try {
      await this.ctx.storage.setAlarm(now + COLISTEN_ROOM_TTL_SEC * 1000);
    } catch {}
  }
}

async function handleMusicRoomWsRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.MUSIC_ROOM_DO) {
    return jsonResponse({ ok: false, error: 'Durable Object WebSocket 未绑定' }, 501, 'no-store');
  }
  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
    return jsonResponse({ ok: false, error: 'Expected WebSocket upgrade' }, 426, 'no-store');
  }
  const origin = (request.headers.get('Origin') || '').trim();
  if (origin && origin !== url.origin) {
    return jsonResponse({ ok: false, error: 'Cross-origin WebSocket rejected' }, 403, 'no-store');
  }
  if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
    return jsonResponse({ ok: false, error: 'Human verification required' }, 403, 'no-store');
  }
  const code = (url.searchParams.get('code') || '').trim().toUpperCase();
  if (!isValidRoomCode(code)) {
    return jsonResponse({ ok: false, error: '房间号格式无效' }, 400, 'no-store');
  }
  const peerId = sanitizePeerId(url.searchParams.get('peerId'));
  if (!peerId) {
    return jsonResponse({ ok: false, error: '无效的客户端标识' }, 400, 'no-store');
  }
  const stub = env.MUSIC_ROOM_DO.get(env.MUSIC_ROOM_DO.idFromName(code));
  return stub.fetch(request);
}

async function handleMusicRoomRoute(request: Request, env: Env, url: URL): Promise<Response> {
  const doNamespace = env.MUSIC_ROOM_DO;
  const kv = getSiteKv(env);
  if (!doNamespace && !kv) {
    return jsonResponse({ ok: false, persisted: false, error: '房间存储未配置，请使用本地模式' }, 503, 'no-store');
  }

  if (request.method === 'GET' || request.method === 'HEAD') {
    const code = (url.searchParams.get('code') || '').trim().toUpperCase();
    if (!isValidRoomCode(code)) {
      return jsonResponse({ ok: false, error: '房间号格式无效' }, 400, 'no-store');
    }
    if (doNamespace) {
      const stub = doNamespace.get(doNamespace.idFromName(code));
      return stub.fetch(new Request(`https://music-room.internal/api/music/room?code=${encodeURIComponent(code)}`, { method: request.method }));
    }
    const raw = await kv!.get(`${COLISTEN_KEY_PREFIX}${code}`);
    if (!raw) {
      return jsonResponse({ ok: false, error: '房间不存在或已过期' }, 404, 'no-store');
    }
    try {
      const room = JSON.parse(raw) as CoListenRoomState;
      const now = Date.now();
      // Strictly read-only on GET/HEAD (never mutate KV or insert members from unauthenticated query params)
      const { memberList } = syncRoomMembers(room, now, undefined);
      room.reactions = pruneRoomReactions(room.reactions, now);
      room.queue = sanitizeRoomQueue(room.queue);
      return jsonResponse(
        {
          ok: true,
          persisted: true,
          realtime: false,
          backend: 'kv',
          serverNow: now,
          listenerCount: Math.max(1, memberList.length),
          members: memberList,
          room: toPublicRoomState(room),
        },
        200,
        'no-store'
      );
    } catch {
      return jsonResponse({ ok: false, error: '房间状态解析失败' }, 500, 'no-store');
    }
  }

  if (request.method === 'POST') {
    if (!isSameOriginBrowserRequest(request, url, true)) {
      return jsonResponse({ ok: false, error: 'Cross-origin request rejected' }, 403, 'no-store');
    }
    if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
      return jsonResponse({ ok: false, error: 'Human verification required' }, 403, 'no-store');
    }
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, 'no-store');
    }

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const peerId = sanitizePeerId(body.peerId);
    if (!peerId) {
      return jsonResponse({ ok: false, error: '无效的客户端标识' }, 400, 'no-store');
    }

    if (action === 'create') {
      const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim();
      if (!(await checkIpRateLimit('room-create', clientIp, 12, 300))) {
        return jsonResponse({ ok: false, error: '创建房间过于频繁，请稍后再试' }, 429, 'no-store');
      }
      if (doNamespace) {
        const roomCode = generateRoomCode();
        const stub = doNamespace.get(doNamespace.idFromName(roomCode));
        return stub.fetch(
          new Request('https://music-room.internal/api/music/room', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, code: roomCode }),
          })
        );
      }
      const now = Date.now();
      const result = await processCoListenRoomMutation(null, 'create', body, peerId, now);
      if (result.mutated && result.nextRoom) {
        await kv!.put(`${COLISTEN_KEY_PREFIX}${result.nextRoom.code}`, JSON.stringify(result.nextRoom), {
          expirationTtl: COLISTEN_ROOM_TTL_SEC,
        });
      }
      return jsonResponse({ ...result.payload, realtime: false, backend: 'kv' }, result.status, 'no-store');
    }

    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (!isValidRoomCode(code)) {
      return jsonResponse({ ok: false, error: '无效的房间号' }, 400, 'no-store');
    }

    if (doNamespace) {
      const stub = doNamespace.get(doNamespace.idFromName(code));
      return stub.fetch(
        new Request('https://music-room.internal/api/music/room', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, code }),
        })
      );
    }

    const existingRaw = await kv!.get(`${COLISTEN_KEY_PREFIX}${code}`);
    if (!existingRaw) {
      return jsonResponse({ ok: false, error: '房间不存在或已过期' }, 404, 'no-store');
    }
    let existing: CoListenRoomState;
    try {
      existing = JSON.parse(existingRaw) as CoListenRoomState;
    } catch {
      return jsonResponse({ ok: false, error: '房间状态损坏，请重新创建房间' }, 500, 'no-store');
    }

    const now = Date.now();
    const result = await processCoListenRoomMutation(existing, action, body, peerId, now, { forcedCode: code });
    if (result.mutated && result.nextRoom) {
      await kv!.put(`${COLISTEN_KEY_PREFIX}${code}`, JSON.stringify(result.nextRoom), {
        expirationTtl: COLISTEN_ROOM_TTL_SEC,
      });
    }
    return jsonResponse({ ...result.payload, realtime: false, backend: 'kv' }, result.status, 'no-store');
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

/* ============================================================================
   Cloudflare Turnstile Full-Site First-Visit Gate (HMAC HttpOnly Cookie)
   ============================================================================ */
export function isTurnstileEnabled(env: Env): boolean {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey || !secretKey) return false;
  if (env.TURNSTILE_ENABLED?.trim().toLowerCase() === 'false') return false;
  return true;
}

function getHumanTtlHours(env: Env): number {
  const raw = Number(env.TURNSTILE_TTL_HOURS);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_HUMAN_TTL_HOURS;
  return Math.min(168, Math.round(raw));
}

export async function createHumanPassToken(
  secret: string,
  ttlSec: number,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const exp = nowSec + ttlSec;
  const sig = await hmacSha256Hex(secret, `sonetto-human-pass-v1:${exp}`);
  return `${exp}.${sig}`;
}

export async function verifyHumanPassToken(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const expStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= nowSec) return false;
  const expectedSig = await hmacSha256Hex(secret, `sonetto-human-pass-v1:${exp}`);
  return timingSafeEqualStr(sig, expectedSig);
}

async function hasValidHumanPass(request: Request, env: Env): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  const token = getCookie(request, HUMAN_COOKIE_NAME);
  if (!token) return false;
  return verifyHumanPassToken(token, secret);
}

function buildHumanCookieHeader(value: string, maxAge: number, isHttps: boolean): string {
  const parts = [
    `${HUMAN_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isHtmlNavigationRequest(request: Request, url: URL): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const p = url.pathname;
  if (
    p.startsWith('/api/') ||
    p.startsWith('/_astro/') ||
    p.startsWith('/images/') ||
    p.startsWith('/pagefind/')
  ) {
    return false;
  }
  if (STATIC_BYPASS_EXT_RE.test(p)) return false;
  return true;
}

async function serveTurnstileGatePage(env: Env, url: URL, headOnly: boolean): Promise<Response> {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() || '';
  const ttlHours = getHumanTtlHours(env);

  let html = '';
  try {
    let assetRes = await env.ASSETS.fetch(
      new Request(new URL('/verify/', url.origin), {
        method: 'GET',
        headers: { Accept: 'text/html' },
      })
    );
    if (assetRes.status >= 300 && assetRes.status < 400) {
      assetRes = await env.ASSETS.fetch(
        new Request(new URL('/verify/index.html', url.origin), {
          method: 'GET',
          headers: { Accept: 'text/html' },
        })
      );
    }
    if (assetRes.ok) {
      html = await assetRes.text();
    }
  } catch {
    // Fall back to minimal inline gate below if asset fetch unexpectedly fails
  }

  if (html) {
    html = html
      .replace(
        /<meta\s+name="turnstile-site-key"\s+content(?:="[^"]*")?\s*\/?>/i,
        `<meta name="turnstile-site-key" content="${escapeHtmlAttr(siteKey)}">`
      )
      .replace(
        /<meta\s+name="turnstile-ttl-hours"\s+content(?:="[^"]*")?\s*\/?>/i,
        `<meta name="turnstile-ttl-hours" content="${ttlHours}">`
      );
  } else {
    html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>安全验证 · Sonetto_Library</title><meta name="robots" content="noindex,nofollow"><link href="/api/fonts/css?set=gate" rel="stylesheet" onerror="this.onerror=null;this.href='https://fonts.googleapis.com/css2?family=Google+Sans+Flex:wght@400..800&family=Noto+Sans+SC:wght@400..800&display=swap'"></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;font-family:'Google Sans Flex','Noto Sans SC',sans-serif;background:#111318;color:#e2e2e9"><div style="max-width:400px;width:90%;padding:28px;border-radius:24px;background:#1d2026;text-align:center"><h1 style="margin:0 0 12px;font-size:20px">Sonetto_Library 安全验证</h1><div id="cf-slot" style="margin:20px 0"></div><p id="cf-msg" style="font-size:13px;opacity:.8">请完成下方人机验证</p></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script><script>window.addEventListener('load',function(){if(!window.turnstile)return;window.turnstile.render('#cf-slot',{sitekey:${JSON.stringify(siteKey)},theme:'auto',language:'zh-cn',callback:function(token){fetch('/api/turnstile/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token})}).then(function(r){return r.json()}).then(function(d){if(d&&d.ok){location.reload()}else{document.getElementById('cf-msg').textContent='验证失败，请刷新重试'}})}})});</script></body></html>`;
  }

  return new Response(headOnly ? null : html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      Vary: 'Cookie',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Sonetto-Gate': 'turnstile',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

interface TurnstileSiteverifyResponse {
  success?: boolean;
  hostname?: string;
  challenge_ts?: string;
  'error-codes'?: string[];
}

async function handleTurnstileVerifyRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (!isTurnstileEnabled(env)) {
    return jsonResponse({ ok: true, enabled: false });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }
  if (!isSameOriginBrowserRequest(request, url, true)) {
    return jsonResponse({ ok: false, error: 'Cross-origin verification rejected' }, 403);
  }

  let token = '';
  try {
    const body = (await request.json()) as { token?: unknown };
    token = typeof body?.token === 'string' ? body.token.trim() : '';
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  if (!token || token.length > 2048) {
    return jsonResponse({ ok: false, error: 'Missing Turnstile token' }, 400);
  }

  const secretKey = env.TURNSTILE_SECRET_KEY!.trim();
  const form = new URLSearchParams();
  form.set('secret', secretKey);
  form.set('response', token);
  const remoteIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (remoteIp) form.set('remoteip', remoteIp);

  let verifyData: TurnstileSiteverifyResponse | null = null;
  try {
    const verifyRes = await fetch(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!verifyRes.ok) {
      return jsonResponse({ ok: false, error: 'Upstream verification unavailable' }, 502);
    }
    verifyData = (await verifyRes.json()) as TurnstileSiteverifyResponse;
  } catch {
    return jsonResponse({ ok: false, error: 'Verification request failed' }, 502);
  }

  if (!verifyData?.success) {
    return jsonResponse(
      {
        ok: false,
        error: 'verification_failed',
        codes: Array.isArray(verifyData?.['error-codes']) ? verifyData['error-codes'] : [],
      },
      403
    );
  }

  const verifiedHost = (verifyData.hostname || '').trim().toLowerCase();
  const currentHost = url.hostname.trim().toLowerCase();
  const isLocalHost = currentHost === 'localhost' || currentHost === '127.0.0.1';
  const isCloudflareTestHost = verifiedHost === 'example.com';
  if (verifiedHost && !isCloudflareTestHost && !isLocalHost && verifiedHost !== currentHost) {
    return jsonResponse({ ok: false, error: 'hostname_mismatch' }, 403);
  }

  const ttlSec = getHumanTtlHours(env) * 3600;
  const passToken = await createHumanPassToken(secretKey, ttlSec);
  const cookieHeader = buildHumanCookieHeader(passToken, ttlSec, url.protocol === 'https:');

  return jsonResponse(
    { ok: true, expiresIn: ttlSec },
    200,
    'no-store',
    { 'Set-Cookie': cookieHeader }
  );
}

/* ============================================================================
   Unified Security Headers Wrapper (applies to Worker-routed HTML & API responses)
   ============================================================================ */
const HTML_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com https://giscus.app https://static.cloudflareinsights.com",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://giscus.app",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https: wss: ws: blob:",
  "frame-src 'self' https://challenges.cloudflare.com https://giscus.app",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join('; ');

function withSecurityHeaders(response: Response, url: URL, isPreview: boolean): Response {
  // Never wrap 101 WebSocket Switching Protocols responses (would strip webSocket handle & throw in workerd)
  if (response.status === 101 || (response as unknown as { webSocket?: unknown }).webSocket) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (isPreview) headers.set('X-Robots-Tag', 'noindex, nofollow');
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('Permissions-Policy')) {
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  }
  if (url.protocol === 'https:' && !headers.has('Strict-Transport-Security')) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const ct = (headers.get('Content-Type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    if (!headers.has('X-Frame-Options')) {
      headers.set('X-Frame-Options', 'SAMEORIGIN');
    }
    if (!headers.has('Content-Security-Policy')) {
      headers.set('Content-Security-Policy', HTML_CONTENT_SECURITY_POLICY);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/* ============================================================================
   Same-Origin Cloudflare Edge Google Fonts Proxy (Zero Mainland China Timeout)
   Strictly allowlists only our 3 official Google font families (no SSRF risk).
   ============================================================================ */
const ALLOWED_FONT_CSS_SETS: Record<string, string> = {
  main: 'https://fonts.googleapis.com/css2?family=Google+Sans+Code:wght@300..800&family=Noto+Sans+SC:wght@100..900&display=swap',
  gate: 'https://fonts.googleapis.com/css2?family=Google+Sans+Flex:wght@400..800&family=Noto+Sans+SC:wght@400..800&display=swap',
};
const ALLOWED_GSTATIC_FONT_PATH_RE =
  /^s\/(?:notosanssc|googlesanscode|googlesansflex)\/[a-zA-Z0-9._/-]+\.woff2$/;
const MODERN_FONT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

async function handleFontCssProxyRoute(request: Request, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const setKey = (url.searchParams.get('set') || 'main').trim();
  const upstreamUrl = ALLOWED_FONT_CSS_SETS[setKey];
  if (!upstreamUrl) {
    return new Response('/* Unknown font set */', {
      status: 404,
      headers: { 'Content-Type': 'text/css; charset=utf-8' },
    });
  }

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(`https://font-css-cache.sonetto.internal/v1/${setKey}`);
  if (edgeCache && request.method === 'GET') {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    } catch {}
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': MODERN_FONT_UA,
        Accept: 'text/css,*/*;q=0.1',
      },
    });
    if (!upstream.ok) {
      return new Response('/* Upstream font CSS unavailable */', {
        status: 502,
        headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const rawCss = await readTextWithLimit(upstream, 512 * 1024);
    if (!rawCss) {
      return new Response('/* Font CSS too large */', {
        status: 502,
        headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const rewrittenCss = rawCss.replace(
      /https:\/\/fonts\.gstatic\.com\/(s\/[a-zA-Z0-9._/-]+\.woff2)/g,
      (_match, fontPath: string) =>
        ALLOWED_GSTATIC_FONT_PATH_RE.test(fontPath) && !fontPath.includes('..')
          ? `/api/fonts/file?p=${encodeURIComponent(fontPath)}`
          : `https://fonts.gstatic.com/${fontPath}`
    );

    const response = new Response(request.method === 'HEAD' ? null : rewrittenCss, {
      status: 200,
      headers: {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'public, max-age=86400, s-maxage=604800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
    if (edgeCache && request.method === 'GET') {
      try {
        await edgeCache.put(cacheKey, response.clone());
      } catch {}
    }
    return response;
  } catch {
    return new Response('/* Font CSS fetch failed */', {
      status: 502,
      headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}

async function handleFontFileProxyRoute(request: Request, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const fontPath = (url.searchParams.get('p') || '').trim();
  if (!fontPath || fontPath.includes('..') || !ALLOWED_GSTATIC_FONT_PATH_RE.test(fontPath)) {
    return new Response('Invalid font path', { status: 400 });
  }

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(`https://font-file-cache.sonetto.internal/v1/${fontPath}`);
  if (edgeCache && request.method === 'GET') {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    } catch {}
  }

  try {
    const upstream = await fetch(`https://fonts.gstatic.com/${fontPath}`, {
      method: 'GET',
      signal: AbortSignal.timeout(9000),
      headers: { 'User-Agent': MODERN_FONT_UA },
    });
    if (!upstream.ok) {
      return new Response('Font file unavailable', { status: 502 });
    }
    const bytes = request.method === 'HEAD' ? null : await readBytesWithLimit(upstream, 4 * 1024 * 1024);
    if (request.method !== 'HEAD' && !bytes) {
      return new Response('Font file too large', { status: 502 });
    }
    const headers = new Headers({
      'Content-Type': 'font/woff2',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': url.origin,
      'X-Content-Type-Options': 'nosniff',
    });
    if (bytes) headers.set('Content-Length', String(bytes.byteLength));
    const response = new Response(bytes ? (bytes.buffer as ArrayBuffer) : null, {
      status: 200,
      headers,
    });
    if (edgeCache && request.method === 'GET' && bytes) {
      try {
        await edgeCache.put(cacheKey, response.clone());
      } catch {}
    }
    return response;
  } catch {
    return new Response('Font proxy error', { status: 502 });
  }
}

/* ============================================================================
   Private 3D / MMD Model Asset Proxy (Cloudflare R2 -> Same-Origin + Turnstile)
   Keeps distributed .pmx / texture files completely out of public GitHub repos,
   blocks direct URL downloads & external hotlinking, and fails gracefully when
   MODEL_R2 is not yet bound or populated.
   ============================================================================ */
const DEFAULT_MODEL_R2_ENTRY = 'mmd/marsha/Marsha Rosenhart配布用.pmx';
const MODEL_R2_MANIFEST_KEY = 'mmd/_manifest.json';
const MAX_MODEL_FILE_BYTES = 48 * 1024 * 1024; // 48 MB per individual asset file
const MAX_MODEL_MANIFEST_FILES = 500;
const ALLOWED_MODEL_ASSET_EXT_RE = /\.(pmx|pmd|vmd|vpd|png|jpe?g|webp|bmp|tga|sph|spa)$/i;

interface ModelR2Manifest {
  version: 1;
  modelName: string;
  entryKey: string;
  files: Array<{ key: string; size: number }>;
  totalBytes: number;
  updatedAt: string;
}

function buildModelAssetUrl(entryKey: string): string {
  const encodedPath = entryKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `/api/model-asset/${encodedPath}`;
}

async function readModelR2Manifest(bucket: R2BucketLike, strict = false): Promise<ModelR2Manifest | null> {
  try {
    const obj = await bucket.get(MODEL_R2_MANIFEST_KEY);
    if (!obj) return null;
    const raw = (await new Response(obj.body).json()) as Partial<ModelR2Manifest>;
    const validEntry = typeof raw?.entryKey === 'string' && normalizeModelR2Key(raw.entryKey, true);
    if (!validEntry || (strict && (!Array.isArray(raw.files) || raw.version !== 1))) {
      throw new Error('模型清单不完整，请先检查 R2 中的清单文件。');
    }
    return {
      version: 1,
      modelName: typeof raw.modelName === 'string' && raw.modelName.trim() ? raw.modelName.trim() : '3D 模型',
      entryKey: validEntry,
      files: Array.isArray(raw.files) ? raw.files : [],
      totalBytes: Number.isFinite(raw.totalBytes) ? Number(raw.totalBytes) : 0,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    };
  } catch (err) {
    if (strict) throw err;
    return null;
  }
}

const MODEL_VERSION_DIR = /^mmd\/v-[a-z0-9_-]{3,40}\/$/;

function modelVersionPrefix(entryKey: string): string | null {
  const prefix = entryKey.split('/').slice(0, 2).join('/') + '/';
  return MODEL_VERSION_DIR.test(prefix) ? prefix : null;
}

async function deleteModelFiles(bucket: R2BucketLike, prefix: string, keys: unknown[]): Promise<number> {
  if (!MODEL_VERSION_DIR.test(prefix)) throw new Error('无法清理未托管的模型目录。');
  const owned = new Set<string>();
  for (const key of keys) {
    if (typeof key === 'string' && key.startsWith(prefix) && normalizeModelR2Key(key, true) === key) {
      owned.add(key);
    }
  }
  if (owned.size) await bucket.delete([...owned]);
  return owned.size;
}

async function removeManifestFiles(bucket: R2BucketLike, manifest: ModelR2Manifest): Promise<number> {
  const prefix = modelVersionPrefix(manifest.entryKey);
  if (!prefix) return 0;
  return deleteModelFiles(bucket, prefix, [manifest.entryKey, ...manifest.files.map((file) => file?.key)]);
}

function getModelR2Bucket(env: Env): R2BucketLike | undefined {
  return env.MODEL_R2 || env['sonetto-model-base'];
}

async function resolveActiveModelStatus(env: Env): Promise<{
  available: boolean;
  reason?: string;
  entryKey: string;
  modelName: string;
  modelUrl: string;
  manifest: ModelR2Manifest | null;
}> {
  const fallbackEntry =
    normalizeModelR2Key(env.MODEL_ASSET_ENTRY?.trim() || DEFAULT_MODEL_R2_ENTRY, true) || DEFAULT_MODEL_R2_ENTRY;
  const bucket = getModelR2Bucket(env);
  if (!bucket) {
    return { available: false, reason: 'r2_unbound', entryKey: fallbackEntry, modelName: '', modelUrl: '', manifest: null };
  }
  try {
    const manifest = await readModelR2Manifest(bucket);
    const entryKey = manifest?.entryKey || fallbackEntry;
    const head = await bucket.head(entryKey);
    if (head) {
      return {
        available: true,
        entryKey,
        modelName: manifest?.modelName || entryKey.split('/').pop()?.replace(/\.(pmx|pmd)$/i, '') || '3D 模型',
        modelUrl: buildModelAssetUrl(entryKey),
        manifest,
      };
    }

    // Fallback: paginated auto-discovery of manually uploaded .pmx / .pmd anywhere in R2
    // (explicitly skips unreferenced mmd/v-* staging folders so partial admin uploads never go live)
    const candidates: string[] = [];
    let cursor: string | undefined = undefined;
    for (let page = 0; page < 5; page++) {
      const listed = await bucket.list({ cursor, limit: 500 });
      for (const obj of listed.objects) {
        const k = obj.key;
        if (/^mmd\/v-[^/]+\//i.test(k)) continue;
        if (/\.(pmx|pmd)$/i.test(k) && Boolean(normalizeModelR2Key(k, true))) {
          candidates.push(k);
        }
      }
      if (!listed.truncated || !listed.cursor) break;
      cursor = listed.cursor;
    }

    const discovered = candidates.sort((a, b) => {
      const aPmx = a.toLowerCase().endsWith('.pmx') ? 0 : 1;
      const bPmx = b.toLowerCase().endsWith('.pmx') ? 0 : 1;
      if (aPmx !== bPmx) return aPmx - bPmx;
      return a.split('/').length - b.split('/').length;
    })[0];

    if (discovered) {
      const cleanName = discovered.split('/').pop()?.replace(/\.(pmx|pmd)$/i, '') || '3D 模型';
      return {
        available: true,
        entryKey: discovered,
        modelName: cleanName,
        modelUrl: buildModelAssetUrl(discovered),
        manifest,
      };
    }

    return {
      available: false,
      reason: 'model_missing',
      entryKey,
      modelName: manifest?.modelName || '',
      modelUrl: '',
      manifest,
    };
  } catch {
    return { available: false, reason: 'r2_error', entryKey: fallbackEntry, modelName: '', modelUrl: '', manifest: null };
  }
}

function guessModelAssetContentType(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.tga')) return 'image/x-tga';
  if (lower.endsWith('.sph') || lower.endsWith('.spa')) return 'image/png';
  return 'application/octet-stream';
}

function safeDecodeUriPath(rawPath: string): string | null {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    // Gracefully decode valid %XX escapes while preserving literal '%' (e.g. "shadow_50%.png")
    try {
      return rawPath.replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
        try {
          return decodeURIComponent(seq);
        } catch {
          return seq;
        }
      });
    } catch {
      return null;
    }
  }
}

function formatHttpEtag(etag?: string): string | null {
  if (!etag) return null;
  const trimmed = etag.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') || trimmed.startsWith('W/"')) return trimmed;
  return `"${trimmed.replace(/"/g, '')}"`;
}

function normalizeModelR2Key(rawPath: string, alreadyDecoded = false): string | null {
  const decoded = alreadyDecoded ? rawPath : safeDecodeUriPath(rawPath);
  if (decoded === null) return null;
  const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (
    !normalized ||
    normalized.length > 240 ||
    normalized.includes('//') ||
    /[\x00-\x1f\x7f]/.test(normalized)
  ) {
    return null;
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }
  if (!ALLOWED_MODEL_ASSET_EXT_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function isProtectedModelFetchAllowed(request: Request, url: URL): boolean {
  const secFetchMode = (request.headers.get('Sec-Fetch-Mode') || '').toLowerCase();
  const secFetchDest = (request.headers.get('Sec-Fetch-Dest') || '').toLowerCase();
  // Block direct address-bar / iframe / document navigation to raw .pmx or texture files
  if (secFetchMode === 'navigate' || secFetchDest === 'document' || secFetchDest === 'iframe') {
    return false;
  }
  const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite) {
    if (secFetchSite !== 'same-origin') return false;
  }
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) {
    return false;
  }
  const referer = request.headers.get('Referer');
  if (referer) {
    try {
      if (new URL(referer).origin !== url.origin) return false;
    } catch {
      return false;
    }
  }
  // Require at least one explicit same-origin browser fetch signal
  return secFetchSite === 'same-origin' || origin === url.origin || Boolean(referer);
}

async function handleModelAssetRoute(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405, 'no-store');
  }

  const subPath = url.pathname.replace(/^\/api\/model-asset\/?/, '');

  // Lightweight availability check for the 3D mascot UI (same-origin & Turnstile gated)
  if (subPath === 'status' || subPath === 'status/') {
    if (!isSameOriginBrowserRequest(request, url, true)) {
      return jsonResponse({ ok: false, error: 'Cross-origin model status forbidden' }, 403, 'no-store');
    }
    if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
      return jsonResponse({ ok: false, error: 'Human verification required' }, 403, 'no-store');
    }
    const resolved = await resolveActiveModelStatus(env);
    if (!resolved.available) {
      return jsonResponse(
        { ok: true, available: false, reason: resolved.reason || 'model_missing', modelUrl: '' },
        200,
        'no-store'
      );
    }
    return jsonResponse(
      { ok: true, available: true, modelUrl: resolved.modelUrl, modelName: resolved.modelName },
      200,
      'no-store'
    );
  }

  const bucket = getModelR2Bucket(env);
  if (!bucket) {
    return jsonResponse({ ok: false, error: 'Private model storage not configured' }, 404, 'no-store');
  }

  if (!isProtectedModelFetchAllowed(request, url)) {
    return jsonResponse({ ok: false, error: 'Direct download or hotlinking is not permitted' }, 403, 'no-store');
  }

  if (isTurnstileEnabled(env) && !(await hasValidHumanPass(request, env))) {
    return jsonResponse({ ok: false, error: 'Human verification required' }, 403, 'no-store');
  }

  const key = normalizeModelR2Key(subPath);
  if (!key) {
    return jsonResponse({ ok: false, error: 'Invalid model asset path' }, 400, 'no-store');
  }

  const isVersionedKey = /^mmd\/v-[^/]+\//i.test(key);
  const cacheControl = isVersionedKey ? 'private, max-age=604800, immutable' : 'private, max-age=3600';
  const ifNoneMatchRaw = (request.headers.get('If-None-Match') || '').trim();
  const etagMatches = (quotedEtag: string | null): boolean => {
    if (!ifNoneMatchRaw || !quotedEtag) return false;
    if (ifNoneMatchRaw === '*') return true;
    const norm = quotedEtag.replace(/^W\//i, '');
    return ifNoneMatchRaw
      .split(',')
      .map((s) => s.trim().replace(/^W\//i, ''))
      .some((cand) => cand === norm);
  };

  try {
    if (request.method === 'HEAD') {
      const head = await bucket.head(key);
      if (!head) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      const quotedHeadEtag = formatHttpEtag(head.etag);
      const headHeaders = new Headers({
        'Content-Type': head.httpMetadata?.contentType || guessModelAssetContentType(key),
        'Content-Length': String(head.size),
        'Cache-Control': cacheControl,
        'Content-Disposition': 'inline',
        'X-Robots-Tag': 'noindex, nofollow',
        'Vary': 'Origin, Referer, Cookie',
      });
      if (quotedHeadEtag) headHeaders.set('ETag', quotedHeadEtag);
      if (etagMatches(quotedHeadEtag)) {
        headHeaders.delete('Content-Length');
        return new Response(null, { status: 304, headers: headHeaders });
      }
      return new Response(null, { status: 200, headers: headHeaders });
    }

    if (ifNoneMatchRaw) {
      const head = await bucket.head(key);
      if (!head) {
        return jsonResponse({ ok: false, error: 'Asset not found' }, 404, 'no-store');
      }
      const quotedHeadEtag = formatHttpEtag(head.etag);
      if (etagMatches(quotedHeadEtag)) {
        const notModHeaders = new Headers({
          'Cache-Control': cacheControl,
          'X-Robots-Tag': 'noindex, nofollow',
          'Vary': 'Origin, Referer, Cookie',
        });
        if (quotedHeadEtag) notModHeaders.set('ETag', quotedHeadEtag);
        return new Response(null, { status: 304, headers: notModHeaders });
      }
    }

    const obj = await bucket.get(key);
    if (!obj) {
      return jsonResponse({ ok: false, error: 'Asset not found' }, 404, 'no-store');
    }

    const headers = new Headers({
      'Content-Type': obj.httpMetadata?.contentType || guessModelAssetContentType(key),
      'Content-Length': String(obj.size),
      'Cache-Control': cacheControl,
      'Content-Disposition': 'inline',
      'X-Robots-Tag': 'noindex, nofollow',
      'Vary': 'Origin, Referer, Cookie',
    });
    const quotedEtag = formatHttpEtag(obj.etag);
    if (quotedEtag) headers.set('ETag', quotedEtag);
    return new Response(obj.body, { status: 200, headers });
  } catch {
    return jsonResponse({ ok: false, error: 'Failed to read private model asset' }, 502, 'no-store');
  }
}

async function routeWorkerRequest(request: Request, env: Env, ctx: ExecutionContextLike, url: URL): Promise<Response> {
    // 0. Cloudflare Turnstile Human Verification API
    if (url.pathname === '/api/turnstile/verify' || url.pathname === '/api/turnstile/verify/') {
      return handleTurnstileVerifyRoute(request, env, url);
    }
    if (url.pathname === '/api/turnstile/status' || url.pathname === '/api/turnstile/status/') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return jsonResponse({ error: 'Method Not Allowed' }, 405);
      }
      const enabled = isTurnstileEnabled(env);
      const verified = enabled ? await hasValidHumanPass(request, env) : true;
      return jsonResponse({ enabled, verified, ttlHours: getHumanTtlHours(env) });
    }

    // 0b. Same-origin Google Fonts Edge Proxy (served before Turnstile gate so /verify also gets fonts)
    if (url.pathname === '/api/fonts/css' || url.pathname === '/api/fonts/css/') {
      return handleFontCssProxyRoute(request, url);
    }
    if (url.pathname === '/api/fonts/file' || url.pathname === '/api/fonts/file/') {
      return handleFontFileProxyRoute(request, url);
    }

    // 1. Private Admin Publishing API
    if (url.pathname.startsWith('/api/admin')) {
      return handleAdminRoute(request, env, url);
    }

    // 2. Real-Time Moment Likes API
    if (url.pathname === '/api/likes' || url.pathname === '/api/likes/') {
      if (request.method === 'POST' && isTurnstileEnabled(env)) {
        const passed = await hasValidHumanPass(request, env);
        if (!passed) {
          return jsonResponse({ error: 'Human verification required' }, 403);
        }
      }
      return handleLikesRoute(request, env, url);
    }

    // 3. Random Wallpaper Resolver (resolves exact CDN URL so user can lock current image)
    if (url.pathname === '/api/random-wallpaper' || url.pathname === '/api/random-wallpaper/') {
      return handleRandomWallpaperRoute(request, env, url);
    }

    // 3b. CORS-Safe Image Proxy for Client-Side Smart Face/Portrait Focal Detection
    if (url.pathname === '/api/image-cors' || url.pathname === '/api/image-cors/') {
      return handleImageCorsProxyRoute(request, env, url);
    }

    // 4. Reverse: 1999 Official Wallpaper Sync API (re.bluepoch.com)
    if (url.pathname === '/api/reverse1999-wallpapers' || url.pathname === '/api/reverse1999-wallpapers/') {
      return handleReverse1999WallpapersRoute(request, env, url);
    }

    // 4b. Subscribed External RSS Feed Reader API (daily.juya.uk etc.)
    if (url.pathname === '/api/rss-feed' || url.pathname === '/api/rss-feed/') {
      return handleRssFeedRoute(request, env, url);
    }

    // 4c. Music Edge Proxy (Playlist, HD Cover Resolver, Rich YRC Lyrics) & Co-listening Sync Room
    if (url.pathname === '/api/music/playlist' || url.pathname === '/api/music/playlist/') {
      return handleMusicPlaylistRoute(request, env, url);
    }
    if (url.pathname === '/api/music/cover' || url.pathname === '/api/music/cover/') {
      return handleMusicCoverRoute(request, env, url);
    }
    if (url.pathname === '/api/music/lyric' || url.pathname === '/api/music/lyric/') {
      return handleMusicLyricRoute(request, env, url);
    }
    if (url.pathname === '/api/music/room/ws' || url.pathname === '/api/music/room/ws/') {
      return handleMusicRoomWsRoute(request, env, url);
    }
    if (url.pathname === '/api/music/room' || url.pathname === '/api/music/room/') {
      return handleMusicRoomRoute(request, env, url);
    }

    // 4d. Private Cloudflare R2 3D / MMD Model Proxy (same-origin + Turnstile protected)
    if (url.pathname === '/api/model-asset' || url.pathname.startsWith('/api/model-asset/')) {
      return handleModelAssetRoute(request, env, url);
    }

    // 4e. Private KV Encrypted Post Unlock Endpoint (PBKDF2-SHA256 + per-IP/slug rate limit)
    if (url.pathname === '/api/posts/unlock' || url.pathname === '/api/posts/unlock/') {
      return handlePostUnlockRoute(request, env, url);
    }

    // 5. Live Sponsors Endpoint
    if (url.pathname === '/api/sponsors' || url.pathname === '/api/sponsors/') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return jsonResponse({ error: 'Method Not Allowed' }, 405);
      }

      const userId = env.AFDIAN_USER_ID?.trim();
      const token = env.AFDIAN_TOKEN?.trim();
      if (!userId || !token) {
        return jsonResponse(
          {
            enabled: false,
            source: 'unconfigured',
            updatedAt: new Date().toISOString(),
            sponsors: [],
          } satisfies SponsorsPayload,
          200,
          'no-store'
        );
      }

      const cached = await readCachedPayload(env);
      if (cached) {
        return jsonResponse(cached, 200, 'public, max-age=60, s-maxage=300');
      }

      try {
        const fresh = await refreshSponsorsCache(env);
        return jsonResponse(fresh, 200, 'public, max-age=60, s-maxage=300');
      } catch {
        return jsonResponse(
          {
            enabled: true,
            source: 'afdian',
            updatedAt: new Date().toISOString(),
            sponsors: [],
            error: 'upstream_unavailable',
          } satisfies SponsorsPayload,
          200,
          'no-store'
        );
      }
    }

    // 6. Afdian Order Webhook Endpoint (fail-closed if secret unconfigured, constant-time compare)
    if (url.pathname === '/api/afdian-webhook' || url.pathname === '/api/afdian-webhook/') {
      if (request.method !== 'POST') {
        return jsonResponse({ ec: 405, em: 'Method Not Allowed' }, 405);
      }

      const expectedSecret = env.AFDIAN_WEBHOOK_SECRET?.trim();
      if (!expectedSecret) {
        return jsonResponse({ ec: 503, em: 'Webhook secret not configured' }, 503);
      }
      const providedSecret = url.searchParams.get('secret') || '';
      if (!timingSafeEqualStr(providedSecret, expectedSecret)) {
        return jsonResponse({ ec: 403, em: 'Invalid webhook secret' }, 403);
      }

      // Consume body safely; never blindly trust payload — verify via authenticated Open API instead
      try {
        await request.text();
      } catch {
        // Ignore empty/malformed body
      }

      ctx.waitUntil(
        (async () => {
          await clearCachedPayload(env);
          if (env.AFDIAN_USER_ID?.trim() && env.AFDIAN_TOKEN?.trim()) {
            try {
              await refreshSponsorsCache(env);
            } catch {
              // Next GET /api/sponsors will retry cleanly
            }
          }
        })()
      );

      // Afdian requires exact {"ec":200,"em":""} response to mark webhook delivered
      return jsonResponse({ ec: 200, em: '' }, 200, 'no-store');
    }

    // 7. Unknown API route
    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not Found' }, 404);
    }

    // 8. Full-Site First-Visit Turnstile Gate for HTML Page Requests
    if (isTurnstileEnabled(env) && isHtmlNavigationRequest(request, url)) {
      const passed = await hasValidHumanPass(request, env);
      if (!passed) {
        return serveTurnstileGatePage(env, url, request.method === 'HEAD');
      }
      if (url.pathname === '/verify' || url.pathname === '/verify/') {
        return Response.redirect(new URL('/', url.origin).toString(), 302);
      }
      const assetRes = await env.ASSETS.fetch(request);
      const contentType = assetRes.headers.get('Content-Type') || '';
      if (contentType.includes('text/html')) {
        const outHeaders = new Headers(assetRes.headers);
        const existingVary = outHeaders.get('Vary');
        if (!existingVary) {
          outHeaders.set('Vary', 'Cookie');
        } else if (!existingVary.toLowerCase().includes('cookie')) {
          outHeaders.set('Vary', `${existingVary}, Cookie`);
        }
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers: outHeaders,
        });
      }
      return assetRes;
    }

    // 9. Fallback to Astro Static Assets
    return env.ASSETS.fetch(request);
}

/* ============================================================================
   Cloudflare Worker Fetch Handler
   ============================================================================ */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);
    const response = await routeWorkerRequest(request, env, ctx, url);
    return withSecurityHeaders(response, url, env.WORKER_PREVIEW === 'true');
  },
};
