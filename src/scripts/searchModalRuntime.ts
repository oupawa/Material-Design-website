import { createFocusTrapController } from '../utils/focusTrap';
import { readAllCachedRssSearchItems } from '../utils/rssClient';
import { isPageEnabled, siteConfig } from '../config/siteConfig';
import { createSearchSources, filterSearchItems, type PagefindItem, type SiteIndexItem } from '../utils/searchSources';

const sources = createSearchSources();

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizePagefindExcerpt(raw: string): string {
  return escapeHtml(String(raw || ''))
    .replace(/&lt;mark&gt;/gi, '<mark>')
    .replace(/&lt;\/mark&gt;/gi, '</mark>');
}

const ICON_PATHS: Record<string, string> = {
  article: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z',
  bolt: 'M11 21h-1l1-7H7.5c-.88 0-.33-.75-.31-.78C8.48 10.94 10.42 7.54 13.01 3h1l-1 7h3.51c.4 0 .62.19.4.66C12.97 17.55 11 21 11 21z',
  movie: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z',
  code: 'M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
  photo_library: 'M22 16V4c0-1.1-.9-2-2-2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2zm-11-4l2.03 2.71L16 11l4 5H8l3-4zM2 6v14c0 1.1.9 2 2 2h14v-2H4V6H2z',
  inventory: 'M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-5 12H9v-2h6v2zm5-7H4V4h16v3z',
  rss: 'M6.18 15.64a2.18 2.18 0 0 1 2.18 2.18C8.36 19 7.38 20 6.18 20C5 20 4 19 4 17.82a2.18 2.18 0 0 1 2.18-2.18M4 4.44A15.56 15.56 0 0 1 19.56 20h-2.83A12.73 12.73 0 0 0 4 7.27V4.44m0 5.66a9.9 9.9 0 0 1 9.9 9.9h-2.83A7.07 7.07 0 0 0 4 12.93V10.1z',
  music_note: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
  group: 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  chevron_right: 'M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
};

function svgIcon(name: string, size = 18, extraClass = ''): string {
  const d = ICON_PATHS[name] || ICON_PATHS.search;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="inline-block shrink-0 ${extraClass}"><path d="${d}" /></svg>`;
}

function typeBadgeMeta(type?: string): { icon: string; tone: string } {
  switch (type) {
    case 'post':
      return { icon: 'article', tone: 'tone-primary' };
    case 'moment':
      return { icon: 'bolt', tone: 'tone-tertiary' };
    case 'rss':
      return { icon: 'rss', tone: 'tone-primary' };
    case 'anime':
      return { icon: 'movie', tone: 'tone-mix-pt' };
    case 'project':
      return { icon: 'code', tone: 'tone-secondary' };
    case 'gallery':
      return { icon: 'photo_library', tone: 'tone-mix-st' };
    case 'music':
      return { icon: 'music_note', tone: 'tone-tertiary' };
    case 'friend':
      return { icon: 'group', tone: 'tone-secondary' };
    default:
      return { icon: 'search', tone: 'tone-primary' };
  }
}

const QUICK_LINKS = [
  { title: '归档', url: '/archive', icon: 'inventory', tone: 'tone-primary' },
  { title: '图片展览室', url: '/gallery#reverse-1999', icon: 'photo_library', tone: 'tone-mix-st' },
  { title: '追番清单', url: '/anime', icon: 'movie', tone: 'tone-mix-pt' },
  { title: '动态', url: '/moments', icon: 'bolt', tone: 'tone-tertiary' },
].filter((link) => isPageEnabled(link.url));

export function setupSearchModal(): (() => void) | null {
  const backdrop = document.getElementById('search-modal-backdrop');
  if (!backdrop || backdrop.dataset.bound === 'true') return null;
  backdrop.dataset.bound = 'true';

  const ac = new AbortController();
  const { signal } = ac;

  const closeBtn = document.getElementById('close-search-btn');
  const clearBtn = document.getElementById('clear-search-btn');
  const input = document.getElementById('lumina-search-input') as HTMLInputElement | null;
  const resultsEl = document.getElementById('lumina-search-results');
  const status = document.getElementById('search-engine-status');
  const retry = document.getElementById('search-retry-btn');
  if (!status || !retry || !input || !resultsEl) return null;
  const scopeButtons = Array.from(
    backdrop.querySelectorAll<HTMLButtonElement>('#search-scope-chips [data-scope]')
  );

  let activeScope = 'all';
  let debounceTimer: number | undefined;
  let searchSeq = 0;

  const getApi = () =>
    (window as unknown as Record<string, {
      lockPageScroll?: (ownerId: string) => void;
      unlockPageScroll?: (ownerId: string, delayMs?: number) => void;
    }>).__LUMINA__;

  const setScope = (nextScope: string) => {
    activeScope = nextScope;
    scopeButtons.forEach((b) => {
      const isAct = (b.dataset.scope || 'all') === nextScope;
      b.classList.toggle('active', isAct);
      b.tabIndex = isAct ? 0 : -1;
      if (isAct) resultsEl.setAttribute('aria-labelledby', b.id);
      b.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
  };

  const renderLoading = (msg = '正在检索内容...') => {
    resultsEl.innerHTML = `
      <div class="flex flex-col items-center justify-center gap-3 rounded-[20px] bg-surface-container px-4 py-10 text-center text-sm text-on-surface-variant">
        <span class="m3e-loader m3e-loader-md m3e-loader-contained" role="status" aria-label="${escapeHtml(msg)}"></span>
        <span>${escapeHtml(msg)}</span>
      </div>`;
  };

  const renderNoResults = (message: string, actionLabel: string) => {
    resultsEl.innerHTML = `
      <div class="flex flex-col items-center justify-center gap-3 rounded-[20px] bg-surface-container px-5 py-9 text-center">
        <span class="m3e-icon-badge tone-neutral h-12 w-12">${svgIcon('search', 22)}</span>
        <p class="text-sm font-semibold text-on-surface">${escapeHtml(message)}</p>
        <button type="button" data-search-reset class="md3-btn md3-btn-tonal mt-1 h-9 px-4 text-xs">
          ${escapeHtml(actionLabel)}
        </button>
      </div>`;
  };

  const renderSiteItemRow = (item: SiteIndexItem, compactExcerpt = false) => {
    const meta = typeBadgeMeta(item.type);
    return `
      <a href="${escapeHtml(item.url)}" class="search-result-link m3e-seg-item flex min-h-[64px] items-center gap-3.5 py-3 pl-3.5 pr-4">
        <span class="m3e-icon-badge ${meta.tone} h-10 w-10">${svgIcon(meta.icon, 18)}</span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="truncate text-sm font-bold text-on-surface">${escapeHtml(item.title)}</span>
            ${item.category ? `<span class="shrink-0 rounded-full bg-secondary-container px-2 py-0.5 text-[10px] font-bold text-on-secondary-container">${escapeHtml(item.category)}</span>` : ''}
          </div>
          ${item.excerpt ? `<p class="mt-0.5 ${compactExcerpt ? 'line-clamp-1' : 'line-clamp-2'} text-xs leading-relaxed text-on-surface-variant">${escapeHtml(item.excerpt)}</p>` : ''}
        </div>
        ${svgIcon('chevron_right', 18, 'text-on-surface-variant/75')}
      </a>`;
  };

  const renderSiteItems = (items: SiteIndexItem[], heading?: string) => {
    if (items.length === 0) {
      renderNoResults('当前分类下暂无匹配记录', '切换到全部范围');
      return;
    }
    resultsEl.innerHTML = `
      ${heading ? `<div class="m3e-section-eyebrow"><span>${escapeHtml(heading)}</span><span class="m3e-count-pill">${items.length}</span></div>` : ''}
      <div class="m3e-seg-group surface-mid">
        ${items.map((item) => renderSiteItemRow(item, false)).join('')}
      </div>`;
  };

  const getMergedIndex = (): SiteIndexItem[] => {
    const base = (sources.items ?? []).filter((item) => isPageEnabled(item.url));
    const cachedRss = siteConfig.features.rss ? readAllCachedRssSearchItems() : [];
    return cachedRss.length > 0 ? [...base, ...cachedRss] : base;
  };

  const renderEmptyOverview = (merged: SiteIndexItem[]) => {
    if (activeScope !== 'all') {
      const scoped = merged.filter((item) => item.type === activeScope).slice(0, 12);
      renderSiteItems(scoped, '当前分类收录');
      return;
    }
    const recentList = merged.slice(0, 4);
    const recentHtml =
      recentList.length > 0
        ? `
        <div class="m3e-section-eyebrow">
          <span>站内精选条目</span>
          <span class="m3e-count-pill">${recentList.length}</span>
        </div>
        <div class="m3e-seg-group surface-mid mb-4">
          ${recentList.map((item) => renderSiteItemRow(item, true)).join('')}
        </div>`
        : '';

    const quickHtml = `
      <div class="m3e-section-eyebrow">
        <span>快捷直达</span>
        <span class="m3e-count-pill">${QUICK_LINKS.length}</span>
      </div>
      <div class="m3e-seg-group surface-mid">
        ${QUICK_LINKS.map(
          (q) => `
          <a href="${q.url}" class="search-result-link m3e-seg-item flex min-h-[54px] items-center gap-3.5 py-2.5 pl-3.5 pr-4">
            <span class="m3e-icon-badge ${q.tone} h-9 w-9">${svgIcon(q.icon, 18)}</span>
            <div class="min-w-0 flex-1 truncate text-sm font-bold text-on-surface">${q.title}</div>
            ${svgIcon('chevron_right', 18, 'text-on-surface-variant/75')}
          </a>`
        ).join('')}
      </div>`;

    resultsEl.innerHTML = `${recentHtml}${quickHtml}`;
  };

  const syncStatus = () => {
    const { items, fullText } = sources;
    retry.classList.toggle('hidden', Boolean(items && fullText));
    if (!items) {
      status.textContent = fullText ? '分类索引不可用，可使用全部范围搜索' : '搜索索引暂时不可用';
    } else {
      status.textContent = fullText ? `共收录 ${items.length} 条` : '全文索引不可用，已切换到站内匹配';
    }
  };

  const renderUnavailable = () => {
    const message = sources.fullText
      ? '当前分类暂时无法加载，请切换到全部范围或重试。'
      : '搜索索引加载失败，请检查网络连接后重试。';
    resultsEl.innerHTML = `
      <div class="flex flex-col items-center gap-3 rounded-[20px] bg-surface-container px-5 py-9 text-center">
        <span class="m3e-icon-badge tone-neutral h-12 w-12">${svgIcon('search', 22)}</span>
        <p class="text-sm font-semibold text-on-surface">${message}</p>
      </div>`;
    resultsEl.firstElementChild?.append(retry);
  };

  const runQuery = async (reload = false) => {
    window.clearTimeout(debounceTimer);
    const q = input.value.trim();
    clearBtn?.classList.toggle('hidden', q.length === 0);
    const seq = ++searchSeq;
    const isCurrent = () => !signal.aborted && seq === searchSeq;

    if (resultsEl.contains(retry)) status.after(retry);
    const loading = reload ? sources.load() : sources.loading;
    if (loading) {
      retry.classList.add('hidden');
      status.textContent = '正在加载索引…';
      renderLoading('正在加载站点索引…');
      await loading;
      if (!isCurrent()) return;
    }

    syncStatus();
    const merged = getMergedIndex();
    const canQuery = () => sources.items || (activeScope === 'all' && sources.fullText);
    if (!q) {
      if (!canQuery() && !merged.some((item) => activeScope === 'all' || item.type === activeScope)) {
        renderUnavailable();
        return;
      }
      renderEmptyOverview(merged);
      return;
    }

    let items: PagefindItem[] = [];
    if (activeScope === 'all' && sources.fullText) {
      renderLoading('正在检索全文…');
      try {
        const search = await sources.fullText.search(q);
        if (!isCurrent()) return;
        const matches = await Promise.all(search.results.slice(0, 10).map((hit) => hit.data()));
        if (!isCurrent()) return;
        items = matches.filter((hit) => isPageEnabled(hit.url));
      } catch {
        if (!isCurrent()) return;
        sources.discardFullText();
        syncStatus();
      }
    }

    if (!items.length) {
      const matches = filterSearchItems(merged, q, activeScope);
      if (matches.length) renderSiteItems(matches, '站内匹配结果');
      else if (!canQuery()) renderUnavailable();
      else renderNoResults(`未找到与「${q}」相关的内容`, activeScope === 'all' ? '清空搜索词' : '重置关键词与范围');
      return;
    }

    resultsEl.innerHTML = `
      <div class="m3e-section-eyebrow">
        <span>全文检索结果</span>
        <span class="m3e-count-pill">${items.length}</span>
      </div>
      <div class="m3e-seg-group surface-mid">
        ${items
          .map(
            (item) => `
          <a href="${escapeHtml(item.url)}" class="search-result-link m3e-seg-item flex min-h-[68px] items-center gap-3.5 py-3 pl-3.5 pr-4">
            <span class="m3e-icon-badge tone-primary h-10 w-10">${svgIcon('article', 18)}</span>
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-bold text-on-surface">${escapeHtml(item.meta?.title || item.url)}</div>
              <div class="mt-0.5 line-clamp-2 text-xs leading-relaxed text-on-surface-variant">${sanitizePagefindExcerpt(item.excerpt)}</div>
            </div>
            ${svgIcon('chevron_right', 18, 'text-on-surface-variant/75')}
          </a>`
          )
          .join('')}
      </div>`;
  };

  const focusTrap = createFocusTrapController(backdrop);

  const openModal = () => {
    window.dispatchEvent(new CustomEvent('lumina:close-overlays', { detail: { except: 'search-modal' } }));
    getApi()?.lockPageScroll?.('search-modal');
    backdrop.dataset.open = 'true';
    backdrop.setAttribute('aria-hidden', 'false');
    focusTrap.activate(input);
    void runQuery(true);
  };

  const closeModal = (restoreFocus = true) => {
    if (backdrop.dataset.open !== 'true') return;
    window.clearTimeout(debounceTimer);
    searchSeq++;
    backdrop.dataset.open = 'false';
    backdrop.setAttribute('aria-hidden', 'true');
    focusTrap.deactivate(restoreFocus);
    getApi()?.unlockPageScroll?.('search-modal', 220);
  };

  scopeButtons.forEach((btn, idx) => {
    btn.addEventListener(
      'click',
      () => {
        setScope(btn.dataset.scope || 'all');
        void runQuery();
      },
      { signal }
    );
    btn.addEventListener(
      'keydown',
      (e) => {
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % scopeButtons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + scopeButtons.length) % scopeButtons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = scopeButtons.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          const target = scopeButtons[nextIdx];
          target.focus();
          setScope(target.dataset.scope || 'all');
          void runQuery();
        }
      },
      { signal }
    );
  });

  retry.addEventListener(
    'click',
    () => {
      input.focus();
      void runQuery(true);
    },
    { signal }
  );

  clearBtn?.addEventListener(
    'click',
    () => {
      input.value = '';
      input.focus();
      void runQuery();
    },
    { signal }
  );

  resultsEl.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-search-reset]')) {
        input.value = '';
        input.focus();
        setScope('all');
        void runQuery();
        return;
      }
      if (target?.closest('.search-result-link')) {
        closeModal();
      }
    },
    { signal }
  );

  input.addEventListener(
    'input',
    () => {
      searchSeq++;
      clearBtn?.classList.toggle('hidden', input.value.trim().length === 0);
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void runQuery();
      }, 140);
    },
    { signal }
  );

  window.addEventListener('lumina:open-search', openModal, { signal });
  window.addEventListener(
    'lumina:close-overlays',
    (e) => {
      const except = (e as CustomEvent<{ except?: string }>)?.detail?.except;
      if (except === 'search-modal') return;
      closeModal(!except);
    },
    { signal }
  );
  closeBtn?.addEventListener('click', () => closeModal(true), { signal });
  backdrop.addEventListener(
    'click',
    (e) => {
      if (e.target === backdrop) closeModal(true);
    },
    { signal }
  );

  document.addEventListener(
    'astro:before-swap',
    () => {
      window.clearTimeout(debounceTimer);
      focusTrap.deactivate(false);
      ac.abort();
    },
    { once: true }
  );

  return openModal;
}
