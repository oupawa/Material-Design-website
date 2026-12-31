import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const origin = 'https://example.org';
const entry = '/pagefind/pagefind-entry.json';
const script = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

function makeWorker() {
  const stores = new Map();
  const events = {};
  const key = (req) => new URL(req.url ?? req, origin).href;
  const cache = {
    keys: async () => Array.from(stores.keys(), (url) => new Request(url)),
    match: async (req) => stores.get(key(req))?.clone(),
    put: async (req, res) => stores.set(key(req), res),
    delete: async (req) => stores.delete(key(req)),
  };
  const context = {
    URL, Response,
    self: {
      location: { origin },
      clients: { claim() {} },
      addEventListener(name, callback) { events[name] = callback; },
    },
    caches: { keys: async () => [], open: async () => cache },
  };
  runInNewContext(script, context);
  return {
    cache,
    async activate() {
      let done;
      events.activate({ waitUntil(promise) { done = promise; } });
      return done;
    },
    async request(path, fetch) {
      context.fetch = fetch;
      let result;
      events.fetch({
        request: new Request(origin + path),
        respondWith(promise) { result = promise; },
        waitUntil() {},
      });
      return result;
    },
  };
}

function response(value, headers) {
  const result = new Response(value, { headers });
  // Node's synthetic default response is not a browser same-origin response.
  Object.defineProperty(result, 'type', { value: 'basic' });
  return result;
}

const offline = async () => { throw new TypeError('offline'); };

test('timestamped Pagefind requests go to the network but share the latest offline copy', async () => {
  const worker = makeWorker();
  for (let i = 0; i < 4; i++) {
    const path = entry + '?ts=' + i;
    const result = await worker.request(path, async (req) => response(req.url));
    assert.equal(await result.text(), origin + path);
  }
  assert.equal((await worker.cache.keys()).length, 1);
  const saved = await worker.request(entry + '?ts=5', offline);
  assert.equal(await saved.text(), origin + entry + '?ts=3');
});

test('activation consolidates legacy entries without evicting articles or hashed shards', async () => {
  const worker = makeWorker();
  await worker.cache.put('/posts/one/', response('article'));
  await worker.cache.put('/pagefind/index/one.pf_index', response('chunk'));
  await worker.cache.put(entry + '?ts=1', response('old'));
  await worker.cache.put(entry + '?ts=2', response('current'));
  await worker.activate();
  assert.equal((await worker.cache.keys()).length, 3);
  assert.equal(await (await worker.cache.match('/posts/one/')).text(), 'article');
  assert.equal(await (await worker.cache.match('/pagefind/index/one.pf_index')).text(), 'chunk');
  assert.equal(await (await worker.cache.match(entry)).text(), 'current');
});

test('gate pages, private answers and server failures never replace the offline index', async () => {
  const worker = makeWorker();
  const path = '/search-index.json';
  await worker.request(path, async () => response('valid'));
  for (const headers of [{ 'X-Sonetto-Gate': 'turnstile' }, { 'Cache-Control': 'private, no-store' }]) {
    await worker.request(path, async () => response('private', headers));
  }
  const unavailable = await worker.request(path, async () => new Response(null, { status: 503 }));
  assert.equal(unavailable.status, 503);
  assert.equal(await (await worker.request(path, offline)).text(), 'valid');
});
