const express = require('express');
const { CURATED_GENRES, searchRadioStations } = require('../media/radioBrowser');

function createMediaRouter({ sonos, db, streamProxy, config, requireAdmin }) {
  const router = express.Router();

  // ---- Radio Browser (40,000+ free stations) ----
  router.get('/media/radio', async (req, res) => {
    const q = String(req.query.q || '');
    const tag = String(req.query.tag || '');
    const limit = Number(req.query.limit) || 24;
    const stations = await searchRadioStations({
      q,
      tag,
      limit,
      isMockMode: config.mockSonos,
    });
    res.json({ stations, genres: CURATED_GENRES });
  });

  // ---- YouTube Search & Play ----
  router.get('/media/youtube/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      return res.status(400).json({ error: 'Search query (q) is required' });
    }
    const results = await streamProxy.searchYoutube(q, Number(req.query.limit) || 10);
    return res.json({ results });
  });

  router.post('/zones/:uuid/play-youtube', async (req, res) => {
    const { url, title = 'YouTube Audio', mode = 'play', albumArtUrl = null } = req.body || {};
    if (!url) {
      return res.status(400).json({ error: 'YouTube URL is required' });
    }

    // Extract 11-char YouTube videoId to try native Sonos YouTube Music (sid=284) FIRST!
    const idMatch = String(url).match(
      /(?:v=|youtu\.be\/|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/
    );
    const videoId = idMatch ? idMatch[1] : null;

    if (videoId && !config.mockSonos) {
      const nativeOk = await sonos.tryPlayNativeYoutubeMusic(req.params.uuid, {
        videoId,
        url,
        title,
        albumArtUrl,
        mode,
      });
      if (nativeOk) {
        db.addAuditLog({
          userId: req.user.id,
          userName: req.user.name,
          action: mode === 'play' ? 'playback.youtube_music' : 'queue.youtube_music',
          summary: `${mode === 'play' ? 'Played' : 'Queued'} native YouTube Music "${title}"`,
        });
        return res.json({
          ok: true,
          nativeYoutubeMusic: true,
          zones: sonos.getZones({ role: req.user.role }),
        });
      }
    }

    const peerIp = sonos.getSpeakerIp(req.params.uuid) || sonos.getFirstSpeakerIp();
    const stream = await streamProxy.createYoutubeStream(url, title, peerIp);
    const finalTitle = stream.resolvedTitle || title;
    const finalArt = albumArtUrl || stream.resolvedThumb || null;

    // Fallback: native M4A faststart file (zero MP3 transcode, full 206 Range support)
    if (mode === 'queue' || mode === 'next') {
      await sonos.addToQueue(req.params.uuid, {
        uri: stream.httpUrl,
        title: finalTitle,
        albumArtUrl: finalArt,
        playNext: mode === 'next',
      });
    } else {
      await sonos.playFavorite(req.params.uuid, {
        uri: stream.httpUrl,
        metadata: '',
        title: finalTitle,
        source: 'YouTube',
        albumArtUrl: finalArt,
      });
    }

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: mode === 'play' ? 'playback.youtube' : 'queue.youtube',
      summary: `${mode === 'play' ? 'Played' : 'Queued'} YouTube "${finalTitle}"`,
    });

    return res.json({
      ok: true,
      nativeYoutubeMusic: false,
      zones: sonos.getZones({ role: req.user.role }),
    });
  });

  // ---- Local Sonos Music Library ----
  router.get('/media/library', async (req, res) => {
    const objectId = String(req.query.id || 'A:ARTIST');
    const items = await sonos.browseLibrary(objectId);
    res.json({ objectId, items });
  });

  // ---- Custom Bookmarks (Pinned Radio / YouTube / Streams) ----
  router.get('/bookmarks', (req, res) => {
    res.json({ bookmarks: db.listBookmarks() });
  });

  router.post('/bookmarks', (req, res) => {
    const { title, kind = 'radio', uri, subtitle = '', albumArtUrl = null } = req.body || {};
    if (!title || !uri) {
      return res.status(400).json({ error: 'Title and URI are required' });
    }
    const saved = db.upsertBookmark({ title, kind, uri, subtitle, albumArtUrl });
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'bookmark.save',
      summary: `Pinned "${saved.title}" (${saved.kind})`,
    });
    return res.status(201).json({ bookmark: saved });
  });

  router.delete('/bookmarks/:id', (req, res) => {
    const deleted = db.deleteBookmark(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Bookmark not found' });
    return res.json({ ok: true });
  });

  // ---- Home Intercom / TTS Announcements ----
  router.post('/intercom/announce', async (req, res) => {
    const { text, targetUuid = 'all', volume, lang = 'en' } = req.body || {};
    if (!text || !String(text).trim()) {
      return res.status(400).json({ error: 'Announcement message is required' });
    }

    let safeVolume;
    if (volume !== undefined && volume !== null && volume !== '') {
      const n = Number(volume);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return res.status(400).json({ error: 'Volume must be between 0 and 100' });
      }
      safeVolume = Math.round(n);
    }

    const peerIp =
      (targetUuid !== 'all' ? sonos.getSpeakerIp(targetUuid) : null) ||
      sonos.getFirstSpeakerIp();
    const stream = await streamProxy.createAnnouncementStream(text, lang, peerIp);
    await sonos.playAnnouncement({
      targetUuid,
      streamUrl: stream.httpUrl,
      volume: safeVolume,
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'intercom.announce',
      summary: `Announced "${String(text).trim().slice(0, 60)}" to ${targetUuid === 'all' ? 'All Rooms' : targetUuid}`,
    });

    return res.json({ ok: true });
  });

  // ---- Native Sonos Alarms ----
  router.get('/alarms', async (req, res) => {
    try {
      const alarms = await sonos.listAlarms();
      return res.json({ alarms });
    } catch {
      return res.json({ alarms: [] });
    }
  });

  router.patch('/alarms/:id', requireAdmin, async (req, res) => {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled boolean is required' });
    }
    await sonos.patchAlarm(req.params.id, { enabled });
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'alarm.toggle',
      summary: `${enabled ? 'Enabled' : 'Disabled'} Sonos alarm #${req.params.id}`,
    });
    const alarms = await sonos.listAlarms();
    return res.json({ ok: true, alarms });
  });

  // ---- YouTube Premium Cookies (Admin Only) ----
  router.get('/youtube-cookies/status', requireAdmin, (req, res) => {
    res.json({ configured: streamProxy.hasYoutubeCookies() });
  });

  router.put('/youtube-cookies', requireAdmin, (req, res) => {
    const { cookies } = req.body || {};
    streamProxy.saveYoutubeCookies(cookies);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'youtube.cookies_saved',
      summary: 'Saved YouTube Premium cookies.txt',
    });
    res.json({ ok: true, configured: true });
  });

  router.delete('/youtube-cookies', requireAdmin, (req, res) => {
    streamProxy.deleteYoutubeCookies();
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'youtube.cookies_deleted',
      summary: 'Removed YouTube Premium cookies.txt',
    });
    res.json({ ok: true, configured: false });
  });

  return router;
}

module.exports = { createMediaRouter };
