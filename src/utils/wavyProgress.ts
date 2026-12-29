/**
 * Pure-GPU Zero-Jitter Android 16 / M3 Expressive SquigglyProgress Controller.
 * - Steady playback NEVER mutates `<path d>`: analytical cubic-Bézier wave is
 *   rasterized once and scrolled on the GPU via `translate3d` inside a GPU `clip-path`.
 * - `<path d>` only morphs during the ~400ms Play/Pause amplitude transition.
 */
export interface WavyProgressController {
  setPlaying: (playing: boolean) => void;
  setActive: (visible: boolean) => void;
  syncProgress: (ratio: number, duration: number, isPlaying: boolean) => void;
  destroy: () => void;
}

export interface WavyProgressOptions {
  trackEl: HTMLElement;
  svgEl: SVGSVGElement | null;
  pathEl: SVGPathElement | null;
  curTimeEl?: HTMLElement | null;
  getAudio: () => HTMLAudioElement;
  onSeekCommit: (seconds: number) => void;
  maxAmp?: number;
  flowSpeed?: number;
  waveWidth?: number;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function mountWavyProgress(opts: WavyProgressOptions): WavyProgressController {
  const {
    trackEl,
    svgEl,
    pathEl,
    curTimeEl,
    getAudio,
    onSeekCommit,
    maxAmp = 3.4,
    flowSpeed = 20,
    waveWidth = 648,
  } = opts;

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wavelength = 24;

  let amp = 0;
  let targetAmp = 0;
  let speed = 0;
  let targetSpeed = 0;
  let phasePx = 0;
  let lastRenderedAmp = -1;

  let isPlaying = false;
  let isActive = false;
  let dragging = false;
  let rafId = 0;
  let activeRafId = 0;
  let lastTs = 0;
  let smoothRatio = 0;
  let pendingSeekRatio: number | null = null;
  let destroyed = false;

  const syncGeometry = () => {
    if (!pathEl) return;
    if (Math.abs(amp - lastRenderedAmp) < 0.006) return;
    lastRenderedAmp = amp;

    const cy = 8;
    if (amp < 0.03) {
      pathEl.setAttribute('d', `M 0 ${cy} L ${waveWidth} ${cy}`);
      return;
    }
    const half = wavelength * 0.5;
    const c1 = half * 0.3642;
    const c2 = half * 0.6358;
    let x = 0;
    let dir = -1;
    const parts: string[] = [`M 0 ${(cy + dir * amp).toFixed(2)}`];
    while (x < waveWidth) {
      const nextX = x + half;
      const y0 = cy + dir * amp;
      const y1 = cy - dir * amp;
      parts.push(
        `C ${(x + c1).toFixed(2)} ${y0.toFixed(2)}, ${(x + c2).toFixed(2)} ${y1.toFixed(2)}, ${nextX.toFixed(2)} ${y1.toFixed(2)}`
      );
      x = nextX;
      dir = -dir;
    }
    pathEl.setAttribute('d', parts.join(' '));
  };

  const syncTransform = () => {
    if (!svgEl) return;
    const shift = ((phasePx % wavelength) + wavelength) % wavelength;
    svgEl.style.transform = `translate3d(${shift.toFixed(3)}px, 0, 0)`;
  };

  const renderWave = () => {
    syncGeometry();
    syncTransform();
  };

  const needsLoop = () => {
    if (destroyed || !isActive) return false;
    return (
      isPlaying ||
      Math.abs(amp - targetAmp) > 0.015 ||
      Math.abs(speed - targetSpeed) > 0.08
    );
  };

  const runFrame = (ts: number) => {
    rafId = 0;
    if (destroyed) return;
    const dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 1 / 60;
    lastTs = ts;

    const audio = getAudio();
    if (isPlaying && !dragging && Number.isFinite(audio.duration) && audio.duration > 0) {
      const audioRatio = Math.max(0, Math.min(1, (audio.currentTime || 0) / audio.duration));
      if (Math.abs(audioRatio - smoothRatio) > 0.025 || audioRatio < smoothRatio - 0.01) {
        smoothRatio = audioRatio;
      } else {
        const predicted = Math.min(1, smoothRatio + dt / audio.duration);
        smoothRatio = predicted + (audioRatio - predicted) * Math.min(1, dt * 8);
      }
      trackEl.style.setProperty('--p', smoothRatio.toFixed(6));
    }

    const ampK = targetAmp > amp ? 5.8 : 5.2;
    const speedK = targetSpeed > speed ? 5.2 : 4.2;
    amp += (targetAmp - amp) * (1 - Math.exp(-dt * ampK));
    speed += (targetSpeed - speed) * (1 - Math.exp(-dt * speedK));
    if (Math.abs(amp - targetAmp) < 0.01) amp = targetAmp;
    if (Math.abs(speed - targetSpeed) < 0.04) speed = targetSpeed;
    if (speed > 0.02) {
      phasePx = (phasePx + speed * dt) % wavelength;
    }
    renderWave();

    if (needsLoop()) {
      rafId = requestAnimationFrame(runFrame);
    } else {
      lastTs = 0;
    }
  };

  const ensureLoop = () => {
    renderWave();
    if (!rafId && needsLoop()) {
      lastTs = 0;
      rafId = requestAnimationFrame(runFrame);
    }
  };

  const previewSeek = (clientX: number, commit: boolean) => {
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 4) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - 2) / (rect.width - 4)));
    pendingSeekRatio = ratio;
    smoothRatio = ratio;
    trackEl.style.setProperty('--p', ratio.toFixed(6));
    trackEl.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    const audio = getAudio();
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      if (curTimeEl) curTimeEl.textContent = formatSec(ratio * audio.duration);
      if (commit) onSeekCommit(ratio * audio.duration);
    }
  };

  const ac = new AbortController();
  const { signal } = ac;

  trackEl.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      dragging = true;
      trackEl.classList.add('is-dragging');
      try {
        trackEl.setPointerCapture(e.pointerId);
      } catch {}
      previewSeek(e.clientX, false);
    },
    { signal }
  );

  trackEl.addEventListener(
    'pointermove',
    (e) => {
      if (!dragging) return;
      previewSeek(e.clientX, false);
    },
    { signal }
  );

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    trackEl.classList.remove('is-dragging');
    const audio = getAudio();
    if (pendingSeekRatio !== null && Number.isFinite(audio.duration) && audio.duration > 0) {
      onSeekCommit(pendingSeekRatio * audio.duration);
    }
    pendingSeekRatio = null;
  };

  trackEl.addEventListener('pointerup', endDrag, { signal });
  trackEl.addEventListener('pointercancel', endDrag, { signal });

  // Keyboard accessibility (WAI-ARIA Slider Pattern: Left/Right +-5s, PageUp/Down +-15s, Home/End)
  if (!trackEl.hasAttribute('tabindex')) {
    trackEl.setAttribute('tabindex', '0');
  }
  trackEl.addEventListener(
    'keydown',
    (e) => {
      const audio = getAudio();
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (!dur) return;
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : smoothRatio * dur;
      let nextSec: number | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        nextSec = Math.min(dur, cur + 5);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        nextSec = Math.max(0, cur - 5);
      } else if (e.key === 'PageUp') {
        nextSec = Math.min(dur, cur + 15);
      } else if (e.key === 'PageDown') {
        nextSec = Math.max(0, cur - 15);
      } else if (e.key === 'Home') {
        nextSec = 0;
      } else if (e.key === 'End') {
        nextSec = dur;
      }
      if (nextSec !== null) {
        e.preventDefault();
        const nextRatio = Math.max(0, Math.min(1, nextSec / dur));
        smoothRatio = nextRatio;
        trackEl.style.setProperty('--p', nextRatio.toFixed(6));
        trackEl.setAttribute('aria-valuenow', String(Math.round(nextRatio * 100)));
        if (curTimeEl) curTimeEl.textContent = formatSec(nextSec);
        onSeekCommit(nextSec);
      }
    },
    { signal }
  );

  renderWave();

  return {
    setPlaying(playing: boolean) {
      isPlaying = playing;
      const reduced = prefersReducedMotion.matches;
      targetAmp = playing ? maxAmp : 0;
      targetSpeed = playing && !reduced ? flowSpeed : 0;
      trackEl.dataset.wavy = playing ? 'true' : 'false';
      trackEl.dataset.flowing = playing && !reduced ? 'true' : 'false';
      ensureLoop();
    },
    setActive(visible: boolean) {
      isActive = visible;
      if (activeRafId) {
        cancelAnimationFrame(activeRafId);
        activeRafId = 0;
      }
      if (visible) {
        activeRafId = requestAnimationFrame(() => {
          activeRafId = 0;
          ensureLoop();
        });
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        lastTs = 0;
      }
    },
    syncProgress(ratio: number, _duration: number, playing: boolean) {
      if (dragging) return;
      const clamped = Math.max(0, Math.min(1, ratio));
      if (!playing || !isActive || Math.abs(clamped - smoothRatio) > 0.025) {
        smoothRatio = clamped;
        trackEl.style.setProperty('--p', smoothRatio.toFixed(6));
      }
      trackEl.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
    },
    destroy() {
      destroyed = true;
      ac.abort();
      if (activeRafId) {
        cancelAnimationFrame(activeRafId);
        activeRafId = 0;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}

export function bindStraightVolumeDrag(
  wrapEl: HTMLElement,
  rangeInput: HTMLInputElement | null,
  onVolumeChange: (ratio: number, persist: boolean) => void,
  signal?: AbortSignal,
  labelEl?: HTMLElement | null
): void {
  let dragging = false;
  let lastVal = Number(rangeInput?.value ?? 65) / 100;

  const paintImmediate = (ratio: number) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    wrapEl.style.setProperty('--p', clamped.toFixed(6));
    const pct = Math.round(clamped * 100);
    if (rangeInput) {
      rangeInput.value = String(pct);
    }
    if (labelEl) {
      labelEl.textContent = `${pct}%`;
    }
  };

  rangeInput?.addEventListener(
    'input',
    () => {
      if (dragging) return;
      const ratio = Math.max(0, Math.min(1, Number(rangeInput.value) / 100));
      lastVal = ratio;
      paintImmediate(ratio);
      onVolumeChange(ratio, true);
    },
    { signal }
  );

  const updateFromX = (clientX: number, persist: boolean) => {
    const rect = wrapEl.getBoundingClientRect();
    if (rect.width <= 4) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - 2) / (rect.width - 4)));
    lastVal = ratio;
    paintImmediate(ratio);
    onVolumeChange(ratio, persist);
  };

  wrapEl.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      dragging = true;
      wrapEl.classList.add('is-dragging');
      try {
        wrapEl.setPointerCapture(e.pointerId);
      } catch {}
      updateFromX(e.clientX, false);
    },
    { signal }
  );

  wrapEl.addEventListener(
    'pointermove',
    (e) => {
      if (!dragging) return;
      updateFromX(e.clientX, false);
    },
    { signal }
  );

  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    wrapEl.classList.remove('is-dragging');
    try {
      if (wrapEl.hasPointerCapture?.(e.pointerId)) {
        wrapEl.releasePointerCapture(e.pointerId);
      }
    } catch {}
    paintImmediate(lastVal);
    onVolumeChange(lastVal, true);
  };

  wrapEl.addEventListener('pointerup', endDrag, { signal });
  wrapEl.addEventListener('pointercancel', endDrag, { signal });

  // Fine-grained mouse wheel volume adjustment while hovering the slider
  wrapEl.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const cur = parseFloat(wrapEl.style.getPropertyValue('--p'));
      const base = Number.isFinite(cur) ? cur : lastVal;
      const delta = e.deltaY < 0 ? 0.02 : -0.02;
      const next = Math.max(0, Math.min(1, base + delta));
      lastVal = next;
      paintImmediate(next);
      onVolumeChange(next, true);
    },
    { passive: false, signal }
  );
}
