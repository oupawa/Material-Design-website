import { getCollection, type CollectionEntry } from 'astro:content';

export type PostEntry = CollectionEntry<'posts'>;
export type MomentEntry = CollectionEntry<'moments'>;

export interface PostMeta {
  entry: PostEntry;
  slug: string;
  wordCount: number;
  readingTime: number;
  dateKey: string; // YYYY-MM-DD
}

export function countWords(text: string): number {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-|]/g, ' ');

  const cjkMatches = cleaned.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || [];
  const latinMatches = cleaned
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
    .match(/[A-Za-z0-9]+/g) || [];

  return cjkMatches.length + latinMatches.length;
}

export function estimateReadingTime(words: number): number {
  return Math.max(1, Math.ceil(words / 280));
}

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;

export function getUtc8DateParts(date: Date): { year: number; month: number; day: number } {
  const shifted = new Date(date.getTime() + UTC8_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function getPostYearUtc8(date: Date): number {
  return getUtc8DateParts(date).year;
}

export function formatDate(date: Date, style: 'full' | 'short' | 'month' = 'full'): string {
  const { year, month, day } = getUtc8DateParts(date);
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  if (style === 'month') return `${year}-${m}`;
  if (style === 'short') return `${m}-${d}`;
  return `${year}-${m}-${d}`;
}

export async function getPublishedPosts(): Promise<PostMeta[]> {
  const entries = await getCollection('posts', ({ data }) => !data.draft);

  const sorted = entries.sort((a, b) => {
    if (a.data.pinned !== b.data.pinned) {
      return a.data.pinned ? -1 : 1;
    }
    return b.data.pubDate.valueOf() - a.data.pubDate.valueOf();
  });

  return sorted.map((entry) => {
    const words = entry.data.encrypted ? 0 : countWords(entry.body || '');
    return {
      entry,
      slug: entry.id.replace(/\.(md|mdx)$/i, ''),
      wordCount: words,
      readingTime: estimateReadingTime(words),
      dateKey: formatDate(entry.data.pubDate, 'full'),
    };
  });
}

export async function getPublishedMoments(): Promise<MomentEntry[]> {
  const entries = await getCollection('moments');
  return entries.sort((a, b) => {
    if (a.data.pinned !== b.data.pinned) {
      return a.data.pinned ? -1 : 1;
    }
    return b.data.pubDate.valueOf() - a.data.pubDate.valueOf();
  });
}

export function getCategoriesMap(posts: PostMeta[]): Array<{ name: string; count: number }> {
  const map = new Map<string, number>();
  for (const post of posts) {
    const cat = post.entry.data.category || '未分类';
    map.set(cat, (map.get(cat) || 0) + 1);
  }
  return Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

export function getTagsMap(posts: PostMeta[]): Array<{ name: string; count: number }> {
  const map = new Map<string, number>();
  for (const post of posts) {
    for (const tag of post.entry.data.tags) {
      map.set(tag, (map.get(tag) || 0) + 1);
    }
  }
  return Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

export function getRelatedPosts(current: PostMeta, allPosts: PostMeta[], limit = 3): PostMeta[] {
  const currentTags = new Set(current.entry.data.tags);
  return allPosts
    .filter((p) => p.slug !== current.slug)
    .map((p) => {
      let score = 0;
      if (p.entry.data.category === current.entry.data.category) score += 2;
      for (const tag of p.entry.data.tags) {
        if (currentTags.has(tag)) score += 3;
      }
      return { post: p, score };
    })
    .sort((a, b) => b.score - a.score || b.post.entry.data.pubDate.valueOf() - a.post.entry.data.pubDate.valueOf())
    .slice(0, limit)
    .map((item) => item.post);
}

export function getSiteStats(posts: PostMeta[], startDate: string) {
  const totalWords = posts.reduce((acc, p) => acc + p.wordCount, 0);
  const categories = new Set(posts.map((p) => p.entry.data.category)).size;
  const tags = new Set(posts.flatMap((p) => p.entry.data.tags)).size;
  const startIso = /^\d{4}-\d{2}-\d{2}$/.test(startDate.trim()) ? `${startDate.trim()}T00:00:00+08:00` : startDate;
  const start = new Date(startIso).getTime();
  const runningDays = Math.max(1, Math.floor((Date.now() - start) / 86_400_000));
  return {
    postCount: posts.length,
    totalWords,
    categories,
    tags,
    runningDays,
  };
}
