/**
 * Cloudflare Worker entrypoint for Sonetto_Library (Static Assets + Live Sponsor API).
 *
 * Routes handled by Worker (`run_worker_first: ["/api/*"]` in wrangler.jsonc):
 *  - GET  /api/sponsors       -> Returns live Afdian sponsors (cached via KV or Edge Cache API)
 *  - POST /api/afdian-webhook -> Receives Afdian order webhook, refreshes cache, returns {"ec":200,"em":""}
 *  - All other routes         -> Served directly by Cloudflare Static Assets (env.ASSETS)
 *
 * Required Cloudflare Worker Secrets (Dashboard -> Settings -> Variables and Secrets):
 *  - AFDIAN_USER_ID : Your Afdian developer user_id (https://afdian.com/dashboard/dev)
 *  - AFDIAN_TOKEN   : Your Afdian developer API token
 *
 * Optional:
 *  - AFDIAN_WEBHOOK_SECRET : Optional shared secret verified against ?secret=... on webhook URL
 *  - SPONSORS_KV           : Optional Cloudflare KV binding for cross-PoP persistent cache
 */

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

interface Env {
  ASSETS: FetcherLike;
  SPONSORS_KV?: KVNamespaceLike;
  AFDIAN_USER_ID?: string;
  AFDIAN_TOKEN?: string;
  AFDIAN_WEBHOOK_SECRET?: string;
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
const CACHE_TTL_SECONDS = 300;
const KV_CACHE_KEY = 'afdian_sponsors_v1';
const EDGE_CACHE_URL = 'https://sponsors-cache.sonetto.internal/v1/afdian';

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
function getEdgeCache(): Cache | null {
  const globalCaches = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return globalCaches?.default ?? null;
}

async function readCachedPayload(env: Env): Promise<SponsorsPayload | null> {
  if (env.SPONSORS_KV) {
    try {
      const raw = await env.SPONSORS_KV.get(KV_CACHE_KEY);
      if (raw) return JSON.parse(raw) as SponsorsPayload;
    } catch {
      // Fall through to Edge cache / origin fetch
    }
  }

  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      const cachedRes = await edgeCache.match(EDGE_CACHE_URL);
      if (cachedRes) return (await cachedRes.json()) as SponsorsPayload;
    } catch {
      // Ignore cache miss
    }
  }
  return null;
}

async function writeCachedPayload(env: Env, payload: SponsorsPayload): Promise<void> {
  const serialized = JSON.stringify(payload);

  if (env.SPONSORS_KV) {
    try {
      await env.SPONSORS_KV.put(KV_CACHE_KEY, serialized, { expirationTtl: CACHE_TTL_SECONDS });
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
  if (env.SPONSORS_KV) {
    try {
      await env.SPONSORS_KV.delete(KV_CACHE_KEY);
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

function jsonResponse(body: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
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
   Cloudflare Worker Fetch Handler
   ============================================================================ */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);

    // 1. Live Sponsors Endpoint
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

    // 2. Afdian Order Webhook Endpoint (invalidates & refreshes verified Open API cache)
    if (url.pathname === '/api/afdian-webhook' || url.pathname === '/api/afdian-webhook/') {
      if (request.method !== 'POST') {
        return jsonResponse({ ec: 405, em: 'Method Not Allowed' }, 405);
      }

      const expectedSecret = env.AFDIAN_WEBHOOK_SECRET?.trim();
      if (expectedSecret) {
        const providedSecret = url.searchParams.get('secret') || '';
        if (providedSecret !== expectedSecret) {
          return jsonResponse({ ec: 403, em: 'Invalid webhook secret' }, 403);
        }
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

    // 3. Unknown API route
    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not Found' }, 404);
    }

    // 4. Fallback to Astro Static Assets
    return env.ASSETS.fetch(request);
  },
};
