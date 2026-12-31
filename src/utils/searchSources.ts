export interface SiteIndexItem {
  type?: string;
  title: string;
  url: string;
  excerpt: string;
  category: string;
  tags: string[];
  date: string;
  body?: string;
}

export interface PagefindItem {
  url: string;
  meta?: { title?: string };
  excerpt: string;
}

interface FullTextIndex {
  init(): Promise<void>;
  search(term: string): Promise<{ results: { data(): Promise<PagefindItem> }[] }>;
  destroy(): Promise<void>;
}

async function loadPagefind(attempt: number): Promise<FullTextIndex> {
  // A rejected module import stays rejected for the same URL in this document.
  const path = '/pagefind/pagefind.js' + (attempt ? `?retry=${attempt}` : '');
  const mod = await import(/* @vite-ignore */ path);
  const index: FullTextIndex = mod.createInstance();
  try {
    await index.init();
    return index;
  } catch (error) {
    void index.destroy().catch(() => {});
    throw error;
  }
}

async function loadSiteIndex(): Promise<SiteIndexItem[]> {
  const response = await fetch('/search-index.json', { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Search index HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data) || !data.every((item) =>
    typeof item?.url === 'string' && item.url.startsWith('/') &&
    typeof item.title === 'string' && Array.isArray(item.tags)
  )) throw new Error('Invalid search index');
  return data;
}

// Keep successful sources across Astro navigations. A missing index is distinct
// from a successfully loaded, empty one. Only retry on open or explicit request.
export function createSearchSources(loadFullText = loadPagefind, loadItems = loadSiteIndex) {
  let fullText: FullTextIndex | null = null;
  let items: SiteIndexItem[] | null = null;
  let pending: Promise<void> | null = null;
  let attempts = 0;

  return {
    get fullText() { return fullText; },
    get items() { return items; },
    get loading() { return pending; },
    load() {
      if (pending) return pending;
      if (fullText && items) return Promise.resolve();
      pending = Promise.allSettled([
        fullText ?? loadFullText(attempts++),
        items ?? loadItems(),
      ]).then(([pf, json]) => {
        fullText = pf.status === 'fulfilled' ? pf.value : null;
        items = json.status === 'fulfilled' ? json.value : null;
      }).finally(() => { pending = null; });
      return pending;
    },
    discardFullText() {
      void fullText?.destroy().catch(() => {});
      fullText = null;
    },
  };
}

export function filterSearchItems(items: SiteIndexItem[], query: string, scope: string) {
  const term = query.toLowerCase();
  return items.filter((item) =>
    (scope === 'all' || item.type === scope) &&
    [item.title, item.excerpt, item.category, ...item.tags, item.body].some(
      (field) => field?.toLowerCase().includes(term)
    )
  ).slice(0, 14);
}
