const { URL } = require('url');

const ALLOWED_PATH_PREFIXES = ['/getaa', '/albumart'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const FETCH_TIMEOUT_MS = 6000;

/**
 * Validates and constructs an SSRF-safe Sonos album art URL strictly from:
 * - speakerId: must match a currently discovered Sonos speaker UUID
 * - artPath: must be a relative path starting with /getaa or /albumart
 *
 * Returns { ok: true, targetUrl, speakerIp, safePath } or { ok: false, status, error }.
 */
function validateArtProxyRequest({ speakerId, artPath, getSpeakerIp }) {
  if (!speakerId || typeof speakerId !== 'string' || speakerId.length > 128) {
    return { ok: false, status: 400, error: 'Missing or invalid speakerId' };
  }

  if (!artPath || typeof artPath !== 'string' || artPath.length > 2048) {
    return { ok: false, status: 400, error: 'Missing or invalid path' };
  }

  // Reject control characters, whitespace, backslashes, credentials, scheme-relative URLs, or traversal
  if (
    /[\r\n\t\0\\]/.test(artPath) ||
    artPath.startsWith('//') ||
    artPath.includes('@') ||
    artPath.includes('..') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(artPath)
  ) {
    return { ok: false, status: 400, error: 'Blocked unsafe art path' };
  }

  const lowerPath = artPath.toLowerCase();
  const hasAllowedPrefix = ALLOWED_PATH_PREFIXES.some(
    (prefix) =>
      lowerPath === prefix ||
      lowerPath.startsWith(`${prefix}?`) ||
      lowerPath.startsWith(`${prefix}/`)
  );
  if (!hasAllowedPrefix) {
    return {
      ok: false,
      status: 400,
      error: 'Path must start with /getaa or /albumart',
    };
  }

  const speakerIp = typeof getSpeakerIp === 'function' ? getSpeakerIp(speakerId) : null;
  if (!speakerIp || !/^(\d{1,3}\.){3}\d{1,3}$/.test(speakerIp)) {
    return {
      ok: false,
      status: 404,
      error: 'Unknown or undiscovered Sonos speakerId',
    };
  }

  let parsed;
  try {
    parsed = new URL(artPath, `http://${speakerIp}:1400`);
  } catch {
    return { ok: false, status: 400, error: 'Malformed art path' };
  }

  // Final defense-in-depth verification that URL stayed pinned to trusted speaker IP:1400
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== speakerIp ||
    parsed.port !== '1400'
  ) {
    return { ok: false, status: 400, error: 'Blocked host or port override attempt' };
  }

  const normalizedPathname = parsed.pathname.toLowerCase();
  const pathnameValid = ALLOWED_PATH_PREFIXES.some(
    (prefix) =>
      normalizedPathname === prefix || normalizedPathname.startsWith(`${prefix}/`)
  );
  if (!pathnameValid) {
    return { ok: false, status: 400, error: 'Blocked disallowed normalized path' };
  }

  return {
    ok: true,
    targetUrl: parsed.toString(),
    speakerIp,
    safePath: `${parsed.pathname}${parsed.search}`,
  };
}

/**
 * Rewrites a Sonos-reported albumArtUri into our authenticated /api/art proxy URL
 * whenever it points to a local Sonos speaker or relative /getaa|/albumart path.
 */
function rewriteAlbumArtUrl(rawUrl, speakerId) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Already rewritten
  if (trimmed.startsWith('/api/art?')) return trimmed;

  // Relative Sonos path
  if (
    trimmed.startsWith('/getaa') ||
    trimmed.startsWith('/albumart')
  ) {
    if (!speakerId) return null;
    return `/api/art?speakerId=${encodeURIComponent(speakerId)}&path=${encodeURIComponent(trimmed)}`;
  }

  // Full URL from Sonos (e.g. http://192.168.1.50:1400/getaa?...)
  try {
    const parsed = new URL(trimmed);
    const p = `${parsed.pathname}${parsed.search}`;
    const lp = parsed.pathname.toLowerCase();
    if (
      parsed.port === '1400' &&
      (lp.startsWith('/getaa') || lp.startsWith('/albumart'))
    ) {
      if (!speakerId) return null;
      return `/api/art?speakerId=${encodeURIComponent(speakerId)}&path=${encodeURIComponent(p)}`;
    }
    // External HTTPS artwork (Spotify/Apple CDN) works directly on remote phones
    if (parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Generates crisp, vibrant SVG album artwork for MOCK_SONOS mode so the
 * /api/art proxy works end-to-end without physical Sonos hardware.
 */
function generateMockArtSvg(artPath) {
  let seed = 0;
  for (let i = 0; i < artPath.length; i++) {
    seed = (seed * 31 + artPath.charCodeAt(i)) >>> 0;
  }

  const palettes = [
    ['#0ea5e9', '#6366f1', '#0f172a'],
    ['#f59e0b', '#ef4444', '#1c1917'],
    ['#10b981', '#06b6d4', '#064e3b'],
    ['#ec4899', '#8b5cf6', '#1e1b4b'],
    ['#f97316', '#eab308', '#27170a'],
    ['#14b8a6', '#3b82f6', '#0c192c'],
  ];
  const [c1, c2, bg] = palettes[seed % palettes.length];
  let label = 'SONOS';
  try {
    const u = new URL(artPath, 'http://127.0.0.1:1400');
    const raw = u.searchParams.get('label') || u.searchParams.get('u') || 'SONOS';
    label = raw
      .replace(/^mock[-_]?/i, '')
      .replace(/[-_]+/g, ' ')
      .slice(0, 22)
      .toUpperCase();
  } catch {
    label = 'SONOS';
  }

  const safeLabel = label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}" />
      <stop offset="100%" stop-color="${c2}" />
    </linearGradient>
    <radialGradient id="r" cx="30%" cy="25%" r="75%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.32" />
      <stop offset="100%" stop-color="${bg}" stop-opacity="0.6" />
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="${bg}" />
  <rect width="512" height="512" fill="url(#g)" opacity="0.88" />
  <rect width="512" height="512" fill="url(#r)" />
  <circle cx="256" cy="230" r="118" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="18" />
  <circle cx="256" cy="230" r="68" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="8" />
  <circle cx="256" cy="230" r="24" fill="rgba(255,255,255,0.9)" />
  <text x="256" y="426" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="26" font-weight="700" letter-spacing="3">${safeLabel}</text>
</svg>`;
}

/**
 * Express route handler factory for GET /api/art?speakerId=...&path=...
 */
function createArtProxyHandler({ sonosManager, isMockMode }) {
  return async function artProxyHandler(req, res) {
    const speakerId = req.query.speakerId;
    const artPath = req.query.path;

    const validation = validateArtProxyRequest({
      speakerId,
      artPath,
      getSpeakerIp: (id) => sonosManager.getSpeakerIp(id),
    });

    if (!validation.ok) {
      return res.status(validation.status).json({ error: validation.error });
    }

    if (isMockMode) {
      const svg = generateMockArtSvg(validation.safePath);
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(svg);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const upstream = await fetch(validation.targetUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'image/*',
        },
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        return res.status(502).json({ error: 'Upstream redirect blocked' });
      }

      if (!upstream.ok) {
        // Trusted speaker has no embedded artwork for this live stream; serve clean fallback SVG
        const fallbackSvg = generateMockArtSvg(validation.safePath);
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(fallbackSvg);
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (!contentType.toLowerCase().startsWith('image/')) {
        return res.status(502).json({ error: 'Upstream response is not an image' });
      }

      const contentLength = Number(upstream.headers.get('content-length') || 0);
      if (contentLength > MAX_IMAGE_BYTES) {
        return res.status(413).json({ error: 'Album art exceeds size limit' });
      }

      const arrayBuf = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length > MAX_IMAGE_BYTES) {
        return res.status(413).json({ error: 'Album art exceeds size limit' });
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(buffer);
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return res.status(504).json({ error: 'Album art fetch timed out' });
      }
      return res.status(502).json({ error: 'Failed to fetch album art from speaker' });
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports = {
  validateArtProxyRequest,
  rewriteAlbumArtUrl,
  generateMockArtSvg,
  createArtProxyHandler,
};
