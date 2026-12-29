import {
  Hct,
  QuantizerCelebi,
  Score,
  argbFromHex,
  argbFromRgb,
  hexFromArgb,
} from '@materialx/material-color-utilities';
import { generateM3TokensFromHex } from './m3Theme';
import { extractCoverUrlForCorsSample } from './musicCover';

export interface CoverPalette {
  seedHex: string;
  ambientColors: [string, string, string];
  extracted: boolean;
}

const rawPaletteCache = new Map<string, CoverPalette>();
const inflightExtractions = new Map<string, Promise<CoverPalette>>();
let corsProxyStatus: 'unknown' | 'available' | 'unavailable' = 'unknown';

function hashToHue(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

export function buildFallbackCoverPalette(seedKey: string): CoverPalette {
  const baseHue = hashToHue(seedKey || 'sonetto');
  const primary = hexFromArgb(Hct.from(baseHue, 48, 46).toInt());
  const secondary = hexFromArgb(Hct.from((baseHue + 42) % 360, 44, 42).toInt());
  const tertiary = hexFromArgb(Hct.from((baseHue + 305) % 360, 40, 48).toInt());
  return {
    seedHex: primary,
    ambientColors: [primary, secondary, tertiary],
    extracted: false,
  };
}

function loadCorsImage(url: string, timeoutMs = 4500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let settled = false;
    const done = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };
    const timer = window.setTimeout(() => done(null), timeoutMs);
    img.onload = () => done(img.naturalWidth > 0 ? img : null);
    img.onerror = () => done(null);
    img.src = url;
  });
}

function samplePixelsToPalette(img: HTMLImageElement): CoverPalette | null {
  try {
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    const pixels: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 180) continue;
      pixels.push(argbFromRgb(data[i], data[i + 1], data[i + 2]));
    }
    if (pixels.length < 16) return null;

    const quantized = QuantizerCelebi.quantize(pixels, 32);
    const ranked = Score.score(quantized, {
      desired: 4,
      fallbackColorARGB: 0xff4285f4,
      filter: true,
    });
    if (!ranked || ranked.length === 0) return null;

    const seedArgb = ranked[0];
    const seedHct = Hct.fromInt(seedArgb);
    const c1 = hexFromArgb(Hct.from(seedHct.hue, Math.max(36, Math.min(68, seedHct.chroma)), 48).toInt());
    const c2Argb = ranked[1] ?? Hct.from((seedHct.hue + 48) % 360, 46, 44).toInt();
    const c2Hct = Hct.fromInt(c2Argb);
    const c2 = hexFromArgb(Hct.from(c2Hct.hue, Math.max(32, Math.min(62, c2Hct.chroma)), 44).toInt());
    const c3Argb = ranked[2] ?? Hct.from((seedHct.hue + 300) % 360, 42, 46).toInt();
    const c3Hct = Hct.fromInt(c3Argb);
    const c3 = hexFromArgb(Hct.from(c3Hct.hue, Math.max(28, Math.min(58, c3Hct.chroma)), 46).toInt());

    return {
      seedHex: hexFromArgb(seedArgb),
      ambientColors: [c1, c2, c3],
      extracted: true,
    };
  } catch {
    return null;
  }
}

export async function extractCoverPalette(coverUrl: string, fallbackKey: string): Promise<CoverPalette> {
  const key = (coverUrl || '').trim();
  if (!key) return buildFallbackCoverPalette(fallbackKey);

  const cached = rawPaletteCache.get(key);
  if (cached) return cached;

  const existing = inflightExtractions.get(key);
  if (existing) return existing;

  const task = (async (): Promise<CoverPalette> => {
    const sampleUrl = extractCoverUrlForCorsSample(key);
    const candidates: string[] = [];
    if (
      (sampleUrl.startsWith('/') && !sampleUrl.startsWith('//')) ||
      /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(sampleUrl)
    ) {
      candidates.push(sampleUrl);
    } else if (/^https?:\/\//i.test(sampleUrl)) {
      const httpsUrl = sampleUrl.replace(/^http:\/\//i, 'https://');
      // Probe Worker /api/image-cors once; only latch 'unavailable' on 404/405 (static preview without Worker),
      // never on transient upstream 5xx or timeout so subsequent covers still extract Monet colors cleanly.
      if (corsProxyStatus === 'unknown') {
        const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ac ? window.setTimeout(() => ac.abort(), 3000) : 0;
        try {
          const probe = await fetch(`/api/image-cors?url=${encodeURIComponent(httpsUrl)}`, {
            method: 'HEAD',
            signal: ac?.signal,
          });
          if (probe.ok) {
            corsProxyStatus = 'available';
          } else if (probe.status === 404 || probe.status === 405) {
            corsProxyStatus = 'unavailable';
          }
        } catch {
          // Transient timeout or network blip: keep 'unknown' so later tracks can retry
        } finally {
          if (timer) window.clearTimeout(timer);
        }
      }
      if (corsProxyStatus !== 'unavailable') {
        candidates.push(`/api/image-cors?url=${encodeURIComponent(httpsUrl)}`);
      }
    }

    for (const src of candidates) {
      const img = await loadCorsImage(src);
      if (!img) continue;
      const palette = samplePixelsToPalette(img);
      if (palette) {
        if (rawPaletteCache.size >= 64) {
          const oldest = rawPaletteCache.keys().next().value;
          if (oldest) rawPaletteCache.delete(oldest);
        }
        rawPaletteCache.set(key, palette);
        return palette;
      }
    }

    return buildFallbackCoverPalette(fallbackKey || key);
  })();

  inflightExtractions.set(key, task);
  try {
    return await task;
  } finally {
    inflightExtractions.delete(key);
  }
}

const scopedTokensCache = new Map<string, Record<string, string>>();
const ambientTonesCache = new Map<string, { c1: string; c2: string; c3: string; base: string }>();

export function buildCoverM3Tokens(seedHex: string, isDark: boolean): Record<string, string> {
  const key = `${seedHex.toLowerCase()}|${isDark ? 1 : 0}`;
  const hit = scopedTokensCache.get(key);
  if (hit) return hit;
  const tokens = generateM3TokensFromHex(seedHex, isDark, 'tonalSpot', 0);
  if (scopedTokensCache.size >= 64) {
    const oldest = scopedTokensCache.keys().next().value;
    if (oldest) scopedTokensCache.delete(oldest);
  }
  scopedTokensCache.set(key, tokens);
  return tokens;
}

export function buildAmbientTones(
  palette: CoverPalette,
  isDark: boolean
): { c1: string; c2: string; c3: string; base: string } {
  const key = `${palette.seedHex}|${palette.ambientColors.join(',')}|${isDark ? 1 : 0}`;
  const hit = ambientTonesCache.get(key);
  if (hit) return hit;

  const tone = isDark ? 24 : 84;
  const baseTone = isDark ? 10 : 94;
  const chromaCap = isDark ? 42 : 34;

  const adjust = (hex: string, toneShift = 0) => {
    const hct = Hct.fromInt(argbFromHex(hex));
    return hexFromArgb(Hct.from(hct.hue, Math.min(chromaCap, Math.max(20, hct.chroma)), tone + toneShift).toInt());
  };

  const seedHct = Hct.fromInt(argbFromHex(palette.seedHex));
  const result = {
    c1: adjust(palette.ambientColors[0], isDark ? 4 : -2),
    c2: adjust(palette.ambientColors[1], isDark ? -2 : 2),
    c3: adjust(palette.ambientColors[2], isDark ? 2 : -4),
    base: hexFromArgb(Hct.from(seedHct.hue, isDark ? 16 : 12, baseTone).toInt()),
  };
  if (ambientTonesCache.size >= 64) {
    const oldest = ambientTonesCache.keys().next().value;
    if (oldest) ambientTonesCache.delete(oldest);
  }
  ambientTonesCache.set(key, result);
  return result;
}

export function applyScopedTokens(el: HTMLElement | null, tokens: Record<string, string> | null): void {
  if (!el) return;
  if (!tokens) {
    const prevKeys = el.dataset.scopedKeys ? el.dataset.scopedKeys.split(',') : [];
    for (const k of prevKeys) {
      if (k) el.style.removeProperty(k);
    }
    delete el.dataset.scopedKeys;
    return;
  }
  const keys = Object.keys(tokens);
  for (const [k, v] of Object.entries(tokens)) {
    el.style.setProperty(k, v);
  }
  el.dataset.scopedKeys = keys.join(',');
}
