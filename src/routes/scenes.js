const express = require('express');

function createScenesRouter({ db, sonos, sse, requireAdmin }) {
  const router = express.Router();

  router.get('/scenes', (req, res) => {
    res.json({ scenes: db.listScenes() });
  });

  router.post('/scenes', requireAdmin, (req, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name || name.length > 60) {
      return res.status(400).json({ error: 'Scene name is required (max 60 chars)' });
    }
    const created = db.createScene(body);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'scene.create',
      summary: `Created scene "${created.name}"`,
    });
    sse.broadcast('scenes.updated', { action: 'created', id: created.id });
    return res.status(201).json({ scene: created });
  });

  /**
   * Snapshots the current Sonos grouping and room volumes into a 1-tap scene.
   */
  router.post('/scenes/capture', requireAdmin, (req, res) => {
    const { name, icon = 'sparkles', favorite_uri = null, favorite_metadata = null, favorite_title = null } =
      req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Scene name is required' });
    }

    const zones = sonos.getZones({ role: 'admin', includeHidden: true });
    if (zones.length === 0) {
      return res.status(400).json({ error: 'No speakers available to capture' });
    }

    const roomVolumes = {};
    let primaryZone = zones.find((z) => z.isPlaying) || zones[0];
    for (const z of zones) {
      for (const m of z.members) {
        roomVolumes[m.uuid] = m.volume;
      }
    }

    const allMembersCount = Object.keys(roomVolumes).length;
    const groupAll = zones.length === 1 && allMembersCount > 1;

    const created = db.createScene({
      name: String(name).trim(),
      icon,
      group_all: groupAll,
      coordinator_uuid: primaryZone.coordinatorUuid,
      member_uuids: primaryZone.members.map((m) => m.uuid),
      room_volumes: roomVolumes,
      favorite_uri,
      favorite_metadata,
      favorite_title,
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'scene.capture',
      summary: `Captured scene "${created.name}" (${allMembersCount} rooms)`,
    });
    sse.broadcast('scenes.updated', { action: 'created', id: created.id });
    return res.status(201).json({ scene: created });
  });

  router.post('/scenes/:id/activate', async (req, res) => {
    const scene = db.getScene(req.params.id);
    if (!scene) {
      return res.status(404).json({ error: 'Scene not found' });
    }
    await sonos.activateScene(scene, req.user.role);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'scene.activate',
      summary: `Activated scene "${scene.name}"`,
    });
    return res.json({ ok: true, zones: sonos.getZones({ role: req.user.role }) });
  });

  router.delete('/scenes/:id', requireAdmin, (req, res) => {
    const scene = db.getScene(req.params.id);
    if (!scene) {
      return res.status(404).json({ error: 'Scene not found' });
    }
    db.deleteScene(scene.id);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'scene.delete',
      summary: `Deleted scene "${scene.name}"`,
    });
    sse.broadcast('scenes.updated', { action: 'deleted', id: scene.id });
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createScenesRouter };
