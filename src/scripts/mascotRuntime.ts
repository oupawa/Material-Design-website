import { mascotConfig } from '../config/mascotConfig';
import type { MascotExpressionInfo, MascotFraming, MmdMascotEngine } from '../utils/mmdMascotEngine';
import type { MascotDialogueLine, MascotSubtitleLang } from '../data/mascotDialogues';

interface MascotClientConfig {
  statusEndpoint: string;
  localDevModelUrl: string;
  defaultFraming: MascotFraming;
  defaultSubtitleLang: MascotSubtitleLang;
  minScale?: number;
  maxScale?: number;
  defaultScale?: number;
  dialogues: MascotDialogueLine[];
}

interface MascotPublicState {
  isOpen: boolean;
  hasLoadedModel: boolean;
  isLoading: boolean;
  moveMode: boolean;
  cloudAvailable: boolean;
  cloudReason: string;
  expressions: MascotExpressionInfo[];
  activeExpressionId: string | null;
  modelName: string;
}

type MascotCommandDetail =
  | { action: 'load-zip'; file: File }
  | { action: 'auto-probe' }
  | { action: 'toggle-open'; open?: boolean }
  | { action: 'set-expression'; id: string | null }
  | { action: 'set-move-mode'; active?: boolean }
  | { action: 'reset-position' }
  | { action: 'resize'; scale?: number }
  | { action: 'salute' }
  | { action: 'peace-salute' };

interface MascotPrefsSlice {
  mascotAutoShow?: boolean;
  mascotScale?: number;
  mascotFraming?: MascotFraming;
  mascotSubtitleLang?: MascotSubtitleLang;
  mascotPosX?: number | null;
  mascotPosY?: number | null;
  mascotSceneReact?: boolean;
  ambientWeather?: 'off' | 'reverse-storm';
}

export function initMascotWidget() {
  const root = document.getElementById('lumina-mascot-root');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  const cfg: MascotClientConfig = JSON.parse(root.dataset.mascotConfig || '{}');
  const stageShell = document.getElementById('mascot-stage-shell');
  const viewport = document.getElementById('mascot-viewport');
  const halo = document.getElementById('mascot-halo');
  const canvas = document.getElementById('mascot-canvas') as HTMLCanvasElement | null;

  const subtitleCard = document.getElementById('mascot-subtitle-card');
  const subTitleEl = document.getElementById('mascot-sub-title');
  const subZhEl = document.getElementById('mascot-sub-zh');
  const subEnEl = document.getElementById('mascot-sub-en');
  const subCloseBtn = document.getElementById('mascot-sub-close');

  const dragZone = document.getElementById('mascot-drag-zone');
  const dragShield = document.getElementById('mascot-drag-shield');
  const moveBar = document.getElementById('mascot-move-bar');
  const moveResetBtn = document.getElementById('mascot-move-reset-btn');
  const moveDoneBtn = document.getElementById('mascot-move-done-btn');

  const setupPanel = document.getElementById('mascot-setup-panel');
  const setupTitle = document.getElementById('mascot-setup-title');
  const setupMessage = document.getElementById('mascot-setup-message');
  const setupCloseBtn = document.getElementById('mascot-setup-close');
  const dropzone = document.getElementById('mascot-dropzone');
  const zipInput = document.getElementById('mascot-zip-input') as HTMLInputElement | null;
  const retryCloudBtn = document.getElementById('mascot-retry-cloud-btn');
  const openSettingsBtn = document.getElementById('mascot-open-settings-btn');

  const dialogues: MascotDialogueLine[] = Array.isArray(cfg.dialogues)
    ? cfg.dialogues
    : mascotConfig.dialogues;
  const minScale = typeof cfg.minScale === 'number' && Number.isFinite(cfg.minScale) ? cfg.minScale : 60;
  const maxScale = typeof cfg.maxScale === 'number' && Number.isFinite(cfg.maxScale) ? cfg.maxScale : 160;
  const clampScale = (val: number) => Math.max(minScale, Math.min(maxScale, val));

  // isOpen tracks user intent (whether 3D showcase is enabled);
  // stageVisible controls visual visibility on screen so nothing pops up while loading.
  let isOpen = false;
  let stageVisible = false;
  let isLoading = false;
  let hasLoadedModel = false;
  let moveMode = false;
  let cloudAvailable = false;
  let cloudReason = '';
  let engine: MmdMascotEngine | null = null;
  let enginePromise: Promise<MmdMascotEngine> | null = null;
  let needsModelReload = false;
  let lastLocalZipFile: File | null = null;
  let activeCustomLine: { title: string; zh: string; en: string } | null = null;
  let framing: MascotFraming = cfg.defaultFraming || 'upper';
  let subtitleLang: MascotSubtitleLang = cfg.defaultSubtitleLang || 'both';
  let expressions: MascotExpressionInfo[] = [];
  let activeExpressionId: string | null = null;
  let modelName = '';
  let lastCloudUrl = '';
  let lastCloudName = '';
  let loadGeneration = 0;
  let pointerDownState: { id: number; x: number; y: number } | null = null;
  let lastCanvasTapAt = 0;
  let saluteToggleNextPeace = true;
  let lastAutoProbeAt = 0;

  // Scene-awareness state
  let sceneReactEnabled = true;
  let lastObservedDark = document.documentElement.classList.contains('dark');
  let lastObservedWeather: string = document.documentElement.dataset.ambient || 'off';
  let lastAutoSceneAt = 0;
  let lastReactedPath = window.location.pathname;
  const titleCycleCursors = new Map<string, number>();

  // Normalized position in safe movable bounds (0..1); null = default bottom-left (0, 1)
  let posX: number | null = null;
  let posY: number | null = null;
  let curLeftPx = 20;
  let curTopPx = 200;

  let currentDialogueIndex = -1;
  let subtitleTimer: number | null = null;
  let subtitleHovering = false;

  const getLumina = () =>
    (window as unknown as Record<
      string,
      {
        loadPrefs?: () => MascotPrefsSlice;
        updatePrefs?: (patch: Record<string, unknown>) => void;
        showSnackbar?: (m: string) => void;
      }
    >).__LUMINA__;

  const readStoredPrefs = (incoming?: MascotPrefsSlice): MascotPrefsSlice | null => {
    if (incoming && typeof incoming === 'object') return incoming;
    const fromRuntime = getLumina()?.loadPrefs?.();
    if (fromRuntime) return fromRuntime;
    try {
      const raw = localStorage.getItem('lumina_m3e_prefs_v3');
      return raw ? (JSON.parse(raw) as MascotPrefsSlice) : null;
    } catch {
      return null;
    }
  };

  const getSafeBounds = () => {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const isDesktop = vw >= 1024;
    const padLeft = isDesktop ? 20 : 12;
    const padRight = isDesktop ? 20 : 12;
    const padTop = isDesktop ? 72 : 64;
    const padBottom = isDesktop ? 20 : 84;
    const w = viewport ? viewport.offsetWidth || (isDesktop ? 248 : 156) : isDesktop ? 248 : 156;
    const h = viewport ? viewport.offsetHeight || (isDesktop ? 328 : 206) : isDesktop ? 328 : 206;
    const minX = padLeft;
    const maxX = Math.max(padLeft, vw - w - padRight);
    const minY = padTop;
    const maxY = Math.max(padTop, vh - h - padBottom);
    return { vw, vh, w, h, padLeft, padRight, padTop, padBottom, minX, maxX, minY, maxY };
  };

  const positionOverlaysSmartly = () => {
    const { vw, vh, w, h, padTop, padBottom } = getSafeBounds();
    const edgePad = 12;

    if (subtitleCard) {
      const subW = subtitleCard.offsetWidth || Math.min(vw - 24, 360);
      const subH = subtitleCard.offsetHeight || 160;
      const spaceAbove = curTopPx - padTop;
      const spaceBelow = vh - (curTopPx + h) - padBottom;
      const placeBelow = spaceAbove < subH + 14 && spaceBelow > spaceAbove;
      subtitleCard.dataset.subV = placeBelow ? 'below' : 'above';

      const availH = placeBelow ? spaceBelow : spaceAbove;
      const dynamicMaxH = Math.max(48, Math.min(196, Math.floor(availH - 64)));
      subtitleCard.style.setProperty('--sub-max-h', `${dynamicMaxH}px`);

      const centerOnRightHalf = curLeftPx + w * 0.5 > vw * 0.5;
      const preferredLeft = centerOnRightHalf ? curLeftPx + w - subW : curLeftPx;
      const maxSubLeft = Math.max(edgePad, vw - subW - edgePad);
      const clampedLeft = Math.max(edgePad, Math.min(maxSubLeft, preferredLeft));
      subtitleCard.style.setProperty('--sub-x', `${Math.round(clampedLeft - curLeftPx)}px`);
    }

    if (moveBar) {
      const barW = moveBar.offsetWidth || 164;
      const barH = moveBar.offsetHeight || 44;
      const spaceAbove = curTopPx - padTop;
      const spaceBelow = vh - (curTopPx + h) - padBottom;
      const placeBelow = spaceAbove < barH + 14 && spaceBelow >= barH + 8;
      moveBar.dataset.barV = placeBelow ? 'below' : 'above';

      const preferredLeft = curLeftPx + (w - barW) * 0.5;
      const maxBarLeft = Math.max(edgePad, vw - barW - edgePad);
      const clampedLeft = Math.max(edgePad, Math.min(maxBarLeft, preferredLeft));
      moveBar.style.setProperty('--bar-x', `${Math.round(clampedLeft - curLeftPx)}px`);
    }
  };

  const applyStagePosition = (explicitLeft?: number, explicitTop?: number) => {
    const b = getSafeBounds();
    if (typeof explicitLeft === 'number' && typeof explicitTop === 'number') {
      curLeftPx = Math.max(b.minX, Math.min(b.maxX, explicitLeft));
      curTopPx = Math.max(b.minY, Math.min(b.maxY, explicitTop));
    } else {
      const nx = posX !== null ? Math.max(0, Math.min(1, posX)) : 0;
      const ny = posY !== null ? Math.max(0, Math.min(1, posY)) : 1;
      curLeftPx = b.minX + nx * (b.maxX - b.minX);
      curTopPx = b.minY + ny * (b.maxY - b.minY);
    }
    root.style.transform = `translate3d(${Math.round(curLeftPx)}px, ${Math.round(curTopPx)}px, 0)`;
    positionOverlaysSmartly();
  };

  const persistCurrentPosition = () => {
    const b = getSafeBounds();
    const nx = b.maxX > b.minX ? Number(((curLeftPx - b.minX) / (b.maxX - b.minX)).toFixed(4)) : 0;
    const ny = b.maxY > b.minY ? Number(((curTopPx - b.minY) / (b.maxY - b.minY)).toFixed(4)) : 1;
    posX = Math.max(0, Math.min(1, nx));
    posY = Math.max(0, Math.min(1, ny));
    const api = getLumina();
    if (api?.updatePrefs) {
      api.updatePrefs({ mascotPosX: posX, mascotPosY: posY });
    } else {
      try {
        const raw = localStorage.getItem('lumina_m3e_prefs_v3');
        const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        parsed.mascotPosX = posX;
        parsed.mascotPosY = posY;
        localStorage.setItem('lumina_m3e_prefs_v3', JSON.stringify(parsed));
      } catch {}
    }
  };

  const setMoveMode = (active: boolean, notifyBlocked = false) => {
    if (active && (!hasLoadedModel || !stageVisible)) {
      if (notifyBlocked) {
        getLumina()?.showSnackbar?.('请先等待 3D 模型加载完成后再调整位置');
      }
      if (moveMode) {
        moveMode = false;
      } else {
        publishState();
        return;
      }
    }
    moveMode = Boolean(active && isOpen && hasLoadedModel && stageVisible);
    root.dataset.moveMode = moveMode ? 'true' : 'false';
    if (dragShield) {
      dragShield.classList.toggle('hidden', !moveMode);
      dragShield.classList.toggle('flex', moveMode);
    }
    if (moveBar) {
      moveBar.classList.toggle('hidden', !moveMode);
      moveBar.classList.toggle('flex', moveMode);
    }
    if (moveMode) {
      hideSubtitle();
      requestAnimationFrame(() => positionOverlaysSmartly());
    }
    publishState();
  };

  const applyStageVisibility = (visible: boolean) => {
    stageVisible = visible;
    root.dataset.open = visible ? 'true' : 'false';
    if (stageShell) {
      stageShell.dataset.open = visible ? 'true' : 'false';
      stageShell.setAttribute('aria-hidden', visible ? 'false' : 'true');
      (stageShell as HTMLElement).inert = !visible;
    }
    if (visible) {
      applyStagePosition();
    } else if (moveMode) {
      setMoveMode(false);
    }
  };

  const publishState = () => {
    const state: MascotPublicState = {
      isOpen,
      hasLoadedModel,
      isLoading,
      moveMode,
      cloudAvailable,
      cloudReason,
      expressions: [...expressions],
      activeExpressionId,
      modelName,
    };
    (window as unknown as Record<string, unknown>).__SONETTO_MASCOT_STATE__ = state;
    window.dispatchEvent(new CustomEvent('lumina:mascot-state', { detail: state }));
  };

  const clearSubtitleTimer = () => {
    if (subtitleTimer !== null) {
      window.clearTimeout(subtitleTimer);
      subtitleTimer = null;
    }
  };

  const hideSubtitle = () => {
    clearSubtitleTimer();
    if (subtitleCard) {
      subtitleCard.dataset.visible = 'false';
    }
  };

  const pickInitialDialogueIndex = (): number => {
    if (dialogues.length === 0) return -1;
    const hour = new Date().getHours();
    const targetTitle =
      hour >= 5 && hour < 11 ? '朝晨' : hour >= 19 || hour < 5 ? '夜暮' : '初遇';
    const idx = dialogues.findIndex((d) => d.title === targetTitle);
    return idx >= 0 ? idx : 0;
  };

  const scheduleSubtitleAutoHide = (line: MascotDialogueLine) => {
    clearSubtitleTimer();
    if (subtitleHovering) return;
    const zhLen = subtitleLang === 'en' ? 0 : line.zh.length;
    const enLen = subtitleLang === 'zh' ? 0 : Math.round(line.en.length * 0.52);
    const readingMs = Math.max(6800, Math.min(13500, 3400 + (zhLen + enLen) * 58));
    subtitleTimer = window.setTimeout(() => {
      if (!subtitleHovering) {
        hideSubtitle();
      }
    }, readingMs);
  };

  const renderSubtitleLine = (index: number, forceShow = true) => {
    if (!subtitleCard || dialogues.length === 0 || moveMode) return;
    activeCustomLine = null;
    const safeIdx = ((index % dialogues.length) + dialogues.length) % dialogues.length;
    const line = dialogues[safeIdx];
    currentDialogueIndex = safeIdx;

    subtitleCard.dataset.subLang = subtitleLang;
    if (subTitleEl) subTitleEl.textContent = line.title;
    if (subZhEl) subZhEl.textContent = line.zh;
    if (subEnEl) subEnEl.textContent = line.en;

    const scrollWrap = subtitleCard.querySelector<HTMLElement>('.mascot-sub-scroll');
    if (scrollWrap) scrollWrap.scrollTop = 0;

    if (forceShow && isOpen && stageVisible && hasLoadedModel) {
      subtitleCard.dataset.visible = 'true';
      requestAnimationFrame(() => positionOverlaysSmartly());
      scheduleSubtitleAutoHide(line);
    }
  };

  const showNextDialogue = () => {
    if (dialogues.length === 0 || !isOpen || !stageVisible || !hasLoadedModel || moveMode) return;
    const nextIdx =
      currentDialogueIndex < 0 ? pickInitialDialogueIndex() : (currentDialogueIndex + 1) % dialogues.length;
    renderSubtitleLine(nextIdx, true);
  };

  const showDialogueByTitles = (titles: string[], forceImmediate = false): boolean => {
    if (dialogues.length === 0 || !isOpen || !stageVisible || !hasLoadedModel || moveMode) return false;
    const now = Date.now();
    if (!forceImmediate && now - lastAutoSceneAt < 10_000) return false;

    const matchingIndices: number[] = [];
    for (const title of titles) {
      const idx = dialogues.findIndex((d) => d.title === title);
      if (idx >= 0 && !matchingIndices.includes(idx)) matchingIndices.push(idx);
    }
    if (matchingIndices.length === 0) return false;

    const key = titles.join('|');
    const cursor = titleCycleCursors.get(key) ?? 0;
    const pickedIdx = matchingIndices[cursor % matchingIndices.length];
    titleCycleCursors.set(key, cursor + 1);
    lastAutoSceneAt = now;
    renderSubtitleLine(pickedIdx, true);
    return true;
  };

  const reactToScene = (
    titles: string[],
    options?: { forceImmediate?: boolean; nod?: boolean; salute?: boolean }
  ) => {
    if (!sceneReactEnabled || !isOpen || !stageVisible || !hasLoadedModel || moveMode) return;
    const shown = showDialogueByTitles(titles, Boolean(options?.forceImmediate));
    if (!shown) return;
    if (options?.salute) engine?.triggerSaluteReaction();
    else if (options?.nod) engine?.triggerTapReaction();
  };

  const renderCustomSubtitleLine = (title: string, zh: string, en: string) => {
    if (!subtitleCard || moveMode || !isOpen || !stageVisible || !hasLoadedModel) return;
    activeCustomLine = { title, zh, en };
    subtitleCard.dataset.subLang = subtitleLang;
    if (subTitleEl) subTitleEl.textContent = title;
    if (subZhEl) subZhEl.textContent = zh;
    if (subEnEl) subEnEl.textContent = en;
    const scrollWrap = subtitleCard.querySelector<HTMLElement>('.mascot-sub-scroll');
    if (scrollWrap) scrollWrap.scrollTop = 0;
    subtitleCard.dataset.visible = 'true';
    requestAnimationFrame(() => positionOverlaysSmartly());
    scheduleSubtitleAutoHide({ id: 'custom-salute', title, category: 'lobby', zh, en });
  };

  const triggerSaluteEasterEgg = () => {
    if (!hasLoadedModel || !isOpen || !stageVisible || moveMode) return;
    engine?.triggerSaluteReaction();
    if (!showDialogueByTitles(['洞悉', '赞赏', '致未来'], true)) {
      showNextDialogue();
    }
  };

  const triggerPeaceSaluteEasterEgg = () => {
    if (!hasLoadedModel || !isOpen || !stageVisible || moveMode) return;
    engine?.triggerPeaceSaluteReaction();
    renderCustomSubtitleLine('和平致意', '愿和平与我们同在。', 'May the peace be with us.');
  };

  const syncFromPrefs = (incomingPrefs?: MascotPrefsSlice) => {
    try {
      const prefs = readStoredPrefs(incomingPrefs);
      if (prefs && typeof prefs.mascotScale === 'number' && Number.isFinite(prefs.mascotScale)) {
        const scale = clampScale(prefs.mascotScale);
        document.documentElement.style.setProperty('--md-mascot-scale', String(scale / 100));
      }

      if (prefs) {
        sceneReactEnabled = prefs.mascotSceneReact !== false;
      }

      if (prefs) {
        if (
          typeof prefs.mascotPosX === 'number' &&
          Number.isFinite(prefs.mascotPosX) &&
          typeof prefs.mascotPosY === 'number' &&
          Number.isFinite(prefs.mascotPosY)
        ) {
          posX = Math.max(0, Math.min(1, prefs.mascotPosX));
          posY = Math.max(0, Math.min(1, prefs.mascotPosY));
        } else if (prefs.mascotPosX === null || prefs.mascotPosY === null) {
          posX = null;
          posY = null;
        }
      }

      const nextFraming = prefs?.mascotFraming;
      if (
        (nextFraming === 'upper' || nextFraming === 'full' || nextFraming === 'closeup') &&
        nextFraming !== framing
      ) {
        framing = nextFraming;
        engine?.setFraming(framing);
      }

      const nextSubLang = prefs?.mascotSubtitleLang;
      if (
        (nextSubLang === 'zh' || nextSubLang === 'en' || nextSubLang === 'both') &&
        nextSubLang !== subtitleLang
      ) {
        subtitleLang = nextSubLang;
        if (subtitleCard) subtitleCard.dataset.subLang = subtitleLang;
        if (isOpen && stageVisible && hasLoadedModel && !moveMode) {
          if (activeCustomLine && subtitleCard?.dataset.visible === 'true') {
            renderCustomSubtitleLine(activeCustomLine.title, activeCustomLine.zh, activeCustomLine.en);
          } else if (dialogues.length > 0) {
            const idx = currentDialogueIndex >= 0 ? currentDialogueIndex : pickInitialDialogueIndex();
            renderSubtitleLine(idx, true);
          }
        }
      }

      applyStagePosition();
      if (stageVisible && engine) {
        requestAnimationFrame(() => engine?.resize());
      }
    } catch {}
  };

  const isOverlayHidden = () =>
    document.documentElement.dataset.musicFullscreen === 'true' ||
    document.documentElement.dataset.immersive === 'true' ||
    document.documentElement.dataset.readerBar === 'true';

  const syncEnginePlayback = () => {
    if (!engine) return;
    const shouldRun = isOpen && stageVisible && hasLoadedModel && !document.hidden && !isOverlayHidden();
    if (shouldRun) engine.resume();
    else engine.pause();
  };

  const syncPanels = (mode: 'idle' | 'setup' | 'ready', title?: string, msg?: string, showRetry = false) => {
    if (viewport) viewport.dataset.mode = mode;
    setupPanel?.classList.toggle('hidden', mode !== 'setup');
    setupPanel?.classList.toggle('flex', mode === 'setup');
    halo?.classList.toggle('hidden', mode !== 'ready');
    retryCloudBtn?.classList.toggle('hidden', !(mode === 'setup' && showRetry));
    if (mode !== 'ready') {
      activeCustomLine = null;
      hideSubtitle();
    }
    if (title && setupTitle) setupTitle.textContent = title;
    if (msg && setupMessage) setupMessage.textContent = msg;
  };

  const reloadActiveModelAfterRestore = async () => {
    if (!needsModelReload || isLoading || !isOpen) return;
    const gen = ++loadGeneration;
    isLoading = true;
    publishState();
    try {
      const eng = await ensureEngine();
      if (gen !== loadGeneration) return;
      if (lastLocalZipFile) {
        await eng.loadFromZipFile(lastLocalZipFile);
        needsModelReload = false;
      } else if (lastCloudUrl) {
        await eng.loadFromUrl(lastCloudUrl, lastCloudName || modelName || '3D 模型');
        needsModelReload = false;
      }
    } catch {
      if (gen === loadGeneration && isOpen) {
        hasLoadedModel = false;
        engine?.pause();
        syncPanels('setup', '图形上下文恢复失败', '请点击重试云端或重新选择本地 .zip', Boolean(lastCloudUrl));
        applyStageVisibility(true);
      }
    } finally {
      if (gen === loadGeneration) {
        isLoading = false;
        publishState();
      }
    }
  };

  const ensureEngine = async (): Promise<MmdMascotEngine> => {
    if (engine) return engine;
    if (enginePromise) return enginePromise;
    enginePromise = (async () => {
      if (!canvas) throw new Error('WebGL canvas unavailable');
      const mod = await import('../utils/mmdMascotEngine');
      const created = new mod.MmdMascotEngine(canvas, {
        onModelReady: (info) => {
          hasLoadedModel = true;
          needsModelReload = false;
          modelName = info.name;
          expressions = info.expressions;
          activeExpressionId = null;
          syncPanels('ready');
          if (isOpen) {
            applyStageVisibility(true);
            syncEnginePlayback();
            requestAnimationFrame(() => {
              applyStagePosition();
              engine?.resize();
            });
            if (dialogues.length > 0 && !moveMode) {
              renderSubtitleLine(pickInitialDialogueIndex(), true);
            }
          } else {
            applyStageVisibility(false);
            syncEnginePlayback();
          }
          publishState();
        },
        onContextLost: () => {
          needsModelReload = true;
          hideSubtitle();
        },
        onContextRestored: () => {
          if (isOpen && (lastCloudUrl || lastLocalZipFile)) {
            void reloadActiveModelAfterRestore();
          } else if (stageVisible) {
            requestAnimationFrame(() => engine?.resize());
          }
        },
      });
      created.setFraming(framing);
      engine = created;
      return created;
    })();
    try {
      return await enginePromise;
    } finally {
      enginePromise = null;
    }
  };

  const fetchCloudModelStatus = async (): Promise<{ modelUrl: string; modelName: string }> => {
    const localUrl = (cfg.localDevModelUrl || '').trim();
    if (localUrl) {
      cloudAvailable = true;
      cloudReason = '';
      return { modelUrl: localUrl, modelName: '3D 模型' };
    }
    try {
      const res = await fetch(cfg.statusEndpoint || '/api/model-asset/status', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (res.status === 403) {
        cloudReason = 'turnstile_required';
      } else if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = (await res.json()) as {
          ok?: boolean;
          available?: boolean;
          reason?: string;
          modelUrl?: string;
          modelName?: string;
        };
        if (data.ok && data.available && data.modelUrl) {
          cloudAvailable = true;
          cloudReason = '';
          return { modelUrl: data.modelUrl, modelName: data.modelName || '3D 模型' };
        }
        cloudReason = data.reason || 'model_missing';
      } else {
        cloudReason = 'endpoint_unavailable';
      }
    } catch {
      cloudReason = 'network_error';
    }
    cloudAvailable = false;
    return { modelUrl: '', modelName: '' };
  };

  const probeAndLoadCloudModel = async (silentIfMissing = false) => {
    if (isLoading) return;
    const gen = ++loadGeneration;
    isLoading = true;
    // Keep stage hidden during loading; reveal only once loaded cleanly
    applyStageVisibility(false);
    syncPanels('idle');
    publishState();

    try {
      const { modelUrl, modelName: resolvedName } = await fetchCloudModelStatus();
      if (gen !== loadGeneration) return;
      if (!modelUrl) {
        if (silentIfMissing || !isOpen) {
          return;
        }
        const retryable = cloudReason === 'network_error' || cloudReason === 'turnstile_required' || cloudReason === 'endpoint_unavailable';
        const setupMsg =
          cloudReason === 'turnstile_required'
            ? '安全验证已过期，请刷新页面或点击重试云端'
            : cloudReason === 'network_error'
              ? '网络连接异常，可点击重试云端或选择本地 .zip'
              : '拖入或选择本地 .zip 模型包即可预览';
        syncPanels('setup', '3D 模型展示', setupMsg, retryable);
        applyStageVisibility(true);
        return;
      }

      const eng = await ensureEngine();
      if (gen !== loadGeneration) return;
      lastLocalZipFile = null;
      lastCloudUrl = modelUrl;
      lastCloudName = resolvedName || '3D 模型';
      await eng.loadFromUrl(modelUrl, lastCloudName);
    } catch (err) {
      if (gen !== loadGeneration) return;
      if (silentIfMissing || !isOpen) return;
      const msg = err instanceof Error ? err.message : '模型加载失败';
      syncPanels('setup', '模型加载异常', `${msg}，可点击重试或选择本地 .zip`, Boolean(lastCloudUrl));
      applyStageVisibility(true);
    } finally {
      if (gen === loadGeneration) {
        isLoading = false;
        publishState();
      }
    }
  };

  const autoProbeCloudSilently = async (force = false) => {
    if (isLoading || hasLoadedModel) return;
    const now = Date.now();
    if (!force && now - lastAutoProbeAt < 4000) return;
    lastAutoProbeAt = now;

    const probeGen = loadGeneration;
    const { modelUrl, modelName: resolvedName } = await fetchCloudModelStatus();
    if (probeGen !== loadGeneration) return;
    publishState();

    const autoShow = readStoredPrefs()?.mascotAutoShow === true;
    if (modelUrl && (isOpen || autoShow) && !isLoading && !hasLoadedModel) {
      const gen = ++loadGeneration;
      if (autoShow) isOpen = true;
      isLoading = true;
      applyStageVisibility(false);
      syncPanels('idle');
      publishState();
      try {
        const eng = await ensureEngine();
        if (gen !== loadGeneration) return;
        lastLocalZipFile = null;
        lastCloudUrl = modelUrl;
        lastCloudName = resolvedName || '3D 模型';
        await eng.loadFromUrl(modelUrl, lastCloudName);
      } catch {
        if (gen !== loadGeneration) return;
        if (isOpen) {
          getLumina()?.showSnackbar?.('3D 模型云端加载失败，可在外观定制中重试');
          isOpen = false;
          applyStageVisibility(false);
        }
      } finally {
        if (gen === loadGeneration) {
          isLoading = false;
          publishState();
        }
      }
    }
  };

  const loadLocalZip = async (file: File) => {
    if (!file) return;
    // Supersede any in-flight background cloud probe while preserving live model if new ZIP is invalid
    const gen = ++loadGeneration;
    const hadExistingModel = hasLoadedModel;
    const prevCloudUrl = lastCloudUrl;
    const prevCloudName = lastCloudName;
    const prevLocalFile = lastLocalZipFile;
    isOpen = true;
    isLoading = true;
    if (!hadExistingModel) {
      applyStageVisibility(false);
      syncPanels('idle');
    }
    publishState();
    try {
      const eng = await ensureEngine();
      if (gen !== loadGeneration) return;
      await eng.loadFromZipFile(file);
      if (gen !== loadGeneration) return;
      lastCloudUrl = '';
      lastCloudName = '';
      lastLocalZipFile = file;
      needsModelReload = false;
    } catch (err) {
      if (gen !== loadGeneration) return;
      const msg = err instanceof Error ? err.message : '压缩包解析失败';
      lastCloudUrl = prevCloudUrl;
      lastCloudName = prevCloudName;
      lastLocalZipFile = prevLocalFile;
      if (hadExistingModel && hasLoadedModel) {
        // Existing model is still intact: keep rendering cleanly and notify via snackbar
        syncPanels('ready');
        applyStageVisibility(true);
        syncEnginePlayback();
      } else if (isOpen) {
        syncPanels('setup', '本地预览失败', `${msg}，请确认包含 .pmx 与贴图`, Boolean(prevCloudUrl));
        applyStageVisibility(true);
      }
      getLumina()?.showSnackbar?.(msg);
    } finally {
      if (gen === loadGeneration) {
        isLoading = false;
        publishState();
      }
    }
  };

  const setOpen = (open: boolean, autoProbe = true) => {
    isOpen = open;
    if (!open) {
      setMoveMode(false);
      hideSubtitle();
      applyStageVisibility(false);
      syncEnginePlayback();
    } else if (needsModelReload && (lastCloudUrl || lastLocalZipFile)) {
      void reloadActiveModelAfterRestore();
    } else if (hasLoadedModel) {
      syncPanels('ready');
      applyStageVisibility(true);
      syncEnginePlayback();
      requestAnimationFrame(() => {
        applyStagePosition();
        engine?.resize();
      });
      if (dialogues.length > 0 && !moveMode) {
        const idx = currentDialogueIndex >= 0 ? currentDialogueIndex : pickInitialDialogueIndex();
        renderSubtitleLine(idx, true);
      }
    } else if (autoProbe) {
      void probeAndLoadCloudModel(false);
    }
    publishState();
  };

  // Free drag-to-move engine shared by invisible bottom drag zone & full-stage Move Mode shield
  let draggingStage = false;
  let dragHasMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginLeft = 0;
  let dragOriginTop = 0;
  let activeDragTarget: HTMLElement | null = null;
  let activePointerId = -1;

  const triggerModelTap = () => {
    if (!hasLoadedModel) return;
    if (expressions.length > 0) {
      const cycle: Array<string | null> = [null, ...expressions.map((exp) => exp.id)];
      const curIdx = cycle.indexOf(activeExpressionId);
      activeExpressionId = cycle[(curIdx + 1) % cycle.length] ?? null;
      engine?.setExpression(activeExpressionId);
      publishState();
    }
    engine?.triggerTapReaction();
    showNextDialogue();
  };

  const cancelActiveStageDrag = () => {
    if (!draggingStage) return;
    const target = activeDragTarget;
    const pid = activePointerId;
    draggingStage = false;
    dragHasMoved = false;
    root.dataset.dragging = 'false';
    activeDragTarget = null;
    activePointerId = -1;
    if (target && pid >= 0) {
      try {
        target.releasePointerCapture(pid);
      } catch {}
    }
  };

  const beginStageDrag = (target: HTMLElement, e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (!e.isPrimary || draggingStage) {
      // Multi-touch gesture (e.g. 2-finger pinch): cancel drag cleanly instead of fighting camera
      cancelActiveStageDrag();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    draggingStage = true;
    dragHasMoved = false;
    activeDragTarget = target;
    activePointerId = e.pointerId;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragOriginLeft = curLeftPx;
    dragOriginTop = curTopPx;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {}
  };

  const updateStageDrag = (e: PointerEvent) => {
    if (!draggingStage || e.pointerId !== activePointerId) return;
    e.preventDefault();
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (!dragHasMoved && Math.hypot(dx, dy) < 4) return;
    if (!dragHasMoved) {
      dragHasMoved = true;
      root.dataset.dragging = 'true';
    }
    applyStagePosition(dragOriginLeft + dx, dragOriginTop + dy);
  };

  const endStageDrag = (e: PointerEvent) => {
    if (!draggingStage || e.pointerId !== activePointerId) return;
    const wasDragZone = activeDragTarget === dragZone;
    const moved = dragHasMoved;
    const cancelled = e.type === 'pointercancel';
    draggingStage = false;
    dragHasMoved = false;
    root.dataset.dragging = 'false';
    try {
      activeDragTarget?.releasePointerCapture(e.pointerId);
    } catch {}
    activeDragTarget = null;
    activePointerId = -1;
    if (moved) {
      persistCurrentPosition();
    } else if (!cancelled && wasDragZone && !moveMode) {
      triggerModelTap();
    }
  };

  for (const handleEl of [dragZone, dragShield]) {
    if (!handleEl) continue;
    handleEl.addEventListener('pointerdown', (e) => beginStageDrag(handleEl, e));
    handleEl.addEventListener('pointermove', updateStageDrag);
    handleEl.addEventListener('pointerup', endStageDrag);
    handleEl.addEventListener('pointercancel', endStageDrag);
  }

  // Prevent wheel over invisible bottom drag zone from scrolling the page and forward zoom to WebGL canvas
  dragZone?.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (!stageVisible || !hasLoadedModel) return;
      e.preventDefault();
      if (canvas) {
        canvas.dispatchEvent(
          new WheelEvent('wheel', {
            deltaX: e.deltaX,
            deltaY: e.deltaY,
            deltaZ: e.deltaZ,
            deltaMode: e.deltaMode,
            clientX: e.clientX,
            clientY: e.clientY,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            metaKey: e.metaKey,
            bubbles: false,
            cancelable: true,
          })
        );
      }
    },
    { passive: false }
  );

  moveResetBtn?.addEventListener('click', () => {
    posX = null;
    posY = null;
    applyStagePosition();
    getLumina()?.updatePrefs?.({ mascotPosX: null, mascotPosY: null });
  });

  moveDoneBtn?.addEventListener('click', () => {
    setMoveMode(false);
  });

  // Subtitle card interactions (hover pause is desktop mouse-only so mobile taps never lock auto-hide)
  subCloseBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideSubtitle();
  });
  subtitleCard?.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    subtitleHovering = true;
    clearSubtitleTimer();
  });
  subtitleCard?.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    subtitleHovering = false;
    if (subtitleCard.dataset.visible === 'true') {
      clearSubtitleTimer();
      subtitleTimer = window.setTimeout(() => {
        if (!subtitleHovering) hideSubtitle();
      }, 2800);
    }
  });
  subtitleCard?.addEventListener('transitionend', (e) => {
    if (e.propertyName === 'width' && subtitleCard.dataset.visible === 'true') {
      positionOverlaysSmartly();
    }
  });

  // Controls bindings
  retryCloudBtn?.addEventListener('click', () => {
    void probeAndLoadCloudModel(false);
  });
  setupCloseBtn?.addEventListener('click', () => {
    getLumina()?.updatePrefs?.({ mascotAutoShow: false });
    setOpen(false);
  });
  openSettingsBtn?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('lumina:open-settings', { detail: { section: 'mascot' } }));
  });

  zipInput?.addEventListener('change', () => {
    const file = zipInput.files?.[0];
    if (file) void loadLocalZip(file);
    zipInput.value = '';
  });

  // Drag & drop local .zip directly onto stage/setup panel
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    dropzone?.classList.add('border-primary', 'bg-primary-container/20');
  };
  const onDragLeave = () => {
    dropzone?.classList.remove('border-primary', 'bg-primary-container/20');
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dropzone?.classList.remove('border-primary', 'bg-primary-container/20');
    const file = e.dataTransfer?.files?.[0];
    if (file && file.name.toLowerCase().endsWith('.zip')) {
      void loadLocalZip(file);
    } else if (file) {
      getLumina()?.showSnackbar?.('请拖入包含 .pmx 与贴图的 .zip 压缩包');
    }
  };
  viewport?.addEventListener('dragover', onDragOver);
  viewport?.addEventListener('dragleave', onDragLeave);
  viewport?.addEventListener('drop', onDrop);

  // Tap canvas (without orbit drag): cycle facial expression AND advance Marsha's bilingual subtitle
  canvas?.addEventListener('pointerdown', (e) => {
    if (moveMode || draggingStage || !e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointerDownState = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  canvas?.addEventListener('pointerup', (e) => {
    if (!pointerDownState || e.pointerId !== pointerDownState.id || !hasLoadedModel || moveMode || draggingStage) {
      return;
    }
    const dist = Math.hypot(e.clientX - pointerDownState.x, e.clientY - pointerDownState.y);
    pointerDownState = null;
    if (dist < 6) {
      const now = Date.now();
      if (now - lastCanvasTapAt < 340) {
        lastCanvasTapAt = 0;
        if (saluteToggleNextPeace) {
          triggerPeaceSaluteEasterEgg();
        } else {
          triggerSaluteEasterEgg();
        }
        saluteToggleNextPeace = !saluteToggleNextPeace;
      } else {
        lastCanvasTapAt = now;
        triggerModelTap();
      }
    }
  });
  canvas?.addEventListener('pointercancel', (e) => {
    if (pointerDownState && e.pointerId === pointerDownState.id) {
      pointerDownState = null;
    }
  });
  canvas?.addEventListener('keydown', (e) => {
    if (moveMode || !hasLoadedModel) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      triggerModelTap();
    }
  });

  // External commands from Appearance Settings sheet
  window.addEventListener('lumina:mascot-command', (ev) => {
    const detail = (ev as CustomEvent<MascotCommandDetail>).detail;
    if (!detail) return;
    if (detail.action === 'load-zip' && detail.file) {
      void loadLocalZip(detail.file);
    } else if (detail.action === 'auto-probe') {
      void autoProbeCloudSilently(false);
    } else if (detail.action === 'toggle-open') {
      const nextOpen = typeof detail.open === 'boolean' ? detail.open : !isOpen;
      setOpen(nextOpen);
    } else if (detail.action === 'set-expression') {
      activeExpressionId = detail.id || null;
      engine?.setExpression(activeExpressionId);
      publishState();
    } else if (detail.action === 'set-move-mode') {
      const nextActive = typeof detail.active === 'boolean' ? detail.active : !moveMode;
      setMoveMode(nextActive, nextActive);
    } else if (detail.action === 'reset-position') {
      posX = null;
      posY = null;
      applyStagePosition();
    } else if (detail.action === 'salute') {
      triggerSaluteEasterEgg();
    } else if (detail.action === 'peace-salute') {
      triggerPeaceSaluteEasterEgg();
    } else if (detail.action === 'resize') {
      if (typeof detail.scale === 'number') {
        const clamped = clampScale(detail.scale);
        document.documentElement.style.setProperty('--md-mascot-scale', String(clamped / 100));
      }
      requestAnimationFrame(() => {
        applyStagePosition();
        if (stageVisible && engine) engine.resize();
      });
    }
  });

  window.addEventListener('lumina:close-overlays', () => {
    if (moveMode) setMoveMode(false);
  });

  // Global theme, Storm & preference sync (with contextual scene reactions)
  window.addEventListener('lumina:prefs-changed', (ev) => {
    const detail = (ev as CustomEvent<{ prefs?: MascotPrefsSlice }>).detail;
    syncFromPrefs(detail?.prefs);

    const nowDark = document.documentElement.classList.contains('dark');
    engine?.setTheme(nowDark);

    const nextWeather = detail?.prefs?.ambientWeather || document.documentElement.dataset.ambient || 'off';
    if (nextWeather !== lastObservedWeather) {
      lastObservedWeather = nextWeather;
      if (nextWeather === 'reverse-storm') {
        reactToScene(['箱中气候'], { forceImmediate: true, nod: true });
      }
    }

    if (nowDark !== lastObservedDark) {
      lastObservedDark = nowDark;
      reactToScene(nowDark ? ['夜暮', '信任-夜暮'] : ['朝晨', '信任-朝晨'], {
        forceImmediate: true,
        nod: true,
      });
    }
  });

  // Route-aware contextual greeting when navigating between site spaces
  const ROUTE_DIALOGUE_MAP: Array<{ match: (p: string) => boolean; titles: string[] }> = [
    { match: (p) => p.startsWith('/music'), titles: ['洞悉之底', '问候'] },
    { match: (p) => p.startsWith('/gallery'), titles: ['衣着与身形', '嗜好'] },
    { match: (p) => p.startsWith('/archive') || p.startsWith('/posts/'), titles: ['孑立', '嗜好'] },
    { match: (p) => p.startsWith('/moments'), titles: ['闲谈Ⅰ', '闲谈Ⅱ'] },
    { match: (p) => p.startsWith('/projects'), titles: ['致未来', '袖与手'] },
    { match: (p) => p.startsWith('/friends'), titles: ['赞赏', '亲昵'] },
    { match: (p) => p.startsWith('/rss'), titles: ['嗜好', '孑立'] },
    { match: (p) => p.startsWith('/about'), titles: ['独白', '初遇'] },
  ];

  let routeReactTimer: number | null = null;
  document.addEventListener('astro:page-load', () => {
    const nextPath = window.location.pathname;
    if (nextPath === lastReactedPath) return;
    lastReactedPath = nextPath;
    if (routeReactTimer !== null) window.clearTimeout(routeReactTimer);
    const hit = ROUTE_DIALOGUE_MAP.find((r) => r.match(nextPath));
    if (!hit || !sceneReactEnabled) return;
    routeReactTimer = window.setTimeout(() => {
      routeReactTimer = null;
      reactToScene(hit.titles, { forceImmediate: false, nod: true });
    }, 650);
  });

  let roResizeTimer = 0;
  if (viewport && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (!draggingStage) {
        applyStagePosition();
      }
      if (stageVisible && engine) {
        window.clearTimeout(roResizeTimer);
        roResizeTimer = window.setTimeout(() => {
          if (stageVisible && engine) engine.resize();
        }, 90);
      }
    });
    ro.observe(viewport);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !hasLoadedModel && isOpen) {
      void autoProbeCloudSilently(true);
    }
    syncEnginePlayback();
  });

  window.addEventListener('resize', () => {
    if (!draggingStage) applyStagePosition();
    if (stageVisible && engine) engine.resize();
  });

  const mo = new MutationObserver(() => {
    syncEnginePlayback();
  });
  mo.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-music-fullscreen', 'data-immersive', 'data-reader-bar'],
  });

  syncFromPrefs();
  lastObservedDark = document.documentElement.classList.contains('dark');
  lastObservedWeather = readStoredPrefs()?.ambientWeather || document.documentElement.dataset.ambient || 'off';
  publishState();

  // Other visitors only need the cloud status when they open appearance settings.
  if (isOpen || readStoredPrefs()?.mascotAutoShow === true) {
    void autoProbeCloudSilently(true);
  }
}

