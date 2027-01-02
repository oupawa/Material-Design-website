import {
  M3_SEED_PRESETS,
  applyM3TokensToRoot,
  generateM3TokensFromHex,
  hexToHue,
  hueToSeedHex,
  type M3ContrastLevel,
  type M3SchemeVariant,
} from '../utils/m3Theme';
import {
  siteConfig,
  type FontPreset,
  type LanguageCode,
  type PostLayoutMode,
  type SidebarLayoutMode,
  type ThemeMode,
  type WallpaperMode,
} from '../config/siteConfig';
import { wallpaperConfig, type RandomWallpaperApiSource } from '../config/layoutConfig';
import { galleryConfig } from '../config/galleryConfig';
import { MASCOT_DEFAULTS } from '../config/mascotDefaults';
import { profileConfig } from '../config/profileConfig';
import { translations } from '../i18n/translations';
import {
  computeCoverObjectPosition,
  getCachedFocalPoint,
  getHeuristicFallbackFocal,
  type FocalPoint,
} from '../utils/smartFocalLite';

export type AmbientWeatherMode = 'off' | 'reverse-storm';

export interface UserPrefs {
  mode: ThemeMode;
  seedHex: string;
  hue: number;
  variant: M3SchemeVariant;
  contrast: M3ContrastLevel;
  roundness: number; // Google Sans Flex ROND axis 0..100
  wallpaper: WallpaperMode;
  ambientWeather: AmbientWeatherMode; // 'off' (default) | 'reverse-storm' (Storm)
  wallpaperImage: string; // '__reverse1999__' (default), preset URL, custom URL, '__custom__', or '__random__' (external API)
  wallpaperRandomSource: string; // builtin API id ('alcy' | 'loliapi' | 'likefirefly') or custom API id
  wallpaperDim: number; // 0..90 scrim opacity %
  wallpaperBlur: number; // 0..24 backdrop blur px
  wallpaperPosX: number; // 0..100 horizontal focal position %
  wallpaperPosY: number; // 0..100 vertical focal position %
  wallpaperAutoFocus: boolean; // true = automatic face/portrait safe-zone framing
  wallpaperAutoColor: boolean; // true = extract M3 2025 Monet seed color from active wallpaper
  wallpaperLocked: boolean; // true when current random wallpaper was locked to its concrete URL
  profileBgImage: string; // '' (default gradient), '__custom__' (local upload), '__wallpaper__' (sync site bg), or URL
  profileBgPosY: number; // 0..100 vertical focal position % for profile header image
  postLayout: PostLayoutMode;
  sidebar: SidebarLayoutMode;
  font: FontPreset;
  lang: LanguageCode;
  mascotAutoShow: boolean; // auto-show 3D model when cloud asset is configured
  mascotScale: number; // 60..160 % scale for 3D mascot viewport
  mascotFraming: 'upper' | 'full' | 'closeup'; // camera framing preset
  mascotSubtitleLang: 'zh' | 'en' | 'both'; // subtitle display mode (Chinese, English, or Bilingual)
  mascotPosX: number | null; // 0..1 normalized horizontal placement (null = default bottom-left)
  mascotPosY: number | null; // 0..1 normalized vertical placement (null = default bottom-left)
  mascotSceneReact: boolean; // react to Storm, dark/light theme & page visits
}

// Bumped to v3 so users immediately receive the high-legibility SPEC_2025 palette
const PREFS_KEY = 'lumina_m3e_prefs_v3';
const TOKENS_KEY = 'lumina_m3e_tokens_v3';
const CUSTOM_BG_KEY = 'lumina_m3e_custom_bg_v1';
const CUSTOM_PROFILE_BG_KEY = 'lumina_m3e_profile_bg_v1';
const CUSTOM_APIS_KEY = 'lumina_m3e_random_apis_v1';
const WP_COLOR_CACHE_KEY = 'lumina_m3e_wp_color_cache_v1';

export function getDefaultPrefs(): UserPrefs {
  return {
    mode: siteConfig.theme.defaultMode,
    seedHex: siteConfig.theme.defaultSeedHex,
    hue: siteConfig.theme.defaultHue,
    variant: siteConfig.theme.defaultVariant,
    contrast: siteConfig.theme.defaultContrast,
    roundness: siteConfig.theme.defaultRoundness,
    wallpaper: siteConfig.layout.defaultWallpaperMode,
    ambientWeather: 'off',
    wallpaperImage: '__reverse1999__',
    wallpaperRandomSource: wallpaperConfig.randomApis[0]?.id || 'alcy',
    wallpaperDim: 50,
    wallpaperBlur: 0,
    wallpaperPosX: 50,
    wallpaperPosY: 50,
    wallpaperAutoFocus: true,
    wallpaperAutoColor: false,
    wallpaperLocked: false,
    profileBgImage: profileConfig.headerImage || '',
    profileBgPosY: profileConfig.headerPosY ?? 50,
    postLayout: siteConfig.layout.defaultPostLayout,
    sidebar: siteConfig.layout.defaultSidebarLayout,
    font: siteConfig.layout.defaultFont,
    lang: siteConfig.lang,
    mascotAutoShow: false,
    mascotScale: MASCOT_DEFAULTS.defaultScale,
    mascotFraming: MASCOT_DEFAULTS.defaultFraming,
    mascotSubtitleLang: MASCOT_DEFAULTS.defaultSubtitleLang,
    mascotPosX: null,
    mascotPosY: null,
    mascotSceneReact: true,
  };
}

function normalizeAmbientWeather(raw: unknown): AmbientWeatherMode {
  return raw === 'reverse-storm' ? 'reverse-storm' : 'off';
}

export function loadPrefs(): UserPrefs {
  const defaults = getDefaultPrefs();
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = { ...defaults, ...JSON.parse(raw) } as UserPrefs;
    parsed.font = parsed.font === 'rounded' ? 'rounded' : 'sans';
    parsed.ambientWeather = normalizeAmbientWeather(parsed.ambientWeather);
    parsed.mascotSceneReact = parsed.mascotSceneReact !== false;
    return parsed;
  } catch {
    return defaults;
  }
}

export function resolveIsDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyLanguage(lang: LanguageCode, root: ParentNode = document): void {
  const dict = translations[lang] ?? translations['zh-CN'];
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (key && dict[key]) {
      el.textContent = dict[key];
    }
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-label]').forEach((el) => {
    const key = el.dataset.i18nLabel;
    if (!key || !dict[key]) return;
    el.setAttribute('aria-label', dict[key]);
    if (el.hasAttribute('title')) el.title = dict[key];
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (key && dict[key]) {
      el.placeholder = dict[key];
    }
  });
}

export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches;
}

interface RandomBgWindow {
  __SONETTO_BG_SEED__?: number;
  __SONETTO_RANDOM_BG__?: string;
  __SONETTO_RANDOM_DEVICE__?: 'pc' | 'mobile';
  __SONETTO_RANDOM_SOURCE__?: string;
  __SONETTO_R1999_BG__?: string;
  __SONETTO_R1999_DEVICE__?: 'pc' | 'mobile';
  __SONETTO_R1999_FROM_SEED__?: boolean;
  __SONETTO_ACTIVE_BG__?: string;
}

const R1999_POOL_CACHE_KEY = 'sonetto_r1999_pool_v1';
const R1999_SEEN_KEY = 'sonetto_r1999_seen_v1';
const R1999_POOL_TTL_MS = 6 * 60 * 60 * 1000;

interface R1999CatalogPool {
  landscape: string[];
  portrait: string[];
  total: number;
  syncedAt: number;
  isLive: boolean;
}

let liveR1999Pool: R1999CatalogPool | null = null;
let liveR1999FetchInFlight: Promise<R1999CatalogPool> | null = null;

function sanitizeR1999Urls(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const url = item.trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

function getSeedR1999Pool(): R1999CatalogPool {
  const landscape = galleryConfig.reverse1999.fallbackWallpapers
    .filter((item) => item.orientation === 'landscape')
    .map((item) => item.url);
  const portrait = galleryConfig.reverse1999.fallbackWallpapers
    .filter((item) => item.orientation === 'portrait')
    .map((item) => item.url);
  return {
    landscape,
    portrait,
    total: landscape.length + portrait.length,
    syncedAt: 0,
    isLive: false,
  };
}

function readCachedR1999Pool(): R1999CatalogPool | null {
  try {
    const raw = localStorage.getItem(R1999_POOL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      landscape?: unknown;
      portrait?: unknown;
      syncedAt?: unknown;
    };
    const landscape = sanitizeR1999Urls(parsed?.landscape);
    const portrait = sanitizeR1999Urls(parsed?.portrait);
    const total = landscape.length + portrait.length;
    if (total === 0) return null;
    return {
      landscape,
      portrait,
      total,
      syncedAt: typeof parsed?.syncedAt === 'number' ? parsed.syncedAt : 0,
      isLive: true,
    };
  } catch {
    return null;
  }
}

function saveCachedR1999Pool(pool: R1999CatalogPool): void {
  try {
    localStorage.setItem(
      R1999_POOL_CACHE_KEY,
      JSON.stringify({
        landscape: pool.landscape,
        portrait: pool.portrait,
        total: pool.total,
        syncedAt: pool.syncedAt,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function getBestAvailableR1999Pool(): R1999CatalogPool {
  if (liveR1999Pool && liveR1999Pool.total > 0) return liveR1999Pool;
  const cached = readCachedR1999Pool();
  if (cached) {
    liveR1999Pool = cached;
    return cached;
  }
  return getSeedR1999Pool();
}

export function getR1999PoolStats(): {
  total: number;
  landscapeCount: number;
  portraitCount: number;
  synced: boolean;
} {
  const pool = getBestAvailableR1999Pool();
  return {
    total: pool.total,
    landscapeCount: pool.landscape.length,
    portraitCount: pool.portrait.length,
    synced: pool.isLive && pool.total > galleryConfig.reverse1999.fallbackWallpapers.length,
  };
}

async function loadLiveR1999Pool(forceRefresh = false): Promise<R1999CatalogPool> {
  const now = Date.now();
  const cached = liveR1999Pool || readCachedR1999Pool();
  if (
    !forceRefresh &&
    cached &&
    cached.isLive &&
    cached.total > galleryConfig.reverse1999.fallbackWallpapers.length &&
    now - cached.syncedAt < R1999_POOL_TTL_MS
  ) {
    liveR1999Pool = cached;
    return cached;
  }
  if (liveR1999FetchInFlight) return liveR1999FetchInFlight;

  liveR1999FetchInFlight = (async () => {
    try {
      const endpoint = forceRefresh
        ? '/api/reverse1999-wallpapers?mode=pool&refresh=1'
        : '/api/reverse1999-wallpapers?mode=pool';
      const res = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = (await res.json()) as {
          ok?: boolean;
          landscape?: unknown;
          portrait?: unknown;
          items?: Array<{ url?: string; orientation?: 'landscape' | 'portrait' }>;
        };
        let landscape = sanitizeR1999Urls(data.landscape);
        let portrait = sanitizeR1999Urls(data.portrait);

        // Graceful backward-compatible parse if an older edge cache responds with `items`
        if (landscape.length === 0 && portrait.length === 0 && Array.isArray(data.items)) {
          landscape = sanitizeR1999Urls(
            data.items.filter((it) => it?.orientation !== 'portrait').map((it) => it?.url)
          );
          portrait = sanitizeR1999Urls(
            data.items.filter((it) => it?.orientation === 'portrait').map((it) => it?.url)
          );
        }

        const total = landscape.length + portrait.length;
        if (total > 0) {
          const freshPool: R1999CatalogPool = {
            landscape,
            portrait,
            total,
            syncedAt: Date.now(),
            isLive: true,
          };
          liveR1999Pool = freshPool;
          saveCachedR1999Pool(freshPool);
          window.dispatchEvent(
            new CustomEvent('lumina:r1999-pool-synced', {
              detail: {
                total: freshPool.total,
                landscapeCount: freshPool.landscape.length,
                portraitCount: freshPool.portrait.length,
              },
            })
          );
          return freshPool;
        }
      }
    } catch {
      // Fall back to stale localStorage cache or SSR verified official Reverse: 1999 pool
    }
    return cached || getSeedR1999Pool();
  })();

  try {
    return await liveR1999FetchInFlight;
  } finally {
    liveR1999FetchInFlight = null;
  }
}

function pickFromR1999Pool(pool: R1999CatalogPool, device: 'pc' | 'mobile', excludeUrl?: string): string {
  const preferred = device === 'mobile' ? pool.portrait : pool.landscape;
  const list = preferred.length > 0 ? preferred : device === 'mobile' ? pool.landscape : pool.portrait;
  if (list.length === 0) return wallpaperConfig.fullscreenImage;

  let seenObj: { pc: string[]; mobile: string[] } = { pc: [], mobile: [] };
  try {
    const raw = localStorage.getItem(R1999_SEEN_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { pc?: unknown; mobile?: unknown };
      if (Array.isArray(parsed?.pc)) seenObj.pc = parsed.pc.filter((u): u is string => typeof u === 'string');
      if (Array.isArray(parsed?.mobile)) seenObj.mobile = parsed.mobile.filter((u): u is string => typeof u === 'string');
    }
  } catch {}

  let seenList = seenObj[device];
  const seenSet = new Set(seenList);
  let candidates = list.filter((u) => u !== excludeUrl && !seenSet.has(u));

  // Once the user has cycled through every official Reverse: 1999 wallpaper for this orientation,
  // start a fresh non-repeating shuffle round across the full catalog.
  if (candidates.length === 0) {
    seenList = [];
    candidates = excludeUrl && list.length > 1 ? list.filter((u) => u !== excludeUrl) : list;
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)] || list[0];
  try {
    seenList.push(chosen);
    const maxKeep = Math.max(1, list.length - 1);
    if (seenList.length > maxKeep) {
      seenList = seenList.slice(seenList.length - maxKeep);
    }
    seenObj[device] = seenList;
    localStorage.setItem(R1999_SEEN_KEY, JSON.stringify(seenObj));
    sessionStorage.setItem('sonetto_last_r1999_bg', chosen);
  } catch {}

  return chosen;
}

export function getOrPickReverse1999Wallpaper(forceNew = false): string {
  const win = getRandomBgWindow();
  const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
  if (!forceNew && win.__SONETTO_R1999_BG__ && win.__SONETTO_R1999_DEVICE__ === device) {
    return win.__SONETTO_R1999_BG__;
  }
  let prev = win.__SONETTO_R1999_BG__ || '';
  if (!prev) {
    try {
      prev = sessionStorage.getItem('sonetto_last_r1999_bg') || '';
    } catch {}
  }
  const pool = getBestAvailableR1999Pool();
  const chosen = pickFromR1999Pool(pool, device, prev);
  win.__SONETTO_R1999_BG__ = chosen;
  win.__SONETTO_R1999_DEVICE__ = device;
  win.__SONETTO_R1999_FROM_SEED__ = !pool.isLive;
  win.__SONETTO_ACTIVE_BG__ = chosen;
  return chosen;
}

export function loadCustomWallpaperApis(): RandomWallpaperApiSource[] {
  try {
    const raw = localStorage.getItem(CUSTOM_APIS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RandomWallpaperApiSource =>
          Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.pc === 'string')
      )
      .map((item) => ({
        id: item.id,
        name: item.name.trim(),
        description: String(item.description || '自定义随机图接口').trim(),
        pc: item.pc.trim(),
        mobile: (item.mobile || item.pc).trim(),
        builtin: false,
      }));
  } catch {
    return [];
  }
}

export function getRandomWallpaperApis(): RandomWallpaperApiSource[] {
  return [...wallpaperConfig.randomApis, ...loadCustomWallpaperApis()];
}

export function getActiveRandomWallpaperApi(sourceId?: string): RandomWallpaperApiSource {
  const all = getRandomWallpaperApis();
  const targetId = sourceId || loadPrefs().wallpaperRandomSource || 'alcy';
  return all.find((item) => item.id === targetId) || wallpaperConfig.randomApis[0];
}

export function addCustomWallpaperApi(input: {
  name: string;
  pc: string;
  mobile?: string;
  description?: string;
}): RandomWallpaperApiSource {
  const name = input.name.trim();
  const pc = input.pc.trim();
  const mobile = (input.mobile || '').trim() || pc;
  if (!name) throw new Error('请输入 API 名称');
  if (!/^https:\/\/\S+$/i.test(pc)) throw new Error('PC 端地址须以 https:// 开头');
  if (!/^https:\/\/\S+$/i.test(mobile)) throw new Error('移动端地址须以 https:// 开头');

  const newSource: RandomWallpaperApiSource = {
    id: `custom-${Date.now()}`,
    name,
    description: (input.description || '').trim() || (mobile !== pc ? 'PC / 移动端双地址自定义接口' : '通用自定义随机图接口'),
    pc,
    mobile,
    builtin: false,
  };
  const existing = loadCustomWallpaperApis();
  localStorage.setItem(CUSTOM_APIS_KEY, JSON.stringify([...existing, newSource]));
  return newSource;
}

export function removeCustomWallpaperApi(id: string): void {
  const next = loadCustomWallpaperApis().filter((item) => item.id !== id);
  localStorage.setItem(CUSTOM_APIS_KEY, JSON.stringify(next));
  const cur = loadPrefs();
  if (cur.wallpaperRandomSource === id) {
    updatePrefs({ wallpaperRandomSource: wallpaperConfig.randomApis[0]?.id || 'alcy' });
  } else {
    window.dispatchEvent(new CustomEvent('lumina:prefs-changed', { detail: { prefs: cur } }));
  }
}

let randomResolveInFlight: Promise<string> | null = null;

function getRandomBgWindow(): RandomBgWindow {
  return window as unknown as RandomBgWindow;
}

function getOrCreateRandomBgSeed(forceNew = false): number {
  const win = getRandomBgWindow();
  if (forceNew || !win.__SONETTO_BG_SEED__) {
    win.__SONETTO_BG_SEED__ = Date.now();
  }
  return win.__SONETTO_BG_SEED__;
}

export interface AutoFocalState {
  enabled: boolean;
  url: string;
  focal: FocalPoint;
  heroPos: { x: number; y: number };
  bgPos: { x: number; y: number };
}

let lastAutoFocalState: AutoFocalState | null = null;
let focalRequestSeq = 0;

export function getAutoFocalState(): AutoFocalState | null {
  return lastAutoFocalState;
}

function resolveCurrentImageNaturalSize(focal?: FocalPoint | null): { w: number; h: number } {
  if (focal?.w && focal?.h && focal.w > 0 && focal.h > 0) {
    return { w: focal.w, h: focal.h };
  }
  const heroImgEl = document.getElementById('hero-banner-img') as HTMLImageElement | null;
  if (heroImgEl && heroImgEl.naturalWidth > 0 && heroImgEl.naturalHeight > 0) {
    return { w: heroImgEl.naturalWidth, h: heroImgEl.naturalHeight };
  }
  const backdropImgEl = document.getElementById('global-wallpaper-img') as HTMLImageElement | null;
  if (backdropImgEl && backdropImgEl.naturalWidth > 0 && backdropImgEl.naturalHeight > 0) {
    return { w: backdropImgEl.naturalWidth, h: backdropImgEl.naturalHeight };
  }
  return isMobileViewport() ? { w: 1440, h: 2560 } : { w: 2436, h: 1125 };
}

function applyComputedFraming(url: string, focal: FocalPoint, prefsOverride?: UserPrefs): void {
  const prefs = prefsOverride || loadPrefs();
  const root = document.documentElement;
  if (prefs.wallpaperAutoFocus === false) {
    root.style.removeProperty('--md-hero-pos-x');
    root.style.removeProperty('--md-hero-pos-y');
    root.style.removeProperty('--md-bg-pos-x');
    root.style.removeProperty('--md-bg-pos-y');
    lastAutoFocalState = {
      enabled: false,
      url,
      focal,
      heroPos: { x: prefs.wallpaperPosX, y: prefs.wallpaperPosY },
      bgPos: { x: prefs.wallpaperPosX, y: prefs.wallpaperPosY },
    };
    window.dispatchEvent(new CustomEvent('lumina:focal-updated', { detail: lastAutoFocalState }));
    return;
  }

  const { w: natW, h: natH } = resolveCurrentImageNaturalSize(focal);
  const mobile = isMobileViewport();

  // 1. Project onto Hero Banner (#hero-banner-img) keeping face inside unoccluded band above bottom text
  const heroVisual = document.querySelector<HTMLElement>('.hero-banner-visual');
  const heroOverlay = document.getElementById('hero-text-overlay');
  const heroBoxW = heroVisual?.clientWidth || (mobile ? Math.max(320, window.innerWidth - 32) : 1360);
  const heroBoxH = heroVisual?.clientHeight || (mobile ? 310 : 320);
  const overlayH = heroOverlay?.offsetHeight || heroBoxH * 0.42;
  const clearBandH = Math.max(heroBoxH * 0.44, heroBoxH - overlayH * 0.72);
  const heroTargetY = Math.max(0.24, Math.min(0.42, (clearBandH * 0.5) / heroBoxH));
  const heroPos = computeCoverObjectPosition(natW, natH, heroBoxW, heroBoxH, focal, {
    x: 0.5,
    y: heroTargetY,
  });

  // 2. Project onto Fullscreen / Translucent Wallpaper (#global-wallpaper-img)
  const vw = Math.max(320, window.innerWidth || 390);
  const vh = Math.max(320, window.innerHeight || 844);
  const bgPos = computeCoverObjectPosition(natW, natH, vw, vh, focal, {
    x: 0.5,
    y: mobile ? 0.36 : 0.4,
  });

  root.style.setProperty('--md-hero-pos-x', `${heroPos.x}%`);
  root.style.setProperty('--md-hero-pos-y', `${heroPos.y}%`);
  root.style.setProperty('--md-bg-pos-x', `${bgPos.x}%`);
  root.style.setProperty('--md-bg-pos-y', `${bgPos.y}%`);

  lastAutoFocalState = {
    enabled: true,
    url,
    focal,
    heroPos,
    bgPos,
  };
  window.dispatchEvent(new CustomEvent('lumina:focal-updated', { detail: lastAutoFocalState }));
}

function hasWallpaperTarget(mode: WallpaperMode): boolean {
  return (wallpaperUsesBackdrop(mode) && Boolean(document.getElementById('global-wallpaper-img'))) ||
    (wallpaperUsesHero(mode) && Boolean(document.getElementById('hero-banner-img')));
}

export function syncSmartWallpaperFraming(urlOverride?: string, prefsOverride?: UserPrefs): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = (urlOverride || getRandomBgWindow().__SONETTO_ACTIVE_BG__ || '').trim();
  const prefs = prefsOverride || loadPrefs();
  const root = document.documentElement;
  const seq = ++focalRequestSeq;

  if (prefs.wallpaperAutoFocus === false) {
    root.style.removeProperty('--md-hero-pos-x');
    root.style.removeProperty('--md-hero-pos-y');
    root.style.removeProperty('--md-bg-pos-x');
    root.style.removeProperty('--md-bg-pos-y');
    const fallback = getCachedFocalPoint(url) || getHeuristicFallbackFocal();
    lastAutoFocalState = {
      enabled: false,
      url,
      focal: fallback,
      heroPos: { x: prefs.wallpaperPosX, y: prefs.wallpaperPosY },
      bgPos: { x: prefs.wallpaperPosX, y: prefs.wallpaperPosY },
    };
    window.dispatchEvent(new CustomEvent('lumina:focal-updated', { detail: lastAutoFocalState }));
    return;
  }

  if (!url || !hasWallpaperTarget(prefs.wallpaper)) return;

  // Immediate synchronous pass using cached detection or portrait-aware heuristic
  const cached = getCachedFocalPoint(url);
  if (cached) {
    applyComputedFraming(url, cached, prefs);
    return;
  }

  const dims = resolveCurrentImageNaturalSize(null);
  applyComputedFraming(url, getHeuristicFallbackFocal(dims.w, dims.h), prefs);

  // Async pixel-level face/portrait recognition (cached in localStorage after first run).
  // Deferred until after initial load + idle so `/api/image-cors` never competes with LCP hero painting.
  const isCurrent = () => {
    if (seq !== focalRequestSeq || getRandomBgWindow().__SONETTO_ACTIVE_BG__ !== url) return false;
    const latest = loadPrefs();
    return latest.wallpaperAutoFocus !== false && hasWallpaperTarget(latest.wallpaper);
  };
  const runDetect = async () => {
    if (!isCurrent()) return;
    try {
      const { detectImageFocalPoint } = await import('../utils/smartFocal');
      if (!isCurrent()) return;
      const detected = await detectImageFocalPoint(url, resolveCurrentImageNaturalSize(null));
      if (isCurrent()) applyComputedFraming(url, detected);
    } catch {
      // Optional analysis failed. Keep the synchronous framing applied above.
    }
  };
  const scheduleIdleDetect = () => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    if (typeof ric === 'function') {
      ric(runDetect, { timeout: 2500 });
    } else {
      window.setTimeout(runDetect, 400);
    }
  };
  if (document.readyState === 'complete') {
    scheduleIdleDetect();
  } else {
    window.addEventListener('load', scheduleIdleDetect, { once: true });
  }
}

let wpColorRequestSeq = 0;

function makeWpColorCacheKey(url: string): string {
  return url.startsWith('data:image/')
    ? `data:${url.length}:${url.slice(0, 64)}:${url.slice(-32)}`
    : url;
}

function readCachedWpSeedHex(url: string): string | null {
  try {
    const raw = localStorage.getItem(WP_COLOR_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    const hit = map?.[makeWpColorCacheKey(url)];
    return typeof hit === 'string' && /^#[0-9a-fA-F]{6}$/.test(hit) ? hit : null;
  } catch {
    return null;
  }
}

function writeCachedWpSeedHex(url: string, seedHex: string): void {
  try {
    const raw = localStorage.getItem(WP_COLOR_CACHE_KEY);
    const map: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const key = makeWpColorCacheKey(url);
    map[key] = seedHex;
    const keys = Object.keys(map);
    if (keys.length > 60) {
      for (const oldKey of keys.slice(0, keys.length - 60)) {
        delete map[oldKey];
      }
    }
    localStorage.setItem(WP_COLOR_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export async function syncWallpaperMonetColor(
  urlOverride?: string,
  options?: { forceApply?: boolean; notify?: boolean }
): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const prefs = loadPrefs();
  if (!options?.forceApply && !prefs.wallpaperAutoColor) return null;
  const url = (urlOverride || getRandomBgWindow().__SONETTO_ACTIVE_BG__ || getCurrentWallpaperUrl()).trim();
  if (!url) return null;

  const applySeed = (seedHex: string) => {
    const latest = loadPrefs();
    if (!options?.forceApply && !latest.wallpaperAutoColor) return;
    if (getRandomBgWindow().__SONETTO_ACTIVE_BG__ && getRandomBgWindow().__SONETTO_ACTIVE_BG__ !== url) return;
    const nextHue = hexToHue(seedHex);
    if (latest.seedHex.toLowerCase() === seedHex.toLowerCase() && latest.hue === nextHue) {
      if (options?.notify) showSnackbar(`已提取当前壁纸主色 ${seedHex.toUpperCase()}`);
      return;
    }
    updatePrefs({ seedHex, hue: nextHue });
    if (options?.notify) showSnackbar(`已提取当前壁纸主色 ${seedHex.toUpperCase()}`);
  };

  const cached = readCachedWpSeedHex(url);
  if (cached) {
    applySeed(cached);
    return cached;
  }

  const seq = ++wpColorRequestSeq;
  try {
    const { extractCoverPalette } = await import('../utils/musicTheme');
    const palette = await extractCoverPalette(url, url);
    if (seq !== wpColorRequestSeq) return null;
    if (!palette?.seedHex) return null;
    if (palette.extracted) {
      writeCachedWpSeedHex(url, palette.seedHex);
    }
    applySeed(palette.seedHex);
    return palette.seedHex;
  } catch {
    return null;
  }
}

function wallpaperUsesBackdrop(mode: WallpaperMode): boolean {
  return mode === 'fullscreen' || mode === 'translucent';
}

function wallpaperUsesHero(mode: WallpaperMode): boolean {
  return mode !== 'solid' && mode !== 'fullscreen';
}

function setRenderedWallpaperElements(url: string, prefsOverride?: UserPrefs): void {
  const activePrefs = prefsOverride || loadPrefs();
  const needsBackdrop = wallpaperUsesBackdrop(activePrefs.wallpaper);
  const heroImgEl = document.getElementById('hero-banner-img') as HTMLImageElement | null;
  const needsHero = Boolean(heroImgEl) && wallpaperUsesHero(activePrefs.wallpaper);

  getRandomBgWindow().__SONETTO_ACTIVE_BG__ = url;
  const backdropImgEl = document.getElementById('global-wallpaper-img') as HTMLImageElement | null;
  if (backdropImgEl && needsBackdrop) {
    if (!backdropImgEl.dataset.errBound) {
      backdropImgEl.dataset.errBound = 'true';
      backdropImgEl.addEventListener('error', () => {
        if (backdropImgEl.getAttribute('src') !== wallpaperConfig.fullscreenImage) {
          backdropImgEl.src = wallpaperConfig.fullscreenImage;
        }
      });
      backdropImgEl.addEventListener('load', () => {
        const cur = getRandomBgWindow().__SONETTO_ACTIVE_BG__;
        if (cur) syncSmartWallpaperFraming(cur);
      });
    }
    if (backdropImgEl.getAttribute('src') !== url) {
      backdropImgEl.src = url;
    }
  }

  if (heroImgEl && needsHero) {
    if (!heroImgEl.dataset.errBound) {
      heroImgEl.dataset.errBound = 'true';
      heroImgEl.addEventListener('error', () => {
        if (heroImgEl.getAttribute('src') !== wallpaperConfig.bannerImage) {
          heroImgEl.src = wallpaperConfig.bannerImage;
        }
      });
      heroImgEl.addEventListener('load', () => {
        const cur = getRandomBgWindow().__SONETTO_ACTIVE_BG__;
        if (cur) syncSmartWallpaperFraming(cur);
      });
    }
    if (heroImgEl.getAttribute('src') !== url) {
      heroImgEl.src = url;
    }
  }

  if (needsBackdrop || needsHero) {
    syncSmartWallpaperFraming(url, activePrefs);
  }
  if (activePrefs.wallpaperAutoColor) {
    void syncWallpaperMonetColor(url);
  }
}

async function fetchConcreteRandomWallpaper(forceNew = false, sourceIdOverride?: string): Promise<string> {
  const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
  const source = getActiveRandomWallpaperApi(sourceIdOverride);
  const win = getRandomBgWindow();

  if (
    !forceNew &&
    win.__SONETTO_RANDOM_BG__ &&
    win.__SONETTO_RANDOM_DEVICE__ === device &&
    win.__SONETTO_RANDOM_SOURCE__ === source.id
  ) {
    return win.__SONETTO_RANDOM_BG__;
  }

  if (randomResolveInFlight && !forceNew && win.__SONETTO_RANDOM_SOURCE__ === source.id) {
    return randomResolveInFlight;
  }

  const rawEndpoint = device === 'mobile' ? source.mobile : source.pc;
  const fallbackUrl = `${rawEndpoint}${rawEndpoint.includes('?') ? '&' : '?'}_t=${getOrCreateRandomBgSeed(forceNew)}`;
  const resolverUrl = source.builtin
    ? `/api/random-wallpaper?source=${encodeURIComponent(source.id)}&device=${device}&_t=${Date.now()}`
    : `/api/random-wallpaper?url=${encodeURIComponent(rawEndpoint)}&device=${device}&_t=${Date.now()}`;

  const task = (async () => {
    try {
      const res = await fetch(resolverUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7500),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = (await res.json()) as { ok?: boolean; url?: string };
        if (data.url && /^https?:\/\//i.test(data.url)) {
          win.__SONETTO_RANDOM_BG__ = data.url;
          win.__SONETTO_RANDOM_DEVICE__ = device;
          win.__SONETTO_RANDOM_SOURCE__ = source.id;
          return data.url;
        }
      }
    } catch {
      // Fallback for local static preview without Worker
    }
    win.__SONETTO_RANDOM_BG__ = fallbackUrl;
    win.__SONETTO_RANDOM_DEVICE__ = device;
    win.__SONETTO_RANDOM_SOURCE__ = source.id;
    return fallbackUrl;
  })();

  randomResolveInFlight = task;
  try {
    return await task;
  } finally {
    if (randomResolveInFlight === task) randomResolveInFlight = null;
  }
}

export function resolveWallpaperUrl(wallpaperImage?: string): string {
  const fallback = wallpaperConfig.fullscreenImage;
  const raw = (wallpaperImage || '').trim();
  if (!raw || raw === '__reverse1999__') {
    return getOrPickReverse1999Wallpaper(false);
  }
  if (raw === '__random__') {
    const win = getRandomBgWindow();
    const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
    const source = getActiveRandomWallpaperApi();
    if (
      win.__SONETTO_RANDOM_BG__ &&
      win.__SONETTO_RANDOM_DEVICE__ === device &&
      win.__SONETTO_RANDOM_SOURCE__ === source.id
    ) {
      return win.__SONETTO_RANDOM_BG__;
    }
    const base = device === 'mobile' ? source.mobile : source.pc;
    return `${base}${base.includes('?') ? '&' : '?'}_t=${getOrCreateRandomBgSeed(false)}`;
  }
  if (raw === '__custom__') {
    try {
      const saved = localStorage.getItem(CUSTOM_BG_KEY);
      if (saved && saved.startsWith('data:image/')) return saved;
    } catch {
      // Ignore storage access error
    }
    return fallback;
  }
  if (/^(https?:\/\/|\/)/i.test(raw)) return raw;
  return fallback;
}

export function resolveProfileBgUrl(profileBgImage?: string): string {
  const raw = (profileBgImage || '').trim();
  if (!raw) return '';
  if (raw === '__wallpaper__') {
    return getCurrentWallpaperUrl();
  }
  if (raw === '__custom__') {
    try {
      const saved = localStorage.getItem(CUSTOM_PROFILE_BG_KEY);
      if (saved && saved.startsWith('data:image/')) return saved;
    } catch {
      // Ignore storage access error
    }
    return '';
  }
  if (/^(https?:\/\/|\/|data:image\/)/i.test(raw)) return raw;
  return '';
}

function setRenderedProfileBgElements(url: string, posY: number): void {
  const imgEl = document.getElementById('profile-header-bg-img') as HTMLImageElement | null;
  const scrimEl = document.getElementById('profile-header-scrim');
  const decorEl = document.getElementById('profile-header-decor');
  if (!imgEl) return;

  if (!imgEl.dataset.errBound) {
    imgEl.dataset.errBound = 'true';
    imgEl.addEventListener('error', () => {
      imgEl.classList.add('hidden');
      scrimEl?.classList.add('hidden');
      decorEl?.classList.remove('opacity-0');
    });
  }

  if (url) {
    if (imgEl.getAttribute('src') !== url) {
      imgEl.src = url;
    }
    imgEl.style.objectPosition = `50% ${posY}%`;
    imgEl.classList.remove('hidden');
    scrimEl?.classList.remove('hidden');
    decorEl?.classList.add('opacity-0');
  } else {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
    scrimEl?.classList.add('hidden');
    decorEl?.classList.remove('opacity-0');
  }
}

export function getCurrentWallpaperUrl(): string {
  const prefs = loadPrefs();
  if (prefs.wallpaperImage === '__reverse1999__' || !prefs.wallpaperImage) {
    return getOrPickReverse1999Wallpaper(false);
  }
  if (prefs.wallpaperImage === '__random__') {
    const win = getRandomBgWindow();
    if (win.__SONETTO_RANDOM_BG__) return win.__SONETTO_RANDOM_BG__;
  }
  return resolveWallpaperUrl(prefs.wallpaperImage);
}

let lastColorKey = '';
let lastTokens: Record<string, string> | null = null;
const m3TokenMemo = new Map<string, Record<string, string>>();
let themeSwitchRaf = 0;
let lastLangApplied = '';
let lastFaviconKey = '';
let lastFaviconDataUrl = '';
let faviconMaskPromise: Promise<HTMLImageElement | null> | null = null;

const FAVICON_COOKIE_9_PATH =
  'M50 3C57 3 62 9 68.5 11.4C75 13.8 83 12 87.5 17.5C92 23 90.5 31 93 37.5C95.5 44 100 49.5 98.5 56.5C97 63.5 90.5 67.5 87.5 73.5C84.5 79.5 85 87.5 79 91.5C73 95.5 65.5 92.5 59 94C52.5 95.5 47.5 99.5 41 97.5C34.5 95.5 31 89 25 85.5C19 82 11 82.5 7.5 76C4 69.5 7.5 62.5 6 56C4.5 49.5 0.5 44 2.5 37.5C4.5 31 11 27.5 14.5 21.5C18 15.5 18 7.5 24.5 4.5C31 1.5 38 5.5 44 4.2C46.2 3.7 48.1 3 50 3Z';

function loadFaviconMaskImage(): Promise<HTMLImageElement | null> {
  if (faviconMaskPromise) return faviconMaskPromise;
  faviconMaskPromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = '/images/sonetto-monet-line.png';
  });
  return faviconMaskPromise;
}

function applyFaviconHref(dataUrl: string): void {
  if (!dataUrl) return;
  let link = document.getElementById('site-favicon') as HTMLLinkElement | null;
  if (!link) {
    link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  }
  if (!link) {
    link = document.createElement('link');
    link.id = 'site-favicon';
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/png';
  if (link.href !== dataUrl) {
    link.href = dataUrl;
  }
}

function updateDynamicMonetFavicon(bgHex: string, fgHex: string): void {
  if (!bgHex || !fgHex || typeof document === 'undefined') return;
  const key = `${bgHex}|${fgHex}`;
  if (key === lastFaviconKey && lastFaviconDataUrl) {
    applyFaviconHref(lastFaviconDataUrl);
    return;
  }
  loadFaviconMaskImage().then((maskImg) => {
    if (!maskImg) return;
    try {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. M3 Expressive 9-petal scalloped cookie backing in Monet primary-container
      ctx.save();
      ctx.scale(size / 100, size / 100);
      ctx.fillStyle = bgHex;
      ctx.fill(new Path2D(FAVICON_COOKIE_9_PATH));
      ctx.restore();

      // 2. Tint Sonetto monochrome line-art mask in Monet on-primary-container
      const fgCanvas = document.createElement('canvas');
      fgCanvas.width = size;
      fgCanvas.height = size;
      const fgCtx = fgCanvas.getContext('2d');
      if (!fgCtx) return;
      const pad = Math.round(size * 0.11);
      const drawSize = size - pad * 2;
      fgCtx.imageSmoothingEnabled = true;
      fgCtx.imageSmoothingQuality = 'high';
      fgCtx.drawImage(maskImg, pad, pad, drawSize, drawSize);
      fgCtx.globalCompositeOperation = 'source-in';
      fgCtx.fillStyle = fgHex;
      fgCtx.fillRect(0, 0, size, size);

      // 3. Composite tinted line-art cleanly over cookie-9
      ctx.drawImage(fgCanvas, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      lastFaviconKey = key;
      lastFaviconDataUrl = dataUrl;
      applyFaviconHref(dataUrl);
    } catch {
      // Fall back silently to static /favicon.svg
    }
  });
}

export function applyPrefs(
  prefs: UserPrefs,
  persist = true,
  options?: { silent?: boolean; themeOnly?: boolean; mascotOnly?: boolean; ambientOnly?: boolean }
): void {
  const root = document.documentElement;
  const normalizedFont: FontPreset = prefs.font === 'rounded' ? 'rounded' : 'sans';
  const normalizedAmbient = normalizeAmbientWeather(prefs.ambientWeather);

  if (options?.ambientOnly) {
    root.dataset.ambient = normalizedAmbient;
    if (persist) {
      try {
        const persistedPrefs: UserPrefs = {
          ...prefs,
          font: normalizedFont,
          ambientWeather: normalizedAmbient,
        };
        localStorage.setItem(PREFS_KEY, JSON.stringify(persistedPrefs));
      } catch {}
    }
    if (!options?.silent) {
      window.dispatchEvent(
        new CustomEvent('lumina:prefs-changed', {
          detail: {
            prefs: { ...prefs, ambientWeather: normalizedAmbient },
            isDark: root.classList.contains('dark'),
            tokens: lastTokens,
            ambientOnly: true,
          },
        })
      );
    }
    return;
  }

  if (options?.mascotOnly) {
    const mascotScale = Math.max(
      MASCOT_DEFAULTS.minScale,
      Math.min(MASCOT_DEFAULTS.maxScale, Number.isFinite(prefs.mascotScale) ? prefs.mascotScale : MASCOT_DEFAULTS.defaultScale)
    );
    root.style.setProperty('--md-mascot-scale', String(mascotScale / 100));
    if (persist) {
      try {
        const persistedPrefs: UserPrefs = { ...prefs, font: normalizedFont, ambientWeather: normalizedAmbient };
        localStorage.setItem(PREFS_KEY, JSON.stringify(persistedPrefs));
      } catch {}
    }
    if (!options?.silent) {
      window.dispatchEvent(
        new CustomEvent('lumina:prefs-changed', {
          detail: { prefs, isDark: root.classList.contains('dark'), tokens: lastTokens, mascotOnly: true },
        })
      );
    }
    return;
  }

  const wasDark = root.classList.contains('dark');
  const isDark = resolveIsDark(prefs.mode);
  const darkFlipped = isDark !== wasDark;
  const effectiveRond = normalizedFont === 'rounded' ? Math.max(85, prefs.roundness) : prefs.roundness;

  // Suppress staggered CSS transitions during Dark/Light switches so every surface repaints in 1 frame
  if (darkFlipped) {
    if (themeSwitchRaf) {
      cancelAnimationFrame(themeSwitchRaf);
      themeSwitchRaf = 0;
    }
    root.classList.add('md3-theme-switching');
  }

  root.classList.toggle('dark', isDark);

  const colorKey = `${prefs.seedHex}|${isDark ? 1 : 0}|${prefs.variant}|${prefs.contrast}`;
  let tokens = lastTokens;
  if (colorKey !== lastColorKey || !tokens) {
    const cachedTokens = m3TokenMemo.get(colorKey);
    if (cachedTokens) {
      tokens = cachedTokens;
    } else {
      tokens = generateM3TokensFromHex(prefs.seedHex, isDark, prefs.variant, prefs.contrast);
      if (m3TokenMemo.size >= 24) {
        const oldestKey = m3TokenMemo.keys().next().value;
        if (oldestKey) m3TokenMemo.delete(oldestKey);
      }
      m3TokenMemo.set(colorKey, tokens);
    }
    applyM3TokensToRoot(tokens);
    lastColorKey = colorKey;
    lastTokens = tokens;
  }

  const themeMeta = document.getElementById('site-theme-color');
  if (themeMeta) {
    themeMeta.setAttribute(
      'content',
      tokens?.['--md-sys-color-surface'] || (isDark ? '#0d0e12' : '#faf8fe')
    );
  }

  if (!options?.themeOnly) {
    root.dataset.wallpaper = prefs.wallpaper;
    root.dataset.ambient = normalizedAmbient;
    root.dataset.sidebar = prefs.sidebar;
    root.dataset.font = normalizedFont;
    root.dataset.postLayout = prefs.postLayout;
    root.dataset.colorSpec = '2025';
    root.dataset.variant = prefs.variant;

    // Google Sans Flex variable ROND axis (when font === 'rounded', push higher)
    root.style.setProperty('--md-font-rond', String(effectiveRond));
    const mascotScale = Math.max(
      MASCOT_DEFAULTS.minScale,
      Math.min(MASCOT_DEFAULTS.maxScale, Number.isFinite(prefs.mascotScale) ? prefs.mascotScale : MASCOT_DEFAULTS.defaultScale)
    );
    root.style.setProperty('--md-mascot-scale', String(mascotScale / 100));

    // Wallpaper image, scrim dimness, blur & focal framing position
    const dim = Math.max(0, Math.min(90, Number.isFinite(prefs.wallpaperDim) ? prefs.wallpaperDim : 50));
    const blur = Math.max(0, Math.min(24, Number.isFinite(prefs.wallpaperBlur) ? prefs.wallpaperBlur : 0));
    const posX = Math.max(0, Math.min(100, Number.isFinite(prefs.wallpaperPosX) ? prefs.wallpaperPosX : 50));
    const posY = Math.max(0, Math.min(100, Number.isFinite(prefs.wallpaperPosY) ? prefs.wallpaperPosY : 50));
    root.style.setProperty('--md-wallpaper-scrim', `${dim}%`);
    root.style.setProperty('--md-wallpaper-blur', `${blur}px`);
    root.style.setProperty('--md-wallpaper-pos-x', `${posX}%`);
    root.style.setProperty('--md-wallpaper-pos-y', `${posY}%`);

    const pageRendersWallpaper =
      wallpaperUsesBackdrop(prefs.wallpaper) ||
      (Boolean(document.getElementById('hero-banner-img')) && wallpaperUsesHero(prefs.wallpaper)) ||
      prefs.profileBgImage === '__wallpaper__' ||
      prefs.wallpaperAutoColor;

    if (prefs.wallpaperImage === '__reverse1999__' || !prefs.wallpaperImage) {
      setRenderedWallpaperElements(getOrPickReverse1999Wallpaper(false), prefs);
      // Sync full official Reverse: 1999 catalog (all landscape & portrait wallpapers) into localStorage
      // only on pages that actually display the wallpaper, and gently after initial load.
      if (pageRendersWallpaper) {
        const syncPool = () => {
          void loadLiveR1999Pool(false).then((pool) => {
            const win = getRandomBgWindow();
            const latest = loadPrefs();
            if (
              win.__SONETTO_R1999_FROM_SEED__ &&
              pool.isLive &&
              pool.total > galleryConfig.reverse1999.fallbackWallpapers.length &&
              !latest.wallpaperLocked &&
              (latest.wallpaperImage === '__reverse1999__' || !latest.wallpaperImage)
            ) {
              const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
              const upgradedUrl = pickFromR1999Pool(pool, device, win.__SONETTO_R1999_BG__);
              win.__SONETTO_R1999_BG__ = upgradedUrl;
              win.__SONETTO_R1999_DEVICE__ = device;
              win.__SONETTO_R1999_FROM_SEED__ = false;
              win.__SONETTO_ACTIVE_BG__ = upgradedUrl;
              setRenderedWallpaperElements(upgradedUrl, latest);
              if (latest.profileBgImage === '__wallpaper__') {
                setRenderedProfileBgElements(upgradedUrl, latest.profileBgPosY ?? 50);
              }
              window.dispatchEvent(new CustomEvent('lumina:wallpaper-resolved', { detail: { url: upgradedUrl } }));
            }
          });
        };
        if (document.readyState === 'complete') {
          syncPool();
        } else {
          window.addEventListener('load', syncPool, { once: true });
        }
      }
    } else if (prefs.wallpaperImage === '__random__') {
      const win = getRandomBgWindow();
      const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
      const activeSourceId = getActiveRandomWallpaperApi(prefs.wallpaperRandomSource).id;
      if (
        win.__SONETTO_RANDOM_BG__ &&
        win.__SONETTO_RANDOM_DEVICE__ === device &&
        win.__SONETTO_RANDOM_SOURCE__ === activeSourceId
      ) {
        setRenderedWallpaperElements(win.__SONETTO_RANDOM_BG__, prefs);
      } else if (pageRendersWallpaper) {
        fetchConcreteRandomWallpaper(false, activeSourceId).then((resolvedUrl) => {
          const latest = loadPrefs();
          if (latest.wallpaperImage === '__random__') {
            setRenderedWallpaperElements(resolvedUrl, latest);
            if (latest.profileBgImage === '__wallpaper__') {
              setRenderedProfileBgElements(resolvedUrl, latest.profileBgPosY ?? 50);
            }
            window.dispatchEvent(new CustomEvent('lumina:wallpaper-resolved', { detail: { url: resolvedUrl } }));
          }
        });
      }
    } else {
      setRenderedWallpaperElements(resolveWallpaperUrl(prefs.wallpaperImage), prefs);
    }

    // Profile card header background image & vertical framing
    const profilePosY = Math.max(0, Math.min(100, Number.isFinite(prefs.profileBgPosY) ? prefs.profileBgPosY : 50));
    root.style.setProperty('--md-profile-bg-pos-y', `${profilePosY}%`);
    setRenderedProfileBgElements(resolveProfileBgUrl(prefs.profileBgImage), profilePosY);

    document.querySelectorAll<HTMLElement>('.post-feed').forEach((feed) => {
      if (feed.dataset.layout !== prefs.postLayout) {
        feed.dataset.layout = prefs.postLayout;
      }
    });

    if (prefs.lang !== lastLangApplied) {
      applyLanguage(prefs.lang);
      lastLangApplied = prefs.lang;
    }
  }

  if (persist) {
    try {
      const persistedPrefs: UserPrefs = { ...prefs, font: normalizedFont };
      localStorage.setItem(PREFS_KEY, JSON.stringify(persistedPrefs));
      localStorage.setItem(
        TOKENS_KEY,
        JSON.stringify({
          isDark,
          tokens,
          roundness: effectiveRond,
          wallpaper: prefs.wallpaper,
          sidebar: prefs.sidebar,
          font: normalizedFont,
          postLayout: prefs.postLayout,
          lang: prefs.lang,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  // Dispatch synchronously BEFORE clearing md3-theme-switching so scoped views (like /music) update in the same frame
  if (!options?.silent) {
    window.dispatchEvent(new CustomEvent('lumina:prefs-changed', { detail: { prefs, isDark, tokens } }));
  }

  if (darkFlipped) {
    void root.offsetHeight;
    themeSwitchRaf = requestAnimationFrame(() => {
      themeSwitchRaf = 0;
      root.classList.remove('md3-theme-switching');
    });
  }

  if (!options?.silent && tokens) {
    const bgHex = tokens['--md-sys-color-primary-container'];
    const fgHex = tokens['--md-sys-color-on-primary-container'];
    if (bgHex && fgHex) {
      if (darkFlipped) {
        window.setTimeout(() => updateDynamicMonetFavicon(bgHex, fgHex), 0);
      } else {
        updateDynamicMonetFavicon(bgHex, fgHex);
      }
    }
  }
}

export function previewPrefs(partial: Partial<UserPrefs>): UserPrefs {
  const current = loadPrefs();
  const next: UserPrefs = { ...current, ...partial };
  if (partial.hue !== undefined && partial.seedHex === undefined) {
    next.seedHex = hueToSeedHex(partial.hue);
  }
  applyPrefs(next, false, { silent: true });
  return next;
}

export function updatePrefs(partial: Partial<UserPrefs>): UserPrefs {
  const current = loadPrefs();
  const next: UserPrefs = { ...current, ...partial };
  if (partial.hue !== undefined && partial.seedHex === undefined) {
    next.seedHex = hueToSeedHex(partial.hue);
  }
  const keys = Object.keys(partial);
  const themeOnly = keys.length > 0 && keys.every((k) => k === 'mode');
  const ambientOnly = keys.length > 0 && keys.every((k) => k === 'ambientWeather');
  const mascotOnly =
    keys.length > 0 &&
    keys.every(
      (k) =>
        k === 'mascotScale' ||
        k === 'mascotFraming' ||
        k === 'mascotAutoShow' ||
        k === 'mascotSubtitleLang' ||
        k === 'mascotPosX' ||
        k === 'mascotPosY' ||
        k === 'mascotSceneReact'
    );
  applyPrefs(next, true, { themeOnly, mascotOnly, ambientOnly });
  return next;
}

export interface SnackbarOptions {
  actionLabel?: string;
  onAction?: () => void;
  duration?: number;
  dismissible?: boolean;
}

export function showSnackbar(message: string, options?: SnackbarOptions): void {
  if (typeof window === 'undefined' || !message.trim()) return;
  window.dispatchEvent(
    new CustomEvent('lumina:snackbar', {
      detail: {
        message: message.trim(),
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
        duration: options?.duration,
        dismissible: options?.dismissible,
      },
    })
  );
}

export function resetPrefs(): UserPrefs {
  try {
    localStorage.removeItem(CUSTOM_BG_KEY);
    localStorage.removeItem(CUSTOM_PROFILE_BG_KEY);
  } catch {}
  const defaults = getDefaultPrefs();
  applyPrefs(defaults, true);
  window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'toggle-open', open: false } }));
  showSnackbar('已恢复默认外观设置');
  return defaults;
}

export function setCustomProfileBgDataUrl(dataUrl: string): UserPrefs {
  localStorage.setItem(CUSTOM_PROFILE_BG_KEY, dataUrl);
  return updatePrefs({ profileBgImage: '__custom__' });
}

export function clearCustomProfileBg(): UserPrefs {
  try {
    localStorage.removeItem(CUSTOM_PROFILE_BG_KEY);
  } catch {}
  return updatePrefs({ profileBgImage: '', profileBgPosY: 50 });
}

export function setCustomWallpaperDataUrl(dataUrl: string): UserPrefs {
  localStorage.setItem(CUSTOM_BG_KEY, dataUrl);
  const current = loadPrefs();
  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  const updated = updatePrefs({ wallpaperImage: '__custom__', wallpaperLocked: false, wallpaper: nextWallpaper });
  showSnackbar('已应用本地自定义背景图');
  return updated;
}

export async function enableReverse1999Wallpaper(forceReroll = false): Promise<UserPrefs> {
  const current = loadPrefs();
  const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
  const win = getRandomBgWindow();
  const prevUrl = win.__SONETTO_R1999_BG__ || getCurrentWallpaperUrl();

  let chosenUrl: string;
  if (forceReroll) {
    const pool = await loadLiveR1999Pool(false);
    chosenUrl = pickFromR1999Pool(pool, device, prevUrl);
    win.__SONETTO_R1999_BG__ = chosenUrl;
    win.__SONETTO_R1999_DEVICE__ = device;
    win.__SONETTO_R1999_FROM_SEED__ = !pool.isLive;
    win.__SONETTO_ACTIVE_BG__ = chosenUrl;
  } else {
    chosenUrl = getOrPickReverse1999Wallpaper(false);
  }

  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  const updated = updatePrefs({
    wallpaperImage: '__reverse1999__',
    wallpaperLocked: false,
    wallpaper: nextWallpaper,
  });
  setRenderedWallpaperElements(chosenUrl);
  if (loadPrefs().profileBgImage === '__wallpaper__') {
    setRenderedProfileBgElements(chosenUrl, loadPrefs().profileBgPosY ?? 50);
  }
  window.dispatchEvent(new CustomEvent('lumina:wallpaper-resolved', { detail: { url: chosenUrl } }));
  return updated;
}

export async function enableRandomWallpaper(forceReroll = false, sourceId?: string): Promise<UserPrefs> {
  const current = loadPrefs();
  const targetSource = getActiveRandomWallpaperApi(sourceId || current.wallpaperRandomSource).id;
  const resolvedUrl = await fetchConcreteRandomWallpaper(forceReroll || targetSource !== current.wallpaperRandomSource, targetSource);
  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  const updated = updatePrefs({
    wallpaperImage: '__random__',
    wallpaperRandomSource: targetSource,
    wallpaperLocked: false,
    wallpaper: nextWallpaper,
  });
  setRenderedWallpaperElements(resolvedUrl);
  if (loadPrefs().profileBgImage === '__wallpaper__') {
    setRenderedProfileBgElements(resolvedUrl, loadPrefs().profileBgPosY ?? 50);
  }
  window.dispatchEvent(new CustomEvent('lumina:wallpaper-resolved', { detail: { url: resolvedUrl } }));
  return updated;
}

export async function selectRandomWallpaperApi(sourceId: string): Promise<UserPrefs> {
  return enableRandomWallpaper(true, sourceId);
}

export async function toggleLockCurrentWallpaper(): Promise<UserPrefs> {
  const current = loadPrefs();
  if (current.wallpaperLocked) {
    // Unlock -> return to default Reverse: 1999 wallpaper mode (external API stays off by default)
    const unlocked = updatePrefs({ wallpaperImage: '__reverse1999__', wallpaperLocked: false });
    showSnackbar('已解锁，恢复 Reverse 1999 随机壁纸');
    return unlocked;
  }
  // Lock current image to its exact resolved URL
  let concreteUrl = getCurrentWallpaperUrl();
  if (current.wallpaperImage === '__random__') {
    concreteUrl = await fetchConcreteRandomWallpaper(false);
  } else if (current.wallpaperImage === '__reverse1999__' || !current.wallpaperImage) {
    concreteUrl = getOrPickReverse1999Wallpaper(false);
  }
  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  const locked = updatePrefs({
    wallpaperImage: concreteUrl,
    wallpaperLocked: true,
    wallpaper: nextWallpaper,
  });
  showSnackbar('已锁定当前壁纸，刷新页面不再切换');
  return locked;
}

export function clearCustomWallpaper(): UserPrefs {
  try {
    localStorage.removeItem(CUSTOM_BG_KEY);
  } catch {}
  return updatePrefs({
    wallpaperImage: '__reverse1999__',
    wallpaperDim: 50,
    wallpaperBlur: 0,
    wallpaperPosX: 50,
    wallpaperPosY: 50,
    wallpaperAutoFocus: true,
    wallpaperLocked: false,
  });
}

export function toggleQuickDarkMode(): UserPrefs {
  const current = loadPrefs();
  const currentlyDark = resolveIsDark(current.mode);
  return updatePrefs({ mode: currentlyDark ? 'light' : 'dark' });
}

export function attachMaterialRipples(): void {
  const prefersReduced = () =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || prefersReduced()) return;
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '.md3-btn, .md3-icon-btn, .md3-chip, .md3-fab, .md3-ripple, .m3e-split-main, .m3e-split-drop, .md3-segmented > button'
    );
    if (!target || target.hasAttribute('disabled')) return;

    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // Exact farthest-corner diameter so soft feathered ink covers the button smoothly
    const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
    const diameter = Math.ceil(radius * 2.18);

    const wave = document.createElement('span');
    wave.className = 'md3-ripple-wave';
    wave.style.width = `${diameter}px`;
    wave.style.height = `${diameter}px`;
    wave.style.left = `${x - diameter / 2}px`;
    wave.style.top = `${y - diameter / 2}px`;
    target.appendChild(wave);

    const createdAt = performance.now();
    requestAnimationFrame(() => {
      wave.dataset.state = 'expanded';
    });

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      target.removeEventListener('pointerleave', release);
      const elapsed = performance.now() - createdAt;
      const holdRemain = Math.max(0, 145 - elapsed);
      window.setTimeout(() => {
        wave.dataset.state = 'leaving';
        window.setTimeout(() => wave.remove(), 250);
      }, holdRemain);
    };

    window.addEventListener('pointerup', release, { passive: true });
    window.addEventListener('pointercancel', release, { passive: true });
    target.addEventListener('pointerleave', release, { passive: true });
    // Safety cleanup if pointerup never arrives (e.g. context menu / drag)
    window.setTimeout(release, 1800);
  });
}

let activeGroupCleanups: Array<() => void> = [];

function findActiveControlInGroup(group: HTMLElement): HTMLElement | null {
  const children = Array.from(group.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('m3e-seg-indicator') && !el.classList.contains('m3e-chip-indicator')
  );
  return (
    children.find(
      (el) =>
        el.classList.contains('active') ||
        el.getAttribute('aria-pressed') === 'true' ||
        el.getAttribute('aria-selected') === 'true' ||
        el.dataset.selected === 'true'
    ) || null
  );
}

function mountGlidingSelectionIndicator(
  group: HTMLElement,
  indicatorClass: 'm3e-seg-indicator' | 'm3e-chip-indicator'
): () => void {
  let indicator = group.querySelector<HTMLElement>(`:scope > .${indicatorClass}`);
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = indicatorClass;
    indicator.setAttribute('aria-hidden', 'true');
    group.prepend(indicator);
  }

  let hasPlaced = false;

  const sync = (forceInstant = false) => {
    const control = findActiveControlInGroup(group);
    // The painted surface of a filter chip is smaller than its touch target.
    const activeEl = control?.querySelector<HTMLElement>('[data-choice-surface]') ?? control;
    if (!activeEl || group.offsetWidth === 0 || activeEl.offsetWidth === 0) {
      indicator!.style.opacity = '0';
      hasPlaced = false;
      return;
    }

    const gRect = group.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    // Compensate for any ancestor CSS scale transforms (e.g. modal scale(0.97) entrance)
    const scaleX = gRect.width > 0 && group.offsetWidth > 0 ? group.offsetWidth / gRect.width : 1;
    const scaleY = gRect.height > 0 && group.offsetHeight > 0 ? group.offsetHeight / gRect.height : 1;
    const x = Math.round((aRect.left - gRect.left) * scaleX + group.scrollLeft - group.clientLeft);
    const y = Math.round((aRect.top - gRect.top) * scaleY + group.scrollTop - group.clientTop);
    const w = Math.round(activeEl.offsetWidth || aRect.width * scaleX);
    const h = Math.round(activeEl.offsetHeight || aRect.height * scaleY);

    const instant = forceInstant || !hasPlaced;
    if (instant) {
      indicator!.dataset.instant = 'true';
    }
    indicator!.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    indicator!.style.width = `${w}px`;
    indicator!.style.height = `${h}px`;
    indicator!.style.opacity = '1';
    group.dataset.m3eGliding = 'true';

    if (instant) {
      // Flush geometry before enabling smooth spring transitions for subsequent adjacent switches
      void indicator!.offsetWidth;
      delete indicator!.dataset.instant;
      hasPlaced = true;
    }
  };

  sync(true);

  let disposed = false;
  if (typeof document !== 'undefined' && 'fonts' in document) {
    document.fonts.ready.then(() => {
      if (!disposed) sync(false);
    });
  }

  let frame = 0;
  const mo = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      sync(false);
    });
  });
  mo.observe(group, {
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'aria-pressed', 'aria-selected', 'data-selected'],
    childList: true, // Badge counts can change the width and position of the selected chip.
  });

  const ro = new ResizeObserver(() => {
    sync(!hasPlaced);
  });
  ro.observe(group);

  const onPrefsOrTab = () => requestAnimationFrame(() => sync(false));
  window.addEventListener('lumina:prefs-changed', onPrefsOrTab);

  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    mo.disconnect();
    ro.disconnect();
    window.removeEventListener('lumina:prefs-changed', onPrefsOrTab);
  };
}

function mountGlidingNavHoverIndicator(nav: HTMLElement): () => void {
  let indicator = nav.querySelector<HTMLElement>(':scope > .m3e-nav-indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'm3e-nav-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    nav.prepend(indicator);
  }

  let visible = false;

  const moveTo = (item: HTMLElement) => {
    const target = item.matches('a, button') ? item : item.querySelector<HTMLElement>(':scope > button, :scope > a');
    if (!target) return;
    // Yield cleanly to active route pills and expanded dropdown triggers (which own their tonal container)
    if (target.dataset.navActive === 'true' || target.getAttribute('aria-expanded') === 'true') {
      indicator!.style.opacity = '0';
      delete indicator!.dataset.pressed;
      visible = false;
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    if (tRect.width <= 0 || tRect.height <= 0) return;

    const x = Math.round(tRect.left - navRect.left);
    const y = Math.round(tRect.top - navRect.top);
    const w = Math.round(tRect.width);
    const h = Math.round(tRect.height);

    if (!visible) {
      indicator!.dataset.instant = 'true';
    }
    indicator!.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    indicator!.style.width = `${w}px`;
    indicator!.style.height = `${h}px`;
    indicator!.style.opacity = '1';

    if (!visible) {
      void indicator!.offsetWidth;
      delete indicator!.dataset.instant;
      visible = true;
    }
  };

  const hide = () => {
    indicator!.style.opacity = '0';
    delete indicator!.dataset.pressed;
    visible = false;
  };

  const clearPressed = () => {
    delete indicator!.dataset.pressed;
  };

  const items = Array.from(nav.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('m3e-nav-indicator')
  );
  const listeners: Array<() => void> = [];
  for (const item of items) {
    const trigger = item.matches('a, button') ? item : item.querySelector<HTMLElement>(':scope > button, :scope > a');
    const onEnter = () => moveTo(item);
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (trigger && trigger.dataset.navActive !== 'true' && trigger.getAttribute('aria-expanded') !== 'true') {
        moveTo(item);
        indicator!.dataset.pressed = 'true';
      }
    };
    item.addEventListener('pointerenter', onEnter);
    item.addEventListener('focusin', onEnter);
    trigger?.addEventListener('pointerdown', onDown);
    listeners.push(() => {
      item.removeEventListener('pointerenter', onEnter);
      item.removeEventListener('focusin', onEnter);
      trigger?.removeEventListener('pointerdown', onDown);
    });
  }

  const mo = new MutationObserver(() => {
    const hovered = items.find((el) => el.matches(':hover'));
    if (hovered) {
      moveTo(hovered);
    }
  });
  mo.observe(nav, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-expanded', 'data-open'],
  });

  const onFocusOut = (e: FocusEvent) => {
    if (!nav.contains(e.relatedTarget as Node | null)) hide();
  };
  nav.addEventListener('pointerleave', hide);
  nav.addEventListener('focusout', onFocusOut);
  window.addEventListener('pointerup', clearPressed, { passive: true });
  window.addEventListener('pointercancel', clearPressed, { passive: true });

  return () => {
    mo.disconnect();
    listeners.forEach((off) => off());
    nav.removeEventListener('pointerleave', hide);
    nav.removeEventListener('focusout', onFocusOut);
    window.removeEventListener('pointerup', clearPressed);
    window.removeEventListener('pointercancel', clearPressed);
  };
}

export function initExpressiveButtonGroups(subtree?: ParentNode): void {
  if (typeof document === 'undefined') return;
  if (!subtree) {
    activeGroupCleanups.forEach((fn) => fn());
    activeGroupCleanups = [];
  }
  const root = subtree ?? document;

  root.querySelectorAll<HTMLElement>('.md3-segmented').forEach((group) => {
    activeGroupCleanups.push(mountGlidingSelectionIndicator(group, 'm3e-seg-indicator'));
  });

  root.querySelectorAll<HTMLElement>('.m3e-chip-group').forEach((group) => {
    activeGroupCleanups.push(mountGlidingSelectionIndicator(group, 'm3e-chip-indicator'));
  });

  root.querySelectorAll<HTMLElement>('.m3e-nav-group').forEach((nav) => {
    activeGroupCleanups.push(mountGlidingNavHoverIndicator(nav));
  });
}

const scrollLockOwners = new Set<string>();
const scrollUnlockTimers = new Map<string, number>();

export function lockPageScroll(ownerId: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const pending = scrollUnlockTimers.get(ownerId);
  if (pending !== undefined) {
    window.clearTimeout(pending);
    scrollUnlockTimers.delete(ownerId);
  }
  const wasEmpty = scrollLockOwners.size === 0;
  scrollLockOwners.add(ownerId);
  if (wasEmpty) {
    const root = document.documentElement;
    const scrollbarWidth = Math.max(0, window.innerWidth - root.clientWidth);
    root.style.setProperty('--md-scroll-lock-pad', `${scrollbarWidth}px`);
    root.classList.add('md3-scroll-locked');
  }
}

export function unlockPageScroll(ownerId: string, delayMs = 0): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const existing = scrollUnlockTimers.get(ownerId);
  if (existing !== undefined) {
    window.clearTimeout(existing);
    scrollUnlockTimers.delete(ownerId);
  }

  const doUnlock = () => {
    scrollUnlockTimers.delete(ownerId);
    scrollLockOwners.delete(ownerId);
    if (scrollLockOwners.size === 0) {
      const root = document.documentElement;
      root.classList.remove('md3-scroll-locked');
      root.style.removeProperty('--md-scroll-lock-pad');
    }
  };

  if (delayMs > 0) {
    scrollUnlockTimers.set(ownerId, window.setTimeout(doUnlock, delayMs));
  } else {
    doUnlock();
  }
}

export function releaseAllScrollLocks(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  scrollUnlockTimers.forEach((id) => window.clearTimeout(id));
  scrollUnlockTimers.clear();
  scrollLockOwners.clear();
  const root = document.documentElement;
  root.classList.remove('md3-scroll-locked');
  root.style.removeProperty('--md-scroll-lock-pad');
}

let initialized = false;

export function initLuminaRuntime(): void {
  releaseAllScrollLocks();
  let prefs = loadPrefs();
  // On every fresh page load (when not locked), keep external random APIs disabled by default
  // and always launch with Reverse: 1999 official wallpapers.
  if (
    !initialized &&
    !prefs.wallpaperLocked &&
    (!prefs.wallpaperImage ||
      prefs.wallpaperImage === '__random__' ||
      prefs.wallpaperImage === '/images/hero-banner.jpg')
  ) {
    prefs = { ...prefs, wallpaperImage: '__reverse1999__' };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }

  if (!initialized) {
    initialized = true;
    (window as unknown as Record<string, unknown>).__LUMINA__ = {
      loadPrefs,
      updatePrefs,
      previewPrefs,
      resetPrefs,
      toggleQuickDarkMode,
      applyPrefs,
      resolveWallpaperUrl,
      getCurrentWallpaperUrl,
      setCustomWallpaperDataUrl,
      resolveProfileBgUrl,
      setCustomProfileBgDataUrl,
      clearCustomProfileBg,
      enableReverse1999Wallpaper,
      getR1999PoolStats,
      enableRandomWallpaper,
      selectRandomWallpaperApi,
      toggleLockCurrentWallpaper,
      clearCustomWallpaper,
      getRandomWallpaperApis,
      getActiveRandomWallpaperApi,
      addCustomWallpaperApi,
      removeCustomWallpaperApi,
      isMobileViewport,
      lockPageScroll,
      unlockPageScroll,
      releaseAllScrollLocks,
      getAutoFocalState,
      syncSmartWallpaperFraming,
      syncWallpaperMonetColor,
      showSnackbar,
      presets: M3_SEED_PRESETS,
    };

    attachMaterialRipples();
    document.addEventListener('astro:before-swap', releaseAllScrollLocks);

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      const latest = loadPrefs();
      if (latest.mode === 'system') {
        applyPrefs(latest, true, { themeOnly: true });
      }
    });

    window.matchMedia('(max-width: 768px)').addEventListener('change', () => {
      const latest = loadPrefs();
      if (latest.wallpaperImage === '__random__' || latest.wallpaperImage === '__reverse1999__') {
        applyPrefs(latest, false);
      } else {
        syncSmartWallpaperFraming();
      }
    });

    let focalResizeTimer = 0;
    window.addEventListener('resize', () => {
      window.clearTimeout(focalResizeTimer);
      focalResizeTimer = window.setTimeout(() => {
        syncSmartWallpaperFraming();
      }, 120);
    });

    window.addEventListener('keydown', (e) => {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      const inInput =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement | null)?.isContentEditable;

      if (siteConfig.features.search && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('lumina:open-search'));
      } else if (siteConfig.features.search && !inInput && e.key === '/') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('lumina:open-search'));
      } else if (e.key === 'Escape') {
        window.dispatchEvent(new CustomEvent('lumina:close-overlays'));
      }
    });
  }

  lastColorKey = '';
  lastLangApplied = '';
  applyPrefs(prefs, false);
  initExpressiveButtonGroups();
}
