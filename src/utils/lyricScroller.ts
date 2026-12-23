import type { RichLyricLine } from './musicLyrics';

export interface LyricStageOptions {
  scrollerEl: HTMLElement;
  prefersReducedMotion: MediaQueryList;
  rowTextClass: string;
  transTextClass: string;
  topSpacerClass: string;
  bottomSpacerClass: string;
  emptySubtitleFallback?: string;
  trackOuterWindowScroll?: boolean;
  onLineClick: (timeSec: number) => void;
  signal?: AbortSignal;
}

export interface LyricStageController {
  renderLines: (opts: {
    trackId: string;
    trackTitle: string;
    trackArtist: string;
    lyrics: RichLyricLine[];
    hasWordTiming: boolean;
    showTranslation: boolean;
    showRomaji: boolean;
  }) => void;
  syncActiveLine: (activeIdx: number, currentTime: number, isVisible: boolean) => void;
  syncTime: (currentTime: number, isVisible: boolean) => void;
  destroy: () => void;
}

interface CachedWord {
  el: HTMLElement;
  start: number;
  dur: number;
  state: 0 | 1 | 2; // 0 = unsung (100%), 1 = sweeping, 2 = done (0%)
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * High-refresh-rate (60/120fps) vocal-aligned lyric renderer & critically-damped scroller.
 * - O(1) active line toggling (zero querySelectorAll during playback)
 * - Liquid feathered background-position karaoke sweep touching only words in-flight
 * - Continuous critically-damped scroll interpolation (never hitches on rapid consecutive lines)
 * - Instant zero-fight handoff to native GPU scroll on wheel/touch/pointer
 */
export function mountLyricStage(opts: LyricStageOptions): LyricStageController {
  const {
    scrollerEl,
    prefersReducedMotion,
    rowTextClass,
    transTextClass,
    topSpacerClass,
    bottomSpacerClass,
    emptySubtitleFallback = '',
    trackOuterWindowScroll = false,
    onLineClick,
    signal,
  } = opts;

  let lastSig = '';
  let lastActiveIdx = -1;
  let wasVisible = false;
  let hasWordTiming = false;
  let rowEls: HTMLElement[] = [];
  let activeWords: CachedWord[] = [];

  let userManualScrollUntil = 0;
  let windowScrollQuietUntil = 0;

  // Critically-damped continuous auto-scroll state (replaces choppy browser smooth scroll)
  let scrollRafId = 0;
  let scrollTargetTop = 0;
  let scrollCurrentTop = 0;
  let scrollLastTs = 0;
  let scrollActive = false;

  const stopAutoScroll = () => {
    scrollActive = false;
    if (scrollRafId) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = 0;
    }
    scrollLastTs = 0;
  };

  const stepAutoScroll = (ts: number) => {
    scrollRafId = 0;
    if (!scrollActive) return;
    const now = Date.now();
    if (now <= userManualScrollUntil || now <= windowScrollQuietUntil) {
      stopAutoScroll();
      return;
    }
    const dt = scrollLastTs ? Math.min(0.05, Math.max(0.001, (ts - scrollLastTs) / 1000)) : 1 / 60;
    scrollLastTs = ts;

    const diff = scrollTargetTop - scrollCurrentTop;
    if (Math.abs(diff) <= 0.6) {
      scrollerEl.scrollTop = scrollTargetTop;
      stopAutoScroll();
      return;
    }

    // Critically-damped exponential approach (k = 9.5 -> crisp ~340ms glide, zero overshoot, zero mid-flight hitch)
    const alpha = 1 - Math.exp(-dt * 9.5);
    scrollCurrentTop += diff * alpha;
    scrollerEl.scrollTop = scrollCurrentTop;
    scrollRafId = requestAnimationFrame(stepAutoScroll);
  };

  const scheduleCenterRow = (row: HTMLElement, instant = false) => {
    const now = Date.now();
    if (!instant && (now <= userManualScrollUntil || now <= windowScrollQuietUntil)) return;

    const rect = scrollerEl.getBoundingClientRect();
    if (rect.height <= 0 || rect.bottom <= 0 || rect.top >= window.innerHeight) return;

    const maxScroll = Math.max(0, scrollerEl.scrollHeight - scrollerEl.clientHeight);
    const desired = Math.max(0, Math.min(maxScroll, row.offsetTop - scrollerEl.clientHeight * 0.36));

    if (instant || prefersReducedMotion.matches) {
      stopAutoScroll();
      scrollerEl.scrollTop = desired;
      return;
    }

    if (Math.abs(scrollerEl.scrollTop - desired) <= 1) return;
    scrollTargetTop = desired;
    if (!scrollActive) {
      scrollCurrentTop = scrollerEl.scrollTop;
      scrollActive = true;
      scrollLastTs = 0;
      scrollRafId = requestAnimationFrame(stepAutoScroll);
    }
  };

  const pauseInner = () => {
    userManualScrollUntil = Date.now() + 3500;
    stopAutoScroll();
  };
  const pauseOuter = () => {
    windowScrollQuietUntil = Date.now() + 900;
    stopAutoScroll();
  };

  scrollerEl.addEventListener('wheel', pauseInner, { passive: true, signal });
  scrollerEl.addEventListener('touchstart', pauseInner, { passive: true, signal });
  scrollerEl.addEventListener('touchmove', pauseInner, { passive: true, signal });
  scrollerEl.addEventListener('pointerdown', pauseInner, { passive: true, signal });
  if (trackOuterWindowScroll) {
    window.addEventListener('wheel', pauseOuter, { passive: true, signal });
    window.addEventListener('touchmove', pauseOuter, { passive: true, signal });
    window.addEventListener('scroll', pauseOuter, { passive: true, signal });
  }

  scrollerEl.addEventListener(
    'click',
    (e) => {
      const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-lyric-time]');
      if (!row) return;
      userManualScrollUntil = 0;
      windowScrollQuietUntil = 0;
      onLineClick(Number(row.dataset.lyricTime || 0));
    },
    { signal }
  );

  const syncWords = (cur: number) => {
    if (!hasWordTiming || activeWords.length === 0) return;
    for (let i = 0; i < activeWords.length; i++) {
      const w = activeWords[i];
      if (cur <= w.start) {
        if (w.state !== 0) {
          w.state = 0;
          w.el.style.setProperty('--wpos', '100%');
        }
      } else if (cur >= w.start + w.dur) {
        if (w.state !== 2) {
          w.state = 2;
          w.el.style.setProperty('--wpos', '0%');
        }
      } else {
        w.state = 1;
        const p = (cur - w.start) / w.dur;
        w.el.style.setProperty('--wpos', `${((1 - p) * 100).toFixed(2)}%`);
      }
    }
  };

  const bindActiveWords = (row: HTMLElement | undefined, cur: number) => {
    if (!row || !hasWordTiming) {
      activeWords = [];
      return;
    }
    const spans = row.querySelectorAll<HTMLElement>('.cirrus-lyric-word');
    activeWords = Array.from(spans, (el) => {
      const start = Number(el.dataset.wStart || 0);
      const dur = Math.max(0.04, Number(el.dataset.wDur || 0.2));
      const initialState: 0 | 1 | 2 = cur >= start + dur ? 2 : cur <= start ? 0 : 1;
      const pos =
        initialState === 2
          ? '0%'
          : initialState === 0
            ? '100%'
            : `${((1 - (cur - start) / dur) * 100).toFixed(2)}%`;
      el.style.setProperty('--wpos', pos);
      return { el, start, dur, state: initialState };
    });
  };

  return {
    renderLines({ trackId, trackTitle, trackArtist, lyrics, hasWordTiming: nextHasWord, showTranslation, showRomaji }) {
      const sig = `${trackId}|${lyrics.length}|${showTranslation ? 1 : 0}|${showRomaji ? 1 : 0}`;
      if (sig === lastSig) return;
      lastSig = sig;
      lastActiveIdx = -1;
      hasWordTiming = nextHasWord;
      activeWords = [];
      stopAutoScroll();

      if (lyrics.length === 0) {
        rowEls = [];
        scrollerEl.innerHTML = `<div class="flex h-full flex-col items-center justify-center gap-1.5 py-16 text-center text-sm text-on-surface-variant">
          <p class="font-bold text-on-surface">${escapeHtml(trackTitle || '暂无歌词')}</p>
          <p class="text-xs opacity-80">${escapeHtml(trackArtist || emptySubtitleFallback)}</p>
        </div>`;
        return;
      }

      scrollerEl.innerHTML =
        `<div class="${topSpacerClass}" aria-hidden="true"></div>` +
        lyrics
          .map((line, i) => {
            const primaryHtml =
              line.words && line.words.length > 0
                ? line.words
                    .map(
                      (w) =>
                        `<span class="cirrus-lyric-word" data-w-start="${w.start.toFixed(3)}" data-w-dur="${w.duration.toFixed(3)}">${escapeHtml(w.text)}</span>`
                    )
                    .join('')
                : escapeHtml(line.primary);
            const romaHtml =
              showRomaji && line.romaji
                ? `<span class="mb-0.5 block font-mono text-[11px] font-medium text-on-surface-variant opacity-80">${escapeHtml(line.romaji)}</span>`
                : '';
            const transHtml =
              showTranslation && line.translation
                ? `<span class="${transTextClass}">${escapeHtml(line.translation)}</span>`
                : '';
            return `<button type="button" data-lyric-idx="${i}" data-lyric-time="${line.time.toFixed(3)}" class="cirrus-lyric-row">
              ${romaHtml}
              <span class="${rowTextClass}">${primaryHtml}</span>
              ${transHtml}
            </button>`;
          })
          .join('') +
        `<div class="${bottomSpacerClass}" aria-hidden="true"></div>`;

      rowEls = Array.from(scrollerEl.querySelectorAll<HTMLElement>('.cirrus-lyric-row'));
    },

    syncActiveLine(activeIdx: number, currentTime: number, isVisible: boolean) {
      if (rowEls.length === 0) {
        wasVisible = isVisible;
        return;
      }
      const becameVisible = isVisible && !wasVisible;
      wasVisible = isVisible;
      if (!isVisible) {
        stopAutoScroll();
      }

      const lineChanged = activeIdx !== lastActiveIdx;
      if (lineChanged) {
        const prevIdx = lastActiveIdx;
        lastActiveIdx = activeIdx;
        if (prevIdx >= 0 && rowEls[prevIdx]) {
          rowEls[prevIdx].classList.remove('is-active');
        }
        const activeRow = activeIdx >= 0 ? rowEls[activeIdx] : undefined;
        if (activeRow) {
          activeRow.classList.add('is-active');
          bindActiveWords(activeRow, currentTime);
          if (isVisible) {
            scheduleCenterRow(activeRow, becameVisible);
          }
        } else {
          activeWords = [];
        }
      } else if (becameVisible && lastActiveIdx >= 0 && rowEls[lastActiveIdx]) {
        scheduleCenterRow(rowEls[lastActiveIdx], true);
      }

      if (isVisible) {
        syncWords(currentTime);
      }
    },

    syncTime(currentTime: number, isVisible: boolean) {
      if (!isVisible) return;
      syncWords(currentTime);
    },

    destroy() {
      stopAutoScroll();
      rowEls = [];
      activeWords = [];
    },
  };
}
