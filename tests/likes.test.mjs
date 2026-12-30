import { test } from 'node:test';
import assert from 'node:assert/strict';
import { likeBatches, toggleMomentLike } from '../src/utils/momentLikes.ts';

test('page hydration includes the 61st moment and all later pages', () => {
  const ids = Array.from({ length: 121 }, (_, i) => String(i));
  const pages = [...likeBatches(ids)];
  assert.deepEqual(pages.map(page => page.length), [60, 60, 1]);
  assert.deepEqual(pages.flat(), ids);
});

test('failed requests restore the button and retry with the same operation until acknowledged', async t => {
  const operations = [];
  const responses = [new Response(null, { status: 503 }), Response.json({ persisted: false }),
    Response.json({ persisted: true, count: 7 }), Response.json({ persisted: true, count: 6 })];
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    operations.push(JSON.parse(opts.body).operation);
    return responses.shift();
  });
  const state = { liked: false, count: 6, pending: false, saved: false };
  const toggle = () => toggleMomentLike(state, 'example', () => {}, new AbortController().signal);
  for (let i = 0; i < 2; i++) {
    assert.equal(await toggle(), false);
    assert.deepEqual([state.liked, state.count, state.pending], [false, 6, false]);
  }
  assert.equal(await toggle(), true);
  assert.deepEqual([state.liked, state.count, state.pending], [true, 7, false]);
  assert.equal(await toggle(), true);
  assert.deepEqual([state.liked, state.count, state.pending], [false, 6, false]);
  assert.equal(operations[0], operations[2]);
  assert.notEqual(operations[2], operations[3]);
});
