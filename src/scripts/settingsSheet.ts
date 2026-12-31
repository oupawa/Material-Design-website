import { createFocusTrapController } from '../utils/focusTrap';
import { applyLanguage, initExpressiveButtonGroups, loadPrefs } from './themeRuntime';

export function setupSettingsSheet() {
  const backdrop = document.getElementById('settings-sheet-backdrop');
  if (!backdrop || backdrop.dataset.bound === 'true') return;
  backdrop.dataset.bound = 'true';
  applyLanguage(loadPrefs().lang, backdrop);
  initExpressiveButtonGroups(backdrop);

  const ac = new AbortController();
  const { signal } = ac;

  const advThemeSummary = document.getElementById('adv-theme-summary');
  const bgSourceSummary = document.getElementById('bg-source-summary');
  const bgTuneSummary = document.getElementById('bg-tune-summary');
  const settingsBody = backdrop.querySelector<HTMLElement>('.settings-sheet-body');

  const setDisclosureOpen = (el: HTMLElement, open: boolean) => {
    el.dataset.open = open ? 'true' : 'false';
    const trigger = el.querySelector<HTMLButtonElement>(':scope > .m3e-disclosure-summary');
    const panel = el.querySelector<HTMLElement>(':scope > .m3e-disclosure-panel');
    trigger?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (panel) {
      if (open) {
        panel.removeAttribute('inert');
      } else {
        panel.setAttribute('inert', '');
      }
    }
  };

  backdrop.querySelectorAll<HTMLElement>('.m3e-disclosure').forEach((disclosure) => {
    const trigger = disclosure.querySelector<HTMLButtonElement>(':scope > .m3e-disclosure-summary');
    if (!trigger) return;
    trigger.addEventListener(
      'click',
      () => {
        const willOpen = disclosure.dataset.open !== 'true';
        setDisclosureOpen(disclosure, willOpen);
      },
      { signal }
    );
  });

  const switchSettingsTab = (tabName: 'theme' | 'wallpaper' | 'layout') => {
    document.querySelectorAll<HTMLButtonElement>('#settings-sheet-tabs [data-settings-tab]').forEach((btn) => {
      const active = btn.dataset.settingsTab === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll<HTMLElement>('[data-settings-panel]').forEach((pane) => {
      pane.classList.toggle('hidden', pane.dataset.settingsPanel !== tabName);
    });
    if (settingsBody) settingsBody.scrollTop = 0;
    if (tabName === 'layout') {
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'auto-probe' } }));
    }
  };

  const settingsTabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#settings-sheet-tabs [data-settings-tab]')
  );
  settingsTabButtons.forEach((btn, idx) => {
    btn.addEventListener(
      'click',
      () => {
        const target = (btn.dataset.settingsTab || 'theme') as 'theme' | 'wallpaper' | 'layout';
        switchSettingsTab(target);
      },
      { signal }
    );
    btn.addEventListener(
      'keydown',
      (e) => {
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % settingsTabButtons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + settingsTabButtons.length) % settingsTabButtons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = settingsTabButtons.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          const nextBtn = settingsTabButtons[nextIdx];
          nextBtn.focus();
          switchSettingsTab((nextBtn.dataset.settingsTab || 'theme') as 'theme' | 'wallpaper' | 'layout');
        }
      },
      { signal }
    );
  });

  const closeBtn = document.getElementById('close-settings-btn');
  const resetBtn = document.getElementById('reset-settings-btn');
  const hueSlider = document.getElementById('m3-hue-slider') as HTMLInputElement | null;
  const hueLabel = document.getElementById('hue-degree-label');
  const rondSlider = document.getElementById('m3-rond-slider') as HTMLInputElement | null;
  const rondLabel = document.getElementById('rond-value-label');
  const seedBadge = document.getElementById('seed-color-badge');
  const toggleWpAutoColorBtn = document.getElementById('toggle-wp-auto-color-btn');
  const wpAutoColorLabel = document.getElementById('wp-auto-color-label');
  const extractWpColorNowBtn = document.getElementById('extract-wp-color-now-btn') as HTMLButtonElement | null;
  const bgUrlInput = document.getElementById('custom-bg-url-input') as HTMLInputElement | null;
  const applyBgUrlBtn = document.getElementById('apply-bg-url-btn');
  const bgFileInput = document.getElementById('custom-bg-file-input') as HTMLInputElement | null;
  const useR1999BgBtn = document.getElementById('use-r1999-bg-btn');
  const rerollR1999BgBtn = document.getElementById('reroll-r1999-bg-btn');
  const useRandomBgBtn = document.getElementById('use-random-bg-btn');
  const randomBgBtnLabel = document.getElementById('random-bg-btn-label');
  const toggleApiMgrBtn = document.getElementById('toggle-api-mgr-btn');
  const apiMgrPanel = document.getElementById('bg-api-manager-panel');
  const apiListEl = document.getElementById('bg-api-list');
  const apiCountBadge = document.getElementById('bg-api-count-badge');
  const newApiNameInput = document.getElementById('new-api-name') as HTMLInputElement | null;
  const newApiPcInput = document.getElementById('new-api-pc') as HTMLInputElement | null;
  const newApiMobileInput = document.getElementById('new-api-mobile') as HTMLInputElement | null;
  const newApiErrorEl = document.getElementById('new-api-error');
  const addCustomApiBtn = document.getElementById('add-custom-api-btn');
  const lockBgBtn = document.getElementById('lock-bg-btn');
  const lockBgLabel = document.getElementById('lock-bg-label');
  const resetBgBtn = document.getElementById('reset-bg-btn');
  const bgStatusHint = document.getElementById('bg-status-hint');
  const bgDimSlider = document.getElementById('bg-dim-slider') as HTMLInputElement | null;
  const bgDimLabel = document.getElementById('bg-dim-label');
  const bgBlurSlider = document.getElementById('bg-blur-slider') as HTMLInputElement | null;
  const bgBlurLabel = document.getElementById('bg-blur-label');
  const bgPosPad = document.getElementById('bg-position-pad');
  const bgPosPreviewImg = document.getElementById('bg-pos-preview-img') as HTMLImageElement | null;
  const bgPosDot = document.getElementById('bg-pos-dot');
  const bgPosPill = document.getElementById('bg-pos-pill');
  const bgPosXSlider = document.getElementById('bg-pos-x-slider') as HTMLInputElement | null;
  const bgPosXLabel = document.getElementById('bg-pos-x-label');
  const bgPosYSlider = document.getElementById('bg-pos-y-slider') as HTMLInputElement | null;
  const bgPosYLabel = document.getElementById('bg-pos-y-label');
  const mascotSettingsSection = document.getElementById('mascot-settings-section');
  const mascotScaleSlider = document.getElementById('mascot-scale-slider') as HTMLInputElement | null;
  const mascotScaleLabel = document.getElementById('mascot-scale-label');
  const resetMascotScaleBtn = document.getElementById('reset-mascot-scale-btn');
  const mascotPosLabel = document.getElementById('mascot-pos-label');
  const resetMascotPosBtn = document.getElementById('reset-mascot-pos-btn');
  const mascotMoveModeBtn = document.getElementById('mascot-move-mode-btn');
  const mascotMoveModeLabel = document.getElementById('mascot-move-mode-label');
  const mascotStatusBadge = document.getElementById('settings-mascot-status');
  const mascotPowerGroup = document.getElementById('settings-mascot-power-group');
  const mascotExpWrap = document.getElementById('settings-mascot-exp-wrap');
  const mascotExpList = document.getElementById('settings-mascot-exp-list');
  const mascotGestureWrap = document.getElementById('settings-mascot-gesture-wrap');
  const mascotSaluteBtn = document.getElementById('mascot-salute-btn');
  const mascotPeaceSaluteBtn = document.getElementById('mascot-peace-salute-btn');
  const mascotZipInput = document.getElementById('settings-mascot-zip-input') as HTMLInputElement | null;
  const toggleMascotSceneReactBtn = document.getElementById('toggle-mascot-scene-react-btn');
  const toggleAutoFocusBtn = document.getElementById('toggle-auto-focus-btn');
  const autoFocusLabel = document.getElementById('auto-focus-label');
  const resetBgPosBtn = document.getElementById('reset-bg-pos-btn');
  const profileBgSection = document.getElementById('profile-bg-section');
  const profileBgStatus = document.getElementById('profile-bg-status');
  const profileBgUrlInput = document.getElementById('profile-bg-url-input') as HTMLInputElement | null;
  const applyProfileBgUrlBtn = document.getElementById('apply-profile-bg-url-btn');
  const profileBgFileInput = document.getElementById('profile-bg-file-input') as HTMLInputElement | null;
  const resetProfileBgBtn = document.getElementById('reset-profile-bg-btn');
  const profileBgPosYSlider = document.getElementById('profile-bg-pos-y-slider') as HTMLInputElement | null;
  const profileBgPosYLabel = document.getElementById('profile-bg-pos-y-label');

  const getApi = () => (window as unknown as Record<string, any>).__LUMINA__;

  const escHtml = (str: string): string =>
    str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  let lastApiMgrSignature = '';

  const renderApiManagerList = () => {
    const api = getApi();
    if (!api || !apiListEl) return;
    const prefs = api.loadPrefs();
    const sources = (api.getRandomWallpaperApis?.() || []) as Array<{
      id: string;
      name: string;
      description: string;
      pc: string;
      mobile: string;
      builtin?: boolean;
    }>;
    const activeSource = api.getActiveRandomWallpaperApi?.(prefs.wallpaperRandomSource);
    const isRandomActive = prefs.wallpaperImage === '__random__';

    const sig = `${activeSource?.id || ''}|${isRandomActive ? 1 : 0}|${sources.map((s) => `${s.id}:${s.name}:${s.pc}:${s.mobile}`).join(';')}`;
    if (sig === lastApiMgrSignature) return;
    lastApiMgrSignature = sig;

    if (apiCountBadge) apiCountBadge.textContent = `${sources.length} 个源`;
    if (randomBgBtnLabel && activeSource) {
      randomBgBtnLabel.textContent = isRandomActive
        ? `外部 API · ${activeSource.name}`
        : `外部 API（未启用 · ${activeSource.name}）`;
    }

    apiListEl.innerHTML = sources
      .map((src) => {
        const isSelected = activeSource?.id === src.id;
        const badgeText = isSelected && isRandomActive ? '使用中' : isSelected ? '已选中' : src.builtin ? '内置' : '自定义';
        const badgeCls = isSelected
          ? 'bg-primary text-on-primary'
          : 'bg-surface-container-highest text-on-surface-variant';
        const cardCls = isSelected
          ? 'border-primary bg-secondary-container/60'
          : 'border-outline-variant/60 bg-surface-container hover:bg-surface-container-high';
        const shortPc = src.pc.replace(/^https?:\/\//i, '');
        const shortMob = src.mobile !== src.pc ? ` · 移动: ${src.mobile.replace(/^https?:\/\//i, '')}` : '';

        return `
          <div class="flex items-center gap-1.5 rounded-xl border px-2.5 py-2 transition-colors ${cardCls}">
            <button
              type="button"
              data-select-api-id="${escHtml(src.id)}"
              class="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div class="flex items-center gap-1.5">
                <span class="truncate text-xs font-bold text-on-surface">${escHtml(src.name)}</span>
                <span class="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold ${badgeCls}">${badgeText}</span>
              </div>
              <div class="mt-0.5 truncate font-mono text-[10px] text-on-surface-variant">${escHtml(shortPc + shortMob)}</div>
            </button>
            ${
              src.builtin
                ? ''
                : `<button
                    type="button"
                    data-remove-api-id="${escHtml(src.id)}"
                    class="shrink-0 rounded-lg px-1.5 py-1 text-[11px] font-bold text-error cursor-pointer hover:bg-error-container"
                    title="删除该自定义 API"
                  >删除</button>`
            }
          </div>
        `;
      })
      .join('');
  };

  const syncM3Slider = (input: HTMLInputElement | null) => {
    if (!input) return;
    const wrapper = input.closest<HTMLElement>('[data-m3e-slider]');
    if (!wrapper || wrapper.classList.contains('is-dragging')) return;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const val = Number(input.value || 0);
    const ratio = Math.max(0, Math.min(1, (val - min) / Math.max(1e-6, max - min)));
    wrapper.style.setProperty('--p', String(ratio));
  };

  /**
   * Silky 120Hz continuous pointer-capture binding for M3 Expressive sliders:
   * - Updates visual `--p` directly at 1:1 sub-pixel pointer precision (zero discrete step stutter)
   * - Coalesces live visual preview into at most 1 rAF per frame with zero localStorage / DOM thrashing
   * - Commits final value cleanly on release & still supports keyboard / programmatic `input` events
   */
  const bindSmoothM3Slider = (
    input: HTMLInputElement | null,
    onPreview: (value: number) => void,
    onCommit: (value: number) => void
  ) => {
    if (!input) return;
    const wrapper = input.closest<HTMLElement>('[data-m3e-slider]');
    if (!wrapper) return;

    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const span = Math.max(1e-6, max - min);
    let dragging = false;
    let pendingVal: number | null = null;
    let rafId = 0;
    let lastAppliedVal = Number(input.value || min);

    const flushPreview = () => {
      rafId = 0;
      if (pendingVal === null) return;
      const val = pendingVal;
      pendingVal = null;
      if (val !== lastAppliedVal) {
        lastAppliedVal = val;
        onPreview(val);
      }
    };

    const applyPointerX = (clientX: number) => {
      const rect = wrapper.getBoundingClientRect();
      if (rect.width <= 4) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left - 2) / (rect.width - 4)));
      wrapper.style.setProperty('--p', String(ratio));
      const val = Math.round(min + ratio * span);
      input.value = String(val);
      pendingVal = val;
      if (!rafId) {
        rafId = requestAnimationFrame(flushPreview);
      }
    };

    wrapper.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        dragging = true;
        lastAppliedVal = Number(input.value || min);
        wrapper.classList.add('is-dragging');
        try {
          wrapper.setPointerCapture(e.pointerId);
        } catch {}
        applyPointerX(e.clientX);
      },
      { signal }
    );

    wrapper.addEventListener(
      'pointermove',
      (e) => {
        if (!dragging) return;
        applyPointerX(e.clientX);
      },
      { signal }
    );

    const finishDrag = () => {
      if (!dragging) return;
      dragging = false;
      wrapper.classList.remove('is-dragging');
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const finalVal = pendingVal !== null ? pendingVal : Number(input.value || min);
      pendingVal = null;
      input.value = String(finalVal);
      const exactRatio = Math.max(0, Math.min(1, (finalVal - min) / span));
      wrapper.style.setProperty('--p', String(exactRatio));
      onCommit(finalVal);
    };

    wrapper.addEventListener('pointerup', finishDrag, { signal });
    wrapper.addEventListener('pointercancel', finishDrag, { signal });

    // Preserve native keyboard arrows & programmatic input events
    input.addEventListener(
      'input',
      () => {
        if (dragging) return;
        const val = Number(input.value || min);
        const ratio = Math.max(0, Math.min(1, (val - min) / span));
        wrapper.style.setProperty('--p', String(ratio));
        onCommit(val);
      },
      { signal }
    );
  };

  const syncUI = () => {
    const api = getApi();
    if (!api) return;
    const prefs = api.loadPrefs();

    if (hueSlider) {
      hueSlider.value = String(prefs.hue);
      syncM3Slider(hueSlider);
    }
    if (hueLabel) hueLabel.textContent = `${prefs.hue}°`;
    if (rondSlider) {
      rondSlider.value = String(prefs.roundness ?? 30);
      syncM3Slider(rondSlider);
    }
    if (rondLabel) rondLabel.textContent = String(prefs.roundness ?? 30);
    if (seedBadge) seedBadge.textContent = prefs.seedHex.toUpperCase();
    const wpAutoColor = Boolean(prefs.wallpaperAutoColor);
    if (toggleWpAutoColorBtn) {
      toggleWpAutoColorBtn.classList.toggle('active', wpAutoColor);
      toggleWpAutoColorBtn.setAttribute('aria-pressed', wpAutoColor ? 'true' : 'false');
    }
    if (wpAutoColorLabel) {
      wpAutoColorLabel.textContent = wpAutoColor ? '壁纸取色已开启' : '跟随壁纸取色';
    }

    const dimVal = Number.isFinite(prefs.wallpaperDim) ? prefs.wallpaperDim : 50;
    const blurVal = Number.isFinite(prefs.wallpaperBlur) ? prefs.wallpaperBlur : 0;
    const autoFocus = prefs.wallpaperAutoFocus !== false;
    const focalState = api.getAutoFocalState?.();
    const posXVal =
      autoFocus && focalState?.enabled && Number.isFinite(focalState.heroPos?.x)
        ? Math.round(focalState.heroPos.x)
        : Number.isFinite(prefs.wallpaperPosX)
          ? Math.round(prefs.wallpaperPosX)
          : 50;
    const posYVal =
      autoFocus && focalState?.enabled && Number.isFinite(focalState.heroPos?.y)
        ? Math.round(focalState.heroPos.y)
        : Number.isFinite(prefs.wallpaperPosY)
          ? Math.round(prefs.wallpaperPosY)
          : 50;
    if (bgDimSlider) {
      bgDimSlider.value = String(dimVal);
      syncM3Slider(bgDimSlider);
    }
    if (bgDimLabel) bgDimLabel.textContent = `${dimVal}%`;
    if (bgBlurSlider) {
      bgBlurSlider.value = String(blurVal);
      syncM3Slider(bgBlurSlider);
    }
    if (bgBlurLabel) bgBlurLabel.textContent = `${blurVal}px`;
    if (toggleAutoFocusBtn) {
      toggleAutoFocusBtn.classList.toggle('active', autoFocus);
      toggleAutoFocusBtn.setAttribute('aria-pressed', autoFocus ? 'true' : 'false');
    }
    if (autoFocusLabel) {
      autoFocusLabel.textContent = autoFocus ? '智能识别中' : '智能识别';
    }
    if (bgPosXSlider) {
      bgPosXSlider.value = String(posXVal);
      syncM3Slider(bgPosXSlider);
    }
    if (bgPosXLabel) bgPosXLabel.textContent = `${posXVal}%`;
    if (bgPosYSlider) {
      bgPosYSlider.value = String(posYVal);
      syncM3Slider(bgPosYSlider);
    }
    if (bgPosYLabel) bgPosYLabel.textContent = `${posYVal}%`;
    if (bgPosDot) {
      bgPosDot.style.left = `${posXVal}%`;
      bgPosDot.style.top = `${posYVal}%`;
    }
    if (bgPosPill) {
      bgPosPill.textContent = autoFocus
        ? `智能 · X ${posXVal}% · Y ${posYVal}%`
        : `手动 · X ${posXVal}% · Y ${posYVal}%`;
    }
    if (bgPosPreviewImg) {
      bgPosPreviewImg.style.objectPosition = `${posXVal}% ${posYVal}%`;
      const currentUrl = api.getCurrentWallpaperUrl?.() || api.resolveWallpaperUrl?.(prefs.wallpaperImage) || '';
      if (currentUrl && bgPosPreviewImg.getAttribute('src') !== currentUrl) {
        bgPosPreviewImg.src = currentUrl;
      }
    }

    const currentBg = String(prefs.wallpaperImage || '__reverse1999__');
    const isR1999 = currentBg === '__reverse1999__' || !currentBg;
    const isRandom = currentBg === '__random__';
    const isLocked = Boolean(prefs.wallpaperLocked);
    let matchedPreset = false;
    document.querySelectorAll<HTMLElement>('.bg-preset-btn').forEach((btn) => {
      const isMatch = !isLocked && btn.dataset.bgUrl === currentBg;
      if (isMatch) matchedPreset = true;
      btn.classList.toggle('active', isMatch);
    });
    useR1999BgBtn?.classList.toggle('active', isR1999 && !isLocked);
    useR1999BgBtn?.setAttribute('aria-pressed', isR1999 && !isLocked ? 'true' : 'false');
    useRandomBgBtn?.classList.toggle('active', isRandom);
    useRandomBgBtn?.setAttribute('aria-pressed', isRandom ? 'true' : 'false');
    if (lockBgBtn) {
      lockBgBtn.classList.toggle('active', isLocked);
      lockBgBtn.setAttribute('aria-pressed', isLocked ? 'true' : 'false');
      lockBgBtn.querySelector('.lock-icon-open')?.classList.toggle('hidden', isLocked);
      lockBgBtn.querySelector('.lock-icon-closed')?.classList.toggle('hidden', !isLocked);
    }
    if (lockBgLabel) {
      lockBgLabel.textContent = isLocked ? '已锁定' : '锁定';
    }
    if (lockBgBtn) {
      lockBgBtn.title = isLocked ? '已锁定当前图 · 点此解锁恢复 Reverse 1999 随机' : '锁定当前这张图（刷新不更换）';
    }
    if (advThemeSummary) {
      const variantMap: Record<string, string> = {
        tonalSpot: 'Tonal',
        fidelity: 'Fidelity',
        expressive: 'Expressive',
        neutral: 'Neutral',
      };
      const contrastText =
        Number(prefs.contrast) >= 1 ? '高对比' : Number(prefs.contrast) >= 0.5 ? '中等' : '标准';
      const effectiveRond = prefs.font === 'rounded' ? Math.max(85, prefs.roundness) : prefs.roundness;
      advThemeSummary.textContent = `${variantMap[prefs.variant] || 'Tonal'} · ${contrastText} · ROND ${effectiveRond}`;
    }
    if (bgTuneSummary) {
      const posLabel = autoFocus
        ? '智能人脸居中'
        : posXVal === 50 && posYVal === 50
          ? '手动居中'
          : `手动 X ${posXVal}% Y ${posYVal}%`;
      bgTuneSummary.textContent = `遮罩 ${dimVal}% · 模糊 ${blurVal}px · ${posLabel}`;
    }
    if (bgSourceSummary) {
      if (isRandom) {
        const activeSource = api.getActiveRandomWallpaperApi?.(prefs.wallpaperRandomSource);
        bgSourceSummary.textContent = `外部 API · ${activeSource?.name || '随机壁纸'}`;
      } else if (currentBg === '__custom__') {
        bgSourceSummary.textContent = '本地上传图片';
      } else if (!isR1999 && !matchedPreset && !isLocked && currentBg) {
        bgSourceSummary.textContent = '自定义外链';
      } else {
        bgSourceSummary.textContent = '外链 · 上传 · API';
      }
    }
    if (bgUrlInput && document.activeElement !== bgUrlInput) {
      bgUrlInput.value =
        isR1999 || isRandom || isLocked || currentBg === '__custom__' || matchedPreset ? '' : currentBg;
    }
    if (bgStatusHint) {
      const isMob = api.isMobileViewport?.() ?? window.matchMedia('(max-width: 768px)').matches;
      if (isLocked) {
        bgStatusHint.textContent = '已锁定当前壁纸';
      } else if (isR1999) {
        const stats = api.getR1999PoolStats?.();
        const orientCount = isMob ? stats?.portraitCount || 0 : stats?.landscapeCount || 0;
        bgStatusHint.textContent =
          stats?.synced && orientCount > 0
            ? `Reverse 1999 · ${isMob ? '竖屏' : '横屏'} ${orientCount} 张`
            : `Reverse 1999 · ${isMob ? '竖屏' : '横屏'}`;
      } else if (isRandom) {
        const activeSource = api.getActiveRandomWallpaperApi?.(prefs.wallpaperRandomSource);
        bgStatusHint.textContent = `外部 API · ${activeSource?.name || '随机壁纸'}`;
      } else if (currentBg === '__custom__') {
        bgStatusHint.textContent = '本地图片';
      } else if (!matchedPreset && currentBg) {
        bgStatusHint.textContent = '自定义外链';
      } else {
        bgStatusHint.textContent = '预设壁纸';
      }
    }

    renderApiManagerList();

    // Sync Profile Card Header Background UI
    const currentProfileBg = String(prefs.profileBgImage || '');
    const profilePosY = Number.isFinite(prefs.profileBgPosY) ? Math.round(prefs.profileBgPosY) : 50;
    let matchedProfilePreset = false;
    document.querySelectorAll<HTMLElement>('.profile-bg-preset-btn').forEach((btn) => {
      const isMatch = (btn.dataset.profileBgUrl ?? '') === currentProfileBg;
      if (isMatch) matchedProfilePreset = true;
      btn.classList.toggle('active', isMatch);
    });
    if (profileBgUrlInput && document.activeElement !== profileBgUrlInput) {
      profileBgUrlInput.value =
        !currentProfileBg || currentProfileBg === '__custom__' || currentProfileBg === '__wallpaper__' || matchedProfilePreset
          ? ''
          : currentProfileBg;
    }
    if (profileBgStatus) {
      if (!currentProfileBg) {
        profileBgStatus.textContent = '当前：默认莫奈渐变';
      } else if (currentProfileBg === '__wallpaper__') {
        profileBgStatus.textContent = '当前：同步站点背景图';
      } else if (currentProfileBg === '__custom__') {
        profileBgStatus.textContent = '当前：本地自定义图片';
      } else if (matchedProfilePreset) {
        profileBgStatus.textContent = '当前：内置预设图';
      } else {
        profileBgStatus.textContent = '当前：自定义外链图片';
      }
    }
    if (profileBgPosYSlider) {
      profileBgPosYSlider.value = String(profilePosY);
      syncM3Slider(profileBgPosYSlider);
    }
    if (profileBgPosYLabel) profileBgPosYLabel.textContent = `${profilePosY}%`;

    document.querySelectorAll<HTMLElement>('.m3-swatch').forEach((btn) => {
      const isMatch = btn.dataset.seedHex?.toLowerCase() === prefs.seedHex.toLowerCase();
      btn.classList.toggle('active', isMatch);
    });

    const mascotScaleVal = Number.isFinite(prefs.mascotScale) ? Math.round(prefs.mascotScale) : 100;
    if (mascotScaleSlider) {
      mascotScaleSlider.value = String(mascotScaleVal);
      syncM3Slider(mascotScaleSlider);
    }
    if (mascotScaleLabel) mascotScaleLabel.textContent = `${mascotScaleVal}%`;
    if (mascotPosLabel) {
      const hasCustomPos =
        typeof prefs.mascotPosX === 'number' &&
        Number.isFinite(prefs.mascotPosX) &&
        typeof prefs.mascotPosY === 'number' &&
        Number.isFinite(prefs.mascotPosY);
      mascotPosLabel.textContent = hasCustomPos
        ? `${Math.round(prefs.mascotPosX * 100)}%, ${Math.round(prefs.mascotPosY * 100)}%`
        : '默认左下';
    }

    if (toggleMascotSceneReactBtn) {
      const sceneReactOn = prefs.mascotSceneReact !== false;
      toggleMascotSceneReactBtn.classList.toggle('active', sceneReactOn);
      toggleMascotSceneReactBtn.setAttribute('aria-pressed', sceneReactOn ? 'true' : 'false');
    }

    const groups = [
      'mode',
      'variant',
      'contrast',
      'wallpaper',
      'ambientWeather',
      'postLayout',
      'sidebar',
      'font',
      'lang',
      'mascotFraming',
      'mascotSubtitleLang',
    ] as const;
    for (const group of groups) {
      document.querySelectorAll<HTMLElement>(`[data-setting-group="${group}"] [data-value]`).forEach((btn) => {
        const val =
          group === 'mascotFraming'
            ? String(prefs.mascotFraming || 'upper')
            : group === 'mascotSubtitleLang'
              ? String(prefs.mascotSubtitleLang || 'both')
              : group === 'ambientWeather'
                ? String(prefs.ambientWeather || 'off')
                : String(prefs[group]);
        const active = String(btn.dataset.value) === val;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.dataset.selected = active ? 'true' : 'false';
      });
    }

    syncMascotSettingsState();
  };

  const syncMascotSettingsState = () => {
    const state = (window as unknown as Record<
      string,
      {
        isOpen?: boolean;
        hasLoadedModel?: boolean;
        isLoading?: boolean;
        moveMode?: boolean;
        cloudAvailable?: boolean;
        cloudReason?: string;
        expressions?: Array<{ id: string; label: string }>;
        activeExpressionId?: string | null;
      }
    >).__SONETTO_MASCOT_STATE__;

    if (mascotMoveModeLabel) {
      mascotMoveModeLabel.textContent = state?.moveMode ? '完成位置调整' : '自由拖动调整位置';
    }

    if (mascotStatusBadge) {
      mascotStatusBadge.textContent = state?.isLoading
        ? '加载中'
        : state?.hasLoadedModel
          ? state.isOpen
            ? '展示中'
            : '已关闭'
          : state?.isOpen
            ? state?.cloudReason === 'r2_unbound'
              ? '未绑定 R2'
              : '待导入'
            : state?.cloudAvailable
              ? '云端就绪'
              : state?.cloudReason === 'r2_unbound'
                ? '未绑定 R2'
                : '未开启';
    }
    if (mascotPowerGroup) {
      const isOpen = Boolean(state?.isOpen);
      mascotPowerGroup.querySelectorAll<HTMLElement>('[data-mascot-power]').forEach((btn) => {
        const active = (btn.dataset.mascotPower === 'open') === isOpen;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.dataset.selected = active ? 'true' : 'false';
      });
    }

    if (mascotGestureWrap) {
      mascotGestureWrap.classList.toggle('hidden', !Boolean(state?.hasLoadedModel && state?.isOpen));
    }

    const exps = Array.isArray(state?.expressions) ? state.expressions : [];
    if (mascotExpWrap && mascotExpList) {
      const showExps = Boolean(state?.hasLoadedModel && exps.length > 0);
      mascotExpWrap.classList.toggle('hidden', !showExps);
      if (showExps) {
        const activeId = state?.activeExpressionId || null;
        const items = [{ id: '', label: '默认' }, ...exps];
        mascotExpList.innerHTML = items
          .map((it) => {
            const isAct = (it.id || null) === activeId;
            return `<button type="button" data-mascot-exp-id="${escHtml(it.id)}" class="md3-chip h-7 px-2.5 text-[11px] ${isAct ? 'active' : ''}">${escHtml(it.label)}</button>`;
          })
          .join('');
      }
    }
  };

  const sheetFocusTrap = createFocusTrapController(backdrop);

  const openSheet = (e?: Event) => {
    window.dispatchEvent(new CustomEvent('lumina:close-overlays', { detail: { except: 'settings-sheet' } }));
    syncUI();
    getApi()?.lockPageScroll?.('settings-sheet');
    backdrop.dataset.open = 'true';
    backdrop.setAttribute('aria-hidden', 'false');
    sheetFocusTrap.activate(closeBtn);
    window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'auto-probe' } }));
    const detail = (e as CustomEvent<{ section?: string }> | undefined)?.detail;
    if (detail?.section === 'profile-bg' && profileBgSection) {
      switchSettingsTab('wallpaper');
      setDisclosureOpen(profileBgSection, true);
      window.setTimeout(() => {
        profileBgSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 160);
    } else if (detail?.section === 'mascot' && mascotSettingsSection) {
      switchSettingsTab('layout');
      window.setTimeout(() => {
        mascotSettingsSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 160);
    } else if (detail?.section === 'wallpaper-tune') {
      switchSettingsTab('wallpaper');
      const tuneSection = document.getElementById('bg-tune-section');
      if (tuneSection) {
        setDisclosureOpen(tuneSection, true);
        window.setTimeout(() => {
          tuneSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 160);
      }
    }
  };
  const closeSheet = (restoreFocus = true) => {
    if (backdrop.dataset.open !== 'true') return;
    backdrop.dataset.open = 'false';
    backdrop.setAttribute('aria-hidden', 'true');
    sheetFocusTrap.deactivate(restoreFocus);
    getApi()?.unlockPageScroll?.('settings-sheet', 260);
  };

  const syncUIIfOpen = () => {
    if (backdrop.dataset.open === 'true') syncUI();
  };

  window.addEventListener(
    'lumina:close-overlays',
    (e) => {
      const except = (e as CustomEvent<{ except?: string }>)?.detail?.except;
      if (except === 'settings-sheet') return;
      closeSheet(!except);
    },
    { signal }
  );
  window.addEventListener('lumina:prefs-changed', syncUIIfOpen, { signal });
  window.addEventListener('lumina:wallpaper-resolved', syncUIIfOpen, { signal });
  window.addEventListener('lumina:r1999-pool-synced', syncUIIfOpen, { signal });
  window.addEventListener('lumina:focal-updated', syncUIIfOpen, { signal });
  window.addEventListener('lumina:mascot-state', () => {
    if (backdrop.dataset.open === 'true') syncMascotSettingsState();
  }, { signal });

  document.addEventListener(
    'astro:before-swap',
    () => {
      document.documentElement.classList.remove('md3-mascot-resizing', 'md3-focal-dragging');
      sheetFocusTrap.deactivate(false);
      ac.abort();
    },
    { once: true }
  );

  closeBtn?.addEventListener('click', () => closeSheet(true), { signal });
  backdrop.addEventListener(
    'click',
    (e) => {
      if (e.target === backdrop) closeSheet(true);
    },
    { signal }
  );

  toggleWpAutoColorBtn?.addEventListener(
    'click',
    () => {
      const api = getApi();
      if (!api) return;
      const cur = api.loadPrefs();
      const nextAuto = !cur.wallpaperAutoColor;
      api.updatePrefs({ wallpaperAutoColor: nextAuto });
      if (nextAuto) {
        void api.syncWallpaperMonetColor?.(undefined, { forceApply: true, notify: true });
      } else {
        api.showSnackbar?.('已关闭自动壁纸取色');
      }
    },
    { signal }
  );

  extractWpColorNowBtn?.addEventListener(
    'click',
    async () => {
      const api = getApi();
      if (!api) return;
      if (extractWpColorNowBtn) extractWpColorNowBtn.disabled = true;
      try {
        await api.syncWallpaperMonetColor?.(undefined, { forceApply: true, notify: true });
      } finally {
        if (extractWpColorNowBtn) extractWpColorNowBtn.disabled = false;
      }
    },
    { signal }
  );

  document.querySelectorAll<HTMLElement>('.m3-swatch').forEach((btn) => {
    btn.addEventListener(
      'click',
      () => {
        const hex = btn.dataset.seedHex;
        const hue = Number(btn.dataset.seedHue ?? 256);
        if (hex) getApi()?.updatePrefs({ seedHex: hex, hue, wallpaperAutoColor: false });
      },
      { signal }
    );
  });

  bindSmoothM3Slider(
    hueSlider,
    (hue) => {
      const next = getApi()?.previewPrefs({ hue, seedHex: undefined });
      if (hueLabel) hueLabel.textContent = `${hue}°`;
      if (seedBadge && next?.seedHex) seedBadge.textContent = String(next.seedHex).toUpperCase();
    },
    (hue) => {
      getApi()?.updatePrefs({ hue, seedHex: undefined, wallpaperAutoColor: false });
    }
  );

  bindSmoothM3Slider(
    rondSlider,
    (roundness) => {
      const prefs = getApi()?.loadPrefs();
      const effRond = prefs?.font === 'rounded' ? Math.max(85, roundness) : roundness;
      document.documentElement.style.setProperty('--md-font-rond', String(effRond));
      if (rondLabel) rondLabel.textContent = String(roundness);
    },
    (roundness) => {
      getApi()?.updatePrefs({ roundness });
    }
  );

  // Background image presets, URL, local upload, dim & blur controls
  const compressImageToDataUrl = (file: File, maxDim = 1920): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('无效的图片文件'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('浏览器不支持画布压缩'));
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          let dataUrl = canvas.toDataURL('image/webp', 0.84);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.84);
          }
          resolve(dataUrl);
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });

  document.querySelectorAll<HTMLElement>('.bg-preset-btn').forEach((btn) => {
    btn.addEventListener(
      'click',
      () => {
        const url = btn.dataset.bgUrl;
        const api = getApi();
        if (!url || !api) return;
        const cur = api.loadPrefs();
        const nextWp = cur.wallpaper === 'solid' ? 'translucent' : cur.wallpaper;
        api.updatePrefs({ wallpaperImage: url, wallpaperLocked: false, wallpaper: nextWp });
      },
      { signal }
    );
  });

  const applyCustomBgUrl = () => {
    const raw = (bgUrlInput?.value || '').trim();
    const api = getApi();
    if (!api) return;
    if (!raw) {
      api.clearCustomWallpaper();
      return;
    }
    if (!/^(https?:\/\/|\/)/i.test(raw)) {
      if (bgStatusHint) bgStatusHint.textContent = '请输入 http(s):// 或 / 开头的图片地址';
      return;
    }
    const cur = api.loadPrefs();
    const nextWp = cur.wallpaper === 'solid' ? 'translucent' : cur.wallpaper;
    api.updatePrefs({ wallpaperImage: raw, wallpaperLocked: false, wallpaper: nextWp });
  };

  applyBgUrlBtn?.addEventListener('click', applyCustomBgUrl, { signal });
  bgUrlInput?.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCustomBgUrl();
      }
    },
    { signal }
  );

  bgFileInput?.addEventListener(
    'change',
    async () => {
      const file = bgFileInput.files?.[0];
      if (!file) return;
      if (bgStatusHint) bgStatusHint.textContent = '正在压缩并应用本地图片...';
      try {
        const dataUrl = await compressImageToDataUrl(file);
        getApi()?.setCustomWallpaperDataUrl(dataUrl);
      } catch (err) {
        if (bgStatusHint) {
          bgStatusHint.textContent =
            err instanceof Error ? err.message : '图片过大或格式不受支持，请换一张';
        }
      } finally {
        bgFileInput.value = '';
      }
    },
    { signal }
  );

  resetBgBtn?.addEventListener(
    'click',
    () => {
      getApi()?.clearCustomWallpaper();
    },
    { signal }
  );

  useR1999BgBtn?.addEventListener(
    'click',
    () => {
      getApi()?.enableReverse1999Wallpaper(false);
    },
    { signal }
  );

  rerollR1999BgBtn?.addEventListener(
    'click',
    () => {
      getApi()?.enableReverse1999Wallpaper(true);
    },
    { signal }
  );

  useRandomBgBtn?.addEventListener(
    'click',
    () => {
      const api = getApi();
      const cur = api?.loadPrefs();
      // If already in external API mode, clicking rerolls; otherwise turns external API on
      api?.enableRandomWallpaper(cur?.wallpaperImage === '__random__');
    },
    { signal }
  );

  toggleApiMgrBtn?.addEventListener(
    'click',
    () => {
      if (!apiMgrPanel) return;
      const willOpen = apiMgrPanel.dataset.open !== 'true';
      apiMgrPanel.dataset.open = willOpen ? 'true' : 'false';
      if (willOpen) {
        apiMgrPanel.removeAttribute('inert');
        renderApiManagerList();
      } else {
        apiMgrPanel.setAttribute('inert', '');
      }
      toggleApiMgrBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    },
    { signal }
  );

  apiListEl?.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      const removeBtn = target?.closest<HTMLButtonElement>('[data-remove-api-id]');
      if (removeBtn) {
        const id = removeBtn.dataset.removeApiId;
        if (id) {
          getApi()?.removeCustomWallpaperApi(id);
          renderApiManagerList();
        }
        return;
      }
      const selectBtn = target?.closest<HTMLButtonElement>('[data-select-api-id]');
      if (selectBtn) {
        const id = selectBtn.dataset.selectApiId;
        if (id) {
          getApi()?.selectRandomWallpaperApi(id);
        }
      }
    },
    { signal }
  );

  addCustomApiBtn?.addEventListener(
    'click',
    () => {
      const api = getApi();
      if (!api) return;
      newApiErrorEl?.classList.add('hidden');
      try {
        const created = api.addCustomWallpaperApi({
          name: newApiNameInput?.value || '',
          pc: newApiPcInput?.value || '',
          mobile: newApiMobileInput?.value || '',
        });
        if (newApiNameInput) newApiNameInput.value = '';
        if (newApiPcInput) newApiPcInput.value = '';
        if (newApiMobileInput) newApiMobileInput.value = '';
        api.selectRandomWallpaperApi(created.id);
      } catch (err) {
        if (newApiErrorEl) {
          newApiErrorEl.textContent = err instanceof Error ? err.message : '添加失败，请检查地址格式';
          newApiErrorEl.classList.remove('hidden');
        }
      }
    },
    { signal }
  );

  lockBgBtn?.addEventListener(
    'click',
    () => {
      getApi()?.toggleLockCurrentWallpaper();
    },
    { signal }
  );

  bindSmoothM3Slider(
    bgDimSlider,
    (dim) => {
      document.documentElement.style.setProperty('--md-wallpaper-scrim', `${dim}%`);
      if (bgDimLabel) bgDimLabel.textContent = `${dim}%`;
    },
    (wallpaperDim) => {
      getApi()?.updatePrefs({ wallpaperDim });
    }
  );

  bindSmoothM3Slider(
    bgBlurSlider,
    (blur) => {
      document.documentElement.style.setProperty('--md-wallpaper-blur', `${blur}px`);
      if (bgBlurLabel) bgBlurLabel.textContent = `${blur}px`;
    },
    (wallpaperBlur) => {
      getApi()?.updatePrefs({ wallpaperBlur });
    }
  );

  const previewFocalPos = (posX: number, posY: number) => {
    const rootEl = document.documentElement;
    rootEl.classList.add('md3-focal-dragging');
    rootEl.style.removeProperty('--md-hero-pos-x');
    rootEl.style.removeProperty('--md-hero-pos-y');
    rootEl.style.removeProperty('--md-bg-pos-x');
    rootEl.style.removeProperty('--md-bg-pos-y');
    rootEl.style.setProperty('--md-wallpaper-pos-x', `${posX}%`);
    rootEl.style.setProperty('--md-wallpaper-pos-y', `${posY}%`);
    if (bgPosXLabel) bgPosXLabel.textContent = `${posX}%`;
    if (bgPosYLabel) bgPosYLabel.textContent = `${posY}%`;
    if (bgPosDot) {
      bgPosDot.style.left = `${posX}%`;
      bgPosDot.style.top = `${posY}%`;
    }
    if (bgPosPill) bgPosPill.textContent = `手动 · X ${posX}% · Y ${posY}%`;
    if (bgPosPreviewImg) bgPosPreviewImg.style.objectPosition = `${posX}% ${posY}%`;
  };

  bindSmoothM3Slider(
    bgPosXSlider,
    (posX) => {
      const posY = Number(bgPosYSlider?.value ?? 50);
      previewFocalPos(posX, posY);
    },
    (wallpaperPosX) => {
      document.documentElement.classList.remove('md3-focal-dragging');
      const wallpaperPosY = Number(bgPosYSlider?.value ?? 50);
      getApi()?.updatePrefs({ wallpaperPosX, wallpaperPosY, wallpaperAutoFocus: false });
    }
  );

  bindSmoothM3Slider(
    bgPosYSlider,
    (posY) => {
      const posX = Number(bgPosXSlider?.value ?? 50);
      previewFocalPos(posX, posY);
    },
    (wallpaperPosY) => {
      document.documentElement.classList.remove('md3-focal-dragging');
      const wallpaperPosX = Number(bgPosXSlider?.value ?? 50);
      getApi()?.updatePrefs({ wallpaperPosX, wallpaperPosY, wallpaperAutoFocus: false });
    }
  );

  toggleAutoFocusBtn?.addEventListener(
    'click',
    () => {
      const api = getApi();
      if (!api) return;
      const cur = api.loadPrefs();
      const nextAuto = cur.wallpaperAutoFocus === false;
      api.updatePrefs({ wallpaperAutoFocus: nextAuto });
    },
    { signal }
  );

  resetBgPosBtn?.addEventListener(
    'click',
    () => {
      getApi()?.updatePrefs({ wallpaperPosX: 50, wallpaperPosY: 50, wallpaperAutoFocus: true });
    },
    { signal }
  );

  // Interactive pointer drag on focal preview pad (lightweight 120Hz preview, commit on release)
  if (bgPosPad) {
    let draggingPos = false;
    let latestPosX = 50;
    let latestPosY = 50;
    const updatePosFromPointer = (clientX: number, clientY: number) => {
      const rect = bgPosPad.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      latestPosX = Math.round(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)));
      latestPosY = Math.round(Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)));
      previewFocalPos(latestPosX, latestPosY);
      if (bgPosXSlider) {
        bgPosXSlider.value = String(latestPosX);
        syncM3Slider(bgPosXSlider);
      }
      if (bgPosYSlider) {
        bgPosYSlider.value = String(latestPosY);
        syncM3Slider(bgPosYSlider);
      }
    };
    bgPosPad.addEventListener(
      'pointerdown',
      (e) => {
        draggingPos = true;
        try {
          bgPosPad.setPointerCapture(e.pointerId);
        } catch {}
        updatePosFromPointer(e.clientX, e.clientY);
      },
      { signal }
    );
    bgPosPad.addEventListener(
      'pointermove',
      (e) => {
        if (!draggingPos) return;
        updatePosFromPointer(e.clientX, e.clientY);
      },
      { signal }
    );
    const stopDrag = () => {
      if (!draggingPos) return;
      draggingPos = false;
      document.documentElement.classList.remove('md3-focal-dragging');
      getApi()?.updatePrefs({ wallpaperPosX: latestPosX, wallpaperPosY: latestPosY, wallpaperAutoFocus: false });
    };
    bgPosPad.addEventListener('pointerup', stopDrag, { signal });
    bgPosPad.addEventListener('pointercancel', stopDrag, { signal });
  }

  document.querySelectorAll<HTMLElement>('[data-setting-group]').forEach((groupEl) => {
    const key = groupEl.dataset.settingGroup;
    if (!key) return;
    groupEl.querySelectorAll<HTMLElement>('[data-value]').forEach((btn) => {
      btn.addEventListener(
        'click',
        () => {
          const val = btn.dataset.value;
          if (val === undefined) return;
          if (key === 'contrast') {
            getApi()?.updatePrefs({ contrast: Number(val) });
          } else {
            getApi()?.updatePrefs({ [key]: val });
          }
        },
        { signal }
      );
    });
  });

  resetBtn?.addEventListener(
    'click',
    () => {
      getApi()?.resetPrefs();
    },
    { signal }
  );

  // 3D Model Showcase Settings Controls
  bindSmoothM3Slider(
    mascotScaleSlider,
    (scale) => {
      document.documentElement.classList.add('md3-mascot-resizing');
      document.documentElement.style.setProperty('--md-mascot-scale', String(scale / 100));
      if (mascotScaleLabel) mascotScaleLabel.textContent = `${scale}%`;
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'resize', scale } }));
    },
    (mascotScale) => {
      document.documentElement.classList.remove('md3-mascot-resizing');
      getApi()?.updatePrefs({ mascotScale });
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'resize', scale: mascotScale } }));
    }
  );

  resetMascotScaleBtn?.addEventListener(
    'click',
    () => {
      const defScale = Number(resetMascotScaleBtn.dataset.defaultScale || '100') || 100;
      getApi()?.updatePrefs({ mascotScale: defScale });
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'resize', scale: defScale } }));
    },
    { signal }
  );

  resetMascotPosBtn?.addEventListener(
    'click',
    () => {
      getApi()?.updatePrefs({ mascotPosX: null, mascotPosY: null });
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'reset-position' } }));
    },
    { signal }
  );

  mascotMoveModeBtn?.addEventListener(
    'click',
    () => {
      const state = (window as unknown as Record<string, { moveMode?: boolean; isOpen?: boolean; hasLoadedModel?: boolean }>)
        .__SONETTO_MASCOT_STATE__;
      const nextMove = !state?.moveMode;
      if (nextMove && !state?.hasLoadedModel) {
        if (!state?.isOpen) {
          getApi()?.updatePrefs({ mascotAutoShow: true });
          window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'toggle-open', open: true } }));
        }
        getApi()?.showSnackbar?.('请先等待 3D 模型加载完成后再调整位置');
        return;
      }
      if (nextMove && !state?.isOpen) {
        getApi()?.updatePrefs({ mascotAutoShow: true });
        window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'toggle-open', open: true } }));
      }
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'set-move-mode', active: nextMove } }));
      if (nextMove) {
        closeSheet();
      }
    },
    { signal }
  );

  mascotPowerGroup?.querySelectorAll<HTMLButtonElement>('[data-mascot-power]').forEach((btn) => {
    btn.addEventListener(
      'click',
      () => {
        const open = btn.dataset.mascotPower === 'open';
        getApi()?.updatePrefs({ mascotAutoShow: open });
        window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'toggle-open', open } }));
      },
      { signal }
    );
  });

  mascotZipInput?.addEventListener(
    'change',
    () => {
      const file = mascotZipInput.files?.[0];
      if (file) {
        window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'load-zip', file } }));
      }
      mascotZipInput.value = '';
    },
    { signal }
  );

  mascotExpList?.addEventListener(
    'click',
    (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-mascot-exp-id]');
      if (!btn) return;
      const id = btn.dataset.mascotExpId || null;
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'set-expression', id } }));
    },
    { signal }
  );

  mascotSaluteBtn?.addEventListener(
    'click',
    () => {
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'salute' } }));
      closeSheet();
    },
    { signal }
  );

  mascotPeaceSaluteBtn?.addEventListener(
    'click',
    () => {
      window.dispatchEvent(new CustomEvent('lumina:mascot-command', { detail: { action: 'peace-salute' } }));
      closeSheet();
    },
    { signal }
  );

  toggleMascotSceneReactBtn?.addEventListener(
    'click',
    () => {
      const api = getApi();
      if (!api) return;
      const cur = api.loadPrefs();
      const nextVal = cur.mascotSceneReact === false;
      api.updatePrefs({ mascotSceneReact: nextVal });
      api.showSnackbar?.(nextVal ? '已开启场景感知互动' : '已关闭场景感知互动');
    },
    { signal }
  );

  // Profile Card Header Background Controls
  document.querySelectorAll<HTMLElement>('.profile-bg-preset-btn').forEach((btn) => {
    btn.addEventListener(
      'click',
      () => {
        const url = btn.dataset.profileBgUrl ?? '';
        getApi()?.updatePrefs({ profileBgImage: url });
      },
      { signal }
    );
  });

  const applyProfileBgUrl = () => {
    const raw = (profileBgUrlInput?.value || '').trim();
    const api = getApi();
    if (!api) return;
    if (!raw) {
      api.clearCustomProfileBg();
      return;
    }
    if (!/^(https?:\/\/|\/)/i.test(raw)) {
      if (profileBgStatus) profileBgStatus.textContent = '请输入 http(s):// 或 / 开头的图片地址';
      return;
    }
    api.updatePrefs({ profileBgImage: raw });
  };

  applyProfileBgUrlBtn?.addEventListener('click', applyProfileBgUrl, { signal });
  profileBgUrlInput?.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyProfileBgUrl();
      }
    },
    { signal }
  );

  profileBgFileInput?.addEventListener(
    'change',
    async () => {
      const file = profileBgFileInput.files?.[0];
      if (!file) return;
      if (profileBgStatus) profileBgStatus.textContent = '正在压缩并应用本地图片...';
      try {
        const dataUrl = await compressImageToDataUrl(file, 960);
        getApi()?.setCustomProfileBgDataUrl(dataUrl);
      } catch (err) {
        if (profileBgStatus) {
          profileBgStatus.textContent =
            err instanceof Error ? err.message : '图片过大或格式不受支持，请换一张';
        }
      } finally {
        profileBgFileInput.value = '';
      }
    },
    { signal }
  );

  resetProfileBgBtn?.addEventListener(
    'click',
    () => {
      getApi()?.clearCustomProfileBg();
    },
    { signal }
  );

  bindSmoothM3Slider(
    profileBgPosYSlider,
    (posY) => {
      const imgEl = document.getElementById('profile-header-bg-img') as HTMLImageElement | null;
      if (imgEl) imgEl.style.objectPosition = `50% ${posY}%`;
      if (profileBgPosYLabel) profileBgPosYLabel.textContent = `${posY}%`;
    },
    (profileBgPosY) => {
      getApi()?.updatePrefs({ profileBgPosY });
    }
  );

  return openSheet;
}
