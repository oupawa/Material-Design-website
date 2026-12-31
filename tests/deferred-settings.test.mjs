import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { extractSettings } from '../scripts/deferred-settings.mjs';

const panel = '<div id="settings-sheet-backdrop"><span>外观</span></div>';
const template = `<template id="settings-sheet-template" data-astro-cid-demo>${panel}</template>`;

test('settings are shared across pages, integrity checked and invalidated by content', () => {
  const result = extractSettings(`<main>one</main>${template}<footer>two</footer>`);
  const second = extractSettings(`<p>other</p>${template}`);
  assert.equal(result.name, second.name);
  assert.match(result.name, /^settings-[a-f0-9]{20}\.json$/);
  assert.notEqual(result.name, extractSettings(template.replace('外观', '主题')).name);
  assert.equal(JSON.parse(result.json), panel);
  const digest = createHash('sha256').update(result.json).digest('base64');
  assert.equal(
    result.html,
    `<main>one</main><template id="settings-sheet-template" data-astro-cid-demo data-src="/_astro/${result.name}" data-integrity="sha256-${digest}"></template><footer>two</footer>`
  );
});

test('unrelated pages are untouched and ambiguous or active templates fail the build', () => {
  assert.equal(extractSettings('<template id="other">ok</template>'), null);
  for (const html of [
    template + template,
    template.replace('</template>', ''),
    template.replace(panel, ''),
    template.replace('外观', '<script>oops</script>'),
    template.replace('外观', '<template></template>'),
  ]) {
    assert.throws(() => extractSettings(html), /single static/);
  }
});
