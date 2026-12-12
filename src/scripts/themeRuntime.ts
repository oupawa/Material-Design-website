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
import { profileConfig } from '../config/profileConfig';
import { translations } from '../i18n/translations';

export interface UserPrefs {
  mode: ThemeMode;
  seedHex: string;
  hue: number;
  variant: M3SchemeVariant;
  contrast: M3ContrastLevel;
  roundness: number; // Google Sans Flex ROND axis 0..100
  wallpaper: WallpaperMode;
  wallpaperImage: string; // preset URL, custom https/local URL, '__custom__', or '__random__'
  wallpaperRandomSource: string; // builtin API id ('alcy' | 'loliapi' | 'likefirefly') or custom API id
  wallpaperDim: number; // 0..90 scrim opacity %
  wallpaperBlur: number; // 0..24 backdrop blur px
  wallpaperPosX: number; // 0..100 horizontal focal position %
  wallpaperPosY: number; // 0..100 vertical focal position %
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
    wallpaperImage: wallpaperConfig.fullscreenImage,
    wallpaperRandomSource: wallpaperConfig.randomApis[0]?.id || 'alcy',
    wallpaperDim: 50,
    wallpaperBlur: 0,
    wallpaperPosX: 50,
    wallpaperPosY: 50,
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

function setRenderedWallpaperElements(url: string): void {
  const backdropImgEl = document.getElementById('global-wallpaper-img') as HTMLImageElement | null;
  if (backdropImgEl) {
    if (!backdropImgEl.dataset.errBound) {
      backdropImgEl.dataset.errBound = 'true';
      backdropImgEl.addEventListener('error', () => {
        if (backdropImgEl.getAttribute('src') !== wallpaperConfig.fullscreenImage) {
          backdropImgEl.src = wallpaperConfig.fullscreenImage;
        }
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
    }
    if (heroImgEl.getAttribute('src') !== url) {
      heroImgEl.src = url;
    }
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
  if (!raw) return fallback;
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
  if (prefs.wallpaperImage === '__random__') {
    const win = getRandomBgWindow();
    if (win.__SONETTO_RANDOM_BG__) return win.__SONETTO_RANDOM_BG__;
  }
  return resolveWallpaperUrl(prefs.wallpaperImage);
}

let lastColorKey = '';
let lastTokens: Record<string, string> | null = null;
let lastLangApplied = '';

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

  if (prefs.wallpaperImage === '__random__') {
    const win = getRandomBgWindow();
    const device: 'pc' | 'mobile' = isMobileViewport() ? 'mobile' : 'pc';
    const activeSourceId = getActiveRandomWallpaperApi(prefs.wallpaperRandomSource).id;
    if (
      win.__SONETTO_RANDOM_BG__ &&
      win.__SONETTO_RANDOM_DEVICE__ === device &&
      win.__SONETTO_RANDOM_SOURCE__ === activeSourceId
    ) {
      setRenderedWallpaperElements(win.__SONETTO_RANDOM_BG__);
    } else {
      fetchConcreteRandomWallpaper(false, activeSourceId).then((resolvedUrl) => {
        const latest = loadPrefs();
        if (latest.wallpaperImage === '__random__') {
          setRenderedWallpaperElements(resolvedUrl);
          if (latest.profileBgImage === '__wallpaper__') {
            setRenderedProfileBgElements(resolvedUrl, latest.profileBgPosY ?? 50);
          }
          window.dispatchEvent(new CustomEvent('lumina:wallpaper-resolved', { detail: { url: resolvedUrl } }));
        }
      });
    }
  } else {
    setRenderedWallpaperElements(resolveWallpaperUrl(prefs.wallpaperImage));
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

export function resetPrefs(): UserPrefs {
  try {
    localStorage.removeItem(CUSTOM_BG_KEY);
    localStorage.removeItem(CUSTOM_PROFILE_BG_KEY);
  } catch {}
  const defaults = getDefaultPrefs();
  applyPrefs(defaults, true);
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
  return updatePrefs({ wallpaperImage: '__custom__', wallpaperLocked: false, wallpaper: nextWallpaper });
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
    // Unlock -> return to random mode (keeping current image until refresh or reroll)
    return updatePrefs({ wallpaperImage: '__random__', wallpaperLocked: false });
  }
  // Lock current image to its exact resolved URL
  let concreteUrl = getCurrentWallpaperUrl();
  if (current.wallpaperImage === '__random__') {
    concreteUrl = await fetchConcreteRandomWallpaper(false);
  }
  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  return updatePrefs({
    wallpaperImage: concreteUrl,
    wallpaperLocked: true,
    wallpaper: nextWallpaper,
  });
}

export function clearCustomWallpaper(): UserPrefs {
  try {
    localStorage.removeItem(CUSTOM_BG_KEY);
  } catch {}
  return updatePrefs({
    wallpaperImage: wallpaperConfig.fullscreenImage,
    wallpaperDim: 50,
    wallpaperBlur: 0,
    wallpaperPosX: 50,
    wallpaperPosY: 50,
    wallpaperLocked: false,
  });
}

export function toggleQuickDarkMode(): UserPrefs {
  const current = loadPrefs();
  const currentlyDark = resolveIsDark(current.mode);
  return updatePrefs({ mode: currentlyDark ? 'light' : 'dark' });
}

export function attachMaterialRipples(): void {
  document.addEventListener('pointerdown', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '.md3-btn, .md3-icon-btn, .md3-chip, .md3-fab, .md3-ripple, .m3e-split-main, .m3e-split-drop'
    );
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const wave = document.createElement('span');
    wave.className = 'md3-ripple-wave';
    wave.style.width = `${size}px`;
    wave.style.height = `${size}px`;
    wave.style.left = `${e.clientX - rect.left - size / 2}px`;
    wave.style.top = `${e.clientY - rect.top - size / 2}px`;
    target.appendChild(wave);
    window.setTimeout(() => wave.remove(), 550);
  });
}

let initialized = false;

export function initLuminaRuntime(): void {
  const prefs = loadPrefs();
  lastColorKey = '';
  lastLangApplied = '';
  applyPrefs(prefs, false);

  if (!initialized) {
    initialized = true;
    attachMaterialRipples();

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      const latest = loadPrefs();
      if (latest.mode === 'system') {
        applyPrefs(latest, true);
      }
    });

    window.matchMedia('(max-width: 768px)').addEventListener('change', () => {
      const latest = loadPrefs();
      if (latest.wallpaperImage === '__random__') {
        applyPrefs(latest, false);
      }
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
      enableRandomWallpaper,
      selectRandomWallpaperApi,
      toggleLockCurrentWallpaper,
      clearCustomWallpaper,
      getRandomWallpaperApis,
      getActiveRandomWallpaperApi,
      addCustomWallpaperApi,
      removeCustomWallpaperApi,
      isMobileViewport,
      presets: M3_SEED_PRESETS,
    };
  }
}
