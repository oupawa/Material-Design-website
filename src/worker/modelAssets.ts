// Shared by the admin upload workflow and the public model status route.
// Previews can run without production storage, and older bindings still work.
export interface ModelBindings {
  MODEL_R2?: Cloudflare.Env['MODEL_R2'];
  'sonetto-model-base'?: R2Bucket;
  MODEL_ASSET_ENTRY?: string;
}

export const DEFAULT_MODEL_R2_ENTRY = 'mmd/marsha/Marsha Rosenhart配布用.pmx';
export const MODEL_R2_MANIFEST_KEY = 'mmd/_manifest.json';
export const MAX_MODEL_FILE_BYTES = 48 * 1024 * 1024; // 48 MB per individual asset file
export const MAX_MODEL_MANIFEST_FILES = 500;
const ALLOWED_MODEL_ASSET_EXT_RE = /\.(pmx|pmd|vmd|vpd|png|jpe?g|webp|bmp|tga|sph|spa)$/i;

export interface ModelR2Manifest {
  version: 1;
  modelName: string;
  entryKey: string;
  files: Array<{ key: string; size: number }>;
  totalBytes: number;
  updatedAt: string;
}

export function buildModelAssetUrl(entryKey: string): string {
  const encodedPath = entryKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `/api/model-asset/${encodedPath}`;
}

export async function readModelR2Manifest(bucket: R2Bucket, strict = false): Promise<ModelR2Manifest | null> {
  try {
    const obj = await bucket.get(MODEL_R2_MANIFEST_KEY);
    if (!obj) return null;
    const raw = (await new Response(obj.body).json()) as Partial<ModelR2Manifest>;
    const validEntry = typeof raw?.entryKey === 'string' && normalizeModelR2Key(raw.entryKey, true);
    if (!validEntry || (strict && (!Array.isArray(raw.files) || raw.version !== 1))) {
      throw new Error('模型清单不完整，请先检查 R2 中的清单文件。');
    }
    return {
      version: 1,
      modelName: typeof raw.modelName === 'string' && raw.modelName.trim() ? raw.modelName.trim() : '3D 模型',
      entryKey: validEntry,
      files: Array.isArray(raw.files) ? raw.files : [],
      totalBytes: Number.isFinite(raw.totalBytes) ? Number(raw.totalBytes) : 0,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    };
  } catch (err) {
    if (strict) throw err;
    return null;
  }
}

export const MODEL_VERSION_DIR = /^mmd\/v-[a-z0-9_-]{3,40}\/$/;

export function modelVersionPrefix(entryKey: string): string | null {
  const prefix = entryKey.split('/').slice(0, 2).join('/') + '/';
  return MODEL_VERSION_DIR.test(prefix) ? prefix : null;
}

export async function deleteModelFiles(bucket: R2Bucket, prefix: string, keys: unknown[]): Promise<number> {
  if (!MODEL_VERSION_DIR.test(prefix)) throw new Error('无法清理未托管的模型目录。');
  const owned = new Set<string>();
  for (const key of keys) {
    if (typeof key === 'string' && key.startsWith(prefix) && normalizeModelR2Key(key, true) === key) {
      owned.add(key);
    }
  }
  if (owned.size) await bucket.delete([...owned]);
  return owned.size;
}

export async function removeManifestFiles(bucket: R2Bucket, manifest: ModelR2Manifest): Promise<number> {
  const prefix = modelVersionPrefix(manifest.entryKey);
  if (!prefix) return 0;
  return deleteModelFiles(bucket, prefix, [manifest.entryKey, ...manifest.files.map((file) => file?.key)]);
}

export function getModelR2Bucket(env: ModelBindings): R2Bucket | undefined {
  return env.MODEL_R2 || env['sonetto-model-base'];
}

export async function resolveActiveModelStatus(env: ModelBindings): Promise<{
  available: boolean;
  reason?: string;
  entryKey: string;
  modelName: string;
  modelUrl: string;
  manifest: ModelR2Manifest | null;
}> {
  const fallbackEntry =
    normalizeModelR2Key(env.MODEL_ASSET_ENTRY?.trim() || DEFAULT_MODEL_R2_ENTRY, true) || DEFAULT_MODEL_R2_ENTRY;
  const bucket = getModelR2Bucket(env);
  if (!bucket) {
    return { available: false, reason: 'r2_unbound', entryKey: fallbackEntry, modelName: '', modelUrl: '', manifest: null };
  }
  try {
    const manifest = await readModelR2Manifest(bucket);
    const entryKey = manifest?.entryKey || fallbackEntry;
    const head = await bucket.head(entryKey);
    if (head) {
      return {
        available: true,
        entryKey,
        modelName: manifest?.modelName || entryKey.split('/').pop()?.replace(/\.(pmx|pmd)$/i, '') || '3D 模型',
        modelUrl: buildModelAssetUrl(entryKey),
        manifest,
      };
    }

    // Fallback: paginated auto-discovery of manually uploaded .pmx / .pmd anywhere in R2
    // (explicitly skips unreferenced mmd/v-* staging folders so partial admin uploads never go live)
    const candidates: string[] = [];
    let cursor: string | undefined = undefined;
    for (let page = 0; page < 5; page++) {
      const listed = await bucket.list({ cursor, limit: 500 });
      for (const obj of listed.objects) {
        const k = obj.key;
        if (/^mmd\/v-[^/]+\//i.test(k)) continue;
        if (/\.(pmx|pmd)$/i.test(k) && Boolean(normalizeModelR2Key(k, true))) {
          candidates.push(k);
        }
      }
      if (!listed.truncated || !listed.cursor) break;
      cursor = listed.cursor;
    }

    const discovered = candidates.sort((a, b) => {
      const aPmx = a.toLowerCase().endsWith('.pmx') ? 0 : 1;
      const bPmx = b.toLowerCase().endsWith('.pmx') ? 0 : 1;
      if (aPmx !== bPmx) return aPmx - bPmx;
      return a.split('/').length - b.split('/').length;
    })[0];

    if (discovered) {
      const cleanName = discovered.split('/').pop()?.replace(/\.(pmx|pmd)$/i, '') || '3D 模型';
      return {
        available: true,
        entryKey: discovered,
        modelName: cleanName,
        modelUrl: buildModelAssetUrl(discovered),
        manifest,
      };
    }

    return {
      available: false,
      reason: 'model_missing',
      entryKey,
      modelName: manifest?.modelName || '',
      modelUrl: '',
      manifest,
    };
  } catch {
    return { available: false, reason: 'r2_error', entryKey: fallbackEntry, modelName: '', modelUrl: '', manifest: null };
  }
}

export function guessModelAssetContentType(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.tga')) return 'image/x-tga';
  if (lower.endsWith('.sph') || lower.endsWith('.spa')) return 'image/png';
  return 'application/octet-stream';
}

function safeDecodeUriPath(rawPath: string): string | null {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    // Gracefully decode valid %XX escapes while preserving literal '%' (e.g. "shadow_50%.png")
    try {
      return rawPath.replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
        try {
          return decodeURIComponent(seq);
        } catch {
          return seq;
        }
      });
    } catch {
      return null;
    }
  }
}

export function normalizeModelR2Key(rawPath: string, alreadyDecoded = false): string | null {
  const decoded = alreadyDecoded ? rawPath : safeDecodeUriPath(rawPath);
  if (decoded === null) return null;
  const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (
    !normalized ||
    normalized.length > 240 ||
    normalized.includes('//') ||
    /[\x00-\x1f\x7f]/.test(normalized)
  ) {
    return null;
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }
  if (!ALLOWED_MODEL_ASSET_EXT_RE.test(normalized)) {
    return null;
  }
  return normalized;
}
