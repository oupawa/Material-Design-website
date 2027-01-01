import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import ts from 'typescript';
import { addDaysToDateKey, inDateWindow } from '../src/utils/siteStatus.ts';

async function fixtureDates(mf) {
  const { today } = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health')).json();
  return { today, yesterday: addDaysToDateKey(today, -1), tomorrow: addDaysToDateKey(today, 1) };
}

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
  assert.equal(okBody.presence.foregroundMinutes, 0);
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
  assert.equal(ovOnline.activeMinutesToday, null);
  assert.equal(ovOnline.topAppsToday, null);

  const response = await mf.dispatchFetch('https://sonetto.wiki/api/status/summary');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const summary = await response.json();
  assert.deepEqual(Object.keys(summary).sort(), ['notice', 'presence', 'serverNow']);
  assert.deepEqual(summary.presence, { appName: 'Antigravity', expiresAt: okBody.presence.expiresAt, title: 'Test Song' });
  const paused = await ingest({ sequence: 11, online: true, appId: 'chrome', media: { title: 'Paused', playing: false } });
  assert.equal(paused.status, 200);
  const compact = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/summary')).json();
  assert.equal(compact.presence.title, undefined);

  // Stale sequence rejected with 409
  const staleRes = await ingest({ sequence: 9, online: true, appId: 'chrome' });
  assert.equal(staleRes.status, 409);

  // Clear with higher sequence succeeds
  const clearRes = await ingest({ sequence: 12, clear: true });
  assert.equal(clearRes.status, 200);
  const ov = await (await mf.dispatchFetch('https://sonetto.wiki/api/status')).json();
  assert.equal(ov.presence, null);
});

test('place quantizes to 0.1 degree cell and health ingests both compact & Health Connect formats', async (t) => {
  const mf = await createStatusWorker(t);

  const { yesterday } = await fixtureDates(mf);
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
        { count: 2400, start_time: `${yesterday}T03:00:00Z` },
        { count: 3600, start_time: `${yesterday}T08:00:00Z` },
      ],
      sleep_sessions: [
        {
          end_time: `${yesterday}T00:00:00Z`,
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
            { time: `${yesterday}T02:05:00Z`, beats_per_minute: 62 },
            { time: `${yesterday}T02:15:00Z`, beats_per_minute: 78 },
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
      daily: [{ date: yesterday, steps: 7100, exerciseMinutes: 42, restingHr: 58 }],
    }),
  });
  assert.equal(compactRes.status, 200);

  const detail = await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=30');
  assert.equal(detail.headers.get('Cache-Control'), 'no-store');
  const health = await detail.json();
  const day = health.daily.find((d) => d.date === yesterday);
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

  const settings = (body) => mf.dispatchFetch('https://sonetto.wiki/api/admin/status', {
    method: body ? 'POST' : 'GET', headers: { Origin: 'https://sonetto.wiki', Cookie: cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal((await settings({ action: 'set_visibility' })).status, 400);
  assert.equal((await settings({ action: 'set_visibility', hidden: ['now', 'notice'] })).status, 200);
  const summary = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/summary')).json();
  assert.equal(summary.presence, null);
  assert.equal(summary.notice, null);
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  await db.prepare('ALTER TABLE status_visibility RENAME TO unavailable_settings').run();
  for (const path of ['', '/health', '/summary', '/activity']) {
    const res = await mf.dispatchFetch('https://sonetto.wiki/api/status' + path);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(Object.keys(await res.json()).sort(), ['error', 'ok']);
  }
  assert.equal((await settings()).status, 503);
});

test('sleep history includes the fourteenth day but excludes the fifteenth', async (t) => {
  const mf = await createStatusWorker(t);
  const { today } = await fixtureDates(mf);
  const dates = [-14, -13].map(delta => addDaysToDateKey(today, delta));
  const res = await mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ sleepNights: dates.map(date => ({ date, stages: [{ stage: 'deep', minutes: 40 }] })) }),
  });
  assert.equal(res.status, 200);
  const { sleepNights } = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health')).json();
  assert.deepEqual(sleepNights.map(n => n.date), [dates[1]]);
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
  const { today, yesterday, tomorrow } = await fixtureDates(mf);
  const postHealth = (body) =>
    mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });

  // 1. HC Webhook realistic payload (session_end_time + duration_seconds + AWAKE_IN_BED + aggregate HR + exercise duration_seconds)
  const hcWebhookRes = await postHealth({
    timestamp: `${today}T08:00:00+08:00`,
    app_version: '1.9.40',
    timezone: 'Asia/Shanghai',
    steps: [
      { count: 8421, start_time: `${today}T00:00:00+08:00`, end_time: `${tomorrow}T00:00:00+08:00` },
    ],
    sleep: [
      {
        session_end_time: `${today}T07:15:00+08:00`,
        duration_seconds: 26100,
        stages: [
          { stage: 'LIGHT', start_time: `${today}T00:00:00+08:00`, end_time: `${today}T03:00:00+08:00`, duration_seconds: 10800 },
          { stage: 'DEEP', start_time: `${today}T03:00:00+08:00`, end_time: `${today}T04:30:00+08:00`, duration_seconds: 5400 },
          { stage: 'AWAKE_IN_BED', start_time: `${today}T04:30:00+08:00`, end_time: `${today}T04:45:00+08:00`, duration_seconds: 900 },
          { stage: 'REM', start_time: `${today}T04:45:00+08:00`, end_time: `${today}T07:15:00+08:00`, duration_seconds: 9000 },
        ],
      },
    ],
    heart_rate: [
      { time: `${today}T08:05:00+08:00`, avg: 72, min: 64, max: 88, bpm: 72 },
      { time: `${today}T08:20:00+08:00`, avg: 76, min: 61, max: 95, bpm: 76 },
    ],
    resting_heart_rate: [
      { bpm: 57, time: `${today}T07:20:00+08:00` },
    ],
    exercise: [
      { type: 'RUNNING', start_time: `${today}T07:30:00+08:00`, end_time: `${today}T08:00:00+08:00`, duration_seconds: 2100 },
    ],
  });
  assert.equal(hcWebhookRes.status, 200);
  const hcWebhookBody = await hcWebhookRes.json();
  assert.equal(hcWebhookBody.dailyCount, 1);
  assert.equal(hcWebhookBody.sleepNightCount, 1);
  assert.equal(hcWebhookBody.heartRateBucketCount, 1);

  const healthRes = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=30')).json();
  const todayRow = healthRes.daily.find((d) => d.date === today);
  assert.ok(todayRow);
  assert.equal(todayRow.steps, 8421);
  assert.equal(todayRow.sleepMinutes, 420); // 180 + 90 + 150 asleep (excludes 15m AWAKE_IN_BED)
  assert.equal(todayRow.exerciseMinutes, 35); // 2100s = 35m
  assert.equal(todayRow.restingHr, 57);
  assert.equal(healthRes.sleepNights.length, 1);
  assert.equal(healthRes.sleepNights[0].stages.length, 4);
  assert.equal(healthRes.sleepNights[0].stages[2].stage, 'awake');

  // Verify aggregate min/max survived in D1
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const hrRow = await db.prepare('SELECT avg_bpm, min_bpm, max_bpm FROM health_heart_rate WHERE date = ?').bind(today).first();
  assert.equal(hrRow.avg_bpm, 74);
  assert.equal(hrRow.min_bpm, 61);
  assert.equal(hrRow.max_bpm, 95);

  // 2. TaskerHealthConnect camelCase + records wrapper
  const taskerRes = await postHealth({
    records: {
      heartRate: [
        {
          samples: [
            { time: `${today}T08:25:00+08:00`, beatsPerMinute: 102 },
          ],
        },
      ],
      restingHeartRate: [{ time: `${today}T08:30:00+08:00`, beatsPerMinute: 56 }],
    },
  });
  assert.equal(taskerRes.status, 200);
  const hrMerged = await db.prepare('SELECT min_bpm, max_bpm FROM health_heart_rate WHERE date = ?').bind(today).first();
  assert.equal(hrMerged.min_bpm, 61);
  assert.equal(hrMerged.max_bpm, 102);

  // 3. Empty HC Webhook envelope returns 200 ignored instead of triggering outbox retry loop
  const emptyHcRes = await postHealth({
    timestamp: `${today}T09:00:00+08:00`,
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
    timestamp: `${yesterday}T09:00:00+08:00`,
    app_version: '1.9.40',
    steps: [
      { count: 16864, start_time: `${yesterday}T00:00:00+08:00`, end_time: `${today}T00:00:00+08:00` },
    ],
    sleep: [
      // First segment: 01:00–04:00 (180m)
      {
        session_end_time: `${yesterday}T04:00:00+08:00`,
        duration_seconds: 10800,
        stages: [
          { stage: 'DEEP', start_time: `${yesterday}T01:00:00+08:00`, end_time: `${yesterday}T02:30:00+08:00`, duration_seconds: 5400 },
          { stage: 'LIGHT', start_time: `${yesterday}T02:30:00+08:00`, end_time: `${yesterday}T04:00:00+08:00`, duration_seconds: 5400 },
        ],
      },
      // Duplicate overlapping segment from second app for 01:00–04:00 without stages (must be deduped!)
      {
        session_end_time: `${yesterday}T04:00:00+08:00`,
        duration_seconds: 10800,
        stages: [],
      },
      // Second segment: 04:20–07:20 (180m)
      {
        session_end_time: `${yesterday}T07:20:00+08:00`,
        duration_seconds: 10800,
        stages: [
          { stage: 'LIGHT', start_time: `${yesterday}T04:20:00+08:00`, end_time: `${yesterday}T05:50:00+08:00`, duration_seconds: 5400 },
          { stage: 'REM', start_time: `${yesterday}T05:50:00+08:00`, end_time: `${yesterday}T07:20:00+08:00`, duration_seconds: 5400 },
        ],
      },
    ],
  });
  assert.equal(splitRes.status, 200);

  // Follow-up tiny incremental step chunk (+9 steps in 15 min) must NOT overwrite 16864 down to 9
  const tinyChunkRes = await postHealth({
    timestamp: `${yesterday}T14:15:00+08:00`,
    app_version: '1.9.40',
    steps: [
      { count: 9, start_time: `${yesterday}T14:00:00+08:00`, end_time: `${yesterday}T14:15:00+08:00` },
    ],
  });
  assert.equal(tinyChunkRes.status, 200);

  const mergedHealth = await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=30')).json();
  const yesterdayRow = mergedHealth.daily.find((d) => d.date === yesterday);
  const yesterdayNight = mergedHealth.sleepNights.find((n) => n.date === yesterday);
  assert.equal(yesterdayRow.steps, 16864);
  assert.equal(yesterdayRow.sleepMinutes, 360);
  assert.equal(yesterdayNight.totalMinutes, 360);
  assert.equal(yesterdayNight.stages.length, 3); // DEEP 90m, merged LIGHT 180m, REM 90m
});

async function loadActivity() {
  const bundled = await build({ entryPoints: ['src/worker/statusActivity.ts'], bundle: true, format: 'esm', write: false });
  return import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
}

test('foreground time follows the previous app, expires and splits at local midnight', async () => {
  const { recordInterval } = await loadActivity();
  const base = Date.parse('2028-02-29T10:00:00+08:00');
  const app = (appName, updatedAt) => ({ appName, online: true, updatedAt, expiresAt: updatedAt + 120000 });
  const days = [];
  recordInterval(days, null, base);
  assert.equal(days.length, 0);
  for (let i = 0; i < 5; i++) recordInterval(days, app(i % 2 ? 'B' : 'A', base + i * 5000), base + (i + 1) * 5000);
  assert.equal(days[0].activeMs, 25000);
  assert.deepEqual(days[0].apps.map(x => [x.appName, x.ms]), [['A', 15000], ['B', 10000]]);
  recordInterval(days, app('B', base), base + 120000);
  recordInterval(days, null, base + 3600000);
  assert.equal(days[0].activeMs, 25000);
  const continuous = [];
  for (let i = 0; i < 4; i++) recordInterval(continuous, app('A', base + i * 60000), base + (i + 1) * 60000);
  assert.deepEqual(continuous[0].apps.map(x => [x.appName, x.ms]), [['A', 240000]]);
  const night = [];
  const midnight = Date.parse('2028-03-01T00:00:00+08:00');
  recordInterval(night, app('A', midnight - 23000), midnight + 11000);
  assert.deepEqual(night.map(d => [d.date, d.activeMs]), [['2028-02-29', 23000], ['2028-03-01', 11000]]);
});

test('partial health batches merge once, snapshots supersede partial data, and retries are stable', async (t) => {
  const mf = await createStatusWorker(t);
  const { today, yesterday } = await fixtureDates(mf);
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const post = async (body) => {
    const response = await mf.dispatchFetch('https://sonetto.wiki/api/status/ingest/health', {
      method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 200, await response.text());
  };
  const time = t => today + 'T' + t + ':00+08:00';
  const steps = (from, to, count) => ({ start_time: time(from), end_time: time(to), count });
  const sleep = end => ({ session_end_time: time(end), duration_seconds: 10800,
    stages: [{ stage: 'LIGHT', duration_seconds: 10800 }] });
  const row = () => db.prepare('SELECT * FROM health_daily WHERE date = ?').bind(today).first();
  await post({
    steps: [steps('00:00', '00:15', 100)], sleep: [sleep('04:00')],
    heart_rate: [{ time: time('08:05'), bpm: 72 }, { time: time('08:15'), bpm: 76 }],
  });
  const second = {
    steps: [steps('00:15', '00:30', 200)], sleep: [sleep('07:00')],
    heartRate: [{ samples: [{ time: time('08:20'), beatsPerMinute: 102 }] }],
  };
  await Promise.all([post(second), post(second)]);
  assert.equal((await row()).steps, 300);
  assert.equal((await row()).sleep_minutes, 360);
  const stages = await db.prepare('SELECT * FROM health_sleep_stages WHERE date = ?').bind(today).first();
  assert.equal(stages.total_minutes, 360);
  assert.equal(JSON.parse(stages.stages_json)[0].minutes, 360);
  const bucket = () => db.prepare('SELECT avg_bpm, min_bpm, max_bpm FROM health_heart_rate WHERE date = ?').bind(today).first();
  assert.deepEqual(await bucket(), { avg_bpm: 83.3, min_bpm: 72, max_bpm: 102 });
  await post({ daily: [{ date: today, steps: 9800 }] });
  await post({ steps: [steps('00:00', '00:15', 9)] });
  assert.equal((await row()).steps, 9800);
  await post({ daily: [{ date: today, steps: 9500 }], heartRate: [{ bucketStart: time('08:00'), avgBpm: 80 }] });
  assert.equal((await row()).steps, 9500);
  assert.equal((await bucket()).avg_bpm, 80);
  await post({ heart_rate: [{ time: yesterday + 'T07:00:00+08:00', bpm: 60 }] });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM health_heart_rate').first()).n, 1);
});

test('date windows count calendar days across gaps, leap days and future rows', () => {
  const rows = ['2028-01-31', '2028-02-01', '2028-02-15', '2028-02-23', '2028-02-24', '2028-03-01', '2028-03-02'].map(date => ({ date }));
  assert.deepEqual(inDateWindow(rows, '2028-03-01', 7), rows.slice(4, 6));
  assert.deepEqual(inDateWindow(rows, '2028-03-01', 30), rows.slice(1, 6));
  assert.deepEqual(inDateWindow(rows.toReversed(), '2028-03-01', 7), rows.slice(4, 6).reverse());
});

test('receipt totals respect both switches and do not depend on health visibility', async t => {
  const mf = await createStatusWorker(t);
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const { today } = await fixtureDates(mf);
  const get = path => mf.dispatchFetch('https://sonetto.wiki/api/status/' + path);
  for (const [offset, minutes] of [[0, 15], [-6, 20], [-7, 55], [-29, 100], [-30, 200]]) {
    const appName = offset >= -6 ? 'Editor' : 'Browser';
    await db.prepare('INSERT INTO presence_daily_summary VALUES (?, ?, ?, ?)')
      .bind(addDaysToDateKey(today, offset), JSON.stringify([{ appName, minutes }]), minutes, Date.now()).run();
  }
  assert.equal('presenceDays' in await (await get('health')).json(), false);
  await db.prepare("INSERT INTO status_visibility VALUES ('health', 1, 0)").run();
  const result = await get('activity');
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await result.json(), {
    ok: true, hidden: false, today,
    week: { activeMinutes: 35, topApp: { name: 'Editor', minutes: 35 } },
    month: { activeMinutes: 190, topApp: { name: 'Browser', minutes: 155 } },
  });
  for (const section of ['now', 'receipt']) {
    await db.prepare('INSERT INTO status_visibility VALUES (?, 1, 0)').bind(section).run();
    assert.deepEqual(await (await get('activity')).json(), { ok: true, hidden: true });
    await db.prepare('DELETE FROM status_visibility WHERE section = ?').bind(section).run();
  }
});

test('public location expires within a day without revealing the exact report time', async t => {
  const mf = await createStatusWorker(t);
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const get = async () => (await mf.dispatchFetch('https://sonetto.wiki/api/status')).json();
  const now = Date.now();
  await db.prepare('INSERT INTO status_place (id, lat_cell, lon_cell, updated_at) VALUES (1, 1, 2, ?)').bind(now).run();
  const { place } = await get();
  assert.equal('updatedAt' in place, false);
  assert.equal(place.expiresAt % 3600000, 0);
  assert.ok(place.expiresAt > now && place.expiresAt <= now + 86400000);
  await db.prepare('UPDATE status_place SET updated_at = ?').bind(now - 86400000).run();
  assert.equal((await get()).place, null);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM status_place').first()).n, 1);
});

test('foreground time follows one public app, never a gap, idle period or different device', async () => {
  const { foregroundStart } = await loadActivity();
  const app = { online: true, device: 'PC', appName: 'Editor', updatedAt: 90000, expiresAt: 210000 };
  assert.equal(foregroundStart(null, app, undefined, 90000), 90000);
  assert.equal(foregroundStart(app, app, 5000, 180000), 5000);
  assert.equal(foregroundStart(app, app, 5000, 210000), 210000);
  assert.equal(foregroundStart(app, { ...app, device: 'Laptop' }, 5000, 171000), 171000);
  assert.equal(foregroundStart(app, { ...app, appName: 'Browser' }, 5000, 172000), 172000);
  assert.equal(foregroundStart(app, { ...app, appName: undefined }, 5000, 173000), undefined);
  assert.equal(foregroundStart(app, null, 5000, 174000), undefined);
});

test('overview distinguishes older health, today and private rows without using future data', async t => {
  const mf = await createStatusWorker(t);
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const { today, yesterday, tomorrow } = await fixtureDates(mf);
  const get = async () => (await mf.dispatchFetch('https://sonetto.wiki/api/status')).json();
  const add = (date, steps) => db.prepare('INSERT INTO health_daily (date, steps, updated_at) VALUES (?, ?, ?)')
    .bind(date, steps, Date.now()).run();
  await add(tomorrow, 900);
  assert.equal((await get()).hasAnyHealth, false);
  await add(yesterday, 400);
  const old = await get();
  assert.equal(old.hasAnyHealth, true);
  assert.equal(old.healthToday, null);
  await add(today, 100);
  assert.equal((await get()).healthToday.steps, 100);
  await db.prepare("INSERT INTO status_visibility VALUES ('health', 1, 0)").run();
  const masked = await get();
  assert.equal(masked.hasAnyHealth, false);
  assert.equal(masked.healthToday, null);
});

async function statusModule(entry) {
  const bundled = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false });
  return import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
}

test('week comparison and sleep chart preserve gaps, zero steps and leap days', async () => {
  const { compareWeeks, series } = await statusModule('src/utils/statusTrends.ts');
  const rows = [
    { date: '2024-02-16', steps: 999 }, { date: '2024-02-17', steps: 2 },
    { date: '2024-02-24', steps: 0 }, { date: '2024-02-28', sleepMinutes: 400 },
    { date: '2024-03-01', steps: 8, sleepMinutes: 380 }, { date: '2024-03-02', steps: 999 },
  ];
  const [steps, sleep, exercise] = compareWeeks(rows, '2024-03-01');
  assert.deepEqual(steps.current, { sum: 8, days: 2, mean: 4 });
  assert.equal(steps.delta, 2);
  assert.equal(sleep.delta, null);
  assert.equal(exercise.current.mean, null);
  assert.deepEqual(series(rows, '2024-03-01', 3, 'sleepMinutes').map(p => p.value), [400, null, 380]);
});

test('nightly composition separates waking time, incomplete stages and missing nights', async () => {
  const { sleepBreakdown } = await statusModule('src/utils/statusTrends.ts');
  const nights = [
    { date: '2026-12-24', totalMinutes: 500, stages: [{ stage: 'light', minutes: 500 }] },
    { date: '2026-12-25', totalMinutes: 400, stages: [{ stage: 'deep', minutes: 60 }, { stage: 'awake', minutes: 20 }] },
    { date: '2026-12-28', totalMinutes: 3, stages: [{ stage: 'awake', minutes: 10 }] },
    { date: '2026-12-30', totalMinutes: 380, stages: [{ stage: 'rem', minutes: 90 }, { stage: 'light', minutes: 290 }] },
  ];
  assert.equal(sleepBreakdown(nights, '2026-12-31', 1).count, 0);
  const result = sleepBreakdown(nights, '2026-12-31', 7);
  assert.equal(result.count, 2);
  assert.equal(result.asleep, 780);
  assert.deepEqual(result.totals, { deep: 60, light: 290, rem: 90, awake: 20, unknown: 340 });
});

test('health records include earlier bests and stop a streak at the first gap', async t => {
  const mf = await createStatusWorker(t);
  const db = await mf.getD1Database('STATUS_DB', 'status-test');
  const { today, tomorrow, yesterday } = await fixtureDates(mf);
  const get = async () => (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=7')).json();
  assert.equal((await (await mf.dispatchFetch('https://sonetto.wiki/api/status/health?days=90')).json()).days, 90);
  const insert = (date, steps, exercise) => db.prepare('INSERT INTO health_daily (date, steps, exercise_minutes, updated_at) VALUES (?, ?, ?, ?)')
    .bind(date, steps, exercise, Date.now()).run();
  await insert(tomorrow, 50000, 120);
  await insert(addDaysToDateKey(today, -40), 12000, 90);
  for (const n of [-4, -2, -1]) await insert(addDaysToDateKey(today, n), 400, 20);
  const { daily, records } = await get();
  assert.equal(daily.length, 3);
  assert.equal(records.bestSteps, 12000);
  assert.equal(records.bestExercise, 90);
  assert.equal(records.streakDays, 2);
  assert.equal(records.streakEnd, yesterday);
  assert.equal(records.monthDays, daily.filter(d => d.date.startsWith(today.slice(0, 7))).length);
  await insert(today, 600, 0);
  const updated = (await get()).records;
  assert.equal(updated.monthSteps, records.monthDays * 400 + 600);
  assert.equal(updated.streakDays, 0);
  await db.prepare("INSERT INTO status_visibility VALUES ('health', 1, 0)").run();
  assert.equal((await get()).records, undefined);
});

test('receipt summaries and chart labels obey both switches and selected content', async () => {
  const { receiptData } = await statusModule('src/scripts/statusReceipt.ts');
  const ov = { serverNow: Date.parse('2026-01-01T08:00:00+08:00'), hidden: ['place'],
    presence: { online: true, appName: 'Editor', media: { title: 'Track' } }, place: { city: 'Town' },
    notice: { text: 'Hello' }, activeMinutesToday: 100, topAppsToday: [{ appName: 'Editor', minutes: 25 }] };
  const health = { today: '2026-01-01', daily: [{ date: '2026-01-01', steps: 9011 }], heartRateToday: [] };
  const draw = (...options) => receiptData(ov, health, null, 'day', new Set(options));
  assert.equal(draw('now').groups[0].share.percent, 25);
  assert.doesNotMatch(JSON.stringify(draw('now', 'place')), /Town|Track|Hello|9,011/);
  assert.doesNotMatch(JSON.stringify(draw('health')), /Editor|Track|Town|Hello/);
  ov.hidden = ['now', 'health', 'notice'];
  assert.equal(draw('now', 'media', 'health', 'notice').groups.length, 0);
  ov.hidden = ['receipt'];
  assert.equal(draw('now', 'health').groups.length, 0);
});

test('timeline buckets contain categories only, respect full-bin delay, gaps, privacy changes and midnight', async () => {
  const { recordTimeline, visibleSpans } = await statusModule('src/worker/statusTimeline.ts');
  const day = Date.parse('2026-12-31T00:00:00+08:00');
  const at = n => day + n * 60000;
  const app = (n, category) => ({ appName: 'Private Editor', device: 'Test PC', media: { title: 'Song' },
    category, online: true, updatedAt: at(n), expiresAt: at(n + 2) });
  let log;
  for (let n = 540; n < 550; n++) log = recordTimeline(log, day, app(n, 'coding'), at(n + 1));
  assert.doesNotMatch(JSON.stringify(log), /Private|Editor|Test PC|Song/);
  assert.deepEqual(visibleSpans(log, day, 30, at(574)), []);
  assert.deepEqual(visibleSpans(log, day, 30, at(575)), [{ start: 540, end: 545, category: 'coding' }]);
  assert.deepEqual(visibleSpans(log, day, 30, at(580)), [{ start: 540, end: 550, category: 'coding' }]);
  log = recordTimeline(log, day, app(550, 'chat'), at(552));
  log = recordTimeline(log, day, app(555, 'game'), at(556));
  assert.deepEqual(visibleSpans(log, day, 0, at(560)).at(-1), { start: 555, end: 560, category: 'game' });
  assert.deepEqual(visibleSpans(log, at(555), 0, at(560)), []);
  assert.deepEqual(visibleSpans(log, day, 0, at(1440)), []);
  assert.equal(recordTimeline(log, null, app(555, 'chat'), at(556)), undefined);
  const after = recordTimeline(log, at(560), app(559, 'coding'), at(560));
  assert.deepEqual(after.buckets, {});
  const midnight = recordTimeline(log, day, app(1439.5, 'browser'), at(1440.5));
  assert.deepEqual(midnight.buckets, { 0: { browser: 30000 } });
});

test('devices can pause independently, privacy hides all reads and restores only saved public sections', async t => {
  const mf = await createStatusWorker(t);
  const url = 'https://sonetto.wiki/api/';
  const login = await mf.dispatchFetch(url + 'admin/login', {
    method: 'POST', headers: { Origin: 'https://sonetto.wiki', 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'admin-secret-pw' }),
  });
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const admin = body => mf.dispatchFetch(url + 'admin/status', {
    method: body ? 'POST' : 'GET', headers: { Origin: 'https://sonetto.wiki', Cookie: cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const send = (key, data) => mf.dispatchFetch(url + 'status/ingest/' + key, {
    method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const get = async (suffix = '') => (await mf.dispatchFetch(url + 'status' + suffix)).json();
  assert.equal((await get()).timeline, undefined);
  assert.equal((await admin({ action: 'set_device', enabled: true, source: 'notice' })).status, 400);
  assert.equal((await admin({ action: 'set_timeline', delay: '0' })).status, 400);
  assert.equal((await admin({ action: 'set_stealth', enabled: 0 })).status, 400);
  assert.equal((await admin({ action: 'set_timeline', delay: 30 })).status, 200);
  const goals = { steps: 6500, sleepMinutes: 425, exerciseMinutes: 25 };
  const request = { action: 'set_goals', goals };
  const denied = await mf.dispatchFetch(url + 'admin/status', {
    method: 'POST', headers: { Origin: 'https://sonetto.wiki', 'Content-Type': 'application/json' }, body: JSON.stringify(request),
  });
  assert.ok([401, 403].includes(denied.status));
  assert.equal((await admin({ ...request, goals: { ...goals, steps: 0 } })).status, 400);
  assert.ok((await admin(request)).ok);
  assert.deepEqual((await (await admin()).json()).goals, goals);
  assert.deepEqual((await get('/health')).goals, goals);
  assert.equal((await admin({ action: 'set_visibility', hidden: ['health'] })).status, 200);
  assert.equal((await get('/health')).goals, undefined);
  const pc = { sequence: 10, appId: 'chrome', online: true };
  assert.equal((await send('presence', pc)).status, 200);
  assert.deepEqual((await get()).timeline, { delay: 30, spans: [] });
  for (const [source, endpoint] of [['now', 'presence'], ['place', 'place'], ['health', 'health']]) {
    assert.ok((await admin({ action: 'set_device', source, enabled: false })).ok);
    assert.equal((await send(endpoint, {})).status, 202);
    const ov = await get();
    assert.ok(ov.hidden.includes(source));
    if (source === 'now') {
      assert.equal(ov.timeline, undefined);
      assert.equal(ov.presence, null);
      assert.equal((await get('/activity')).hidden, true);
    }
    assert.ok((await admin({ action: 'set_device', source, enabled: true })).ok);
    if (source === 'now') {
      assert.equal((await get()).presence, null, 'wait for a fresh heartbeat after resume');
      assert.equal((await get('/summary')).presence, null);
    }
  }
  await admin({ action: 'set_stealth', enabled: true });
  assert.ok((await send('presence', { ...pc, sequence: 11 })).ok);
  const hidden = await get();
  assert.equal(hidden.hidden.length, 5);
  assert.equal(hidden.presence, null);
  assert.equal(hidden.timeline, undefined);
  assert.equal((await get('/summary')).presence, null);
  assert.equal((await get('/activity')).hidden, true);
  assert.equal((await get('/health')).hidden, true);
  const state = await (await admin()).json();
  assert.deepEqual(state.hidden, ['health']);
  assert.equal(state.stealth, true);
  assert.equal(state.timelineDelay, 30);
  assert.equal(state.meta.lastPresenceAt, state.presence.updatedAt);
  await admin({ action: 'set_stealth', enabled: false });
  const restored = await get();
  assert.deepEqual(restored.hidden, ['health']);
  assert.ok(restored.presence.online);
  assert.deepEqual(restored.timeline.spans, []);
  assert.ok((await admin({ action: 'set_timeline', delay: null })).ok);
  assert.equal((await get()).timeline, undefined);
});
