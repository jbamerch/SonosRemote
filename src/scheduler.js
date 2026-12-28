const cron = require('node-cron');

const VALID_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_MAP = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

function normalizeDays(daysInput) {
  const arr = Array.isArray(daysInput)
    ? daysInput
    : String(daysInput || '')
        .split(',')
        .map((d) => d.trim().toLowerCase());
  const unique = [];
  for (const d of arr) {
    if (VALID_DAYS.includes(d) && !unique.includes(d)) {
      unique.push(d);
    }
  }
  return unique;
}

function isValidTimeHHMM(timeStr) {
  return typeof timeStr === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim());
}

/**
 * Extracts local day-of-week ('mon'..'sun'), HH:MM, and minuteKey in the target IANA timezone.
 */
function getZonedTimeParts(date, timezone = 'America/Toronto') {
  let tz = timezone || 'UTC';
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    tz = 'UTC';
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  const parts = {};
  for (const p of formatter.formatToParts(date)) {
    parts[p.type] = p.value;
  }

  // Some locales/engines emit hour "24" for midnight when hour12: false
  const hour = parts.hour === '24' ? '00' : String(parts.hour).padStart(2, '0');
  const minute = String(parts.minute).padStart(2, '0');
  const day = String(parts.weekday || '').slice(0, 3).toLowerCase();
  const timeHHMM = `${hour}:${minute}`;
  const minuteKey = `${parts.year}-${parts.month}-${parts.day} ${timeHHMM}`;

  return { day, timeHHMM, minuteKey, timezone: tz };
}

/**
 * Pure matching function: determines whether a schedule should execute at `nowDate` in `timezone`.
 */
function shouldScheduleRun(schedule, nowDate, timezone = 'America/Toronto') {
  if (!schedule || !schedule.enabled) return false;
  if (!isValidTimeHHMM(schedule.time_hhmm)) return false;

  const allowedDays = normalizeDays(schedule.days);
  if (allowedDays.length === 0) return false;

  const { day, timeHHMM } = getZonedTimeParts(nowDate, timezone);
  return allowedDays.includes(day) && schedule.time_hhmm.trim() === timeHHMM;
}

class ScheduleWorker {
  constructor({ db, sonos, sse }) {
    this.db = db;
    this.sonos = sonos;
    this.sse = sse;
    this.task = null;
    this.executedMinuteKeys = new Map(); // scheduleId -> minuteKey
  }

  start() {
    if (this.task) return;
    this.task = cron.schedule('* * * * *', () => {
      this.tick(new Date()).catch((err) => {
        console.error('[Scheduler] Tick failed:', err.message);
      });
    });
  }

  stop() {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }
  }

  async tick(now = new Date()) {
    const timezone = this.db.getSetting('timezone', 'America/Toronto');
    const { minuteKey } = getZonedTimeParts(now, timezone);
    const schedules = this.db.listSchedules();

    for (const schedule of schedules) {
      if (!shouldScheduleRun(schedule, now, timezone)) continue;
      if (this.executedMinuteKeys.get(schedule.id) === minuteKey) continue;

      this.executedMinuteKeys.set(schedule.id, minuteKey);
      try {
        await this.executeSchedule(schedule, { triggeredBy: 'Scheduler' });
      } catch (err) {
        console.error(`[Scheduler] Schedule #${schedule.id} (${schedule.name}) failed:`, err.message);
        this.db.addAuditLog({
          userName: 'Scheduler',
          action: 'schedule.error',
          summary: `Schedule "${schedule.name}" failed: ${err.message}`,
        });
      }
    }
  }

  async executeSchedule(schedule, { triggeredBy = 'Scheduler', userId = null } = {}) {
    const zones = this.sonos.getZones({ role: 'admin', includeHidden: true });
    const allRooms = zones.flatMap((z) => z.members);

    if (allRooms.length === 0) {
      throw new Error('No Sonos speakers discovered');
    }

    const resolveTargetUuid = () => {
      if (schedule.target_type === 'room' && schedule.target_room_uuid) {
        const match = allRooms.find((r) => r.uuid === schedule.target_room_uuid);
        if (match) return match.uuid;
      }
      return allRooms[0].uuid;
    };

    if (schedule.action === 'pause_all') {
      await this.sonos.pauseAll();
    } else if (schedule.action === 'set_volume') {
      const vol = Math.max(0, Math.min(100, Number(schedule.volume ?? 30)));
      if (schedule.target_type === 'all') {
        await Promise.all(
          allRooms.map((r) =>
            this.sonos.setVolume(r.uuid, { volume: vol, scope: 'room' }, 'admin')
          )
        );
      } else {
        const target = resolveTargetUuid();
        await this.sonos.setVolume(target, { volume: vol, scope: 'room' }, 'admin');
      }
    } else if (schedule.action === 'play_favorite') {
      const targetUuid = resolveTargetUuid();
      if (schedule.group_all || schedule.target_type === 'all') {
        await this.sonos.groupSpeakers({
          action: 'group_all',
          coordinatorUuid: targetUuid,
        });
      }

      if (schedule.volume !== null && schedule.volume !== undefined) {
        const vol = Math.max(0, Math.min(100, Number(schedule.volume)));
        if (schedule.group_all || schedule.target_type === 'all') {
          await Promise.all(
            allRooms.map((r) =>
              this.sonos.setVolume(r.uuid, { volume: vol, scope: 'room' }, 'admin')
            )
          );
        } else {
          await this.sonos.setVolume(targetUuid, { volume: vol, scope: 'room' }, 'admin');
        }
      }

      let uri = schedule.favorite_uri;
      let metadata = schedule.favorite_metadata;
      let title = schedule.favorite_title || schedule.name;

      // Resolve by favorite_id or title if URI wasn't stored
      if (!uri && (schedule.favorite_id || schedule.favorite_title)) {
        const [favs, playlists] = await Promise.all([
          this.sonos.getFavorites(),
          this.sonos.getPlaylists(),
        ]);
        const match = [...favs, ...playlists].find(
          (item) =>
            (schedule.favorite_id && item.id === schedule.favorite_id) ||
            (schedule.favorite_title && item.title === schedule.favorite_title)
        );
        if (match) {
          uri = match.uri;
          metadata = match.metadata;
          title = match.title;
        }
      }

      if (!uri) {
        throw new Error(`Favorite "${title}" could not be resolved`);
      }

      await this.sonos.playFavorite(targetUuid, {
        uri,
        metadata: metadata || '',
        title,
        source: 'Schedule',
      });
    } else {
      throw new Error(`Unsupported schedule action: ${schedule.action}`);
    }

    const nowIso = new Date().toISOString();
    this.db.markScheduleRun(schedule.id, nowIso);
    this.db.addAuditLog({
      userId,
      userName: triggeredBy,
      action: 'schedule.run',
      summary: `Executed schedule "${schedule.name}" (${schedule.action})`,
    });

    if (this.sse) {
      this.sse.broadcast('schedules.updated', { id: schedule.id, last_run_at: nowIso });
    }
    return { ok: true, executedAt: nowIso };
  }
}

module.exports = {
  VALID_DAYS,
  WEEKDAY_MAP,
  normalizeDays,
  isValidTimeHHMM,
  getZonedTimeParts,
  shouldScheduleRun,
  ScheduleWorker,
};
