/**
 * Smart Album Cover Resolution Helper
 * Upgrades NetEase / QQ / Kugou / Worker cover URLs to crisp HiDPI sizes
 * while letting small thumbnails & Monet sampling request lightweight sizes.
 */

export function toHttpsCover(url?: string): string {
  if (!url) return '';
  const cleaned = url.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned || cleaned.startsWith('//')) return '';
  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, 'https://');
  }
  if (cleaned.startsWith('/')) {
    return cleaned;
  }
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(cleaned)) {
    return cleaned;
  }
  return '';
}

export function getSizedCoverUrl(rawUrl: string, size = 800): string {
  const safeSize = Math.max(80, Math.min(1200, Math.round(size)));
  const cleaned = toHttpsCover(rawUrl);
  if (!cleaned) return '/images/cover-m3.jpg';

  // Local static assets or safe raster data URLs
  if (
    cleaned.startsWith('data:image/') ||
    (cleaned.startsWith('/') && !cleaned.startsWith('//') && !cleaned.startsWith('/api/music/cover'))
  ) {
    return cleaned;
  }

  // Worker HD cover resolver endpoint: /api/music/cover?url=...&size=...
  if (cleaned.startsWith('/api/music/cover')) {
    try {
      const u = new URL(cleaned, 'https://sonetto.local');
      u.searchParams.set('size', String(safeSize));
      return `${u.pathname}${u.search}`;
    } catch {
      return cleaned;
    }
  }

  try {
    const u = new URL(cleaned);
    const host = u.hostname.toLowerCase();

    // NetEase Cloud Music CDN (p1..p4.music.126.net)
    if (host.endsWith('music.126.net')) {
      u.protocol = 'https:';
      u.searchParams.set('param', `${safeSize}y${safeSize}`);
      return u.toString();
    }

    // QQ Music CDN (y.gtimg.cn / y.qq.com)
    if (host.endsWith('gtimg.cn') || host.endsWith('y.qq.com')) {
      const qqSize = safeSize >= 700 ? 800 : safeSize >= 420 ? 500 : safeSize >= 220 ? 300 : 150;
      u.pathname = u.pathname.replace(/T002R\d+x\d+/i, `T002R${qqSize}x${qqSize}`);
      return u.toString();
    }

    // Kugou CDN
    if (host.endsWith('kugou.com')) {
      const kgSize = safeSize >= 400 ? 480 : 240;
      u.pathname = u.pathname.replace(/\/stdmusic\/\d+\//i, `/stdmusic/${kgSize}/`);
      return u.toString();
    }
  } catch {
    // Keep original URL on parse failure
  }

  return cleaned;
}

/**
 * Resolves a lightweight public HTTPS cover URL suitable for /api/image-cors
 * (48x48 Monet color extraction only needs ~120px and needs a public HTTPS URL).
 */
export function extractCoverUrlForCorsSample(rawUrl: string): string {
  const cleaned = toHttpsCover(rawUrl);
  if (!cleaned) return '';

  // Unwrap Worker /api/music/cover?url=<encoded>&size=...
  if (cleaned.startsWith('/api/music/cover')) {
    try {
      const u = new URL(cleaned, 'https://sonetto.local');
      const inner = toHttpsCover(u.searchParams.get('url') || '');
      return inner ? getSizedCoverUrl(inner, 120) : '';
    } catch {
      return '';
    }
  }

  if (cleaned.startsWith('/') || cleaned.startsWith('data:image/')) {
    return cleaned;
  }

  return getSizedCoverUrl(cleaned, 120);
}
