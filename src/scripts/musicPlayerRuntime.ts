import {
  getOrCreateMusicEngine,
  type MusicInitConfig,
  type MusicSnapshot,
} from '../utils/musicEngine';
import { applyScopedTokens } from '../utils/musicTheme';
import { getSizedCoverUrl } from '../utils/musicCover';
import { mountLyricStage } from '../utils/lyricScroller';
import { createFocusTrapController } from '../utils/focusTrap';
import { bindStraightVolumeDrag, mountWavyProgress } from '../utils/wavyProgress';

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function syncMusicRouteFlag() {
  document.documentElement.dataset.routeMusic = window.location.pathname.startsWith('/music') ? 'true' : 'false';
}

export function initMusicPlayer(options?: { openInitially?: boolean }) {
  syncMusicRouteFlag();
  const root = document.getElementById('lumina-music-root');
  if (!root || root.dataset.bound === 'true') return;
  if (!document.getElementById('music-fullscreen-overlay')) return;

  const cfg: MusicInitConfig = JSON.parse(root.dataset.musicConfig || '{}');
  const engine = getOrCreateMusicEngine(cfg);
  if (!engine) return;

  // Mini Card & FAB elements
  const card = document.getElementById('music-card');
  const pillToggle = document.getElementById('music-pill-toggle');
  const miniLyricBtn = document.getElementById('music-mini-lyric');
  const miniLyricPrimary = document.getElementById('mini-lyric-primary');
  const miniLyricSecondary = document.getElementById('mini-lyric-secondary');
  const miniLyricStage = document.getElementById('mini-lyric-stage');
  const miniLyricCurrent = document.getElementById('mini-lyric-current');
  const collapseBtn = document.getElementById('music-collapse-btn');
  const styleBtn = document.getElementById('music-style-btn');
  const fullscreenBtn = document.getElementById('music-fullscreen-btn');
  const playBtn = document.getElementById('music-play-btn');
  const prevBtn = document.getElementById('music-prev-btn');
  const nextBtn = document.getElementById('music-next-btn');
  const muteBtn = document.getElementById('music-mute-btn');
  const volumeWrap = document.getElementById('music-volume-wrap');
  const volumeSlider = document.getElementById('music-volume-slider') as HTMLInputElement | null;
  const volumeLabel = document.getElementById('music-volume-label');
  const modeBtn = document.getElementById('music-mode-btn');
  const coverEl = document.getElementById('music-cover') as HTMLImageElement | null;
  const titleEl = document.getElementById('music-title');
  const artistEl = document.getElementById('music-artist');
  const lyricStageEl = document.getElementById('music-lyric-stage');
  const lyricCurrentEl = document.getElementById('music-lyric-current');
  const lyricPrimaryEl = document.getElementById('music-lyric-primary');
  const lyricSecondaryEl = document.getElementById('music-lyric-secondary');
  const lyricBox = document.getElementById('music-lyric-box');
  const statusHintEl = document.getElementById('music-status-hint');
  const fabShape = root.querySelector('.music-fab-shape');
  const curEl = document.getElementById('music-time-cur');
  const durEl = document.getElementById('music-time-dur');
  const trackBar = document.getElementById('music-progress-track');
  const progressWaveSvg = document.getElementById('music-progress-wave-svg') as SVGSVGElement | null;
  const progressWavePath = document.getElementById('music-progress-wave-path') as SVGPathElement | null;
  const filterInput = document.getElementById('music-playlist-filter') as HTMLInputElement | null;
  const countBadge = document.getElementById('music-count-badge');
  const rowsContainer = document.getElementById('music-playlist-rows');
  const cardPlaylistsEl = document.getElementById('music-card-playlists');
  const hallLink = document.getElementById('music-hall-link');

  // Fullscreen Cirrus Stage elements
  const fsOverlay = document.getElementById('music-fullscreen-overlay');
  const fsCloseBtn = document.getElementById('fs-close-btn');
  const fsPlaylistLabel = document.getElementById('fs-playlist-label');
  const fsRoomBadge = document.getElementById('fs-room-badge');
  const fsStyleAmbient = document.getElementById('fs-style-ambient');
  const fsStyleMonet = document.getElementById('fs-style-monet');
  const fsSyncSiteBtn = document.getElementById('fs-sync-site-btn');
  const fsOpenHallBtn = document.getElementById('fs-open-hall-btn');
  const fsCoverEl = document.getElementById('fs-cover') as HTMLImageElement | null;
  const fsTitleEl = document.getElementById('fs-title');
  const fsArtistEl = document.getElementById('fs-artist');
  const fsTrackBar = document.getElementById('fs-progress-track');
  const fsWaveSvg = document.getElementById('fs-progress-wave-svg') as SVGSVGElement | null;
  const fsWavePath = document.getElementById('fs-progress-wave-path') as SVGPathElement | null;
  const fsCurEl = document.getElementById('fs-time-cur');
  const fsDurEl = document.getElementById('fs-time-dur');
  const fsModeBtn = document.getElementById('fs-mode-btn');
  const fsPrevBtn = document.getElementById('fs-prev-btn');
  const fsPlayBtn = document.getElementById('fs-play-btn');
  const fsNextBtn = document.getElementById('fs-next-btn');
  const fsMuteBtn = document.getElementById('fs-mute-btn');
  const fsVolumeWrap = document.getElementById('fs-volume-wrap');
  const fsVolumeSlider = document.getElementById('fs-volume-slider') as HTMLInputElement | null;
  const fsVolumeLabel = document.getElementById('fs-volume-label');
  const fsTabLyrics = document.getElementById('fs-tab-lyrics');
  const fsTabQueue = document.getElementById('fs-tab-queue');
  const fsLyricToggles = document.getElementById('fs-lyric-toggles');
  const fsToggleTrans = document.getElementById('fs-toggle-trans');
  const fsToggleRoma = document.getElementById('fs-toggle-roma');
  const fsLyricsScroller = document.getElementById('fs-lyrics-scroller');
  const fsFocusTrap = fsOverlay ? createFocusTrapController(fsOverlay) : null;
  let wasFsOpen = false;
  const fsQueueScroller = document.getElementById('fs-queue-scroller');

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let isOpen = false;
  let filterQuery = '';
  let fsRightTab: 'lyrics' | 'queue' = 'lyrics';
  let lastLyricKey = '';
  let lastPlaylistSignature = '';
  let lastQueueSignature = '';
  let lastPaletteKey = '';
  let lastMiniCurSec = -1;
  let lastMiniDurSec = -1;
  const fsLyricsViewport = document.getElementById('fs-lyrics-viewport');

  const fsLyricStage = fsLyricsScroller
    ? mountLyricStage({
        scrollerEl: fsLyricsScroller,
        prefersReducedMotion,
        rowTextClass: 'block text-base font-extrabold leading-snug sm:text-lg',
        transTextClass: 'mt-1 block text-xs font-medium text-primary sm:text-sm',
        topSpacerClass: 'h-14',
        bottomSpacerClass: 'h-24',
        emptySubtitleFallback: '静心聆听旋律',
        trackOuterWindowScroll: false,
        onLineClick: (tSec) => {
          engine.seekTo(tSec);
          if (!engine.getSnapshot().isPlaying) {
            void engine.playCurrentTrack();
          }
        },
      })
    : null;

  // Pure-GPU Wavy Progress controllers (mini card + fullscreen stage)
  const miniWavy = trackBar
    ? mountWavyProgress({
        trackEl: trackBar,
        svgEl: progressWaveSvg,
        pathEl: progressWavePath,
        curTimeEl: curEl,
        getAudio: () => engine.audio,
        onSeekCommit: (sec) => engine.seekTo(sec),
      })
    : null;

  const fsWavy = fsTrackBar
    ? mountWavyProgress({
        trackEl: fsTrackBar,
        svgEl: fsWaveSvg,
        pathEl: fsWavePath,
        curTimeEl: fsCurEl,
        getAudio: () => engine.audio,
        onSeekCommit: (sec) => engine.seekTo(sec),
      })
    : null;

  // Straight 3px M3E Volume drags (120Hz stepless pointer-capture + live percentage)
  if (volumeWrap) {
    bindStraightVolumeDrag(
      volumeWrap,
      volumeSlider,
      (vol, persist) => engine.setVolume(vol, persist),
      undefined,
      volumeLabel
    );
  }
  if (fsVolumeWrap) {
    bindStraightVolumeDrag(
      fsVolumeWrap,
      fsVolumeSlider,
      (vol, persist) => engine.setVolume(vol, persist),
      undefined,
      fsVolumeLabel
    );
  }

  // Cover error fallbacks
  const attachCoverFallback = (img: HTMLImageElement | null) => {
    img?.addEventListener('error', () => {
      if (!img.src.endsWith('/images/cover-m3.jpg')) {
        img.src = '/images/cover-m3.jpg';
      }
    });
  };
  attachCoverFallback(coverEl);
  attachCoverFallback(fsCoverEl);

  // Width-locked smooth crossfade for mini card + floating bilingual lyric pill (AGENTS.md invariant)
  interface LyricTransitionSlot {
    inAnim: Animation | null;
    outAnim: Animation | null;
    ghost: HTMLElement | null;
    resizeAnim: Animation | null;
  }
  const panelLyricSlot: LyricTransitionSlot = { inAnim: null, outAnim: null, ghost: null, resizeAnim: null };
  const miniLyricSlot: LyricTransitionSlot = { inAnim: null, outAnim: null, ghost: null, resizeAnim: null };

  const clearLyricSlot = (
    slot: LyricTransitionSlot,
    stageEl?: HTMLElement | null,
    currentEl?: HTMLElement | null
  ) => {
    slot.inAnim?.cancel();
    slot.inAnim = null;
    slot.outAnim?.cancel();
    slot.outAnim = null;
    slot.ghost?.remove();
    slot.ghost = null;
    slot.resizeAnim?.cancel();
    slot.resizeAnim = null;
    if (stageEl) {
      stageEl.style.width = '';
      stageEl.style.height = '';
    }
    if (currentEl) {
      currentEl.style.width = '';
    }
  };

  const ceilSubpx = (v: number): number => Math.ceil(v * 100) / 100;

  const crossfadeLyricSlot = (
    slot: LyricTransitionSlot,
    stageEl: HTMLElement | null,
    currentEl: HTMLElement | null,
    primaryEl: HTMLElement | null,
    secondaryEl: HTMLElement | null,
    primary: string,
    secondary: string,
    opts: { animate: boolean; isBlockSecondary?: boolean; resizeStage?: boolean }
  ) => {
    if (!primaryEl) return;
    const shouldAnimate =
      opts.animate &&
      !prefersReducedMotion.matches &&
      Boolean(stageEl && currentEl && (primaryEl.textContent || '').trim());

    let startStageW = 0;
    let startStageH = 0;
    let prevOpacity = 1;
    let ghost: HTMLElement | null = null;

    if (shouldAnimate && stageEl && currentEl) {
      const csStage = getComputedStyle(stageEl);
      startStageW = parseFloat(csStage.width) || stageEl.offsetWidth;
      startStageH = parseFloat(csStage.height) || stageEl.offsetHeight;

      const csCur = getComputedStyle(currentEl);
      const prevCurW = parseFloat(csCur.width) || currentEl.offsetWidth;
      const prevCurH = parseFloat(csCur.height) || currentEl.offsetHeight;
      const prevTop = currentEl.offsetTop;
      const prevLeft = currentEl.offsetLeft;
      const rawOpacity = parseFloat(csCur.opacity);
      prevOpacity = Number.isFinite(rawOpacity) && rawOpacity > 0.05 ? rawOpacity : 1;

      ghost = currentEl.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('id');
      ghost.removeAttribute('style');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      ghost.classList.add('music-lyric-ghost');
      ghost.style.top = `${prevTop}px`;
      ghost.style.left = `${prevLeft}px`;
      if (prevCurW > 0) ghost.style.width = `${ceilSubpx(prevCurW)}px`;
      if (prevCurH > 0) ghost.style.height = `${ceilSubpx(prevCurH)}px`;
    }

    clearLyricSlot(slot, stageEl, currentEl);

    primaryEl.textContent = primary;
    if (secondaryEl) {
      secondaryEl.textContent = secondary;
      secondaryEl.classList.toggle('hidden', !secondary);
      if (opts.isBlockSecondary) {
        secondaryEl.classList.toggle('block', Boolean(secondary));
      }
    }

    if (!shouldAnimate || !stageEl || !currentEl) return;

    if (opts.resizeStage && startStageW > 0 && startStageH > 0) {
      const nextCs = getComputedStyle(stageEl);
      const nextStageW = ceilSubpx(parseFloat(nextCs.width) || stageEl.offsetWidth);
      const nextStageH = ceilSubpx(parseFloat(nextCs.height) || stageEl.offsetHeight);
      const needResize =
        nextStageW > 0 &&
        nextStageH > 0 &&
        (Math.abs(nextStageW - startStageW) > 0.75 || Math.abs(nextStageH - startStageH) > 0.75);

      if (needResize) {
        currentEl.style.width = `${nextStageW}px`;
        stageEl.style.width = `${nextStageW}px`;
        stageEl.style.height = `${nextStageH}px`;
        const rAnim = stageEl.animate(
          [
            { width: `${startStageW}px`, height: `${startStageH}px` },
            { width: `${nextStageW}px`, height: `${nextStageH}px` },
          ],
          { duration: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        );
        slot.resizeAnim = rAnim;
        rAnim.onfinish = () => {
          if (slot.resizeAnim === rAnim) {
            stageEl.style.width = '';
            stageEl.style.height = '';
            currentEl.style.width = '';
            slot.resizeAnim = null;
          }
        };
      }
    }

    if (ghost) {
      stageEl.appendChild(ghost);
      slot.ghost = ghost;
      const outAnim = ghost.animate(
        [
          { opacity: prevOpacity, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: 'translate3d(0, -7px, 0)' },
        ],
        { duration: 190, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
      );
      slot.outAnim = outAnim;
      outAnim.onfinish = () => {
        ghost?.remove();
        if (slot.ghost === ghost) slot.ghost = null;
        if (slot.outAnim === outAnim) slot.outAnim = null;
      };
    }

    const inAnim = currentEl.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 7px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
    );
    slot.inAnim = inAnim;
    inAnim.onfinish = () => {
      if (slot.inAnim === inAnim) slot.inAnim = null;
    };
  };

  const setLyricDisplay = (primary: string, secondary: string, isPlaying: boolean, miniVisible: boolean) => {
    const key = `${primary}\u0000${secondary}`;
    if (key === lastLyricKey) return;
    const hadPrevious = lastLyricKey !== '';
    lastLyricKey = key;
    if (lyricBox) lyricBox.scrollTop = 0;

    crossfadeLyricSlot(panelLyricSlot, lyricStageEl, lyricCurrentEl, lyricPrimaryEl, lyricSecondaryEl, primary, secondary, {
      animate: hadPrevious && isOpen,
    });
    if (miniVisible) {
      crossfadeLyricSlot(
        miniLyricSlot,
        miniLyricStage,
        miniLyricCurrent,
        miniLyricPrimary,
        miniLyricSecondary,
        primary,
        secondary,
        { animate: hadPrevious && isPlaying, isBlockSecondary: true, resizeStage: true }
      );
    } else {
      if (miniLyricPrimary) miniLyricPrimary.textContent = primary;
      if (miniLyricSecondary) {
        miniLyricSecondary.textContent = secondary;
        miniLyricSecondary.classList.toggle('hidden', !secondary);
      }
    }
  };

  const syncCover = (img: HTMLImageElement | null, track: MusicSnapshot['currentTrack'], size: number) => {
    if (!img) return;
    const src = track ? getSizedCoverUrl(track.cover, size) : '/images/cover-m3.jpg';
    if (img.dataset.src !== src) {
      img.dataset.src = src;
      img.src = src;
    }
    const alt = track?.title || '专辑封面';
    if (img.alt !== alt) img.alt = alt;
  };

  const syncCardOpenState = () => {
    if (card) {
      card.dataset.open = isOpen ? 'true' : 'false';
      card.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
    if (pillToggle) {
      pillToggle.dataset.open = isOpen ? 'true' : 'false';
      pillToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
    document.documentElement.dataset.musicOpen = isOpen ? 'true' : 'false';
    window.dispatchEvent(new CustomEvent('lumina:music-open-changed'));
    const snap = engine.getSnapshot();
    if (isOpen) syncCover(coverEl, snap.currentTrack, 240);
    const showMini = !isOpen && snap.isPlaying && !snap.isFullscreenOpen;
    if (miniLyricBtn) miniLyricBtn.dataset.visible = showMini ? 'true' : 'false';
    if (!showMini) clearLyricSlot(miniLyricSlot, miniLyricStage, miniLyricCurrent);
    if (!isOpen) clearLyricSlot(panelLyricSlot, lyricStageEl, lyricCurrentEl);
    miniWavy?.setActive(isOpen);
  };

  const syncModeButton = (btn: HTMLElement | null, mode: MusicSnapshot['prefs']['playbackMode']) => {
    if (!btn) return;
    btn.querySelector('.mode-repeat')?.classList.toggle('hidden', mode !== 'repeat');
    btn.querySelector('.mode-shuffle')?.classList.toggle('hidden', mode !== 'shuffle');
    btn.querySelector('.mode-repeat-one')?.classList.toggle('hidden', mode !== 'repeat_one');
    btn.classList.toggle('tonal', mode !== 'repeat');
    const labels = { repeat: '顺序循环', shuffle: '随机播放', repeat_one: '单曲循环' };
    btn.title = labels[mode];
    btn.setAttribute('aria-label', `当前：${labels[mode]}（点击切换）`);
  };

  const syncFsRightTabUI = () => {
    const isLyrics = fsRightTab === 'lyrics';
    fsLyricsViewport?.classList.toggle('hidden', !isLyrics);
    fsQueueScroller?.classList.toggle('hidden', isLyrics);
    fsLyricToggles?.classList.toggle('hidden', !isLyrics);
    if (fsTabLyrics) fsTabLyrics.dataset.active = isLyrics ? 'true' : 'false';
    if (fsTabQueue) fsTabQueue.dataset.active = !isLyrics ? 'true' : 'false';
  };

  const renderMiniPlaylists = (snap: MusicSnapshot) => {
    if (!cardPlaylistsEl) return;
    if (snap.playlists.length <= 1) {
      cardPlaylistsEl.classList.add('hidden');
      cardPlaylistsEl.classList.remove('flex');
      return;
    }
    cardPlaylistsEl.classList.remove('hidden');
    cardPlaylistsEl.classList.add('flex');
    cardPlaylistsEl.innerHTML = snap.playlists
      .map((pl) => {
        const active = pl.id === snap.activePlaylistId;
        return `<button type="button" data-pl-id="${escapeHtml(pl.id)}" class="h-6 shrink-0 rounded-full px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
          active
            ? 'bg-primary text-on-primary'
            : 'bg-surface-container-highest text-on-surface-variant hover:text-on-surface'
        }">${escapeHtml(pl.name)}</button>`;
      })
      .join('');
  };

  const renderMiniTrackRows = (snap: MusicSnapshot) => {
    if (!rowsContainer) return;
    const kw = filterQuery.trim().toLowerCase();
    const filtered = snap.tracks
      .map((t, idx) => ({ t, idx }))
      .filter(({ t }) => !kw || t.title.toLowerCase().includes(kw) || t.artist.toLowerCase().includes(kw));

    if (countBadge) {
      countBadge.textContent = kw ? `${filtered.length}/${snap.tracks.length}` : `${snap.tracks.length} 首`;
    }

    if (snap.tracks.length === 0) {
      if (snap.isLoadingPlaylist) {
        rowsContainer.innerHTML = `<div class="py-5 text-center text-xs text-on-surface-variant">正在同步歌单...</div>`;
      } else {
        rowsContainer.innerHTML = `
          <div class="flex flex-col items-center gap-2 py-5 text-center">
            <span class="text-xs text-on-surface-variant">${escapeHtml(snap.statusHint || '歌单暂未加载')}</span>
            <button type="button" data-mini-retry-pl="1" class="rounded-full bg-primary-container px-3 py-1 text-[11px] font-bold text-on-primary-container cursor-pointer">
              重新加载
            </button>
          </div>
        `;
      }
      return;
    }

    if (filtered.length === 0) {
      rowsContainer.innerHTML = `<div class="py-5 text-center text-xs text-on-surface-variant">未匹配到相关歌曲</div>`;
      return;
    }

    rowsContainer.innerHTML = filtered
      .map(({ t, idx }) => {
        const active = idx === snap.currentIdx;
        return `
          <div class="group flex items-center gap-1 rounded-xl pr-1 transition-colors ${
            active ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface hover:bg-surface-container-highest'
          }">
            <button
              type="button"
              data-track-index="${idx}"
              class="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-xs cursor-pointer ${active ? 'font-bold' : ''}"
            >
              <span class="m3e-tabular w-5 shrink-0 font-mono text-[10px] opacity-70">${String(idx + 1).padStart(2, '0')}</span>
              <span class="min-w-0 flex-1 truncate">${escapeHtml(t.title)}</span>
              <span class="max-w-[82px] shrink-0 truncate text-[11px] opacity-75">${escapeHtml(t.artist)}</span>
            </button>
            ${
              active
                ? ''
                : `<button type="button" data-play-next-idx="${idx}" title="设为下一首播放" aria-label="下一首播放" class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-on-surface-variant opacity-75 transition-all hover:bg-primary-container hover:text-on-primary-container focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 cursor-pointer">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 10h11v2H3v-2zm0-4h11v2H3V6zm0 8h7v2H3v-2zm13-1v8l6-4-6-4z"/></svg>
                  </button>`
            }
          </div>
        `;
      })
      .join('');
  };

  const renderFsLyrics = (snap: MusicSnapshot) => {
    fsLyricStage?.renderLines({
      trackId: snap.currentTrack?.id || '',
      trackTitle: snap.currentTrack?.title || '纯音乐 / 暂无歌词',
      trackArtist: snap.currentTrack?.artist || '',
      lyrics: snap.lyrics,
      hasWordTiming: snap.hasWordTiming,
      showTranslation: snap.prefs.showTranslation,
      showRomaji: snap.prefs.showRomaji,
    });
  };

  const syncFsLyricActive = (snap: MusicSnapshot) => {
    const visible = snap.isFullscreenOpen && fsRightTab === 'lyrics';
    fsLyricStage?.syncActiveLine(snap.activeLyricIdx, snap.currentTime, visible);
  };

  const renderFsQueue = (snap: MusicSnapshot) => {
    if (!fsQueueScroller) return;
    const sig = `${snap.activePlaylistId}|${snap.currentIdx}|${snap.tracksVersion}|${snap.isLoadingPlaylist ? 1 : 0}|${snap.tracks.length === 0 ? snap.statusHint : ''}`;
    if (sig === lastQueueSignature) return;
    lastQueueSignature = sig;

    if (snap.tracks.length === 0) {
      if (snap.isLoadingPlaylist) {
        fsQueueScroller.innerHTML = `<div class="py-12 text-center text-xs text-on-surface-variant">正在同步网易云歌单...</div>`;
      } else {
        fsQueueScroller.innerHTML = `
          <div class="flex flex-col items-center gap-3 py-12 text-center">
            <span class="text-xs text-on-surface-variant">${escapeHtml(snap.statusHint || '歌单暂未加载')}</span>
            <button type="button" data-fs-retry-pl="1" class="md3-btn md3-btn-tonal h-9 px-4 text-xs">
              <span>重新加载歌单</span>
            </button>
          </div>
        `;
      }
      return;
    }

    fsQueueScroller.innerHTML = snap.tracks
      .map((t, idx) => {
        const active = idx === snap.currentIdx;
        return `
          <div class="flex items-center gap-2 rounded-2xl px-2.5 py-2 transition-colors ${
            active ? 'bg-secondary-container text-on-secondary-container' : 'hover:bg-surface-container-highest/75'
          }">
            <button type="button" data-fs-play-idx="${idx}" class="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer">
              <span class="m3e-tabular w-6 shrink-0 font-mono text-[11px] opacity-70">${String(idx + 1).padStart(2, '0')}</span>
              <img src="${escapeHtml(getSizedCoverUrl(t.cover, 160))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="h-9 w-9 shrink-0 rounded-xl object-cover" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-xs font-bold">${escapeHtml(t.title)}</span>
                <span class="block truncate text-[11px] opacity-75">${escapeHtml(t.artist)}</span>
              </span>
            </button>
            <div class="flex shrink-0 items-center gap-0.5">
              ${
                idx > 0
                  ? `<button type="button" data-fs-move-from="${idx}" data-fs-move-to="${idx - 1}" class="md3-icon-btn h-7 w-7" title="上移" aria-label="上移"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"/></svg></button>`
                  : ''
              }
              ${
                idx < snap.tracks.length - 1
                  ? `<button type="button" data-fs-move-from="${idx}" data-fs-move-to="${idx + 1}" class="md3-icon-btn h-7 w-7" title="下移" aria-label="下移"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z"/></svg></button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  };

  const syncScopedCoverVisuals = (snap: MusicSnapshot) => {
    const isDark = document.documentElement.classList.contains('dark');
    const key = `${snap.palette.seedHex}|${isDark ? 1 : 0}|${snap.prefs.visualStyle}`;
    if (key === lastPaletteKey) return;
    lastPaletteKey = key;

    const tokens = engine.getScopedTokens(isDark);
    const ambient = engine.getAmbientColors(isDark);
    const targets = [card, fsOverlay];
    for (const el of targets) {
      if (!el) continue;
      el.dataset.visual = snap.prefs.visualStyle;
      applyScopedTokens(el, tokens);
      el.style.setProperty('--cirrus-c1', ambient.c1);
      el.style.setProperty('--cirrus-c2', ambient.c2);
      el.style.setProperty('--cirrus-c3', ambient.c3);
      el.style.setProperty('--cirrus-base', ambient.base);
    }

    const isAmbient = snap.prefs.visualStyle === 'ambient';
    if (fsStyleAmbient) fsStyleAmbient.dataset.active = isAmbient ? 'true' : 'false';
    if (fsStyleMonet) fsStyleMonet.dataset.active = !isAmbient ? 'true' : 'false';
    styleBtn?.classList.toggle('tonal', isAmbient);
  };

  const renderSnapshot = (snap: MusicSnapshot) => {
    syncScopedCoverVisuals(snap);
    const t = snap.currentTrack;
    if (isOpen) syncCover(coverEl, t, 240);
    if (snap.isFullscreenOpen) syncCover(fsCoverEl, t, 800);

    if (t) {
      if (titleEl) titleEl.textContent = t.title;
      if (artistEl) artistEl.textContent = `${t.artist} · ${t.album}`;
      if (fsTitleEl) fsTitleEl.textContent = t.title;
      if (fsArtistEl) fsArtistEl.textContent = `${t.artist} · ${t.album}`;
      if (pillToggle) pillToggle.title = snap.isPlaying ? `正在播放：${t.title}` : `音乐播放器 · ${t.title}`;
    } else {
      const emptyTitle = snap.isLoadingPlaylist ? '网易云歌单加载中...' : '暂无曲目';
      const emptyArtist = snap.isLoadingPlaylist ? 'NetEase Cloud Music' : '前往 Netease Music(雾 刷新或导入';
      if (titleEl) titleEl.textContent = emptyTitle;
      if (artistEl) artistEl.textContent = emptyArtist;
      if (fsTitleEl) fsTitleEl.textContent = emptyTitle;
      if (fsArtistEl) fsArtistEl.textContent = emptyArtist;
      if (pillToggle) pillToggle.title = '音乐播放器';
    }

    if (statusHintEl) statusHintEl.textContent = snap.statusHint;
    const activePl = snap.playlists.find((p) => p.id === snap.activePlaylistId);
    if (fsPlaylistLabel) fsPlaylistLabel.textContent = activePl?.name || 'Sonetto Music';
    if (fsRoomBadge) {
      fsRoomBadge.classList.toggle('hidden', !snap.room.active);
      if (snap.room.active) {
        const others = (snap.room.members || []).filter((m) => !m.isSelf);
        fsRoomBadge.textContent =
          others.length === 1
            ? `一起听 · 房间 ${snap.room.code} · 与 ${others[0].name}`
            : others.length > 1
              ? `一起听 · 房间 ${snap.room.code} · 与 ${others[0].name} 等 ${snap.room.listenerCount} 人`
              : `一起听 · 房间 ${snap.room.code} (${snap.room.listenerCount}人)`;
      }
    }

    // Progress & time
    const dur = snap.duration;
    const ratio = dur > 0 ? Math.max(0, Math.min(1, snap.currentTime / dur)) : 0;
    if (curEl) curEl.textContent = formatSec(snap.currentTime);
    if (durEl) durEl.textContent = dur > 0 ? formatSec(dur) : '--:--';
    if (fsCurEl) fsCurEl.textContent = formatSec(snap.currentTime);
    if (fsDurEl) fsDurEl.textContent = dur > 0 ? formatSec(dur) : '--:--';
    miniWavy?.setPlaying(snap.isPlaying);
    miniWavy?.syncProgress(ratio, dur, snap.isPlaying);
    fsWavy?.setPlaying(snap.isPlaying);
    fsWavy?.syncProgress(ratio, dur, snap.isPlaying);

    // Play / Pause states
    for (const b of [playBtn, fsPlayBtn]) {
      if (!b) continue;
      b.dataset.playing = snap.isPlaying ? 'true' : 'false';
      b.querySelector('.icon-play')?.classList.toggle('hidden', snap.isPlaying);
      b.querySelector('.icon-pause')?.classList.toggle('hidden', !snap.isPlaying);
    }
    fabShape?.classList.toggle('m3e-spin-expressive', snap.isPlaying);
    fsCoverEl?.classList.toggle('scale-[1.03]', snap.isPlaying);

    // Mini lyric visibility
    const showMini = !isOpen && snap.isPlaying && !snap.isFullscreenOpen;
    if (miniLyricBtn) miniLyricBtn.dataset.visible = showMini ? 'true' : 'false';
    if (!showMini) clearLyricSlot(miniLyricSlot, miniLyricStage, miniLyricCurrent);

    // Mute & volume bars
    const effectiveVol = snap.isMuted ? 0 : snap.volume;
    const volPct = Math.round(effectiveVol * 100);
    for (const mb of [muteBtn, fsMuteBtn]) {
      mb?.querySelector('.vol-on')?.classList.toggle('hidden', effectiveVol <= 0.005);
      mb?.querySelector('.vol-off')?.classList.toggle('hidden', !(effectiveVol <= 0.005));
    }
    if (volumeWrap && !volumeWrap.classList.contains('is-dragging')) {
      volumeWrap.style.setProperty('--p', effectiveVol.toFixed(6));
      if (volumeSlider) volumeSlider.value = String(volPct);
      if (volumeLabel) volumeLabel.textContent = `${volPct}%`;
    }
    if (fsVolumeWrap && !fsVolumeWrap.classList.contains('is-dragging')) {
      fsVolumeWrap.style.setProperty('--p', effectiveVol.toFixed(6));
      if (fsVolumeSlider) fsVolumeSlider.value = String(volPct);
      if (fsVolumeLabel) fsVolumeLabel.textContent = `${volPct}%`;
    }

    // Loop mode buttons
    syncModeButton(modeBtn, snap.prefs.playbackMode);
    syncModeButton(fsModeBtn, snap.prefs.playbackMode);

    // Toggle chips in fullscreen
    fsSyncSiteBtn?.classList.toggle('active', snap.prefs.syncSiteTheme);
    fsToggleTrans?.classList.toggle('active', snap.prefs.showTranslation);
    fsToggleRoma?.classList.toggle('active', snap.prefs.showRomaji);

    // Fullscreen visibility
    if (fsOverlay) {
      fsOverlay.dataset.open = snap.isFullscreenOpen ? 'true' : 'false';
      fsOverlay.setAttribute('aria-hidden', snap.isFullscreenOpen ? 'false' : 'true');
      if (snap.isFullscreenOpen && !wasFsOpen) {
        wasFsOpen = true;
        fsFocusTrap?.activate(fsCloseBtn);
      } else if (!snap.isFullscreenOpen && wasFsOpen) {
        wasFsOpen = false;
        fsFocusTrap?.deactivate(true);
      }
    }
    fsWavy?.setActive(snap.isFullscreenOpen);

    // Active mini lyric display (skip reflow & WAAPI animations when hidden on /music or fullscreen)
    const miniVisible = showMini && document.documentElement.dataset.routeMusic !== 'true';
    const activeLine = snap.lyrics[snap.activeLyricIdx];
    if (activeLine) {
      const secondary =
        (snap.prefs.showTranslation && activeLine.translation) ||
        (snap.prefs.showRomaji && activeLine.romaji) ||
        '';
      setLyricDisplay(activeLine.primary, secondary, snap.isPlaying, miniVisible);
    } else if (t) {
      setLyricDisplay(`♪ ${t.title}`, t.artist, snap.isPlaying, miniVisible);
    } else {
      setLyricDisplay(snap.isLoadingPlaylist ? '正在同步歌单...' : 'Tranquil Repose', '', false, false);
    }

    // Playlist rows & tabs (only rebuild DOM when list/index/filter actually changes)
    const plSig = `${snap.activePlaylistId}|${snap.currentIdx}|${filterQuery}|${snap.playlists.length}|${snap.tracksVersion}|${snap.isLoadingPlaylist ? 1 : 0}|${snap.tracks.length === 0 ? snap.statusHint : ''}`;
    if (plSig !== lastPlaylistSignature) {
      lastPlaylistSignature = plSig;
      renderMiniPlaylists(snap);
      renderMiniTrackRows(snap);
    }

    if (snap.isFullscreenOpen) {
      renderFsLyrics(snap);
      syncFsLyricActive(snap);
      if (fsRightTab === 'queue') {
        renderFsQueue(snap);
      }
    } else {
      fsLyricStage?.syncActiveLine(snap.activeLyricIdx, snap.currentTime, false);
    }
  };

  // Event bindings
  pillToggle?.addEventListener('click', () => {
    isOpen = !isOpen;
    if (isOpen) void engine.ensurePlaylistLoaded();
    syncCardOpenState();
  });
  miniLyricBtn?.addEventListener('click', () => {
    isOpen = true;
    void engine.ensurePlaylistLoaded();
    syncCardOpenState();
  });
  collapseBtn?.addEventListener('click', () => {
    isOpen = false;
    syncCardOpenState();
  });
  hallLink?.addEventListener('click', () => {
    isOpen = false;
    syncCardOpenState();
  });
  fsOpenHallBtn?.addEventListener('click', () => {
    engine.setFullscreenOpen(false);
  });
  styleBtn?.addEventListener('click', () => {
    const next = engine.getSnapshot().prefs.visualStyle === 'ambient' ? 'monet' : 'ambient';
    engine.updatePrefs({ visualStyle: next });
  });
  const openFullscreen = () => {
    isOpen = false;
    syncCardOpenState();
    engine.setFullscreenOpen(true);
  };
  fullscreenBtn?.addEventListener('click', openFullscreen);
  lyricBox?.addEventListener('click', openFullscreen);
  lyricBox?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openFullscreen();
    }
  });
  const closeFullscreen = (e?: Event) => {
    e?.stopPropagation();
    engine.setFullscreenOpen(false);
    if (fsOverlay) {
      fsOverlay.dataset.open = 'false';
      fsOverlay.setAttribute('aria-hidden', 'true');
    }
  };
  fsCloseBtn?.addEventListener('click', closeFullscreen);
  fsOverlay?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement | null)?.closest('#fs-close-btn')) {
      closeFullscreen(e);
    }
  });

  fsStyleAmbient?.addEventListener('click', () => engine.updatePrefs({ visualStyle: 'ambient' }));
  fsStyleMonet?.addEventListener('click', () => engine.updatePrefs({ visualStyle: 'monet' }));
  fsSyncSiteBtn?.addEventListener('click', () => {
    engine.updatePrefs({ syncSiteTheme: !engine.getSnapshot().prefs.syncSiteTheme });
  });
  fsToggleTrans?.addEventListener('click', () => {
    engine.updatePrefs({ showTranslation: !engine.getSnapshot().prefs.showTranslation });
  });
  fsToggleRoma?.addEventListener('click', () => {
    engine.updatePrefs({ showRomaji: !engine.getSnapshot().prefs.showRomaji });
  });

  fsTabLyrics?.addEventListener('click', () => {
    fsRightTab = 'lyrics';
    syncFsRightTabUI();
    const s = engine.getSnapshot();
    renderFsLyrics(s);
    syncFsLyricActive(s);
  });
  fsTabQueue?.addEventListener('click', () => {
    fsRightTab = 'queue';
    syncFsRightTabUI();
    const s = engine.getSnapshot();
    fsLyricStage?.syncActiveLine(s.activeLyricIdx, s.currentTime, false);
    renderFsQueue(s);
  });

  fsQueueScroller?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest<HTMLElement>('[data-fs-retry-pl]')) {
      void engine.loadPlaylist(engine.getSnapshot().activePlaylistId, true, false);
      return;
    }
    const moveBtn = target?.closest<HTMLElement>('[data-fs-move-from]');
    if (moveBtn) {
      engine.moveTrack(Number(moveBtn.dataset.fsMoveFrom), Number(moveBtn.dataset.fsMoveTo));
      return;
    }
    const playRow = target?.closest<HTMLElement>('[data-fs-play-idx]');
    if (playRow) {
      engine.selectTrack(Number(playRow.dataset.fsPlayIdx), true);
    }
  });

  window.addEventListener('lumina:close-overlays', () => {
    if (engine.getSnapshot().isFullscreenOpen || fsOverlay?.dataset.open === 'true') {
      closeFullscreen();
    }
    if (isOpen) {
      isOpen = false;
      syncCardOpenState();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (!isOpen) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const target = e.target as Node | null;
    const insideMusic = path.includes(root) || (target !== null && root.contains(target));
    if (!insideMusic) {
      isOpen = false;
      syncCardOpenState();
    }
  });

  playBtn?.addEventListener('click', () => engine.togglePlay());
  fsPlayBtn?.addEventListener('click', () => engine.togglePlay());
  prevBtn?.addEventListener('click', () => engine.prev());
  fsPrevBtn?.addEventListener('click', () => engine.prev());
  nextBtn?.addEventListener('click', () => engine.next());
  fsNextBtn?.addEventListener('click', () => engine.next());
  muteBtn?.addEventListener('click', () => engine.toggleMute());
  fsMuteBtn?.addEventListener('click', () => engine.toggleMute());
  modeBtn?.addEventListener('click', () => engine.cyclePlaybackMode());
  fsModeBtn?.addEventListener('click', () => engine.cyclePlaybackMode());

  filterInput?.addEventListener('input', () => {
    filterQuery = filterInput.value;
    lastPlaylistSignature = '';
    renderMiniTrackRows(engine.getSnapshot());
  });

  cardPlaylistsEl?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-pl-id]');
    if (!btn?.dataset.plId) return;
    void engine.loadPlaylist(btn.dataset.plId, false, true);
  });

  rowsContainer?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest<HTMLElement>('[data-mini-retry-pl]')) {
      void engine.loadPlaylist(engine.getSnapshot().activePlaylistId, true, false);
      return;
    }
    const nextBtnEl = target?.closest<HTMLButtonElement>('[data-play-next-idx]');
    if (nextBtnEl) {
      engine.playNext(Number(nextBtnEl.dataset.playNextIdx));
      return;
    }
    const btn = target?.closest<HTMLButtonElement>('[data-track-index]');
    if (!btn) return;
    engine.selectTrack(Number(btn.dataset.trackIndex || 0), true);
  });

  syncFsRightTabUI();
  if (options?.openInitially) {
    isOpen = true;
    void engine.ensurePlaylistLoaded();
  }
  syncCardOpenState();
  engine.subscribe(renderSnapshot);
  engine.subscribeTime((cur, dur, _idx, playing) => {
    const curSec = Math.floor(cur || 0);
    const durSec = Math.floor(dur || 0);
    if (curSec !== lastMiniCurSec) {
      lastMiniCurSec = curSec;
      const formatted = formatSec(cur);
      if (curEl) curEl.textContent = formatted;
      if (fsCurEl) fsCurEl.textContent = formatted;
    }
    if (durSec !== lastMiniDurSec) {
      lastMiniDurSec = durSec;
      const formatted = dur > 0 ? formatSec(dur) : '--:--';
      if (durEl) durEl.textContent = formatted;
      if (fsDurEl) fsDurEl.textContent = formatted;
    }
    if (dur > 0) {
      const ratio = cur / dur;
      if (isOpen) miniWavy?.syncProgress(ratio, dur, playing);
      if (fsOverlay?.dataset.open === 'true') {
        fsWavy?.syncProgress(ratio, dur, playing);
        fsLyricStage?.syncTime(cur, fsRightTab === 'lyrics');
      }
    }
  });
  root.dataset.bound = 'true';
  return engine;
}

