import { unzip } from 'fflate';

export const ALLOWED_MMD_ASSET_EXT_RE = /\.(pmx|pmd|vmd|vpd|png|jpe?g|webp|bmp|tga|sph|spa)$/i;
export const MAX_MMD_FILE_BYTES = 48 * 1024 * 1024;
export const MAX_MMD_BUNDLE_FILES = 500;
export const MAX_MMD_R2_KEY_LENGTH = 240;
export const MAX_MMD_ZIP_BYTES = 256 * 1024 * 1024;
export const MAX_MMD_TOTAL_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function hasUnsafePathSegment(relPath: string): boolean {
  if (!relPath || CONTROL_CHAR_RE.test(relPath) || /^[a-zA-Z]:/.test(relPath)) return true;
  return relPath.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.tga': 'image/x-tga',
  '.sph': 'image/png',
  '.spa': 'image/png',
  '.pmx': 'application/octet-stream',
  '.pmd': 'application/octet-stream',
  '.vmd': 'application/octet-stream',
  '.vpd': 'application/octet-stream',
};

export function guessMmdMime(name: string): string {
  const m = name.toLowerCase().match(/(\.[a-z0-9]+)$/);
  return (m && MIME_BY_EXT[m[1]]) || 'application/octet-stream';
}

export function normalizeRelativePath(rawPath: string): string {
  let clean = rawPath.replace(/\\/g, '/').trim();
  while (clean.startsWith('./') || clean.startsWith('/')) {
    clean = clean.startsWith('./') ? clean.slice(2) : clean.slice(1);
  }
  return clean;
}

/**
 * Re-decode ZIP entry paths safely across UTF-8, GBK (Chinese Windows ZIPs),
 * and Shift-JIS (Japanese Windows ZIPs).
 */
export function decodeZipRawNameCandidates(rawName: string): string[] {
  const cleanRaw = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  let hasHighLatin1 = false;
  let hasAbove255 = false;
  for (let i = 0; i < cleanRaw.length; i++) {
    const code = cleanRaw.charCodeAt(i);
    if (code > 0xff) {
      hasAbove255 = true;
      break;
    }
    if (code >= 0x80) hasHighLatin1 = true;
  }
  if (hasAbove255 || !hasHighLatin1) return [cleanRaw];

  const rawBytes = new Uint8Array(cleanRaw.length);
  for (let i = 0; i < cleanRaw.length; i++) {
    rawBytes[i] = cleanRaw.charCodeAt(i) & 0xff;
  }

  const out: string[] = [];
  const pushUnique = (s: string) => {
    const norm = s.replace(/\\/g, '/').replace(/^\/+/, '');
    if (norm && !out.includes(norm)) out.push(norm);
  };

  try {
    pushUnique(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
  } catch {
    let gbkText = '';
    let sjisText = '';
    try {
      gbkText = new TextDecoder('gbk', { fatal: true }).decode(rawBytes);
    } catch {}
    try {
      sjisText = new TextDecoder('shift-jis', { fatal: true }).decode(rawBytes);
    } catch {}

    // Prefer Shift-JIS first if it cleanly yields Japanese hiragana/katakana
    const sjisHasKana = /[\u3040-\u30ff]/.test(sjisText);
    const gbkHasKana = /[\u3040-\u30ff]/.test(gbkText);
    if (sjisText && sjisHasKana && !gbkHasKana) {
      pushUnique(sjisText);
      if (gbkText) pushUnique(gbkText);
    } else {
      if (gbkText) pushUnique(gbkText);
      if (sjisText) pushUnique(sjisText);
    }
  }
  pushUnique(cleanRaw);
  return out;
}

export interface ParsedMmdZipEntry {
  /** Normalized full path inside the ZIP archive */
  path: string;
  /** All decoded path aliases (for reference resolution) */
  aliases: string[];
  bytes: Uint8Array;
}

export interface PreparedMmdUploadFile {
  /** Relative path from the selected .pmx/.pmd directory (e.g. "model.pmx", "textures/body.png") */
  relPath: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ParsedMmdZipArchive {
  allEntries: ParsedMmdZipEntry[];
  modelEntries: ParsedMmdZipEntry[];
}

export async function parseMmdZipFile(zipFile: File): Promise<ParsedMmdZipArchive> {
  if (typeof zipFile.size === 'number' && zipFile.size > MAX_MMD_ZIP_BYTES) {
    throw new Error(`压缩包体积超出上限（最大 ${Math.round(MAX_MMD_ZIP_BYTES / 1024 / 1024)} MB）`);
  }
  const buffer = new Uint8Array(await zipFile.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new Error('压缩包为空或格式不受支持');
  }
  if (buffer.byteLength > MAX_MMD_ZIP_BYTES) {
    throw new Error(`压缩包体积超出上限（最大 ${Math.round(MAX_MMD_ZIP_BYTES / 1024 / 1024)} MB）`);
  }

  let keptFiles = 0;
  let totalUncompressed = 0;
  let limitError: string | null = null;

  const unzipped = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(
      buffer,
      {
        filter(file) {
          if (limitError) return false;
          if (!file.name || file.name.endsWith('/')) return false;
          const candidates = decodeZipRawNameCandidates(file.name);
          const primaryPath = normalizeRelativePath(candidates[0] || file.name);
          if (!primaryPath || primaryPath.startsWith('__MACOSX/') || primaryPath.includes('/__MACOSX/')) {
            return false;
          }
          if (hasUnsafePathSegment(primaryPath)) return false;
          if (!ALLOWED_MMD_ASSET_EXT_RE.test(primaryPath)) return false;

          const origSize = Number(file.originalSize) || 0;
          if (origSize > MAX_MMD_FILE_BYTES) {
            limitError = `压缩包内单文件体积超出上限（最大 ${Math.round(MAX_MMD_FILE_BYTES / 1024 / 1024)} MB）：${primaryPath}`;
            return false;
          }
          keptFiles += 1;
          if (keptFiles > MAX_MMD_BUNDLE_FILES) {
            limitError = `压缩包内模型资源文件数量超出上限（最多 ${MAX_MMD_BUNDLE_FILES} 个）`;
            return false;
          }
          totalUncompressed += origSize;
          if (totalUncompressed > MAX_MMD_TOTAL_UNCOMPRESSED_BYTES) {
            limitError = `压缩包解压总大小超出安全上限（最大 ${Math.round(MAX_MMD_TOTAL_UNCOMPRESSED_BYTES / 1024 / 1024)} MB）`;
            return false;
          }
          return true;
        },
      },
      (err, data) => {
        if (err) reject(err);
        else resolve(data);
      }
    );
  });

  if (limitError) {
    throw new Error(limitError);
  }

  const rawEntries = Object.entries(unzipped);
  if (rawEntries.length === 0) {
    throw new Error('压缩包内未找到有效的 .pmx / .pmd 或贴图文件');
  }

  const allEntries: ParsedMmdZipEntry[] = [];
  let verifiedBytes = 0;
  for (const [rawName, bytes] of rawEntries) {
    if (!bytes || bytes.byteLength === 0 || rawName.endsWith('/')) continue;
    if (bytes.byteLength > MAX_MMD_FILE_BYTES) {
      throw new Error(`单文件体积超出上限（最大 ${Math.round(MAX_MMD_FILE_BYTES / 1024 / 1024)} MB）`);
    }
    verifiedBytes += bytes.byteLength;
    if (verifiedBytes > MAX_MMD_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(`压缩包解压总大小超出安全上限（最大 ${Math.round(MAX_MMD_TOTAL_UNCOMPRESSED_BYTES / 1024 / 1024)} MB）`);
    }
    const candidates = decodeZipRawNameCandidates(rawName)
      .map(normalizeRelativePath)
      .filter((p) => Boolean(p) && !hasUnsafePathSegment(p));
    const primaryPath = candidates[0];
    if (!primaryPath || primaryPath.startsWith('__MACOSX/') || primaryPath.includes('/__MACOSX/')) continue;
    if (!ALLOWED_MMD_ASSET_EXT_RE.test(primaryPath)) continue;
    allEntries.push({ path: primaryPath, aliases: candidates, bytes });
  }

  const modelEntries = allEntries
    .filter((f) => /\.(pmx|pmd)$/i.test(f.path))
    .sort((a, b) => {
      // Prefer .pmx over .pmd, then shallower path
      const aPmx = a.path.toLowerCase().endsWith('.pmx') ? 0 : 1;
      const bPmx = b.path.toLowerCase().endsWith('.pmx') ? 0 : 1;
      if (aPmx !== bPmx) return aPmx - bPmx;
      return a.path.split('/').length - b.path.split('/').length;
    });

  if (modelEntries.length === 0) {
    throw new Error('压缩包内未找到 .pmx 或 .pmd 模型文件');
  }

  return { allEntries, modelEntries };
}

/**
 * Extract only the selected .pmx/.pmd entry and allowed relative texture/asset
 * files so uploads stay compact and clean. If the selected model sits in a
 * subfolder while textures live in sibling/parent folders (e.g. models/a.pmx +
 * textures/b.png), preserves their shared relative hierarchy. Always places the
 * entry .pmx/.pmd file LAST so interrupted uploads never publish a partial model.
 */
export function buildUploadBundleForModel(
  archive: ParsedMmdZipArchive,
  selectedModelPath: string
): {
  entryRelPath: string;
  suggestedName: string;
  files: PreparedMmdUploadFile[];
  totalBytes: number;
} {
  const modelEntry =
    archive.modelEntries.find((m) => m.path === selectedModelPath) || archive.modelEntries[0];
  const lastSlash = modelEntry.path.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? modelEntry.path.slice(0, lastSlash + 1) : '';

  const allowedAssets = archive.allEntries.filter(
    (entry) =>
      entry !== modelEntry &&
      !hasUnsafePathSegment(entry.path) &&
      !/\.(pmx|pmd)$/i.test(entry.path) &&
      ALLOWED_MMD_ASSET_EXT_RE.test(entry.path)
  );

  // If all allowed assets live under baseDir, strip baseDir directly; otherwise
  // compute the longest common directory prefix shared by the model and its assets.
  let stripPrefix = baseDir;
  if (baseDir && allowedAssets.some((entry) => !entry.path.startsWith(baseDir))) {
    const allPaths = [modelEntry.path, ...allowedAssets.map((e) => e.path)];
    let commonDirs = allPaths[0].split('/').slice(0, -1);
    for (let i = 1; i < allPaths.length && commonDirs.length > 0; i++) {
      const dirs = allPaths[i].split('/').slice(0, -1);
      let k = 0;
      while (k < commonDirs.length && k < dirs.length && commonDirs[k] === dirs[k]) {
        k++;
      }
      commonDirs = commonDirs.slice(0, k);
    }
    stripPrefix = commonDirs.length > 0 ? `${commonDirs.join('/')}/` : '';
  }

  const entryRelPath = normalizeRelativePath(
    stripPrefix && modelEntry.path.startsWith(stripPrefix)
      ? modelEntry.path.slice(stripPrefix.length)
      : modelEntry.path
  );
  const entryBaseName = entryRelPath.slice(entryRelPath.lastIndexOf('/') + 1);
  const suggestedName = entryBaseName.replace(/\.(pmx|pmd)$/i, '').trim() || '3D 模型';

  const files: PreparedMmdUploadFile[] = [];
  const seen = new Set<string>();

  const pushFile = (relPath: string, bytes: Uint8Array) => {
    const clean = normalizeRelativePath(relPath);
    if (!clean || clean.includes('//') || hasUnsafePathSegment(clean) || seen.has(clean)) return;
    if (!ALLOWED_MMD_ASSET_EXT_RE.test(clean)) return;
    seen.add(clean);
    files.push({
      relPath: clean,
      mimeType: guessMmdMime(clean),
      bytes,
    });
  };

  for (const entry of allowedAssets) {
    if (stripPrefix && !entry.path.startsWith(stripPrefix)) continue;
    const rel = stripPrefix ? entry.path.slice(stripPrefix.length) : entry.path;
    pushFile(rel, entry.bytes);
  }

  // Always upload the entry .pmx/.pmd file last after all textures succeed
  pushFile(entryRelPath, modelEntry.bytes);

  const totalBytes = files.reduce((sum, f) => sum + f.bytes.byteLength, 0);
  return { entryRelPath, suggestedName, files, totalBytes };
}
