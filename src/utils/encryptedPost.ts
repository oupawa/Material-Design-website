export interface EncryptedPayload {
  salt: string;
  iv: string;
  ciphertext: string;
  iterations?: number;
}

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const LEGACY_PBKDF2_ITERATIONS = 100_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j]);
    }
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64.replace(/\s+/g, ''));
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Minimal, safe Markdown-to-HTML renderer for encrypted posts.
 * Normalizes CRLF, preserves `$` sequences inside code blocks, and emits standard
 * `<pre class="astro-code" data-language="...">` blocks so `enhanceArticleDom()`
 * automatically attaches copy buttons and Mermaid diagram rendering after unlock.
 */
export function renderEncryptedMarkdownToHtml(rawMd: string): string {
  const normalized = (rawMd || '').replace(/\r\n?/g, '\n');
  const escaped = normalized.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const codeBlocks: string[] = [];
  let html = escaped.replace(/```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g, (_, rawLang, code) => {
    const idx = codeBlocks.length;
    const lang = (String(rawLang || 'text').trim().toLowerCase() || 'text').replace(/[^a-z0-9_-]/g, '');
    const cleanCode = String(code || '').replace(/\n$/, '');
    codeBlocks.push(`<pre class="astro-code" data-language="${lang}"><code>${cleanCode}</code></pre>`);
    return `\n\n@@CODEBLOCK_${idx}@@\n\n`;
  });

  html = html
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');

  html = html
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^@@CODEBLOCK_\d+@@$/.test(trimmed)) return trimmed;
      if (/^<h[1-3]>/.test(trimmed)) return trimmed;

      const lines = trimmed.split('\n');
      if (lines.every((l) => /^&gt;\s?/.test(l))) {
        const inner = lines.map((l) => l.replace(/^&gt;\s?/, '')).join('<br/>');
        return `<blockquote><p>${inner}</p></blockquote>`;
      }
      if (lines.every((l) => /^[-*]\s+/.test(l))) {
        const items = lines.map((l) => `<li>${l.replace(/^[-*]\s+/, '')}</li>`).join('');
        return `<ul>${items}</ul>`;
      }
      if (lines.every((l) => /^\d+\.\s+/.test(l))) {
        const items = lines.map((l) => `<li>${l.replace(/^\d+\.\s+/, '')}</li>`).join('');
        return `<ol>${items}</ol>`;
      }
      return `<p>${trimmed.replace(/\n/g, '<br/>')}</p>`;
    })
    .filter(Boolean)
    .join('\n');

  codeBlocks.forEach((blk, idx) => {
    html = html.replace(`@@CODEBLOCK_${idx}@@`, () => blk);
  });
  return html;
}

/**
 * Isomorphic PBKDF2-SHA256 + AES-256-GCM encryption (works in Browser, Cloudflare Workers, and Node 20+).
 */
export async function encryptPostHtmlPayload(
  plainHtml: string,
  password: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS
): Promise<EncryptedPayload> {
  const subtle = globalThis.crypto.subtle;
  const encoder = new TextEncoder();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));

  const keyMaterial = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plainHtml));
  return {
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iterations,
  };
}

/**
 * Isomorphic AES-256-GCM decryption supporting both 600k (v2) and legacy 100k (v1) PBKDF2 payloads.
 */
export async function decryptPostHtmlPayload(
  payload: EncryptedPayload,
  password: string
): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const encoder = new TextEncoder();
  const iterations =
    typeof payload.iterations === 'number' && payload.iterations >= 100_000 && payload.iterations <= 2_000_000
      ? Math.floor(payload.iterations)
      : LEGACY_PBKDF2_ITERATIONS;

  const keyMat = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(payload.salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(payload.iv) },
    key,
    base64ToBytes(payload.ciphertext)
  );
  return new TextDecoder().decode(plain);
}
