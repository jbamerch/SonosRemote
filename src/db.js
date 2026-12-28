const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function toPlain(row) {
  if (!row || typeof row !== 'object') return row;
  return { ...row };
}

function toPlainList(rows) {
  return Array.isArray(rows) ? rows.map(toPlain) : [];
}

class AppDatabase {
  constructor(dbPath, defaults = {}) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    try {
      this.db.exec('PRAGMA journal_mode = WAL;');
    } catch {
      // Fallback to default journal mode on filesystems without WAL support
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDefaults(defaults);
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'controller')) DEFAULT 'controller',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_policies (
        room_uuid TEXT PRIMARY KEY,
        room_name TEXT NOT NULL DEFAULT '',
        max_volume INTEGER NOT NULL DEFAULT 100 CHECK(max_volume >= 0 AND max_volume <= 100),
        hidden INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS schedules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        days TEXT NOT NULL,
        time_hhmm TEXT NOT NULL,
        target_type TEXT NOT NULL CHECK(target_type IN ('all', 'room')) DEFAULT 'all',
        target_room_uuid TEXT,
        action TEXT NOT NULL CHECK(action IN ('play_favorite', 'set_volume', 'pause_all')),
        favorite_id TEXT,
        favorite_title TEXT,
        favorite_uri TEXT,
        favorite_metadata TEXT,
        volume INTEGER,
        group_all INTEGER NOT NULL DEFAULT 0,
        last_run_at TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        user_name TEXT NOT NULL,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS scenes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'sparkles',
        group_all INTEGER NOT NULL DEFAULT 0,
        coordinator_uuid TEXT,
        member_uuids TEXT NOT NULL DEFAULT '[]',
        room_volumes TEXT NOT NULL DEFAULT '{}',
        favorite_uri TEXT,
        favorite_metadata TEXT,
        favorite_title TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS recently_played (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        uri TEXT NOT NULL UNIQUE,
        metadata TEXT,
        album_art_url TEXT,
        source TEXT,
        played_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('radio', 'youtube', 'stream', 'favorite')) DEFAULT 'radio',
        uri TEXT NOT NULL UNIQUE,
        subtitle TEXT,
        album_art_url TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_recently_played_at ON recently_played(played_at DESC);
    `);
  }

  seedDefaults(defaults = {}) {
    const initialSettings = {
      timezone: defaults.timezone || 'America/Toronto',
      manual_speaker_ips: Array.isArray(defaults.manualSpeakerIps)
        ? defaults.manualSpeakerIps.join(',')
        : '',
      app_title: defaults.appTitle || 'SonosRemote',
      default_room_id: '',
    };

    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
    );
    for (const [k, v] of Object.entries(initialSettings)) {
      stmt.run(k, String(v));
    }
  }

  healthCheck() {
    const row = this.db.prepare('SELECT 1 AS ok').get();
    return Boolean(row && row.ok === 1);
  }

  close() {
    this.db.close();
  }

  // ---- Users ----
  countUsers() {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get();
    return Number(row ? row.count : 0);
  }

  countActiveAdmins() {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = 1")
      .get();
    return Number(row ? row.count : 0);
  }

  getUserByEmail(email) {
    return toPlain(
      this.db
        .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
        .get(String(email || '').trim())
    );
  }

  getUserById(id) {
    return toPlain(
      this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id))
    );
  }

  listUsers() {
    return toPlainList(
      this.db
        .prepare(
          'SELECT id, name, email, role, is_active, created_at FROM users ORDER BY id ASC'
        )
        .all()
    );
  }

  createUser({ name, email, passwordHash, role = 'controller', isActive = 1 }) {
    const res = this.db
      .prepare(
        'INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?)'
      )
      .run(
        String(name).trim(),
        String(email).trim().toLowerCase(),
        passwordHash,
        role === 'admin' ? 'admin' : 'controller',
        isActive ? 1 : 0
      );
    const id = Number(res.lastInsertRowid);
    const user = this.getUserById(id);
    delete user.password_hash;
    return user;
  }

  updateUser(id, fields = {}) {
    const existing = this.getUserById(id);
    if (!existing) return null;

    const name = fields.name !== undefined ? String(fields.name).trim() : existing.name;
    const email =
      fields.email !== undefined
        ? String(fields.email).trim().toLowerCase()
        : existing.email;
    const role =
      fields.role !== undefined
        ? fields.role === 'admin'
          ? 'admin'
          : 'controller'
        : existing.role;
    const isActive =
      fields.isActive !== undefined ? (fields.isActive ? 1 : 0) : existing.is_active;
    const passwordHash =
      fields.passwordHash !== undefined ? fields.passwordHash : existing.password_hash;

    this.db
      .prepare(
        'UPDATE users SET name = ?, email = ?, role = ?, is_active = ?, password_hash = ? WHERE id = ?'
      )
      .run(name, email, role, isActive, passwordHash, Number(id));

    const updated = this.getUserById(id);
    delete updated.password_hash;
    return updated;
  }

  deleteUser(id) {
    const res = this.db.prepare('DELETE FROM users WHERE id = ?').run(Number(id));
    return Number(res.changes) > 0;
  }

  // ---- Settings ----
  getAllSettings() {
    const rows = this.db.prepare('SELECT key, value FROM settings').all();
    const out = {};
    for (const r of rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  getSetting(key, fallback = '') {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(String(key));
    return row ? row.value : fallback;
  }

  setSetting(key, value) {
    this.db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(String(key), String(value));
  }

  updateSettings(patch = {}) {
    const allowed = ['timezone', 'manual_speaker_ips', 'app_title', 'default_room_id'];
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        this.setSetting(key, String(patch[key]));
      }
    }
    return this.getAllSettings();
  }

  // ---- Room Policies ----
  getAllRoomPolicies() {
    const rows = toPlainList(
      this.db.prepare('SELECT * FROM room_policies ORDER BY room_name ASC').all()
    );
    const map = {};
    for (const row of rows) {
      map[row.room_uuid] = {
        room_uuid: row.room_uuid,
        room_name: row.room_name,
        max_volume: Number(row.max_volume),
        hidden: Boolean(row.hidden),
      };
    }
    return map;
  }

  getRoomPolicy(roomUuid) {
    const row = this.db
      .prepare('SELECT * FROM room_policies WHERE room_uuid = ?')
      .get(String(roomUuid));
    if (!row) {
      return {
        room_uuid: String(roomUuid),
        room_name: '',
        max_volume: 100,
        hidden: false,
      };
    }
    return {
      room_uuid: row.room_uuid,
      room_name: row.room_name,
      max_volume: Number(row.max_volume),
      hidden: Boolean(row.hidden),
    };
  }

  upsertRoomPolicy(roomUuid, { roomName, maxVolume, hidden }) {
    const existing = this.getRoomPolicy(roomUuid);
    const nextName = roomName !== undefined ? String(roomName) : existing.room_name;
    const nextMax =
      maxVolume !== undefined
        ? Math.max(0, Math.min(100, Math.round(Number(maxVolume))))
        : existing.max_volume;
    const nextHidden = hidden !== undefined ? (hidden ? 1 : 0) : existing.hidden ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO room_policies (room_uuid, room_name, max_volume, hidden)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(room_uuid) DO UPDATE SET
           room_name = excluded.room_name,
           max_volume = excluded.max_volume,
           hidden = excluded.hidden`
      )
      .run(String(roomUuid), nextName, nextMax, nextHidden);

    return this.getRoomPolicy(roomUuid);
  }

  // ---- Schedules ----
  listSchedules() {
    return toPlainList(
      this.db.prepare('SELECT * FROM schedules ORDER BY time_hhmm ASC, id ASC').all()
    ).map((s) => ({
      ...s,
      enabled: Boolean(s.enabled),
      group_all: Boolean(s.group_all),
    }));
  }

  getSchedule(id) {
    const row = this.db
      .prepare('SELECT * FROM schedules WHERE id = ?')
      .get(Number(id));
    if (!row) return null;
    const plain = toPlain(row);
    return {
      ...plain,
      enabled: Boolean(plain.enabled),
      group_all: Boolean(plain.group_all),
    };
  }

  createSchedule(data) {
    const res = this.db
      .prepare(
        `INSERT INTO schedules (
          name, enabled, days, time_hhmm, target_type, target_room_uuid,
          action, favorite_id, favorite_title, favorite_uri, favorite_metadata,
          volume, group_all
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.name,
        data.enabled ? 1 : 0,
        data.days,
        data.time_hhmm,
        data.target_type,
        data.target_room_uuid || null,
        data.action,
        data.favorite_id || null,
        data.favorite_title || null,
        data.favorite_uri || null,
        data.favorite_metadata || null,
        data.volume !== undefined && data.volume !== null ? Number(data.volume) : null,
        data.group_all ? 1 : 0
      );
    return this.getSchedule(Number(res.lastInsertRowid));
  }

  updateSchedule(id, data) {
    const existing = this.getSchedule(id);
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE schedules SET
          name = ?, enabled = ?, days = ?, time_hhmm = ?, target_type = ?,
          target_room_uuid = ?, action = ?, favorite_id = ?, favorite_title = ?,
          favorite_uri = ?, favorite_metadata = ?, volume = ?, group_all = ?
         WHERE id = ?`
      )
      .run(
        data.name ?? existing.name,
        data.enabled !== undefined ? (data.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        data.days ?? existing.days,
        data.time_hhmm ?? existing.time_hhmm,
        data.target_type ?? existing.target_type,
        data.target_room_uuid !== undefined
          ? data.target_room_uuid
          : existing.target_room_uuid,
        data.action ?? existing.action,
        data.favorite_id !== undefined ? data.favorite_id : existing.favorite_id,
        data.favorite_title !== undefined
          ? data.favorite_title
          : existing.favorite_title,
        data.favorite_uri !== undefined ? data.favorite_uri : existing.favorite_uri,
        data.favorite_metadata !== undefined
          ? data.favorite_metadata
          : existing.favorite_metadata,
        data.volume !== undefined ? data.volume : existing.volume,
        data.group_all !== undefined
          ? data.group_all
            ? 1
            : 0
          : existing.group_all
            ? 1
            : 0,
        Number(id)
      );

    return this.getSchedule(id);
  }

  markScheduleRun(id, isoTimestamp) {
    this.db
      .prepare('UPDATE schedules SET last_run_at = ? WHERE id = ?')
      .run(isoTimestamp || new Date().toISOString(), Number(id));
  }

  deleteSchedule(id) {
    const res = this.db.prepare('DELETE FROM schedules WHERE id = ?').run(Number(id));
    return Number(res.changes) > 0;
  }

  // ---- Audit Logs ----
  addAuditLog({ userId = null, userName = 'System', action, summary }) {
    const res = this.db
      .prepare(
        'INSERT INTO audit_logs (user_id, user_name, action, summary) VALUES (?, ?, ?, ?)'
      )
      .run(userId ? Number(userId) : null, String(userName), String(action), String(summary));

    // Keep audit log bounded to latest 1000 rows
    this.db
      .prepare(
        'DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 1000)'
      )
      .run();

    return Number(res.lastInsertRowid);
  }

  listAuditLogs({ limit = 100, query = '' } = {}) {
    const safeLimit = Math.max(1, Math.min(250, Number(limit) || 100));
    if (query && query.trim()) {
      const q = `%${query.trim()}%`;
      return toPlainList(
        this.db
          .prepare(
            `SELECT * FROM audit_logs
             WHERE user_name LIKE ? OR action LIKE ? OR summary LIKE ?
             ORDER BY id DESC LIMIT ?`
          )
          .all(q, q, q, safeLimit)
      );
    }
    return toPlainList(
      this.db
        .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
        .all(safeLimit)
    );
  }

  // ---- Scenes / Quick Presets ----
  listScenes() {
    return toPlainList(
      this.db.prepare('SELECT * FROM scenes ORDER BY id DESC').all()
    ).map((row) => ({
      ...row,
      group_all: Boolean(row.group_all),
      member_uuids: safeJsonParse(row.member_uuids, []),
      room_volumes: safeJsonParse(row.room_volumes, {}),
    }));
  }

  getScene(id) {
    const row = this.db.prepare('SELECT * FROM scenes WHERE id = ?').get(Number(id));
    if (!row) return null;
    const plain = toPlain(row);
    return {
      ...plain,
      group_all: Boolean(plain.group_all),
      member_uuids: safeJsonParse(plain.member_uuids, []),
      room_volumes: safeJsonParse(plain.room_volumes, {}),
    };
  }

  createScene(data) {
    const res = this.db
      .prepare(
        `INSERT INTO scenes (
          name, icon, group_all, coordinator_uuid, member_uuids, room_volumes,
          favorite_uri, favorite_metadata, favorite_title
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(data.name).trim(),
        String(data.icon || 'sparkles').trim(),
        data.group_all ? 1 : 0,
        data.coordinator_uuid || null,
        JSON.stringify(Array.isArray(data.member_uuids) ? data.member_uuids : []),
        JSON.stringify(
          data.room_volumes && typeof data.room_volumes === 'object'
            ? data.room_volumes
            : {}
        ),
        data.favorite_uri || null,
        data.favorite_metadata || null,
        data.favorite_title || null
      );
    return this.getScene(Number(res.lastInsertRowid));
  }

  deleteScene(id) {
    const res = this.db.prepare('DELETE FROM scenes WHERE id = ?').run(Number(id));
    return Number(res.changes) > 0;
  }

  // ---- Recently Played ----
  recordRecentlyPlayed({ title, uri, metadata = null, albumArtUrl = null, source = 'Sonos' }) {
    if (!uri || !title) return;
    this.db
      .prepare(
        `INSERT INTO recently_played (title, uri, metadata, album_art_url, source, played_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(uri) DO UPDATE SET
           title = excluded.title,
           metadata = excluded.metadata,
           album_art_url = COALESCE(excluded.album_art_url, recently_played.album_art_url),
           source = excluded.source,
           played_at = datetime('now')`
      )
      .run(
        String(title),
        String(uri),
        metadata ? String(metadata) : null,
        albumArtUrl ? String(albumArtUrl) : null,
        String(source || 'Sonos')
      );

    this.db
      .prepare(
        'DELETE FROM recently_played WHERE id NOT IN (SELECT id FROM recently_played ORDER BY played_at DESC LIMIT 20)'
      )
      .run();
  }

  listRecentlyPlayed(limit = 12) {
    const safeLimit = Math.max(1, Math.min(20, Number(limit) || 12));
    return toPlainList(
      this.db
        .prepare('SELECT * FROM recently_played ORDER BY played_at DESC LIMIT ?')
        .all(safeLimit)
    );
  }

  // ---- Custom Bookmarks (Pinned Radio / YouTube / Streams) ----
  listBookmarks() {
    return toPlainList(
      this.db.prepare('SELECT * FROM bookmarks ORDER BY id DESC').all()
    );
  }

  upsertBookmark({ title, kind = 'radio', uri, subtitle = '', albumArtUrl = null }) {
    const safeKind = ['radio', 'youtube', 'stream', 'favorite'].includes(kind)
      ? kind
      : 'radio';
    this.db
      .prepare(
        `INSERT INTO bookmarks (title, kind, uri, subtitle, album_art_url)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(uri) DO UPDATE SET
           title = excluded.title,
           kind = excluded.kind,
           subtitle = excluded.subtitle,
           album_art_url = COALESCE(excluded.album_art_url, bookmarks.album_art_url)`
      )
      .run(
        String(title).trim(),
        safeKind,
        String(uri).trim(),
        String(subtitle || '').trim(),
        albumArtUrl ? String(albumArtUrl).trim() : null
      );
    return toPlain(
      this.db.prepare('SELECT * FROM bookmarks WHERE uri = ?').get(String(uri).trim())
    );
  }

  deleteBookmark(id) {
    const res = this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(Number(id));
    return Number(res.changes) > 0;
  }
}

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

module.exports = { AppDatabase };
