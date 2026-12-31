import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { parse } from 'yaml';
import { KV_PLACEHOLDER } from '../src/utils/postPolicy.ts';

const origin = 'https://local.invalid';
const files = new Map();
let mf, cookie, bucket, kv;
let revision = 0;
let rejectCommit = false;

async function mockGitHub(request) {
  const url = new URL(request.url);
  const path = url.pathname.split('/contents/')[1];
  if (url.hostname !== 'api.github.com' || !path) throw new Error('Unexpected request');
  const current = files.get(path);
  if (request.method === 'GET') return current ? Response.json(current) : new Response(null, { status: 404 });
  const input = await request.json();
  if (rejectCommit || current?.sha !== input.sha) return new Response(null, { status: 409 });
  if (request.method === 'DELETE') {
    files.delete(path);
    return Response.json({});
  }
  const file = { path, content: input.content, sha: String(++revision) };
  files.set(path, file);
  return Response.json({ content: file });
}

function call(path, body, headers = {}, method = body ? 'POST' : 'GET') {
  return mf.dispatchFetch(origin + path, {
    method, headers: { origin, cookie: cookie || '', 'Content-Type': 'application/json', ...headers },
    body: body instanceof Uint8Array ? body : JSON.stringify(body),
  });
}

before(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import worker from './src/worker.ts';
        export { MusicRoomDO, MomentLikesDO } from './src/worker.ts';
        export default {
          fetch(request, env, ctx) {
            const failure = request.headers.get('x-test-failure');
            if (failure) {
              const kv = env.SITE_KV;
              const faulty = {
                get: key => kv.get(key),
                put: (key, value) => kv.put(key, value),
                delete: key => kv.delete(key),
                [failure]: async () => { throw new Error('offline'); }
              };
              env = { ...env, SITE_KV: faulty };
            }
            return worker.fetch(request, env, ctx);
          }
        };
      `,
    },
    bundle: true, format: 'esm', external: ['cloudflare:workers'], write: false,
  });
  mf = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    logRequests: false,
    workers: [{
      config: {
        name: 'fixture',
        compatibilityDate: '2026-01-01',
        exports: { MomentLikesDO: { type: 'durable-object', storage: 'sqlite' } },
        manifest: {
          mainModule: 'worker.mjs',
          modules: { 'worker.mjs': { type: 'esm', contents: bundle.outputFiles[0].text } },
        },
        env: {
          ADMIN_PASSWORD: { type: 'text', value: 'test-only' },
          GITHUB_TOKEN: { type: 'text', value: 'fake' },
          GITHUB_REPO: { type: 'text', value: 'fixture/site' },
          SITE_KV: { type: 'kv', id: 'fixture' },
          MODEL_R2: { type: 'r2', name: 'fixture' },
          MOMENT_LIKES_DO: { type: 'durable-object', worker: 'fixture', exportName: 'MomentLikesDO' },
        },
      },
      dev: { outboundService: { type: 'fetcher', handler: mockGitHub } },
    }],
  });
  const login = await call('/api/admin/login', { password: 'test-only' });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
  bucket = await mf.getR2Bucket('MODEL_R2');
  kv = await mf.getKVNamespace('SITE_KV');
});

after(async () => mf?.dispose());

const post = {
  kind: 'post', title: 'Test', slug: 'sample', body: 'Sample private body',
  encrypted: true, storage: 'kv', password: 'test-password',
};
const publish = (body, headers) => call('/api/admin/publish', body, headers);
const postPath = 'src/content/posts/sample.md';
const read = () => call('/api/admin/file?path=' + encodeURIComponent(postPath));

test('failed KV writes leave GitHub untouched and the same publish can be retried', async () => {
  assert.equal((await publish(post, { 'x-test-failure': 'put' })).status, 502);
  assert.equal(files.has(postPath), false);
  const response = await publish(post);
  assert.equal(response.status, 200, await response.text());
  const { content, sha } = files.get(postPath);
  const raw = Buffer.from(content, 'base64').toString();
  assert.equal(raw.includes(post.body), false);
  assert.equal(raw.includes(post.password), false);
  const { privateRevision } = parse(raw.split('---')[1]);
  assert.match(privateRevision, /^[a-f0-9]{32}$/);
  const unlock = await call('/api/posts/unlock', { slug: post.slug, revision: privateRevision, password: post.password });
  assert.equal(unlock.status, 200);
  assert.match((await unlock.json()).html, /Sample private body/);
  const edit = { ...post, body: 'Edited body', existingPath: postPath, sha, password: '' };
  assert.equal((await publish({ ...edit, body: KV_PLACEHOLDER })).status, 422);
  assert.equal((await publish({ ...edit, encrypted: false })).status, 409);
  assert.equal((await publish(edit, { 'x-test-failure': 'get' })).status, 503);
  rejectCommit = true;
  try {
    assert.equal((await publish(edit)).status, 409);
    assert.equal((await (await read()).json()).privateBody, post.body);
  } finally {
    rejectCommit = false;
  }
  assert.equal((await publish(edit)).status, 200);
  assert.equal((await (await read()).json()).privateBody, edit.body);
  const oldPage = await call('/api/posts/unlock', { slug: post.slug, revision: privateRevision, password: post.password });
  assert.equal(oldPage.status, 200);
  assert.match((await oldPage.json()).html, /Edited body/);
  assert.equal((await publish(edit)).status, 409);
});

test('legacy KV edits migrate on save, rotate the password and retire the old key on a public edit', async () => {
  const slug = 'legacy';
  const path = `src/content/posts/${slug}.md`;
  const key = `private_post_v1:${slug}`;
  const raw = "---\nencrypted: true\nencryptedStorage: kv\n---\n" + KV_PLACEHOLDER;
  files.set(path, { content: Buffer.from(raw).toString('base64'), sha: 'legacy' });
  const route = '/api/admin/file?path=' + encodeURIComponent(path);
  assert.equal((await publish({ ...post, slug: 'seed' })).status, 200);
  const sample = Buffer.from(files.get('src/content/posts/seed.md').content, 'base64').toString();
  const latest = parse(sample.split('---')[1]).privateRevision;
  const record = JSON.parse(await kv.get(`private_post_v2:seed:${latest}`));
  await kv.put(key, JSON.stringify({ ...record, slug }));
  assert.equal((await (await call(route)).json()).privateBody, record.bodyMarkdown);
  const unlock = password => call('/api/posts/unlock', { slug, password });
  assert.equal((await unlock(post.password)).status, 200);
  const next = { ...post, slug, existingPath: path, sha: 'legacy', password: 'new-password' };
  assert.equal((await publish(next)).status, 200);
  assert.equal((await unlock(post.password)).status, 403);
  assert.equal((await unlock(next.password)).status, 200);
  const pointer = JSON.parse(await kv.get(key));
  assert.deepEqual(Object.keys(pointer), ['nextRevision']);
  const publicEdit = { ...next, sha: files.get(path).sha, encrypted: false, confirmPublic: true, body: 'Now public' };
  assert.equal((await publish(publicEdit)).status, 200);
  assert.equal(await kv.get(`private_post_v2:${slug}:${pointer.nextRevision}`), null);
  assert.equal((await unlock(next.password)).status, 404);
});

test('missing, unreadable and corrupt legacy bodies never fall back to a placeholder', async () => {
  const path = 'src/content/posts/old.md';
  const raw = "---\nencrypted: true\nencryptedStorage: 'kv'\n---\n" + KV_PLACEHOLDER;
  files.set(path, { content: Buffer.from(raw).toString('base64'), sha: 'old' });
  const route = '/api/admin/file?path=' + encodeURIComponent(path);
  assert.equal((await call(route)).status, 409);
  assert.equal((await call(route, undefined, { 'x-test-failure': 'get' })).status, 503);
  await kv.put('private_post_v1:old', 'not JSON');
  assert.equal((await call(route)).status, 422);
  assert.equal((await publish({ ...post, existingPath: path, sha: 'old' })).status, 422);
});

test('password length is enforced before publishing', async () => {
  const slug = 'boundary';
  const password = 'x'.repeat(128);
  assert.equal((await publish({ ...post, slug, password: password + 'x' })).status, 400);
  assert.equal((await publish({ ...post, slug, password })).status, 200);
  const file = files.get('src/content/posts/boundary.md');
  const raw = Buffer.from(file.content, 'base64').toString();
  const { privateRevision: revision } = parse(raw.split('---')[1]);
  assert.equal((await call('/api/posts/unlock', { slug, revision, password })).status, 200);
});

test('model discovery skips staged uploads and preserves encoded filenames', async () => {
  const staged = 'mmd/v-test/staged.pmx';
  const manual = 'mmd/中文 50%/sample.pmd';
  const status = async () => {
    const response = await call('/api/model-asset/status');
    assert.equal(response.status, 200);
    return response.json();
  };
  try {
    await bucket.put(staged, 'fixture');
    assert.equal((await status()).available, false);
    await bucket.put(manual, 'fixture');
    const discovered = await status();
    assert.equal(discovered.available, true);
    assert.equal(discovered.modelName, 'sample');
    assert.equal(discovered.modelUrl, '/api/model-asset/mmd/' + encodeURIComponent('中文 50%') + '/sample.pmd');
  } finally {
    await bucket.delete([staged, manual]);
  }
});

test('R2 accepts known and unknown lengths, and rejects empty uploads', async () => {
  const upload = (key, data, headers = {}) => call(
    '/api/admin/model/file?key=' + encodeURIComponent(key), data, headers, 'PUT'
  );
  const data = new Uint8Array([1, 2, 3, 4]);
  for (const [key, headers] of [['mmd/v-abc/a.pmx', { 'Content-Length': '4' }], ['mmd/v-abc/a.png', {}]]) {
    const res = await upload(key, data, headers);
    assert.equal(res.status, 200, await res.text());
    assert.deepEqual(new Uint8Array(await (await bucket.get(key)).arrayBuffer()), data);
  }
  assert.equal((await upload('mmd/v-abc/empty.pmx', new Uint8Array())).status, 400);
  assert.equal(await bucket.head('mmd/v-abc/empty.pmx'), null);
});

test('model cleanup only removes the selected manifest version', async () => {
  const preserved = ['manual.pmx', 'images/other.png', 'mmd/manual.webp', 'mmd/v-xyz/untouched.jpg', 'mmd/v-new/upload.png'];
  for (const key of preserved) await bucket.put(key, 'test');
  const clear = (query = '', keys) => call('/api/admin/model' + query, keys && { keys }, {}, 'DELETE');
  assert.equal((await clear()).status, 409);
  const activate = (entryKey, keys) => call('/api/admin/model/manifest', {
    entryKey, files: keys.map(key => ({ key, size: 4 })),
  });
  const old = 'mmd/v-first/model.pmx';
  const current = 'mmd/v-xyz/model.pmx';
  await bucket.put(old, 'test');
  await bucket.put(current, 'test');
  assert.equal((await activate(old, [old])).status, 200);
  assert.equal((await activate(current, [current, old])).status, 400);
  assert.equal((await activate(current, [current])).status, 200);
  assert.equal(await bucket.head(old), null);
  assert.equal((await clear('?prefix=mmd/v-xyz/', [current])).status, 409);
  assert.equal((await clear('?prefix=', preserved)).status, 400);
  assert.equal((await clear('?entryKey=' + old)).status, 409);
  assert.equal((await clear('?entryKey=' + current)).status, 200);
  assert.equal(await bucket.head(current), null);
  for (const key of preserved) assert.ok(await bucket.head(key), key);
});

test('concurrent likes preserve the KV baseline, deduplicate retries and support unlike', async () => {
  const id = 'moment-01';
  await kv.put('moment_like_v1:' + id, '37');
  const change = async (action, operation = crypto.randomUUID()) => {
    const res = await call('/api/likes', { id, action, operation });
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    return data.count;
  };
  const counts = await Promise.all(Array.from({ length: 8 }, () => change('like')));
  assert.deepEqual(counts.sort((a, b) => a - b), [38, 39, 40, 41, 42, 43, 44, 45]);
  const operation = crypto.randomUUID();
  assert.equal(await change('unlike', operation), 44);
  assert.equal(await change('unlike', operation), 44);
  const read = await call('/api/likes?ids=moment-01,other');
  assert.deepEqual((await read.json()).counts, { [id]: 44, other: 0 });
  assert.equal(await kv.get('moment_like_v1:' + id), '37');
});
