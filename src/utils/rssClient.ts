import type { RssSubscriptionSource } from '../config/rssConfig';

export interface RssFeedItem {
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  cover: string;
  contentHtml: string;
}

export interface RssFeedPayload {
  ok: boolean;
  id: string;
  feedUrl: string;
  title: string;
  siteUrl: string;
  description: string;
  icon: string;
  updatedAt: string;
  syncedAt: string;
  items: RssFeedItem[];
  error?: string;
}

const SESSION_CACHE_PREFIX = 'sonetto_rss_feed_v1:';
const SESSION_TTL_MS = 10 * 60 * 1000;

export function escapeRssHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatRssDate(raw: string): string {
  if (!raw) return '';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw.slice(0, 16);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function estimateReadingMetrics(text: string): { wordCount: number; readingMinutes: number } {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return { wordCount: 0, readingMinutes: 1 };
  const cjk = (clean.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (clean.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  const wordCount = cjk + latin;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 360));
  return { wordCount, readingMinutes };
}

export function sanitizeRssClientHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const blockedTags = 'script,style,iframe,object,embed,form,input,button,textarea,select,meta,link,base';
  doc.querySelectorAll(blockedTags).forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith('on') || name === 'style') {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'src') && /^(?:javascript|vbscript|data):/i.test(val)) {
        el.setAttribute(attr.name, '#');
      }
    }
    if (el.tagName === 'A') {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    } else if (el.tagName === 'IMG') {
      el.setAttribute('loading', 'lazy');
      el.setAttribute('referrerpolicy', 'no-referrer');
    }
  });
  return doc.body.innerHTML.trim();
}

export function parseRssXmlClientSide(xmlText: string, source: RssSubscriptionSource): RssFeedPayload {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'application/xml');
  const channel = xml.querySelector('channel') || xml.querySelector('feed');
  const title = channel?.querySelector(':scope > title')?.textContent?.trim() || source.name;
  const description =
    channel?.querySelector(':scope > description, :scope > subtitle')?.textContent?.trim() || source.description;
  const updatedAt = channel?.querySelector(':scope > lastBuildDate, :scope > updated')?.textContent?.trim() || '';

  const nodes = Array.from(xml.querySelectorAll('item, entry')).slice(0, 20);
  const items: RssFeedItem[] = nodes.map((node) => {
    const itemTitle = node.querySelector('title')?.textContent?.trim() || '无标题';
    const linkNode = node.querySelector('link');
    const link = (linkNode?.getAttribute('href') || linkNode?.textContent || source.siteUrl).trim();
    const pubDate = node.querySelector('pubDate, published, updated')?.textContent?.trim() || '';
    const rawDesc = node.querySelector('description, summary')?.textContent?.trim() || '';
    const encoded =
      node.getElementsByTagNameNS('http://purl.org/rss/1.0/modules/content/', 'encoded')[0]?.textContent?.trim() ||
      node.querySelector('content')?.textContent?.trim() ||
      '';
    const contentHtml = sanitizeRssClientHtml(encoded || rawDesc);

    const tmpDoc = new DOMParser().parseFromString(contentHtml || rawDesc, 'text/html');
    const firstImg = tmpDoc.querySelector('img')?.getAttribute('src') || '';
    const cover = /^https?:\/\//i.test(firstImg) ? firstImg.replace(/^http:\/\//i, 'https://') : '';
    const plainSummary = (tmpDoc.body.textContent || rawDesc).replace(/\s+/g, ' ').trim();
    const summary =
      rawDesc && rawDesc.length <= 260 && !/<[a-z][\s\S]*>/i.test(rawDesc)
        ? rawDesc
        : plainSummary.length > 220
          ? `${plainSummary.slice(0, 220).trim()}…`
          : plainSummary;

    return {
      title: itemTitle,
      link: /^https?:\/\//i.test(link) ? link : source.siteUrl,
      pubDate,
      summary,
      cover,
      contentHtml,
    };
  });

  return {
    ok: true,
    id: source.id,
    feedUrl: source.feedUrl,
    title,
    siteUrl: source.siteUrl,
    description,
    icon: source.iconUrl || '',
    updatedAt,
    syncedAt: new Date().toISOString(),
    items,
  };
}

export function readSessionRssFeed(id: string): RssFeedPayload | null {
  try {
    const raw = sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${id}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; payload?: RssFeedPayload };
    if (!parsed?.payload?.ok || !Array.isArray(parsed.payload.items)) return null;
    if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > SESSION_TTL_MS) {
      return null;
    }
    return parsed.payload;
  } catch {
    return null;
  }
}

export function writeSessionRssFeed(id: string, payload: RssFeedPayload): void {
  try {
    sessionStorage.setItem(
      `${SESSION_CACHE_PREFIX}${id}`,
      JSON.stringify({ savedAt: Date.now(), payload })
    );
  } catch {
    // Ignore sessionStorage quota errors
  }
}

export async function fetchRssFeedPayload(
  source: RssSubscriptionSource,
  options?: { forceRefresh?: boolean; preferCache?: boolean }
): Promise<RssFeedPayload> {
  const forceRefresh = Boolean(options?.forceRefresh);
  if (!forceRefresh && options?.preferCache) {
    const cached = readSessionRssFeed(source.id);
    if (cached && cached.items.length > 0) return cached;
  }

  let payload: RssFeedPayload | null = null;
  try {
    const apiUrl = `/api/rss-feed?id=${encodeURIComponent(source.id)}${forceRefresh ? '&refresh=1' : ''}`;
    const res = await fetch(apiUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      const json = (await res.json()) as RssFeedPayload;
      if (json && json.ok && Array.isArray(json.items)) {
        payload = json;
      }
    }
  } catch {
    // Fall through to direct CORS XML fetch (e.g. local astro preview without Worker)
  }

  if (!payload) {
    const directRes = await fetch(source.feedUrl, {
      headers: { Accept: 'application/rss+xml, application/xml, text/xml, */*' },
      signal: AbortSignal.timeout(12000),
    });
    if (!directRes.ok) {
      throw new Error(`订阅源返回 HTTP ${directRes.status}`);
    }
    const xmlText = await directRes.text();
    payload = parseRssXmlClientSide(xmlText, source);
  }

  writeSessionRssFeed(source.id, payload);
  return payload;
}

export function buildRssReadUrl(feedId: string, issueIndex: number): string {
  return `/rss/read?feed=${encodeURIComponent(feedId)}&issue=${issueIndex}`;
}
