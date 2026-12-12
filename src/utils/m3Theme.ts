import {
  Contrast,
  DynamicScheme,
  Hct,
  Platform,
  SpecVersion,
  Variant,
  argbFromHex,
  hexFromArgb,
  sourceColorFromImageBytes,
} from '@materialx/material-color-utilities';

export type M3SchemeVariant = 'tonalSpot' | 'fidelity' | 'expressive' | 'neutral';
export type M3ContrastLevel = 0 | 0.5 | 1;

export interface M3SeedPreset {
  id: string;
  name: string;
  nameEn: string;
  hex: string;
  hue: number;
}

/** Curated 2025 Google Pixel high-legibility seed presets */
export const M3_SEED_PRESETS: M3SeedPreset[] = [
  { id: 'pixel-blue', name: 'Pixel 钴蓝', nameEn: 'Pixel Cobalt', hex: '#1A56DB', hue: 262 },
  { id: 'iris-violet', name: '鸢尾紫', nameEn: 'Iris Violet', hex: '#6750A4', hue: 280 },
  { id: 'sage-green', name: '鼠尾草绿', nameEn: 'Botanical Sage', hex: '#2E6B4E', hue: 152 },
  { id: 'ocean-teal', name: '青瓷青', nameEn: 'Ocean Teal', hex: '#006A6A', hue: 196 },
  { id: 'warm-clay', name: '暖陶棕', nameEn: 'Warm Clay', hex: '#A84A28', hue: 34 },
  { id: 'berry-plum', name: '莓果梅红', nameEn: 'Berry Plum', hex: '#9E3B63', hue: 350 },
];

const VARIANT_MAP: Record<M3SchemeVariant, Variant> = {
  tonalSpot: Variant.TONAL_SPOT,
  fidelity: Variant.FIDELITY,
  expressive: Variant.EXPRESSIVE,
  neutral: Variant.NEUTRAL,
};

export function hueToSeedHex(hue: number): string {
  const normalized = ((hue % 360) + 360) % 360;
  const hct = Hct.from(normalized, 52, 44);
  return hexFromArgb(hct.toInt());
}

export function hexToHue(hex: string): number {
  const hct = Hct.fromInt(argbFromHex(hex));
  return Math.round(hct.hue);
}

/**
 * Ensures a foreground HCT color achieves at least `minRatio` WCAG contrast
 * against `bgArgb`, preserving its exact SPEC_2025 hue and chroma harmony.
 */
function ensureContrast(fgArgb: number, bgArgb: number, minRatio: number, preferLighter: boolean): number {
  const bgTone = Hct.fromInt(bgArgb).tone;
  const fgHct = Hct.fromInt(fgArgb);
  const current = Contrast.ratioOfTones(fgHct.tone, bgTone);
  if (current >= minRatio) return fgArgb;

  const targetTone = preferLighter
    ? Contrast.lighterUnsafe(bgTone, minRatio)
    : Contrast.darkerUnsafe(bgTone, minRatio);
  return Hct.from(fgHct.hue, Math.min(fgHct.chroma, 48), targetTone).toInt();
}

/**
 * Refines container tone into a calm, balanced M3 Expressive range
 * (airy pastel in Light mode, rich non-glaring dark tonal in Dark mode)
 * while keeping the exact SPEC_2025 palette hue & chroma character.
 */
function refineContainerTone(argb: number, isDark: boolean, lightTone: number, darkTone: number, maxChroma: number): number {
  const hct = Hct.fromInt(argb);
  const tone = isDark ? darkTone : lightTone;
  const chroma = Math.min(hct.chroma, maxChroma);
  return Hct.from(hct.hue, chroma, tone).toInt();
}

/**
 * Generates high-legibility Material Design 3 Expressive CSS tokens
 * powered by Google's 2025 Color Specification (`SpecVersion.SPEC_2025`).
 */
export function generateM3TokensFromHex(
  seedHex: string,
  isDark: boolean,
  variant: M3SchemeVariant = 'tonalSpot',
  contrastLevel: M3ContrastLevel = 0
): Record<string, string> {
  const sourceColorHct = Hct.fromInt(argbFromHex(seedHex));
  const safeContrast = Math.max(0, Math.min(1, contrastLevel));

  const scheme = DynamicScheme.from({
    sourceColorHct,
    isDark,
    variant: VARIANT_MAP[variant] ?? Variant.TONAL_SPOT,
    contrastLevel: safeContrast,
    specVersion: SpecVersion.SPEC_2025,
    platform: Platform.PHONE,
  });

  // Extra contrast boost when user chooses Medium (0.5) or High (1.0)
  const boost = safeContrast >= 1 ? 2.5 : safeContrast >= 0.5 ? 1.2 : 0;

  // Clean surfaces directly from SPEC_2025 neutral palette
  const surface = scheme.surface;
  const surfaceContainerLowest = scheme.surfaceContainerLowest;
  const surfaceContainerLow = scheme.surfaceContainerLow;
  const surfaceContainer = scheme.surfaceContainer;
  const surfaceContainerHigh = scheme.surfaceContainerHigh;
  const surfaceContainerHighest = scheme.surfaceContainerHighest;

  // High-legibility foreground text inks against cards (WCAG AAA)
  const onSurface = ensureContrast(scheme.onSurface, surfaceContainerHigh, 12.5 + boost, isDark);
  const onSurfaceVariant = ensureContrast(scheme.onSurfaceVariant, surfaceContainerHigh, 7.2 + boost, isDark);

  // Crisp Primary accent (readable on cards) + crisp OnPrimary
  const primary = ensureContrast(scheme.primary, surfaceContainer, 5.8 + boost, isDark);
  const onPrimary = ensureContrast(scheme.onPrimary, primary, 7.0 + boost, !isDark);

  // Balanced, non-glaring containers with high-contrast text (≥ 8.5:1)
  const primaryContainer = refineContainerTone(
    scheme.primaryContainer,
    isDark,
    safeContrast >= 1 ? 88 : 91,
    safeContrast >= 1 ? 30 : 25,
    isDark ? 38 : 34
  );
  const onPrimaryContainer = ensureContrast(scheme.onPrimaryContainer, primaryContainer, 9.0 + boost, isDark);

  const secondaryContainer = refineContainerTone(
    scheme.secondaryContainer,
    isDark,
    safeContrast >= 1 ? 89 : 92,
    safeContrast >= 1 ? 28 : 23,
    isDark ? 24 : 22
  );
  const onSecondaryContainer = ensureContrast(scheme.onSecondaryContainer, secondaryContainer, 9.0 + boost, isDark);

  const tertiaryContainer = refineContainerTone(
    scheme.tertiaryContainer,
    isDark,
    safeContrast >= 1 ? 89 : 92,
    safeContrast >= 1 ? 30 : 25,
    isDark ? 32 : 30
  );
  const onTertiaryContainer = ensureContrast(scheme.onTertiaryContainer, tertiaryContainer, 9.0 + boost, isDark);

  const secondary = ensureContrast(scheme.secondary, surfaceContainer, 5.2 + boost, isDark);
  const onSecondary = ensureContrast(scheme.onSecondary, secondary, 7.0 + boost, !isDark);

  const tertiary = ensureContrast(scheme.tertiary, surfaceContainer, 5.2 + boost, isDark);
  const onTertiary = ensureContrast(scheme.onTertiary, tertiary, 7.0 + boost, !isDark);

  const error = ensureContrast(scheme.error, surfaceContainer, 5.5 + boost, isDark);
  const onError = ensureContrast(scheme.onError, error, 7.0 + boost, !isDark);
  const errorContainer = refineContainerTone(scheme.errorContainer, isDark, 92, 24, 34);
  const onErrorContainer = ensureContrast(scheme.onErrorContainer, errorContainer, 8.5 + boost, isDark);

  const h = (argb: number) => hexFromArgb(argb);

  return {
    '--md-sys-color-primary': h(primary),
    '--md-sys-color-on-primary': h(onPrimary),
    '--md-sys-color-primary-container': h(primaryContainer),
    '--md-sys-color-on-primary-container': h(onPrimaryContainer),
    '--md-sys-color-primary-fixed': h(scheme.primaryFixed),
    '--md-sys-color-primary-fixed-dim': h(scheme.primaryFixedDim),
    '--md-sys-color-on-primary-fixed': h(scheme.onPrimaryFixed),
    '--md-sys-color-on-primary-fixed-variant': h(scheme.onPrimaryFixedVariant),

    '--md-sys-color-secondary': h(secondary),
    '--md-sys-color-on-secondary': h(onSecondary),
    '--md-sys-color-secondary-container': h(secondaryContainer),
    '--md-sys-color-on-secondary-container': h(onSecondaryContainer),
    '--md-sys-color-secondary-fixed': h(scheme.secondaryFixed),
    '--md-sys-color-on-secondary-fixed': h(scheme.onSecondaryFixed),

    '--md-sys-color-tertiary': h(tertiary),
    '--md-sys-color-on-tertiary': h(onTertiary),
    '--md-sys-color-tertiary-container': h(tertiaryContainer),
    '--md-sys-color-on-tertiary-container': h(onTertiaryContainer),
    '--md-sys-color-tertiary-fixed': h(scheme.tertiaryFixed),
    '--md-sys-color-on-tertiary-fixed': h(scheme.onTertiaryFixed),

    '--md-sys-color-error': h(error),
    '--md-sys-color-on-error': h(onError),
    '--md-sys-color-error-container': h(errorContainer),
    '--md-sys-color-on-error-container': h(onErrorContainer),

    '--md-sys-color-background': h(surface),
    '--md-sys-color-on-background': h(onSurface),
    '--md-sys-color-surface': h(surface),
    '--md-sys-color-surface-dim': h(scheme.surfaceDim),
    '--md-sys-color-surface-bright': h(scheme.surfaceBright),
    '--md-sys-color-surface-container-lowest': h(surfaceContainerLowest),
    '--md-sys-color-surface-container-low': h(surfaceContainerLow),
    '--md-sys-color-surface-container': h(surfaceContainer),
    '--md-sys-color-surface-container-high': h(surfaceContainerHigh),
    '--md-sys-color-surface-container-highest': h(surfaceContainerHighest),

    '--md-sys-color-on-surface': h(onSurface),
    '--md-sys-color-on-surface-variant': h(onSurfaceVariant),
    '--md-sys-color-outline': h(scheme.outline),
    '--md-sys-color-outline-variant': h(scheme.outlineVariant),
    '--md-sys-color-inverse-surface': h(scheme.inverseSurface),
    '--md-sys-color-inverse-on-surface': h(ensureContrast(scheme.inverseOnSurface, scheme.inverseSurface, 8.0, !isDark)),
    '--md-sys-color-inverse-primary': h(scheme.inversePrimary),
    '--md-sys-color-surface-tint': h(primary),
  };
}

export function generateM3TokensFromHue(
  hue: number,
  isDark: boolean,
  variant: M3SchemeVariant = 'tonalSpot',
  contrastLevel: M3ContrastLevel = 0
): Record<string, string> {
  return generateM3TokensFromHex(hueToSeedHex(hue), isDark, variant, contrastLevel);
}

export function applyM3TokensToRoot(tokens: Record<string, string>): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(tokens)) {
    root.style.setProperty(key, value);
  }
}

/**
 * Extracts a vivid, high-legibility luminous accent hex color directly from
 * wallpaper RGBA pixel bytes using Google Material Color Utilities' official
 * Monet QuantizerCelebi + Score pipeline (HCT perceptual space).
 */
export function extractWallpaperAccentHex(imageBytes: Uint8ClampedArray): string {
  const sourceArgb = sourceColorFromImageBytes(imageBytes);
  const hct = Hct.fromInt(sourceArgb);
  // Keep pure grayscale wallpapers neutral while boosting atmospheric & colorful
  // wallpapers into a vivid Tone 78 luminous accent that clearly reflects the
  // wallpaper hue inside the frosted Resonance pill.
  const boostedChroma =
    hct.chroma < 6 ? Math.max(6, hct.chroma) : Math.max(58, Math.min(92, hct.chroma * 1.5));
  const luminous = Hct.from(hct.hue, boostedChroma, 78);
  return hexFromArgb(luminous.toInt());
}
