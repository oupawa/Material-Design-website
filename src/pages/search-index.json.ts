import type { APIRoute } from 'astro';
import { formatDate, getPublishedMoments, getPublishedPosts } from '../utils/posts';
import { animeConfig, friendsConfig, galleryConfig, isPageEnabled, musicConfig, projectsConfig, rssConfig, siteConfig } from '../config';

export const GET: APIRoute = async () => {
  if (!siteConfig.features.search) return Response.json([]);
  const [posts, moments] = await Promise.all([getPublishedPosts(), getPublishedMoments()]);

  const items = [
    ...posts.map((p) => ({
      type: 'post',
      title: p.entry.data.title,
      url: `/posts/${p.slug}`,
      excerpt: p.entry.data.description,
      category: p.entry.data.category,
      tags: p.entry.data.tags,
      date: formatDate(p.entry.data.pubDate),
      body: p.entry.data.encrypted
        ? ''
        : (p.entry.body || '')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/[#>*_`[\]()!|-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 4000),
    })),
    ...moments.map((m) => ({
      type: 'moment',
      title: `动态 · ${formatDate(m.data.pubDate)}`,
      url: '/moments',
      excerpt: (m.body || '').trim().slice(0, 140),
      category: '动态瞬间',
      tags: m.data.tags,
      date: formatDate(m.data.pubDate),
      body: m.body || '',
    })),
    ...rssConfig.subscriptions.map((sub) => ({
      type: 'rss',
      title: sub.name,
      url: '/rss',
      excerpt: sub.description,
      category: sub.category || 'RSS 订阅',
      tags: [sub.category, 'RSS'].filter(Boolean),
      date: '',
      body: `${sub.name} ${sub.description} ${sub.feedUrl}`,
    })),
    ...animeConfig.items.map((a) => ({
      type: 'anime',
      title: a.title,
      url: '/anime',
      excerpt: a.review || `${a.originalTitle} · ${a.year}`,
      category: '追番清单',
      tags: a.genres,
      date: a.year,
      body: `${a.originalTitle} ${a.genres.join(' ')} ${a.review}`,
    })),
    ...projectsConfig.items.map((pr) => ({
      type: 'project',
      title: pr.name,
      url: '/projects',
      excerpt: pr.tagline || pr.description,
      category: '开源项目',
      tags: pr.techStack,
      date: '',
      body: `${pr.tagline} ${pr.description} ${pr.techStack.join(' ')}`,
    })),
    ...galleryConfig.photos.map((ph) => ({
      type: 'gallery',
      title: ph.title,
      url: '/gallery',
      excerpt: ph.description || `${ph.category} · ${ph.location}`,
      category: '图片展览室',
      tags: [ph.category, ph.location].filter(Boolean),
      date: ph.date,
      body: `${ph.description} ${ph.category} ${ph.location}`,
    })),
    ...musicConfig.playlists.map((pl) => ({
      type: 'music',
      title: pl.name,
      url: '/music',
      excerpt: pl.description || `Netease Music(雾 · ${pl.tag}`,
      category: 'Netease Music(雾',
      tags: [pl.tag, pl.server].filter(Boolean),
      date: '',
      body: `${pl.name} ${pl.description || ''} ${pl.tag}`,
    })),
    ...friendsConfig.items.map((fr) => ({
      type: 'friend',
      title: fr.name,
      url: '/friends',
      excerpt: fr.description,
      category: fr.category || '社交',
      tags: fr.tags || [],
      date: '',
      body: `${fr.name} ${fr.description} ${fr.url}`,
    })),
  ];

  return new Response(JSON.stringify(items.filter((item) => isPageEnabled(item.url))), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
