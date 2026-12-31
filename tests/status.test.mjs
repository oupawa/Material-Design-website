import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import ts from 'typescript';

const TOKEN = 'test-status-ingest-token-12345';

async function createStatusWorker(t, { withDb = true, withToken = true, preview = false } = {}) {
  const { config, error } = ts.readConfigFile('wrangler.jsonc', ts.sys.readFile);
  assert.ifError(error);
  const bundle = await build({
    entryPoints: [config.main],
    bundle: true,
    format: 'esm',
    external: ['cloudflare:workers'],
    write: false,
  });

  const env = {
    STATUS_PRESENCE_DO: { type: 'durable-object', worker: 'status-test', exportName: 'StatusPresenceDO' },
    MUSIC_ROOM_DO: { type: 'durable-object', worker: 'status-test', exportName: 'MusicRoomDO' },
    MOMENT_LIKES_DO: { type: 'durable-object', worker: 'status-test', exportName: 'MomentLikesDO' },
    ...(withToken ? { STATUS_INGEST_TOKEN: { type: 'text', value: TOKEN } } : {}),
    ...(preview ? { WORKER_PREVIEW: { type: 'text', value: 'true' } } : {}),
    ...(withDb ? { STATUS_DB: { type: 'd1', id: 'status-test-db' } } : {}),
    ADMIN_PASSWORD: { type: 'text', value: 'admin-secret-pw' },
    GITHUB_TOKEN: { type: 'text', value: 'gh-dummy' },
  };
  const exports = {
    StatusPresenceDO: { type: 'durable-object', storage: 'sqlite' },
    MusicRoomDO: { type: 'durable-object', storage: 'sqlite' },
    MomentLikesDO: { type: 'durable-object', storage: 'sqlite' },
  };

  const mf = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    logRequests: false,
    workers: [{
      config: {
        name: 'status-test',
        compatibilityDate: config.compatibility_date,
        exports,
        env,
        manifest: {
          mainModule: 'worker.mjs',
          modules: { 'worker.mjs': { type: 'esm', contents: bundle.outputFiles[0].text } },
        },
      },
    }],
  });
  t.after(() => mf.dispose());

  if (withDb) {
    const db = await mf.getD1Database('STATUS_DB', 'status-test');
    const sql = fs.readFileSync('migrations/0001_status.sql', 'utf8');
    // Execute statements individually for clean SQLite compatibility
    const stmts = sql
      .split(';')
      .map((s) => s.replace(/--.*$/gm, '').trim())
      .filter(Boolean);
    for (const stmt of stmts) {
      await db.prepare(stmt).run();
    }
  }

  return mf;
}

test('status ingest fails closed when token unset or invalid', async (t) => {
  const mfNoToken = await createStatusWorker(t, { withToken: false });
  const r1 = await mfNoToken.dispatchFetch('https://sonetto.wiki/api/status/ingest/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ sequence: 1, online: true, appId: 'code' }),
  });
  assert.equal(r1.status, 503);

  const mf = await createStatusWorker(t, { withToken: true });
  const r2 = await mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
    body: JSON.stringify({ sequence: 1, online: true, appId: 'code' }),
  });
  assert.equal(r2.status, 401);
});

test('StatusPresenceDO enforces monotonic sequence, strips windowTitle, and clears cleanly', async (t) => {
  const mf = await createStatusWorker(t);
  const ingest = (body) =>
    mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });

  const okRes = await ingest({
    sequence: 10,
    online: true,
    appId: 'code',
    windowTitle: 'SUPER_SECRET_FILE.env',
    url: 'https://private.internal/secret',
    media: { title: 'Test Song', artist: 'Artist', playing: true },
    load: { cpuPercent: 32.4, memoryPercent: 58.2 },
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.presence.appName, 'VS Code');
  assert.equal(okBody.presence.windowTitle, undefined);
  assert.equal(JSON.stringify(okBody).includes('SUPER_SECRET_FILE'), false);

  // Stale sequence rejected with 409
  const staleRes = await ingest({ sequence: 9, online: true, appId: 'chrome' });
  assert.equal(staleRes.status, 409);

  // Clear with higher sequence succeeds
  const clearRes = await ingest({ sequence: 11, clear: true });
  assert.equal(clearRes.status, 200);
  const ov = await (await mf.dispatchFetch('https://sonetto.wiki/api/status')).json();
  assert.equal(ov.presence, null);
});

test('place quantizes to 0.1 degree cell and health ingests both compact & Health Connect formats', async (t) => {
  const mf = await createStatusWorker(t);

  // Place with exact coordinates gets forced to 0.1° cell
  const placeRes = await mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/place', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ latitude: 28.198765, longitude: 112.982345, city: '长沙', region: '湖南' }),
  });
  assert.equal(placeRes.status, 200);
  const placeBody = await placeRes.json();
  assert.equal(placeBody.place.latCell, 28.2);
  assert.equal(placeBody.place.lonCell, 113.0);

  // Health Connect webhook format (steps + sleep_sessions + heart_rate)
  const hcRes = await mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      steps: [
        { count: 2400, start_time: '2026-12-30T03:00:00Z' },
        { count: 3600, start_time: '2026-12-30T08:00:00Z' },
      ],
      sleep_sessions: [
        {
          end_time: '2026-12-30T00:00:00Z',
          stages: [
            { stage: 'light', minutes: 180 },
            { stage: 'deep', minutes: 90 },
            { stage: 'rem', minutes: 110 },
          ],
        },
      ],
      heart_rate: [
        {
          samples: [
            { time: '2026-12-30T02:05:00Z', beats_per_minute: 62 },
            { time: '2026-12-30T02:15:00Z', beats_per_minute: 78 },
          ],
        },
      ],
    }),
  });
  assert.equal(hcRes.status, 200);

  // Idempotent compact overwrite for same date
  const compactRes = await mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      daily: [{ date: '2026-12-30', steps: 7100, exerciseMinutes: 42, restingHr: 58 }],
    }),
  });
  assert.equal(compactRes.status, 200);

  const health = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=30')).json();
  const day = health.daily.find((d) => d.date === '2026-12-30');
  assert.ok(day);
  assert.equal(day.steps, 7100);
  assert.equal(day.sleepMinutes, 380);
  assert.equal(day.exerciseMinutes, 42);
  assert.equal(day.restingHr, 58);
  assert.equal(health.sleepNights.length, 1);

  // Admin session + notice + hide health section
  const loginRes = await mf.dispatchFetch('https://sonetto.wiki/api/admin/login', {
    method: 'POST',
    headers: { Origin: 'https://sonetto.wiki', 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'admin-secret-pw' }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = (loginRes.headers.get('Set-Cookie') || '').split(';')[0];

  const noticeRes = await mf.dispatchFetch('https://sonetto.wiki/api/admin/status', {
    method: 'POST',
    headers: { Origin: 'https://sonetto.wiki', Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'set_notice', text: '正在测试状态系统', ttl: '1h' }),
  });
  assert.equal(noticeRes.status, 200);

  const visRes = await mf.dispatchFetch('https://sonetto.wiki/api/admin/status', {
    method: 'POST',
    headers: { Origin: 'https://sonetto.wiki', Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'set_visibility', hidden: ['place', 'health'] }),
  });
  assert.equal(visRes.status, 200);

  const publicOv = await (await mf.dispatchFetch('https://sonetto.wiki/api/status')).json();
  assert.equal(publicOv.notice.text, '正在测试状态系统');
  assert.equal(publicOv.place, null);
  assert.equal(publicOv.healthToday, null);
});

test('PR preview without STATUS_DB returns 200 gracefully on /api/status routes', async (t) => {
  const mf = await createStatusWorker(t, { withDb: false, withToken: false, preview: true });
  const ov = await mf.dispatchFetch('https://preview.invalid/api/status');
  assert.equal(ov.status, 200);
  const ovBody = await ov.json();
  assert.equal(ovBody.ok, true);
  assert.equal(ovBody.presence, null);

  const hr = await mf.dispatchFetch('https://preview.invalid/api/status/health?days=30');
  assert.equal(hr.status, 200);
  const hrBody = await hr.json();
  assert.equal(hrBody.ok, true);
  assert.equal(hrBody.daily.length, 0);
});
