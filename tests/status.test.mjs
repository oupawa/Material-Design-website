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
    appId: 'antigravity',
    windowTitle: 'SUPER_SECRET_FILE.env',
    url: 'https://private.internal/secret',
    runningApps: [
      { appId: 'antigravity', appName: 'Antigravity', category: 'coding' }, // must be filtered out as foreground
      { appId: 'chrome', appName: 'Chrome', category: 'browser' },
      { appId: 'chrome', appName: 'Chrome', category: 'browser' }, // duplicate must be deduped
      { appId: 'qq', appName: 'QQ', category: 'chat' },
    ],
    media: { title: 'Test Song', artist: 'Artist', playing: true },
    load: {
      cpuPercent: 32.4,
      memoryPercent: 58.2,
      memoryUsedGb: 9.2,
      memoryTotalGb: 15.8,
      gpuPercent: 18,
      gpuMemoryUsedGb: 2.3,
      gpuMemoryTotalGb: 8,
      gpuTempC: 50,
      gpuName: 'RTX 5060',
      uptimeMinutes: 272,
      batteryPercent: 86,
      batteryCharging: true,
      osName: 'Windows 11',
    },
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.presence.appName, 'Antigravity');
  assert.equal(okBody.presence.runningApps.length, 2);
  assert.deepEqual(
    okBody.presence.runningApps.map((a) => a.appName),
    ['Chrome', 'QQ']
  );
  assert.equal(okBody.presence.load.gpuPercent, 18);
  assert.equal(okBody.presence.load.gpuMemoryUsedGb, 2.3);
  assert.equal(okBody.presence.load.gpuMemoryTotalGb, 8);
  assert.equal(okBody.presence.load.gpuTempC, 50);
  assert.equal(okBody.presence.load.gpuName, 'RTX 5060');
  assert.equal(okBody.presence.load.uptimeMinutes, 272);
  assert.equal(okBody.presence.load.batteryPercent, 86);
  assert.equal(okBody.presence.load.osName, 'Windows 11');
  assert.equal(okBody.presence.windowTitle, undefined);
  assert.equal(JSON.stringify(okBody).includes('SUPER_SECRET_FILE'), false);

  const ovOnline = await (await mf.dispatchFetch('https://sonetto.wiki/api/status')).json();
  assert.equal(ovOnline.activeMinutesToday, 1);
  assert.equal(ovOnline.topAppsToday[0].appName, 'Antigravity');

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
  const ov = await (await mf.dispatchFetch('https://preview.invalid/api/status')).json();
  assert.equal(ov.ok, true);
  assert.equal(ov.presence, null);

  const hr = await (await mf.dispatchFetch('https://preview.invalid/api/status/health?days=30')).json();
  assert.equal(hr.ok, true);
  assert.equal(hr.daily.length, 0);
});

test('HC Webhook & TaskerHealthConnect schemas parse sleep session_end_time, HR aggregates, camelCase, and empty envelopes', async (t) => {
  const mf = await createStatusWorker(t);
  const postHealth = (body) =>
    mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });

  // 1. HC Webhook realistic payload (session_end_time + duration_seconds + AWAKE_IN_BED + aggregate HR + exercise duration_seconds)
  const hcWebhookRes = await postHealth({
    timestamp: '2026-12-31T08:00:00+08:00',
    app_version: '1.9.40',
    timezone: 'Asia/Shanghai',
    steps: [
      { count: 8421, start_time: '2026-12-31T00:00:00+08:00', end_time: '2027-01-01T00:00:00+08:00' },
    ],
    sleep: [
      {
        session_end_time: '2026-12-31T07:15:00+08:00',
        duration_seconds: 26100,
        stages: [
          { stage: 'LIGHT', start_time: '2026-12-31T00:00:00+08:00', end_time: '2026-12-31T03:00:00+08:00', duration_seconds: 10800 },
          { stage: 'DEEP', start_time: '2026-12-31T03:00:00+08:00', end_time: '2026-12-31T04:30:00+08:00', duration_seconds: 5400 },
          { stage: 'AWAKE_IN_BED', start_time: '2026-12-31T04:30:00+08:00', end_time: '2026-12-31T04:45:00+08:00', duration_seconds: 900 },
          { stage: 'REM', start_time: '2026-12-31T04:45:00+08:00', end_time: '2026-12-31T07:15:00+08:00', duration_seconds: 9000 },
        ],
      },
    ],
    heart_rate: [
      { time: '2026-12-31T08:05:00+08:00', avg: 72, min: 64, max: 88, bpm: 72 },
      { time: '2026-12-31T08:20:00+08:00', avg: 76, min: 61, max: 95, bpm: 76 },
    ],
    resting_heart_rate: [
      { bpm: 57, time: '2026-12-31T07:20:00+08:00' },
    ],
    exercise: [
      { type: 'RUNNING', start_time: '2026-12-31T07:30:00+08:00', end_time: '2026-12-31T08:00:00+08:00', duration_seconds: 2100 },
    ],
  });
  assert.equal(hcWebhookRes.status, 200);
  const hcWebhookBody = await hcWebhookRes.json();
  assert.equal(hcWebhookBody.dailyCount, 1);
  assert.equal(hcWebhookBody.sleepNightCount, 1);
  assert.equal(hcWebhookBody.heartRateBucketCount, 1);

  const healthRes = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=30')).json();
  const day31 = healthRes.daily.find((d) => d.date === '2026-12-31');
  assert.ok(day31);
  assert.equal(day31.steps, 8421);
  assert.equal(day31.sleepMinutes, 420); // 180 + 90 + 150 asleep (excludes 15m AWAKE_IN_BED)
  assert.equal(day31.exerciseMinutes, 35); // 2100s = 35m
  assert.equal(day31.restingHr, 57);
  assert.equal(healthRes.sleepNights.length, 1);
  assert.equal(healthRes.sleepNights[0].stages.length, 4);
  assert.equal(healthRes.sleepNights[0].stages[2].stage, 'awake');

  // Verify aggregate min/max survived in D1
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const hrRow = await db.prepare('SELECT avg_bpm, min_bpm, max_bpm FROM health_heart_rate WHERE date = ?').bind('2026-12-31').first();
  assert.equal(hrRow.avg_bpm, 74);
  assert.equal(hrRow.min_bpm, 61);
  assert.equal(hrRow.max_bpm, 95);

  // 2. TaskerHealthConnect camelCase + records wrapper
  const taskerRes = await postHealth({
    records: {
      heartRate: [
        {
          samples: [
            { time: '2026-12-31T08:25:00+08:00', beatsPerMinute: 102 },
          ],
        },
      ],
      restingHeartRate: [{ time: '2026-12-31T08:30:00+08:00', beatsPerMinute: 56 }],
    },
  });
  assert.equal(taskerRes.status, 200);
  const hrMerged = await db.prepare('SELECT min_bpm, max_bpm FROM health_heart_rate WHERE date = ?').bind('2026-12-31').first();
  assert.equal(hrMerged.min_bpm, 61);
  assert.equal(hrMerged.max_bpm, 102);

  // 3. Empty HC Webhook envelope returns 200 ignored instead of triggering outbox retry loop
  const emptyHcRes = await postHealth({
    timestamp: '2026-12-31T09:00:00+08:00',
    app_version: '1.9.40',
    timezone: 'Asia/Shanghai',
  });
  assert.equal(emptyHcRes.status, 200);
  const emptyHcBody = await emptyHcRes.json();
  assert.equal(emptyHcBody.ignored, true);

  // 4. Unrecognized garbage payload still rejects with 422
  const garbageRes = await postHealth({ hello: 'world' });
  assert.equal(garbageRes.status, 422);

  // 5. Split sleep sessions (e.g. Nothing X splitting a night into 2 segments) merge stages & match daily.sleepMinutes,
  // while overlapping duplicate writes from another app are deduped, and small incremental step chunks never overwrite full-day totals.
  const splitRes = await postHealth({
    timestamp: '2026-12-30T09:00:00+08:00',
    app_version: '1.9.40',
    steps: [
      { count: 16864, start_time: '2026-12-30T00:00:00+08:00', end_time: '2026-12-31T00:00:00+08:00' },
    ],
    sleep: [
      // First segment: 01:00–04:00 (180m)
      {
        session_end_time: '2026-12-30T04:00:00+08:00',
        duration_seconds: 10800,
        stages: [
          { stage: 'DEEP', start_time: '2026-12-30T01:00:00+08:00', end_time: '2026-12-30T02:30:00+08:00', duration_seconds: 5400 },
          { stage: 'LIGHT', start_time: '2026-12-30T02:30:00+08:00', end_time: '2026-12-30T04:00:00+08:00', duration_seconds: 5400 },
        ],
      },
      // Duplicate overlapping segment from second app for 01:00–04:00 without stages (must be deduped!)
      {
        session_end_time: '2026-12-30T04:00:00+08:00',
        duration_seconds: 10800,
        stages: [],
      },
      // Second segment: 04:20–07:20 (180m)
      {
        session_end_time: '2026-12-30T07:20:00+08:00',
        duration_seconds: 10800,
        stages: [
          { stage: 'LIGHT', start_time: '2026-12-30T04:20:00+08:00', end_time: '2026-12-30T05:50:00+08:00', duration_seconds: 5400 },
          { stage: 'REM', start_time: '2026-12-30T05:50:00+08:00', end_time: '2026-12-30T07:20:00+08:00', duration_seconds: 5400 },
        ],
      },
    ],
  });
  assert.equal(splitRes.status, 200);

  // Follow-up tiny incremental step chunk (+9 steps in 15 min) must NOT overwrite 16864 down to 9
  const tinyChunkRes = await postHealth({
    timestamp: '2026-12-30T14:15:00+08:00',
    app_version: '1.9.40',
    steps: [
      { count: 9, start_time: '2026-12-30T14:00:00+08:00', end_time: '2026-12-30T14:15:00+08:00' },
    ],
  });
  assert.equal(tinyChunkRes.status, 200);

  const mergedHealth = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=30')).json();
  const day30 = mergedHealth.daily.find((d) => d.date === '2026-12-30');
  const night30 = mergedHealth.sleepNights.find((n) => n.date === '2026-12-30');
  assert.equal(day30.steps, 16864);
  assert.equal(day30.sleepMinutes, 360);
  assert.equal(night30.totalMinutes, 360);
  assert.equal(night30.stages.length, 3); // DEEP 90m, merged LIGHT 180m, REM 90m
});
