const express = require('express');
const { URL } = require('url');

const VALID_TRANSPORT = new Set([
  'play',
  'pause',
  'toggle',
  'next',
  'previous',
  'stop',
]);

function createZonesRouter({ sonos, db }) {
  const router = express.Router();

  router.get('/zones', (req, res) => {
    const zones = sonos.getZones({ role: req.user.role });
    res.json({ zones, speakerCount: sonos.getSpeakerCount() });
  });

  router.post('/discovery/rescan', async (req, res) => {
    await sonos.rescan();
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'discovery.rescan',
      summary: `Rescanned network (${sonos.getSpeakerCount()} speakers found)`,
    });
    const zones = sonos.getZones({ role: req.user.role });
    res.json({ zones, speakerCount: sonos.getSpeakerCount() });
  });

  router.post('/zones/pause-all', async (req, res) => {
    const includeTv = Boolean(req.body && req.body.includeTv);
    const result = await sonos.pauseAll({ includeTv });
    const skipped = (result && result.skippedTvRooms) || [];
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'playback.pause_all',
      summary:
        skipped.length > 0
          ? `Paused music (kept TV audio on ${skipped.join(', ')})`
          : 'Paused all music speakers',
    });
    res.json({
      ok: true,
      pausedCount: result ? result.pausedCount : 0,
      skippedTvRooms: skipped,
      zones: sonos.getZones({ role: req.user.role }),
    });
  });

  router.post('/zones/group', async (req, res) => {
    const { coordinatorUuid, memberUuids, action } = req.body || {};
    if (action && action !== 'group_all' && action !== 'ungroup_all') {
      return res.status(400).json({ error: 'Invalid grouping action' });
    }
    if (!action && !coordinatorUuid) {
      return res
        .status(400)
        .json({ error: 'Either action or coordinatorUuid is required' });
    }

    await sonos.groupSpeakers({ coordinatorUuid, memberUuids, action });
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'zones.group',
      summary: action
        ? `Executed ${action}`
        : `Updated group topology (${(memberUuids || []).length} members)`,
    });

    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/transport', async (req, res) => {
    const { action } = req.body || {};
    if (!VALID_TRANSPORT.has(action)) {
      return res.status(400).json({ error: 'Invalid transport action' });
    }
    await sonos.transport(req.params.uuid, action);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: `playback.${action}`,
      summary: `${action} on ${req.params.uuid}`,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/seek', async (req, res) => {
    const pos = Number(req.body && req.body.positionSeconds);
    if (!Number.isFinite(pos) || pos < 0 || pos > 86400) {
      return res.status(400).json({ error: 'Invalid positionSeconds' });
    }
    await sonos.seek(req.params.uuid, pos);
    return res.json({ ok: true });
  });

  router.post('/zones/:uuid/playmode', async (req, res) => {
    const { shuffle, repeat, crossfade } = req.body || {};
    if (
      repeat !== undefined &&
      repeat !== 'off' &&
      repeat !== 'all' &&
      repeat !== 'one'
    ) {
      return res.status(400).json({ error: 'Invalid repeat mode' });
    }
    await sonos.setPlayMode(req.params.uuid, { shuffle, repeat, crossfade });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/volume', async (req, res) => {
    const { volume, scope = 'room', mute } = req.body || {};
    if (scope !== 'room' && scope !== 'group') {
      return res.status(400).json({ error: 'Scope must be "room" or "group"' });
    }
    if (volume !== undefined && volume !== null) {
      const n = Number(volume);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return res.status(400).json({ error: 'Volume must be a number between 0 and 100' });
      }
    }
    if (mute !== undefined && typeof mute !== 'boolean') {
      return res.status(400).json({ error: 'Mute must be a boolean' });
    }

    const result = await sonos.setVolume(
      req.params.uuid,
      { volume, scope, mute },
      req.user.role
    );
    return res.json({
      ok: true,
      ...result,
      zones: sonos.getZones({ role: req.user.role }),
    });
  });

  router.post('/zones/:uuid/audio-settings', async (req, res) => {
    const {
      nightMode,
      speechEnhancement,
      bass,
      treble,
      loudness,
      ledEnabled,
      touchLocked,
      subEnabled,
      subGain,
    } = req.body || {};
    if (bass !== undefined && (!Number.isFinite(Number(bass)) || Number(bass) < -10 || Number(bass) > 10)) {
      return res.status(400).json({ error: 'Bass must be between -10 and 10' });
    }
    if (treble !== undefined && (!Number.isFinite(Number(treble)) || Number(treble) < -10 || Number(treble) > 10)) {
      return res.status(400).json({ error: 'Treble must be between -10 and 10' });
    }
    if (subGain !== undefined && (!Number.isFinite(Number(subGain)) || Number(subGain) < -15 || Number(subGain) > 15)) {
      return res.status(400).json({ error: 'Subwoofer gain must be between -15 and 15' });
    }
    await sonos.setAudioSettings(req.params.uuid, {
      nightMode,
      speechEnhancement,
      bass,
      treble,
      loudness,
      ledEnabled,
      touchLocked,
      subEnabled,
      subGain,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/transfer', async (req, res) => {
    const { targetUuid } = req.body || {};
    if (!targetUuid) {
      return res.status(400).json({ error: 'targetUuid is required' });
    }
    await sonos.transferPlayback(req.params.uuid, targetUuid);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'zones.transfer',
      summary: `Moved playback to ${targetUuid}`,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/source', async (req, res) => {
    const { source } = req.body || {};
    if (source !== 'tv' && source !== 'line_in') {
      return res.status(400).json({ error: 'source must be "tv" or "line_in"' });
    }
    await sonos.switchSource(req.params.uuid, source);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: `source.${source}`,
      summary: `Switched ${req.params.uuid} to ${source === 'tv' ? 'TV' : 'Line-In'}`,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/sleep-timer', async (req, res) => {
    const mins = Number(req.body && req.body.minutes);
    if (!Number.isFinite(mins) || mins < 0 || mins > 720) {
      return res.status(400).json({ error: 'Minutes must be between 0 and 720' });
    }
    await sonos.setSleepTimer(req.params.uuid, mins);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'playback.sleep_timer',
      summary: mins > 0 ? `Set sleep timer (${mins}m)` : 'Cancelled sleep timer',
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.get('/zones/:uuid/queue', async (req, res) => {
    const queue = await sonos.getQueue(req.params.uuid);
    return res.json(queue);
  });

  router.post('/zones/:uuid/queue/add', async (req, res) => {
    const { uri, metadata = '', title = 'Track', playNext = false } = req.body || {};
    if (!uri) {
      return res.status(400).json({ error: 'URI is required' });
    }
    await sonos.addToQueue(req.params.uuid, { uri, metadata, title, playNext });
    return res.json({ ok: true });
  });

  router.post('/zones/:uuid/queue/save', async (req, res) => {
    const { title } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Playlist title is required' });
    }
    await sonos.saveQueueAsPlaylist(req.params.uuid, String(title).trim());
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'queue.save',
      summary: `Saved queue as playlist "${String(title).trim()}"`,
    });
    return res.json({ ok: true });
  });

  router.post('/zones/:uuid/queue/play', async (req, res) => {
    const index = Number(req.body && req.body.index);
    if (!Number.isInteger(index) || index < 1) {
      return res.status(400).json({ error: 'Valid 1-based queue index required' });
    }
    await sonos.playQueueIndex(req.params.uuid, index);
    return res.json({ ok: true });
  });

  router.delete('/zones/:uuid/queue/:index', async (req, res) => {
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 1) {
      return res.status(400).json({ error: 'Valid 1-based queue index required' });
    }
    await sonos.removeQueueItem(req.params.uuid, index);
    return res.json({ ok: true });
  });

  router.delete('/zones/:uuid/queue', async (req, res) => {
    await sonos.clearQueue(req.params.uuid);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'queue.clear',
      summary: `Cleared queue on ${req.params.uuid}`,
    });
    return res.json({ ok: true });
  });

  router.post('/zones/:uuid/play-favorite', async (req, res) => {
    const { uri, metadata = '', title = 'Favorite', source = 'Sonos', albumArtUrl = null } =
      req.body || {};
    if (!uri || typeof uri !== 'string') {
      return res.status(400).json({ error: 'Favorite URI is required' });
    }

    await sonos.playFavorite(req.params.uuid, {
      uri,
      metadata,
      title,
      source,
      albumArtUrl,
    });
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'playback.play_favorite',
      summary: `Played "${title}"`,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.post('/zones/:uuid/play-stream', async (req, res) => {
    const { url, title = 'Internet Radio Stream' } = req.body || {};
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Stream URL is required' });
    }

    let parsed;
    try {
      parsed = new URL(url.trim());
    } catch {
      return res.status(400).json({ error: 'Invalid stream URL' });
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return res.status(400).json({ error: 'Stream URL must use http:// or https://' });
    }

    const sonosUri = parsed.toString().replace(/^https?:\/\//i, 'x-rincon-mp3radio://');
    await sonos.playFavorite(req.params.uuid, {
      uri: sonosUri,
      metadata: '',
      title: String(title || parsed.hostname).trim(),
      source: 'Radio Stream',
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'playback.play_stream',
      summary: `Played custom stream "${title}"`,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.get('/favorites', async (req, res) => {
    const favorites = await sonos.getFavorites();
    res.json({ favorites });
  });

  router.get('/playlists', async (req, res) => {
    const playlists = await sonos.getPlaylists();
    res.json({ playlists });
  });

  router.get('/recently-played', (req, res) => {
    res.json({ items: db.listRecentlyPlayed(12) });
  });

  return router;
}

module.exports = { createZonesRouter };
