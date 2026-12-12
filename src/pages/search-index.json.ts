import type { APIRoute } from 'astro';
import { formatDate, getPublishedMoments, getPublishedPosts } from '../utils/posts';

export const GET: APIRoute = async () => {
  const [posts, moments] = await Promise.all([getPublishedPosts(), getPublishedMoments()]);

  const items = [
    ...posts.map((p) => ({
      title: p.entry.data.title,
      url: `/posts/${p.slug}`,
      excerpt: p.entry.data.description,
      category: p.entry.data.category,
      tags: p.entry.data.tags,
      date: formatDate(p.entry.data.pubDate),
      body: p.entry.data.encrypted ? '' : (p.entry.body || '').slice(0, 600),
    })),
    ...moments.map((m) => ({
      title: `动态 · ${formatDate(m.data.pubDate)}`,
      url: '/moments',
      excerpt: (m.body || '').trim().slice(0, 140),
      category: '动态瞬间',
      tags: m.data.tags,
      date: formatDate(m.data.pubDate),
      body: m.body || '',
    })),
  ];

  return new Response(JSON.stringify(items), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
