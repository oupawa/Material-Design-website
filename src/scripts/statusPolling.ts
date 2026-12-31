import type { StatusOverviewPayload } from '../utils/siteStatus';

interface StatusFeed {
  signal: AbortSignal;
  loading: () => void;
  update: (data: StatusOverviewPayload, started: number, force: boolean) => void;
  failed: (unavailable: boolean) => void;
}

// One request at a time, with a full delay after each response, even on slow networks.
export function watchStatus({ signal, loading, update, failed }: StatusFeed) {
  let timer: number | undefined;
  let pending: AbortController | undefined;
  let failures = 0;
  let online = false;

  const load = async (force = false) => {
    if (signal.aborted || document.hidden || pending) return;
    window.clearTimeout(timer);
    loading();
    const request = pending = new AbortController();
    const timeout = window.setTimeout(() => request.abort(), 12_000);
    const started = Date.now();
    let received = false;
    try {
      const res = await fetch('/api/status', { signal: request.signal, cache: 'no-store' });
      received = true;
      if (!res.ok) throw new Error('status');
      const data: StatusOverviewPayload = await res.json();
      if (!data.ok || !Array.isArray(data.hidden)) throw new Error('status');
      if (signal.aborted || pending !== request) return;
      update(data, started, force);
      online = Boolean(data.presence?.online && !data.hidden.includes('now'));
      failures = 0;
    } catch {
      if (signal.aborted || pending !== request) return;
      failures = Math.min(failures + 1, 3);
      // Network interruptions can keep a dated snapshot. Never display it on an invalid response.
      failed(received);
    } finally {
      window.clearTimeout(timeout);
      if (pending === request) {
        pending = undefined;
        if (!document.hidden && !signal.aborted) {
          const delay = failures ? 30_000 * 2 ** (failures - 1) : online ? 25_000 : 60_000;
          timer = window.setTimeout(() => void load(), delay);
        }
      }
    }
  };

  const pause = () => {
    window.clearTimeout(timer);
    pending?.abort();
    pending = undefined;
  };
  const resume = () => void load();
  signal.addEventListener('abort', pause, { once: true });
  document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume(), { signal });
  window.addEventListener('online', resume, { signal });
  resume();
  return () => void load(true);
}
