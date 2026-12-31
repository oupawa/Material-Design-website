import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Only extract our own inert, script-free template. Astro has already rendered
// its icons and scoped styles. The dev server uses the inline template directly.
const marker = '<template id="settings-sheet-template"';
const closing = '</template>';

export function extractSettings(html) {
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const body = html.indexOf('>', start);
  const end = html.indexOf(closing, body);
  const markup = html.slice(body + 1, end);
  if (
    body < 0 || end < 0 || html.indexOf(marker, start + 1) >= 0 ||
    !markup.includes('id="settings-sheet-backdrop"') || /<(script|template)\b/i.test(markup)
  ) {
    throw new Error('Expected a single static appearance settings template');
  }

  const json = JSON.stringify(markup);
  const hash = createHash('sha256').update(json).digest();
  const name = `settings-${hash.toString('hex').slice(0, 20)}.json`;
  const integrity = 'sha256-' + hash.toString('base64');
  return {
    name,
    json,
    html: html.slice(0, body) + ` data-src="/_astro/${name}" data-integrity="${integrity}">` + html.slice(end),
  };
}

export function deferredSettings() {
  return {
    name: 'sonetto:deferred-settings',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const output = fileURLToPath(dir);
        const assets = join(output, '_astro');
        const emitted = new Set();
        let pages = 0;
        for (const file of await readdir(output, { recursive: true })) {
          if (!file.endsWith('.html')) continue;
          const path = join(output, file);
          const result = extractSettings(await readFile(path, 'utf8'));
          if (!result) continue;
          if (!emitted.has(result.name)) {
            await mkdir(assets, { recursive: true });
            await writeFile(join(assets, result.name), result.json);
            emitted.add(result.name);
          }
          await writeFile(path, result.html);
          pages++;
        }
        if (!pages) throw new Error('No appearance settings template found in the static build');
        logger.info(`Deferred settings on ${pages} pages using ${emitted.size} shared asset(s)`);
      },
    },
  };
}
