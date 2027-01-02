import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { statSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const origin = 'http://127.0.0.1:42859';
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
let browser;

before(async () => {
  assert.ok(existsSync(resolve(dist, 'index.html')), 'Run pnpm run build before the browser tests');
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
});
after(async () => browser?.close());

// Serve only the static build. No production accounts, network APIs, audio or models.
async function site(t, { viewport = desktop, prefs = {}, js = true, hasTouch = false, shortcuts = true } = {}) {
  const context = await browser.newContext({ viewport, hasTouch, serviceWorkers: 'block', javaScriptEnabled: js });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'uncaught page errors');
  });

  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname);
    requests.push(path);
    if (request.resourceType() === 'media') return route.abort();
    if (url.origin !== origin || path.startsWith('/api/')) {
      if (request.resourceType() === 'image') return route.fulfill({ path: resolve(dist, 'images/hero-banner.jpg') });
      if (request.resourceType() === 'stylesheet') return route.fulfill({ contentType: 'text/css', body: '' });
      if (request.resourceType() === 'script') return route.fulfill({ contentType: 'text/javascript', body: '' });
      return route.fulfill({ json: { ok: true, configured: false, enabled: false, items: [], data: [], songs: [], wallpapers: [] } });
    }
    const candidate = resolve(dist, '.' + path, path.endsWith('/') ? 'index.html' : '');
    if (!candidate.startsWith(dist)) return route.fulfill({ status: 404 });
    // Match the Worker's auto-trailing-slash handling for internal links.
    const file = statSync(candidate, { throwIfNoEntry: false })?.isDirectory() ? resolve(candidate, 'index.html') : candidate;
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
      return route.fulfill({ status: 404 });
    }
    return route.fulfill({ path: file });
  });
  await page.addInitScript(({ prefs, shortcuts }) => {
    localStorage.setItem('lumina_m3e_prefs_v3', JSON.stringify({ mode: 'light', ...prefs }));
    localStorage.setItem('sonetto_music_prefs_v2', JSON.stringify({ shortcutsEnabled: shortcuts }));
  }, { prefs, shortcuts });
  return { page, requests };
}

// Hold the actual Vite chunk until the user has already acted. Fail if the
// chunk was eagerly bundled or renamed so the race is never silently skipped.
async function hold(page, name) {
  const { promise, resolve: release } = Promise.withResolvers();
  const pattern = '**/_astro/' + name + '.*.js';
  await page.route(pattern, async route => {
    await promise;
    await route.fallback();
  });
  return { release, requested: page.waitForRequest(pattern) };
}

async function frames(page) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

async function expectUnlocked(page) {
  await page.waitForFunction(() => !document.documentElement.classList.contains('md3-scroll-locked'));
  assert.equal(await page.locator('#music-fullscreen-overlay').getAttribute('data-open'), 'false');
  assert.notEqual(await page.locator('html').getAttribute('data-music-fullscreen'), 'true');
}

test('a first Alt+L opens once, supports Escape and respects input focus', async t => {
  const { page, requests } = await site(t);
  await page.goto(origin + '/archive/');
  await page.focus('#archive-search-input');
  await page.keyboard.press('Alt+l');
  await frames(page);
  assert.ok(!requests.some(path => path.includes('musicPlayerRuntime.')));
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Alt+l');
  await page.waitForSelector('#music-fullscreen-overlay[data-open="true"]');
  await page.keyboard.press('Escape');
  await expectUnlocked(page);
});

test('disabled music shortcuts leave the player unloaded', async t => {
  const { page, requests } = await site(t, { shortcuts: false });
  await page.goto(origin + '/archive/');
  await page.keyboard.press('Alt+l');
  await frames(page);
  assert.ok(!requests.some(path => path.includes('musicPlayerRuntime.')));
  await expectUnlocked(page);
});

for (const action of ['Escape', 'outside', 'search', 'navigate']) {
  test('a late player does not reopen after ' + action, async t => {
    const { page } = await site(t);
    await page.goto(origin + '/archive/');
    const chunk = await hold(page, 'musicPlayerRuntime');
    await page.click('#music-pill-toggle');
    await chunk.requested;
    if (action === 'outside') await page.mouse.click(8, 180);
    if (action === 'Escape') await page.keyboard.press('Escape');
    if (action === 'search') await page.keyboard.press('Control+k');
    if (action === 'navigate') {
      await page.evaluate(() => document.querySelector('a[href="/"]').click());
      await page.waitForURL(origin + '/');
    }
    chunk.release();
    await page.waitForSelector('#lumina-music-root[data-bound="true"]', { state: 'attached' });
    await frames(page);
    assert.equal(await page.locator('#music-card').getAttribute('data-open'), 'false');
    if (action === 'search') assert.equal(await page.evaluate(() => document.activeElement.id), 'lumina-search-input');
  });
}

for (const fail of [true, false]) {
  test('music hall never locks scroll behind a ' + (fail ? 'failed' : 'delayed') + ' overlay', async t => {
    const { page } = await site(t, { viewport: fail ? phone : desktop });
    const pattern = '**/_astro/musicPlayerRuntime.*.js';
    if (fail) await page.route(pattern, route => route.abort());
    const chunk = fail ? null : await hold(page, 'musicPlayerRuntime');
    const requested = chunk?.requested ?? page.waitForRequest(pattern);
    await page.goto(origin + '/music/');
    await requested;
    await page.waitForFunction(() => Boolean(window.__SONETTO_MUSIC__));
    await page.click('#mh-fullscreen-btn');
    await expectUnlocked(page);
    await page.keyboard.press('Escape');
    if (chunk) {
      chunk.release();
      await page.waitForSelector('#lumina-music-root[data-bound="true"]', { state: 'attached' });
      await expectUnlocked(page);
      await page.click('#mh-fullscreen-btn');
      await page.waitForSelector('#music-fullscreen-overlay[data-open="true"]');
      await page.keyboard.press('Escape');
    } else {
      await page.keyboard.press('Alt+l');
      await frames(page);
    }
    await expectUnlocked(page);
    await page.mouse.wheel(0, 400);
    await page.waitForFunction(() => scrollY > 0);
  });
}

test('search takes focus before import and keeps the latest query through a quick reopen', async t => {
  const { page } = await site(t);
  await page.goto(origin + '/archive/');
  await page.focus('#archive-search-input');
  const chunk = await hold(page, 'searchModalRuntime');
  await page.keyboard.press('Control+k');
  await chunk.requested;
  await page.keyboard.type('first');
  assert.equal(await page.inputValue('#lumina-search-input'), 'first');
  assert.equal(await page.inputValue('#archive-search-input'), '');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'archive-search-input');
  await page.keyboard.press('Control+k');
  await page.fill('#lumina-search-input', 'second');
  chunk.release();
  await page.waitForFunction(() => !document.querySelector('#search-engine-status').textContent.includes('正在加载'));
  assert.equal(await page.inputValue('#lumina-search-input'), 'second');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'lumina-search-input');
  await page.keyboard.press('Escape');
  await expectUnlocked(page);
});

test('search can retry a failed chunk without losing typed text', async t => {
  const { page } = await site(t, { viewport: phone });
  await page.route('**/_astro/searchModalRuntime.*.js', route => route.abort(), { times: 1 });
  await page.goto(origin + '/archive/');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('retry');
  await page.click('#search-retry-btn');
  await page.waitForFunction(() => !/加载失败|正在加载/.test(document.querySelector('#search-engine-status').textContent));
  assert.equal(await page.inputValue('#lumina-search-input'), 'retry');
  await page.keyboard.press('Escape');
  await expectUnlocked(page);
});

test('opening and closing the 3D model while the settings are loading leaves it off', async t => {
  const { page } = await site(t);
  await page.goto(origin + '/archive/');
  const chunk = await hold(page, 'mascotRuntime');
  await page.click('#open-settings-btn');
  await page.click('[data-settings-tab="layout"]');
  if (!(await page.isVisible('[data-mascot-power="open"]'))) {
    await page.locator('#mascot-settings-section').locator('button,summary').first().click();
  }
  await page.click('[data-mascot-power="open"]');
  await chunk.requested;
  await page.click('[data-mascot-power="close"]');
  chunk.release();
  await page.waitForFunction(() => Boolean(window.__SONETTO_MASCOT_STATE__));
  await frames(page);
  assert.equal(await page.evaluate(() => window.__SONETTO_MASCOT_STATE__.isOpen), false);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.lumina_m3e_prefs_v3).mascotAutoShow), false);
  assert.equal(await page.locator('[data-mascot-power="close"]').getAttribute('aria-pressed'), 'true');
});

for (const [label, viewport] of [['desktop', desktop], ['mobile', phone]]) {
  for (const failure of [false, true]) {
    test(label + ' status keeps footer below the fold with ' + (failure ? 'an API error' : 'hidden sections'), async t => {
      const { page } = await site(t, { viewport });
      const { promise, resolve: release } = Promise.withResolvers();
      await page.route('**/api/status', async route => {
        await promise;
        await route.fulfill(failure ? { status: 503, json: { ok: false } } : {
          json: { ok: true, configured: true, hidden: ['now', 'place', 'health', 'receipt', 'notice'], serverNow: Date.now() },
        });
      });
      await page.goto(origin + '/status/');
      await page.waitForSelector('#status-loading');
      const layout = () => page.evaluate(() => {
        const refresh = document.querySelector('#status-refresh-btn').getBoundingClientRect();
        return {
          footer: document.querySelector('#site-footer').getBoundingClientRect().top,
          x: refresh.left, y: refresh.top,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      const start = await layout();
      release();
      await page.waitForSelector('#status-loading', { state: 'hidden' });
      if (failure) await page.waitForSelector('#status-error');
      else await page.waitForSelector('#status-content:not(.hidden)', { state: 'attached' });
      await frames(page);
      const end = await layout();
      assert.ok(Math.min(start.footer, end.footer) >= viewport.height - 1, 'footer jumped into view');
      assert.ok(Math.abs(start.x - end.x) < 1 && Math.abs(start.y - end.y) < 1, 'refresh moved');
      assert.equal(end.overflow, 0);
    });
  }
}

for (const [route, wallpaper, viewport] of [['/archive/', 'banner', desktop], ['/archive/', 'banner', phone], ['/', 'solid', phone]]) {
  test('resizing ' + route + ' at ' + viewport.width + ' with ' + wallpaper + ' does not analyze a hidden image', async t => {
    const { page, requests } = await site(t, { viewport, prefs: { wallpaper } });
    await page.goto(origin + route);
    await page.setViewportSize({ ...viewport, height: viewport.height - 130 });
    // Wait past the resize debounce and flush the idle callback in the page.
    await page.evaluate(() => new Promise(done => setTimeout(() => requestIdleCallback(() => done(), { timeout: 1000 }), 350)));
    await frames(page);
    assert.ok(!requests.some(path => path.includes('smartFocal.') || path === '/api/image-cors'));
  });
}

test('the banner stays visible if automatic framing cannot load', async t => {
  const { page } = await site(t);
  const pattern = '**/_astro/smartFocal.*.js';
  await page.route(pattern, route => route.abort());
  const failed = page.waitForEvent('requestfailed', request => request.url().includes('/smartFocal.'));
  await page.goto(origin + '/');
  await failed;
  await frames(page);
  assert.ok(await page.locator('#hero-banner-img').evaluate(el => el.naturalWidth > 0 && el.clientHeight > 0));
  assert.ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--md-hero-pos-x')));
});

test('the noscript cover sits inside the clipped hero on a phone', async t => {
  const { page } = await site(t, { js: false, viewport: phone });
  await page.goto(origin + '/');
  const visible = await page.locator('.hero-banner-visual noscript img').evaluate(img => {
    const frame = img.closest('.hero-banner-visual').getBoundingClientRect();
    const image = img.getBoundingClientRect();
    return img.naturalWidth > 0 && image.height > 0 && image.top < frame.bottom && image.bottom > frame.top;
  });
  assert.ok(visible);
});

for (const [mode, viewport] of [['light', desktop], ['dark', phone]]) {
  test(mode + ' top bar blurs the scrolling background and honours reduced transparency', async t => {
    const { page } = await site(t, { viewport, prefs: { mode, wallpaper: 'translucent', wallpaperImage: '/images/hero-banner.jpg' } });
    await page.goto(origin + '/');
    await page.evaluate(() => window.scrollTo({ top: 180, behavior: 'instant' }));
    const bar = page.locator('#site-topbar[data-scrolled="true"]');
    await bar.waitFor();
    const filter = () => bar.evaluate(el => getComputedStyle(el).backdropFilter);
    assert.match(await filter(), /blur\(/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await frames(page);
    assert.equal(await filter(), 'none');
  });
}

// Fixed UTC+8 day keeps midnight and historical samples deterministic.
const statusNow = Date.parse('2026-12-31T12:00:00+08:00');
const overview = {
  ok: true, configured: true, hidden: ['place'], serverNow: statusNow,
  presence: null, notice: null, place: null, healthToday: null, hasAnyHealth: true,
};
const history = {
  ok: true, configured: true, hidden: false, days: 30, today: '2026-12-31',
  daily: [{ date: '2026-12-27', steps: 4200, sleepMinutes: 427, restingHr: 60 }],
  sleepNights: [{ date: '2026-12-27', totalMinutes: 427, stages: [{ stage: 'deep', minutes: 75 }] }],
  heartRateToday: [],
};

test('a previous night is dated even when sleep stages are present', async t => {
  const { page } = await site(t, { viewport: phone });
  await page.route('**/api/status', r => r.fulfill({ json: overview }));
  await page.route('**/api/status/health*', r => r.fulfill({ json: history }));
  await page.goto(origin + '/status/');
  await page.locator('#status-health-card').scrollIntoViewIfNeeded();
  await page.waitForSelector('#status-kpi-sleep');
  assert.equal(await page.textContent('#status-sleep-label'), '最近睡眠');
  assert.match(await page.textContent('#status-kpi-sleep-sub'), /2026-12-27/);
  assert.equal(await page.textContent('#status-kpi-sleep'), '7h 7m');
  assert.match(await page.textContent('#status-health-subtitle'), /手表.*2026-12-27/);
  const info = page.getByRole('button', { name: '数据与隐私', exact: true });
  await info.press('Enter');
  await page.getByRole('dialog', { name: '数据与隐私' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await info.evaluate(el => el === document.activeElement), true);
});

test('private health leaves weekly activity available on demand, revoking visibility closes the receipt', async t => {
  const { page, requests } = await site(t, { viewport: phone });
  const hidden = ['place', 'health'];
  let reads = 0;
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    window.lines = [];
    CanvasRenderingContext2D.prototype.fillText = function (label, ...args) {
      window.lines.push(label);
      return draw.call(this, label, ...args);
    };
  });
  await page.route('**/api/status', r => r.fulfill({ json: { ...overview, hidden } }));
  await page.route('**/api/status/activity', r => {
    reads++;
    return r.fulfill({ json: {
      ok: true, hidden: false, today: history.today,
      week: { activeMinutes: 80, topApp: { name: 'Demo', minutes: 80 } },
      month: { activeMinutes: 240, topApp: null },
    } });
  });
  await page.goto(origin + '/status/');
  await page.click('#status-receipt-open-btn');
  assert.equal(reads, 0);
  await page.click('[data-receipt-period=week]');
  await page.waitForFunction(() => window.lines.some(line => String(line).includes('Demo')));
  await page.click('[data-receipt-period=month]');
  await page.waitForFunction(() => window.lines.includes('4h 0m'));
  assert.equal(reads, 1);
  assert.ok(!requests.includes('/api/status/health'));
  hidden.push('now');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('#status-receipt-backdrop[data-open="false"]', { state: 'attached' });
  await page.waitForSelector('#status-now-card', { state: 'hidden' });
});

const activePC = {
  online: true, appId: 'code', appName: 'Editor', category: 'coding', foregroundMinutes: 42,
  updatedAt: statusNow - 5000, expiresAt: statusNow + 115000, device: 'Test PC',
  media: { title: 'Test track', playing: true }, load: { cpuPercent: 26, memoryPercent: 48 },
};

test('the overview keeps activity guesses out of the headline and respects hidden sections', async t => {
  const { page } = await site(t, { viewport: phone });
  const data = { ...overview, hidden: ['health', 'place'], presence: activePC, activeMinutesToday: 104 };
  await page.route('**/api/status', r => r.fulfill({ json: data }));
  await page.goto(origin + '/status/');
  await page.waitForSelector('#status-overview');
  assert.equal(await page.textContent('#status-headline'), '电脑在线');
  assert.match(await page.textContent('#status-foreground'), /Editor.*42 分钟/);
  assert.match(await page.innerText('#status-now-device'), /Test PC.*11:59 上报/);
  assert.match(await page.innerText('#status-updated-label'), /页面更新于 12:00/);
  assert.doesNotMatch(await page.innerText('#status-overview'), /正在|Test track|CPU/);
  assert.equal(await page.getAttribute('#status-details-toggle', 'aria-expanded'), 'false');
  await page.click('#status-details-toggle');
  await page.waitForSelector('#status-details:not([inert])');
  assert.match(await page.innerText('#status-now-body'), /CPU/);
  assert.match(await page.innerText('#status-playing'), /Test track/);
  assert.match(await page.innerText('#status-now-body'), /1h 44m/);
  data.notice = { text: '出门散步', untilMs: null };
  data.hidden.push('now');
  await page.click('#status-refresh-btn');
  await page.waitForFunction(() => document.querySelector('#status-notice').textContent === '出门散步');
  assert.doesNotMatch(await page.textContent('#status-overview'), /Editor|Test track|42 分钟/);
  assert.equal(await page.isVisible('#status-now-card'), false);
  data.hidden.push('notice');
  await page.click('#status-refresh-btn');
  await page.waitForSelector('#status-overview', { state: 'hidden' });
  assert.doesNotMatch(await page.textContent('#status-overview'), /出门散步/);
});

test('new app names are literal, and missing names or places do not produce filler', async t => {
  const { page } = await site(t);
  const data = { ...overview, hidden: ['health'], place: null,
    presence: { ...activePC, appId: 'unknown', appName: 'My Editor', category: 'writing' } };
  await page.route('**/api/status', r => r.fulfill({ json: data }));
  await page.goto(origin + '/status/');
  await page.waitForSelector('#status-overview');
  assert.equal(await page.isVisible('#status-place-card'), false);
  for (const [appName, category] of [['My Editor', 'writing'], ['New Game', 'game'], [null, 'other']]) {
    data.presence = { ...data.presence, appName, category };
    await page.click('#status-refresh-btn');
    await page.waitForFunction(name => document.querySelector('#status-foreground').textContent ===
      (name ? name + ' · 42 分钟' : ''), appName);
    assert.equal(await page.textContent('#status-headline'), '电脑在线');
    assert.doesNotMatch(await page.innerText('#status-overview'), /正在|未公开|白名单/);
  }
  data.presence = null;
  await page.click('#status-refresh-btn');
  await page.waitForFunction(() => document.querySelector('#status-headline').textContent === '电脑离线');
  assert.equal(await page.textContent('#status-foreground'), '');
  assert.equal(await page.textContent('#status-now-device'), '');
});

test('calendar offers touch-sized controls, goal switching and cross-month keyboard selection', async t => {
  const { page } = await site(t, { viewport: phone });
  await page.route('**/api/status', r => r.fulfill({ json: overview }));
  await page.route('**/api/status/health*', r => r.fulfill({ json: {
    ...history, days: Number(new URL(r.request().url()).searchParams.get('days')),
  } }));
  await page.goto(origin + '/status/');
  await page.locator('#status-health-card').scrollIntoViewIfNeeded();
  await page.waitForSelector('#status-kpi-sleep');
  assert.equal(await page.locator('.heat-cell').count(), 0);
  await page.locator('#status-health-toggle').press('Enter');
  const cell = page.locator('[data-heat-date="2026-12-27"]');
  await cell.waitFor();
  const rect = await cell.boundingBox();
  assert.ok(rect.width >= 48 && rect.height >= 48);
  await expectTargets(page, '#status-health-toggle, [data-health-days], #status-calendar .md3-icon-btn');
  assert.equal(await cell.getAttribute('data-note'), 'below');
  assert.equal(await page.locator('[data-week] i').count(), 21);
  assert.ok(await page.locator('.calendar-sheet').evaluate(el => {
    const outer = el.closest('#status-health-details > div').getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return box.left >= outer.left && box.right <= outer.right;
  }));
  await page.click('[data-goal="sleepMinutes"]');
  assert.match(await page.textContent('#goal-count'), /睡眠 0 \/ 1 天达标/);
  await page.click('[data-goal="exerciseMinutes"]');
  assert.equal(await cell.getAttribute('data-note'), 'missing');
  await page.click('#heat-next');
  assert.equal(await page.textContent('#heat-selection'), '2026-12-28');
  await page.locator('.heat-cell[aria-pressed=true]').press('ArrowLeft');
  assert.equal(await page.textContent('#heat-selection'), '2026-12-27');
  await page.click('[data-health-days="371"]');
  await page.waitForSelector('#month-previous:enabled');
  assert.equal(await cell.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('.heat-cell').count() <= 31);
  await cell.press('PageUp');
  assert.equal(await page.textContent('#heat-selection'), '2026-11-27');
  await page.locator('.heat-cell[aria-pressed=true]').press('Home');
  assert.equal(await page.textContent('#heat-selection'), '2025-12-26');
  await page.locator('.heat-cell[aria-pressed=true]').press('End');
  assert.equal(await page.textContent('#heat-selection'), history.today);
  assert.ok(await page.isDisabled('#heat-next'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
});

test('sleep and trend selection follows the calendar, range and privacy changes', async t => {
  const { page } = await site(t, { viewport: phone });
  const queries = [];
  let hidden = ['place'];
  await page.route('**/api/status', r => r.fulfill({ json: { ...overview, hidden } }));
  await page.route('**/api/status/health*', r => {
    const days = Number(new URL(r.request().url()).searchParams.get('days'));
    queries.push(days);
    return r.fulfill({ json: { ...history, days, goals: { steps: 4000, sleepMinutes: 420, exerciseMinutes: 20 } } });
  });
  await page.goto(origin + '/status/');
  await page.click('#status-health-toggle');
  await page.waitForSelector('#curve-svg svg');
  assert.match(await page.innerText('#sleep-content'), /深睡/);
  assert.match(await page.innerText('#sleep-content'), /未分期/);
  assert.equal(await page.getAttribute('[data-heat-date="2026-12-27"]', 'data-note'), 'met');
  await page.click('[data-health-days="7"]');
  assert.deepEqual(queries, [30], 'weekly view reuses receipt data');
  assert.equal(await page.getAttribute('#curve-position', 'max'), '6');
  await page.click('[data-curve=sleepMinutes]');
  assert.equal(await page.getAttribute('[data-goal=sleepMinutes]', 'aria-pressed'), 'true');
  const position = page.locator('#curve-position');
  const bounds = await position.boundingBox();
  await position.click({ position: { x: bounds.width - 5, y: bounds.height / 2 } });
  assert.equal(await page.textContent('#heat-selection'), history.today);
  await page.click('[data-heat-date="2026-12-27"]');
  await position.press('ArrowRight');
  assert.equal(await page.textContent('#heat-selection'), '2026-12-28');
  assert.match(await page.textContent('#sleep-content'), /暂无睡眠分期/);
  assert.match(await page.textContent('#curve-readout'), /未同步/);
  await page.click('[data-nights="7"]');
  assert.match(await page.textContent('#sleep-caption'), /1 晚/);
  assert.match(await page.textContent('#sleep-content'), /每晚平均/);
  await page.click('#sleep-latest');
  assert.equal(await page.textContent('#heat-selection'), '2026-12-27');
  await page.click('[data-health-days="90"]');
  await page.waitForSelector('#curve-position[max="89"]');
  assert.deepEqual(queries, [30, 90]);
  assert.match(await page.textContent('#sleep-caption'), /2026-12-27/);
  hidden = ['place', 'health'];
  await page.click('#status-refresh-btn');
  await page.waitForSelector('#status-health-card', { state: 'hidden' });
  assert.equal(await page.textContent('#sleep-content'), '');
  assert.equal(await page.getAttribute('#curve-position', 'aria-valuetext'), null);
  assert.equal(await page.locator('[data-week] i, .heat-cell, #curve-svg svg').count(), 0);
});

test('a short viewport defers maps and charts, then loads each once on demand', async t => {
  const { page } = await site(t, { viewport: { width: 390, height: 320 } });
  const place = { city: 'Test', latCell: 30, lonCell: 118, expiresAt: statusNow + 3600000 };
  const data = { ...overview, hidden: [], presence: activePC, activeMinutesToday: 94, place,
    timeline: { delay: 30, spans: [{ start: 420, end: 465, category: 'game' }] } };
  let maps = 0;
  let health = 0;
  await page.route('**/api/status', r => r.fulfill({ json: data }));
  await page.route('**/api/status/health*', r => {
    health++;
    return r.fulfill({ json: history });
  });
  await page.route('**/api/status/map*', r => {
    maps++;
    return r.fulfill({ json: {
      source: 'fallback', width: 220, height: 120, centerX: 110, centerY: 60, radiusPx: 40,
      roads: [], parks: [], waterways: [], water: [], labels: [],
    } });
  });
  await page.goto(origin + '/status/');
  await page.waitForSelector('#status-overview');
  await frames(page);
  assert.deepEqual([maps, health], [0, 0]);
  assert.equal(await page.locator('#status-now-body').innerHTML(), '');
  await page.evaluate(() => {
    window.addEventListener('sonetto:open-status-receipt', e => {
      window.receiptSteps = e.detail.health?.daily[0]?.steps;
    }, { once: true });
  });
  await page.click('#status-receipt-open-btn');
  await page.waitForSelector('#status-receipt-backdrop[data-open=true]');
  assert.equal(await page.evaluate(() => window.receiptSteps), 4200);
  assert.deepEqual([maps, health], [0, 1]);
  assert.equal(await page.locator('.heat-cell').count(), 0, 'receipt does not render offscreen charts');
  await page.keyboard.press('Escape');
  await page.click('#status-place-toggle');
  await page.locator('#status-map-frame').scrollIntoViewIfNeeded();
  await page.waitForSelector('#status-map-frame svg');
  await page.locator('#status-health-card').scrollIntoViewIfNeeded();
  await page.waitForSelector('#status-kpi-sleep');
  data.hidden = ['now'];
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('#status-now-card', { state: 'hidden' });
  assert.equal(await page.locator('#status-map-frame svg').count(), 1, 'place remains public independently');
  assert.deepEqual([maps, health], [1, 1]);
  data.hidden = ['place', 'health'];
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('#status-place-card', { state: 'hidden' });
  assert.equal(await page.locator('#status-map-frame').innerHTML(), '');
  assert.equal(await page.textContent('#status-kpi-sleep'), '');
});

test('heartbeats preserve device nodes, actual updates replace them and HTTP failures clear data', async t => {
  const { page } = await site(t);
  let pc = activePC;
  await page.route('**/api/status', r => r.fulfill(pc
    ? { json: { ...overview, hidden: ['place', 'health'], presence: pc } }
    : { status: 503, json: { ok: false } }));
  await page.goto(origin + '/status/');
  await page.waitForSelector('#status-overview');
  assert.equal(await page.getAttribute('#status-details-toggle', 'aria-expanded'), 'false');
  await page.click('#status-details-toggle');
  const detail = page.locator('#status-now-body > :first-child');
  await detail.waitFor();
  await detail.evaluate(el => el.dataset.original = 'true');
  pc = { ...activePC, updatedAt: statusNow, foregroundMinutes: 43 };
  await page.click('#status-refresh-btn');
  await page.waitForFunction(() => document.querySelector('#status-foreground').textContent.includes('43 分钟'));
  assert.equal(await detail.getAttribute('data-original'), 'true');
  pc = { ...pc, load: { ...pc.load, cpuPercent: 72 } };
  await page.click('#status-refresh-btn');
  await page.waitForFunction(() => document.querySelector('#status-now-body').textContent.includes('72%'));
  assert.equal(await detail.getAttribute('data-original'), null);
  pc = null;
  await page.click('#status-refresh-btn');
  await page.waitForSelector('#status-error');
  assert.equal(await page.textContent('#status-now-body'), '');
  assert.doesNotMatch(await page.textContent('#status-overview'), /Editor|Test track/);
  assert.ok(await page.isDisabled('#status-receipt-open-btn'));
});

test('polling adapts, expires stale data during backoff, pauses in background and retries on return', async t => {
  const { page } = await site(t);
  await page.clock.install({ time: new Date(statusNow) });
  let calls = 0;
  await page.route('**/api/status', r => {
    calls++;
    if (calls >= 3 && calls <= 5) return r.abort('failed');
    return r.fulfill({ json: {
      ...overview, hidden: ['health', 'place'],
      presence: calls === 1 ? null : { ...activePC, expiresAt: statusNow + 39000 },
    } });
  });
  await page.goto(origin + '/status/');
  await page.waitForSelector('#status-overview');
  const advance = async ms => {
    await page.clock.fastForward(ms);
    await frames(page);
  };
  const interrupt = async ms => {
    const failed = page.waitForEvent('requestfailed', r => r.url() === origin + '/api/status');
    await page.clock.fastForward(ms);
    await failed;
    await frames(page);
  };
  await advance(45_000);
  assert.equal(calls, 1);
  await advance(17_000);
  await page.waitForFunction(() => document.querySelector('#status-foreground').textContent.includes('Editor'));
  await interrupt(27_000);
  assert.match(await page.textContent('#status-updated-label'), /中断/);
  await advance(20_000);
  assert.equal(calls, 3);
  assert.doesNotMatch(await page.textContent('#status-overview'), /Editor|Test track/);
  await interrupt(12_000);
  await advance(45_000);
  assert.equal(calls, 4);
  await interrupt(17_000);
  await advance(90_000);
  assert.equal(calls, 5);
  const hidden = value => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
  }, value);
  await hidden(true);
  await advance(130_000);
  assert.equal(calls, 5);
  await hidden(false);
  await page.waitForFunction(() => document.querySelector('#status-foreground').textContent.includes('Editor'));
  assert.equal(calls, 6);
  await advance(27_000);
  assert.equal(calls, 7, 'success resets the delay');
});

test('delayed map and receipt data cannot restore revoked public sections', { timeout: 16000 }, async t => {
  const { page } = await site(t, { viewport: { width: 390, height: 320 } });
  const place = { city: 'Test', latCell: 30, lonCell: 118, expiresAt: statusNow + 3600000 };
  const data = { ...overview, hidden: [], presence: activePC, activeMinutesToday: 94, place,
    timeline: { delay: 30, spans: [{ start: 420, end: 465, category: 'game' }] } };
  const health = Promise.withResolvers();
  const map = Promise.withResolvers();
  await page.route('**/api/status', r => r.fulfill({ json: data }));
  await page.route('**/api/status/health*', r => health.resolve(r));
  await page.route('**/api/status/map*', r => map.resolve(r));
  await page.goto(origin + '/status/');
  await page.click('#status-receipt-open-btn');
  await page.waitForSelector('#status-receipt-open-btn[aria-busy=true]');
  await page.click('#status-place-toggle');
  await page.locator('#status-map-frame').scrollIntoViewIfNeeded();
  const [lateHealth, lateMap] = await Promise.all([health.promise, map.promise]);
  data.hidden = ['health', 'place', 'receipt'];
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('#status-place-card', { state: 'hidden' });
  await lateHealth.fulfill({ json: history });
  await lateMap.fulfill({ json: {
    source: 'fallback', width: 220, height: 120, centerX: 110, centerY: 60, radiusPx: 40,
    roads: [], parks: [], waterways: [], water: [], labels: [],
  } });
  await frames(page);
  assert.equal(await page.locator('#status-map-frame').innerHTML(), '');
  assert.equal(await page.textContent('#status-kpi-sleep'), '');
  assert.equal(await page.getAttribute('#status-receipt-backdrop', 'data-open'), 'false');
  assert.ok(await page.isDisabled('#status-receipt-open-btn'));
});

test('trends count synced dates and receipt customization changes the exported PNG safely', async t => {
  const { page } = await site(t, { viewport: phone });
  await page.addInitScript(() => {
    window.shared = [];
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', { value: ({ files }) => { window.shared.push(files[0].type); } });
  });
  await page.route('**/api/status', r => r.fulfill({ json: { ...overview, presence: activePC } }));
  await page.route('**/api/status/health*', r => r.fulfill({ json: { ...history,
    daily: [...history.daily, { date: history.today, steps: 8123, exerciseMinutes: 48 }],
    records: { bestSteps: 9022, bestExercise: 75, streakDays: 1, streakEnd: history.today, monthDays: 2, monthSteps: 12323, monthExercise: 48 },
  } }));
  await page.goto(origin + '/status/');
  await page.locator('#status-health-card').scrollIntoViewIfNeeded();
  await page.click('#status-health-toggle');
  await page.waitForSelector('#status-trends table');
  assert.match(await page.textContent('#status-trends'), /9,022 步/);
  await page.click('[data-curve="sleepMinutes"]');
  assert.equal(await page.locator('#curve-svg svg circle').count(), 1);
  await page.click('#status-receipt-open-btn');
  const canvas = page.locator('#status-receipt-canvas');
  assert.match(await canvas.getAttribute('aria-label'), /8,123/);
  await page.click('#receipt-options-btn');
  const colors = new Set();
  for (const style of ['light', 'dark', 'retro']) {
    await page.click('[data-paper=' + style + ']');
    colors.add(await canvas.evaluate(c => String(c.getContext('2d').getImageData(45, 200, 1, 1).data)));
  }
  assert.equal(colors.size, 3);
  await page.uncheck('[data-receipt-field=health]');
  await page.uncheck('[data-receipt-field=media]');
  assert.doesNotMatch(await canvas.getAttribute('aria-label'), /8,123|手表|Test track/);
  await page.click('#receipt-options-btn');
  const download = page.waitForEvent('download');
  await page.click('#download-receipt-btn');
  assert.equal((await download).suggestedFilename(), 'sonetto-status-day-2026-12-31.png');
  await page.click('#share-receipt-btn');
  await page.waitForFunction(() => window.shared[0] === 'image/png');
  await page.keyboard.press('Escape');
  assert.equal(await canvas.getAttribute('aria-label'), null);
});

test('timeline can be explored by touch or keyboard, then cleared on privacy changes', async t => {
  const { page } = await site(t, { viewport: phone });
  const data = { ...overview, hidden: ['health', 'place'], timeline: { delay: 30, spans: [
    { start: 480, end: 535, category: 'coding' }, { start: 570, end: 630, category: 'creative' },
  ] } };
  await page.route('**/api/status', r => r.fulfill({ json: data }));
  await page.goto(origin + '/status/');
  const track = page.locator('#timeline-track');
  await track.waitFor();
  assert.match(await page.textContent('#timeline-delay'), /30 分钟/);
  await expectTargets(page, '#timeline-prev, #timeline-choice, #timeline-next');
  const choice = page.locator('#timeline-choice');
  assert.equal(await choice.inputValue(), '570');
  await track.press('ArrowLeft');
  assert.equal(await choice.inputValue(), '480');
  await page.click('#timeline-next');
  const rect = await track.boundingBox();
  await track.click({ position: { x: rect.width * 500 / 1440, y: 20 } });
  assert.equal(await choice.inputValue(), '480');
  assert.match(await page.textContent('#timeline-content'), /08:00–08:55 · 编程开发/);
  data.hidden.push('now');
  await page.click('#status-refresh-btn');
  await page.waitForSelector('#status-timeline', { state: 'hidden' });
  assert.equal(await track.getAttribute('aria-label'), null);
  assert.doesNotMatch(await page.textContent('#status-timeline'), /编程开发|影音创作/);
});

test('admin device actions preserve saved visibility and lock controls after a failed read', async t => {
  const { page } = await site(t, { viewport: phone });
  const state = { ok: true, dbConfigured: true, doConfigured: true, tokenConfigured: true, serverNow: statusNow,
    presence: activePC, hidden: ['place'], stealth: false, timelineDelay: null, paused: [],
    meta: { lastPresenceAt: statusNow - 5000, lastHealthAt: statusNow - 90000000, lastPlaceAt: null } };
  const updates = [];
  let fail = false;
  await page.route('**/api/admin/session', r => r.fulfill({ json: { authenticated: true, configured: true } }));
  await page.route('**/api/admin/status', r => {
    if (fail) return r.fulfill({ status: 503, json: { ok: false } });
    if (r.request().method() === 'POST') {
      const body = r.request().postDataJSON();
      updates.push(body);
      if (body.action === 'set_stealth') state.stealth = body.enabled;
      if (body.action === 'set_device') state.paused = body.enabled ? [] : [body.source];
      if (body.action === 'set_timeline') state.timelineDelay = body.delay;
      if (body.action === 'set_goals') state.goals = body.goals;
    }
    return r.fulfill({ json: state });
  });
  await page.goto(origin + '/admin/');
  await page.click('[data-admin-tab=status]');
  await page.waitForSelector('#device-stealth:enabled');
  assert.match(await page.textContent('[data-device=now]'), /在线/);
  assert.match(await page.textContent('[data-device=health]'), /超过一天/);
  assert.ok(await page.isDisabled('#device-delay'));
  await expectTargets(page, '#status-devices button, #device-delay');
  await expectCompactRow(page, '#device-delay, #device-save-delay', 48);
  const goal = page.locator('#device-goals input[name=steps]');
  await goal.fill('0');
  assert.ok(await page.isDisabled('#device-goals button'));
  await goal.fill('9200');
  await page.click('#device-goals button');
  await page.waitForSelector('#device-stealth:enabled');
  await page.check('#device-timeline');
  assert.equal(await page.inputValue('#device-delay'), '30');
  await page.click('#device-save-delay');
  await page.waitForFunction(() => document.querySelector('#device-delay-state').textContent.includes('30 分钟'));
  await page.click('[data-device-toggle=health]');
  await page.waitForFunction(() => document.querySelector('[data-device=health]').textContent.includes('已暂停'));
  await page.click('#device-stealth');
  await page.waitForFunction(() => document.querySelector('#device-stealth').textContent.includes('退出隐身'));
  assert.equal(await page.isChecked('[data-status-vis=place]'), false);
  assert.equal(await page.isChecked('[data-status-vis=now]'), true);
  assert.deepEqual(updates, [
    { action: 'set_goals', goals: { steps: 9200, sleepMinutes: 480, exerciseMinutes: 30 } },
    { action: 'set_timeline', delay: 30 },
    { action: 'set_device', source: 'health', enabled: false },
    { action: 'set_stealth', enabled: true },
  ]);
  fail = true;
  await page.click('#adm-status-refresh-btn');
  await page.waitForFunction(() => document.querySelector('#adm-status-badges').textContent.includes('读取失败'));
  assert.equal(await page.locator('#status-devices :enabled').count(), 0);
  assert.doesNotMatch(await page.textContent('#status-devices'), /Editor/);
});

test('yesterday’s timeline clears at local midnight without waiting for the next poll', async t => {
  const { page } = await site(t);
  await page.clock.install({ time: new Date(statusNow) });
  const data = {
    ...overview, serverNow: Date.parse('2026-12-31T23:59:45+08:00'), hidden: ['health', 'place'],
    timeline: { delay: 0, spans: [{ start: 480, end: 535, category: 'coding' }] },
  };
  await page.route('**/api/status', r => r.fulfill({ json: data }));
  await page.goto(origin + '/status/');
  await page.waitForSelector('#timeline-track');
  assert.match(await page.textContent('#timeline-label'), /编程开发/);
  await page.clock.fastForward(16000);
  assert.equal(await page.isVisible('#status-timeline'), false);
  assert.equal(await page.locator('#timeline-choice option').count(), 0);
  assert.doesNotMatch(await page.textContent('#status-timeline'), /编程开发/);
});

async function expectTargets(page, selector) {
  const targets = await page.locator(selector).evaluateAll(elements => elements
    .filter(el => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[inert]'))
    .map(el => {
      const { width, height } = el.getBoundingClientRect();
      return [el.id || el.getAttribute('aria-label') || el.innerText, width, height];
    }));
  assert.ok(targets.length > 0, selector);
  assert.deepEqual(targets.filter(([, w, h]) => w < 48 || h < 48), []);
}

async function expectCompactRow(page, selector, maxHeight, maxGap = 12) {
  const buttons = await page.locator(selector).evaluateAll(items => items.map(el => {
    const { top, left, height, right } = el.getBoundingClientRect();
    return { center: top + height / 2, left, height, right };
  }));
  assert.ok(buttons.length >= 2, selector);
  for (const [i, box] of buttons.entries()) {
    assert.ok(box.height >= 32 && box.height <= maxHeight, selector);
    assert.ok(Math.abs(box.center - buttons[0].center) < 1, selector + ' wrapped');
    if (i) {
      const gap = box.left - buttons[i - 1].right;
      assert.ok(gap >= 0 && gap <= maxGap, selector + ' gap: ' + gap);
    }
  }
}

test('desktop filters and segmented choices stay compact across pages and settings', async t => {
  const { page } = await site(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin + '/');
  await expectCompactRow(page, '#home-category-chips .filter-chip, #home-layout-switcher button', 36, 16);
  await page.click('#open-settings-btn');
  await page.waitForSelector('#settings-sheet-tabs');
  await expectCompactRow(page, '#settings-sheet-tabs button', 36);
  for (const path of ['gallery', 'anime', 'sponsor']) {
    await page.goto(origin + '/' + path + '/');
    await expectCompactRow(page, 'main .md3-segmented[role] > button', 36);
  }
});

test('desktop status groups date navigation, period choices and receipt actions', async t => {
  const { page } = await site(t);
  await page.route('**/api/status', r => r.fulfill({ json: overview }));
  await page.route('**/api/status/health*', r => r.fulfill({ json: history }));
  await page.goto(origin + '/status/');
  await page.click('#status-health-toggle');
  await page.waitForSelector('.heat-cell');
  await expectCompactRow(page, '[data-health-days]', 36);
  await expectCompactRow(page, '#heat-previous, #heat-next', 40, 164);
  await page.click('#status-receipt-open-btn');
  await page.click('#receipt-options-btn');
  await expectCompactRow(page, '[data-receipt-period], #receipt-options-btn', 36);
  await expectCompactRow(page, '[data-paper]', 36);
});

test('touch tablets keep full hit boxes around smaller chips and selected segments', async t => {
  const { page } = await site(t, { viewport: { width: 820, height: 1024 }, hasTouch: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin + '/gallery/');
  await expectTargets(page, '#gallery-section-tabs button, #gallery-cat-filters .filter-chip');
  await page.tap('#gallery-tab-r1999');
  await page.waitForSelector('#gallery-tab-r1999[aria-selected=true]');
  await expectTargets(page, '#r1999-orient-filters button, #r1999-refresh-btn');
  const paintHeight = await page.locator('#gallery-section-tabs .m3e-seg-indicator').evaluate(el => {
    const css = getComputedStyle(el);
    return el.offsetHeight - parseFloat(css.borderTopWidth) - parseFloat(css.borderBottomWidth);
  });
  assert.equal(paintHeight, 36);
});

test('archive chips keep label, results and keyboard state aligned across links and resets', async t => {
  const { page } = await site(t, { viewport: phone });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin + '/archive/');
  const cat = page.locator('[data-filter-cat]').nth(1);
  const tag = page.locator('[data-filter-tag]').nth(1);
  const categoryCount = await page.locator('[data-filter-cat]').count() - 1;
  assert.equal(await cat.isVisible(), categoryCount > 1);
  assert.ok(await tag.isVisible());
  const params = new URLSearchParams({
    category: await cat.getAttribute('data-filter-cat'), tag: await tag.getAttribute('data-filter-tag'),
  });
  await page.goto(origin + '/archive/?' + params);
  await page.waitForSelector('#archive-timeline[data-bound=true]', { state: 'attached' });
  assert.ok(await cat.isVisible());
  await expectTargets(page, '.filter-chip');
  for (const button of [cat, tag]) {
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await button.getAttribute('tabindex'), '0');
  }
  const before = await tag.boundingBox();
  await tag.press('Home');
  assert.equal(await page.locator('[data-filter-tag=all]:focus').count(), 1);
  assert.equal(await tag.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Space');
  assert.equal(await tag.getAttribute('aria-pressed'), 'false');
  assert.equal(await cat.getAttribute('aria-pressed'), 'true');
  assert.equal((await tag.boundingBox()).width, before.width);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(await tag.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('.archive-row:visible').evaluateAll(rows =>
    rows.every(row => row.dataset.tags.split(',').includes(document.querySelector('[data-filter-tag].active').dataset.filterTag))));
  await page.fill('#archive-search-input', '__no_such_post__');
  await page.click('#archive-reset-filter-btn');
  assert.equal(await page.locator('.filter-chip[aria-pressed=true][tabindex="0"]').count(), 2);
  assert.equal(await page.locator('#archive-search-input:focus').count(), 1);
  assert.ok(await page.locator('.archive-row:visible').count());
});

test('short moments keep a full like target beside the author and preserve it across filtering', async t => {
  const { page } = await site(t, { viewport: phone, hasTouch: true });
  await page.route('**/api/likes', r => r.fulfill({ json: { persisted: true, count: 7 } }));
  await page.goto(origin + '/moments/');
  await expectTargets(page, '.moment-like-btn, [data-mtag]');
  const card = page.locator('.moment-card[data-tags=""]').first();
  const like = card.locator('.moment-like-btn');
  const body = await card.locator('.md3-prose').boundingBox();
  const button = await like.boundingBox();
  assert.ok(button.y + button.height <= body.y);
  await like.tap();
  await page.waitForFunction(() => document.querySelector('.moment-like-btn[aria-pressed=true] .like-count')?.textContent === '7');
  const filter = page.locator('[data-mtag]').nth(1);
  await filter.tap();
  assert.ok(await card.isHidden());
  const visible = page.locator('.moment-card:visible');
  assert.ok(await visible.count());
  await page.waitForFunction(() => {
    const top = document.querySelector('.moment-card:not(.hidden)');
    return top && getComputedStyle(top).borderTopLeftRadius === '18px';
  });
  await page.tap('[data-mtag=all]');
  assert.equal(await like.getAttribute('aria-pressed'), 'true');
  assert.equal(await like.locator('.like-count').textContent(), '7');
  await page.waitForFunction(() => {
    const next = document.querySelector('.moment-card + .moment-card');
    return next && getComputedStyle(next).borderTopLeftRadius === '4px';
  });
});

test('gallery keeps the caption with the photo and returns focus after zooming', async t => {
  const { page } = await site(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin + '/gallery/');
  const gallery = page.locator('#gallery-grid');
  const photos = gallery.locator('.gallery-item');
  const categories = await photos.evaluateAll(items => new Set(items.map(i => i.dataset.category)).size);
  assert.equal(await page.isVisible('#gallery-cat-filters'), categories > 1);
  const first = photos.first();
  const zoom = first.locator('.gallery-trigger');
  const caption = first.locator('figcaption');
  if (await photos.count() === 1) {
    const image = await zoom.boundingBox();
    assert.ok((await caption.boundingBox()).x >= image.x + image.width - 1);
  }
  await zoom.press('Enter');
  await page.waitForSelector('#gallery-lightbox[data-open=true]');
  assert.equal(await page.textContent('#lightbox-title'), await first.locator('h2').textContent());
  await page.keyboard.press('Escape');
  await page.waitForSelector('#gallery-lightbox[data-open=false]', { state: 'attached' });
  assert.ok(await zoom.evaluate(el => el === document.activeElement));
  await page.setViewportSize(phone);
  const image = await zoom.boundingBox();
  assert.ok((await caption.boundingBox()).y >= image.y + image.height - 1);
  await page.click('#gallery-tab-r1999');
  assert.ok(await gallery.isHidden());
  assert.ok(await page.isVisible('#r1999-toolbar'));
  await page.click('#gallery-tab-general');
  assert.ok(await first.isVisible());
  assert.ok(await page.isHidden('#r1999-toolbar'));
});

test('anime summaries keep progress visible, remember phone choices and recover from empty filters', async t => {
  const { page } = await site(t, { viewport: phone, hasTouch: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin + '/anime/');
  const first = page.locator('.anime-card').first();
  const toggle = first.locator('.anime-toggle');
  const panel = first.locator('.anime-details');
  await toggle.waitFor();
  await expectTargets(page, '#anime-status-tabs button, .anime-toggle, .anime-card a');
  assert.equal(await toggle.getAttribute('aria-controls'), await panel.getAttribute('id'));
  assert.equal(await panel.evaluate(el => el.inert && el.offsetHeight === 0), true);
  const progress = await first.locator('[role=progressbar]').boundingBox();
  assert.ok(progress.y < phone.height / 2);
  await toggle.press('Space');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(await panel.evaluate(el => !el.inert && el.offsetHeight > 0));
  await page.setViewportSize(desktop);
  await toggle.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.anime-details[inert]').count(), 0);
  await page.setViewportSize(phone);
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  const empty = page.locator('#anime-status-tabs button').filter({ hasText: '(0)' });
  if (await empty.count()) {
    await empty.first().tap();
    assert.equal(await page.locator('.anime-card:visible').count(), 0);
    await expectTargets(page, '#anime-reset-status-btn');
    await page.tap('#anime-reset-status-btn');
    assert.ok(await first.isVisible());
    assert.equal(await page.locator('#anime-status-tabs [data-status=all]:focus').count(), 1);
  }
});

test('friends separate the exchange panel on desktop and keep the full copy text on phones', async t => {
  const { page } = await site(t, { hasTouch: true });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { window.copied = text; } } });
  });
  await page.goto(origin + '/friends/');
  const cards = page.locator('.friend-card:visible');
  const info = page.locator('#copy-friend-info-btn');
  const left = await cards.first().boundingBox();
  assert.ok((await info.boundingBox()).x > left.x + left.width);
  await page.locator('[data-fcat]').nth(1).tap();
  assert.equal(Number(await page.textContent('#friends-visible-count')), await cards.count());
  await page.waitForFunction(() => {
    const last = Array.from(document.querySelectorAll('.friend-card:not(.hidden)')).at(-1);
    return last && getComputedStyle(last).borderBottomLeftRadius === '20px';
  });
  await page.setViewportSize({ width: 320, height: phone.height });
  await expectTargets(page, '[data-fcat], #copy-friend-info-btn');
  const last = await cards.last().boundingBox();
  assert.ok((await info.boundingBox()).y > last.y + last.height);
  const snippet = page.locator('main pre');
  assert.ok(await snippet.evaluate(el => el.scrollWidth <= el.clientWidth));
  await info.tap();
  assert.equal(await page.evaluate(() => window.copied), await snippet.textContent());
});

test('search scope selects and labels the results panel on arrow navigation', async t => {
  const { page } = await site(t, { viewport: phone });
  await page.goto(origin + '/');
  await page.keyboard.press('Control+k');
  await page.waitForFunction(() => !document.querySelector('#search-engine-status').textContent.includes('正在加载'));
  await page.locator('#search-scope-all').press('ArrowRight');
  const current = page.locator('#search-scope-chips [aria-selected=true]:focus');
  assert.notEqual(await current.getAttribute('id'), 'search-scope-all');
  assert.equal(await current.getAttribute('id'), await page.getAttribute('#lumina-search-results', 'aria-labelledby'));
  assert.equal(await current.getAttribute('aria-pressed'), null);
  await current.press('Home');
  assert.equal(await page.locator('#search-scope-all:focus').count(), 1);
});

async function openMusicHall(page, count = 3) {
  await page.route('**/api/music/playlist*', route => route.fulfill({ json: {
    ok: true, tracks: Array.from({ length: count }, (_, i) => i + 1).map(id => ({
      id: String(id), title: 'Sample track ' + id, artist: 'Example', album: '', duration: 0,
      cover: '/images/cover-m3.jpg', src: 'https://example.invalid/' + id, lrc: '',
    })),
  } }));
  await page.goto(origin + '/music/');
  await page.waitForSelector('[data-mh-play-idx="1"]');
}

test('desktop music keeps a compact toolbar, centered playback controls and five visible tracks', async t => {
  const { page } = await site(t);
  await openMusicHall(page, 12);
  const size = async selector => page.locator(selector).boundingBox();
  assert.ok((await size('#mh-style-monet')).height <= 32);
  assert.ok((await size('#mh-toggle-trans')).height <= 34);
  await page.click('#music-pill-toggle');
  const card = page.locator('#music-card[data-open=true]');
  await card.waitFor();
  await card.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const panel = await card.boundingBox();
  assert.ok(panel.height < 550);
  assert.equal((await size('#music-collapse-btn')).width, 32);
  assert.equal((await size('#music-play-btn')).width, 48);
  assert.equal((await size('#music-volume-slider')).height, 24);
  assert.equal((await size('#music-hall-link span')).height, 24);
  const left = await size('#music-mute-btn');
  const right = await size('#music-mode-btn');
  assert.ok(left.x - panel.x >= 48 && panel.x + panel.width - right.x - right.width >= 48);
  const list = await size('#music-playlist-rows');
  const fifth = await size('[data-track-index="4"]');
  assert.ok(fifth.y + fifth.height <= list.y + list.height);
  await page.fill('#music-playlist-filter', 'Sample track 12');
  await page.waitForSelector('[data-track-index="11"]');
  assert.equal(await page.locator('[data-track-index]').count(), 1);
});

test('music controls, queue actions and tabs fit narrow phones without losing state', async t => {
  const { page } = await site(t, { viewport: { ...phone, width: 320 } });
  await openMusicHall(page);
  const targets = '#music-hall-root button, #mh-volume-slider, #mh-progress-track, #mh-queue-filter';
  await expectTargets(page, targets);
  await expectCompactRow(page, '#mh-workspace-tabs button', 48);
  const fullscreen = await page.locator('#mh-fullscreen-btn').boundingBox();
  const ambient = await page.locator('#mh-style-ambient').boundingBox();
  assert.ok(Math.abs(fullscreen.y - ambient.y) < 3);
  const trans = page.locator('#mh-toggle-trans');
  const old = await trans.getAttribute('aria-pressed');
  await trans.click();
  await page.waitForSelector('#mh-toggle-trans[aria-pressed="' + (old !== 'true') + '"]');
  await page.locator('#mh-tab-playlists').press('End');
  assert.equal(await page.locator('#mh-tab-prefs:focus').count(), 1);
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#mh-panel-prefs').isVisible(), true);
  assert.equal(await page.locator('#pref-show-trans').isChecked(), old !== 'true');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.click('#music-pill-toggle');
  await page.waitForSelector('#music-card[data-open=true]');
  await page.locator('#music-card').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await expectTargets(page, '#music-card button, #music-progress-track, #music-volume-slider, #music-hall-link');
  await page.click('#music-fullscreen-btn');
  await page.waitForSelector('#music-fullscreen-overlay[data-open=true]');
  await page.click('#fs-tab-queue');
  await page.waitForSelector('[data-fs-play-idx="1"]');
  await expectTargets(page, '#music-fullscreen-overlay button, #fs-progress-track, #fs-volume-slider, #fs-open-hall-btn');
  assert.equal(await page.getAttribute('#fs-tab-queue', 'aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await expectUnlocked(page);
});

test('phone music count jumps to the playlist tab without changing the queue or playback', async t => {
  const { page } = await site(t, { viewport: phone, hasTouch: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openMusicHall(page, 12);
  const jump = page.locator('#mh-library-jump');
  assert.equal(await page.textContent('#mh-library-count'), '12 首');
  assert.ok((await jump.boundingBox()).y < phone.height / 2);
  await page.tap('#mh-tab-prefs');
  await jump.tap();
  await page.waitForSelector('#mh-tab-playlists[aria-selected=true]:focus');
  const tabs = await page.locator('#mh-workspace-tabs').boundingBox();
  assert.ok(tabs.y >= 64 && tabs.y + tabs.height < phone.height - 64);
  assert.ok(await page.isVisible('#mh-panel-playlists'));
  assert.equal(await page.locator('[data-mh-play-idx]').count(), 12);
  assert.equal(await page.textContent('#mh-title'), 'Sample track 1');
  assert.ok(await page.evaluate(() => Array.from(document.querySelectorAll('audio')).every(el => el.paused)));
});

async function mockRssFeed(page) {
  await page.route('**/api/rss-feed*', route => route.fulfill({ json: {
    ok: true, title: 'Example', items: [1, 2].map(n => ({
      title: 'Issue ' + n, link: 'https://example.invalid/' + n, pubDate: '', summary: 'Example', cover: '',
      contentHtml: '<h2>Title</h2>' + '<p>Testing the reading toolbar.</p>'.repeat(40),
    })),
  } }));
}

test('RSS and article actions stay together on desktop and narrow phones', async t => {
  const { page } = await site(t);
  await mockRssFeed(page);
  for (const width of [1440, 390, 320]) {
    const mobile = width < 640;
    await page.setViewportSize({ width, height: 844 });
    await page.goto(origin + '/rss/');
    await page.waitForSelector('[data-bm-idx="0"]');
    await expectCompactRow(page, '#rss-filter-chips button, #rss-mark-all-read-btn', mobile ? 48 : 36);
    await expectCompactRow(page, '#rss-feed-stage article .md3-btn', mobile ? 48 : 40);
    for (const path of ['/rss/read/?issue=0', '/posts/hello-world/']) {
      await page.goto(origin + path);
      await page.waitForSelector('.reader-actions');
      await expectCompactRow(page, '.reader-actions .md3-btn', mobile ? 48 : 36);
      if (mobile) await expectTargets(page, '.reader-actions .md3-btn');
    }
  }
});

test('RSS source details disclose copy and origin without reloading or changing the filter', async t => {
  const { page, requests } = await site(t, { viewport: phone, hasTouch: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { window.copied = text; } } });
  });
  await mockRssFeed(page);
  await page.goto(origin + '/rss/');
  const first = page.locator('#rss-feed-stage article').first();
  await first.waitFor();
  const row = page.locator('[data-feed-source-row]').first();
  const toggle = row.locator('[data-feed-toggle]');
  const copy = row.locator('[data-copy-rss]');
  const panel = page.locator('#' + await toggle.getAttribute('aria-controls'));
  assert.equal(await page.locator('#rss-hub-root a[href="/rss.xml"]').count(), 1);
  assert.ok(await panel.evaluate(el => el.inert && !el.offsetHeight));
  assert.ok(await row.locator('[data-refresh-feed]').isVisible());
  if (await page.locator('[data-feed-source-row]').count() === 1) {
    assert.ok((await first.boundingBox()).y < phone.height * 0.6);
  }
  await page.tap('[data-rss-filter=unread]');
  const fetches = () => requests.filter(path => path === '/api/rss-feed').length;
  const before = fetches();
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(await panel.evaluate(el => !el.inert && el.offsetHeight > 0));
  await expectTargets(page, '[data-feed-source-row] :is(button, a)');
  await copy.tap();
  assert.equal(await page.evaluate(() => window.copied), await copy.getAttribute('data-copy-rss'));
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(await panel.evaluate(el => el.inert));
  assert.equal(await page.getAttribute('[data-rss-filter=unread]', 'aria-pressed'), 'true');
  assert.equal(fetches(), before);
});

test('translated reading actions fit a phone and a narrow column beside the contents list', async t => {
  for (const [lang, shortCopy, fullCopy, saved] of [['en', 'Copy', 'Copy Link', 'Saved'], ['ja', 'コピー', 'リンクをコピー', '保存済み']]) {
    const { page } = await site(t, { viewport: { width: 320, height: 844 }, prefs: { lang }, hasTouch: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockRssFeed(page);
    for (const path of ['/rss/read/?issue=0', '/posts/hello-world/']) {
      await page.setViewportSize({ width: 320, height: 844 });
      await page.goto(origin + path);
      await page.waitForSelector('.reader-actions');
      const actions = '.reader-actions .md3-btn';
      await expectCompactRow(page, actions, 48);
      await expectTargets(page, actions);
      const copy = page.locator('.reader-actions [data-i18n-label="action.copyLink"]');
      assert.equal((await copy.innerText()).trim(), shortCopy);
      assert.equal(await copy.getAttribute('aria-label'), fullCopy);
      await page.locator('[data-typo-toggle]').press('Enter');
      await page.waitForSelector('[data-typo-popover][data-open=true]');
      await expectTargets(page, '[data-typo-popover] button');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-typo-toggle][aria-expanded=false]:focus');
      if (path.startsWith('/rss/')) {
        const save = page.locator('#toggle-rss-bookmark-btn');
        assert.equal(await save.locator('svg:visible').count(), 1);
        await save.tap();
        assert.equal(await save.getAttribute('aria-pressed'), 'true');
        assert.equal((await save.innerText()).trim(), saved);
        assert.equal(await save.locator('svg:visible').count(), 1);
        await expectCompactRow(page, actions, 48);
        await save.tap();
      }
      await page.setViewportSize({ width: 1024, height: 900 });
      await expectCompactRow(page, actions, 48);
    }
  }
});

test('article recommendations never repeat adjacent links or leave an empty heading', async t => {
  const { page } = await site(t);
  await page.goto(origin + '/posts/hello-world/');
  const adjacent = await page.locator('main nav[aria-label="相邻文章"] a').evaluateAll(links => links.map(a => a.href));
  assert.ok(adjacent.length);
  const title = page.locator('[data-i18n="post.related"]');
  const related = await page.locator('main section').filter({ has: title }).locator('a').evaluateAll(links => links.map(a => a.href));
  assert.equal(await title.count(), related.length ? 1 : 0);
  assert.ok(related.every(href => !adjacent.includes(href)));
  assert.ok(await page.isVisible('#post-comments-anchor'));
});

test('project and sponsor actions have one destination per card with full touch targets', async t => {
  const { page } = await site(t, { viewport: phone, hasTouch: true });
  await page.goto(origin + '/projects/');
  await expectTargets(page, 'main article a');
  assert.ok(await page.locator('main article').evaluateAll(cards => cards.every(card => {
    const links = Array.from(card.querySelectorAll('a'), el => el.href);
    return new Set(links).size === links.length;
  })));
  await page.goto(origin + '/sponsor/');
  await expectTargets(page, '#sponsor-method-tabs button, .sponsor-panel a');
  const active = page.locator('.sponsor-panel:visible');
  const action = active.locator('a');
  assert.equal(await action.count(), 1);
  const rect = await action.boundingBox();
  assert.ok(rect.y + rect.height < phone.height - 64);
  for (const button of await page.locator('#sponsor-method-tabs button').all()) {
    await button.tap();
    assert.equal(await active.getAttribute('id'), await button.getAttribute('aria-controls'));
    assert.ok(await active.locator('a').count() <= 1);
    assert.ok(await active.locator('img, a').count() || (await active.innerText()).includes('暂未提供收款码'));
  }
});

test('RSS filters reflect read status, bookmarks and refreshing the current source', async t => {
  const { page } = await site(t, { viewport: phone });
  await mockRssFeed(page);
  await page.goto(origin + '/rss/');
  await page.waitForSelector('[data-bm-idx="0"]');
  await expectTargets(page, '#rss-hub-root button, #rss-hub-root a');
  await page.click('[data-bm-idx="0"]');
  await page.click('[data-rss-filter=bookmarks]');
  await page.waitForSelector('[data-bm-remove]');
  await page.click('#rss-refresh-btn');
  await page.waitForSelector('[data-rss-filter=all][aria-pressed=true]');
  await page.waitForSelector('[data-bm-idx="0"]');
  await page.click('#rss-mark-all-read-btn');
  await page.click('[data-rss-filter=unread]');
  await page.click('[data-rss-filter-jump=all]');
  assert.equal(await page.locator('[data-rss-filter=all][aria-pressed=true]:focus').count(), 1);
  await page.goto(origin + '/rss/read/?issue=0');
  await page.waitForSelector('#rss-read-title:text("Issue 1")');
  await page.evaluate(() => window.scrollTo({ top: 560, behavior: 'instant' }));
  await page.waitForSelector('#reader-floating-toolbar[data-visible=true]');
  await expectTargets(page, '#rss-read-root .md3-btn, #reader-floating-toolbar .md3-icon-btn');
  await page.click('#reader-immersive-btn');
  assert.equal(await page.locator('#exit-immersive-fab').isVisible(), false);
  const reader = await page.locator('#reader-floating-toolbar').boundingBox();
  const music = await page.locator('#music-pill-toggle').boundingBox();
  assert.ok(reader.x + reader.width < music.x);
  await page.click('#reader-immersive-btn');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
});

test('home links and calendar dates stay clickable beside both desktop FABs', async t => {
  const { page } = await site(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [1280, 1440, 1536, 1600, 1024]) {
    await page.setViewportSize({ ...desktop, width });
    await page.goto(origin + '/');
    await page.waitForSelector('[data-cal-key]');
    const rail = await page.locator('.layout-shell').boundingBox();
    const music = await page.locator('#music-pill-toggle').boundingBox();
    const back = await page.locator('#back-to-top-fab').boundingBox();
    assert.ok(rail.x + rail.width <= Math.min(music.x, back.x) - 12, 'FAB clearance at ' + width);
    if (width >= 1600) assert.equal(rail.x, width - rail.x - rail.width);

    const target = width === 1024
      ? page.locator('#home-post-feed a:has([data-i18n="action.readMore"])').last()
      : page.locator('[data-cal-key]').first();
    await target.evaluate((el, y) => {
      const box = el.getBoundingClientRect();
      window.scrollBy({ top: box.y + box.height / 2 - y, behavior: 'instant' });
    }, music.y + music.height / 2);
    await frames(page);
    const box = await target.boundingBox();
    // A raw click must reach the target, without Playwright scrolling it clear.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    if (width === 1024) {
      await page.waitForURL('**/posts/**');
    } else {
      assert.ok(await page.locator('.cal-selected-list a').first().isVisible());
      assert.equal(await page.locator('#music-pill-toggle').getAttribute('aria-expanded'), 'false');
    }
  }
});

test('short home feeds keep the three supporting widgets together on compact laptops', async t => {
  const { page } = await site(t);
  await page.goto(origin + '/');
  await page.waitForSelector('[data-cal-key]');
  for (const width of [1024, 1180, 1279]) {
    await page.setViewportSize({ ...desktop, width });
    const row = await page.locator('.sidebar-right-col').boundingBox();
    const left = await page.locator('.sidebar-left-col').boundingBox();
    const main = await page.locator('.layout-main-col').boundingBox();
    assert.equal(row.y - Math.max(left.y + left.height, main.y + main.height), 24);
    assert.equal(row.x, left.x);
    assert.equal(row.x + row.width, main.x + main.width);
    const tops = await page.locator('.sidebar-right-col > *').evaluateAll(nodes => nodes.map(n => n.offsetTop));
    assert.equal(new Set(tops).size, 1);
    await expectCompactRow(page, '#site-footer nav a', 48);
  }
});

test('translated navigation leaves room for the brand, captions and menu labels', async t => {
  for (const lang of ['en', 'ja']) {
    const { page } = await site(t, { prefs: { lang } });
    await page.goto(origin + '/archive/');
    await page.waitForSelector('html[lang="' + lang + '"]');
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1024, 1100, 1136, 1280]) {
      await page.setViewportSize({ ...desktop, width });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      const clipped = await page.locator('#site-brand .truncate, #site-brand .brand-caption, .nav-pill, .nav-pill [data-i18n]')
        .evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1 ||
          el.matches('span') && el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) + 1).map(el => el.innerText));
      assert.deepEqual(clipped, [], lang + ' at ' + width);
    }
    await page.setViewportSize({ ...phone, width: 320 });
    const labels = await page.locator('.m3e-mnav-item').evaluateAll(items => items.map(item => {
      const label = [...item.querySelectorAll('.m3e-mnav-label')].find(el => el.offsetWidth > 1);
      return label.offsetWidth <= item.clientWidth + 1;
    }));
    assert.ok(labels.length && labels.every(Boolean), lang + ' mobile navigation');
  }
});

test('mobile footer links fit one row and clear the bottom navigation', async t => {
  const { page } = await site(t, { viewport: phone, hasTouch: true, prefs: { lang: 'ja' } });
  await page.goto(origin + '/archive/');
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  for (const [width, bottom] of [[320, 0], [390, 34], [768, 0]]) {
    await page.setViewportSize({ ...phone, width });
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom } });
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    await frames(page);
    await expectCompactRow(page, '#site-footer nav a', 48);
    await expectTargets(page, '#site-footer nav a, #site-topbar .topbar-actions button');
    const links = await page.locator('#site-footer nav').boundingBox();
    const bar = await page.locator('#m3-mobile-nav-bar').boundingBox();
    const gap = bar.y - links.y - links.height;
    assert.equal(bar.height, 64 + bottom);
    assert.ok(Math.abs(gap - (width < 640 ? 28 : 40)) < 1, 'footer gap at ' + width + ': ' + gap);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  }
});

test('mobile music and back-to-top share the bars and leave scrolled content clear', async t => {
  const { page } = await site(t, { viewport: phone, prefs: { mode: 'dark' } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/status', r => r.fulfill({ json: overview }));
  await page.route('**/api/status/health*', r => r.fulfill({ json: history }));
  await page.goto(origin + '/status/');
  await page.waitForSelector('#status-overview');
  assert.equal(await page.locator('#mobile-back-to-top').isVisible(), false);
  assert.equal(await page.locator('#back-to-top-fab').evaluate(b => b.inert), true);
  await page.locator('#status-health-card').scrollIntoViewIfNeeded();
  await page.waitForSelector('#status-kpi-sleep');
  await page.click('#status-health-toggle');
  await page.waitForSelector('.heat-cell');
  for (const width of [320, 390, 600, 1023]) {
    await page.setViewportSize({ ...phone, width });
    await page.evaluate(() => window.scrollTo({ top: 560, behavior: 'instant' }));
    const top = page.locator('#mobile-back-to-top');
    await top.waitFor();
    await expectTargets(page, '.m3e-mnav-item, #mobile-back-to-top');
    const music = await page.locator('#music-pill-toggle').boundingBox();
    const more = await page.locator('#mobile-nav-more-btn').boundingBox();
    assert.ok(more.x + more.width <= music.x && music.y >= phone.height - 64);
    assert.ok((await top.boundingBox()).y < 64);
    assert.equal(await page.locator('#back-to-top-fab').isVisible(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  }
  await page.setViewportSize(phone);
  await page.click('#music-pill-toggle');
  await page.waitForSelector('#music-card[data-open=true]');
  await page.waitForSelector('#m3-mobile-nav-bar[inert]', { state: 'attached' });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#m3-mobile-nav-bar:not([inert])');
  await page.click('#mobile-back-to-top');
  await page.waitForFunction(() => scrollY === 0);
  assert.equal(await page.locator('#site-brand:focus').count(), 1);
  await page.setViewportSize(desktop);
  await page.evaluate(() => window.scrollTo({ top: 560, behavior: 'instant' }));
  await page.waitForSelector('#back-to-top-fab:not([inert])');
  assert.equal(await page.locator('#mobile-back-to-top').isVisible(), false);
});
