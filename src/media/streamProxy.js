const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { URL } = require('url');

const MAX_TOKENS = 40;
const TOKEN_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

function isValidYoutubeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return ALLOWED_YT_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function getLanIp(config = {}, peerIp = null, interfacesOverride = null) {
  if (config.publicLanHost && String(config.publicLanHost).trim()) {
    return String(config.publicLanHost).trim();
  }
  const nets = interfacesOverride || os.networkInterfaces();
  const candidates = [];
  for (const [ifaceName, entries] of Object.entries(nets)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) {
        candidates.push({ name: ifaceName, address: info.address });
      }
    }
  }

  // 1. Best match: same /24 subnet as a discovered Sonos speaker (avoids docker0 172.17.0.1 on Unraid!)
  if (peerIp && /^(\d{1,3}\.){3}\d{1,3}$/.test(peerIp)) {
    const prefix24 = peerIp.split('.').slice(0, 3).join('.') + '.';
    const same24 = candidates.find((c) => c.address.startsWith(prefix24));
    if (same24) return same24.address;

    const prefix16 = peerIp.split('.').slice(0, 2).join('.') + '.';
    const same16 = candidates.find((c) => c.address.startsWith(prefix16));
    if (same16) return same16.address;
  }

  // 2. Avoid Docker bridge / virtual interfaces (docker0, br-*, veth*, virbr*)
  const nonDocker = candidates.filter(
    (c) => !/^(docker|veth|virbr|br-[0-9a-f]|cni|flannel|wg)/i.test(c.name)
  );
  const pool = nonDocker.length > 0 ? nonDocker : candidates;

  // 3. Prefer typical LAN addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
  const privateIp = pool.find(
    (c) =>
      c.address.startsWith('192.168.') ||
      c.address.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(c.address)
  );
  return (privateIp || pool[0] || { address: '127.0.0.1' }).address;
}

function execFileAsync(bin, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'Command failed').trim();
        return reject(new Error(msg));
      }
      resolve(stdout);
    });
  });
}

class MediaStreamProxy {
  constructor({ config }) {
    this.config = config;
    this.tokens = new Map(); // token -> { type, url, title, buffer, createdAt }
    this.ytDlpChecked = false;
    this.ytDlpAvailable = false;
    this.cookiesPath =
      config.dbPath && config.dbPath !== ':memory:'
        ? path.join(path.dirname(config.dbPath), 'youtube-cookies.txt')
        : path.join(os.tmpdir(), 'sonosremote-youtube-cookies.txt');
    this.cacheDir = path.join(os.tmpdir(), 'sonosremote-yt-cache');
    this.cachedByUrl = new Map(); // normalizedUrl -> { filePath, title, thumb, createdAt }
  }

  pruneCacheFiles(maxFiles = 25) {
    try {
      if (!fs.existsSync(this.cacheDir)) return;
      const files = fs
        .readdirSync(this.cacheDir)
        .filter((f) => f.endsWith('.m4a') || f.endsWith('.mp3'))
        .map((f) => {
          const full = path.join(this.cacheDir, f);
          const st = fs.statSync(full);
          return { full, mtimeMs: st.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      for (const old of files.slice(maxFiles)) {
        try {
          fs.unlinkSync(old.full);
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  hasYoutubeCookies() {
    try {
      const stat = fs.statSync(this.cookiesPath);
      return stat.isFile() && stat.size > 20;
    } catch {
      return false;
    }
  }

  saveYoutubeCookies(rawText) {
    const text = String(rawText || '').trim();
    if (!text || text.length < 20) {
      throw new Error('Paste valid Netscape cookies.txt content from YouTube');
    }
    if (text.length > 512 * 1024) {
      throw new Error('cookies.txt file is too large (max 512 KB)');
    }
    fs.mkdirSync(path.dirname(this.cookiesPath), { recursive: true });
    fs.writeFileSync(this.cookiesPath, `${text}\n`, { mode: 0o600 });
    return true;
  }

  deleteYoutubeCookies() {
    try {
      fs.unlinkSync(this.cookiesPath);
      return true;
    } catch {
      return false;
    }
  }

  getYtDlpCookieArgs() {
    return this.hasYoutubeCookies() ? ['--cookies', this.cookiesPath] : [];
  }

  async checkYoutubeTools() {
    if (this.config.mockSonos) return true;
    if (this.ytDlpChecked) return this.ytDlpAvailable;
    this.ytDlpChecked = true;
    try {
      await execFileAsync('yt-dlp', ['--version'], 4000);
      await execFileAsync('ffmpeg', ['-version'], 4000);
      this.ytDlpAvailable = true;
    } catch {
      this.ytDlpAvailable = false;
    }
    return this.ytDlpAvailable;
  }

  pruneExpired() {
    const now = Date.now();
    for (const [k, v] of this.tokens.entries()) {
      if (now - v.createdAt > TOKEN_TTL_MS) {
        this.tokens.delete(k);
      }
    }
    while (this.tokens.size > MAX_TOKENS) {
      const oldestKey = this.tokens.keys().next().value;
      this.tokens.delete(oldestKey);
    }
  }

  registerToken(entry, peerIp = null) {
    this.pruneExpired();
    const token = crypto.randomBytes(24).toString('hex');
    const ext = entry.ext || 'mp3';
    this.tokens.set(token, { ...entry, ext, createdAt: Date.now() });
    const host = getLanIp(this.config, peerIp);
    const port = this.config.port || 3050;
    const httpUrl = `http://${host}:${port}/api/stream/${token}.${ext}`;
    const sonosRadioUri = `x-rincon-mp3radio://${host}:${port}/api/stream/${token}.${ext}`;
    return { token, httpUrl, sonosRadioUri };
  }

  getTokenEntry(token) {
    const clean = String(token || '').replace(/\.(mp3|m4a)$/i, '');
    const entry = this.tokens.get(clean);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > TOKEN_TTL_MS) {
      this.tokens.delete(clean);
      return null;
    }
    return entry;
  }

  async searchYoutube(query, limit = 10) {
    const q = String(query || '').trim();
    if (!q || q.length > 150) {
      throw new Error('Search query must be 1–150 characters');
    }

    if (this.config.mockSonos) {
      return [
        {
          id: 'dQw4w9WgXcQ',
          title: `${q} — Live Acoustic Session`,
          channel: 'SonosRemote Sessions',
          durationSeconds: 245,
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          thumbnail: null,
          source: 'YouTube',
        },
        {
          id: 'jfKfPfyJRdk',
          title: `${q} — Chill Lo-Fi Mix`,
          channel: 'Lofi Beats',
          durationSeconds: 3600,
          url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
          thumbnail: null,
          source: 'YouTube',
        },
        {
          id: '5qap5aO4i9A',
          title: `${q} — Evening Lounge Mix`,
          channel: 'Ambient Club',
          durationSeconds: 1840,
          url: 'https://www.youtube.com/watch?v=5qap5aO4i9A',
          thumbnail: null,
          source: 'YouTube',
        },
      ];
    }

    const available = await this.checkYoutubeTools();
    if (!available) {
      throw new Error(
        'YouTube search requires yt-dlp and ffmpeg (bundled in the Docker image).'
      );
    }

    const count = Math.max(1, Math.min(15, Number(limit) || 10));
    const stdout = await execFileAsync(
      'yt-dlp',
      [
        ...this.getYtDlpCookieArgs(),
        `ytsearch${count}:${q}`,
        '--dump-json',
        '--flat-playlist',
        '--no-warnings',
        '--skip-download',
      ],
      20000
    );

    const results = [];
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const item = JSON.parse(trimmed);
        const videoId = item.id;
        if (!videoId) continue;
        const thumb =
          (Array.isArray(item.thumbnails) && item.thumbnails.length > 0
            ? item.thumbnails[item.thumbnails.length - 1].url
            : item.thumbnail) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        results.push({
          id: videoId,
          title: item.title || 'YouTube Video',
          channel: item.channel || item.uploader || 'YouTube',
          durationSeconds: Number(item.duration) || 0,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          thumbnail: thumb.startsWith('https://') ? thumb : null,
          source: 'YouTube',
        });
      } catch {
        // skip unparseable line
      }
    }
    return results;
  }

  async createYoutubeStream(url, title = 'YouTube Audio', peerIp = null) {
    if (!isValidYoutubeUrl(url)) {
      throw new Error('Provide a valid YouTube URL (youtube.com or youtu.be)');
    }

    const cleanUrl = url.trim();
    if (this.config.mockSonos) {
      return this.registerToken(
        {
          type: 'youtube_file',
          ext: 'm4a',
          contentType: 'audio/mp4',
          url: cleanUrl,
          filePath: null,
          title: String(title || 'YouTube Audio').trim(),
        },
        peerIp
      );
    }

    const available = await this.checkYoutubeTools();
    if (!available) {
      throw new Error('yt-dlp and ffmpeg are required for YouTube playback.');
    }

    fs.mkdirSync(this.cacheDir, { recursive: true });

    // Reuse cached M4A if we already downloaded this exact video recently
    const existing = this.cachedByUrl.get(cleanUrl);
    if (existing && fs.existsSync(existing.filePath)) {
      const registered = this.registerToken(
        {
          type: 'youtube_file',
          ext: 'm4a',
          contentType: 'audio/mp4',
          url: cleanUrl,
          filePath: existing.filePath,
          title: existing.title,
        },
        peerIp
      );
      return {
        ...registered,
        resolvedTitle: existing.title,
        resolvedThumb: existing.thumb,
        resolvedDuration: existing.durationSeconds || 0,
      };
    }

    const fileId = crypto.createHash('sha1').update(cleanUrl).digest('hex').slice(0, 16);
    const rawTemplate = path.join(this.cacheDir, `${fileId}.raw.%(ext)s`);
    const finalM4aPath = path.join(this.cacheDir, `${fileId}.m4a`);

    // Download audio-only M4A (format 141 256kbps AAC for YouTube Premium cookies,
    // or format 140 128kbps AAC — never downloads video!).
    // Then faststart-remux (-c copy -movflags +faststart) in ~50ms so Sonos S1/S2
    // play native AAC smoothly with zero VBR-MP3 stutter and zero CPU transcoding.
    const baseArgs = [
      ...this.getYtDlpCookieArgs(),
      '-f',
      '141/140/bestaudio[ext=m4a]/bestaudio/best',
      '--no-playlist',
      '--no-warnings',
      '--concurrent-fragments',
      '4',
      '--print-json',
      '-o',
      rawTemplate,
      cleanUrl,
    ];

    const stdout = await execFileAsync('yt-dlp', baseArgs, 90000);

    let info = {};
    const lines = stdout.trim().split('\n').reverse();
    for (const line of lines) {
      if (line.trim().startsWith('{')) {
        try {
          info = JSON.parse(line.trim());
          break;
        } catch {
          // ignore
        }
      }
    }

    // Locate the downloaded raw audio file
    const downloadedFile = fs
      .readdirSync(this.cacheDir)
      .map((f) => path.join(this.cacheDir, f))
      .find((f) => path.basename(f).startsWith(`${fileId}.raw.`));

    if (!downloadedFile || !fs.existsSync(downloadedFile)) {
      throw new Error('YouTube audio download completed but audio file was not created');
    }

    const isAlreadyAacM4a =
      downloadedFile.endsWith('.m4a') ||
      downloadedFile.endsWith('.mp4') ||
      String(info.acodec || '').startsWith('mp4a');

    // Remux with faststart (moov atom at byte 0) — zero-transcode stream copy when already AAC!
    const ffArgs = isAlreadyAacM4a
      ? [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          downloadedFile,
          '-vn',
          '-c:a',
          'copy',
          '-movflags',
          '+faststart',
          finalM4aPath,
        ]
      : [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          downloadedFile,
          '-vn',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          finalM4aPath,
        ];

    await execFileAsync('ffmpeg', ffArgs, 45000);
    try {
      fs.unlinkSync(downloadedFile);
    } catch {
      // ignore
    }

    const resolvedTitle =
      title && title !== 'YouTube Stream' && title !== 'YouTube Audio'
        ? String(title).trim()
        : String(info.title || 'YouTube Audio').trim();
    const resolvedThumb =
      info.thumbnail && String(info.thumbnail).startsWith('https://')
        ? info.thumbnail
        : null;

    const resolvedDuration = Math.max(0, Math.round(Number(info.duration) || 0));

    const sizeKb = Math.round(fs.statSync(finalM4aPath).size / 1024);
    console.log(
      `[YouTube] Cached "${resolvedTitle}" (${sizeKb} KB M4A faststart, ${resolvedDuration}s, ${isAlreadyAacM4a ? 'direct copy' : 'aac'})`
    );

    this.cachedByUrl.set(cleanUrl, {
      filePath: finalM4aPath,
      title: resolvedTitle,
      thumb: resolvedThumb,
      durationSeconds: resolvedDuration,
      createdAt: Date.now(),
    });
    this.pruneCacheFiles(25);

    const registered = this.registerToken(
      {
        type: 'youtube_file',
        ext: 'm4a',
        contentType: 'audio/mp4',
        url: cleanUrl,
        filePath: finalM4aPath,
        title: resolvedTitle,
      },
      peerIp
    );

    return {
      ...registered,
      resolvedTitle,
      resolvedThumb,
      resolvedDuration,
    };
  }

  /**
   * Generates an MP3 buffer for Home Intercom TTS announcements.
   * Tries Google Translate TTS first (crisp natural voice), falls back to local espeak-ng + ffmpeg.
   */
  async createAnnouncementStream(text, lang = 'en', peerIp = null) {
    const cleanText = String(text || '').trim().slice(0, 200);
    if (!cleanText) {
      throw new Error('Announcement text is required (max 200 characters)');
    }

    if (this.config.mockSonos) {
      return this.registerToken(
        {
          type: 'tts',
          title: cleanText,
          buffer: Buffer.from('ID3MOCKMP3'),
        },
        peerIp
      );
    }

    let mp3Buffer = null;

    // 1. Try crisp Google Translate TTS MP3 (no API key required)
    try {
      const ttsUrl =
        `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}` +
        `&q=${encodeURIComponent(cleanText)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(ttsUrl, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 256) mp3Buffer = buf;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // fall through to offline espeak-ng
    }

    // 2. Fallback to offline espeak-ng -> ffmpeg MP3
    if (!mp3Buffer) {
      mp3Buffer = await new Promise((resolve, reject) => {
        const espeak = spawn('espeak-ng', ['--stdout', cleanText]);
        const ffmpeg = spawn('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          'pipe:0',
          '-f',
          'mp3',
          '-ab',
          '128k',
          'pipe:1',
        ]);
        const chunks = [];
        espeak.stdout.pipe(ffmpeg.stdin);
        ffmpeg.stdout.on('data', (c) => chunks.push(c));
        espeak.on('error', reject);
        ffmpeg.on('error', reject);
        ffmpeg.on('close', (code) => {
          if (code === 0 && chunks.length > 0) {
            resolve(Buffer.concat(chunks));
          } else {
            reject(new Error('Failed to synthesize announcement audio'));
          }
        });
      });
    }

    return this.registerToken(
      {
        type: 'tts',
        title: cleanText,
        buffer: mp3Buffer,
      },
      peerIp
    );
  }

  /**
   * Express handler for GET/HEAD /api/stream/:token (called directly by Sonos speakers on LAN).
   * Strictly gated by 256-bit unguessable token created by an authenticated user.
   */
  createHttpHandler() {
    return (req, res) => {
      const entry = this.getTokenEntry(req.params.token);
      if (!entry) {
        return res.status(404).end();
      }

      if (entry.type === 'tts') {
        const total = entry.buffer.length;
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'HEAD') {
          res.setHeader('Content-Length', String(total));
          return res.status(200).end();
        }

        const range = req.headers.range;
        if (range && typeof range === 'string' && range.startsWith('bytes=')) {
          const [startStr, endStr] = range.replace(/^bytes=/, '').split('-');
          const start = startStr ? Math.max(0, parseInt(startStr, 10) || 0) : 0;
          const end = endStr
            ? Math.min(total - 1, parseInt(endStr, 10))
            : total - 1;
          if (start <= end && start < total) {
            const slice = entry.buffer.subarray(start, end + 1);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
            res.setHeader('Content-Length', String(slice.length));
            return res.status(206).send(slice);
          }
        }

        res.setHeader('Content-Length', String(total));
        return res.status(200).send(entry.buffer);
      }

      if (entry.type === 'youtube_file') {
        const mime = entry.contentType || 'audio/mp4';
        if (this.config.mockSonos) {
          res.setHeader('Content-Type', mime);
          return res.status(200).send(Buffer.from('ID3MOCKYOUTUBE'));
        }

        if (!entry.filePath || !fs.existsSync(entry.filePath)) {
          return res.status(404).end();
        }

        const total = fs.statSync(entry.filePath).size;
        res.setHeader('Content-Type', mime);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'HEAD') {
          res.setHeader('Content-Length', String(total));
          return res.status(200).end();
        }

        const range = req.headers.range;
        if (range && typeof range === 'string' && range.startsWith('bytes=')) {
          const [startStr, endStr] = range.replace(/^bytes=/, '').split('-');
          let start;
          let end;
          if (!startStr && endStr) {
            // Suffix range (e.g. bytes=-65536) used by Sonos to probe tags/end of file
            const suffix = parseInt(endStr, 10) || 0;
            start = Math.max(0, total - suffix);
            end = total - 1;
          } else {
            start = startStr ? Math.max(0, parseInt(startStr, 10) || 0) : 0;
            end = endStr
              ? Math.min(total - 1, parseInt(endStr, 10))
              : total - 1;
          }
          if (start <= end && start < total) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
            res.setHeader('Content-Length', String(end - start + 1));
            fs.createReadStream(entry.filePath, { start, end }).pipe(res);
            return undefined;
          }
        }

        res.setHeader('Content-Length', String(total));
        fs.createReadStream(entry.filePath).pipe(res);
        return undefined;
      }

      return res.status(404).end();
    };
  }
}

module.exports = {
  MediaStreamProxy,
  isValidYoutubeUrl,
  getLanIp,
};
