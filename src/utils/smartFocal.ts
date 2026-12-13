/**
 * Smart Portrait / Anime Face & Subject Focal-Point Detection + Safe-Zone Cover Framing
 *
 * Works across real photos, stylized anime illustrations, and painterly game art (e.g. Reverse: 1999):
 * 1. Instant LRU cache in localStorage (`lumina_m3e_focal_cache_v1`) so each wallpaper is analyzed once.
 * 2. Browser native `FaceDetector` API when available (Chrome/Android/Edge).
 * 3. Multi-cue anime/oil-painting portrait saliency engine (YCbCr + fair anime skin + eye/feature Sobel
 *    detail + watermark corner suppression + integral-image sliding face window).
 * 4. Exact `object-fit: cover` safe-zone projection so faces land squarely inside the unoccluded area
 *    above the Hero title text on mobile and never get clipped off the top/sides.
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

const memoryCache = new Map<string, FocalPoint>();
const inFlightCache = new Map<string, Promise<FocalPoint>>();
let storageLoaded = false;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalizeCacheKey(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  // Avoid caching gigantic data URLs under full string key; hash prefix+length
  if (trimmed.startsWith('data:image/')) {
    return `data:${trimmed.length}:${trimmed.slice(0, 64)}:${trimmed.slice(-32)}`;
  }
  return trimmed;
}

function hydrateCacheFromStorage(): void {
  if (storageLoaded || typeof window === 'undefined') return;
  storageLoaded = true;
  try {
    const raw = localStorage.getItem(FOCAL_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedFocalRecord>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.x === 'number' && typeof v.y === 'number') {
        memoryCache.set(k, {
          x: clamp(v.x, 0.05, 0.95),
          y: clamp(v.y, 0.05, 0.95),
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

function persistFocalToStorage(key: string, focal: FocalPoint): void {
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
  hydrateCacheFromStorage();
  const key = normalizeCacheKey(url);
  if (!key) return null;
  return memoryCache.get(key) || null;
}

/**
 * Compute portrait-aware default focal point before pixel analysis finishes or if offline.
 */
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

/**
 * Exact `object-fit: cover` math: solves for CSS `object-position` percentages `(0..100)`
 * so the image focal point `(focal.x, focal.y)` lands at the container's safe target `(targetX, targetY)`.
 */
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
      x: Math.round(clamp(focal.x, 0, 1) * 1000) / 10,
      y: Math.round(clamp(focal.y, 0, 1) * 1000) / 10,
    };
  }
  const scale = Math.max(boxW / naturalW, boxH / naturalH);
  const renW = naturalW * scale;
  const renH = naturalH * scale;
  const overX = renW - boxW;
  const overY = renH - boxH;

  const posX = overX > 1 ? clamp((focal.x * renW - target.x * boxW) / overX, 0, 1) : 0.5;
  const posY = overY > 1 ? clamp((focal.y * renH - target.y * boxH) / overY, 0, 1) : 0.5;

  return {
    x: Math.round(posX * 1000) / 10,
    y: Math.round(posY * 1000) / 10,
  };
}

function loadCorsImage(src: string, useCrossOrigin: boolean, timeoutMs = 8000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCrossOrigin) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Image load timeout'));
    }, timeoutMs);

    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('Empty image'));
      }
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error('Image load failed'));
    };
    img.src = src;
  });
}

async function loadReadableImageForAnalysis(url: string): Promise<HTMLImageElement | null> {
  const isLocalOrData = url.startsWith('/') || url.startsWith('data:image/') || url.startsWith('blob:');
  if (isLocalOrData) {
    try {
      return await loadCorsImage(url, false, 6000);
    } catch {
      return null;
    }
  }

  // Same-origin absolute URLs can be read directly without proxy
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin === window.location.origin) {
      return await loadCorsImage(parsed.toString(), false, 6000);
    }
  } catch {
    return null;
  }

  // Cross-origin HTTPS URLs (e.g. Reverse: 1999 Bluepoch CDN or random wallpaper APIs):
  // Go straight through our edge-cached same-origin `/api/image-cors` proxy to avoid noisy
  // browser CORS console errors and redundant fetches.
  if (/^https?:\/\//i.test(url)) {
    try {
      const proxyUrl = `/api/image-cors?url=${encodeURIComponent(url)}`;
      return await loadCorsImage(proxyUrl, false, 9000);
    } catch {
      return null;
    }
  }

  return null;
}

interface NativeFaceDetectorLike {
  detect(image: CanvasImageSource): Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
}

async function tryNativeFaceDetector(
  canvas: HTMLCanvasElement,
  w: number,
  h: number
): Promise<{ x: number; y: number } | null> {
  const ctor = (window as unknown as { FaceDetector?: new (opts?: Record<string, unknown>) => NativeFaceDetectorLike })
    .FaceDetector;
  if (typeof ctor !== 'function') return null;
  try {
    const detector = new ctor({ fastMode: true, maxDetectedFaces: 4 });
    const faces = await detector.detect(canvas);
    if (!Array.isArray(faces) || faces.length === 0) return null;
    const minFaceSize = Math.min(w, h) * 0.06;
    let bestScore = -1;
    let bestPoint: { x: number; y: number } | null = null;

    for (const face of faces) {
      const box = face?.boundingBox;
      if (!box || box.width < minFaceSize || box.height < minFaceSize) continue;
      const cx = (box.x + box.width * 0.5) / w;
      // Bias slightly upward toward eye line so full head never clips at top
      const cy = (box.y + box.height * 0.42) / h;
      const area = (box.width * box.height) / (w * h);
      const upperPrior = Math.exp(-0.5 * Math.pow((cy - 0.32) / 0.3, 2));
      const score = area * (0.45 + 0.55 * upperPrior);
      if (score > bestScore) {
        bestScore = score;
        bestPoint = { x: clamp(cx, 0.08, 0.92), y: clamp(cy, 0.08, 0.85) };
      }
    }
    return bestPoint;
  } catch {
    return null;
  }
}

/**
 * Fast O(1) integral-image query over [x0, x1] x [y0, y1] (inclusive).
 */
function rectSum(sat: Float32Array, stride: number, x0: number, y0: number, x1: number, y1: number): number {
  const a = y0 * stride + x0;
  const b = y0 * stride + (x1 + 1);
  const c = (y1 + 1) * stride + x0;
  const d = (y1 + 1) * stride + (x1 + 1);
  return sat[d] - sat[b] - sat[c] + sat[a];
}

function analyzePixelFocalPoint(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  naturalW: number,
  naturalH: number
): FocalPoint {
  const count = w * h;
  const luma = new Float32Array(count);
  const skinMap = new Float32Array(count);
  const edgeMap = new Float32Array(count);
  const distMap = new Float32Array(count);
  const maskMap = new Float32Array(count);

  // Sample average outer border color to estimate backdrop (sky/wall/vignette)
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgN = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x <= 2 || x >= w - 3 || y <= 2 || y >= h - 3) {
        const idx = (y * w + x) * 4;
        bgR += data[idx];
        bgG += data[idx + 1];
        bgB += data[idx + 2];
        bgN++;
      }
    }
  }
  if (bgN > 0) {
    bgR /= bgN;
    bgG /= bgN;
    bgB /= bgN;
  }

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const p = y * w + x;
      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const lum = Y / 255;
      luma[p] = lum;

      // Watermark / logo / edge suppression (notably Reverse: 1999 top-left logo & bottom-right copyright)
      let mask = 1.0;
      if (nx < 0.33 && ny < 0.14) {
        mask = 0.02;
      } else if (nx > 0.72 && ny > 0.88) {
        mask = 0.02;
      } else if (nx < 0.05 || nx > 0.95 || ny < 0.04 || ny > 0.95) {
        mask = 0.18;
      }
      maskMap[p] = mask;

      // Dual-mode skin likelihood:
      // 1) Classic natural + warm candlelit oil-painting skin in YCbCr
      const dCr = (Cr - 148) / 18;
      const dCb = (Cb - 108) / 18;
      const yGate = smoothstep(58, 108, Y) * (1 - smoothstep(245, 255, Y));
      const skinYcbcr = Math.exp(-0.5 * (dCr * dCr + dCb * dCb)) * yGate;

      // 2) Fair/ivory stylized anime skin (Reverse: 1999 characters under cool/bright light)
      let skinAnime = 0;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      if (r > 145 && g > 118 && b > 98 && r >= g - 3 && r > b + 6 && r - b <= 102 && sat >= 0.04 && sat <= 0.48) {
        const satScore = Math.exp(-0.5 * Math.pow((sat - 0.18) / 0.15, 2));
        const lumScore = smoothstep(0.5, 0.72, lum) * (1 - smoothstep(0.95, 1.0, lum));
        const warmBias = smoothstep(4, 18, r - b);
        skinAnime = satScore * lumScore * warmBias;
      }

      skinMap[p] = Math.max(skinYcbcr, skinAnime * 0.92) * mask;

      // Color distinctiveness relative to outer backdrop
      const dr = (r - bgR) / 255;
      const dg = (g - bgG) / 255;
      const db = (b - bgB) / 255;
      const bgDist = Math.sqrt(dr * dr + dg * dg + db * db) / 1.732;
      distMap[p] = clamp(bgDist * 1.45, 0, 1) * mask;
    }
  }

  // Sobel edge magnitude (facial eyes/eyebrows/hairline & fine illustration detail)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const tl = luma[p - w - 1];
      const tc = luma[p - w];
      const tr = luma[p - w + 1];
      const ml = luma[p - 1];
      const mr = luma[p + 1];
      const bl = luma[p + w - 1];
      const bc = luma[p + w];
      const br = luma[p + w + 1];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.sqrt(gx * gx + gy * gy);
      edgeMap[p] = clamp(mag * 1.65, 0, 1) * maskMap[p];
    }
  }

  // Build summed-area tables (integral images)
  const stride = w + 1;
  const satLen = (w + 1) * (h + 1);
  const satSkin = new Float32Array(satLen);
  const satEdge = new Float32Array(satLen);
  const satDist = new Float32Array(satLen);
  const satLuma = new Float32Array(satLen);

  for (let y = 0; y < h; y++) {
    let rowSkin = 0;
    let rowEdge = 0;
    let rowDist = 0;
    let rowLuma = 0;
    const rowOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      rowSkin += skinMap[p];
      rowEdge += edgeMap[p];
      rowDist += distMap[p];
      rowLuma += luma[p] * maskMap[p];
      satSkin[rowOff + x + 1] = satSkin[prevOff + x + 1] + rowSkin;
      satEdge[rowOff + x + 1] = satEdge[prevOff + x + 1] + rowEdge;
      satDist[rowOff + x + 1] = satDist[prevOff + x + 1] + rowDist;
      satLuma[rowOff + x + 1] = satLuma[prevOff + x + 1] + rowLuma;
    }
  }

  const isPortrait = naturalH > naturalW * 1.05;
  const minDim = Math.min(w, h);
  const radii = [
    Math.max(4, Math.round(minDim * 0.085)),
    Math.max(6, Math.round(minDim * 0.12)),
    Math.max(8, Math.round(minDim * 0.165)),
  ];

  interface Candidate {
    x: number;
    y: number;
    score: number;
  }

  const faceCandidates: Candidate[] = [];
  let bestFaceScore = 0;
  let bestSalScore = 0;
  let bestSalX = 0.5;
  let bestSalY = isPortrait ? 0.3 : 0.36;

  for (const r of radii) {
    const step = Math.max(2, Math.round(r * 0.35));
    for (let cy = r; cy < h - r; cy += step) {
      const ny = (cy + 0.5) / h;
      if (ny < 0.09 || ny > 0.78) continue;
      for (let cx = r; cx < w - r; cx += step) {
        const nx = (cx + 0.5) / w;
        if (nx < 0.12 || nx > 0.88) continue;

        const x0 = cx - r;
        const y0 = cy - r;
        const x1 = cx + r;
        const y1 = cy + r;
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);

        const avgSkin = rectSum(satSkin, stride, x0, y0, x1, y1) / area;
        const avgEdge = rectSum(satEdge, stride, x0, y0, x1, y1) / area;
        const avgDist = rectSum(satDist, stride, x0, y0, x1, y1) / area;
        const avgLuma = rectSum(satLuma, stride, x0, y0, x1, y1) / area;

        // Composition prior: softly prefers upper-center character head area
        const priorX = Math.exp(-0.5 * Math.pow((nx - 0.5) / (isPortrait ? 0.32 : 0.38), 2));
        const priorY = Math.exp(-0.5 * Math.pow((ny - (isPortrait ? 0.3 : 0.34)) / (isPortrait ? 0.24 : 0.26), 2));
        const prior = 0.25 + 0.75 * (priorX * priorY);

        // Face candidate requires meaningful skin density + facial feature detail (eyes/brows/hairline)
        // to reject flat beige walls, sand, or bright sky
        if (avgSkin > 0.12 && avgEdge > 0.045) {
          const detailFactor = smoothstep(0.04, 0.22, avgEdge);
          const skinFactor = Math.pow(avgSkin, 1.35);
          // Slight preference for mid-sized head windows over huge body-skin blobs
          const scaleFactor = r === radii[1] ? 1.08 : r === radii[0] ? 1.02 : 0.92;
          const faceScore = prior * skinFactor * (0.28 + 0.92 * detailFactor) * (0.5 + 0.5 * avgDist) * scaleFactor;
          if (faceScore > 0.03) {
            faceCandidates.push({ x: nx, y: ny, score: faceScore });
            if (faceScore > bestFaceScore) {
              bestFaceScore = faceScore;
            }
          }
        }

        // General visual saliency fallback (handles dark scenes, monochrome art, non-human subjects)
        const lumaFactor = 0.35 + 0.65 * smoothstep(0.08, 0.45, avgLuma);
        const salScore = prior * (0.56 * avgEdge + 0.44 * avgDist) * lumaFactor;
        if (salScore > bestSalScore) {
          bestSalScore = salScore;
          bestSalX = nx;
          bestSalY = ny;
        }
      }
    }
  }

  // If confident face region detected, blend top candidates around the winning face cluster
  if (bestFaceScore >= 0.048 && faceCandidates.length > 0) {
    faceCandidates.sort((a, b) => b.score - a.score);
    const peak = faceCandidates[0];
    const threshold = peak.score * 0.76;
    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    for (const c of faceCandidates) {
      if (c.score < threshold) break;
      const dist = Math.hypot(c.x - peak.x, c.y - peak.y);
      // Only cluster within the same character face (avoid averaging two far-apart characters into empty space)
      if (dist <= 0.18) {
        sumW += c.score;
        sumX += c.x * c.score;
        sumY += c.y * c.score;
      }
    }
    const fx = sumW > 0 ? sumX / sumW : peak.x;
    // Slight upward headroom nudge so eyes & top of hair stay comfortably unclipped
    const fy = (sumW > 0 ? sumY / sumW : peak.y) - 0.025;
    return {
      x: clamp(fx, 0.12, 0.88),
      y: clamp(fy, 0.1, 0.74),
      w: naturalW,
      h: naturalH,
      source: 'face',
    };
  }

  return {
    x: clamp(bestSalX, 0.16, 0.84),
    y: clamp(bestSalY - 0.015, 0.14, 0.72),
    w: naturalW,
    h: naturalH,
    source: 'saliency',
  };
}

export async function detectImageFocalPoint(
  url: string,
  dimsHint?: { w?: number; h?: number }
): Promise<FocalPoint> {
  if (typeof window === 'undefined' || !url) {
    return getHeuristicFallbackFocal(dimsHint?.w, dimsHint?.h);
  }
  hydrateCacheFromStorage();
  const key = normalizeCacheKey(url);
  const cached = memoryCache.get(key);
  if (cached) return cached;

  const existing = inFlightCache.get(key);
  if (existing) return existing;

  const task = (async (): Promise<FocalPoint> => {
    const img = await loadReadableImageForAnalysis(url);
    if (!img) {
      return getHeuristicFallbackFocal(dimsHint?.w, dimsHint?.h);
    }

    const naturalW = img.naturalWidth;
    const naturalH = img.naturalHeight;
    const maxDim = 120;
    const ratio = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const cw = Math.max(24, Math.round(naturalW * ratio));
    const ch = Math.max(24, Math.round(naturalH * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return getHeuristicFallbackFocal(naturalW, naturalH);
    }

    ctx.drawImage(img, 0, 0, cw, ch);

    // Stage 1: Try native browser FaceDetector if available
    const nativeFace = await tryNativeFaceDetector(canvas, cw, ch);
    if (nativeFace) {
      const result: FocalPoint = {
        x: nativeFace.x,
        y: nativeFace.y,
        w: naturalW,
        h: naturalH,
        source: 'face',
      };
      memoryCache.set(key, result);
      persistFocalToStorage(key, result);
      return result;
    }

    // Stage 2: Read pixels and run multi-cue anime/portrait focal analysis
    try {
      const imageData = ctx.getImageData(0, 0, cw, ch);
      const result = analyzePixelFocalPoint(imageData.data, cw, ch, naturalW, naturalH);
      memoryCache.set(key, result);
      persistFocalToStorage(key, result);
      return result;
    } catch {
      // Canvas tainted despite CORS attempts — fall back cleanly to portrait-aware heuristic
      return getHeuristicFallbackFocal(naturalW, naturalH);
    }
  })();

  inFlightCache.set(key, task);
  try {
    return await task;
  } finally {
    inFlightCache.delete(key);
  }
}
