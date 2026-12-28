const express = require('express');
const { hashPassword } = require('../auth');
const { parseSpeakerIps } = require('../config');

function createAdminRouter({ db, sonos, sse, requireAdmin }) {
  const router = express.Router();

  // All routes here require admin role
  router.use(requireAdmin);

  // ---- Settings ----
  router.get('/settings', (req, res) => {
    res.json({
      settings: db.getAllSettings(),
      roomPolicies: db.getAllRoomPolicies(),
      mockMode: sonos.isMockMode,
      speakerCount: sonos.getSpeakerCount(),
    });
  });

  router.put('/settings', (req, res) => {
    const body = req.body || {};
    const patch = {};

    if (body.timezone !== undefined) {
      const tz = String(body.timezone).trim();
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
      } catch {
        return res.status(400).json({ error: `Invalid IANA timezone: ${tz}` });
      }
      patch.timezone = tz;
    }

    if (body.manual_speaker_ips !== undefined) {
      const raw = String(body.manual_speaker_ips).trim();
      if (raw) {
        const ips = parseSpeakerIps(raw);
        if (ips.length === 0) {
          return res
            .status(400)
            .json({ error: 'Provide valid comma-separated IPv4 addresses (e.g. 192.168.1.50)' });
        }
        patch.manual_speaker_ips = ips.join(',');
      } else {
        patch.manual_speaker_ips = '';
      }
    }

    if (body.app_title !== undefined) {
      const title = String(body.app_title).trim();
      if (!title || title.length > 50) {
        return res.status(400).json({ error: 'App title must be 1–50 characters' });
      }
      patch.app_title = title;
    }

    if (body.default_room_id !== undefined) {
      patch.default_room_id = String(body.default_room_id).trim();
    }

    const updated = db.updateSettings(patch);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'settings.update',
      summary: `Updated settings (${Object.keys(patch).join(', ') || 'none'})`,
    });

    return res.json({ settings: updated });
  });

  // ---- Room Policies (Volume Caps & Hidden Rooms) ----
  router.get('/room-policies', (req, res) => {
    res.json({ roomPolicies: db.getAllRoomPolicies() });
  });

  router.put('/room-policies/:uuid', (req, res) => {
    const uuid = String(req.params.uuid || '').trim();
    if (!uuid) {
      return res.status(400).json({ error: 'Room UUID required' });
    }
    const { room_name, max_volume, hidden } = req.body || {};

    if (max_volume !== undefined) {
      const v = Number(max_volume);
      if (!Number.isFinite(v) || v < 0 || v > 100) {
        return res.status(400).json({ error: 'max_volume must be between 0 and 100' });
      }
    }

    const policy = db.upsertRoomPolicy(uuid, {
      roomName: room_name,
      maxVolume: max_volume,
      hidden,
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'policy.update',
      summary: `Updated room policy for ${policy.room_name || uuid} (max=${policy.max_volume}%, hidden=${policy.hidden})`,
    });

    sse.broadcast('state.updated', (role) => ({
      zones: sonos.getZones({ role }),
      speakerCount: sonos.getSpeakerCount(),
    }));

    return res.json({ policy });
  });

  // ---- Users Management ----
  router.get('/users', (req, res) => {
    res.json({ users: db.listUsers() });
  });

  router.post('/users', async (req, res) => {
    const { name, email, password, role = 'controller' } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (role !== 'admin' && role !== 'controller') {
      return res.status(400).json({ error: 'Role must be admin or controller' });
    }
    if (db.getUserByEmail(email)) {
      return res.status(409).json({ error: 'A user with this email already exists' });
    }

    const passwordHash = await hashPassword(password);
    const created = db.createUser({
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      passwordHash,
      role,
      isActive: 1,
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'user.create',
      summary: `Created ${role} user ${created.email}`,
    });

    return res.status(201).json({ user: created });
  });

  router.patch('/users/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.getUserById(id);
    if (!existing) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { name, email, password, role, is_active } = req.body || {};

    // Prevent demoting or disabling the last active admin
    const willBeAdmin = role !== undefined ? role === 'admin' : existing.role === 'admin';
    const willBeActive =
      is_active !== undefined ? Boolean(is_active) : Boolean(existing.is_active);
    if (
      existing.role === 'admin' &&
      existing.is_active &&
      (!willBeAdmin || !willBeActive) &&
      db.countActiveAdmins() <= 1
    ) {
      return res
        .status(400)
        .json({ error: 'Cannot disable or demote the last active admin account' });
    }

    if (email && String(email).trim().toLowerCase() !== existing.email) {
      if (db.getUserByEmail(email)) {
        return res.status(409).json({ error: 'Another user already uses that email' });
      }
    }

    let passwordHash;
    if (password !== undefined && String(password).length > 0) {
      if (String(password).length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
      }
      passwordHash = await hashPassword(password);
    }

    const updated = db.updateUser(id, {
      name,
      email,
      role,
      isActive: is_active,
      passwordHash,
    });

    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'user.update',
      summary: `Updated user ${updated.email} (role=${updated.role}, active=${Boolean(updated.is_active)})`,
    });

    return res.json({ user: updated });
  });

  router.delete('/users/:id', (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own active account' });
    }
    const existing = db.getUserById(id);
    if (!existing) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (existing.role === 'admin' && existing.is_active && db.countActiveAdmins() <= 1) {
      return res.status(400).json({ error: 'Cannot delete the last active admin account' });
    }

    db.deleteUser(id);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'user.delete',
      summary: `Deleted user ${existing.email}`,
    });

    return res.json({ ok: true });
  });

  // ---- Audit Logs ----
  router.get('/audit-logs', (req, res) => {
    const limit = Number(req.query.limit) || 100;
    const query = String(req.query.q || '');
    res.json({ logs: db.listAuditLogs({ limit, query }) });
  });

  return router;
}

module.exports = { createAdminRouter };
