import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { Bone } from '@babylonjs/core/Bones/bone';
import type { MorphTarget } from '@babylonjs/core/Morph/morphTarget';
import '@babylonjs/core/Materials/standardMaterial';
import '@babylonjs/core/Materials/Textures/texture';
import '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Bones/skeleton';
import { RegisterPmxLoader } from 'babylon-mmd/esm/Loader/pmxLoader';
import 'babylon-mmd/esm/Loader/pmdLoader';
import { MmdStandardMaterialBuilder } from 'babylon-mmd/esm/Loader/mmdStandardMaterialBuilder';
import { MmdMaterialRenderMethod } from 'babylon-mmd/esm/Loader/materialBuilderBase';
import type { IArrayBufferFile } from 'babylon-mmd/esm/Loader/referenceFileResolver';
import { SdefInjector } from 'babylon-mmd/esm/Loader/sdefInjector';
import {
  ALLOWED_MMD_ASSET_EXT_RE,
  guessMmdMime,
  normalizeRelativePath,
  parseMmdZipFile,
} from './mmdZip';

export type MascotFraming = 'upper' | 'full' | 'closeup';

export interface MascotExpressionInfo {
  id: string;
  label: string;
}

export interface MascotEngineCallbacks {
  onProgress?: (pct: number) => void;
  onModelReady?: (info: { name: string; expressions: MascotExpressionInfo[] }) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

interface TrackedBone {
  bone: Bone;
  baseRot: Quaternion;
}

function findBone(bones: Bone[], patterns: string[]): Bone | null {
  for (const p of patterns) {
    const lower = p.toLowerCase();
    const exact = bones.find((b) => b.name === p || b.name.toLowerCase() === lower);
    if (exact) return exact;
  }
  for (const p of patterns) {
    const lower = p.toLowerCase();
    const hit = bones.find((b) => b.name.toLowerCase().includes(lower));
    if (hit) return hit;
  }
  return null;
}

const BLINK_PATTERNS = ['まばたき', '瞬き', '眨眼', 'blink', '両目閉じ', 'ウィンク両'];
const SMILE_PATTERNS = ['笑い', 'にっこり', '微笑', '笑顔', '笑', '开心', 'happy', 'smile'];
const EXPRESSION_PRESET_CANDIDATES: Array<{ patterns: string[]; label: string }> = [
  { patterns: ['笑い', 'にっこり', '微笑', '笑顔', '开心', 'smile', 'happy'], label: '微笑' },
  { patterns: ['ウィンク', 'ウィンク右', 'ウィンク2', 'wink', '眨单眼'], label: '眨眼' },
  { patterns: ['驚き', 'びっくり', '惊讶', 'surprise'], label: '惊讶' },
  { patterns: ['困る', '悲しい', '委屈', '难过', 'sad'], label: '困倦' },
  { patterns: ['怒り', '真面目', '生气', 'angry'], label: '认真' },
  { patterns: ['照れ', '頬染め', '脸红', 'blush'], label: '害羞' },
  { patterns: ['星目', 'はぁと', '星星眼', 'star', 'heart'], label: '闪亮' },
];

export class MmdMascotEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly engine: Engine;
  private readonly scene: Scene;
  private readonly camera: ArcRotateCamera;
  private readonly hemiLight: HemisphericLight;
  private readonly keyLight: DirectionalLight;
  private readonly rimLight: DirectionalLight;
  private readonly callbacks: MascotEngineCallbacks;

  private container: AssetContainer | null = null;
  private modelBounds = { minY: 0, maxY: 18, height: 18, centerX: 0, centerZ: 0, headY: 15.2 };
  private framing: MascotFraming = 'upper';
  private paused = false;
  private disposed = false;
  private loopRunning = false;
  private reducedMotion = false;

  // Procedural living-character rigs
  private trackedBones: Record<string, TrackedBone | null> = {
    upperBody: null,
    upperBody2: null,
    neck: null,
    head: null,
    leftShoulder: null,
    rightShoulder: null,
    leftArm: null,
    rightArm: null,
    leftElbow: null,
    rightElbow: null,
    leftWrist: null,
    leftThumb0: null,
    leftThumb1: null,
    leftThumb2: null,
    leftIndex1: null,
    leftIndex2: null,
    leftIndex3: null,
    leftMiddle1: null,
    leftMiddle2: null,
    leftMiddle3: null,
    leftRing1: null,
    leftRing2: null,
    leftRing3: null,
    leftPinky1: null,
    leftPinky2: null,
    leftPinky3: null,
    leftEye: null,
    rightEye: null,
  };
  private blinkMorphs: MorphTarget[] = [];
  private smileMorphs: MorphTarget[] = [];
  private expressionMap = new Map<string, MorphTarget[]>();
  private expressionList: MascotExpressionInfo[] = [];
  private activeExpressionId: string | null = null;

  // Smooth interaction states
  private elapsedSec = 0;
  private nextBlinkAt = 2.6;
  private blinkTimer = -1;
  private pointerTargetX = 0;
  private pointerTargetY = 0;
  private pointerSmoothX = 0;
  private pointerSmoothY = 0;
  private tapBoost = 0;
  private saluteBoost = 0;
  private saluteBowCurrent = 0;
  private peaceSaluteTimer = -1;
  private peaceWeightCurrent = 0;
  private peaceSaluteNeedsReset = false;
  private loadSeq = 0;
  private loadChain: Promise<void> = Promise.resolve();
  private readonly scratchQ1 = new Quaternion();
  private readonly scratchQ2 = new Quaternion();
  private readonly scratchQ3 = new Quaternion();
  private cameraAlphaBase = Math.PI / 2;
  private cameraBetaBase = Math.PI / 2 - 0.04;

  private readonly reducedMotionMql: MediaQueryList | null = null;
  private readonly onReducedMotionChangeBound: (e: MediaQueryListEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onCanvasWheelBound: (e: WheelEvent) => void;
  private readonly renderFrameBound: () => void;

  constructor(canvas: HTMLCanvasElement, callbacks: MascotEngineCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.reducedMotionMql =
      typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reducedMotion = Boolean(this.reducedMotionMql?.matches);
    this.onReducedMotionChangeBound = (e: MediaQueryListEvent) => {
      this.reducedMotion = e.matches;
    };
    this.reducedMotionMql?.addEventListener('change', this.onReducedMotionChangeBound);

    RegisterPmxLoader();

    this.engine = new Engine(canvas, true, {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
      stencil: true,
    });
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
    SdefInjector.OverrideEngineCreateEffect(this.engine);

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0, 0, 0, 0);
    this.scene.ambientColor = new Color3(0.42, 0.42, 0.45);
    this.scene.skipPointerMovePicking = true;

    // Front-facing ArcRotateCamera (MMD faces -Z in Babylon right/left-handed space -> alpha = -PI/2 faces front)
    this.cameraAlphaBase = -Math.PI / 2 + 0.08;
    this.cameraBetaBase = Math.PI / 2 - 0.03;
    this.camera = new ArcRotateCamera(
      'mascot-camera',
      this.cameraAlphaBase,
      this.cameraBetaBase,
      16,
      new Vector3(0, 12.8, 0),
      this.scene
    );
    this.camera.fov = 0.52;
    this.camera.minZ = 0.05;
    this.camera.maxZ = 300;
    this.camera.lowerBetaLimit = Math.PI * 0.28;
    this.camera.upperBetaLimit = Math.PI * 0.64;
    this.camera.lowerRadiusLimit = 2.0;
    this.camera.upperRadiusLimit = 45;
    this.camera.wheelPrecision = 24;
    this.camera.panningSensibility = 0; // Lock panning so model stays cleanly centered in the dock
    this.camera.inertia = 0.82;
    this.camera.attachControl(canvas, false);

    // Prevent wheel zoom / trackpad pinch over the 3D canvas from scrolling or zooming the page
    this.onCanvasWheelBound = (e: WheelEvent) => {
      if (this.paused || this.disposed) return;
      e.preventDefault();
    };
    this.canvas.addEventListener('wheel', this.onCanvasWheelBound, { passive: false });

    // Soft Anime Three-Point Lighting tailored for pure base-texture MMD models
    this.hemiLight = new HemisphericLight('mascot-hemi', new Vector3(0, 1, 0.45), this.scene);
    this.hemiLight.intensity = 1.12;
    this.hemiLight.diffuse = new Color3(1, 0.99, 0.98);
    this.hemiLight.groundColor = new Color3(0.76, 0.78, 0.85);
    this.hemiLight.specular = Color3.Black();

    this.keyLight = new DirectionalLight('mascot-key', new Vector3(-0.32, -0.38, 0.86), this.scene);
    this.keyLight.intensity = 0.48;
    this.keyLight.diffuse = new Color3(1, 0.98, 0.95);
    this.keyLight.specular = new Color3(0.1, 0.1, 0.12);

    this.rimLight = new DirectionalLight('mascot-rim', new Vector3(0.45, -0.2, -0.88), this.scene);
    this.rimLight.intensity = 0.34;
    this.rimLight.diffuse = new Color3(0.86, 0.9, 1);
    this.rimLight.specular = Color3.Black();

    this.setTheme(document.documentElement.classList.contains('dark'));

    this.onPointerMoveBound = (e: PointerEvent) => {
      if (this.paused || this.disposed || e.pointerType === 'touch') return;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.32;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      // Asymmetric directional spans so tracking feels balanced in all 4 directions from bottom-left dock
      const spanX = dx >= 0 ? Math.max(240, (window.innerWidth - cx) * 0.62) : Math.max(110, cx * 0.85);
      const spanY = dy >= 0 ? Math.max(120, (window.innerHeight - cy) * 0.85) : Math.max(220, cy * 0.72);
      const rawX = Math.max(-1, Math.min(1, dx / spanX));
      const rawY = Math.max(-1, Math.min(1, dy / spanY));
      this.pointerTargetX = Math.sign(rawX) * Math.pow(Math.abs(rawX), 0.85);
      this.pointerTargetY = Math.sign(rawY) * Math.pow(Math.abs(rawY), 0.85);
    };
    this.onWindowBlurBound = () => {
      this.pointerTargetX = 0;
      this.pointerTargetY = 0;
    };

    window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true });
    window.addEventListener('blur', this.onWindowBlurBound);
    document.documentElement.addEventListener('pointerleave', this.onWindowBlurBound);

    this.renderFrameBound = () => {
      if (this.paused || this.disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, this.engine.getDeltaTime() / 1000));
      this.updateProceduralRig(dt);
      this.scene.render();
    };

    this.engine.onContextLostObservable.add(() => {
      this.stopRenderLoop();
      this.callbacks.onContextLost?.();
    });
    this.engine.onContextRestoredObservable.add(() => {
      if (this.disposed) return;
      this.engine.resize();
      if (!this.paused) this.startRenderLoop();
      this.callbacks.onContextRestored?.();
    });

    this.startRenderLoop();
  }

  private startRenderLoop(): void {
    if (this.disposed || this.paused || this.loopRunning) return;
    this.loopRunning = true;
    this.engine.runRenderLoop(this.renderFrameBound);
  }

  private stopRenderLoop(): void {
    if (!this.loopRunning) return;
    this.loopRunning = false;
    this.engine.stopRenderLoop(this.renderFrameBound);
  }

  private createAnimeMaterialBuilder(): MmdStandardMaterialBuilder {
    const builder = new MmdStandardMaterialBuilder();
    builder.renderMethod = MmdMaterialRenderMethod.DepthWriteAlphaBlendingWithEvaluation;
    builder.alphaEvaluationResolution = 256;
    builder.deleteTextureBufferAfterLoad = true;
    builder.afterBuildSingleMaterial = (material) => {
      // Soften specular glare and enable gentle directional shading on pure base-texture anime models
      material.specularColor = new Color3(0.04, 0.04, 0.05);
      material.specularPower = 28;
      material.ignoreDiffuseWhenToonTextureIsNull = false;
      material.applyAmbientColorToDiffuse = true;
      material.clampAlpha = true;
      if (material.outlineWidth > 0.02) {
        material.outlineWidth = 0.012;
      }
    };
    return builder;
  }

  private clearCurrentModel(): void {
    if (this.container) {
      this.container.removeAllFromScene();
      this.container.dispose();
      this.container = null;
    }
    for (const k of Object.keys(this.trackedBones)) {
      this.trackedBones[k] = null;
    }
    this.blinkMorphs = [];
    this.smileMorphs = [];
    this.expressionMap.clear();
    this.expressionList = [];
    this.activeExpressionId = null;
    this.tapBoost = 0;
    this.saluteBoost = 0;
    this.saluteBowCurrent = 0;
    this.peaceSaluteTimer = -1;
    this.peaceWeightCurrent = 0;
    this.peaceSaluteNeedsReset = false;
    this.blinkTimer = -1;
    this.nextBlinkAt = this.elapsedSec + 2.6;
  }

  private finalizeLoadedContainer(container: AssetContainer, displayName: string): void {
    this.clearCurrentModel();
    container.addAllToScene();
    this.container = container;

    // Measure exact vertex bounds of visible meshes (avoids hidden props & MmdModelLoader's +12 boundingBoxMargin inflation)
    const visibleMeshes = container.meshes.filter((m) => m.isVisible !== false);
    const boundMeshes = visibleMeshes.length > 0 ? visibleMeshes : container.meshes;
    let minY = Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const mesh of boundMeshes) {
      const positions = mesh.getVerticesData('position');
      if (!positions || positions.length < 3) continue;
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i];
        const y = positions[i + 1];
        const z = positions[i + 2];
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }

    if (!Number.isFinite(minY) || !Number.isFinite(maxY) || maxY - minY < 0.2) {
      this.modelBounds = { minY: 0, maxY: 18, height: 18, centerX: 0, centerZ: 0, headY: 15.2 };
    } else {
      const h = maxY - minY;
      this.modelBounds = {
        minY,
        maxY,
        height: h,
        centerX: (minX + maxX) * 0.5,
        centerZ: (minZ + maxZ) * 0.5,
        headY: minY + h * 0.85,
      };
    }

    // Bind procedural bones from loaded skeleton
    const skeleton = container.skeletons[0];
    if (skeleton && skeleton.bones.length > 0) {
      const bones = skeleton.bones;
      const capture = (key: string, patterns: string[]) => {
        const bone = findBone(bones, patterns);
        if (!bone) {
          this.trackedBones[key] = null;
          return;
        }
        const cur = bone.rotationQuaternion
          ? bone.rotationQuaternion.clone()
          : Quaternion.FromEulerVector(bone.rotation || Vector3.Zero());
        this.trackedBones[key] = { bone, baseRot: cur };
      };

      capture('upperBody', ['上半身', 'upper body', 'spine']);
      capture('upperBody2', ['上半身2', 'upper body2', 'chest']);
      capture('neck', ['首', '脖子', '颈', 'neck']);
      capture('head', ['頭', '头', 'head']);
      capture('leftShoulder', ['左肩', 'left shoulder', 'shoulder_l']);
      capture('rightShoulder', ['右肩', 'right shoulder', 'shoulder_r']);
      capture('leftArm', ['左腕', 'left arm', 'arm_l']);
      capture('rightArm', ['右腕', 'right arm', 'arm_r']);
      capture('leftElbow', ['左ひじ', '左肘', 'left elbow', 'elbow_l']);
      capture('rightElbow', ['右ひじ', '右肘', 'right elbow', 'elbow_r']);
      capture('leftWrist', ['左手首', '左手腕', 'left wrist', 'wrist_l']);
      capture('leftThumb0', ['左親指０', '左亲指0', 'left thumb0']);
      capture('leftThumb1', ['左親指１', '左亲指1', 'left thumb1']);
      capture('leftThumb2', ['左親指２', '左亲指2', 'left thumb2']);
      capture('leftIndex1', ['左人指１', '左食指1', 'left index1']);
      capture('leftIndex2', ['左人指２', '左食指2', 'left index2']);
      capture('leftIndex3', ['左人指３', '左食指3', 'left index3']);
      capture('leftMiddle1', ['左中指１', '左中指1', 'left middle1']);
      capture('leftMiddle2', ['左中指２', '左中指2', 'left middle2']);
      capture('leftMiddle3', ['左中指３', '左中指3', 'left middle3']);
      capture('leftRing1', ['左薬指１', '左无名指1', 'left ring1']);
      capture('leftRing2', ['左薬指２', '左无名指2', 'left ring2']);
      capture('leftRing3', ['左薬指３', '左无名指3', 'left ring3']);
      capture('leftPinky1', ['左小指１', '左小指1', 'left pinky1']);
      capture('leftPinky2', ['左小指２', '左小指2', 'left pinky2']);
      capture('leftPinky3', ['左小指３', '左小指3', 'left pinky3']);
      capture('leftEye', ['左目', '左眼', 'left eye', 'eye_l']);
      capture('rightEye', ['右目', '右眼', 'right eye', 'eye_r']);
    }

    this.camera.lowerRadiusLimit = Math.max(1.5, this.modelBounds.height * 0.28);
    this.camera.upperRadiusLimit = Math.max(30, this.modelBounds.height * 3.2);

    // Discover blink, smile, and selectable facial morph targets
    const allMorphs: MorphTarget[] = [];
    for (const mesh of container.meshes) {
      const mgr = mesh.morphTargetManager;
      if (!mgr) continue;
      for (let i = 0; i < mgr.numTargets; i++) {
        const t = mgr.getTarget(i);
        if (t) allMorphs.push(t);
      }
    }

    const matchMorphs = (patterns: string[]): MorphTarget[] => {
      for (const pat of patterns) {
        const exact = allMorphs.filter((m) => m.name === pat);
        if (exact.length > 0) return exact;
      }
      for (const pat of patterns) {
        const lower = pat.toLowerCase();
        const partial = allMorphs.filter((m) => m.name.toLowerCase().includes(lower));
        if (partial.length > 0) return partial;
      }
      return [];
    };

    this.blinkMorphs = matchMorphs(BLINK_PATTERNS);
    this.smileMorphs = matchMorphs(SMILE_PATTERNS);

    const discovered: MascotExpressionInfo[] = [];
    for (const preset of EXPRESSION_PRESET_CANDIDATES) {
      const targets = matchMorphs(preset.patterns);
      if (targets.length > 0) {
        const id = `exp-${discovered.length}`;
        this.expressionMap.set(id, targets);
        discovered.push({ id, label: preset.label });
      }
    }
    // If model uses custom Chinese morph names not in standard Japanese preset list, surface top 5 distinct morphs
    if (discovered.length === 0 && allMorphs.length > 0) {
      const seen = new Set<string>();
      for (const m of allMorphs) {
        const n = (m.name || '').trim();
        if (!n || seen.has(n) || BLINK_PATTERNS.some((p) => n.includes(p))) continue;
        seen.add(n);
        const sameName = allMorphs.filter((t) => t.name === n);
        const id = `exp-${discovered.length}`;
        this.expressionMap.set(id, sameName);
        discovered.push({ id, label: n.slice(0, 6) });
        if (discovered.length >= 5) break;
      }
    }
    this.expressionList = discovered;

    this.setFraming(this.framing);
    this.callbacks.onProgress?.(100);
    this.callbacks.onModelReady?.({
      name: displayName,
      expressions: [...this.expressionList],
    });
  }

  private enqueueSerializedLoad(seq: number, task: () => Promise<void>): Promise<void> {
    const run = async () => {
      if (this.disposed || seq !== this.loadSeq) return;
      await task();
    };
    const next = this.loadChain.then(run, run);
    this.loadChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async loadFromUrl(modelUrl: string, displayName = 'Marsha Rosenhart'): Promise<void> {
    if (this.disposed) return;
    const seq = ++this.loadSeq;
    return this.enqueueSerializedLoad(seq, async () => {
      const cleanUrl = modelUrl.trim();
      const lastSlash = cleanUrl.lastIndexOf('/');
      const rootUrl = lastSlash >= 0 ? cleanUrl.slice(0, lastSlash + 1) : '/';
      const fileName = lastSlash >= 0 ? cleanUrl.slice(lastSlash + 1) : cleanUrl;
      const ext = fileName.toLowerCase().endsWith('.pmd') ? '.pmd' : '.pmx';

      const materialBuilder = this.createAnimeMaterialBuilder();
      const container = await LoadAssetContainerAsync(fileName, this.scene, {
        rootUrl,
        pluginExtension: ext,
        onProgress: (ev) => {
          if (seq !== this.loadSeq || this.disposed) return;
          if (ev.lengthComputable && ev.total > 0) {
            this.callbacks.onProgress?.(Math.min(95, Math.round((ev.loaded / ev.total) * 100)));
          }
        },
        pluginOptions: {
          mmdmodel: {
            materialBuilder,
            useSdef: true,
            buildSkeleton: true,
            buildMorph: true,
            boundingBoxMargin: 12,
          },
        },
      });
      if (this.disposed || seq !== this.loadSeq) {
        container.dispose();
        return;
      }
      this.finalizeLoadedContainer(container, displayName);
    });
  }

  async loadFromZipFile(zipFile: File): Promise<void> {
    if (this.disposed) return;
    const seq = ++this.loadSeq;
    return this.enqueueSerializedLoad(seq, async () => {
      this.callbacks.onProgress?.(15);

      // Reuse shared MMD ZIP parser (UTF-8 / GBK / Shift-JIS, strips __MACOSX, enforces size/count limits before inflate)
      const archive = await parseMmdZipFile(zipFile);
      if (this.disposed || seq !== this.loadSeq) return;
      this.callbacks.onProgress?.(38);

      const modelEntry = archive.modelEntries[0];
      const lastSlash = modelEntry.path.lastIndexOf('/');
      const baseDir = lastSlash >= 0 ? modelEntry.path.slice(0, lastSlash + 1) : '';
      const baseParts = baseDir ? baseDir.slice(0, -1).split('/') : [];
      const modelBaseName = lastSlash >= 0 ? modelEntry.path.slice(lastSlash + 1) : modelEntry.path;
      const ext = modelBaseName.toLowerCase().endsWith('.pmd') ? '.pmd' : '.pmx';

      const toRelativeFromBase = (targetPath: string): string => {
        if (!baseDir) return normalizeRelativePath(targetPath);
        if (targetPath.startsWith(baseDir)) return normalizeRelativePath(targetPath.slice(baseDir.length));
        const targetParts = normalizeRelativePath(targetPath).split('/');
        let common = 0;
        while (common < baseParts.length && common < targetParts.length - 1 && baseParts[common] === targetParts[common]) {
          common++;
        }
        const ups = '../'.repeat(baseParts.length - common);
        return `${ups}${targetParts.slice(common).join('/')}`;
      };

      // Only keep allowed texture/asset files (skip .txt/.pdf/secondary .pmx to cut peak memory)
      const referenceFiles: IArrayBufferFile[] = [];
      for (const f of archive.allEntries) {
        if (f === modelEntry) continue;
        if (/\.(pmx|pmd)$/i.test(f.path)) continue;
        if (!ALLOWED_MMD_ASSET_EXT_RE.test(f.path)) continue;

        const rawBuf =
          f.bytes.byteOffset === 0 && f.bytes.byteLength === f.bytes.buffer.byteLength
            ? (f.bytes.buffer as ArrayBuffer)
            : f.bytes.slice().buffer;
        const seenRel = new Set<string>();
        for (const alias of f.aliases) {
          const relCandidates = [toRelativeFromBase(alias), normalizeRelativePath(alias)];
          for (const rel of relCandidates) {
            if (!rel || seenRel.has(rel)) continue;
            seenRel.add(rel);
            const name = rel.slice(rel.lastIndexOf('/') + 1);
            referenceFiles.push({
              relativePath: rel,
              mimeType: guessMmdMime(name),
              data: rawBuf,
            });
          }
        }
      }

      const modelCopy = new Uint8Array(modelEntry.bytes.byteLength);
      modelCopy.set(modelEntry.bytes);

      this.callbacks.onProgress?.(55);
      const materialBuilder = this.createAnimeMaterialBuilder();
      const container = await LoadAssetContainerAsync(modelCopy, this.scene, {
        rootUrl: '',
        pluginExtension: ext,
        pluginOptions: {
          mmdmodel: {
            materialBuilder,
            referenceFiles: referenceFiles as unknown as readonly File[],
            useSdef: true,
            buildSkeleton: true,
            buildMorph: true,
            boundingBoxMargin: 12,
          },
        },
      });
      if (this.disposed || seq !== this.loadSeq) {
        container.dispose();
        return;
      }
      const cleanName = modelBaseName.replace(/\.(pmx|pmd)$/i, '').replace(/配布用/g, '').trim() || 'MMD Model';
      this.finalizeLoadedContainer(container, cleanName);
    });
  }

  private applyBoneOffset(key: string, rx: number, ry: number, rz: number): void {
    const tracked = this.trackedBones[key];
    if (!tracked) return;
    Quaternion.FromEulerAnglesToRef(rx, ry, rz, this.scratchQ1);
    tracked.baseRot.multiplyToRef(this.scratchQ1, this.scratchQ2);
    tracked.bone.setRotationQuaternion(this.scratchQ2, 0);
  }

  private applyBoneSlerp(
    key: string,
    fromEuler: [number, number, number],
    toEuler: [number, number, number],
    weight: number
  ): void {
    const tracked = this.trackedBones[key];
    if (!tracked) return;
    const w = Math.max(0, Math.min(1, weight));
    Quaternion.FromEulerAnglesToRef(fromEuler[0], fromEuler[1], fromEuler[2], this.scratchQ1);
    Quaternion.FromEulerAnglesToRef(toEuler[0], toEuler[1], toEuler[2], this.scratchQ2);
    Quaternion.SlerpToRef(this.scratchQ1, this.scratchQ2, w, this.scratchQ3);
    tracked.baseRot.multiplyToRef(this.scratchQ3, this.scratchQ1);
    tracked.bone.setRotationQuaternion(this.scratchQ1, 0);
  }

  private updateProceduralRig(dt: number): void {
    if (!this.container) return;

    this.elapsedSec += dt;
    const smoothFactor = 1 - Math.exp(-dt * 8.5);
    this.pointerSmoothX += (this.pointerTargetX - this.pointerSmoothX) * smoothFactor;
    this.pointerSmoothY += (this.pointerTargetY - this.pointerSmoothY) * smoothFactor;

    if (this.tapBoost > 0) {
      this.tapBoost = Math.max(0, this.tapBoost - dt * 1.55);
    }
    if (this.saluteBoost > 0) {
      this.saluteBoost = Math.max(0, this.saluteBoost - dt * 0.92);
    }

    // St. Pavlov Foundation "May the peace be with us." left-fist-over-heart salute envelope (2.7s total)
    let peaceTarget = 0;
    if (this.peaceSaluteTimer >= 0) {
      this.peaceSaluteTimer += dt;
      const t = this.peaceSaluteTimer;
      const riseDur = 0.52;
      const holdEnd = 2.08;
      const totalDur = 2.7;
      if (t >= totalDur) {
        this.peaceSaluteTimer = -1;
        peaceTarget = 0;
      } else if (t < riseDur) {
        const u = t / riseDur;
        peaceTarget = 1 - Math.pow(1 - u, 3);
      } else if (t <= holdEnd) {
        peaceTarget = 1;
      } else {
        const u = (t - holdEnd) / (totalDur - holdEnd);
        peaceTarget = 1 - (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
      }
      this.peaceSaluteNeedsReset = true;
    }

    const poseBlend = 1 - Math.exp(-dt * 14);
    this.peaceWeightCurrent += (peaceTarget - this.peaceWeightCurrent) * poseBlend;
    if (peaceTarget === 0 && this.peaceWeightCurrent < 0.001) this.peaceWeightCurrent = 0;
    const peaceWeight = this.peaceWeightCurrent;

    const saluteBowTarget = Math.sin(this.saluteBoost * Math.PI);
    this.saluteBowCurrent += (saluteBowTarget - this.saluteBowCurrent) * poseBlend;
    if (saluteBowTarget === 0 && this.saluteBowCurrent < 0.001) this.saluteBowCurrent = 0;
    const saluteBow = this.saluteBowCurrent;

    const breath = this.reducedMotion ? 0 : Math.sin(this.elapsedSec * 1.55);
    const sway = this.reducedMotion ? 0 : Math.sin(this.elapsedSec * 0.72);
    const tapNod = Math.sin(this.tapBoost * Math.PI) * 0.12;

    // Right arm stays in natural relaxed posture centered cleanly between cloak & tunic hips
    const armBreath = breath * 0.003;
    this.applyBoneOffset('rightShoulder', 0, -0.04, 0.03);
    this.applyBoneOffset('rightArm', 0.02, -0.16, 0.57 - armBreath);
    this.applyBoneOffset('rightElbow', -0.06, -0.08, -0.07);

    // Left arm: Slerps smoothly into Sonetto's "May the peace be with us." left-fist-over-heart salute
    const restLeftShoulder: [number, number, number] = [0, 0.04, -0.03];
    const restLeftArm: [number, number, number] = [0.02, 0.16, -0.57 + armBreath];
    const restLeftElbow: [number, number, number] = [-0.06, 0.08, 0.07];
    const restLeftWrist: [number, number, number] = [0, 0, 0];

    if (peaceWeight > 0.001) {
      const holdMicro = breath * 0.006 * peaceWeight;
      this.applyBoneSlerp('leftShoulder', restLeftShoulder, [0, 0.121, -0.072], peaceWeight);
      this.applyBoneSlerp('leftArm', restLeftArm, [0.148, 0.839, -0.303 + holdMicro], peaceWeight);
      this.applyBoneSlerp('leftElbow', restLeftElbow, [0.679, 2.386, 1.576 - holdMicro], peaceWeight);
      this.applyBoneSlerp('leftWrist', restLeftWrist, [0.6, -0.062, -0.239], peaceWeight);

      // Gentle solemn fist over upper chest (back of hand facing forward, palm facing chest)
      this.applyBoneOffset('leftIndex1', 0, 0, -1.42 * peaceWeight);
      this.applyBoneOffset('leftIndex2', 0, 0, -1.52 * peaceWeight);
      this.applyBoneOffset('leftIndex3', 0, 0, -1.2 * peaceWeight);

      this.applyBoneOffset('leftMiddle1', 0, 0, -1.45 * peaceWeight);
      this.applyBoneOffset('leftMiddle2', 0, 0, -1.55 * peaceWeight);
      this.applyBoneOffset('leftMiddle3', 0, 0, -1.22 * peaceWeight);

      this.applyBoneOffset('leftRing1', 0, 0, -1.48 * peaceWeight);
      this.applyBoneOffset('leftRing2', 0, 0, -1.55 * peaceWeight);
      this.applyBoneOffset('leftRing3', 0, 0, -1.25 * peaceWeight);

      this.applyBoneOffset('leftPinky1', 0, 0, -1.5 * peaceWeight);
      this.applyBoneOffset('leftPinky2', 0, 0, -1.55 * peaceWeight);
      this.applyBoneOffset('leftPinky3', 0, 0, -1.25 * peaceWeight);

      this.applyBoneOffset('leftThumb0', 0.175 * peaceWeight, 0.075 * peaceWeight, -0.07 * peaceWeight);
      this.applyBoneOffset('leftThumb1', -0.955 * peaceWeight, -0.58 * peaceWeight, 0.03 * peaceWeight);
      this.applyBoneOffset('leftThumb2', 0, -0.18 * peaceWeight, -0.35 * peaceWeight);
    } else {
      this.applyBoneOffset('leftShoulder', ...restLeftShoulder);
      this.applyBoneOffset('leftArm', ...restLeftArm);
      this.applyBoneOffset('leftElbow', ...restLeftElbow);
      if (this.peaceSaluteNeedsReset) {
        this.peaceSaluteNeedsReset = false;
        const resetKeys = [
          'leftWrist',
          'leftThumb0',
          'leftThumb1',
          'leftThumb2',
          'leftIndex1',
          'leftIndex2',
          'leftIndex3',
          'leftMiddle1',
          'leftMiddle2',
          'leftMiddle3',
          'leftRing1',
          'leftRing2',
          'leftRing3',
          'leftPinky1',
          'leftPinky2',
          'leftPinky3',
        ];
        for (const rk of resetKeys) {
          this.applyBoneOffset(rk, 0, 0, 0);
        }
      }
    }

    // Subtle breathing + clamped upper-torso follow toward cursor (Babylon LH: -ry turns right, +rx tilts up)
    const rawYaw = this.reducedMotion ? 0 : -this.pointerSmoothX * 0.48 + peaceWeight * 0.08;
    const rawPitch =
      this.reducedMotion ? 0 : -this.pointerSmoothY * 0.30 - tapNod - saluteBow * 0.19 - peaceWeight * 0.045;
    const rawRoll = this.reducedMotion ? 0 : -this.pointerSmoothX * 0.085 + peaceWeight * 0.04;
    const lookYaw = Math.max(-0.52, Math.min(0.52, rawYaw));
    const lookPitch = Math.max(-0.36, Math.min(0.34, rawPitch));
    const lookRoll = Math.max(-0.12, Math.min(0.12, rawRoll));

    const eyeYaw = this.reducedMotion ? 0 : Math.max(-0.22, Math.min(0.22, -this.pointerSmoothX * 0.2));
    const eyePitch = this.reducedMotion ? 0 : Math.max(-0.12, Math.min(0.12, -this.pointerSmoothY * 0.11));

    this.applyBoneOffset('upperBody', breath * 0.014 - saluteBow * 0.06, sway * 0.016, sway * 0.008);
    this.applyBoneOffset(
      'upperBody2',
      breath * 0.018 + lookPitch * 0.12 - saluteBow * 0.12,
      lookYaw * 0.20,
      lookRoll * 0.25
    );

    // Expressive cursor Look-At across neck, head & cursor-only eyes (prevents eyelid clipping on salute bow)
    this.applyBoneOffset('neck', lookPitch * 0.42, lookYaw * 0.42, lookRoll * 0.35);
    this.applyBoneOffset('head', lookPitch * 0.58, lookYaw * 0.58, lookRoll * 0.65);
    this.applyBoneOffset('leftEye', eyePitch, eyeYaw, 0);
    this.applyBoneOffset('rightEye', eyePitch, eyeYaw, 0);

    // Natural randomized blinking (skipped when an explicit eye expression is selected)
    let blinkWeight = 0;
    if (!this.reducedMotion && !this.activeExpressionId) {
      if (this.blinkTimer < 0 && this.elapsedSec >= this.nextBlinkAt) {
        this.blinkTimer = 0;
      }
      if (this.blinkTimer >= 0) {
        this.blinkTimer += dt;
        const duration = 0.18;
        if (this.blinkTimer >= duration) {
          this.blinkTimer = -1;
          this.nextBlinkAt = this.elapsedSec + 2.6 + Math.random() * 3.8;
        } else {
          blinkWeight = Math.sin((this.blinkTimer / duration) * Math.PI);
        }
      }
    }
    for (const m of this.blinkMorphs) {
      m.influence = blinkWeight;
    }

    // Expression morph blending (knightly & peace salutes add subtle serene warmth when no explicit expression is locked)
    const saluteSmile = !this.activeExpressionId ? Math.max(saluteBow * 0.48, peaceWeight * 0.36) : 0;
    const tapSmile =
      this.expressionMap.size === 0 ? Math.max(Math.sin(this.tapBoost * Math.PI) * 0.85, saluteSmile) : 0;
    for (const [id, morphs] of this.expressionMap.entries()) {
      const isActive = id === this.activeExpressionId;
      for (const m of morphs) {
        if (this.blinkMorphs.includes(m)) continue;
        const isSmileTarget = this.smileMorphs.includes(m);
        const targetVal = isActive ? 0.92 : isSmileTarget ? saluteSmile : 0;
        m.influence += (targetVal - m.influence) * Math.min(1, dt * 10);
      }
    }
    if (this.expressionMap.size === 0 && this.smileMorphs.length > 0) {
      for (const m of this.smileMorphs) {
        m.influence += (tapSmile - m.influence) * Math.min(1, dt * 10);
      }
    }
  }

  setFraming(mode: MascotFraming): void {
    this.framing = mode;
    const { minY, height, centerX, centerZ } = this.modelBounds;
    // Exact perspective framing for vertical fov = 0.52 rad (visible height ≈ 0.532 * radius)
    if (mode === 'full') {
      this.camera.setTarget(new Vector3(centerX, minY + height * 0.51, centerZ));
      this.camera.radius = height * 2.16;
      this.camera.alpha = this.cameraAlphaBase;
      this.camera.beta = Math.PI / 2 - 0.02;
    } else if (mode === 'closeup') {
      this.camera.setTarget(new Vector3(centerX, minY + height * 0.875, centerZ));
      this.camera.radius = height * 0.52;
      this.camera.alpha = this.cameraAlphaBase;
      this.camera.beta = Math.PI / 2 - 0.01;
    } else {
      // 'upper': crisp waist-up mascot framing with headroom above hair
      this.camera.setTarget(new Vector3(centerX, minY + height * 0.74, centerZ));
      this.camera.radius = height * 1.04;
      this.camera.alpha = this.cameraAlphaBase;
      this.camera.beta = this.cameraBetaBase;
    }
  }

  getFraming(): MascotFraming {
    return this.framing;
  }

  setExpression(id: string | null): void {
    this.activeExpressionId = id && this.expressionMap.has(id) ? id : null;
  }

  getExpressions(): MascotExpressionInfo[] {
    return [...this.expressionList];
  }

  triggerTapReaction(): void {
    this.tapBoost = 1;
  }

  triggerSaluteReaction(): void {
    if (this.peaceSaluteTimer >= 0 && this.peaceSaluteTimer < 2.08) {
      // Smoothly transition Peace Salute into its descent phase instead of 1-frame snap
      this.peaceSaluteTimer = 2.08;
    }
    this.saluteBoost = 1;
  }

  triggerPeaceSaluteReaction(): void {
    this.saluteBoost = 0;
    if (this.peaceSaluteTimer >= 0.52 && this.peaceSaluteTimer <= 2.08) {
      // Already held over chest: extend hold smoothly without teleporting back to hip
      this.peaceSaluteTimer = 0.52;
    } else if (this.peaceSaluteTimer < 0 || this.peaceSaluteTimer > 2.08) {
      this.peaceSaluteTimer = 0;
    }
  }

  setTheme(isDark: boolean): void {
    // Soft anime lighting harmonized with both Dark obsidian and Light surfaces
    this.hemiLight.intensity = isDark ? 1.04 : 1.15;
    this.keyLight.intensity = isDark ? 0.44 : 0.52;
    this.rimLight.intensity = isDark ? 0.4 : 0.28;
  }

  pause(): void {
    this.paused = true;
    this.stopRenderLoop();
  }

  resume(): void {
    if (this.disposed) return;
    this.paused = false;
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
    this.engine.resize();
    this.startRenderLoop();
  }

  resize(): void {
    if (!this.disposed) {
      this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
      this.engine.resize();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopRenderLoop();
    this.reducedMotionMql?.removeEventListener('change', this.onReducedMotionChangeBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    document.documentElement.removeEventListener('pointerleave', this.onWindowBlurBound);
    this.canvas.removeEventListener('wheel', this.onCanvasWheelBound);
    this.clearCurrentModel();
    this.scene.dispose();
    this.engine.dispose();
  }
}
