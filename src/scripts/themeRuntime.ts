import {
  M3_SEED_PRESETS,
  applyM3TokensToRoot,
  generateM3TokensFromHex,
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
import { profileConfig } from '../config/profileConfig';
import { translations } from '../i18n/translations';
import {
  computeCoverObjectPosition,
  detectImageFocalPoint,
  getCachedFocalPoint,
  getHeuristicFallbackFocal,
  type FocalPoint,
} from '../utils/smartFocal';

export interface UserPrefs {
  mode: ThemeMode;
  seedHex: string;
  hue: number;
  variant: M3SchemeVariant;
  contrast: M3ContrastLevel;
  roundness: number; // Google Sans Flex ROND axis 0..100
  wallpaper: WallpaperMode;
  wallpaperImage: string; // '__reverse1999__' (default), preset URL, custom URL, '__custom__', or '__random__' (external API)
  wallpaperRandomSource: string; // builtin API id ('alcy' | 'loliapi' | 'likefirefly') or custom API id
  wallpaperDim: number; // 0..90 scrim opacity %
  wallpaperBlur: number; // 0..24 backdrop blur px
  wallpaperPosX: number; // 0..100 horizontal focal position %
  wallpaperPosY: number; // 0..100 vertical focal position %
  wallpaperAutoFocus: boolean; // true = automatic face/portrait safe-zone framing
  wallpaperLocked: boolean; // true when current random wallpaper was locked to its concrete URL
  profileBgImage: string; // '' (default gradient), '__custom__' (local upload), '__wallpaper__' (sync site bg), or URL
  profileBgPosY: number; // 0..100 vertical focal position % for profile header image
  postLayout: PostLayoutMode;
  sidebar: SidebarLayoutMode;
  font: FontPreset;
  lang: LanguageCode;
}

// Bumped to v3 so users immediately receive the high-legibility SPEC_2025 palette
const PREFS_KEY = 'lumina_m3e_prefs_v3';
const TOKENS_KEY = 'lumina_m3e_tokens_v3';
const CUSTOM_BG_KEY = 'lumina_m3e_custom_bg_v1';
const CUSTOM_PROFILE_BG_KEY = 'lumina_m3e_profile_bg_v1';
const CUSTOM_APIS_KEY = 'lumina_m3e_random_apis_v1';

export function getDefaultPrefs(): UserPrefs {
  return {
    mode: siteConfig.theme.defaultMode,
    seedHex: siteConfig.theme.defaultSeedHex,
    hue: siteConfig.theme.defaultHue,
    variant: siteConfig.theme.defaultVariant,
    contrast: siteConfig.theme.defaultContrast,
    roundness: siteConfig.theme.defaultRoundness,
    wallpaper: siteConfig.layout.defaultWallpaperMode,
    wallpaperImage: '__reverse1999__',
    wallpaperRandomSource: wallpaperConfig.randomApis[0]?.id || 'alcy',
    wallpaperDim: 50,
    wallpaperBlur: 0,
    wallpaperPosX: 50,
    wallpaperPosY: 50,
    wallpaperAutoFocus: true,
    wallpaperLocked: false,
    profileBgImage: profileConfig.headerImage || '',
    profileBgPosY: profileConfig.headerPosY ?? 50,
    postLayout: siteConfig.layout.defaultPostLayout,
    sidebar: siteConfig.layout.defaultSidebarLayout,
    font: siteConfig.layout.defaultFont,
    lang: siteConfig.lang,
  };
}

export function loadPrefs(): UserPrefs {
  const defaults = getDefaultPrefs();
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function resolveIsDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyLanguage(lang: LanguageCode): void {
  const dict = translations[lang] ?? translations['zh-CN'];
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (key && dict[key]) {
      el.textContent = dict[key];
    }
  });
  document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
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
  __SONETTO_ACTIVE_BG__?: string;
}

interface R1999WallpaperEntry {
  url: string;
  orientation: 'landscape' | 'portrait';
}

let liveR1999Pool: R1999WallpaperEntry[] | null = null;
let liveR1999FetchInFlight: Promise<R1999WallpaperEntry[]> | null = null;

function getSeedR1999Pool(): R1999WallpaperEntry[] {
  return galleryConfig.reverse1999.fallbackWallpapers.map((item) => ({
    url: item.url,
    orientation: item.orientation,
  }));
}

async function loadLiveR1999Pool(): Promise<R1999WallpaperEntry[]> {
  if (liveR1999Pool && liveR1999Pool.length > 0) return liveR1999Pool;
  if (liveR1999FetchInFlight) return liveR1999FetchInFlight;

  liveR1999FetchInFlight = (async () => {
    try {
      const res = await fetch('/api/reverse1999-wallpapers?page=1&pageSize=30', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = (await res.json()) as {
          ok?: boolean;
          items?: Array<{ url?: string; orientation?: 'landscape' | 'portrait' }>;
        };
        const valid = (data.items || [])
          .filter((item): item is R1999WallpaperEntry =>
            Boolean(item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
          )
          .map((item) => ({
            url: item.url,
            orientation: item.orientation === 'portrait' ? ('portrait' as const) : ('landscape' as const),
          }));
        if (valid.length > 0) {
          liveR1999Pool = valid;
          return valid;
        }
      }
    } catch {
      // Fall back to curated SSR verified official Reverse: 1999 pool
    }
    return getSeedR1999Pool();
  })();

  try {
    return await liveR1999FetchInFlight;
  } finally {
    liveR1999FetchInFlight = null;
  }
}

function pickFromR1999Entries(entries: R1999WallpaperEntry[], device: 'pc' | 'mobile', excludeUrl?: string): string {
  const targetOrient = device === 'mobile' ? 'portrait' : 'landscape';
  const oriented = entries.filter((item) => item.orientation === targetOrient);
  const pool = oriented.length > 0 ? oriented : entries;
  if (pool.length === 0) return wallpaperConfig.fullscreenImage;
  const filtered = excludeUrl && pool.length > 1 ? pool.filter((item) => item.url !== excludeUrl) : pool;
  const chosen = filtered[Math.floor(Math.random() * filtered.length)]?.url || pool[0].url;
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
  const pool = liveR1999Pool && liveR1999Pool.length > 0 ? liveR1999Pool : getSeedR1999Pool();
  const chosen = pickFromR1999Entries(pool, device, prev);
  win.__SONETTO_R1999_BG__ = chosen;
  win.__SONETTO_R1999_DEVICE__ = device;
  win.__SONETTO_ACTIVE_BG__ = chosen;
  try {
    sessionStorage.setItem('sonetto_last_r1999_bg', chosen);
  } catch {}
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

export function syncSmartWallpaperFraming(urlOverride?: string, prefsOverride?: UserPrefs): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = (urlOverride || getRandomBgWindow().__SONETTO_ACTIVE_BG__ || '').trim();
  const prefs = prefsOverride || loadPrefs();
  const root = document.documentElement;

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

  if (!url) return;

  // Immediate synchronous pass using cached detection or portrait-aware heuristic
  const cached = getCachedFocalPoint(url);
  if (cached) {
    applyComputedFraming(url, cached, prefs);
    return;
  }

  const dims = resolveCurrentImageNaturalSize(null);
  applyComputedFraming(url, getHeuristicFallbackFocal(dims.w, dims.h), prefs);

  // Async pixel-level face/portrait recognition (cached in localStorage after first run)
  const seq = ++focalRequestSeq;
  detectImageFocalPoint(url, dims).then((detected) => {
    if (seq !== focalRequestSeq) return;
    if (getRandomBgWindow().__SONETTO_ACTIVE_BG__ !== url) return;
    applyComputedFraming(url, detected);
  });
}

function setRenderedWallpaperElements(url: string, prefsOverride?: UserPrefs): void {
  getRandomBgWindow().__SONETTO_ACTIVE_BG__ = url;
  const backdropImgEl = document.getElementById('global-wallpaper-img') as HTMLImageElement | null;
  if (backdropImgEl) {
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

  const heroImgEl = document.getElementById('hero-banner-img') as HTMLImageElement | null;
  if (heroImgEl) {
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

  syncSmartWallpaperFraming(url, prefsOverride);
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

export function applyPrefs(prefs: UserPrefs, persist = true, options?: { silent?: boolean }): void {
  const root = document.documentElement;
  const isDark = resolveIsDark(prefs.mode);

  root.classList.toggle('dark', isDark);
  root.dataset.wallpaper = prefs.wallpaper;
  root.dataset.sidebar = prefs.sidebar;
  root.dataset.font = prefs.font;
  root.dataset.postLayout = prefs.postLayout;
  root.dataset.colorSpec = '2025';
  root.dataset.variant = prefs.variant;

  // Google Sans Flex variable ROND axis (when font === 'rounded', push higher)
  const effectiveRond = prefs.font === 'rounded' ? Math.max(85, prefs.roundness) : prefs.roundness;
  root.style.setProperty('--md-font-rond', String(effectiveRond));

  // Wallpaper image, scrim dimness, blur & focal framing position
  const dim = Math.max(0, Math.min(90, Number.isFinite(prefs.wallpaperDim) ? prefs.wallpaperDim : 50));
  const blur = Math.max(0, Math.min(24, Number.isFinite(prefs.wallpaperBlur) ? prefs.wallpaperBlur : 0));
  const posX = Math.max(0, Math.min(100, Number.isFinite(prefs.wallpaperPosX) ? prefs.wallpaperPosX : 50));
  const posY = Math.max(0, Math.min(100, Number.isFinite(prefs.wallpaperPosY) ? prefs.wallpaperPosY : 50));
  root.style.setProperty('--md-wallpaper-scrim', `${dim}%`);
  root.style.setProperty('--md-wallpaper-blur', `${blur}px`);
  root.style.setProperty('--md-wallpaper-pos-x', `${posX}%`);
  root.style.setProperty('--md-wallpaper-pos-y', `${posY}%`);

  if (prefs.wallpaperImage === '__reverse1999__' || !prefs.wallpaperImage) {
    setRenderedWallpaperElements(getOrPickReverse1999Wallpaper(false), prefs);
    // Warm up full live Reverse: 1999 catalog in the background for rerolls without flashing current image
    void loadLiveR1999Pool();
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
    } else {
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

  const colorKey = `${prefs.seedHex}|${isDark ? 1 : 0}|${prefs.variant}|${prefs.contrast}`;
  let tokens = lastTokens;
  if (colorKey !== lastColorKey || !tokens) {
    tokens = generateM3TokensFromHex(prefs.seedHex, isDark, prefs.variant, prefs.contrast);
    applyM3TokensToRoot(tokens);
    lastColorKey = colorKey;
    lastTokens = tokens;
  }

  if (!options?.silent && tokens) {
    const bgHex = tokens['--md-sys-color-primary-container'];
    const fgHex = tokens['--md-sys-color-on-primary-container'];
    if (bgHex && fgHex) {
      updateDynamicMonetFavicon(bgHex, fgHex);
    }
  }

  document.querySelectorAll<HTMLElement>('.post-feed').forEach((feed) => {
    if (feed.dataset.layout !== prefs.postLayout) {
      feed.dataset.layout = prefs.postLayout;
    }
  });

  if (prefs.lang !== lastLangApplied) {
    applyLanguage(prefs.lang);
    lastLangApplied = prefs.lang;
  }

  if (persist) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      localStorage.setItem(
        TOKENS_KEY,
        JSON.stringify({
          isDark,
          tokens,
          roundness: effectiveRond,
          wallpaper: prefs.wallpaper,
          sidebar: prefs.sidebar,
          font: prefs.font,
          postLayout: prefs.postLayout,
          lang: prefs.lang,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  if (!options?.silent) {
    window.dispatchEvent(new CustomEvent('lumina:prefs-changed', { detail: { prefs, isDark, tokens } }));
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
  applyPrefs(next, true);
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
    const pool = await loadLiveR1999Pool();
    chosenUrl = pickFromR1999Entries(pool, device, prevUrl);
    win.__SONETTO_R1999_BG__ = chosenUrl;
    win.__SONETTO_R1999_DEVICE__ = device;
    win.__SONETTO_ACTIVE_BG__ = chosenUrl;
    try {
      sessionStorage.setItem('sonetto_last_r1999_bg', chosenUrl);
    } catch {}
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
    const activeEl = findActiveControlInGroup(group);
    if (!activeEl || group.offsetWidth === 0 || activeEl.offsetWidth === 0) {
      indicator!.style.opacity = '0';
      hasPlaced = false;
      return;
    }

    const x = activeEl.offsetLeft;
    const y = activeEl.offsetTop;
    const w = activeEl.offsetWidth;
    const h = activeEl.offsetHeight;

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

  const mo = new MutationObserver(() => {
    requestAnimationFrame(() => sync(false));
  });
  mo.observe(group, {
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'aria-pressed', 'aria-selected', 'data-selected'],
  });

  const ro = new ResizeObserver(() => {
    sync(!hasPlaced);
  });
  ro.observe(group);

  const onPrefsOrTab = () => requestAnimationFrame(() => sync(false));
  window.addEventListener('lumina:prefs-changed', onPrefsOrTab);

  return () => {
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
    // Skip gliding hover highlight right on top of an already-active route pill
    if (target.dataset.navActive === 'true') {
      indicator!.style.opacity = '0';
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
    visible = false;
  };

  const items = Array.from(nav.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('m3e-nav-indicator')
  );
  const listeners: Array<() => void> = [];
  for (const item of items) {
    const onEnter = () => moveTo(item);
    item.addEventListener('pointerenter', onEnter);
    item.addEventListener('focusin', onEnter);
    listeners.push(() => {
      item.removeEventListener('pointerenter', onEnter);
      item.removeEventListener('focusin', onEnter);
    });
  }
  nav.addEventListener('pointerleave', hide);
  nav.addEventListener('focusout', (e) => {
    if (!nav.contains(e.relatedTarget as Node | null)) hide();
  });

  return () => {
    listeners.forEach((off) => off());
    nav.removeEventListener('pointerleave', hide);
  };
}

export function initExpressiveButtonGroups(): void {
  if (typeof document === 'undefined') return;
  activeGroupCleanups.forEach((fn) => fn());
  activeGroupCleanups = [];

  document.querySelectorAll<HTMLElement>('.md3-segmented').forEach((group) => {
    activeGroupCleanups.push(mountGlidingSelectionIndicator(group, 'm3e-seg-indicator'));
  });

  document.querySelectorAll<HTMLElement>('.m3e-chip-group').forEach((group) => {
    activeGroupCleanups.push(mountGlidingSelectionIndicator(group, 'm3e-chip-indicator'));
  });

  document.querySelectorAll<HTMLElement>('.m3e-nav-group').forEach((nav) => {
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

  lastColorKey = '';
  lastLangApplied = '';
  applyPrefs(prefs, false);
  initExpressiveButtonGroups();

  if (!initialized) {
    initialized = true;
    attachMaterialRipples();
    document.addEventListener('astro:before-swap', releaseAllScrollLocks);

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      const latest = loadPrefs();
      if (latest.mode === 'system') {
        applyPrefs(latest, true);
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

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('lumina:open-search'));
      } else if (!inInput && e.key === '/') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('lumina:open-search'));
      } else if (e.key === 'Escape') {
        window.dispatchEvent(new CustomEvent('lumina:close-overlays'));
      }
    });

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
      showSnackbar,
      presets: M3_SEED_PRESETS,
    };
  }
}
