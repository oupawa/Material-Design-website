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
  const shifted = new Date(dt.getTime() + 8 * 60 * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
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

const CLIENT_RSS_ALLOWED_TAGS = new Set([
  'P', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'MARK', 'CODE', 'PRE',
  'BLOCKQUOTE', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD',
  'A', 'IMG', 'FIGURE', 'FIGCAPTION',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD',
  'SPAN', 'DIV', 'SUP', 'SUB', 'SMALL', 'ABBR', 'DETAILS', 'SUMMARY',
]);
const CLIENT_RSS_DROP_SUBTREE = new Set([
  'SCRIPT', 'STYLE', 'SVG', 'MATH', 'IFRAME', 'OBJECT', 'EMBED',
  'NOSCRIPT', 'TEMPLATE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT',
  'META', 'LINK', 'BASE',
]);

export function sanitizeClientRssUrl(raw: string, allowMailto = false, baseUrl?: string): string {
  const cleaned = (raw || '').replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned) return '';
  if (allowMailto && /^mailto:[^\s]+$/i.test(cleaned)) {
    return cleaned;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned) && !/^https?:/i.test(cleaned)) {
    return '';
  }
  try {
    const u = /^https?:\/\//i.test(cleaned)
      ? new URL(cleaned)
      : baseUrl && /^https?:\/\//i.test(baseUrl)
        ? new URL(cleaned, baseUrl)
        : null;
    if (!u) return '';
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.protocol === 'http:' ? u.toString().replace(/^http:\/\//i, 'https://') : u.toString();
    }
  } catch {
    // Reject malformed/disallowed URLs
  }
  return '';
}

export function sanitizeRssClientHtml(rawHtml: string, baseUrl?: string): string {
  if (!rawHtml) return '';
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const outDoc = document.implementation.createHTMLDocument('');

  const cloneSafeNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return outDoc.createTextNode(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (CLIENT_RSS_DROP_SUBTREE.has(tag)) return null;

    if (!CLIENT_RSS_ALLOWED_TAGS.has(tag)) {
      const frag = outDoc.createDocumentFragment();
      el.childNodes.forEach((child) => {
        const safeChild = cloneSafeNode(child);
        if (safeChild) frag.appendChild(safeChild);
      });
      return frag;
    }

    const safeEl = outDoc.createElement(tag.toLowerCase());
    if (tag === 'A') {
      const safeHref = sanitizeClientRssUrl(el.getAttribute('href') || '', true, baseUrl);
      if (safeHref) safeEl.setAttribute('href', safeHref);
      const title = (el.getAttribute('title') || '').trim();
      if (title) safeEl.setAttribute('title', title.slice(0, 200));
      safeEl.setAttribute('target', '_blank');
      safeEl.setAttribute('rel', 'noopener noreferrer');
    } else if (tag === 'IMG') {
      const safeSrc = sanitizeClientRssUrl(el.getAttribute('src') || '', false, baseUrl);
      if (!safeSrc) return null;
      safeEl.setAttribute('src', safeSrc);
      const alt = (el.getAttribute('alt') || '').trim();
      if (alt) safeEl.setAttribute('alt', alt.slice(0, 240));
      const title = (el.getAttribute('title') || '').trim();
      if (title) safeEl.setAttribute('title', title.slice(0, 200));
      const w = (el.getAttribute('width') || '').trim();
      const h = (el.getAttribute('height') || '').trim();
      if (/^\d{1,4}$/.test(w)) safeEl.setAttribute('width', w);
      if (/^\d{1,4}$/.test(h)) safeEl.setAttribute('height', h);
      safeEl.setAttribute('loading', 'lazy');
      safeEl.setAttribute('decoding', 'async');
      safeEl.setAttribute('referrerpolicy', 'no-referrer');
      return safeEl;
    } else if (tag === 'TH' || tag === 'TD') {
      const cs = (el.getAttribute('colspan') || '').trim();
      const rs = (el.getAttribute('rowspan') || '').trim();
      if (/^\d{1,2}$/.test(cs)) safeEl.setAttribute('colspan', cs);
      if (/^\d{1,2}$/.test(rs)) safeEl.setAttribute('rowspan', rs);
    } else if (tag === 'ABBR') {
      const title = (el.getAttribute('title') || '').trim();
      if (title) safeEl.setAttribute('title', title.slice(0, 200));
    }

    el.childNodes.forEach((child) => {
      const safeChild = cloneSafeNode(child);
      if (safeChild) safeEl.appendChild(safeChild);
    });
    return safeEl;
  };

  const frag = outDoc.createDocumentFragment();
  doc.body.childNodes.forEach((child) => {
    const safeChild = cloneSafeNode(child);
    if (safeChild) frag.appendChild(safeChild);
  });
  const wrapper = outDoc.createElement('div');
  wrapper.appendChild(frag);
  return wrapper.innerHTML.trim();
}

export function parseRssXmlClientSide(xmlText: string, source: RssSubscriptionSource): RssFeedPayload {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'application/xml');
  if (xml.querySelector('parsererror')) {
    throw new Error('订阅源 XML 格式解析失败');
  }
  const channel = xml.querySelector('channel') || xml.querySelector('feed');
  const title = channel?.querySelector(':scope > title')?.textContent?.trim() || source.name;
  const description =
    channel?.querySelector(':scope > description, :scope > subtitle')?.textContent?.trim() || source.description;
  const updatedAt = channel?.querySelector(':scope > lastBuildDate, :scope > updated')?.textContent?.trim() || '';
  const safeSiteUrl = sanitizeClientRssUrl(source.siteUrl, false) || sanitizeClientRssUrl(source.feedUrl, false);

  const nodes = Array.from(xml.querySelectorAll('item, entry')).slice(0, 20);
  const items: RssFeedItem[] = nodes.map((node) => {
    const itemTitle = node.querySelector('title')?.textContent?.trim() || '无标题';
    const linkNodes = Array.from(node.querySelectorAll('link'));
    const preferredLink =
      linkNodes.find((n) => {
        const rel = (n.getAttribute('rel') || '').trim().toLowerCase();
        return !rel || rel === 'alternate';
      }) || linkNodes[0];
    const rawLink = (preferredLink?.getAttribute('href') || preferredLink?.textContent || '').trim();
    const link = sanitizeClientRssUrl(rawLink, false, safeSiteUrl) || safeSiteUrl;
    const pubDate = node.querySelector('pubDate, published, updated')?.textContent?.trim() || '';
    const rawDesc = node.querySelector('description, summary')?.textContent?.trim() || '';
    const encoded =
      node.getElementsByTagNameNS('http://purl.org/rss/1.0/modules/content/', 'encoded')[0]?.textContent?.trim() ||
      node.querySelector('content')?.textContent?.trim() ||
      '';
    const contentHtml = sanitizeRssClientHtml(encoded || rawDesc, link || safeSiteUrl);

    const tmpDoc = new DOMParser().parseFromString(contentHtml || rawDesc, 'text/html');
    const firstImg = tmpDoc.querySelector('img')?.getAttribute('src') || '';
    const cover = sanitizeClientRssUrl(firstImg, false, link || safeSiteUrl);
    const plainSummary = (tmpDoc.body.textContent || rawDesc).replace(/\s+/g, ' ').trim();
    const summary =
      rawDesc && rawDesc.length <= 260 && !/<[a-z][\s\S]*>/i.test(rawDesc)
        ? rawDesc
        : plainSummary.length > 220
          ? `${plainSummary.slice(0, 220).trim()}…`
          : plainSummary;

    return {
      title: itemTitle,
      link,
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
    siteUrl: safeSiteUrl,
    description,
    icon: sanitizeClientRssUrl(source.iconUrl || '', false, safeSiteUrl),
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

export function buildRssReadUrl(feedId: string, issueIndex: number, itemKey?: string): string {
  const base = `/rss/read/?feed=${encodeURIComponent(feedId)}&issue=${issueIndex}`;
  return itemKey ? `${base}&key=${encodeURIComponent(itemKey)}` : base;
}

/* ============================================================================
   Local RSS Read State, Read-Later Bookmarks & Searchable Session Headlines
   ============================================================================ */
const RSS_READ_KEY = 'sonetto_rss_read_v1';
const RSS_BOOKMARKS_KEY = 'sonetto_rss_bookmarks_v1';

export interface RssBookmarkEntry {
  key: string;
  feedId: string;
  feedName: string;
  issueIdx: number;
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  savedAt: number;
}

export function makeRssItemKey(feedId: string, item: Pick<RssFeedItem, 'link' | 'title'>): string {
  return `${feedId}::${(item.link || item.title || '').trim()}`;
}

// A saved index is only meaningful for legacy links that have no item key.
export function resolveRssItemIndex(feedId: string, items: RssFeedItem[], key: string, index: number): number {
  if (key) return items.findIndex((item) => makeRssItemKey(feedId, item) === key);
  return items.length ? Math.max(0, Math.min(items.length - 1, index)) : -1;
}

export function getReadRssKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(RSS_READ_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveReadRssKeys(set: Set<string>): void {
  try {
    const arr = Array.from(set).slice(-300);
    localStorage.setItem(RSS_READ_KEY, JSON.stringify(arr));
  } catch {}
}

export function markRssItemRead(key: string): void {
  if (!key) return;
  const set = getReadRssKeys();
  if (set.has(key)) return;
  set.add(key);
  saveReadRssKeys(set);
}

export function markManyRssItemsRead(keys: string[]): void {
  const set = getReadRssKeys();
  let changed = false;
  for (const k of keys) {
    if (k && !set.has(k)) {
      set.add(k);
      changed = true;
    }
  }
  if (changed) saveReadRssKeys(set);
}

export function getRssBookmarks(): RssBookmarkEntry[] {
  try {
    const raw = localStorage.getItem(RSS_BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed.filter((b) => b && typeof b.key === 'string' && typeof b.title === 'string') as RssBookmarkEntry[])
      : [];
  } catch {
    return [];
  }
}

export function isRssBookmarked(key: string): boolean {
  return getRssBookmarks().some((b) => b.key === key);
}

export function toggleRssBookmark(entry: Omit<RssBookmarkEntry, 'savedAt'>): boolean {
  const list = getRssBookmarks();
  const idx = list.findIndex((b) => b.key === entry.key);
  if (idx >= 0) {
    list.splice(idx, 1);
    try {
      localStorage.setItem(RSS_BOOKMARKS_KEY, JSON.stringify(list));
    } catch {}
    return false;
  }
  list.unshift({ ...entry, savedAt: Date.now() });
  try {
    localStorage.setItem(RSS_BOOKMARKS_KEY, JSON.stringify(list.slice(0, 120)));
  } catch {}
  return true;
}

export function readAllCachedRssSearchItems(): Array<{
  type: 'rss';
  title: string;
  url: string;
  excerpt: string;
  category: string;
  tags: string[];
  date: string;
  body: string;
}> {
  const out: Array<{
    type: 'rss';
    title: string;
    url: string;
    excerpt: string;
    category: string;
    tags: string[];
    date: string;
    body: string;
  }> = [];
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (!k || !k.startsWith(SESSION_CACHE_PREFIX)) continue;
      const raw = sessionStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { payload?: RssFeedPayload };
      const payload = parsed?.payload;
      if (!payload?.ok || !Array.isArray(payload.items)) continue;
      payload.items.forEach((item, idx) => {
        out.push({
          type: 'rss',
          title: `${payload.title} · ${item.title}`,
          url: buildRssReadUrl(payload.id, idx, makeRssItemKey(payload.id, item)),
          excerpt: item.summary || '',
          category: 'RSS 订阅',
          tags: [payload.title],
          date: formatRssDate(item.pubDate),
          body: `${item.title} ${item.summary || ''}`,
        });
      });
    }
  } catch {}
  return out;
}
