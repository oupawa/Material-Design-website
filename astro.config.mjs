import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { isPageEnabled, siteConfig } from './src/config/siteConfig.ts';
import { deferredSettings } from './scripts/deferred-settings.mjs';

export default defineConfig({
  site: siteConfig.url,
  output: 'static',
  trailingSlash: 'ignore',
  compressHTML: true,
  prefetch: {
    prefetchAll: false,
  },
  integrations: [
    mdx(),
    deferredSettings(),
    sitemap({
      filter: (page) =>
        isPageEnabled(new URL(page).pathname) &&
        !page.endsWith('/admin/') &&
        !page.endsWith('/admin') &&
        !page.endsWith('/verify/') &&
        !page.endsWith('/verify') &&
        !page.endsWith('/rss/read/') &&
        !page.endsWith('/rss/read'),
    }),
  ],
  markdown: {
    processor: unified({
      remarkPlugins: [remarkMath],
      rehypePlugins: [rehypeKatex],
    }),
    shikiConfig: {
      themes: {
        light: 'github-light',
        dark: 'github-dark-dimmed',
      },
      wrap: true,
    },
  },
  vite: {
    plugins: [tailwindcss()],
    build: {
      chunkSizeWarningLimit: 1200,
    },
  },
});
