const EventEmitter = require('events');
const { SonosManager, SonosEvents } = require('@svrooij/sonos');
const { rewriteAlbumArtUrl } = require('../artProxy');

function parseHmsToSeconds(hms) {
  if (!hms || typeof hms !== 'string') return 0;
  const parts = hms.split(':').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function formatSecondsToHms(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

function inferSourceName(uri = '', metadata = {}) {
  const u = String(uri || '').toLowerCase();
  if (u.includes('spotify') || u.includes('sid=9') || u.includes('sid=12')) return 'Spotify';
  if (u.includes('apple') || u.includes('sid=204')) return 'Apple Music';
  if (u.includes('tunein') || u.includes('sid=254') || u.includes('x-sonosapi-stream')) return 'TuneIn';
  if (u.includes('x-sonos-htastream')) return 'TV';
  if (u.includes('x-rincon-stream')) return 'Line-In';
  if (u.includes('airplay')) return 'AirPlay';
  if (u.includes('amazon') || u.includes('sid=201')) return 'Amazon Music';
  if (u.includes('tidal') || u.includes('sid=174')) return 'TIDAL';
  if (u.includes('youtube') || u.includes('sid=284')) return 'YouTube Music';
  if (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('x-rincon-mp3radio:')) {
    return 'Radio Stream';
  }
  if (metadata && metadata.Album) return 'Library';
  return 'Sonos';
}

function parsePlayMode(playModeStr) {
  const pm = String(playModeStr || 'NORMAL').toUpperCase();
  return {
    shuffle: pm.includes('SHUFFLE'),
    repeat: pm.includes('REPEAT_ONE')
      ? 'one'
      : pm.includes('REPEAT') || pm === 'SHUFFLE'
        ? 'all'
        : 'off',
  };
}

function buildSonosPlayMode(shuffle, repeat) {
  if (shuffle) {
    if (repeat === 'one') return 'SHUFFLE_REPEAT_ONE';
    if (repeat === 'all') return 'SHUFFLE';
    return 'SHUFFLE_NOREPEAT';
  }
  if (repeat === 'one') return 'REPEAT_ONE';
  if (repeat === 'all') return 'REPEAT_ALL';
  return 'NORMAL';
}

class RealSonosProvider extends EventEmitter {
  constructor({ getManualIps, discoveryTimeoutMs = 8000 }) {
    super();
    this.getManualIps = getManualIps;
    this.discoveryTimeoutMs = discoveryTimeoutMs;
    this.manager = null;
    this.deviceCache = new Map(); // uuid -> enriched metadata cache
    this.syncInterval = null;
    this.emitTimer = null;
    this.isScanning = false;
  }

  scheduleEmit(eventName) {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit(eventName);
    }, 120);
  }

  async initialize() {
    await this.rescan();
    if (!this.syncInterval) {
      this.syncInterval = setInterval(() => {
        this.refreshAllDeviceStates().catch(() => {});
      }, 15000);
      if (this.syncInterval.unref) this.syncInterval.unref();
    }
    return this.getZones();
  }

  async shutdown() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.manager) {
      try {
        this.manager.CancelSubscription();
      } catch {
        // ignore cleanup errors
      }
      this.manager = null;
    }
  }

  async rescan() {
    if (this.isScanning) return this.getZones();
    this.isScanning = true;

    try {
      if (this.manager) {
        try {
          this.manager.CancelSubscription();
        } catch {
          // ignore
        }
      }

      const manager = new SonosManager();
      let initialized = false;

      const manualIps =
        typeof this.getManualIps === 'function' ? this.getManualIps() : [];

      // Try manual speaker IPs first when configured (great for VLANs without SSDP multicast)
      for (const ip of manualIps) {
        try {
          await manager.InitializeFromDevice(ip);
          initialized = true;
          break;
        } catch (err) {
          console.warn(`[Sonos] Manual speaker IP ${ip} failed: ${err.message}`);
        }
      }

      // Fallback to SSDP multicast discovery
      if (!initialized) {
        try {
          const timeoutSec = Math.max(3, Math.round(this.discoveryTimeoutMs / 1000));
          await manager.InitializeWithDiscovery(timeoutSec);
          initialized = true;
        } catch (err) {
          console.warn(`[Sonos] SSDP discovery found no devices: ${err.message}`);
        }
      }

      this.manager = initialized ? manager : null;
      this.deviceCache.clear();

      if (this.manager) {
        for (const device of this.manager.Devices) {
          this.attachDeviceEvents(device);
        }
        await this.refreshAllDeviceStates();
      }

      this.emit('topology.updated');
      return this.getZones();
    } finally {
      this.isScanning = false;
    }
  }

  attachDeviceEvents(device) {
    device.Events.on(SonosEvents.Volume, () => {
      this.scheduleEmit('state.updated');
    });
    device.Events.on(SonosEvents.Mute, () => {
      this.scheduleEmit('state.updated');
    });
    device.Events.on(SonosEvents.CurrentTransportState, () => {
      this.refreshDevicePosition(device).catch(() => {});
      this.scheduleEmit('state.updated');
    });
    device.Events.on(SonosEvents.CurrentTrackMetadata, (track) => {
      const cache = this.ensureCache(device);
      cache.trackMeta = track;
      this.refreshDevicePosition(device).catch(() => {});
      this.scheduleEmit('state.updated');
    });
    device.Events.on(SonosEvents.GroupName, () => {
      this.scheduleEmit('topology.updated');
    });
    device.Events.on(SonosEvents.Coordinator, () => {
      this.scheduleEmit('topology.updated');
    });
    device.Events.on(SonosEvents.SubscriptionError, (err) => {
      console.warn(`[Sonos] Event subscription error on ${device.Name}: ${err?.message || err}`);
    });
  }

  ensureCache(device) {
    let entry = this.deviceCache.get(device.Uuid);
    if (!entry) {
      entry = {
        model: 'Sonos Speaker',
        isSoundbar: false,
        nightMode: null,
        speechEnhancement: null,
        bass: 0,
        treble: 0,
        loudness: true,
        crossfade: false,
        sleepTimerSeconds: 0,
        positionSeconds: 0,
        durationSeconds: 0,
        trackMeta: null,
        positionUpdatedAt: 0,
      };
      this.deviceCache.set(device.Uuid, entry);
    }
    return entry;
  }

  async refreshDevicePosition(device) {
    const cache = this.ensureCache(device);
    try {
      const pos = await device.AVTransportService.GetPositionInfo();
      if (pos) {
        cache.positionSeconds = parseHmsToSeconds(pos.RelTime);
        cache.durationSeconds = parseHmsToSeconds(pos.TrackDuration);
        cache.positionUpdatedAt = Date.now();
        if (pos.TrackMetaData && typeof pos.TrackMetaData === 'object') {
          cache.trackMeta = pos.TrackMetaData;
        }
      }
    } catch {
      // ignore transient UPnP errors
    }
  }

  async refreshAllDeviceStates() {
    if (!this.manager) return;
    await Promise.allSettled(
      this.manager.Devices.map(async (device) => {
        const cache = this.ensureCache(device);
        try {
          const desc = await device.GetDeviceDescription();
          if (desc && desc.modelName) {
            cache.model = desc.modelName;
          }
        } catch {
          // ignore
        }

        try {
          const [bassRes, trebleRes, loudnessRes] = await Promise.allSettled([
            device.RenderingControlService.GetBass({ InstanceID: 0 }),
            device.RenderingControlService.GetTreble({ InstanceID: 0 }),
            device.RenderingControlService.GetLoudness({ InstanceID: 0, Channel: 'Master' }),
          ]);
          if (bassRes.status === 'fulfilled' && bassRes.value) {
            cache.bass = Number(bassRes.value.CurrentBass) || 0;
          }
          if (trebleRes.status === 'fulfilled' && trebleRes.value) {
            cache.treble = Number(trebleRes.value.CurrentTreble) || 0;
          }
          if (loudnessRes.status === 'fulfilled' && loudnessRes.value) {
            cache.loudness = Boolean(loudnessRes.value.CurrentLoudness);
          }
        } catch {
          // ignore
        }

        // Probe soundbar-only features safely
        try {
          const [nm, se] = await Promise.all([
            device.GetNightMode(),
            device.GetSpeechEnhancement(),
          ]);
          if (typeof nm === 'boolean' || typeof se === 'boolean') {
            cache.isSoundbar = true;
            cache.nightMode = Boolean(nm);
            cache.speechEnhancement = Boolean(se);
          }
        } catch {
          cache.isSoundbar = false;
        }

        if (device.IsCoordinator) {
          await this.refreshDevicePosition(device);
          try {
            const [cf, sleep] = await Promise.allSettled([
              device.AVTransportService.GetCrossfadeMode({ InstanceID: 0 }),
              device.AVTransportService.GetRemainingSleepTimerDuration({ InstanceID: 0 }),
            ]);
            if (cf.status === 'fulfilled' && cf.value) {
              cache.crossfade = Boolean(cf.value.CrossfadeMode);
            }
            if (sleep.status === 'fulfilled' && sleep.value) {
              cache.sleepTimerSeconds = parseHmsToSeconds(
                sleep.value.RemainingSleepTimerDuration
              );
            }
          } catch {
            // ignore
          }
        }
      })
    );
  }

  getDevices() {
    return this.manager ? this.manager.Devices : [];
  }

  getDevice(uuid) {
    const dev = this.getDevices().find((d) => d.Uuid === uuid);
    if (!dev) throw new Error(`Sonos speaker not found: ${uuid}`);
    return dev;
  }

  getCoordinator(uuid) {
    const dev = this.getDevice(uuid);
    return dev.Coordinator || dev;
  }

  getSpeakerIp(speakerId) {
    const dev = this.getDevices().find((d) => d.Uuid === speakerId);
    return dev ? dev.Host : null;
  }

  getSpeakerCount() {
    return this.getDevices().length;
  }

  getGroupMembers(coordinatorUuid) {
    return this.getDevices().filter(
      (d) => (d.Coordinator ? d.Coordinator.Uuid : d.Uuid) === coordinatorUuid
    );
  }

  getZones() {
    const devices = this.getDevices();
    const groups = new Map();

    for (const dev of devices) {
      const coord = dev.Coordinator || dev;
      if (!groups.has(coord.Uuid)) {
        groups.set(coord.Uuid, { coordinator: coord, members: [] });
      }
      groups.get(coord.Uuid).members.push(dev);
    }

    const zones = [];
    for (const { coordinator, members } of groups.values()) {
      const cache = this.ensureCache(coordinator);
      const transportState = coordinator.CurrentTransportState || 'STOPPED';
      const isPlaying = transportState === 'PLAYING';
      const pm = parsePlayMode(coordinator.CurrentPlayMode);

      const groupVolume = Math.round(
        members.reduce((sum, m) => sum + (Number(m.Volume) || 0), 0) /
          Math.max(1, members.length)
      );
      const groupMuted = members.every((m) => Boolean(m.Muted));

      const meta = cache.trackMeta || {};
      const elapsedDelta =
        isPlaying && cache.positionUpdatedAt
          ? Math.floor((Date.now() - cache.positionUpdatedAt) / 1000)
          : 0;
      const estimatedPos = Math.min(
        cache.durationSeconds || 0,
        (cache.positionSeconds || 0) + elapsedDelta
      );

      const title = meta.Title || '';
      const rawArt = meta.AlbumArtUri || '';

      zones.push({
        id: coordinator.Uuid,
        coordinatorUuid: coordinator.Uuid,
        name:
          members.length > 1
            ? `${coordinator.Name} + ${members.length - 1}`
            : coordinator.Name,
        coordinatorName: coordinator.Name,
        transportState,
        isPlaying,
        volume: groupVolume,
        muted: groupMuted,
        playMode: {
          shuffle: pm.shuffle,
          repeat: pm.repeat,
          crossfade: Boolean(cache.crossfade),
        },
        sleepTimerSeconds: cache.sleepTimerSeconds || 0,
        track: title
          ? {
              title,
              artist: meta.Artist || '',
              album: meta.Album || '',
              source: inferSourceName(coordinator.CurrentTrackUri, meta),
              durationSeconds: cache.durationSeconds || 0,
              positionSeconds: estimatedPos,
              albumArtUrl: rewriteAlbumArtUrl(rawArt, coordinator.Uuid),
            }
          : null,
        members: members.map((m) => {
          const mc = this.ensureCache(m);
          return {
            uuid: m.Uuid,
            name: m.Name,
            ip: m.Host,
            model: mc.model,
            isCoordinator: m.Uuid === coordinator.Uuid,
            volume: Number(m.Volume) || 0,
            muted: Boolean(m.Muted),
            isSoundbar: Boolean(mc.isSoundbar),
            nightMode: mc.nightMode,
            speechEnhancement: mc.speechEnhancement,
            bass: mc.bass,
            treble: mc.treble,
            loudness: mc.loudness,
          };
        }),
      });
    }

    zones.sort((a, b) => a.coordinatorName.localeCompare(b.coordinatorName));
    return zones;
  }

  async transport(uuid, action) {
    const coord = this.getCoordinator(uuid);
    switch (action) {
      case 'play':
        await coord.Play();
        break;
      case 'pause':
        await coord.Pause();
        break;
      case 'stop':
        await coord.Stop();
        break;
      case 'toggle':
        await coord.TogglePlayback();
        break;
      case 'next':
        await coord.Next();
        break;
      case 'previous':
        await coord.Previous();
        break;
      default:
        throw new Error(`Unsupported transport action: ${action}`);
    }
    await this.refreshDevicePosition(coord);
    this.scheduleEmit('state.updated');
  }

  async seek(uuid, positionSeconds) {
    const coord = this.getCoordinator(uuid);
    await coord.SeekPosition(formatSecondsToHms(positionSeconds));
    await this.refreshDevicePosition(coord);
    this.scheduleEmit('state.updated');
  }

  async setPlayMode(uuid, { shuffle, repeat, crossfade }) {
    const coord = this.getCoordinator(uuid);
    const current = parsePlayMode(coord.CurrentPlayMode);
    const nextShuffle = typeof shuffle === 'boolean' ? shuffle : current.shuffle;
    const nextRepeat =
      repeat === 'off' || repeat === 'all' || repeat === 'one'
        ? repeat
        : current.repeat;

    if (typeof shuffle === 'boolean' || repeat !== undefined) {
      await coord.AVTransportService.SetPlayMode({
        InstanceID: 0,
        NewPlayMode: buildSonosPlayMode(nextShuffle, nextRepeat),
      });
    }

    if (typeof crossfade === 'boolean') {
      await coord.AVTransportService.SetCrossfadeMode({
        InstanceID: 0,
        CrossfadeMode: crossfade,
      });
      this.ensureCache(coord).crossfade = crossfade;
    }

    this.scheduleEmit('state.updated');
  }

  async setRoomVolume(uuid, volume) {
    const dev = this.getDevice(uuid);
    await dev.SetVolume(Math.max(0, Math.min(100, Math.round(volume))));
    this.scheduleEmit('state.updated');
  }

  async setRoomMute(uuid, muted) {
    const dev = this.getDevice(uuid);
    await dev.RenderingControlService.SetMute({
      InstanceID: 0,
      Channel: 'Master',
      DesiredMute: Boolean(muted),
    });
    this.scheduleEmit('state.updated');
  }

  async setGroupMute(uuid, muted) {
    const coord = this.getCoordinator(uuid);
    await coord.GroupRenderingControlService.SetGroupMute({
      InstanceID: 0,
      DesiredMute: Boolean(muted),
    });
    this.scheduleEmit('state.updated');
  }

  async groupSpeakers({ coordinatorUuid, memberUuids, action }) {
    const devices = this.getDevices();
    if (devices.length === 0) return;

    if (action === 'group_all') {
      const coord =
        (coordinatorUuid && devices.find((d) => d.Uuid === coordinatorUuid)) ||
        devices[0];
      for (const dev of devices) {
        if (dev.Uuid !== coord.Uuid) {
          await dev.JoinGroup(coord.Name);
        }
      }
      this.scheduleEmit('topology.updated');
      return;
    }

    if (action === 'ungroup_all') {
      for (const dev of devices) {
        await dev.AVTransportService.BecomeCoordinatorOfStandaloneGroup({
          InstanceID: 0,
        });
      }
      this.scheduleEmit('topology.updated');
      return;
    }

    const coord = this.getDevice(coordinatorUuid);
    const desired = new Set(Array.isArray(memberUuids) ? memberUuids : []);
    desired.add(coord.Uuid);

    for (const dev of devices) {
      if (dev.Uuid === coord.Uuid) continue;
      const inThisGroup = dev.Coordinator && dev.Coordinator.Uuid === coord.Uuid;
      if (desired.has(dev.Uuid) && !inThisGroup) {
        await dev.JoinGroup(coord.Name);
      } else if (!desired.has(dev.Uuid) && inThisGroup) {
        await dev.AVTransportService.BecomeCoordinatorOfStandaloneGroup({
          InstanceID: 0,
        });
      }
    }
    this.scheduleEmit('topology.updated');
  }

  async getQueue(uuid) {
    const coord = this.getCoordinator(uuid);
    const res = await coord.GetQueue();
    const rawItems = Array.isArray(res && res.Result) ? res.Result : [];
    return {
      currentIndex: 0,
      items: rawItems.map((item, idx) => ({
        index: idx + 1,
        title: item.Title || 'Untitled',
        artist: item.Artist || '',
        album: item.Album || '',
        durationSeconds: parseHmsToSeconds(item.Duration),
        albumArtUrl: rewriteAlbumArtUrl(item.AlbumArtUri, coord.Uuid),
        isCurrent: false,
      })),
    };
  }

  async playQueueIndex(uuid, indexOneBased) {
    const coord = this.getCoordinator(uuid);
    await coord.SwitchToQueue();
    await coord.SeekTrack(Math.max(1, Number(indexOneBased) || 1));
    await coord.Play();
    this.scheduleEmit('state.updated');
  }

  async removeQueueItem(uuid, indexOneBased) {
    const coord = this.getCoordinator(uuid);
    await coord.AVTransportService.RemoveTrackFromQueue({
      InstanceID: 0,
      ObjectID: `Q:0/${Math.max(1, Number(indexOneBased) || 1)}`,
      UpdateID: 0,
    });
    this.scheduleEmit('state.updated');
  }

  async clearQueue(uuid) {
    const coord = this.getCoordinator(uuid);
    await coord.AVTransportService.RemoveAllTracksFromQueue({ InstanceID: 0 });
    this.scheduleEmit('state.updated');
  }

  async getFavorites() {
    const devices = this.getDevices();
    if (devices.length === 0) return [];
    const dev = devices[0];
    const res = await dev.GetFavorites();
    const items = Array.isArray(res && res.Result) ? res.Result : [];
    return items.map((item, idx) => ({
      id: item.ItemId || `fav-${idx}`,
      title: item.Title || 'Favorite',
      description: item.Artist || item.Album || '',
      source: inferSourceName(item.TrackUri, item),
      uri: item.TrackUri || '',
      metadata: item.UpnpClass ? '' : '',
      albumArtUrl: rewriteAlbumArtUrl(item.AlbumArtUri, dev.Uuid),
    }));
  }

  async getPlaylists() {
    const devices = this.getDevices();
    if (devices.length === 0) return [];
    const dev = devices[0];
    const res = await dev.ContentDirectoryService.BrowseParsedWithDefaults('SQ:');
    const items = Array.isArray(res && res.Result) ? res.Result : [];
    return items.map((item, idx) => ({
      id: item.ItemId || `pl-${idx}`,
      title: item.Title || 'Playlist',
      description: 'Sonos Playlist',
      source: 'Sonos Playlist',
      uri: item.TrackUri || '',
      metadata: '',
      albumArtUrl: rewriteAlbumArtUrl(item.AlbumArtUri, dev.Uuid),
    }));
  }

  async playFavorite(uuid, { uri, metadata }) {
    const coord = this.getCoordinator(uuid);
    if (!uri) throw new Error('Favorite URI is required');
    if (metadata) {
      await coord.AVTransportService.SetAVTransportURI({
        InstanceID: 0,
        CurrentURI: uri,
        CurrentURIMetaData: metadata,
      });
    } else {
      await coord.SetAVTransportURI(uri);
    }
    await coord.Play();
    await this.refreshDevicePosition(coord);
    this.scheduleEmit('state.updated');
  }

  async setAudioSettings(uuid, settings = {}) {
    const dev = this.getDevice(uuid);
    const cache = this.ensureCache(dev);
    if (typeof settings.nightMode === 'boolean') {
      await dev.SetNightMode(settings.nightMode);
      cache.nightMode = settings.nightMode;
    }
    if (typeof settings.speechEnhancement === 'boolean') {
      await dev.SetSpeechEnhancement(settings.speechEnhancement);
      cache.speechEnhancement = settings.speechEnhancement;
    }
    if (settings.bass !== undefined) {
      const val = Math.max(-10, Math.min(10, Math.round(Number(settings.bass))));
      await dev.RenderingControlService.SetBass({ InstanceID: 0, DesiredBass: val });
      cache.bass = val;
    }
    if (settings.treble !== undefined) {
      const val = Math.max(-10, Math.min(10, Math.round(Number(settings.treble))));
      await dev.RenderingControlService.SetTreble({ InstanceID: 0, DesiredTreble: val });
      cache.treble = val;
    }
    if (typeof settings.loudness === 'boolean') {
      await dev.RenderingControlService.SetLoudness({
        InstanceID: 0,
        Channel: 'Master',
        DesiredLoudness: settings.loudness,
      });
      cache.loudness = settings.loudness;
    }
    this.scheduleEmit('state.updated');
  }

  async setSleepTimer(uuid, minutes) {
    const coord = this.getCoordinator(uuid);
    const mins = Math.max(0, Math.min(720, Math.round(Number(minutes) || 0)));
    const duration = mins > 0 ? formatSecondsToHms(mins * 60) : '';
    await coord.AVTransportService.ConfigureSleepTimer({
      InstanceID: 0,
      NewSleepTimerDuration: duration,
    });
    this.ensureCache(coord).sleepTimerSeconds = mins * 60;
    this.scheduleEmit('state.updated');
  }

  async pauseAll() {
    const coordinators = new Map();
    for (const dev of this.getDevices()) {
      const coord = dev.Coordinator || dev;
      coordinators.set(coord.Uuid, coord);
    }
    await Promise.allSettled(
      Array.from(coordinators.values()).map((c) => c.Pause())
    );
    this.scheduleEmit('state.updated');
  }
}

module.exports = { RealSonosProvider };
