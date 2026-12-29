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

    const peerIp = sonos.getSpeakerIp(req.params.uuid) || sonos.getFirstSpeakerIp();
    const stream = await streamProxy.createYoutubeStream(url, title, peerIp);
    const finalTitle = stream.resolvedTitle || title;
    const finalArt = albumArtUrl || stream.resolvedThumb || null;
    const durationSeconds = Number(stream.resolvedDuration) || 0;

    // Native M4A faststart file (zero MP3 transcode, full 206 Range support)
    if (mode === 'queue' || mode === 'next') {
      await sonos.addToQueue(req.params.uuid, {
        uri: stream.httpUrl,
        title: finalTitle,
        albumArtUrl: finalArt,
        durationSeconds,
        playNext: mode === 'next',
      });
    } else {
      await sonos.playFavorite(req.params.uuid, {
        uri: stream.httpUrl,
        metadata: '',
        title: finalTitle,
        source: 'YouTube',
        albumArtUrl: finalArt,
        durationSeconds,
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
      zones: sonos.getZones({ role: req.user.role }),
    });
  });

  // ---- Native Paid YouTube Music (Sonos SMAPI sid=284) ----
  router.get('/ytm/status', (req, res) => {
    res.json({ linked: sonos.hasYoutubeMusicLinked() });
  });

  router.post('/ytm/link/start', requireAdmin, async (req, res) => {
    const link = await sonos.startYoutubeMusicLink();
    res.json(link);
  });

  router.post('/ytm/link/complete', requireAdmin, async (req, res) => {
    const { linkCode } = req.body || {};
    if (!linkCode) {
      return res.status(400).json({ error: 'linkCode is required' });
    }
    await sonos.completeYoutubeMusicLink(linkCode);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'ytm.link',
      summary: 'Connected paid YouTube Music (Sonos SMAPI sid=284)',
    });
    return res.json({ ok: true, linked: true });
  });

  router.delete('/ytm/link', requireAdmin, (req, res) => {
    sonos.clearYoutubeMusicCreds();
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'ytm.unlink',
      summary: 'Disconnected YouTube Music SMAPI account',
    });
    res.json({ ok: true, linked: false });
  });

  router.get('/ytm/browse', async (req, res) => {
    const id = String(req.query.id || 'root');
    const items = await sonos.browseYoutubeMusic(id);
    res.json({ id, items });
  });

  router.get('/ytm/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const category = String(req.query.category || 'tracks').trim().toLowerCase();
    if (!q) return res.status(400).json({ error: 'Search query (q) is required' });
    const items = await sonos.searchYoutubeMusic(q, category);
    return res.json({ q, category, items });
  });

  router.post('/zones/:uuid/play-ytm', async (req, res) => {
    const {
      id,
      itemType = 'track',
      title = 'YouTube Music',
      artist = '',
      album = '',
      albumArtUrl = null,
      mode = 'play',
    } = req.body || {};
    if (!id) return res.status(400).json({ error: 'YouTube Music item id is required' });

    await sonos.playYoutubeMusicItem(req.params.uuid, {
      id,
      itemType,
      title,
      artist,
      album,
      albumArtUrl,
      mode,
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: mode === 'play' ? 'playback.ytm' : 'queue.ytm',
      summary: `${mode === 'play' ? 'Played' : 'Queued'} YouTube Music "${title}"`,
    });

    return res.json({
      ok: true,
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
