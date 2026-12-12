import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getPublishedPosts } from '../utils/posts';
import { siteConfig } from '../config';

export async function GET(context: APIContext) {
  const posts = await getPublishedPosts();
  return rss({
    title: siteConfig.title,
    description: siteConfig.description,
    site: context.site ?? siteConfig.url,
    items: posts.map((post) => ({
      title: post.entry.data.title,
      pubDate: post.entry.data.pubDate,
      description: post.entry.data.description,
      link: `/posts/${post.slug}/`,
      categories: [post.entry.data.category, ...post.entry.data.tags],
    })),
    customData: `<language>${siteConfig.lang}</language>`,
  });
}
