import type { MusicPlaylistSource, MusicServer, MusicTrack } from '../config/musicConfig';
import { getSizedCoverUrl } from './musicCover';
import {
  findActiveLyricIndex,
  parseRichLyrics,
  type RawLyricBundle,
  type RichLyricLine,
} from './musicLyrics';
import {
  buildAmbientTones,
  buildCoverM3Tokens,
  buildFallbackCoverPalette,
  extractCoverPalette,
  type CoverPalette,
} from './musicTheme';
import {
  clearListeningStats,
  getListeningStatsSummary,
  recordListeningSeconds,
  recordTrackPlay,
  type ListeningStatsSummary,
} from './musicStats';

export type PlaybackMode = 'repeat' | 'shuffle' | 'repeat_one';
export type PlayerVisualStyle = 'ambient' | 'monet';

export interface MusicInitConfig {
  mode: 'meting' | 'local';
  defaultVolume: number;
  meting: {
    server: MusicServer;
    type: 'playlist' | 'song' | 'album' | 'artist';
    id: string;
    apis: string[];
  };
  playlists: MusicPlaylistSource[];
  fallbackTracks: MusicTrack[];
}

export interface MusicUserPrefs {
  playbackMode: PlaybackMode;
  visualStyle: PlayerVisualStyle;
  syncSiteTheme: boolean;
  showTranslation: boolean;
  showRomaji: boolean;
  crossfade: boolean;
  shortcutsEnabled: boolean;
  activePlaylistId: string;
}

export const ALLOWED_ROOM_REACTIONS = ['🎵', '❤️', '✨', '🔥', '🌙'] as const;
export type RoomReactionEmoji = (typeof ALLOWED_ROOM_REACTIONS)[number];

export interface CoListenMember {
  peerId: string;
  name: string;
  role: 'host' | 'guest';
  device: string;
  status?: string;
  joinedAt: number;
  lastSeen: number;
  isSelf?: boolean;
}

export interface CoListenReaction {
  id: string;
  peerId: string;
  peerName: string;
  emoji: string;
  at: number;
}

export interface CoListenQueueItem {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  src: string;
  lrc: string;
  songId: string;
  requestedByPeerId: string;
  requestedByName: string;
  requestedAt: number;
  votes: string[];
}

export interface CoListenState {
  active: boolean;
  code: string;
  transport: 'cloud' | 'local';
  realtimeConnected?: boolean;
  listenerCount: number;
  members: CoListenMember[];
  selfPeerId: string;
  selfName: string;
  selfStatus: string;
  isSelfHost: boolean;
  reactions: CoListenReaction[];
  queue: CoListenQueueItem[];
  lastSyncedAt: number;
  statusMessage: string;
}

export interface MusicSnapshot {
  tracks: MusicTrack[];
  tracksVersion: number;
  playlists: MusicPlaylistSource[];
  activePlaylistId: string;
  currentIdx: number;
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  isLoadingPlaylist: boolean;
  isMuted: boolean;
  volume: number;
  currentTime: number;
  duration: number;
  statusHint: string;
  lyrics: RichLyricLine[];
  activeLyricIdx: number;
  hasTranslation: boolean;
  hasRomaji: boolean;
  hasWordTiming: boolean;
  palette: CoverPalette;
  prefs: MusicUserPrefs;
  isFullscreenOpen: boolean;
  room: CoListenState;
}

type MusicListener = (snap: MusicSnapshot) => void;
type MusicTimeListener = (currentTime: number, duration: number, activeLyricIdx: number, isPlaying: boolean) => void;

const VOL_KEY = 'sonetto_music_volume_v1';
const PREFS_KEY = 'sonetto_music_prefs_v2';
const CUSTOM_PLAYLISTS_KEY = 'sonetto_custom_playlists_v1';
const PLAYLIST_CACHE_KEY = 'sonetto_music_pl_cache_v1';
const LOCAL_ROOM_STORAGE_PREFIX = 'sonetto_local_room_v1:';
const PEER_ID_KEY = 'sonetto_music_peer_id_v1';
const PEER_NICK_KEY = 'sonetto_music_nickname_v1';
const PEER_STATUS_KEY = 'sonetto_music_status_v1';

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  if (typeof AbortController === 'undefined' || timeoutMs <= 0) {
    return fetch(input, init);
  }
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(input, { ...(init || {}), signal: ac.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent || '';
  let os = 'Web';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  return browser ? `${os} · ${browser}` : os;
}

function getDefaultNickname(peerId: string): string {
  const suffix = peerId.replace(/^p-/i, '').slice(0, 4).toUpperCase() || '0000';
  return `听众 ${suffix}`;
}

function loadSavedNickname(peerId: string): string {
  try {
    const saved = (localStorage.getItem(PEER_NICK_KEY) || '').trim().slice(0, 24);
    if (saved) return saved;
  } catch {}
  return getDefaultNickname(peerId);
}

function sanitizeRoomStatus(raw: unknown): string {
  return typeof raw === 'string'
    ? raw.replace(/[\r\n\t<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24)
    : '';
}

function loadSavedStatus(): string {
  try {
    return sanitizeRoomStatus(localStorage.getItem(PEER_STATUS_KEY) || '');
  } catch {
    return '';
  }
}

function toHttps(url?: string): string {
  if (!url) return '';
  const cleaned = url.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned || cleaned.startsWith('//')) return '';
  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, 'https://');
  }
  if (cleaned.startsWith('/')) {
    return cleaned;
  }
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(cleaned)) {
    return cleaned;
  }
  return '';
}

function extractSongId(raw: any): string {
  const candidates = [String(raw?.songId || ''), String(raw?.id || ''), String(raw?.url || ''), String(raw?.lrc || '')];
  for (const c of candidates) {
    const q = c.match(/[?&]id=(\d{4,16})/i);
    if (q?.[1]) return q[1];
    if (/^\d{4,16}$/.test(c.trim())) return c.trim();
  }
  return '';
}

const VALID_PEER_ID_RE = /^[a-zA-Z0-9_-]{3,40}$/;
const ROOM_SECRET_STORAGE_PREFIX = 'sonetto_room_secret_v1:';

function getOrCreatePeerId(): string {
  try {
    const existing = (sessionStorage.getItem(PEER_ID_KEY) || '').trim();
    if (existing && VALID_PEER_ID_RE.test(existing) && !/^(__proto__|constructor|prototype|tostring|valueof)$/i.test(existing)) {
      return existing;
    }
    const next = `p-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(PEER_ID_KEY, next);
    return next;
  } catch {
    return `p-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function extractPlaylistIdFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{3,40})/);
  if (queryMatch?.[1]) return queryMatch[1];
  const pathMatch = trimmed.match(/playlist\/(\d{3,20})/);
  if (pathMatch?.[1]) return pathMatch[1];
  const digitsMatch = trimmed.match(/\b(\d{5,16})\b/);
  if (digitsMatch?.[1]) return digitsMatch[1];
  const clean = trimmed.replace(/[^\w-]/g, '');
  return clean.length >= 3 && clean.length <= 40 ? clean : '';
}

export class SonettoMusicEngine {
  readonly audio: HTMLAudioElement;
  private cfg: MusicInitConfig;
  private builtInPlaylists: MusicPlaylistSource[] = [];
  private customPlaylists: MusicPlaylistSource[] = [];
  private tracks: MusicTrack[] = [];
  private tracksVersion = 1;
  private currentIdx = 0;
  private isPlaying = false;
  private isLoadingPlaylist = false;
  private isMuted = false;
  private volume = 0.65;
  private lastNonZeroVolume = 0.65;
  private statusHint = '';
  private lyrics: RichLyricLine[] = [];
  private hasTranslation = false;
  private hasRomaji = false;
  private hasWordTiming = false;
  private activeLyricIdx = -1;
  private palette: CoverPalette = buildFallbackCoverPalette('sonetto');
  private isFullscreenOpen = false;
  private loadedTrackSrc = '';
  private consecutiveErrors = 0;
  private skipTimer: number | null = null;
  private fadeRafId = 0;
  private fadeTimerId: number | null = null;
  private fadeFinishFn: (() => void) | null = null;
  private listeners = new Set<MusicListener>();
  private timeListeners = new Set<MusicTimeListener>();
  private lastMediaPosSyncMs = 0;
  private clockRafId = 0;
  private smoothTime = 0;
  private lastClockTs = 0;
  private lastAudioTime = -1;
  private lastAudioTimeChangeTs = 0;
  private lyricReqSeq = 0;
  private paletteReqSeq = 0;
  private playlistReqSeq = 0;
  private playReqSeq = 0;
  private lastErroredSrc = '';
  private hasLoadedRemotePlaylist = false;
  private playlistLoadPromise: Promise<void> | null = null;
  private lastStatTickMs = 0;
  private statTimerId: number | null = null;
  private playedTrackMarks = new Set<string>();
  private savedSiteSeedHex: string | null = null;

  // Co-listening room state
  private peerId = getOrCreatePeerId();
  private peerDevice = detectDeviceLabel();
  private peerName = loadSavedNickname(this.peerId);
  private peerStatus = loadSavedStatus();
  private room: CoListenState = {
    active: false,
    code: '',
    transport: 'cloud',
    realtimeConnected: false,
    listenerCount: 1,
    members: [],
    selfPeerId: this.peerId,
    selfName: this.peerName,
    selfStatus: this.peerStatus,
    isSelfHost: false,
    reactions: [],
    queue: [],
    lastSyncedAt: 0,
    statusMessage: '',
  };
  private roomSeq = 0;
  private lastRoomUpdatedAt = 0;
  private lastRoomPollSig = '';
  private roomOpSeq = 0;
  private roomPostChain: Promise<unknown> = Promise.resolve();
  private roomPeerSecret = '';
  private roomPollTimer: number | null = null;
  private roomWs: WebSocket | null = null;
  private roomWsPingTimer: number | null = null;
  private roomWsReconnectTimer: number | null = null;
  private roomWsReconnectAttempts = 0;
  private roomSupportsRealtime = false;
  private roomChannel: BroadcastChannel | null = null;
  private applyingRemoteDepth = 0;
  private pendingMetadataSeekHandler: (() => void) | null = null;
  private knownMemberNames = new Map<string, string>();
  private localRoomMembers = new Map<string, CoListenMember>();
  private seenReactionIds = new Set<string>();
  private recentReactionLog: Array<{ peerId: string; at: number }> = [];
  private lastSelfReactionMs = 0;

  private prefs: MusicUserPrefs = {
    playbackMode: 'repeat',
    visualStyle: 'ambient',
    syncSiteTheme: false,
    showTranslation: true,
    showRomaji: false,
    crossfade: true,
    shortcutsEnabled: true,
    activePlaylistId: 'sonetto-default',
  };

  constructor(cfg: MusicInitConfig) {
    this.cfg = cfg;
    this.builtInPlaylists = Array.isArray(cfg.playlists) ? cfg.playlists : [];
    this.customPlaylists = this.readCustomPlaylists();
    this.tracks =
      cfg.mode === 'local' && Array.isArray(cfg.fallbackTracks) ? [...cfg.fallbackTracks] : [];
    this.loadPrefs();

    this.audio = new Audio();
    this.audio.preload = 'none';
    this.volume = this.readSavedVolume(cfg.defaultVolume ?? 0.65);
    this.lastNonZeroVolume = this.volume > 0 ? this.volume : 0.65;
    this.isMuted = this.volume === 0;
    this.audio.volume = this.volume;
    this.audio.muted = this.isMuted;

    this.bindAudioEvents();
    this.bindMediaSession();
    this.bindGlobalShortcuts();
    this.bindThemeSyncListeners();
    this.startStatsTicker();
    window.addEventListener('pagehide', () => {
      this.stopPlaybackClock();
      if (this.room.active) this.leaveRoom(true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        // Complete any in-flight volume crossfade immediately because Chromium freezes rAF in background tabs
        this.flushFadeNow();
        this.stopPlaybackClock();
      } else if (this.isPlaying && !this.audio.paused) {
        this.smoothTime = this.audio.currentTime || 0;
        this.startPlaybackClock();
      }
    });

    // Defer heavy remote playlist/lyric/cover network requests until user enters /music, opens player, or plays
    const allPl = this.getAllPlaylists();
    const initialPl =
      allPl.find((p) => p.id === this.prefs.activePlaylistId) || allPl[0] || null;
    if (cfg.mode === 'meting' && initialPl) {
      this.prefs.activePlaylistId = initialPl.id;
      if (window.location.pathname.startsWith('/music')) {
        void this.ensurePlaylistLoaded();
      }
    } else if (this.tracks[0]) {
      void this.refreshCoverPalette(this.tracks[0]);
    }
  }

  async ensurePlaylistLoaded(): Promise<void> {
    if (this.cfg.mode !== 'meting') return;
    if (this.hasLoadedRemotePlaylist && this.tracks.length > 0) return;
    if (this.playlistLoadPromise) return this.playlistLoadPromise;

    const allPl = this.getAllPlaylists();
    const initialPl =
      allPl.find((p) => p.id === this.prefs.activePlaylistId) || allPl[0] || null;
    if (!initialPl) return;

    const run = (async () => {
      await this.loadPlaylist(initialPl.id, false, false);
      // If a previously saved custom playlist failed to load, fall back to the default curated playlist
      if (this.tracks.length === 0 && initialPl.custom && this.builtInPlaylists[0]) {
        await this.loadPlaylist(this.builtInPlaylists[0].id, false, false);
      }
    })();

    this.playlistLoadPromise = run;
    try {
      await run;
    } finally {
      if (this.playlistLoadPromise === run) {
        this.playlistLoadPromise = null;
      }
    }
  }

  private getPlaylistCacheKey(pl: MusicPlaylistSource): string {
    return `${pl.server}:${pl.type}:${pl.metingId}`;
  }

  private readCachedPlaylistTracks(pl: MusicPlaylistSource): MusicTrack[] | null {
    try {
      const raw = localStorage.getItem(PLAYLIST_CACHE_KEY);
      if (!raw) return null;
      const map = JSON.parse(raw) as Record<string, { ts?: number; tracks?: MusicTrack[] }>;
      const hit = map?.[this.getPlaylistCacheKey(pl)];
      if (!hit || !Array.isArray(hit.tracks) || hit.tracks.length === 0) return null;
      return hit.tracks
        .filter((t) => t && typeof t.title === 'string' && typeof t.src === 'string' && t.src.length > 0)
        .map((t, i) => ({
          id: String(t.id || `${pl.server}-${i}`),
          songId: t.songId ? String(t.songId) : '',
          title: String(t.title),
          artist: String(t.artist || 'Unknown Artist'),
          album: String(t.album || pl.name || '网易云歌单'),
          duration: Number.isFinite(t.duration) ? t.duration : 0,
          cover: getSizedCoverUrl(toHttps(t.cover), 800),
          src: toHttps(t.src),
          lrc: toHttps(t.lrc),
        }));
    } catch {
      return null;
    }
  }

  private writeCachedPlaylistTracks(pl: MusicPlaylistSource, tracks: MusicTrack[]): void {
    if (!tracks.length) return;
    try {
      const raw = localStorage.getItem(PLAYLIST_CACHE_KEY);
      const map: Record<string, { ts: number; tracks: MusicTrack[] }> = raw ? JSON.parse(raw) : {};
      const key = this.getPlaylistCacheKey(pl);
      map[key] = {
        ts: Date.now(),
        tracks: tracks.slice(0, 260).map((t) => ({
          id: t.id,
          songId: t.songId,
          title: t.title,
          artist: t.artist,
          album: t.album,
          duration: t.duration,
          cover: t.cover,
          src: t.src,
          lrc: t.lrc,
        })),
      };
      // Keep at most 2 recent playlists cached so localStorage stays lean
      const entries = Object.entries(map).sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
      const trimmed = Object.fromEntries(entries.slice(0, 2));
      localStorage.setItem(PLAYLIST_CACHE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore storage quota errors
    }
  }

  private readSavedVolume(fallback: number): number {
    try {
      const stored = localStorage.getItem(VOL_KEY);
      if (stored !== null) {
        const num = Number(stored);
        if (Number.isFinite(num) && num >= 0 && num <= 1) return num;
      }
    } catch {}
    return fallback;
  }

  private loadPrefs(): void {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<MusicUserPrefs>;
      if (parsed.playbackMode === 'repeat' || parsed.playbackMode === 'shuffle' || parsed.playbackMode === 'repeat_one') {
        this.prefs.playbackMode = parsed.playbackMode;
      }
      if (parsed.visualStyle === 'ambient' || parsed.visualStyle === 'monet') {
        this.prefs.visualStyle = parsed.visualStyle;
      }
      if (typeof parsed.syncSiteTheme === 'boolean') this.prefs.syncSiteTheme = parsed.syncSiteTheme;
      if (typeof parsed.showTranslation === 'boolean') this.prefs.showTranslation = parsed.showTranslation;
      if (typeof parsed.showRomaji === 'boolean') this.prefs.showRomaji = parsed.showRomaji;
      if (typeof parsed.crossfade === 'boolean') this.prefs.crossfade = parsed.crossfade;
      if (typeof parsed.shortcutsEnabled === 'boolean') this.prefs.shortcutsEnabled = parsed.shortcutsEnabled;
      if (typeof parsed.activePlaylistId === 'string' && parsed.activePlaylistId.trim()) {
        this.prefs.activePlaylistId = parsed.activePlaylistId.trim();
      }
    } catch {}
  }

  private savePrefs(): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {}
  }

  private readCustomPlaylists(): MusicPlaylistSource[] {
    try {
      const raw = localStorage.getItem(CUSTOM_PLAYLISTS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr
        .filter((it) => it && typeof it.id === 'string' && typeof it.metingId === 'string')
        .map((it) => ({
          id: String(it.id),
          name: String(it.name || `自定义歌单 ${it.metingId}`),
          description: typeof it.description === 'string' && !/^本地添加的网易云歌单$|^访客本地添加的歌单$/.test(it.description.trim()) ? it.description.trim() : '',
          server: (['netease', 'tencent', 'kugou', 'baidu', 'kuwo'].includes(it.server) ? it.server : 'netease') as MusicServer,
          type: 'playlist' as const,
          metingId: String(it.metingId),
          tag: String(it.tag || '自定义'),
          custom: true,
        }));
    } catch {
      return [];
    }
  }

  private saveCustomPlaylists(): void {
    try {
      localStorage.setItem(CUSTOM_PLAYLISTS_KEY, JSON.stringify(this.customPlaylists));
    } catch {}
  }

  getAllPlaylists(): MusicPlaylistSource[] {
    return [...this.builtInPlaylists, ...this.customPlaylists];
  }

  getCurrentTrack(): MusicTrack | null {
    return this.tracks[this.currentIdx] ?? null;
  }

  getSnapshot(): MusicSnapshot {
    const t = this.getCurrentTrack();
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : t?.duration || 0;
    return {
      tracks: this.tracks,
      tracksVersion: this.tracksVersion,
      playlists: this.getAllPlaylists(),
      activePlaylistId: this.prefs.activePlaylistId,
      currentIdx: this.currentIdx,
      currentTrack: t,
      isPlaying: this.isPlaying,
      isLoadingPlaylist: this.isLoadingPlaylist,
      isMuted: this.isMuted,
      volume: this.volume,
      currentTime: this.clockRafId ? this.smoothTime : this.audio.currentTime || 0,
      duration: dur,
      statusHint: this.statusHint,
      lyrics: this.lyrics,
      activeLyricIdx: this.activeLyricIdx,
      hasTranslation: this.hasTranslation,
      hasRomaji: this.hasRomaji,
      hasWordTiming: this.hasWordTiming,
      palette: this.palette,
      prefs: { ...this.prefs },
      isFullscreenOpen: this.isFullscreenOpen,
      room: {
        ...this.room,
        members: this.room.members.map((m) => ({ ...m })),
        reactions: this.room.reactions.map((r) => ({ ...r })),
        queue: this.room.queue.map((q) => ({ ...q, votes: [...q.votes] })),
      },
    };
  }

  subscribe(listener: MusicListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeTime(listener: MusicTimeListener): () => void {
    this.timeListeners.add(listener);
    const t = this.getCurrentTrack();
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : t?.duration || 0;
    listener(this.audio.currentTime || 0, dur, this.activeLyricIdx, this.isPlaying);
    return () => {
      this.timeListeners.delete(listener);
    };
  }

  private emitTime(curOverride?: number): void {
    const t = this.getCurrentTrack();
    const cur = curOverride !== undefined ? curOverride : this.audio.currentTime || 0;
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : t?.duration || 0;
    this.timeListeners.forEach((fn) => {
      try {
        fn(cur, dur, this.activeLyricIdx, this.isPlaying);
      } catch {}
    });
  }

  private startPlaybackClock(): void {
    if (this.clockRafId || typeof requestAnimationFrame === 'undefined' || document.hidden) return;
    if (this.audio.paused || this.audio.ended) return;
    this.smoothTime = this.audio.currentTime || 0;
    this.lastClockTs = 0;
    this.lastAudioTime = this.smoothTime;
    this.lastAudioTimeChangeTs = performance.now();

    const tick = (ts: number) => {
      this.clockRafId = 0;
      if (this.audio.paused || this.audio.ended || document.hidden) {
        this.lastClockTs = 0;
        return;
      }

      const dt = this.lastClockTs ? Math.min(0.05, Math.max(0.001, (ts - this.lastClockTs) / 1000)) : 1 / 60;
      this.lastClockTs = ts;

      const audioTime = this.audio.currentTime || 0;
      const rate = Number.isFinite(this.audio.playbackRate) && this.audio.playbackRate > 0 ? this.audio.playbackRate : 1;

      if (audioTime !== this.lastAudioTime) {
        this.lastAudioTime = audioTime;
        this.lastAudioTimeChangeTs = ts;
      }

      const audioStalled = audioTime === 0 || ts - this.lastAudioTimeChangeTs > 80;
      if (audioStalled) {
        // Audio pipeline hasn't drained a fresh sample yet (warmup or micro-buffer): lock to audioTime so lyrics never run ahead.
        this.smoothTime = audioTime;
      } else if (Math.abs(audioTime - this.smoothTime) > 0.14 || audioTime < this.smoothTime - 0.04) {
        this.smoothTime = audioTime;
      } else {
        const predicted = this.smoothTime + dt * rate;
        const blended = predicted + (audioTime - predicted) * Math.min(1, dt * 10);
        this.smoothTime = Math.max(this.smoothTime, blended);
      }

      const nextLyricIdx = findActiveLyricIndex(this.lyrics, this.smoothTime);
      const lineChanged = nextLyricIdx !== this.activeLyricIdx;
      if (lineChanged) {
        this.activeLyricIdx = nextLyricIdx;
        this.emit();
      }
      this.emitTime(this.smoothTime);

      this.clockRafId = requestAnimationFrame(tick);
    };

    this.clockRafId = requestAnimationFrame(tick);
  }

  private stopPlaybackClock(): void {
    if (this.clockRafId) {
      cancelAnimationFrame(this.clockRafId);
      this.clockRafId = 0;
    }
    this.lastClockTs = 0;
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch (err) {
        console.warn('[MusicEngine] subscriber error:', err);
      }
    });
    window.dispatchEvent(new CustomEvent('sonetto:music-state', { detail: snap }));
  }

  private showToast(msg: string): void {
    (window as unknown as Record<string, { showSnackbar?: (m: string) => void }>).__LUMINA__?.showSnackbar?.(msg);
  }

  private bindAudioEvents(): void {
    this.audio.addEventListener('timeupdate', () => {
      const now = performance.now();
      if (now - this.lastMediaPosSyncMs > 10_000) {
        this.lastMediaPosSyncMs = now;
        this.syncMediaPosition();
      }
      // When the 60/120fps rAF clock is active, it owns smooth lyric/word sync;
      // timeupdate only acts as fallback when paused or background tab is hidden.
      if (this.clockRafId) return;
      const cur = this.audio.currentTime || 0;
      this.smoothTime = cur;
      const nextLyricIdx = findActiveLyricIndex(this.lyrics, cur);
      const lineChanged = nextLyricIdx !== this.activeLyricIdx;
      if (lineChanged) {
        this.activeLyricIdx = nextLyricIdx;
      }
      this.emitTime(cur);
      if (lineChanged) {
        this.emit();
      }
    });

    this.audio.addEventListener('playing', () => {
      this.smoothTime = this.audio.currentTime || 0;
      this.syncMediaSessionPlaybackState();
      this.syncMediaPosition();
      this.startPlaybackClock();
    });

    this.audio.addEventListener('seeked', () => {
      this.smoothTime = this.audio.currentTime || 0;
      this.syncMediaPosition();
    });

    this.audio.addEventListener('waiting', () => {
      this.stopPlaybackClock();
    });

    this.audio.addEventListener('play', () => {
      this.lastStatTickMs = Date.now();
      this.smoothTime = this.audio.currentTime || 0;
      if (!this.isPlaying) {
        this.isPlaying = true;
        this.emit();
      }
      this.syncMediaSessionPlaybackState();
      this.syncMediaPosition();
      if (this.audio.readyState >= 2) {
        this.startPlaybackClock();
      }
    });

    this.audio.addEventListener('pause', () => {
      this.stopPlaybackClock();
      this.flushListeningTick();
      if (this.isPlaying && !this.audio.ended) {
        this.isPlaying = false;
        this.emit();
      }
      if (!this.audio.ended) {
        this.syncMediaSessionPlaybackState();
        this.syncMediaPosition();
      }
    });

    this.audio.addEventListener('loadedmetadata', () => {
      if (this.statusHint === '加载音频中...') this.statusHint = '';
      this.syncMediaPosition();
      this.emit();
    });

    this.audio.addEventListener('ended', () => {
      this.stopPlaybackClock();
      this.flushListeningTick();
      if (this.room.active) {
        if (!this.room.isSelfHost) {
          this.isPlaying = false;
          this.statusHint = '等待房主切换下一首...';
          this.syncMediaSessionPlaybackState();
          this.emit();
          if (this.room.transport === 'cloud') {
            void this.pollCloudRoomOnce(false);
          }
          return;
        }
        if (this.room.queue.length > 0) {
          void this.playFromRoomQueue();
          return;
        }
      }
      if (this.prefs.playbackMode === 'repeat_one') {
        this.audio.currentTime = 0;
        this.smoothTime = 0;
        void this.playCurrentTrack(true);
      } else {
        this.selectTrack(this.getNextIndex(1), true);
      }
    });

    this.audio.addEventListener('error', () => {
      if (this.isPlaying) this.handleTrackError();
    });
  }

  private bindMediaSession(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {}
    };
    safeHandler('play', () => {
      void this.playCurrentTrack(document.hidden);
    });
    safeHandler('pause', () => {
      this.pause(document.hidden);
    });
    safeHandler('stop', () => {
      this.pause(true);
    });
    safeHandler('previoustrack', () => this.prev());
    safeHandler('nexttrack', () => this.next());
    safeHandler('seekbackward', (details) => {
      const offset = details.seekOffset || 10;
      this.seekTo(Math.max(0, (this.audio.currentTime || 0) - offset));
    });
    safeHandler('seekforward', (details) => {
      const offset = details.seekOffset || 10;
      const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      this.seekTo(dur > 0 ? Math.min(dur, (this.audio.currentTime || 0) + offset) : (this.audio.currentTime || 0) + offset);
    });
    safeHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        this.seekTo(details.seekTime);
      }
    });
  }

  private syncMediaSessionMetadata(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const t = this.getCurrentTrack();
    if (!t) return;
    try {
      const rawArtwork = getSizedCoverUrl(t.cover, 800);
      const artworkSrc = rawArtwork.startsWith('/')
        ? new URL(rawArtwork, window.location.origin).toString()
        : rawArtwork;
      const smallArtwork = getSizedCoverUrl(t.cover, 256);
      const smallArtworkSrc = smallArtwork.startsWith('/')
        ? new URL(smallArtwork, window.location.origin).toString()
        : smallArtwork;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: t.artist,
        album: t.album || 'Sonetto_Library',
        artwork: [
          { src: smallArtworkSrc, sizes: '256x256', type: 'image/jpeg' },
          { src: artworkSrc, sizes: '800x800', type: 'image/jpeg' },
        ],
      });
    } catch {}
  }

  private syncMediaSessionPlaybackState(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = this.isPlaying ? 'playing' : 'paused';
    } catch {}
  }

  private syncMediaPosition(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    const dur = this.audio.duration;
    const pos = this.audio.currentTime;
    if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(pos) || pos < 0 || pos > dur) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: this.audio.playbackRate || 1,
        position: pos,
      });
    } catch {}
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.prefs.shortcutsEnabled) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(activeEl?.isContentEditable);
      if (inInput) return;

      // Space toggles play/pause only inside fullscreen player overlay (never hijacks article scroll!)
      if (this.isFullscreenOpen && e.code === 'Space' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        this.togglePlay();
        return;
      }

      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === 'p') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.code === 'BracketLeft') {
        e.preventDefault();
        this.prev();
      } else if (e.code === 'BracketRight') {
        e.preventDefault();
        this.next();
      } else if (key === 'm') {
        e.preventDefault();
        this.toggleMute();
      } else if (key === 'l') {
        e.preventDefault();
        this.setFullscreenOpen(!this.isFullscreenOpen);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.setVolume(Math.min(1, this.volume + 0.05), true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.setVolume(Math.max(0, this.volume - 0.05), true);
      }
    });
  }

  private bindThemeSyncListeners(): void {
    let lastIsDark = document.documentElement.classList.contains('dark');
    window.addEventListener('lumina:prefs-changed', () => {
      lastIsDark = document.documentElement.classList.contains('dark');
      this.emit();
    });
    if (typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver(() => {
        const nextIsDark = document.documentElement.classList.contains('dark');
        if (nextIsDark !== lastIsDark) {
          lastIsDark = nextIsDark;
          this.emit();
        }
      });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
  }

  private startStatsTicker(): void {
    if (this.statTimerId !== null) window.clearInterval(this.statTimerId);
    this.statTimerId = window.setInterval(() => {
      this.flushListeningTick();
    }, 5000);
  }

  private flushListeningTick(): void {
    const t = this.getCurrentTrack();
    if (!this.isPlaying || !t || this.audio.paused) {
      this.lastStatTickMs = 0;
      return;
    }
    const now = Date.now();
    if (this.lastStatTickMs > 0) {
      const delta = (now - this.lastStatTickMs) / 1000;
      if (delta >= 1 && delta <= 25) {
        recordListeningSeconds(
          { id: t.id, title: t.title, artist: t.artist, cover: t.cover },
          delta
        );
      }
    }
    this.lastStatTickMs = now;
  }

  private cancelFade(): void {
    if (this.fadeRafId) {
      cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = 0;
    }
    if (this.fadeTimerId !== null) {
      window.clearTimeout(this.fadeTimerId);
      this.fadeTimerId = null;
    }
    this.fadeFinishFn = null;
  }

  private flushFadeNow(): void {
    const finish = this.fadeFinishFn;
    if (finish) {
      finish();
    }
  }

  private fadeAudioVolume(from: number, to: number, durationMs: number, onDone?: () => void): void {
    this.cancelFade();
    const clampedTo = Math.max(0, Math.min(1, to));
    // Never depend on requestAnimationFrame when tab is hidden — browsers suspend rAF in background tabs,
    // which would freeze Windows SMTC play/pause volume fades and prevent doPause() from firing!
    if (!this.prefs.crossfade || durationMs <= 0 || document.hidden) {
      this.audio.volume = clampedTo;
      onDone?.();
      return;
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.cancelFade();
      this.audio.volume = clampedTo;
      onDone?.();
    };
    this.fadeFinishFn = finish;

    const start = performance.now();
    const step = (ts: number) => {
      if (finished) return;
      const t = Math.min(1, (ts - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      this.audio.volume = Math.max(0, Math.min(1, from + (clampedTo - from) * eased));
      if (t < 1 && !document.hidden) {
        this.fadeRafId = requestAnimationFrame(step);
      } else {
        finish();
      }
    };
    this.audio.volume = Math.max(0, Math.min(1, from));
    this.fadeRafId = requestAnimationFrame(step);
    // Safety timer guarantees fade completion even if rAF is throttled right as user switches tabs
    this.fadeTimerId = window.setTimeout(finish, durationMs + 90);
  }

  async loadPlaylist(playlistId: string, forceRefresh = false, autoPlay = false): Promise<void> {
    const all = this.getAllPlaylists();
    const pl = all.find((p) => p.id === playlistId) || all[0];
    if (!pl) return;

    const seq = ++this.playlistReqSeq;
    const prevPlaylistId = this.prefs.activePlaylistId;
    this.prefs.activePlaylistId = pl.id;
    this.savePrefs();

    // Instant SWR hydration from last real synced playlist when available (never demo tracks)
    let hydratedFromCache = false;
    if (!forceRefresh && (this.tracks.length === 0 || prevPlaylistId !== pl.id)) {
      const cached = this.readCachedPlaylistTracks(pl);
      if (cached && cached.length > 0) {
        hydratedFromCache = true;
        this.tracks = cached;
        this.tracksVersion += 1;
        this.currentIdx = 0;
        this.loadedTrackSrc = '';
        this.hasLoadedRemotePlaylist = true;
        this.syncMediaSessionMetadata();
        void this.refreshCoverPalette(cached[0]);
        void this.loadLyricsForTrack(cached[0]);
      }
    }

    this.isLoadingPlaylist = true;
    this.statusHint = hydratedFromCache ? '' : `正在同步「${pl.name}」...`;
    this.emit();

    const remoteTracks = await this.fetchPlaylistTracks(pl, forceRefresh);
    if (seq !== this.playlistReqSeq) return;

    this.isLoadingPlaylist = false;
    if (remoteTracks && remoteTracks.length > 0) {
      const prevTrack = this.getCurrentTrack();
      const prevTrackId = prevTrack?.id || '';
      const prevTrackSrc = prevTrack?.src || this.loadedTrackSrc || '';
      const prevSongId = prevTrack?.songId || '';
      const wasPlaying = this.isPlaying;
      const shouldPreserveActive = Boolean(
        prevTrack && (this.room.active || wasPlaying || Boolean(this.loadedTrackSrc) || hydratedFromCache)
      );

      let nextTracks = [...remoteTracks];
      let nextIdx = 0;
      let preserved = false;

      if (shouldPreserveActive && prevTrack) {
        const foundIdx = nextTracks.findIndex(
          (t) =>
            (prevTrackId && t.id === prevTrackId) ||
            (prevSongId && t.songId === prevSongId) ||
            (prevTrackSrc && t.src === prevTrackSrc)
        );
        if (foundIdx >= 0) {
          nextIdx = foundIdx;
          preserved = true;
        } else if (this.room.active || wasPlaying || Boolean(this.loadedTrackSrc)) {
          nextTracks = [prevTrack, ...nextTracks];
          nextIdx = 0;
          preserved = true;
        }
      }

      this.tracks = nextTracks;
      this.tracksVersion += 1;
      this.hasLoadedRemotePlaylist = true;
      this.writeCachedPlaylistTracks(pl, remoteTracks);
      this.currentIdx = nextIdx;
      if (!preserved) {
        this.loadedTrackSrc = '';
      }

      if ((!hydratedFromCache || forceRefresh) && !this.room.active) {
        this.statusHint = `已同步 ${remoteTracks.length} 首曲目`;
      }
      this.syncMediaSessionMetadata();
      const activeTrack = this.getCurrentTrack() || nextTracks[0];
      if (!preserved) {
        void this.refreshCoverPalette(activeTrack);
        void this.loadLyricsForTrack(activeTrack);
      }
      this.emit();
      window.setTimeout(() => {
        if (this.statusHint.startsWith('已同步 ')) {
          this.statusHint = '';
          this.emit();
        }
      }, 2400);
      if (autoPlay && !this.isPlaying && !this.room.active) {
        void this.playCurrentTrack();
      }
      return;
    }

    if (this.tracks.length === 0) {
      this.hasLoadedRemotePlaylist = false;
      this.statusHint = '歌单加载失败，请点击重试';
      this.tracksVersion += 1;
    } else if (forceRefresh) {
      this.statusHint = '刷新失败，已保留当前列表';
    } else {
      this.statusHint = '';
    }
    this.emit();
  }

  private async fetchDirectMetingMirror(tpl: string, pl: MusicPlaylistSource): Promise<MusicTrack[]> {
    const endpoint = tpl
      .replace(':server', encodeURIComponent(pl.server))
      .replace(':type', encodeURIComponent(pl.type))
      .replace(':id', encodeURIComponent(pl.metingId));
    const res = await fetchWithTimeout(endpoint, { headers: { Accept: 'application/json' } }, 8500);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) throw new Error('Empty playlist');
    const mapped: MusicTrack[] = data
      .map((item: any, idx: number) => {
        const songId = extractSongId(item);
        return {
          id: `${pl.server}-${songId || idx}-${idx}`,
          songId,
          title: String(item.name || item.title || `Track ${idx + 1}`).trim(),
          artist: String(item.artist || item.author || 'Unknown Artist').trim(),
          album: String(item.album || pl.name || '网易云歌单').trim(),
          duration: 0,
          cover: getSizedCoverUrl(toHttps(item.pic || item.cover), 800),
          src: toHttps(item.url),
          lrc: toHttps(item.lrc),
        };
      })
      .filter((t) => Boolean(t.src));
    if (mapped.length === 0) throw new Error('No playable tracks');
    return mapped;
  }

  private async fetchPlaylistTracks(pl: MusicPlaylistSource, forceRefresh: boolean): Promise<MusicTrack[] | null> {
    // 1. Try Cloudflare Worker edge-cached proxy first (12s timeout accommodates cold upstream fetches)
    try {
      const qs = new URLSearchParams({
        server: pl.server,
        type: pl.type,
        id: pl.metingId,
      });
      if (forceRefresh) qs.set('refresh', '1');
      const res = await fetchWithTimeout(
        `/api/music/playlist?${qs.toString()}`,
        { headers: { Accept: 'application/json' } },
        12000
      );
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = (await res.json()) as { ok?: boolean; tracks?: MusicTrack[] };
        if (data.ok && Array.isArray(data.tracks) && data.tracks.length > 0) {
          return data.tracks.map((t, i) => ({
            ...t,
            id: t.id || `${pl.server}-${i}`,
            cover: getSizedCoverUrl(toHttps(t.cover), 800),
            src: toHttps(t.src),
            lrc: toHttps(t.lrc),
          }));
        }
      }
    } catch {
      // Static local preview or Worker fallback
    }

    // 2. Fallback: race configured Meting mirrors in parallel so one slow mirror never blocks the others
    const mirrors = Array.isArray(this.cfg.meting.apis) ? this.cfg.meting.apis : [];
    if (mirrors.length === 0) return null;
    try {
      const winner = await Promise.any(mirrors.map((tpl) => this.fetchDirectMetingMirror(tpl, pl)));
      if (winner.length > 0) return winner;
    } catch {
      // All mirrors failed
    }
    return null;
  }

  addCustomPlaylist(name: string, rawInput: string, server: MusicServer = 'netease'): MusicPlaylistSource {
    const metingId = extractPlaylistIdFromInput(rawInput);
    if (!metingId) {
      throw new Error('请输入有效的网易云歌单 ID 或完整链接');
    }
    const cleanName = name.trim() || `自定义歌单 #${metingId}`;
    const existing = this.customPlaylists.find((p) => p.metingId === metingId && p.server === server);
    if (existing) {
      existing.name = cleanName;
      this.saveCustomPlaylists();
      void this.loadPlaylist(existing.id, true, false);
      return existing;
    }
    const created: MusicPlaylistSource = {
      id: `custom-${server}-${metingId}`,
      name: cleanName,
      description: '',
      server,
      type: 'playlist',
      metingId,
      tag: '自定义',
      custom: true,
    };
    this.customPlaylists = [created, ...this.customPlaylists].slice(0, 12);
    this.saveCustomPlaylists();
    this.emit();
    void this.loadPlaylist(created.id, false, true);
    return created;
  }

  removeCustomPlaylist(id: string): void {
    this.customPlaylists = this.customPlaylists.filter((p) => p.id !== id);
    this.saveCustomPlaylists();
    if (this.prefs.activePlaylistId === id) {
      const next = this.getAllPlaylists()[0];
      if (next) void this.loadPlaylist(next.id, false, false);
    } else {
      this.emit();
    }
  }

  private async loadLyricsForTrack(track: MusicTrack): Promise<void> {
    const seq = ++this.lyricReqSeq;
    this.lyrics = [];
    this.hasTranslation = false;
    this.hasRomaji = false;
    this.hasWordTiming = false;
    this.activeLyricIdx = -1;
    this.emit();

    let bundle: RawLyricBundle | null = null;
    const songId = track.songId || extractSongId(track);

    // 1. Try Cloudflare Worker rich NetEase lyric endpoint (YRC + tlyric + romalrc)
    if (songId || track.lrc) {
      try {
        const qs = new URLSearchParams();
        if (songId) qs.set('songId', songId);
        if (track.lrc) qs.set('lrc', track.lrc);
        const res = await fetchWithTimeout(
          `/api/music/lyric?${qs.toString()}`,
          { headers: { Accept: 'application/json' } },
          6500
        );
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
          const data = (await res.json()) as {
            ok?: boolean;
            lrc?: string;
            tlyric?: string;
            romalrc?: string;
            yrc?: string;
          };
          if (data.ok && (data.yrc || data.lrc)) {
            bundle = { lrc: data.lrc, tlyric: data.tlyric, romalrc: data.romalrc, yrc: data.yrc };
          }
        }
      } catch {
        // Fallback to direct Meting LRC fetch
      }
    }

    // 2. Direct Meting LRC fallback (for local static preview)
    if (!bundle && track.lrc) {
      try {
        const res = await fetchWithTimeout(track.lrc, undefined, 5500);
        if (res.ok) {
          const text = await res.text();
          if (text.trim()) bundle = { lrc: text };
        }
      } catch {}
    }

    if (seq !== this.lyricReqSeq) return;
    if (bundle) {
      this.lyrics = parseRichLyrics(bundle);
      this.hasTranslation = this.lyrics.some((l) => Boolean(l.translation));
      this.hasRomaji = this.lyrics.some((l) => Boolean(l.romaji));
      this.hasWordTiming = this.lyrics.some((l) => Boolean(l.words && l.words.length > 0));
      this.activeLyricIdx = findActiveLyricIndex(this.lyrics, this.audio.currentTime || 0);
      this.emit();
    }
  }

  private async refreshCoverPalette(track: MusicTrack): Promise<void> {
    const seq = ++this.paletteReqSeq;
    const nextPalette = await extractCoverPalette(track.cover, `${track.title}-${track.artist}`);
    if (seq !== this.paletteReqSeq) return;
    this.palette = nextPalette;
    this.applySiteThemeSyncIfEnabled();
    this.emit();
  }

  private applySiteThemeSyncIfEnabled(): void {
    const api = (window as unknown as Record<string, any>).__LUMINA__;
    if (!api?.previewPrefs || !api?.loadPrefs) return;
    if (this.prefs.syncSiteTheme) {
      if (!this.savedSiteSeedHex) {
        this.savedSiteSeedHex = api.loadPrefs().seedHex || null;
      }
      api.previewPrefs({ seedHex: this.palette.seedHex });
    } else if (this.savedSiteSeedHex) {
      const restore = this.savedSiteSeedHex;
      this.savedSiteSeedHex = null;
      api.previewPrefs({ seedHex: restore });
    }
  }

  getScopedTokens(isDark: boolean): Record<string, string> {
    return buildCoverM3Tokens(this.palette.seedHex, isDark);
  }

  getAmbientColors(isDark: boolean): { c1: string; c2: string; c3: string; base: string } {
    return buildAmbientTones(this.palette, isDark);
  }

  getNextIndex(step = 1): number {
    if (this.tracks.length <= 1) return 0;
    if (this.prefs.playbackMode === 'shuffle') {
      let next = Math.floor(Math.random() * this.tracks.length);
      if (next === this.currentIdx) next = (next + 1) % this.tracks.length;
      return next;
    }
    return (this.currentIdx + step + this.tracks.length) % this.tracks.length;
  }

  async playCurrentTrack(skipFade = false, suppressRoomBroadcast = false): Promise<void> {
    const reqSeq = ++this.playReqSeq;
    this.cancelFade();
    if (!this.hasLoadedRemotePlaylist && this.cfg.mode === 'meting') {
      await this.ensurePlaylistLoaded();
      if (reqSeq !== this.playReqSeq) return;
    }
    const t = this.getCurrentTrack();
    if (!t || !t.src) {
      this.statusHint = this.tracks.length === 0 ? '暂无可播放曲目，请刷新或导入歌单' : '当前曲目无音频链接';
      this.emit();
      return;
    }
    const switchedTrack = this.loadedTrackSrc !== t.src;
    if (switchedTrack) {
      this.lastErroredSrc = '';
      this.statusHint = '加载音频中...';
      this.loadedTrackSrc = t.src;
      this.audio.src = t.src;
      this.syncMediaSessionMetadata();
      void this.loadLyricsForTrack(t);
      void this.refreshCoverPalette(t);
      this.emit();
    }

    const targetVol = this.isMuted ? 0 : this.volume;
    const shouldFade = !skipFade && !document.hidden && this.prefs.crossfade && targetVol > 0.02;
    try {
      this.audio.volume = shouldFade ? 0.01 : targetVol;
      await this.audio.play();
      if (reqSeq !== this.playReqSeq) return;
      this.isPlaying = true;
      this.consecutiveErrors = 0;
      this.lastErroredSrc = '';
      this.statusHint = '';
      this.lastStatTickMs = Date.now();
      if (!this.playedTrackMarks.has(t.id)) {
        this.playedTrackMarks.add(t.id);
        recordTrackPlay({ id: t.id, title: t.title, artist: t.artist, cover: t.cover });
      }
      if (shouldFade) {
        this.fadeAudioVolume(0.01, targetVol, 210);
      } else {
        this.audio.volume = targetVol;
      }
      this.syncMediaSessionMetadata();
      this.syncMediaSessionPlaybackState();
      this.syncMediaPosition();
      this.emit();
      if (!suppressRoomBroadcast) this.broadcastRoomStateIfActive();
    } catch (err) {
      if (reqSeq !== this.playReqSeq) return;
      const errName = (err as { name?: string } | null)?.name || '';
      if (errName === 'AbortError') return;
      if (errName === 'NotAllowedError') {
        this.isPlaying = false;
        this.audio.volume = targetVol;
        this.statusHint = this.room.active && !this.room.isSelfHost ? '点击播放以同步房间音频' : '请点击播放按钮开始播放';
        this.syncMediaSessionPlaybackState();
        this.emit();
        return;
      }
      this.handleTrackError();
    }
  }

  pause(skipFade = false): void {
    if (this.skipTimer !== null) {
      window.clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
    this.cancelFade();
    this.consecutiveErrors = 0;
    this.flushListeningTick();
    const doPause = () => {
      this.cancelFade();
      this.audio.pause();
      this.audio.volume = this.isMuted ? 0 : this.volume;
      this.isPlaying = false;
      this.statusHint = '';
      this.syncMediaSessionPlaybackState();
      this.syncMediaPosition();
      this.emit();
      this.broadcastRoomStateIfActive();
    };
    const shouldFade =
      !skipFade &&
      !document.hidden &&
      this.prefs.crossfade &&
      !this.audio.paused &&
      !this.isMuted &&
      this.audio.volume > 0.03;
    if (shouldFade) {
      this.fadeAudioVolume(this.audio.volume, 0.01, 150, doPause);
    } else {
      doPause();
    }
  }

  togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else if (this.room.active && !this.room.isSelfHost && this.statusHint === '点击播放以同步房间音频') {
      void this.playCurrentTrack(false, true).then(() => {
        if (this.room.active && !this.room.isSelfHost) {
          void this.resyncRoom(true);
        }
      });
    } else {
      void this.playCurrentTrack();
    }
  }

  prev(): void {
    this.selectTrack(this.getNextIndex(-1), true);
  }

  next(): void {
    this.selectTrack(this.getNextIndex(1), true);
  }

  selectTrack(idx: number, autoPlay = true, suppressRoomBroadcast = false): void {
    if (this.tracks.length === 0) return;
    this.flushListeningTick();
    this.currentIdx = ((idx % this.tracks.length) + this.tracks.length) % this.tracks.length;
    this.consecutiveErrors = 0;
    this.loadedTrackSrc = '';
    const t = this.getCurrentTrack();
    if (t) {
      this.playedTrackMarks.delete(t.id);
      this.syncMediaSessionMetadata();
      void this.refreshCoverPalette(t);
    }
    this.emit();
    if (autoPlay) {
      void this.playCurrentTrack(document.hidden, suppressRoomBroadcast);
    } else {
      if (t) void this.loadLyricsForTrack(t);
      if (!suppressRoomBroadcast) this.broadcastRoomStateIfActive();
    }
  }

  playNext(targetIdx: number): void {
    if (targetIdx < 0 || targetIdx >= this.tracks.length || targetIdx === this.currentIdx) return;
    const [item] = this.tracks.splice(targetIdx, 1);
    if (targetIdx < this.currentIdx) {
      this.currentIdx -= 1;
    }
    const insertAt = Math.min(this.tracks.length, this.currentIdx + 1);
    this.tracks.splice(insertAt, 0, item);
    this.tracksVersion += 1;
    this.showToast(`已将「${item.title}」设为下一首播放`);
    this.emit();
  }

  moveTrack(fromIdx: number, toIdx: number): void {
    if (
      fromIdx < 0 ||
      fromIdx >= this.tracks.length ||
      toIdx < 0 ||
      toIdx >= this.tracks.length ||
      fromIdx === toIdx
    ) {
      return;
    }
    const activeId = this.tracks[this.currentIdx]?.id;
    const [moved] = this.tracks.splice(fromIdx, 1);
    this.tracks.splice(toIdx, 0, moved);
    this.tracksVersion += 1;
    if (activeId) {
      const nextCur = this.tracks.findIndex((t) => t.id === activeId);
      if (nextCur >= 0) this.currentIdx = nextCur;
    }
    this.emit();
  }

  private scheduleMetadataSeek(handler: () => void): void {
    if (this.pendingMetadataSeekHandler) {
      this.audio.removeEventListener('loadedmetadata', this.pendingMetadataSeekHandler);
      this.pendingMetadataSeekHandler = null;
    }
    const wrapped = () => {
      this.pendingMetadataSeekHandler = null;
      handler();
    };
    this.pendingMetadataSeekHandler = wrapped;
    this.audio.addEventListener('loadedmetadata', wrapped, { once: true });
  }

  seekTo(seconds: number): void {
    const safeTarget = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    if (dur > 0) {
      const clamped = Math.min(dur, safeTarget);
      this.audio.currentTime = clamped;
      this.smoothTime = clamped;
      this.activeLyricIdx = findActiveLyricIndex(this.lyrics, clamped);
      this.lastMediaPosSyncMs = performance.now();
      this.syncMediaPosition();
      this.emit();
      this.emitTime(clamped);
      this.broadcastRoomStateIfActive();
      return;
    }

    // Track metadata not loaded yet (e.g., user clicked a lyric line before pressing play)
    const cur = this.getCurrentTrack();
    if (!cur?.src) return;
    const expectedSrc = cur.src;
    this.scheduleMetadataSeek(() => {
      if (this.getCurrentTrack()?.src !== expectedSrc) return;
      const loadedDur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      const clamped = loadedDur > 0 ? Math.min(loadedDur, safeTarget) : safeTarget;
      this.audio.currentTime = clamped;
      this.smoothTime = clamped;
      this.activeLyricIdx = findActiveLyricIndex(this.lyrics, clamped);
      this.lastMediaPosSyncMs = performance.now();
      this.syncMediaPosition();
      this.emit();
      this.emitTime(clamped);
      this.broadcastRoomStateIfActive();
    });
    void this.playCurrentTrack(false, true);
  }

  setVolume(vol: number, persistVol = true): void {
    this.cancelFade();
    const clamped = Math.max(0, Math.min(1, vol));
    this.volume = clamped;
    this.audio.volume = clamped;
    if (clamped > 0.005) {
      this.lastNonZeroVolume = clamped;
      this.isMuted = false;
      this.audio.muted = false;
    } else {
      this.isMuted = true;
      this.audio.muted = true;
    }
    if (persistVol) {
      try {
        localStorage.setItem(VOL_KEY, String(clamped));
      } catch {}
    }
    this.emit();
  }

  toggleMute(): void {
    if (this.isMuted || this.volume <= 0.005) {
      this.isMuted = false;
      this.audio.muted = false;
      this.setVolume(this.lastNonZeroVolume > 0.05 ? this.lastNonZeroVolume : 0.65, true);
    } else {
      this.lastNonZeroVolume = this.volume;
      this.isMuted = true;
      this.audio.muted = true;
      this.emit();
    }
  }

  cyclePlaybackMode(): PlaybackMode {
    const order: PlaybackMode[] = ['repeat', 'shuffle', 'repeat_one'];
    const next = order[(order.indexOf(this.prefs.playbackMode) + 1) % order.length];
    this.prefs.playbackMode = next;
    this.savePrefs();
    const labelMap: Record<PlaybackMode, string> = {
      repeat: '顺序循环',
      shuffle: '随机播放',
      repeat_one: '单曲循环',
    };
    this.showToast(`播放模式：${labelMap[next]}`);
    this.emit();
    return next;
  }

  updatePrefs(partial: Partial<MusicUserPrefs>): void {
    const prevSync = this.prefs.syncSiteTheme;
    this.prefs = { ...this.prefs, ...partial };
    this.savePrefs();
    if (partial.syncSiteTheme !== undefined && partial.syncSiteTheme !== prevSync) {
      this.applySiteThemeSyncIfEnabled();
    }
    this.emit();
  }

  setFullscreenOpen(open: boolean): void {
    if (open) {
      void this.ensurePlaylistLoaded();
    }
    const changed = this.isFullscreenOpen !== open;
    this.isFullscreenOpen = open;
    const api = (window as unknown as Record<string, any>).__LUMINA__;
    if (open) {
      api?.lockPageScroll?.('music-fullscreen');
    } else {
      api?.unlockPageScroll?.('music-fullscreen', 220);
    }
    document.documentElement.dataset.musicFullscreen = open ? 'true' : 'false';
    this.emit();
  }

  getStats(): ListeningStatsSummary {
    return getListeningStatsSummary();
  }

  resetStats(): void {
    clearListeningStats();
    this.showToast('已清空本地听歌统计记录');
    this.emit();
  }

  private handleTrackError(): void {
    if (this.skipTimer !== null) return;
    const curSrc = this.loadedTrackSrc || this.getCurrentTrack()?.src || '';
    if (curSrc && curSrc === this.lastErroredSrc && this.consecutiveErrors > 0) return;
    this.lastErroredSrc = curSrc;
    this.consecutiveErrors++;
    if (this.consecutiveErrors >= Math.min(6, Math.max(1, this.tracks.length))) {
      this.isPlaying = false;
      this.statusHint = '多首曲目受限或网络异常，请手动切换';
      this.syncMediaSessionPlaybackState();
      this.emit();
      return;
    }
    this.statusHint = '跳过 VIP/不可用曲目...';
    this.currentIdx = this.getNextIndex(1);
    this.loadedTrackSrc = '';
    this.emit();
    this.skipTimer = window.setTimeout(() => {
      this.skipTimer = null;
      if (this.consecutiveErrors > 0) {
        void this.playCurrentTrack();
      }
    }, 450);
  }

  /* ==========================================================================
     Lightweight Co-listening Sync Room ("一起听")
     Uses Cloudflare KV `/api/music/room` in production, and seamlessly falls
     back to BroadcastChannel + localStorage for local multi-tab testing!
     ========================================================================== */
  private buildSelfMember(role: 'host' | 'guest', joinedAt = Date.now()): CoListenMember {
    const now = Date.now();
    return {
      peerId: this.peerId,
      name: this.peerName,
      role,
      device: this.peerDevice,
      status: this.peerStatus || undefined,
      joinedAt,
      lastSeen: now,
      isSelf: true,
    };
  }

  private normalizeMembersList(raw: unknown): CoListenMember[] {
    let arr: any[] = [];
    if (Array.isArray(raw)) {
      arr = raw;
    } else if (raw && typeof raw === 'object') {
      arr = Object.values(raw as Record<string, unknown>);
    }
    const list: CoListenMember[] = arr
      .filter((it) => it && typeof it === 'object' && typeof it.peerId === 'string')
      .map((it) => {
        const status = sanitizeRoomStatus(it.status);
        return {
          peerId: String(it.peerId),
          name: String(it.name || getDefaultNickname(String(it.peerId))).slice(0, 24),
          role: (it.role === 'host' ? 'host' : 'guest') as 'host' | 'guest',
          device: String(it.device || 'Web').slice(0, 32),
          ...(status ? { status } : {}),
          joinedAt: Number(it.joinedAt) || Date.now(),
          lastSeen: Number(it.lastSeen) || Date.now(),
          isSelf: String(it.peerId) === this.peerId,
        };
      });
    return list.sort((a, b) => {
      if (a.role !== b.role) return a.role === 'host' ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });
  }

  private normalizeReactions(raw: unknown): CoListenReaction[] {
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    const allowed = new Set<string>(ALLOWED_ROOM_REACTIONS);
    const out: CoListenReaction[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 48) : '';
      const peerId = typeof rec.peerId === 'string' ? rec.peerId.trim().slice(0, 40) : '';
      const emoji = typeof rec.emoji === 'string' ? rec.emoji.trim() : '';
      const at = Number(rec.at) || now;
      if (!id || !peerId || !allowed.has(emoji)) continue;
      if (now - at > 26_000) continue;
      out.push({
        id,
        peerId,
        peerName: String(rec.peerName || getDefaultNickname(peerId)).slice(0, 24),
        emoji,
        at,
      });
    }
    return out.slice(-16);
  }

  private ingestIncomingReactions(raw: unknown, suppressEvents = false, serverNow?: number): void {
    const normalized = this.normalizeReactions(raw);
    this.room.reactions = normalized;
    const now = Date.now();
    const skewMs =
      typeof serverNow === 'number' && Number.isFinite(serverNow) ? Math.max(-60_000, Math.min(60_000, now - serverNow)) : 0;

    for (const r of normalized) {
      if (this.seenReactionIds.has(r.id)) continue;
      this.seenReactionIds.add(r.id);
      if (this.seenReactionIds.size > 80) {
        const first = this.seenReactionIds.values().next().value;
        if (first) this.seenReactionIds.delete(first);
      }
      if (!suppressEvents) {
        const effectiveAt = Math.min(now, Math.max(0, r.at + skewMs));
        if (now - effectiveAt > 8_000) continue;
        this.recentReactionLog.push({ peerId: r.peerId, at: effectiveAt });
        this.recentReactionLog = this.recentReactionLog.filter((entry) => now - entry.at <= 5_000);
        const distinctPeers = new Set(this.recentReactionLog.map((entry) => entry.peerId)).size;
        window.dispatchEvent(
          new CustomEvent('lumina:room-reaction', {
            detail: { reaction: r, resonance: distinctPeers >= 2 },
          })
        );
      }
    }
  }

  private sortQueueItems(items: CoListenQueueItem[]): CoListenQueueItem[] {
    return items.sort((a, b) => {
      if (b.votes.length !== a.votes.length) return b.votes.length - a.votes.length;
      return a.requestedAt - b.requestedAt;
    });
  }

  private normalizeQueue(raw: unknown): CoListenQueueItem[] {
    if (!Array.isArray(raw)) return [];
    const out: CoListenQueueItem[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 40) : '';
      const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 140) : '';
      const src = toHttps(typeof rec.src === 'string' ? rec.src.trim() : '');
      if (!id || !title || !src) continue;
      const requestedByPeerId =
        typeof rec.requestedByPeerId === 'string' ? rec.requestedByPeerId.trim().slice(0, 40) : 'peer';
      const voteSet = new Set<string>();
      if (Array.isArray(rec.votes)) {
        for (const v of rec.votes) {
          if (typeof v === 'string' && v.trim()) {
            voteSet.add(v.trim().slice(0, 40));
            if (voteSet.size >= 8) break;
          }
        }
      }
      out.push({
        id,
        trackId: typeof rec.trackId === 'string' ? rec.trackId.trim().slice(0, 80) : '',
        title,
        artist: typeof rec.artist === 'string' ? rec.artist.trim().slice(0, 120) : '',
        album: typeof rec.album === 'string' ? rec.album.trim().slice(0, 120) : '',
        cover: toHttps(typeof rec.cover === 'string' ? rec.cover.trim() : ''),
        src,
        lrc: toHttps(typeof rec.lrc === 'string' ? rec.lrc.trim() : ''),
        songId: typeof rec.songId === 'string' ? rec.songId.trim().slice(0, 24) : '',
        requestedByPeerId,
        requestedByName: String(rec.requestedByName || getDefaultNickname(requestedByPeerId)).slice(0, 24),
        requestedAt: Number.isFinite(Number(rec.requestedAt)) ? Number(rec.requestedAt) : Date.now(),
        votes: Array.from(voteSet),
      });
      if (out.length >= 20) break;
    }
    return this.sortQueueItems(out);
  }

  private updateRoomMembers(nextList: CoListenMember[], notifyDiff = true): void {
    if (notifyDiff && this.knownMemberNames.size > 0) {
      const nextIds = new Set(nextList.map((m) => m.peerId));
      for (const m of nextList) {
        if (m.peerId !== this.peerId && !this.knownMemberNames.has(m.peerId)) {
          this.showToast(`「${m.name}」加入了房间`);
        }
      }
      for (const [oldId, oldName] of this.knownMemberNames.entries()) {
        if (oldId !== this.peerId && !nextIds.has(oldId)) {
          this.showToast(`「${oldName}」离开了房间`);
        }
      }
    }
    this.knownMemberNames.clear();
    for (const m of nextList) {
      this.knownMemberNames.set(m.peerId, m.name);
    }
    this.room.members = nextList;
    this.room.listenerCount = Math.max(1, nextList.length);
    const selfMember = nextList.find((m) => m.peerId === this.peerId);
    this.room.isSelfHost = selfMember ? selfMember.role === 'host' : nextList.length <= 1;
  }

  private enqueueRoomPost<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.roomPostChain.then(fn, fn);
    this.roomPostChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  updateRoomProfile(rawName?: string, rawStatus?: string): void {
    let changed = false;
    if (typeof rawName === 'string') {
      const cleaned = rawName.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
      const nextName = cleaned || getDefaultNickname(this.peerId);
      if (nextName !== this.peerName) changed = true;
      this.peerName = nextName;
      this.room.selfName = nextName;
      try {
        if (cleaned) localStorage.setItem(PEER_NICK_KEY, cleaned);
        else localStorage.removeItem(PEER_NICK_KEY);
      } catch {}
    }

    if (typeof rawStatus === 'string') {
      const nextStatus = sanitizeRoomStatus(rawStatus);
      if (nextStatus !== this.peerStatus) changed = true;
      this.peerStatus = nextStatus;
      this.room.selfStatus = nextStatus;
      try {
        if (nextStatus) localStorage.setItem(PEER_STATUS_KEY, nextStatus);
        else localStorage.removeItem(PEER_STATUS_KEY);
      } catch {}
    }

    if (this.room.active) {
      const existing = this.room.members.find((m) => m.peerId === this.peerId);
      if (existing) {
        existing.name = this.peerName;
        existing.status = this.peerStatus || undefined;
        this.knownMemberNames.set(this.peerId, this.peerName);
      }
      if (this.room.transport === 'cloud' && this.room.code) {
        const roomCode = this.room.code;
        void this.enqueueRoomPost(async () => {
          if (!this.room.active || this.room.code !== roomCode) return;
          const r = await fetchWithTimeout(
            '/api/music/room',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'rename',
                code: roomCode,
                peerId: this.peerId,
                peerSecret: this.roomPeerSecret,
                peerName: this.peerName,
                peerDevice: this.peerDevice,
                peerStatus: this.peerStatus,
              }),
            },
            4500
          );
          if (!r.ok) return;
          const data = (await r.json().catch(() => null)) as { members?: CoListenMember[] } | null;
          if (data?.members && this.room.code === roomCode) {
            this.updateRoomMembers(this.normalizeMembersList(data.members), false);
            this.emit();
          }
        }).catch(() => {});
      } else if (this.room.transport === 'local') {
        const selfLocal = this.localRoomMembers.get(this.peerId);
        if (selfLocal) {
          selfLocal.name = this.peerName;
          selfLocal.status = this.peerStatus || undefined;
          selfLocal.lastSeen = Date.now();
        }
        this.syncLocalRoomMembersFromMap(false);
        this.publishLocalRoomState('rename');
      }
    }
    if (changed || this.room.active) this.emit();
  }

  setRoomNickname(rawName: string): void {
    this.updateRoomProfile(rawName, undefined);
  }

  setRoomStatus(rawStatus: string): void {
    this.updateRoomProfile(undefined, rawStatus);
  }

  async sendRoomReaction(emoji: string): Promise<boolean> {
    if (!this.room.active || !this.room.code) return false;
    if (!(ALLOWED_ROOM_REACTIONS as readonly string[]).includes(emoji)) return false;
    const now = Date.now();
    if (now - this.lastSelfReactionMs < 1_050) return false;
    this.lastSelfReactionMs = now;

    if (this.room.transport === 'cloud') {
      try {
        const res = await fetchWithTimeout(
          '/api/music/room',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'react',
              code: this.room.code,
              peerId: this.peerId,
              peerSecret: this.roomPeerSecret,
              peerName: this.peerName,
              peerDevice: this.peerDevice,
              peerStatus: this.peerStatus,
              emoji,
            }),
          },
          4500
        );
        if (!res.ok) return false;
        const data = (await res.json()) as {
          ok?: boolean;
          members?: CoListenMember[];
          room?: { reactions?: CoListenReaction[]; memberProfiles?: Record<string, any> };
        };
        if (!data.ok || !data.room) return false;
        const nextMembers = this.normalizeMembersList(data.members || data.room.memberProfiles);
        if (nextMembers.length > 0) this.updateRoomMembers(nextMembers, false);
        this.ingestIncomingReactions(data.room.reactions, false);
        this.emit();
        return true;
      } catch {
        return false;
      }
    }

    const reaction: CoListenReaction = {
      id: `rx-${now}-${Math.random().toString(36).slice(2, 7)}`,
      peerId: this.peerId,
      peerName: this.peerName,
      emoji,
      at: now,
    };
    const nextReactions = [...this.room.reactions, reaction].slice(-16);
    this.ingestIncomingReactions(nextReactions, false);
    this.publishLocalRoomState('react');
    this.emit();
    return true;
  }

  async addTrackToRoomQueue(trackOrIdx: number | MusicTrack): Promise<boolean> {
    if (!this.room.active || !this.room.code) {
      this.showToast('请先创建或加入一起听房间');
      return false;
    }
    const track = typeof trackOrIdx === 'number' ? this.tracks[trackOrIdx] : trackOrIdx;
    if (!track || !track.src) {
      this.showToast('当前曲目暂不可点歌');
      return false;
    }

    if (this.room.transport === 'cloud') {
      try {
        const res = await fetchWithTimeout(
          '/api/music/room',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'queue-add',
              code: this.room.code,
              peerId: this.peerId,
              peerSecret: this.roomPeerSecret,
              peerName: this.peerName,
              peerDevice: this.peerDevice,
              peerStatus: this.peerStatus,
              track: {
                trackId: track.id,
                title: track.title,
                artist: track.artist,
                album: track.album,
                cover: track.cover,
                src: track.src,
                lrc: track.lrc,
                songId: track.songId || '',
              },
            }),
          },
          5000
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          deduplicated?: boolean;
          members?: CoListenMember[];
          room?: { queue?: CoListenQueueItem[]; memberProfiles?: Record<string, any> };
        } | null;
        if (!res.ok || !data?.ok || !data.room) {
          this.showToast(data?.error || '点歌失败，请稍后再试');
          return false;
        }
        const nextMembers = this.normalizeMembersList(data.members || data.room.memberProfiles);
        if (nextMembers.length > 0) this.updateRoomMembers(nextMembers, false);
        this.room.queue = this.normalizeQueue(data.room.queue);
        this.showToast(data.deduplicated ? `「${track.title}」已在队列，已顶歌` : `已点歌：${track.title}`);
        this.emit();
        return true;
      } catch {
        this.showToast('点歌网络请求失败');
        return false;
      }
    }

    const dup = this.room.queue.find(
      (q) =>
        (track.songId && q.songId === track.songId) ||
        (track.id && q.trackId === track.id) ||
        q.src === track.src
    );
    if (dup) {
      if (!dup.votes.includes(this.peerId) && dup.votes.length < 8) {
        dup.votes.push(this.peerId);
      }
      this.room.queue = this.sortQueueItems([...this.room.queue]);
      this.publishLocalRoomState('queue-sync');
      this.showToast(`「${track.title}」已在队列，已顶歌`);
      this.emit();
      return true;
    }
    if (this.room.queue.length >= 20) {
      this.showToast('点歌队列已满（最多 20 首）');
      return false;
    }
    const prevMaxRequestedAt = this.room.queue.reduce((mx, q) => Math.max(mx, q.requestedAt), 0);
    const item: CoListenQueueItem = {
      id: `q-${Math.random().toString(36).slice(2, 10)}`,
      trackId: track.id,
      title: track.title,
      artist: track.artist || '',
      album: track.album || '',
      cover: track.cover || '',
      src: track.src,
      lrc: track.lrc || '',
      songId: track.songId || '',
      requestedByPeerId: this.peerId,
      requestedByName: this.peerName,
      requestedAt: Math.max(Date.now(), prevMaxRequestedAt + 1),
      votes: [this.peerId],
    };
    this.room.queue = this.sortQueueItems([...this.room.queue, item]);
    this.publishLocalRoomState('queue-sync');
    this.showToast(`已点歌：${track.title}`);
    this.emit();
    return true;
  }

  async toggleRoomQueueVote(queueId: string): Promise<boolean> {
    if (!this.room.active || !this.room.code || !queueId) return false;
    if (this.room.transport === 'cloud') {
      try {
        const res = await fetchWithTimeout(
          '/api/music/room',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'queue-vote',
              code: this.room.code,
              peerId: this.peerId,
              peerSecret: this.roomPeerSecret,
              peerName: this.peerName,
              peerDevice: this.peerDevice,
              queueId,
            }),
          },
          4500
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          room?: { queue?: CoListenQueueItem[] };
        } | null;
        if (!res.ok || !data?.ok || !data.room) return false;
        this.room.queue = this.normalizeQueue(data.room.queue);
        this.emit();
        return true;
      } catch {
        return false;
      }
    }

    const next = this.room.queue.map((q) => {
      if (q.id !== queueId) return q;
      const votes = [...q.votes];
      const idx = votes.indexOf(this.peerId);
      if (idx >= 0) votes.splice(idx, 1);
      else if (votes.length < 8) votes.push(this.peerId);
      return { ...q, votes };
    });
    this.room.queue = this.sortQueueItems(next);
    this.publishLocalRoomState('queue-sync');
    this.emit();
    return true;
  }

  async removeFromRoomQueue(queueId: string): Promise<boolean> {
    if (!this.room.active || !this.room.code || !queueId) return false;
    if (this.room.transport === 'cloud') {
      try {
        const res = await fetchWithTimeout(
          '/api/music/room',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'queue-remove',
              code: this.room.code,
              peerId: this.peerId,
              peerSecret: this.roomPeerSecret,
              peerName: this.peerName,
              peerDevice: this.peerDevice,
              queueId,
            }),
          },
          4500
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          room?: { queue?: CoListenQueueItem[] };
        } | null;
        if (!res.ok || !data?.ok || !data.room) {
          this.showToast(data?.error || '无法移除该点歌');
          return false;
        }
        this.room.queue = this.normalizeQueue(data.room.queue);
        this.showToast('已移出点歌队列');
        this.emit();
        return true;
      } catch {
        return false;
      }
    }

    const target = this.room.queue.find((q) => q.id === queueId);
    if (!target) return false;
    if (!this.room.isSelfHost && target.requestedByPeerId !== this.peerId) {
      this.showToast('仅房主或点歌人可移除该曲目');
      return false;
    }
    this.room.queue = this.room.queue.filter((q) => q.id !== queueId);
    this.publishLocalRoomState('queue-sync');
    this.showToast('已移出点歌队列');
    this.emit();
    return true;
  }

  private playQueueItemLocally(item: CoListenQueueItem, suppressBroadcast: boolean): void {
    let targetIdx = this.tracks.findIndex(
      (t) => (item.trackId && t.id === item.trackId) || (item.src && t.src === item.src)
    );
    if (targetIdx === -1) {
      const injected: MusicTrack = {
        id: item.trackId || `room-q-${Date.now()}`,
        songId: item.songId || '',
        title: item.title,
        artist: item.artist || '点歌队列',
        album: item.album || `房间 ${this.room.code}`,
        duration: 0,
        cover: toHttps(item.cover) || '/images/cover-m3.jpg',
        src: toHttps(item.src),
        lrc: toHttps(item.lrc),
      };
      this.tracks.unshift(injected);
      this.tracksVersion += 1;
      targetIdx = 0;
    }
    this.selectTrack(targetIdx, true, suppressBroadcast);
  }

  async playFromRoomQueue(queueId?: string): Promise<boolean> {
    if (!this.room.active || !this.room.code) return false;
    if (!this.room.isSelfHost) {
      this.showToast('仅房主可切换播放点歌队列');
      return false;
    }
    if (this.room.queue.length === 0) return false;

    if (this.room.transport === 'cloud') {
      try {
        const res = await fetchWithTimeout(
          '/api/music/room',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: queueId ? 'queue-play' : 'queue-pop',
              code: this.room.code,
              peerId: this.peerId,
              peerSecret: this.roomPeerSecret,
              peerName: this.peerName,
              peerDevice: this.peerDevice,
              ...(queueId ? { queueId } : {}),
            }),
          },
          5000
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          playedItem?: CoListenQueueItem;
          room?: { seq?: number; queue?: CoListenQueueItem[] };
        } | null;
        if (!res.ok || !data?.ok || !data.room || !data.playedItem) {
          this.showToast(data?.error || '播放点歌失败');
          return false;
        }
        if (typeof data.room.seq === 'number') this.roomSeq = data.room.seq;
        this.room.queue = this.normalizeQueue(data.room.queue);
        this.playQueueItemLocally(data.playedItem, true);
        this.showToast(`正在播放点歌：${data.playedItem.title}`);
        this.emit();
        return true;
      } catch {
        this.showToast('切换点歌失败');
        return false;
      }
    }

    const idx = queueId ? this.room.queue.findIndex((q) => q.id === queueId) : 0;
    if (idx < 0) return false;
    const nextQueue = [...this.room.queue];
    const [picked] = nextQueue.splice(idx, 1);
    this.room.queue = nextQueue;
    this.playQueueItemLocally(picked, true);
    this.publishLocalRoomState('sync', {
      trackId: picked.trackId || `room-q-${Date.now()}`,
      trackTitle: picked.title,
      trackArtist: picked.artist || '',
      trackCover: picked.cover || '',
      trackSrc: picked.src,
      trackLrc: picked.lrc || '',
      trackSongId: picked.songId || '',
      isPlaying: true,
      positionSec: 0,
    });
    this.showToast(`正在播放点歌：${picked.title}`);
    this.emit();
    return true;
  }

  private loadStoredRoomSecret(code: string): string {
    try {
      return (sessionStorage.getItem(`${ROOM_SECRET_STORAGE_PREFIX}${code}`) || '').trim();
    } catch {
      return '';
    }
  }

  private saveStoredRoomSecret(code: string, secret: string): void {
    this.roomPeerSecret = secret;
    try {
      if (secret) sessionStorage.setItem(`${ROOM_SECRET_STORAGE_PREFIX}${code}`, secret);
      else sessionStorage.removeItem(`${ROOM_SECRET_STORAGE_PREFIX}${code}`);
    } catch {}
  }

  private buildRoomPayload(action: string, code?: string) {
    const t = this.getCurrentTrack();
    const pl = this.getAllPlaylists().find((p) => p.id === this.prefs.activePlaylistId);
    return {
      action,
      code,
      peerId: this.peerId,
      ...(this.roomPeerSecret ? { peerSecret: this.roomPeerSecret } : {}),
      peerName: this.peerName,
      peerDevice: this.peerDevice,
      peerStatus: this.peerStatus,
      playlistId: pl?.id || this.prefs.activePlaylistId,
      server: pl?.server || 'netease',
      metingId: pl?.metingId || this.cfg.meting.id,
      trackId: t?.id || '',
      trackTitle: t?.title || '',
      trackArtist: t?.artist || '',
      trackCover: t?.cover || '',
      trackSrc: t?.src || '',
      trackLrc: t?.lrc || '',
      trackSongId: t?.songId || '',
      isPlaying: this.isPlaying,
      positionSec: Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0,
      updatedAt: Date.now(),
      updatedBy: this.peerId,
    };
  }

  async createRoom(nickname?: string): Promise<string> {
    if (typeof nickname === 'string' && nickname.trim()) {
      this.setRoomNickname(nickname);
    }
    const opSeq = ++this.roomOpSeq;
    this.leaveRoom(true);
    let allowLocalFallback = false;
    // Try Cloudflare Worker KV first
    try {
      const res = await fetchWithTimeout(
        '/api/music/room',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.buildRoomPayload('create')),
        },
        5000
      );
      if (opSeq !== this.roomOpSeq) return '';
      const isJson = (res.headers.get('content-type') || '').includes('application/json');
      const data = isJson
        ? ((await res.json().catch(() => null)) as {
            ok?: boolean;
            persisted?: boolean;
            realtime?: boolean;
            error?: string;
            peerSecret?: string;
            serverNow?: number;
            room?: {
              code: string;
              seq: number;
              updatedAt?: number;
              memberProfiles?: Record<string, any>;
              reactions?: CoListenReaction[];
              queue?: CoListenQueueItem[];
            };
            members?: CoListenMember[];
            listenerCount?: number;
          } | null)
        : null;
      if (res.ok && data?.ok && data.room?.code) {
        if (typeof data.peerSecret === 'string' && data.peerSecret) {
          this.saveStoredRoomSecret(data.room.code, data.peerSecret);
        }
        const members = this.normalizeMembersList(data.members || data.room.memberProfiles);
        this.room = {
          active: true,
          code: data.room.code,
          transport: 'cloud',
          realtimeConnected: false,
          listenerCount: Math.max(1, members.length || data.listenerCount || 1),
          members: members.length > 0 ? members : [this.buildSelfMember('host')],
          selfPeerId: this.peerId,
          selfName: this.peerName,
          selfStatus: this.peerStatus,
          isSelfHost: true,
          reactions: [],
          queue: this.normalizeQueue(data.room.queue),
          lastSyncedAt: Date.now(),
          statusMessage: '',
        };
        this.updateRoomMembers(this.room.members, false);
        this.ingestIncomingReactions(data.room.reactions, true, data.serverNow);
        this.roomSeq = data.room.seq || 1;
        this.lastRoomUpdatedAt = Number(data.room.updatedAt) || Date.now();
        this.roomSupportsRealtime = Boolean(data.realtime);
        this.startCloudRoomPolling();
        if (this.roomSupportsRealtime) {
          this.connectRoomWebSocket(data.room.code);
        }
        this.showToast(`已创建房间：${data.room.code}`);
        this.emit();
        return data.room.code;
      }
      if (res.status === 503 || res.status === 404 || !isJson || data?.persisted === false) {
        allowLocalFallback = true;
      } else {
        this.showToast(data?.error || `创建房间失败 (${res.status})`);
        return '';
      }
    } catch {
      if (opSeq !== this.roomOpSeq) return '';
      allowLocalFallback = true;
    }

    if (!allowLocalFallback || opSeq !== this.roomOpSeq) return '';

    // Local preview fallback (works seamlessly across tabs on 127.0.0.1!)
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const localCode = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    const hostSelf = this.buildSelfMember('host');
    this.localRoomMembers.clear();
    this.localRoomMembers.set(this.peerId, hostSelf);
    this.room = {
      active: true,
      code: localCode,
      transport: 'local',
      listenerCount: 1,
      members: [hostSelf],
      selfPeerId: this.peerId,
      selfName: this.peerName,
      selfStatus: this.peerStatus,
      isSelfHost: true,
      reactions: [],
      queue: [],
      lastSyncedAt: Date.now(),
      statusMessage: '',
    };
    this.updateRoomMembers([hostSelf], false);
    this.roomSeq = 1;
    this.lastRoomUpdatedAt = Date.now();
    this.setupLocalRoomChannel(localCode);
    this.publishLocalRoomState('create');
    this.showToast(`已创建房间：${localCode}`);
    this.emit();
    return localCode;
  }

  async joinRoom(rawCodeOrUrl: string, nickname?: string): Promise<boolean> {
    if (typeof nickname === 'string' && nickname.trim()) {
      this.setRoomNickname(nickname);
    }
    const trimmed = rawCodeOrUrl.trim();
    const urlMatch = trimmed.match(/[?&]room=([A-Za-z0-9]{4,10})/i);
    const code = (urlMatch?.[1] || trimmed.replace(/[^A-Za-z0-9]/g, '')).toUpperCase();
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      this.showToast('请输入有效的房间号或邀请链接');
      return false;
    }

    const opSeq = ++this.roomOpSeq;
    this.leaveRoom(true);
    let allowLocalFallback = false;

    // 1. Try cloud KV room via POST action='join' (registers joiner name, device & status immediately)
    const savedSecret = this.loadStoredRoomSecret(code);
    try {
      const res = await fetchWithTimeout(
        '/api/music/room',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            action: 'join',
            code,
            peerId: this.peerId,
            ...(savedSecret ? { peerSecret: savedSecret } : {}),
            peerName: this.peerName,
            peerDevice: this.peerDevice,
            peerStatus: this.peerStatus,
          }),
        },
        5000
      );
      if (opSeq !== this.roomOpSeq) return false;
      const isJson = (res.headers.get('content-type') || '').includes('application/json');
      const data = isJson
        ? ((await res.json().catch(() => null)) as {
            ok?: boolean;
            persisted?: boolean;
            realtime?: boolean;
            error?: string;
            peerSecret?: string;
            room?: any;
            members?: CoListenMember[];
            serverNow?: number;
            listenerCount?: number;
          } | null)
        : null;
      if (res.ok && data?.ok && data.room) {
        if (typeof data.peerSecret === 'string' && data.peerSecret) {
          this.saveStoredRoomSecret(code, data.peerSecret);
        } else if (savedSecret) {
          this.roomPeerSecret = savedSecret;
        }
        const members = this.normalizeMembersList(data.members || data.room.memberProfiles);
        this.room = {
          active: true,
          code,
          transport: 'cloud',
          realtimeConnected: false,
          listenerCount: Math.max(1, members.length || data.listenerCount || 2),
          members: members.length > 0 ? members : [this.buildSelfMember('guest')],
          selfPeerId: this.peerId,
          selfName: this.peerName,
          selfStatus: this.peerStatus,
          isSelfHost: false,
          reactions: [],
          queue: this.normalizeQueue(data.room.queue),
          lastSyncedAt: Date.now(),
          statusMessage: '',
        };
        this.updateRoomMembers(this.room.members, false);
        this.ingestIncomingReactions(data.room.reactions, true, data.serverNow);
        this.roomSeq = 0;
        this.lastRoomUpdatedAt = 0;
        await this.applyIncomingRoomState(data.room, data.serverNow || Date.now(), true);
        if (opSeq !== this.roomOpSeq) return false;
        this.roomSupportsRealtime = Boolean(data.realtime);
        this.startCloudRoomPolling();
        if (this.roomSupportsRealtime) {
          this.connectRoomWebSocket(code);
        }
        this.showToast(`已加入房间：${code}`);
        this.emit();
        return true;
      }
      if (res.status === 503 || !isJson || data?.persisted === false) {
        allowLocalFallback = true;
      } else {
        this.showToast(data?.error || (res.status === 404 ? '房间不存在或已过期' : `加入房间失败 (${res.status})`));
        return false;
      }
    } catch {
      if (opSeq !== this.roomOpSeq) return false;
      allowLocalFallback = true;
    }

    if (!allowLocalFallback || opSeq !== this.roomOpSeq) return false;

    // 2. Fallback to local BroadcastChannel room
    let localParsed: any = null;
    try {
      const localRaw = localStorage.getItem(`${LOCAL_ROOM_STORAGE_PREFIX}${code}`);
      if (localRaw) localParsed = JSON.parse(localRaw);
    } catch {}

    this.localRoomMembers.clear();
    if (localParsed?.membersList) {
      for (const m of this.normalizeMembersList(localParsed.membersList)) {
        if (Date.now() - m.lastSeen < 45_000) {
          this.localRoomMembers.set(m.peerId, { ...m, isSelf: m.peerId === this.peerId });
        }
      }
    }
    const hasHost = Array.from(this.localRoomMembers.values()).some((m) => m.role === 'host');
    this.localRoomMembers.set(this.peerId, this.buildSelfMember(hasHost ? 'guest' : 'host'));

    this.room = {
      active: true,
      code,
      transport: 'local',
      listenerCount: this.localRoomMembers.size,
      members: [],
      selfPeerId: this.peerId,
      selfName: this.peerName,
      selfStatus: this.peerStatus,
      isSelfHost: !hasHost,
      reactions: [],
      queue: this.normalizeQueue(localParsed?.queue),
      lastSyncedAt: Date.now(),
      statusMessage: '',
    };
    this.syncLocalRoomMembersFromMap(false);
    this.ingestIncomingReactions(localParsed?.reactions, true);
    this.roomSeq = 0;
    this.lastRoomUpdatedAt = 0;
    this.setupLocalRoomChannel(code);
    if (localParsed) {
      await this.applyIncomingRoomState(localParsed, Date.now(), true);
    }
    // Announce join to other open tabs immediately
    this.broadcastLocalPresence('join');
    this.showToast(`已加入房间：${code}`);
    this.emit();
    return true;
  }

  leaveRoom(silent = false): void {
    const prev = { ...this.room };
    this.roomSupportsRealtime = false;
    this.closeRoomWebSocket();
    if (this.roomPollTimer !== null) {
      window.clearInterval(this.roomPollTimer);
      this.roomPollTimer = null;
    }
    if (this.pendingMetadataSeekHandler) {
      this.audio.removeEventListener('loadedmetadata', this.pendingMetadataSeekHandler);
      this.pendingMetadataSeekHandler = null;
    }
    if (prev.active && prev.transport === 'local' && prev.code) {
      this.localRoomMembers.delete(this.peerId);
      const remaining = this.electLocalRoomHost(Array.from(this.localRoomMembers.values()));
      try {
        const storageKey = `${LOCAL_ROOM_STORAGE_PREFIX}${prev.code}`;
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          parsed.membersList = remaining;
          localStorage.setItem(storageKey, JSON.stringify(parsed));
        }
      } catch {}
      try {
        this.roomChannel?.postMessage({
          action: 'leave',
          code: prev.code,
          peerId: this.peerId,
          updatedBy: this.peerId,
        });
      } catch {}
    }
    if (this.roomChannel) {
      try {
        this.roomChannel.close();
      } catch {}
      this.roomChannel = null;
    }
    this.knownMemberNames.clear();
    this.localRoomMembers.clear();
    this.seenReactionIds.clear();
    this.recentReactionLog = [];
    this.lastRoomUpdatedAt = 0;
    this.lastRoomPollSig = '';
    this.room = {
      active: false,
      code: '',
      transport: 'cloud',
      realtimeConnected: false,
      listenerCount: 1,
      members: [],
      selfPeerId: this.peerId,
      selfName: this.peerName,
      selfStatus: this.peerStatus,
      isSelfHost: false,
      reactions: [],
      queue: [],
      lastSyncedAt: 0,
      statusMessage: '',
    };
    const prevSecret = this.roomPeerSecret;
    if (prev.code) this.saveStoredRoomSecret(prev.code, '');
    else this.roomPeerSecret = '';
    if (prev.active && prev.transport === 'cloud' && prev.code) {
      void fetch('/api/music/room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          action: 'leave',
          code: prev.code,
          peerId: this.peerId,
          ...(prevSecret ? { peerSecret: prevSecret } : {}),
        }),
      }).catch(() => {});
    }
    if (!silent && prev.active) {
      this.showToast('已退出房间');
      this.emit();
    }
  }

  async resyncRoom(silent = false): Promise<void> {
    if (!this.room.active || !this.room.code) return;
    if (this.room.transport === 'cloud') {
      await this.pollCloudRoomOnce(true);
    } else {
      try {
        const raw = localStorage.getItem(`${LOCAL_ROOM_STORAGE_PREFIX}${this.room.code}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.membersList) {
            this.mergeLocalMembers(parsed.membersList, false);
          }
          if (parsed?.queue) {
            this.room.queue = this.normalizeQueue(parsed.queue);
          }
          await this.applyIncomingRoomState(parsed, Date.now(), true);
        }
      } catch {}
    }
    if (!silent) {
      this.showToast('已重新校准房间播放进度');
    }
  }

  private roomHeartbeatTick = 0;

  private closeRoomWebSocket(): void {
    if (this.roomWsPingTimer !== null) {
      window.clearInterval(this.roomWsPingTimer);
      this.roomWsPingTimer = null;
    }
    if (this.roomWsReconnectTimer !== null) {
      window.clearTimeout(this.roomWsReconnectTimer);
      this.roomWsReconnectTimer = null;
    }
    this.roomWsReconnectAttempts = 0;
    const ws = this.roomWs;
    this.roomWs = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Client disconnect');
        }
      } catch {}
    }
    this.room.realtimeConnected = false;
  }

  private async applyCloudRoomPayload(
    data: {
      room?: any;
      members?: CoListenMember[];
      serverNow?: number;
      listenerCount?: number;
    },
    forceSync: boolean
  ): Promise<void> {
    if (!data.room) return;
    const nextMembers = this.normalizeMembersList(data.members || data.room.memberProfiles);
    this.updateRoomMembers(nextMembers, true);
    if (nextMembers.length === 0) {
      this.room.listenerCount = Math.max(1, data.listenerCount || 1);
    }
    this.room.queue = this.normalizeQueue(data.room.queue);
    this.ingestIncomingReactions(data.room.reactions, false, data.serverNow);
    this.room.lastSyncedAt = Date.now();
    const pollSig = `${data.room.seq || 0}|${data.room.isPlaying ? 1 : 0}|${nextMembers
      .map((m) => `${m.peerId}:${m.role}:${m.name}:${m.status || ''}`)
      .join(',')}|${this.room.queue.map((q) => `${q.id}:${q.votes.length}`).join(',')}|${this.room.reactions
      .map((r) => r.id)
      .join(',')}|${this.room.realtimeConnected ? 1 : 0}`;
    const changed = forceSync || pollSig !== this.lastRoomPollSig;
    this.lastRoomPollSig = pollSig;
    await this.applyIncomingRoomState(data.room, data.serverNow || Date.now(), forceSync);
    if (changed) {
      this.emit();
    }
  }

  private connectRoomWebSocket(roomCode: string): void {
    if (
      typeof WebSocket === 'undefined' ||
      !this.room.active ||
      this.room.transport !== 'cloud' ||
      this.room.code !== roomCode ||
      !this.roomPeerSecret
    ) {
      return;
    }
    this.closeRoomWebSocket();

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = new URLSearchParams({
      code: roomCode,
      peerId: this.peerId,
      peerSecret: this.roomPeerSecret,
    });
    const wsUrl = `${wsProto}//${window.location.host}/api/music/room/ws?${qs.toString()}`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      return;
    }
    this.roomWs = ws;

    ws.onopen = () => {
      if (this.roomWs !== ws || !this.room.active || this.room.code !== roomCode) {
        try {
          ws.close(1000, 'Stale room');
        } catch {}
        return;
      }
      this.roomWsReconnectAttempts = 0;
      this.room.realtimeConnected = true;
      // Stop redundant HTTP polling while real-time DO WebSocket is healthy
      if (this.roomPollTimer !== null) {
        window.clearInterval(this.roomPollTimer);
        this.roomPollTimer = null;
      }
      if (this.roomWsPingTimer !== null) window.clearInterval(this.roomWsPingTimer);
      this.roomWsPingTimer = window.setInterval(() => {
        if (this.roomWs !== ws || ws.readyState !== WebSocket.OPEN) return;
        try {
          ws.send(
            JSON.stringify({
              type: 'heartbeat',
              peerName: this.peerName,
              peerDevice: this.peerDevice,
              peerStatus: this.peerStatus,
            })
          );
        } catch {}
      }, 22_000);
      this.emit();
    };

    ws.onmessage = (ev) => {
      if (this.roomWs !== ws || !this.room.active || this.room.code !== roomCode) return;
      if (typeof ev.data !== 'string') return;
      let msg: {
        type?: string;
        room?: any;
        members?: CoListenMember[];
        serverNow?: number;
        listenerCount?: number;
      };
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'room' && msg.room) {
        void this.applyCloudRoomPayload(msg, false);
      } else if (msg.type === 'pong') {
        this.room.lastSyncedAt = Date.now();
      } else if (msg.type === 'closed') {
        this.leaveRoom(true);
        this.showToast('房间已过期或已关闭');
        this.emit();
      }
    };

    const handleDisconnect = (closeCode?: number) => {
      if (this.roomWs !== ws) return;
      this.roomWs = null;
      if (this.roomWsPingTimer !== null) {
        window.clearInterval(this.roomWsPingTimer);
        this.roomWsPingTimer = null;
      }
      this.room.realtimeConnected = false;

      if (closeCode === 4404 && this.room.active && this.room.code === roomCode) {
        this.leaveRoom(true);
        this.showToast('房间已过期或已关闭');
        this.emit();
        return;
      }

      if (!this.room.active || this.room.transport !== 'cloud' || this.room.code !== roomCode) return;

      // Immediately resume HTTP polling fallback so sync never breaks
      this.startCloudRoomPolling();
      this.emit();

      if (this.roomSupportsRealtime && this.roomWsReconnectAttempts < 5) {
        const delayMs = Math.min(15_000, 2000 * Math.pow(2, this.roomWsReconnectAttempts));
        this.roomWsReconnectAttempts += 1;
        this.roomWsReconnectTimer = window.setTimeout(() => {
          this.roomWsReconnectTimer = null;
          this.connectRoomWebSocket(roomCode);
        }, delayMs);
      }
    };

    ws.onclose = (ev) => handleDisconnect(ev.code);
    ws.onerror = () => {
      try {
        ws.close();
      } catch {}
    };
  }

  private startCloudRoomPolling(): void {
    if (this.roomPollTimer !== null) window.clearInterval(this.roomPollTimer);
    this.roomHeartbeatTick = 0;
    this.roomPollTimer = window.setInterval(() => {
      void this.pollCloudRoomOnce(false);
    }, 2600);
  }

  private async pollCloudRoomOnce(forceSync: boolean): Promise<void> {
    if (!this.room.active || this.room.transport !== 'cloud' || !this.room.code) return;
    const roomCode = this.room.code;
    try {
      // Every ~20s (8 ticks) send authenticated POST heartbeat and reuse its returned room payload
      this.roomHeartbeatTick += 1;
      let res: Response;
      if (!forceSync && this.roomHeartbeatTick >= 8) {
        this.roomHeartbeatTick = 0;
        res = await this.enqueueRoomPost(() =>
          fetchWithTimeout(
            '/api/music/room',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                action: 'heartbeat',
                code: roomCode,
                peerId: this.peerId,
                peerSecret: this.roomPeerSecret,
                peerName: this.peerName,
                peerDevice: this.peerDevice,
                peerStatus: this.peerStatus,
              }),
            },
            4500
          )
        );
      } else {
        const qs = new URLSearchParams({ code: roomCode });
        res = await fetchWithTimeout(
          `/api/music/room?${qs.toString()}`,
          { headers: { Accept: 'application/json' } },
          4500
        );
      }

      if (!this.room.active || this.room.code !== roomCode) return;
      if (res.status === 404) {
        this.leaveRoom(true);
        this.showToast('房间已过期或已关闭');
        this.emit();
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        room?: any;
        members?: CoListenMember[];
        serverNow?: number;
        listenerCount?: number;
      };
      if (!data.ok || !data.room) return;
      await this.applyCloudRoomPayload(data, forceSync);
    } catch {}
  }

  private electLocalRoomHost(rawMembers: CoListenMember[]): CoListenMember[] {
    const sorted = this.normalizeMembersList(rawMembers);
    if (sorted.length === 0) return [];
    const existingHost = sorted.find((m) => m.role === 'host');
    if (existingHost) return sorted;
    const byJoin = [...sorted].sort((a, b) => {
      if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
      return a.peerId.localeCompare(b.peerId);
    });
    const promotedId = byJoin[0].peerId;
    return this.normalizeMembersList(
      sorted.map((m) => ({
        ...m,
        role: m.peerId === promotedId ? ('host' as const) : ('guest' as const),
      }))
    );
  }

  private syncLocalRoomMembersFromMap(notifyDiff: boolean): void {
    const now = Date.now();
    for (const [id, m] of this.localRoomMembers.entries()) {
      if (id !== this.peerId && now - m.lastSeen > 45_000) {
        this.localRoomMembers.delete(id);
      }
    }
    const list = this.electLocalRoomHost(Array.from(this.localRoomMembers.values()));
    this.localRoomMembers.clear();
    for (const m of list) {
      this.localRoomMembers.set(m.peerId, m);
    }
    this.updateRoomMembers(list, notifyDiff);
  }

  private mergeLocalMembers(rawMembers: unknown, notifyDiff: boolean): void {
    const now = Date.now();
    for (const m of this.normalizeMembersList(rawMembers)) {
      if (m.peerId === this.peerId) continue;
      if (now - m.lastSeen < 45_000) {
        const existing = this.localRoomMembers.get(m.peerId);
        this.localRoomMembers.set(m.peerId, {
          ...m,
          joinedAt: existing?.joinedAt || m.joinedAt,
          isSelf: false,
        });
      }
    }
    this.syncLocalRoomMembersFromMap(notifyDiff);
  }

  private broadcastLocalPresence(action: 'join' | 'hello' | 'rename'): void {
    if (!this.room.active || this.room.transport !== 'local' || !this.room.code) return;
    const selfMember = this.localRoomMembers.get(this.peerId) || this.buildSelfMember('guest');
    selfMember.lastSeen = Date.now();
    selfMember.status = this.peerStatus || undefined;
    this.localRoomMembers.set(this.peerId, selfMember);
    try {
      this.roomChannel?.postMessage({
        action,
        code: this.room.code,
        updatedBy: this.peerId,
        member: selfMember,
        membersList: Array.from(this.localRoomMembers.values()),
      });
    } catch {}
  }

  private setupLocalRoomChannel(code: string): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.roomChannel = new BroadcastChannel(`sonetto_colisten_${code}`);
    if (this.roomPollTimer !== null) window.clearInterval(this.roomPollTimer);
    this.roomPollTimer = window.setInterval(() => {
      if (!this.room.active || this.room.transport !== 'local') return;
      this.broadcastLocalPresence('hello');
      this.syncLocalRoomMembersFromMap(true);
      this.emit();
    }, 15_000);
    this.roomChannel.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.updatedBy === this.peerId) return;

      if (msg.action === 'leave' && msg.peerId) {
        this.localRoomMembers.delete(String(msg.peerId));
        this.syncLocalRoomMembersFromMap(true);
        this.emit();
        return;
      }

      if (msg.member && typeof msg.member.peerId === 'string') {
        const existing = this.localRoomMembers.get(msg.member.peerId);
        this.localRoomMembers.set(msg.member.peerId, {
          ...msg.member,
          joinedAt: existing?.joinedAt || msg.member.joinedAt || Date.now(),
          lastSeen: Date.now(),
          isSelf: false,
        });
      }
      if (msg.membersList) {
        this.mergeLocalMembers(msg.membersList, true);
      } else {
        this.syncLocalRoomMembersFromMap(true);
      }

      if (Array.isArray(msg.queue)) {
        this.room.queue = this.normalizeQueue(msg.queue);
      }
      if (Array.isArray(msg.reactions)) {
        this.ingestIncomingReactions(msg.reactions, false);
      }

      this.room.lastSyncedAt = Date.now();

      // Reply with our presence & current playback state when a new peer announces join
      if (msg.action === 'join') {
        this.broadcastLocalPresence('hello');
        const selfMember = this.localRoomMembers.get(this.peerId);
        if (selfMember?.role === 'host') {
          this.publishLocalRoomState('sync');
        }
        this.emit();
        return;
      }

      if (msg.action === 'hello' || msg.action === 'rename' || msg.action === 'react' || msg.action === 'queue-sync') {
        this.emit();
        return;
      }

      void this.applyIncomingRoomState(msg, Date.now(), false);
    };
  }

  private publishLocalRoomState(action = 'sync', playbackOverride?: Record<string, unknown>): void {
    if (!this.room.active || this.room.transport !== 'local' || !this.room.code) return;
    const isPlaybackAction = action === 'sync' || action === 'create';
    if (isPlaybackAction) {
      this.roomSeq += 1;
      this.lastRoomUpdatedAt = Date.now();
    }
    const selfMember = this.localRoomMembers.get(this.peerId);
    if (selfMember) {
      selfMember.lastSeen = Date.now();
      selfMember.status = this.peerStatus || undefined;
    }
    const storageKey = `${LOCAL_ROOM_STORAGE_PREFIX}${this.room.code}`;
    const membersList = Array.from(this.localRoomMembers.values());

    if (!isPlaybackAction) {
      // Metadata actions (react / queue-sync / rename) must never clobber host playback state in localStorage
      let mergedStorage: Record<string, unknown> | null = null;
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const prev = JSON.parse(raw) as Record<string, unknown>;
          mergedStorage = {
            ...prev,
            membersList,
            queue: this.room.queue,
            reactions: this.room.reactions,
          };
          localStorage.setItem(storageKey, JSON.stringify(mergedStorage));
        }
      } catch {}
      try {
        this.roomChannel?.postMessage({
          action,
          code: this.room.code,
          updatedBy: this.peerId,
          member: selfMember,
          membersList,
          queue: this.room.queue,
          reactions: this.room.reactions,
        });
      } catch {}
      return;
    }

    const payload = {
      ...this.buildRoomPayload(action, this.room.code),
      ...(playbackOverride || {}),
      seq: this.roomSeq,
      member: selfMember,
      membersList,
      queue: this.room.queue,
      reactions: this.room.reactions,
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {}
    try {
      this.roomChannel?.postMessage(payload);
    } catch {}
  }

  private broadcastRoomStateIfActive(): void {
    if (!this.room.active || this.applyingRemoteDepth > 0 || !this.room.code || !this.room.isSelfHost) return;
    if (this.room.transport === 'local') {
      this.publishLocalRoomState('sync');
      return;
    }
    const roomCode = this.room.code;
    const payload = this.buildRoomPayload('sync', roomCode);
    void this.enqueueRoomPost(async () => {
      if (!this.room.active || this.room.code !== roomCode || !this.room.isSelfHost) return;
      const r = await fetchWithTimeout(
        '/api/music/room',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        4500
      );
      if (!r.ok) return;
      const data = (await r.json().catch(() => null)) as any;
      if (data?.room?.seq && this.room.code === roomCode) {
        this.roomSeq = data.room.seq;
        this.lastRoomUpdatedAt = Number(data.room.updatedAt) || Date.now();
        const nextMembers = this.normalizeMembersList(data.members || data.room.memberProfiles);
        if (nextMembers.length > 0) {
          this.updateRoomMembers(nextMembers, true);
        } else {
          this.room.listenerCount = data.listenerCount || this.room.listenerCount;
        }
        if (Array.isArray(data.room.queue)) {
          this.room.queue = this.normalizeQueue(data.room.queue);
        }
        if (Array.isArray(data.room.reactions)) {
          this.ingestIncomingReactions(data.room.reactions, false, data.serverNow);
        }
        this.room.lastSyncedAt = Date.now();
        this.emit();
      }
    }).catch(() => {});
  }

  private async applyIncomingRoomState(remote: any, nowMs: number, forceSync: boolean): Promise<void> {
    if (!remote) return;
    if (!forceSync && remote.updatedBy === this.peerId) return;

    const remoteSeq = typeof remote.seq === 'number' ? remote.seq : 0;
    const remoteUpdatedAt = Number(remote.updatedAt) || nowMs;
    const calcLiveExpectedPos = (refNowMs: number) =>
      Math.max(0, Number(remote.positionSec) || 0) +
      (remote.isPlaying ? Math.max(0, (refNowMs - remoteUpdatedAt) / 1000) : 0);

    // Steady-playback drift correction even when host seq hasn't incremented
    if (!forceSync && remoteSeq > 0 && remoteSeq <= this.roomSeq) {
      const isNewerTie = remoteSeq === this.roomSeq && remoteUpdatedAt > this.lastRoomUpdatedAt;
      if (!isNewerTie) {
        if (
          remoteSeq === this.roomSeq &&
          remote.isPlaying &&
          this.isPlaying &&
          this.applyingRemoteDepth === 0 &&
          Number.isFinite(this.audio.duration) &&
          this.audio.duration > 0
        ) {
          const expected = calcLiveExpectedPos(nowMs);
          const drift = Math.abs((this.audio.currentTime || 0) - expected);
          if (drift > 2.4) {
            const clamped = Math.max(0, Math.min(this.audio.duration, expected));
            this.audio.currentTime = clamped;
            this.smoothTime = clamped;
            this.syncMediaPosition();
          }
        }
        return;
      }
    }

    if (remoteSeq > 0) this.roomSeq = remoteSeq;
    this.lastRoomUpdatedAt = remoteUpdatedAt;

    this.applyingRemoteDepth += 1;
    try {
      const receivedAtLocal = Date.now();
      const skewOffset = nowMs - receivedAtLocal;

      // Cancel any stale pending metadata seek from an earlier track before updating src
      if (this.pendingMetadataSeekHandler) {
        this.audio.removeEventListener('loadedmetadata', this.pendingMetadataSeekHandler);
        this.pendingMetadataSeekHandler = null;
      }

      // Find or inject remote track cleanly
      let targetIdx = this.tracks.findIndex(
        (t) =>
          (remote.trackSongId && t.songId === remote.trackSongId) ||
          (remote.trackId && t.id === remote.trackId) ||
          (remote.trackSrc && t.src === remote.trackSrc)
      );
      if (targetIdx === -1 && remote.trackSrc) {
        const safeSrc = toHttps(remote.trackSrc);
        if (safeSrc) {
          const injected: MusicTrack = {
            id: remote.trackId || `room-${Date.now()}`,
            songId: remote.trackSongId || '',
            title: remote.trackTitle || '同步曲目',
            artist: remote.trackArtist || '一起听',
            album: `房间 ${this.room.code}`,
            duration: 0,
            cover: toHttps(remote.trackCover) || '/images/cover-m3.jpg',
            src: safeSrc,
            lrc: toHttps(remote.trackLrc),
          };
          this.tracks.unshift(injected);
          this.tracksVersion += 1;
          targetIdx = 0;
        }
      }

      if (targetIdx >= 0 && targetIdx !== this.currentIdx) {
        this.currentIdx = targetIdx;
        this.loadedTrackSrc = '';
      }

      const curTrack = this.getCurrentTrack();
      if (curTrack && curTrack.src && this.loadedTrackSrc !== curTrack.src) {
        this.lastErroredSrc = '';
        this.loadedTrackSrc = curTrack.src;
        this.audio.src = curTrack.src;
        this.syncMediaSessionMetadata();
        void this.loadLyricsForTrack(curTrack);
        void this.refreshCoverPalette(curTrack);
      }

      const expectedPos = calcLiveExpectedPos(nowMs);
      const drift = Math.abs((this.audio.currentTime || 0) - expectedPos);
      if (forceSync || drift > 1.8) {
        if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
          const clamped = Math.max(0, Math.min(this.audio.duration, expectedPos));
          this.audio.currentTime = clamped;
          this.smoothTime = clamped;
          this.syncMediaPosition();
        } else {
          const seekOnce = () => {
            this.pendingMetadataSeekHandler = null;
            if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
              const liveExpected = calcLiveExpectedPos(Date.now() + skewOffset);
              const clamped = Math.max(0, Math.min(this.audio.duration, liveExpected));
              this.audio.currentTime = clamped;
              this.smoothTime = clamped;
              this.syncMediaPosition();
            }
          };
          this.pendingMetadataSeekHandler = seekOnce;
          this.audio.addEventListener('loadedmetadata', seekOnce, { once: true });
        }
      }

      this.cancelFade();
      this.audio.volume = this.isMuted ? 0 : this.volume;

      if (remote.isPlaying && this.audio.paused) {
        try {
          await this.audio.play();
          this.isPlaying = true;
          this.statusHint = '';
          this.syncMediaSessionPlaybackState();
          this.syncMediaPosition();
        } catch {
          this.isPlaying = false;
          this.statusHint = '点击播放以同步房间音频';
        }
      } else if (!remote.isPlaying && !this.audio.paused) {
        this.audio.pause();
        this.isPlaying = false;
        this.syncMediaSessionPlaybackState();
        this.syncMediaPosition();
      }
      this.emit();
    } finally {
      this.applyingRemoteDepth = Math.max(0, this.applyingRemoteDepth - 1);
    }
  }
}

export function getOrCreateMusicEngine(cfg?: MusicInitConfig): SonettoMusicEngine | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { __SONETTO_MUSIC__?: SonettoMusicEngine };
  if (win.__SONETTO_MUSIC__) return win.__SONETTO_MUSIC__;
  if (!cfg) return null;
  win.__SONETTO_MUSIC__ = new SonettoMusicEngine(cfg);
  return win.__SONETTO_MUSIC__;
}
