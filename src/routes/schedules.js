const express = require('express');
const { normalizeDays, isValidTimeHHMM } = require('../scheduler');

const VALID_ACTIONS = new Set(['play_favorite', 'set_volume', 'pause_all']);

function validateSchedulePayload(body) {
  const name = String((body && body.name) || '').trim();
  if (!name || name.length > 100) {
    return { error: 'Schedule name is required (max 100 chars)' };
  }

  const daysArr = normalizeDays(body.days);
  if (daysArr.length === 0) {
    return { error: 'Select at least one valid day of the week (mon-sun)' };
  }

  const timeHHMM = String((body && body.time_hhmm) || '').trim();
  if (!isValidTimeHHMM(timeHHMM)) {
    return { error: 'Time must be in HH:MM 24-hour format (e.g. 08:30 or 21:00)' };
  }

  const targetType = body.target_type === 'room' ? 'room' : 'all';
  const targetRoomUuid =
    targetType === 'room' && body.target_room_uuid
      ? String(body.target_room_uuid).trim()
      : null;

  const action = String(body.action || '').trim();
  if (!VALID_ACTIONS.has(action)) {
    return { error: 'Action must be play_favorite, set_volume, or pause_all' };
  }

  let volume = null;
  if (body.volume !== undefined && body.volume !== null && body.volume !== '') {
    const v = Number(body.volume);
    if (!Number.isFinite(v) || v < 0 || v > 100) {
      return { error: 'Volume must be a number between 0 and 100' };
    }
    volume = Math.round(v);
  }

  if (action === 'set_volume' && volume === null) {
    return { error: 'Volume is required for set_volume schedules' };
  }

  if (
    action === 'play_favorite' &&
    !body.favorite_uri &&
    !body.favorite_id &&
    !body.favorite_title
  ) {
    return { error: 'Select a favorite or playlist for play_favorite schedules' };
  }

  return {
    data: {
      name,
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
      days: daysArr.join(','),
      time_hhmm: timeHHMM,
      target_type: targetType,
      target_room_uuid: targetRoomUuid,
      action,
      favorite_id: body.favorite_id ? String(body.favorite_id) : null,
      favorite_title: body.favorite_title ? String(body.favorite_title) : null,
      favorite_uri: body.favorite_uri ? String(body.favorite_uri) : null,
      favorite_metadata: body.favorite_metadata ? String(body.favorite_metadata) : null,
      volume,
      group_all: Boolean(body.group_all),
    },
  };
}

function createSchedulesRouter({ db, scheduler, sse, requireAdmin }) {
  const router = express.Router();

  router.get('/schedules', (req, res) => {
    res.json({
      schedules: db.listSchedules(),
      timezone: db.getSetting('timezone', 'America/Toronto'),
    });
  });

  router.post('/schedules', requireAdmin, (req, res) => {
    const validated = validateSchedulePayload(req.body || {});
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }
    const created = db.createSchedule(validated.data);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'schedule.create',
      summary: `Created schedule "${created.name}" (${created.time_hhmm})`,
    });
    sse.broadcast('schedules.updated', { action: 'created', id: created.id });
    return res.status(201).json({ schedule: created });
  });

  router.put('/schedules/:id', requireAdmin, (req, res) => {
    const existing = db.getSchedule(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Schedule not found' });
    }

    // Allow simple toggle-only updates or full updates
    const merged = { ...existing, ...(req.body || {}) };
    const validated = validateSchedulePayload(merged);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const updated = db.updateSchedule(existing.id, validated.data);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'schedule.update',
      summary: `Updated schedule "${updated.name}" (enabled=${updated.enabled})`,
    });
    sse.broadcast('schedules.updated', { action: 'updated', id: updated.id });
    return res.json({ schedule: updated });
  });

  router.delete('/schedules/:id', requireAdmin, (req, res) => {
    const existing = db.getSchedule(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Schedule not found' });
    }
    db.deleteSchedule(existing.id);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'schedule.delete',
      summary: `Deleted schedule "${existing.name}"`,
    });
    sse.broadcast('schedules.updated', { action: 'deleted', id: existing.id });
    return res.json({ ok: true });
  });

  router.post('/schedules/:id/run', requireAdmin, async (req, res) => {
    const schedule = db.getSchedule(req.params.id);
    if (!schedule) {
      return res.status(404).json({ error: 'Schedule not found' });
    }
    const result = await scheduler.executeSchedule(schedule, {
      triggeredBy: req.user.name,
      userId: req.user.id,
    });
    return res.json({ ok: true, ...result, schedule: db.getSchedule(schedule.id) });
  });

  return router;
}

module.exports = { createSchedulesRouter };
