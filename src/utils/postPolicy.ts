export const POST_PASSWORD_MAX = 128;
export const KV_PLACEHOLDER = '<!-- Private post content stored securely in Cloudflare KV -->';
export const INLINE_PLACEHOLDER = '<!-- Encrypted post content stored safely in frontmatter encryptedPayload -->';
export const REVISION_PATTERN = /^[a-f0-9]{32}$/;

export function isPostPlaceholder(body: string): boolean {
  return body.includes(KV_PLACEHOLDER) || body.includes(INLINE_PLACEHOLDER);
}

type Protection = {
  encrypted?: boolean;
  encryptedStorage?: 'kv' | 'inline';
  encryptedPayload?: unknown;
  privateRevision?: string;
  password?: string;
};

// Old posts may use a pre-encrypted payload or a build-time password without a storage tag.
export function protectionError(post: Protection): string | null {
  const hasPassword = typeof post.password === 'string' && post.password.trim().length > 0;
  const hasPayload = !!post.encryptedPayload;
  if (!post.encrypted) {
    return post.encryptedStorage || hasPassword || hasPayload || post.privateRevision
      ? '存在私密文章配置，请明确设置 encrypted: true。'
      : null;
  }
  if (post.encryptedStorage === 'kv') {
    if (hasPassword || hasPayload) return 'KV 文章不能在仓库中附带密码或密文。';
    if (post.privateRevision !== undefined && !REVISION_PATTERN.test(post.privateRevision)) {
      return '私密文章版本无效。';
    }
    return null;
  }
  if (post.privateRevision) return '只有 KV 文章可以指定正文版本。';
  if (hasPayload && !hasPassword) return null;
  if (!post.encryptedStorage && hasPassword && !hasPayload) return null;
  return '私密文章配置不完整或互相冲突，请检查存储方式和密文。';
}

export interface EditorSnapshot {
  title: string;
  slug: string;
  category: string;
  tags: string;
  description: string;
  cover: string;
  body: string;
  draft: boolean;
  pinned: boolean;
  encrypted: boolean;
}

// Never persist passwords, hints or any user-entered text for protected posts.
export function serializeDraft(input: EditorSnapshot): string {
  const { draft, pinned, encrypted, title, slug, category, tags, description, cover, body } = input;
  const flags = { draft, pinned, encrypted };
  return JSON.stringify(encrypted ? flags : { ...flags, title, slug, category, tags, description, cover, body });
}

export function readDraft(raw: string): EditorSnapshot & { legacy: boolean } {
  const d = JSON.parse(raw) as Partial<EditorSnapshot>;
  const legacy = typeof d.encrypted !== 'boolean' || typeof d.draft !== 'boolean';
  const value = (field: keyof EditorSnapshot) => typeof d[field] === 'string' ? d[field] : '';
  return {
    legacy, encrypted: legacy || d.encrypted === true, draft: legacy || d.draft === true,
    pinned: d.pinned === true, title: value('title'), slug: value('slug'), tags: value('tags'),
    category: value('category') || '随笔', description: value('description'),
    cover: value('cover'), body: value('body'),
  };
}
