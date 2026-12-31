import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPageEnabled, siteConfig } from '../src/config/siteConfig.ts';
import { createSearchSources, filterSearchItems } from '../src/utils/searchSources.ts';

test('hidden sections include deep links but never hide similarly named pages or the site feed', () => {
  for (const key of ['moments', 'gallery', 'anime', 'projects', 'friends', 'sponsor', 'rss']) {
    const features = { ...siteConfig.features, [key]: false };
    for (const suffix of ['', '/', '#section', '?filter=test', '/read/?feed=one']) {
      assert.equal(isPageEnabled('/' + key + suffix, features), false, key + suffix);
    }
    for (const path of ['/', '/archive', '/rss.xml', '/' + key + '-notes', '/posts/' + key]) {
      assert.equal(isPageEnabled(path, features), true, path);
    }
  }
});

test('a failed pair of indexes can be retried, a successful empty index stays available', async () => {
  const attempts = [];
  let jsonLoads = 0;
  const engine = {};
  const sources = createSearchSources(async (attempt) => {
    attempts.push(attempt);
    if (attempt === 0) throw new Error('offline');
    return engine;
  }, async () => {
    if (++jsonLoads === 1) throw new Error('offline');
    return [];
  });
  const first = sources.load();
  assert.equal(sources.load(), first);
  await first;
  assert.equal(sources.items, null);
  assert.equal(sources.fullText, null);
  assert.equal(sources.loading, null);
  await sources.load();
  await sources.load();
  assert.deepEqual(sources.items, []);
  assert.equal(sources.fullText, engine);
  assert.deepEqual(attempts, [0, 1]);
  assert.equal(jsonLoads, 2);
});

test('retry preserves a healthy source and discards a failed Pagefind instance', async () => {
  let destroyed = 0;
  let loads = 0;
  let jsonLoads = 0;
  const sources = createSearchSources(async () => {
    loads++;
    return { destroy: async () => { destroyed++; } };
  }, async () => {
    if (++jsonLoads === 1) throw new Error('JSON unavailable');
    return [{ title: 'Hello' }];
  });
  await sources.load();
  assert.ok(sources.fullText);
  assert.equal(sources.items, null);
  await sources.load();
  assert.equal(loads, 1);
  sources.discardFullText();
  assert.equal(sources.fullText, null);
  assert.equal(destroyed, 1);
  assert.equal(sources.items[0].title, 'Hello');
  await sources.load();
  assert.equal(loads, 2);
  assert.equal(jsonLoads, 2);
});

test('fallback search respects scope, tags, category and cached RSS text', () => {
  const article = { type: 'post', title: 'Hello', tags: ['Astro'], category: '随笔' };
  const issue = { type: 'rss', title: '一周', tags: [], body: 'Astro news' };
  const items = [article, issue];
  assert.deepEqual(filterSearchItems(items, 'ASTRO', 'all'), items);
  assert.deepEqual(filterSearchItems(items, 'astro', 'rss'), [issue]);
  assert.deepEqual(filterSearchItems(items, '随笔', 'all'), [article]);
  assert.deepEqual(filterSearchItems(items, 'news', 'post'), []);
});
