import { DurableObject, type DurableObjectNamespace } from 'cloudflare:workers';

interface CounterEnv {
  WORKER_PREVIEW?: string;
  SITE_KV?: { get(key: string): Promise<string | null> };
  SPONSORS_KV?: { get(key: string): Promise<string | null> };
}

interface LikeState {
  count: number;
  recent: string[];
}

export async function readLegacyCount(env: CounterEnv, id: string): Promise<number> {
  // Each preview starts with its own empty counters and has no production KV.
  if (env.WORKER_PREVIEW === 'true') return 0;
  const kv = env.SITE_KV ?? env.SPONSORS_KV;
  if (!kv) throw new Error('Missing KV binding for legacy count');
  const raw = await kv.get(`moment_like_v1:${id}`);
  if (raw === null) return 0;
  const count = Number(raw);
  if (!raw.trim() || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid stored count');
  return count;
}

// A counter is scoped to one moment. Only the first write imports the legacy count.
export class MomentLikesDO extends DurableObject<CounterEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const id = url.pathname.slice(1);
    const storage = this.ctx.storage.kv;
    let state = storage.get<LikeState>('state');
    if (!state) {
      const seed = await readLegacyCount(this.env, id);
      // External I/O allows another request to run, so re-check before updating.
      state = storage.get<LikeState>('state') ?? { count: seed, recent: [] };
    }

    // Keep the read, deduplication and write synchronous on SQLite-backed storage.
    if (request.method === 'POST') {
      const operation = url.searchParams.get('operation');
      if (!operation || !state.recent.includes(operation)) {
        const delta = url.searchParams.get('action') === 'unlike' ? -1 : 1;
        state.count = Math.max(0, state.count + delta);
        if (operation) state.recent = [...state.recent.slice(-63), operation];
        storage.put('state', state);
      }
    }
    return Response.json({ count: state.count });
  }
}

export async function requestLikeCount(
  namespace: DurableObjectNamespace,
  id: string,
  action?: 'like' | 'unlike',
  operation?: string
): Promise<number> {
  const stub = namespace.get(namespace.idFromName(id));
  const url = new URL(`https://likes.internal/${id}`);
  if (action) url.searchParams.set('action', action);
  if (operation) url.searchParams.set('operation', operation);
  const response = await stub.fetch(url.href, { method: action ? 'POST' : 'GET' });
  if (!response.ok) throw new Error('Counter unavailable');
  const { count } = (await response.json()) as { count: number };
  return count;
}
