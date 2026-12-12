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
import { wallpaperConfig } from '../config/layoutConfig';
import { translations } from '../i18n/translations';

export interface UserPrefs {
  mode: ThemeMode;
  seedHex: string;
  hue: number;
  variant: M3SchemeVariant;
  contrast: M3ContrastLevel;
  roundness: number; // Google Sans Flex ROND axis 0..100
  wallpaper: WallpaperMode;
  wallpaperImage: string; // preset URL, custom https/local URL, or '__custom__'
  wallpaperDim: number; // 0..90 scrim opacity %
  wallpaperBlur: number; // 0..24 backdrop blur px
  postLayout: PostLayoutMode;
  sidebar: SidebarLayoutMode;
  font: FontPreset;
  lang: LanguageCode;
}

// Bumped to v3 so users immediately receive the high-legibility SPEC_2025 palette
const PREFS_KEY = 'lumina_m3e_prefs_v3';
const TOKENS_KEY = 'lumina_m3e_tokens_v3';
const CUSTOM_BG_KEY = 'lumina_m3e_custom_bg_v1';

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
    wallpaperDim: 50,
    wallpaperBlur: 0,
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

function getOrCreateRandomBgSeed(forceNew = false): number {
  const win = window as unknown as { __SONETTO_BG_SEED__?: number };
  if (forceNew || !win.__SONETTO_BG_SEED__) {
    win.__SONETTO_BG_SEED__ = Date.now();
  }
  return win.__SONETTO_BG_SEED__;
}

export function resolveWallpaperUrl(wallpaperImage?: string): string {
  const fallback = wallpaperConfig.fullscreenImage;
  const raw = (wallpaperImage || '').trim();
  if (!raw) return fallback;
  if (raw === '__random__') {
    const base = isMobileViewport() ? wallpaperConfig.randomApi.mobile : wallpaperConfig.randomApi.pc;
    const seed = getOrCreateRandomBgSeed(false);
    return `${base}${base.includes('?') ? '&' : '?'}_t=${seed}`;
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

export function applyPrefs(prefs: UserPrefs, persist = true): void {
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

  // Wallpaper image, scrim dimness & blur
  const dim = Math.max(0, Math.min(90, Number.isFinite(prefs.wallpaperDim) ? prefs.wallpaperDim : 50));
  const blur = Math.max(0, Math.min(24, Number.isFinite(prefs.wallpaperBlur) ? prefs.wallpaperBlur : 0));
  root.style.setProperty('--md-wallpaper-scrim', `${dim}%`);
  root.style.setProperty('--md-wallpaper-blur', `${blur}px`);

  const effectiveBgUrl = resolveWallpaperUrl(prefs.wallpaperImage);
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
    if (backdropImgEl.getAttribute('src') !== effectiveBgUrl) {
      backdropImgEl.src = effectiveBgUrl;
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
    if (heroImgEl.getAttribute('src') !== effectiveBgUrl) {
      heroImgEl.src = effectiveBgUrl;
    }
  }

  const tokens = generateM3TokensFromHex(prefs.seedHex, isDark, prefs.variant, prefs.contrast);
  applyM3TokensToRoot(tokens);

  document.querySelectorAll<HTMLElement>('.post-feed').forEach((feed) => {
    feed.dataset.layout = prefs.postLayout;
  });

  applyLanguage(prefs.lang);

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

  window.dispatchEvent(new CustomEvent('lumina:prefs-changed', { detail: { prefs, isDark, tokens } }));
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
  } catch {}
  const defaults = getDefaultPrefs();
  applyPrefs(defaults, true);
  return defaults;
}

export function setCustomWallpaperDataUrl(dataUrl: string): UserPrefs {
  localStorage.setItem(CUSTOM_BG_KEY, dataUrl);
  const current = loadPrefs();
  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  return updatePrefs({ wallpaperImage: '__custom__', wallpaper: nextWallpaper });
}

export function enableRandomWallpaper(forceReroll = false): UserPrefs {
  if (forceReroll) {
    getOrCreateRandomBgSeed(true);
  }
  const current = loadPrefs();
  const nextWallpaper: WallpaperMode = current.wallpaper === 'solid' ? 'translucent' : current.wallpaper;
  return updatePrefs({ wallpaperImage: '__random__', wallpaper: nextWallpaper });
}

export function clearCustomWallpaper(): UserPrefs {
  try {
    localStorage.removeItem(CUSTOM_BG_KEY);
  } catch {}
  return updatePrefs({
    wallpaperImage: wallpaperConfig.fullscreenImage,
    wallpaperDim: 50,
    wallpaperBlur: 0,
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
      resetPrefs,
      toggleQuickDarkMode,
      applyPrefs,
      resolveWallpaperUrl,
      setCustomWallpaperDataUrl,
      enableRandomWallpaper,
      clearCustomWallpaper,
      isMobileViewport,
      presets: M3_SEED_PRESETS,
    };
  }
}
