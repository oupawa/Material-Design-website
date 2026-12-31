/**
 * Lightweight Smart Focal cache & `object-fit: cover` math helpers.
 * Kept separate from the pixel-saliency/FaceDetector engine in `smartFocal.ts`
 * so initial page bundles never load heavy pixel-analysis code until needed.
 */

export interface FocalPoint {
  /** Normalized horizontal focal center in [0, 1] */
  x: number;
  /** Normalized vertical focal center in [0, 1] */
  y: number;
  /** Natural image width if known */
  w?: number;
  /** Natural image height if known */
  h?: number;
  source: 'face' | 'saliency' | 'fallback';
}

interface CachedFocalRecord {
  x: number;
  y: number;
  w?: number;
  h?: number;
  src: 'face' | 'saliency';
  t: number;
}

export const FOCAL_CACHE_KEY = 'lumina_m3e_focal_cache_v1';
const MAX_CACHE_ENTRIES = 120;

export const focalMemoryCache = new Map<string, FocalPoint>();
let storageLoaded = false;

export function clampUnit(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeFocalCacheKey(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    return `data:${trimmed.length}:${trimmed.slice(0, 64)}:${trimmed.slice(-32)}`;
  }
  return trimmed;
}

export function hydrateFocalCacheFromStorage(): void {
  if (storageLoaded || typeof window === 'undefined') return;
  storageLoaded = true;
  try {
    const raw = localStorage.getItem(FOCAL_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedFocalRecord>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.x === 'number' && typeof v.y === 'number') {
        focalMemoryCache.set(k, {
          x: clampUnit(v.x, 0.05, 0.95),
          y: clampUnit(v.y, 0.05, 0.95),
          w: typeof v.w === 'number' && v.w > 0 ? v.w : undefined,
          h: typeof v.h === 'number' && v.h > 0 ? v.h : undefined,
          source: v.src === 'face' ? 'face' : 'saliency',
        });
      }
    }
  } catch {
    // Ignore storage read errors
  }
}

export function persistFocalToStorage(key: string, focal: FocalPoint): void {
  if (typeof window === 'undefined' || !key || focal.source === 'fallback') return;
  try {
    const raw = localStorage.getItem(FOCAL_CACHE_KEY);
    const parsed: Record<string, CachedFocalRecord> = raw ? JSON.parse(raw) : {};
    parsed[key] = {
      x: Math.round(focal.x * 1000) / 1000,
      y: Math.round(focal.y * 1000) / 1000,
      w: focal.w,
      h: focal.h,
      src: focal.source,
      t: Date.now(),
    };
    const entries = Object.entries(parsed);
    if (entries.length > MAX_CACHE_ENTRIES) {
      entries.sort((a, b) => (b[1]?.t || 0) - (a[1]?.t || 0));
      const trimmed = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
      localStorage.setItem(FOCAL_CACHE_KEY, JSON.stringify(trimmed));
    } else {
      localStorage.setItem(FOCAL_CACHE_KEY, JSON.stringify(parsed));
    }
  } catch {
    // Ignore quota errors
  }
}

export function getCachedFocalPoint(url: string): FocalPoint | null {
  hydrateFocalCacheFromStorage();
  const key = normalizeFocalCacheKey(url);
  if (!key) return null;
  return focalMemoryCache.get(key) || null;
}

export function getHeuristicFallbackFocal(naturalW?: number, naturalH?: number): FocalPoint {
  const isPortrait = Boolean(naturalW && naturalH && naturalH > naturalW * 1.05);
  return {
    x: 0.5,
    y: isPortrait ? 0.28 : 0.36,
    w: naturalW,
    h: naturalH,
    source: 'fallback',
  };
}

export function computeCoverObjectPosition(
  naturalW: number,
  naturalH: number,
  boxW: number,
  boxH: number,
  focal: { x: number; y: number },
  target: { x: number; y: number }
): { x: number; y: number } {
  if (naturalW <= 0 || naturalH <= 0 || boxW <= 0 || boxH <= 0) {
    return {
      x: Math.round(clampUnit(focal.x, 0, 1) * 1000) / 10,
      y: Math.round(clampUnit(focal.y, 0, 1) * 1000) / 10,
    };
  }
  const scale = Math.max(boxW / naturalW, boxH / naturalH);
  const renW = naturalW * scale;
  const renH = naturalH * scale;
  const overX = renW - boxW;
  const overY = renH - boxH;

  const posX = overX > 1 ? clampUnit((focal.x * renW - target.x * boxW) / overX, 0, 1) : 0.5;
  const posY = overY > 1 ? clampUnit((focal.y * renH - target.y * boxH) / overY, 0, 1) : 0.5;

  return {
    x: Math.round(posX * 1000) / 10,
    y: Math.round(posY * 1000) / 10,
  };
}
