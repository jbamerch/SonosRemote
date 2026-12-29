const EventEmitter = require('events');
const { MockSonosProvider } = require('./mockProvider');
const { RealSonosProvider } = require('./realProvider');
const { parseSpeakerIps } = require('../config');
const {
  enforceRoomVolumeCap,
  calculateGroupVolumeTargets,
} = require('../volumeCap');

class SonosController extends EventEmitter {
  constructor({ config, db }) {
    super();
    this.config = config;
    this.db = db;
    this.isMockMode = Boolean(config.mockSonos);

    if (this.isMockMode) {
      this.provider = new MockSonosProvider();
    } else {
      this.provider = new RealSonosProvider({
        discoveryTimeoutMs: config.discoveryTimeoutMs,
        getManualIps: () => {
          const fromDb = parseSpeakerIps(this.db.getSetting('manual_speaker_ips', ''));
          return fromDb.length > 0 ? fromDb : config.manualSpeakerIps;
        },
      });
    }

    this.provider.on('state.updated', () => this.emit('state.updated'));
    this.provider.on('topology.updated', () => this.emit('topology.updated'));
  }

  async initialize() {
    return this.provider.initialize();
  }

  async shutdown() {
    return this.provider.shutdown();
  }

  async rescan() {
    return this.provider.rescan();
  }

  getSpeakerIp(speakerId) {
    return this.provider.getSpeakerIp(speakerId);
  }

  getFirstSpeakerIp() {
    if (typeof this.provider.getFirstSpeakerIp === 'function') {
      return this.provider.getFirstSpeakerIp();
    }
    return null;
  }

  getSpeakerCount() {
    return this.provider.getSpeakerCount();
  }

  /**
   * Returns enriched zones with room_policies (maxVolume, hidden) merged in.
   * For non-admin users, rooms marked hidden are filtered out unless includeHidden=true.
   */
  getZones({ role = 'admin', includeHidden = false } = {}) {
    const rawZones = this.provider.getZones();
    const policies = this.db.getAllRoomPolicies();

    const enriched = rawZones
      .map((zone) => {
        const members = zone.members
          .map((m) => {
            const policy = policies[m.uuid] || { max_volume: 100, hidden: false };
            return {
              ...m,
              maxVolume: policy.max_volume,
              hidden: policy.hidden,
            };
          })
          .filter((m) => includeHidden || role === 'admin' || !m.hidden);

        if (members.length === 0) return null;

        const maxGroupCap =
          role === 'admin'
            ? 100
            : Math.min(...members.map((m) => m.maxVolume));

        return {
          ...zone,
          maxVolumeCap: maxGroupCap,
          members,
        };
      })
      .filter(Boolean);

    return enriched;
  }

  async transport(uuid, action) {
    return this.provider.transport(uuid, action);
  }

  async seek(uuid, positionSeconds) {
    return this.provider.seek(uuid, positionSeconds);
  }

  async setPlayMode(uuid, mode) {
    return this.provider.setPlayMode(uuid, mode);
  }

  /**
   * Adjusts room or group volume with server-side safety cap enforcement.
   */
  async setVolume(uuid, { volume, scope = 'room', mute }, role = 'controller') {
    if (typeof mute === 'boolean') {
      if (scope === 'group') {
        await this.provider.setGroupMute(uuid, mute);
      } else {
        await this.provider.setRoomMute(uuid, mute);
      }
    }

    if (volume === undefined || volume === null) {
      return { updated: true, capped: false };
    }

    if (scope === 'group') {
      const zones = this.getZones({ role: 'admin', includeHidden: true });
      const zone = zones.find(
        (z) => z.coordinatorUuid === uuid || z.members.some((m) => m.uuid === uuid)
      );
      if (!zone) throw new Error(`Zone not found: ${uuid}`);

      const calc = calculateGroupVolumeTargets(
        zone.members.map((m) => ({
          uuid: m.uuid,
          volume: m.volume,
          maxVolume: m.maxVolume,
        })),
        volume,
        role
      );

      await Promise.all(
        calc.targets.map((t) => this.provider.setRoomVolume(t.uuid, t.volume))
      );

      return {
        scope: 'group',
        volume: calc.appliedGroupVolume,
        capped: calc.anyCapped,
        targets: calc.targets,
      };
    }

    // Single room scope
    const policy = this.db.getRoomPolicy(uuid);
    const enforced = enforceRoomVolumeCap(volume, policy.max_volume, role);
    await this.provider.setRoomVolume(uuid, enforced.volume);
    return {
      scope: 'room',
      uuid,
      volume: enforced.volume,
      capped: enforced.capped,
      maxVolume: enforced.maxVolume,
    };
  }

  async groupSpeakers(params) {
    return this.provider.groupSpeakers(params);
  }

  async transferPlayback(sourceUuid, targetUuid) {
    return this.provider.transferPlayback(sourceUuid, targetUuid);
  }

  async switchSource(uuid, source) {
    return this.provider.switchSource(uuid, source);
  }

  async getQueue(uuid) {
    return this.provider.getQueue(uuid);
  }

  async addToQueue(uuid, payload) {
    return this.provider.addToQueue(uuid, payload);
  }

  async saveQueueAsPlaylist(uuid, title) {
    return this.provider.saveQueueAsPlaylist(uuid, title);
  }

  async playQueueIndex(uuid, index) {
    return this.provider.playQueueIndex(uuid, index);
  }

  async removeQueueItem(uuid, index) {
    return this.provider.removeQueueItem(uuid, index);
  }

  async clearQueue(uuid) {
    return this.provider.clearQueue(uuid);
  }

  async getFavorites() {
    return this.provider.getFavorites();
  }

  async getPlaylists() {
    return this.provider.getPlaylists();
  }

  async browseLibrary(objectId) {
    return this.provider.browseLibrary(objectId);
  }

  async listAlarms() {
    return this.provider.listAlarms();
  }

  async patchAlarm(id, patch) {
    return this.provider.patchAlarm(id, patch);
  }

  async playAnnouncement(opts) {
    return this.provider.playAnnouncement(opts);
  }

  async playFavorite(uuid, payload) {
    await this.provider.playFavorite(uuid, payload);
    this.db.recordRecentlyPlayed({
      title: payload.title || 'Favorite',
      uri: payload.uri,
      metadata: payload.metadata || null,
      albumArtUrl: payload.albumArtUrl || null,
      source: payload.source || 'Sonos',
    });
  }

  getYoutubeMusicCreds() {
    const authToken = this.db.getSetting('ytm_smapi_token', '');
    const key = this.db.getSetting('ytm_smapi_key', '');
    return authToken && key ? { authToken, key } : null;
  }

  saveYoutubeMusicCreds({ authToken, key }) {
    this.db.setSetting('ytm_smapi_token', String(authToken || ''));
    this.db.setSetting('ytm_smapi_key', String(key || ''));
  }

  clearYoutubeMusicCreds() {
    this.db.setSetting('ytm_smapi_token', '');
    this.db.setSetting('ytm_smapi_key', '');
  }

  hasYoutubeMusicLinked() {
    return Boolean(this.getYoutubeMusicCreds());
  }

  async startYoutubeMusicLink() {
    return this.provider.startYoutubeMusicLink();
  }

  async completeYoutubeMusicLink(linkCode) {
    return this.provider.completeYoutubeMusicLink(linkCode, (creds) =>
      this.saveYoutubeMusicCreds(creds)
    );
  }

  async browseYoutubeMusic(id = 'root') {
    return this.provider.browseYoutubeMusic(id, this.getYoutubeMusicCreds(), (creds) =>
      this.saveYoutubeMusicCreds(creds)
    );
  }

  async searchYoutubeMusic(term, category = 'tracks') {
    return this.provider.searchYoutubeMusic(
      term,
      category,
      this.getYoutubeMusicCreds(),
      (creds) => this.saveYoutubeMusicCreds(creds)
    );
  }

  async playYoutubeMusicItem(uuid, payload) {
    await this.provider.playYoutubeMusicItem(uuid, payload);
    this.db.recordRecentlyPlayed({
      title: payload.title || 'YouTube Music',
      uri: `x-sonosapi-hls-static:${payload.id}?sid=284&flags=8&sn=2`,
      albumArtUrl: payload.albumArtUrl || null,
      source: 'YouTube Music',
    });
  }

  async setAudioSettings(uuid, settings) {
    return this.provider.setAudioSettings(uuid, settings);
  }

  async setSleepTimer(uuid, minutes) {
    return this.provider.setSleepTimer(uuid, minutes);
  }

  async pauseAll(opts = {}) {
    return this.provider.pauseAll(opts);
  }

  async activateScene(scene, role = 'admin') {
    const zones = this.getZones({ role: 'admin', includeHidden: true });
    const allMembers = zones.flatMap((z) => z.members);
    if (allMembers.length === 0) {
      throw new Error('No Sonos speakers available');
    }

    let primaryUuid = scene.coordinator_uuid || allMembers[0].uuid;

    if (scene.group_all) {
      await this.groupSpeakers({ action: 'group_all', coordinatorUuid: primaryUuid });
    } else if (scene.coordinator_uuid && Array.isArray(scene.member_uuids) && scene.member_uuids.length > 0) {
      await this.groupSpeakers({
        coordinatorUuid: scene.coordinator_uuid,
        memberUuids: scene.member_uuids,
      });
    }

    if (scene.room_volumes && typeof scene.room_volumes === 'object') {
      for (const [roomUuid, vol] of Object.entries(scene.room_volumes)) {
        if (allMembers.some((m) => m.uuid === roomUuid)) {
          await this.setVolume(roomUuid, { volume: vol, scope: 'room' }, role);
        }
      }
    }

    if (scene.favorite_uri) {
      await this.playFavorite(primaryUuid, {
        uri: scene.favorite_uri,
        metadata: scene.favorite_metadata || '',
        title: scene.favorite_title || scene.name,
        source: 'Scene',
      });
    }
  }
}

module.exports = { SonosController };
