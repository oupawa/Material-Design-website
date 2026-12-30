import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import ts from 'typescript';

test('the PR preview can create rooms and count likes without production storage', async t => {
  const { config, error } = ts.readConfigFile('wrangler.jsonc', ts.sys.readFile);
  assert.ifError(error);
  const preview = config.previews;
  assert.ok(preview, 'Workers Builds requires a previews block');
  assert.notEqual(config.vars?.WORKER_PREVIEW, 'true');
  for (const [kind, field] of [['kv_namespaces', 'id'], ['r2_buckets', 'bucket_name']]) {
    const production = new Set(config[kind].map(binding => binding[field]));
    for (const binding of preview[kind] ?? []) assert.ok(!production.has(binding[field]));
  }

  const bundle = await build({
    entryPoints: [config.main], bundle: true, format: 'esm', external: ['cloudflare:workers'], write: false,
  });
  const env = {};
  const exports = {};
  for (const [key, value] of Object.entries(preview.vars)) env[key] = { type: 'text', value };
  for (const binding of preview.durable_objects.bindings) {
    assert.equal(binding.script_name, undefined, 'preview objects must belong to this Worker');
    exports[binding.class_name] = { type: 'durable-object', storage: 'sqlite' };
    env[binding.name] = { type: 'durable-object', worker: 'preview', exportName: binding.class_name };
  }
  const mf = new Miniflare({
    cf: false, enableDevRegistry: false, logRequests: false,
    workers: [{ config: {
      name: 'preview', compatibilityDate: config.compatibility_date, exports, env,
      manifest: {
        mainModule: 'worker.mjs',
        modules: { 'worker.mjs': { type: 'esm', contents: bundle.outputFiles[0].text } },
      },
    } }],
  });
  t.after(() => mf.dispose());

  const origin = 'https://preview.invalid';
  const request = async (path, body) => {
    const res = await mf.dispatchFetch(origin + path, {
      method: body ? 'POST' : 'GET', headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('X-Robots-Tag') ?? '', /noindex/);
    return res.json();
  };
  const counts = async () => (await request('/api/likes?ids=sample')).counts.sample;
  assert.equal(await counts(), 0);
  await request('/api/likes', { id: 'sample', action: 'like' });
  assert.equal(await counts(), 1);
  const room = await request('/api/music/room', { action: 'create', peerId: 'preview' });
  assert.equal(room.backend, 'do');
  assert.ok(room.room.code);
});
