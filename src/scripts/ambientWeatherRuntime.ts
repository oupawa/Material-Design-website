type AmbientWeatherMode = 'off' | 'reverse-storm';

interface RainStreak {
  x: number;
  y: number;
  len: number;
  speed: number;
  drift: number;
  tx: number;
  ty: number;
  width: number;
  alpha: number;
  depth: number;
}

interface RisingRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

interface MistMote {
  x: number;
  y: number;
  r: number;
  vy: number;
  swayAmp: number;
  swaySpeed: number;
  phase: number;
  alpha: number;
  useTertiary: boolean;
}

function parseCssColorToRgb(raw: string, fallback: [number, number, number]): [number, number, number] {
  const val = raw.trim();
  const hexMatch = val.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgbMatch = val.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    return [
      Math.round(Number(rgbMatch[1]) || 0),
      Math.round(Number(rgbMatch[2]) || 0),
      Math.round(Number(rgbMatch[3]) || 0),
    ];
  }
  return fallback;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function rgbCss(rgb: [number, number, number]): string {
  return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
}

function buildStreakSprite(rgb: [number, number, number], withTip: boolean): HTMLCanvasElement {
  const sp = document.createElement('canvas');
  sp.width = 16;
  sp.height = 64;
  const sctx = sp.getContext('2d');
  if (!sctx) return sp;

  const grad = sctx.createLinearGradient(8, 2, 8, 62);
  grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`);
  grad.addColorStop(0.32, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.72)`);
  grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);

  sctx.lineCap = 'round';
  sctx.strokeStyle = grad;
  sctx.lineWidth = 4;
  sctx.beginPath();
  sctx.moveTo(8, 3);
  sctx.lineTo(8, 62);
  sctx.stroke();

  if (withTip) {
    sctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`;
    sctx.beginPath();
    sctx.arc(8, 3.2, 3.2, 0, Math.PI * 2);
    sctx.fill();
  }
  return sp;
}

export function initAmbientWeather(): void {
  const container = document.getElementById('lumina-ambient-weather');
  const canvas = document.getElementById('ambient-weather-canvas') as HTMLCanvasElement | null;
  if (!container || !canvas || container.dataset.bound === 'true') return;
  container.dataset.bound = 'true';

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionMql.matches;

  let mode: AmbientWeatherMode = 'off';
  let width = Math.max(320, window.innerWidth);
  let height = Math.max(320, window.innerHeight);
  let dpr = Math.min(window.devicePixelRatio || 1, 1.75);
  let rafId = 0;
  let paletteRafId = 0;
  let clearBufferTimer = 0;
  let lastTs = 0;
  let elapsed = 0;
  let lastLoopSig = '';
  let lastPaletteSig = '';

  let isDark = document.documentElement.classList.contains('dark');
  let primaryCss = 'rgb(148,178,255)';
  let tertiaryCss = 'rgb(212,178,240)';
  let nearSprite: HTMLCanvasElement | null = null;
  let farSprite: HTMLCanvasElement | null = null;

  let streaks: RainStreak[] = [];
  let ripples: RisingRipple[] = [];
  let motes: MistMote[] = [];

  const readPaletteFromCss = (force = false): boolean => {
    const style = getComputedStyle(document.documentElement);
    const darkNow = document.documentElement.classList.contains('dark');
    const rawPrimary = style.getPropertyValue('--md-sys-color-primary').trim();
    const rawTertiary = style.getPropertyValue('--md-sys-color-tertiary').trim();
    const rawInk = style.getPropertyValue('--md-sys-color-on-surface').trim();
    const sig = `${darkNow ? 1 : 0}|${rawPrimary}|${rawTertiary}|${rawInk}`;
    if (!force && sig === lastPaletteSig && nearSprite && farSprite) return false;
    lastPaletteSig = sig;
    isDark = darkNow;

    const fallbackInk: [number, number, number] = isDark ? [232, 234, 246] : [38, 44, 62];
    const fallbackPrimary: [number, number, number] = isDark ? [168, 196, 255] : [48, 86, 176];
    const fallbackTertiary: [number, number, number] = isDark ? [222, 184, 242] : [118, 76, 146];
    const primaryRgb = parseCssColorToRgb(rawPrimary, fallbackPrimary);
    const tertiaryRgb = parseCssColorToRgb(rawTertiary, fallbackTertiary);
    const inkRgb = parseCssColorToRgb(rawInk, fallbackInk);

    primaryCss = rgbCss(primaryRgb);
    tertiaryCss = rgbCss(tertiaryRgb);

    const rainBaseRgb = mixRgb(inkRgb, primaryRgb, isDark ? 0.56 : 0.68);
    const rainBrightRgb = mixRgb(rainBaseRgb, tertiaryRgb, 0.28);
    farSprite = buildStreakSprite(rainBaseRgb, false);
    nearSprite = buildStreakSprite(rainBrightRgb, true);
    return true;
  };

  const readStoredMode = (): AmbientWeatherMode => {
    if (document.documentElement.dataset.ambient === 'reverse-storm') {
      return 'reverse-storm';
    }
    try {
      const raw = localStorage.getItem('lumina_m3e_prefs_v3');
      if (raw) {
        const parsed = JSON.parse(raw) as { ambientWeather?: unknown };
        if (parsed?.ambientWeather === 'reverse-storm') return 'reverse-storm';
      }
    } catch {}
    return 'off';
  };

  const isSuppressedByOverlay = (): boolean => {
    const ds = document.documentElement.dataset;
    return ds.immersive === 'true' || ds.musicFullscreen === 'true';
  };

  const cancelPendingBufferRelease = () => {
    if (clearBufferTimer) {
      window.clearTimeout(clearBufferTimer);
      clearBufferTimer = 0;
    }
  };

  const releaseCanvasBuffer = () => {
    cancelPendingBufferRelease();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  };

  const resizeCanvas = () => {
    if (mode !== 'reverse-storm') return;
    cancelPendingBufferRelease();
    width = Math.max(320, window.innerWidth);
    height = Math.max(320, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const nextW = Math.round(width * dpr);
    const nextH = Math.round(height * dpr);
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const resetStreak = (target: RainStreak, randomY: boolean): RainStreak => {
    const depth = Math.random() < 0.38 ? 1 : 0;
    const len = depth === 1 ? 26 + Math.random() * 32 : 12 + Math.random() * 18;
    const speed = -(depth === 1 ? 390 + Math.random() * 210 : 210 + Math.random() * 130);
    const drift = 26 + Math.random() * 24;
    const norm = Math.hypot(drift, speed) || 1;
    target.x = Math.random() * (width + 120) - 60;
    target.y = randomY ? Math.random() * (height + 80) - 40 : height + Math.random() * 70;
    target.len = len;
    target.speed = speed;
    target.drift = drift;
    target.tx = -drift / norm;
    target.ty = -speed / norm;
    target.width = depth === 1 ? 1.15 + Math.random() * 0.55 : 0.7 + Math.random() * 0.35;
    target.alpha = depth === 1 ? 0.24 + Math.random() * 0.2 : 0.12 + Math.random() * 0.14;
    target.depth = depth;
    return target;
  };

  const resetMote = (target: MistMote, randomY: boolean): MistMote => {
    target.x = Math.random() * width;
    target.y = randomY ? Math.random() * height : height + 16;
    target.r = 1.2 + Math.random() * 1.9;
    target.vy = -(26 + Math.random() * 36);
    target.swayAmp = 10 + Math.random() * 14;
    target.swaySpeed = 0.6 + Math.random() * 1.1;
    target.phase = Math.random() * Math.PI * 2;
    target.alpha = 0.24 + Math.random() * 0.28;
    target.useTertiary = Math.random() < 0.45;
    return target;
  };

  const rebuildParticles = () => {
    streaks = [];
    ripples = [];
    motes = [];
    if (mode !== 'reverse-storm') return;

    const isCompact = width < 768;
    const streakCount = isCompact ? 32 : 62;
    const moteCount = isCompact ? 12 : 22;
    for (let i = 0; i < streakCount; i++) {
      streaks.push(
        resetStreak({ x: 0, y: 0, len: 0, speed: 0, drift: 0, tx: 0, ty: 1, width: 1, alpha: 0.2, depth: 0 }, true)
      );
    }
    for (let i = 0; i < moteCount; i++) {
      motes.push(
        resetMote({ x: 0, y: 0, r: 1.5, vy: -30, swayAmp: 12, swaySpeed: 1, phase: 0, alpha: 0.3, useTertiary: false }, true)
      );
    }
  };

  const drawFrame = (dt: number) => {
    if (canvas.width === 0 || canvas.height === 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);
    if (mode !== 'reverse-storm' || !nearSprite || !farSprite) return;

    if (dt > 0) elapsed += dt;
    const modeAlphaScale = isDark ? 1.0 : 0.78;

    for (let i = 0; i < streaks.length; i++) {
      const s = streaks[i];
      if (dt > 0) {
        s.x += s.drift * dt;
        s.y += s.speed * dt;
        if (s.y < -s.len - 24 || s.x > width + 80) {
          if (s.depth === 1 && ripples.length < 10 && Math.random() < 0.28) {
            ripples.push({
              x: Math.max(24, Math.min(width - 24, s.x)),
              y: height - 18 - Math.random() * Math.min(96, height * 0.14),
              radius: 2,
              maxRadius: 16 + Math.random() * 18,
              alpha: 0.34,
            });
          }
          resetStreak(s, false);
          continue;
        }
      }

      const sprite = s.depth === 1 ? nearSprite : farSprite;
      const drawW = s.width * 3.8;
      ctx.globalAlpha = Math.min(0.82, s.alpha * modeAlphaScale);
      ctx.setTransform(dpr * s.ty, -dpr * s.tx, dpr * s.tx, dpr * s.ty, s.x * dpr, s.y * dpr);
      ctx.drawImage(sprite, -drawW * 0.5, -drawW * 0.12, drawW, s.len);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (ripples.length > 0) {
      ctx.strokeStyle = primaryCss;
      ctx.lineWidth = 1;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        if (dt > 0) {
          r.radius += dt * 34;
          r.y -= dt * 12;
          r.alpha = Math.max(0, 0.32 * (1 - r.radius / r.maxRadius));
          if (r.radius >= r.maxRadius || r.alpha <= 0.01) {
            ripples.splice(i, 1);
            continue;
          }
        }
        ctx.globalAlpha = r.alpha * modeAlphaScale;
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, r.radius, r.radius * 0.34, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      if (dt > 0) {
        m.y += m.vy * dt;
        if (m.y < -16) {
          resetMote(m, false);
          continue;
        }
      }
      const drawX = m.x + Math.sin(elapsed * m.swaySpeed + m.phase) * m.swayAmp;
      const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 2.1 + m.phase);
      ctx.fillStyle = m.useTertiary ? tertiaryCss : primaryCss;
      ctx.globalAlpha = m.alpha * twinkle * modeAlphaScale;
      ctx.beginPath();
      ctx.arc(drawX, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
  };

  const stopLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const tick = (ts: number) => {
    if (mode !== 'reverse-storm' || document.hidden || isSuppressedByOverlay()) {
      rafId = 0;
      return;
    }
    const dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts;
    drawFrame(dt);
    rafId = requestAnimationFrame(tick);
  };

  const syncLoopState = (force = false) => {
    const hidden = document.hidden;
    const suppressed = isSuppressedByOverlay();
    const sig = `${mode}|${hidden ? 1 : 0}|${suppressed ? 1 : 0}|${reducedMotion ? 1 : 0}`;
    if (!force && sig === lastLoopSig) return;
    lastLoopSig = sig;

    stopLoop();
    if (mode !== 'reverse-storm') {
      cancelPendingBufferRelease();
      if (canvas.width > 0 || canvas.height > 0) {
        clearBufferTimer = window.setTimeout(() => {
          clearBufferTimer = 0;
          if (mode !== 'reverse-storm') {
            releaseCanvasBuffer();
            streaks = [];
            ripples = [];
            motes = [];
          }
        }, 380);
      }
      return;
    }

    cancelPendingBufferRelease();
    if (hidden || suppressed) {
      return;
    }

    resizeCanvas();
    if (streaks.length === 0) rebuildParticles();
    readPaletteFromCss();
    if (reducedMotion) {
      drawFrame(0);
      return;
    }
    lastTs = 0;
    rafId = requestAnimationFrame(tick);
  };

  const schedulePaletteSync = () => {
    if (mode !== 'reverse-storm' || paletteRafId) return;
    paletteRafId = requestAnimationFrame(() => {
      paletteRafId = 0;
      const paletteChanged = readPaletteFromCss();
      if (paletteChanged && reducedMotion && mode === 'reverse-storm' && !document.hidden && !isSuppressedByOverlay()) {
        drawFrame(0);
      }
    });
  };

  const setMode = (nextMode: AmbientWeatherMode) => {
    const normalized: AmbientWeatherMode = nextMode === 'reverse-storm' ? 'reverse-storm' : 'off';
    const changed = normalized !== mode;
    mode = normalized;
    container.dataset.mode = mode;
    if (changed && mode === 'reverse-storm') {
      resizeCanvas();
      rebuildParticles();
    }
    syncLoopState(changed);
  };

  window.addEventListener('lumina:prefs-changed', (ev) => {
    const detail = (ev as CustomEvent<{ prefs?: { ambientWeather?: unknown } }>).detail;
    if (detail?.prefs && 'ambientWeather' in detail.prefs) {
      const nextMode: AmbientWeatherMode =
        detail.prefs.ambientWeather === 'reverse-storm' ? 'reverse-storm' : 'off';
      if (nextMode !== mode) setMode(nextMode);
    }
    schedulePaletteSync();
  });

  document.addEventListener('visibilitychange', () => {
    syncLoopState();
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    if (mode !== 'reverse-storm') return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (mode !== 'reverse-storm') return;
      resizeCanvas();
      rebuildParticles();
      if (reducedMotion) drawFrame(0);
    }, 140);
  });

  reducedMotionMql.addEventListener('change', (e) => {
    reducedMotion = e.matches;
    syncLoopState();
  });

  const mo = new MutationObserver((mutations) => {
    let needsLoopCheck = false;
    let needsPalette = false;
    for (const m of mutations) {
      if (m.attributeName === 'data-ambient') {
        const domMode: AmbientWeatherMode =
          document.documentElement.dataset.ambient === 'reverse-storm' ? 'reverse-storm' : 'off';
        if (domMode !== mode) setMode(domMode);
      } else if (m.attributeName === 'data-immersive' || m.attributeName === 'data-music-fullscreen') {
        needsLoopCheck = true;
      } else if (m.attributeName === 'style' || m.attributeName === 'class') {
        needsPalette = true;
      }
    }
    if (needsLoopCheck) syncLoopState();
    if (needsPalette) schedulePaletteSync();
  });
  mo.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-immersive', 'data-music-fullscreen', 'data-ambient', 'class', 'style'],
  });

  canvas.width = 0;
  canvas.height = 0;
  setMode(readStoredMode());
}
