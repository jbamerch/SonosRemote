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
  if (u.includes('/api/stream/')) return 'YouTube / Stream';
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

function encodeSoapMetadata(meta) {
  if (!meta || typeof meta !== 'string') return '';
  const trimmed = meta.trim();
  if (!trimmed) return '';
  // Already XML-escaped (e.g. &lt;DIDL-Lite...)
  if (trimmed.startsWith('&lt;')) return trimmed;
  return trimmed
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildAudioTrackDidlMetadata(uri, title = 'Audio Track', albumArtUrl = null) {
  const safeTitle = String(title || 'Audio Track')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const safeUri = String(uri || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const isM4a = String(uri || '').toLowerCase().endsWith('.m4a');
  const protocolInfo = isM4a ? 'http-get:*:audio/mp4:*' : 'http-get:*:audio/mpeg:*';
  const artTag =
    albumArtUrl && /^https?:\/\//i.test(String(albumArtUrl))
      ? `<upnp:albumArtURI>${String(albumArtUrl)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')}</upnp:albumArtURI>`
      : '';
  return `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="-1" parentID="-1" restricted="true"><dc:title>${safeTitle}</dc:title>${artTag}<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="${protocolInfo}">${safeUri}</res></item></DIDL-Lite>`;
}

function buildRadioDidlMetadata(uri, title = 'Live Stream', albumArtUrl = null) {
  const safeTitle = String(title || 'Live Stream')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const safeUri = String(uri || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const artTag =
    albumArtUrl && /^https?:\/\//i.test(String(albumArtUrl))
      ? `<upnp:albumArtURI>${String(albumArtUrl)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')}</upnp:albumArtURI>`
      : '';
  return `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="-1" parentID="-1" restricted="true"><dc:title>${safeTitle}</dc:title>${artTag}<upnp:class>object.item.audioItem.audioBroadcast</upnp:class><res protocolInfo="x-rincon-mp3radio:*:audio/mpeg:*">${safeUri}</res></item></DIDL-Lite>`;
}

function isQueueContainerUri(uri = '', metadata = '') {
  const u = String(uri || '').toLowerCase();
  const m = String(metadata || '').toLowerCase();
  return (
    u.startsWith('x-rincon-cpcontainer:') ||
    u.startsWith('x-rincon-playlist:') ||
    u.includes('savedqueues.rsq') ||
    m.includes('object.container.')
  );
}

/**
 * Pure helper to classify visible room speakers vs bonded invisible satellites
 * (right stereo pair speaker, Sub / Sub Mini, home-theater surrounds) from
 * parsed ZoneGroupTopology groups.
 */
function analyzeZoneGroups(groups = []) {
  const invisibleUuids = new Set();
  const bondedMeta = new Map(); // primaryUuid -> { isStereoPair, hasSub, hasSurrounds, bondedCount, label }
  const coordinatorByUuid = new Map(); // uuid -> coordinatorUuid

  for (const g of groups) {
    const coordUuid = g.coordinator && g.coordinator.uuid;
    const members = Array.isArray(g.members) ? g.members : [];

    for (const m of members) {
      if (coordUuid) {
        coordinatorByUuid.set(m.uuid, coordUuid);
      }

      if (m.Invisible) {
        invisibleUuids.add(m.uuid);
      }

      // Inspect satellites attached to this member (e.g. Sub Mini, surrounds, right stereo pair)
      const satellites = Array.isArray(m.Satellites) ? m.Satellites : [];
      const chanMap = m.ChannelMapSet || {};
      const chanKeys = Object.keys(chanMap);

      let isStereoPair = false;
      let hasSub = false;
      let hasSurrounds = false;

      if (chanKeys.some((k) => k.includes('SW'))) hasSub = true;
      if (chanKeys.some((k) => k.includes('LR') || k.includes('RR'))) hasSurrounds = true;
      if (chanKeys.some((k) => k === 'LF,LF') && chanKeys.some((k) => k === 'RF,RF')) {
        isStereoPair = true;
      }

      for (const sat of satellites) {
        invisibleUuids.add(sat.uuid);
      }

      // Also mark any non-primary UUID listed inside ChannelMapSet as invisible
      for (const mappedUuid of Object.values(chanMap)) {
        if (mappedUuid && mappedUuid !== m.uuid) {
          invisibleUuids.add(mappedUuid);
        }
      }

      if (!m.Invisible) {
        const parts = [];
        if (isStereoPair) parts.push('Stereo Pair');
        if (hasSub) parts.push('Sub');
        if (hasSurrounds) parts.push('Surrounds');
        bondedMeta.set(m.uuid, {
          isStereoPair,
          hasSub,
          hasSurrounds,
          bondedCount: satellites.length,
          label: parts.join(' + '),
        });
      }
    }

    // Secondary safeguard: if multiple members in the same group share the exact same
    // ZoneName and one is invisible, ensure only the visible/coordinator one survives.
    const visibleByName = new Map();
    for (const m of members) {
      if (!invisibleUuids.has(m.uuid)) {
        if (visibleByName.has(m.name)) {
          // Prefer the coordinator or member with satellites/ChannelMapSet
          const prev = visibleByName.get(m.name);
          const prevScore =
            (prev.uuid === coordUuid ? 4 : 0) +
            (prev.ChannelMapSet ? 2 : 0) +
            (prev.Satellites ? prev.Satellites.length : 0);
          const curScore =
            (m.uuid === coordUuid ? 4 : 0) +
            (m.ChannelMapSet ? 2 : 0) +
            (m.Satellites ? m.Satellites.length : 0);
          if (curScore > prevScore) {
            invisibleUuids.add(prev.uuid);
            visibleByName.set(m.name, m);
          } else {
            invisibleUuids.add(m.uuid);
          }
        } else {
          visibleByName.set(m.name, m);
        }
      }
    }
  }

  return { invisibleUuids, bondedMeta, coordinatorByUuid };
}

class RealSonosProvider extends EventEmitter {
  constructor({ getManualIps, discoveryTimeoutMs = 8000 }) {
    super();
    this.getManualIps = getManualIps;
    this.discoveryTimeoutMs = discoveryTimeoutMs;
    this.manager = null;
    this.deviceCache = new Map(); // uuid -> enriched metadata cache
    this.invisibleUuids = new Set();
    this.bondedMeta = new Map();
    this.coordinatorByUuid = new Map();
    this.ytMusicAccount = null; // { sn, cdudn } auto-detected from Sonos sid=284 favorites/state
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
        this.syncTopologyAndStates().catch(() => {});
      }, 12000);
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

  async syncTopology() {
    if (!this.manager) return;
    try {
      const groups = await this.manager.LoadAllGroups();
      if (Array.isArray(groups) && groups.length > 0) {
        const analysis = analyzeZoneGroups(groups);
        this.invisibleUuids = analysis.invisibleUuids;
        this.bondedMeta = analysis.bondedMeta;
        this.coordinatorByUuid = analysis.coordinatorByUuid;
        // Propagate fresh group coordinators into SonosManager's internal device graph
        this.manager.handleZoneEventData({ ZoneGroupState: groups });
      }
    } catch (err) {
      console.warn(`[Sonos] Topology sync warning: ${err.message}`);
    }
  }

  async syncTopologyAndStates() {
    await this.syncTopology();
    await this.refreshAllDeviceStates();
    this.scheduleEmit('state.updated');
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

      for (const ip of manualIps) {
        try {
          await manager.InitializeFromDevice(ip);
          initialized = true;
          break;
        } catch (err) {
          console.warn(`[Sonos] Manual speaker IP ${ip} failed: ${err.message}`);
        }
      }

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
      this.invisibleUuids.clear();
      this.bondedMeta.clear();
      this.coordinatorByUuid.clear();

      if (this.manager) {
        await this.syncTopology();
        for (const device of this.getVisibleDevices()) {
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
    device.Events.on(SonosEvents.Volume, (vol) => {
      const cache = this.ensureCache(device);
      if (Number.isFinite(Number(vol))) cache.volume = Number(vol);
      this.scheduleEmit('state.updated');
    });
    device.Events.on(SonosEvents.Mute, (muted) => {
      const cache = this.ensureCache(device);
      cache.muted = Boolean(muted);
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
      this.syncTopology().then(() => this.scheduleEmit('topology.updated')).catch(() => {});
    });
    device.Events.on(SonosEvents.Coordinator, () => {
      this.syncTopology().then(() => this.scheduleEmit('topology.updated')).catch(() => {});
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
        volume: Number.isFinite(Number(device.Volume)) ? Number(device.Volume) : 0,
        muted: Boolean(device.Muted),
        nightMode: null,
        speechEnhancement: null,
        bass: 0,
        treble: 0,
        loudness: true,
        ledEnabled: true,
        touchLocked: false,
        subEnabled: null,
        subGain: null,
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
        this.captureYoutubeMusicServiceInfo(pos.TrackURI || device.CurrentTrackUri, '');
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
    const devices = this.getVisibleDevices();

    await Promise.allSettled(
      devices.map(async (device) => {
        const cache = this.ensureCache(device);
        const bonded = this.bondedMeta.get(device.Uuid);

        try {
          const desc = await device.GetDeviceDescription();
          if (desc && desc.modelName) {
            cache.model = desc.modelName;
          }
        } catch {
          // ignore
        }

        // Always fetch authoritative volume, mute, EQ, and hardware state
        const [
          volRes,
          muteRes,
          bassRes,
          trebleRes,
          loudnessRes,
          ledRes,
          btnRes,
        ] = await Promise.allSettled([
          device.RenderingControlService.GetVolume({ InstanceID: 0, Channel: 'Master' }),
          device.RenderingControlService.GetMute({ InstanceID: 0, Channel: 'Master' }),
          device.RenderingControlService.GetBass({ InstanceID: 0 }),
          device.RenderingControlService.GetTreble({ InstanceID: 0 }),
          device.RenderingControlService.GetLoudness({ InstanceID: 0, Channel: 'Master' }),
          device.DevicePropertiesService.GetLEDState(),
          device.DevicePropertiesService.GetButtonLockState(),
        ]);

        if (volRes.status === 'fulfilled' && volRes.value) {
          cache.volume = Number(volRes.value.CurrentVolume) || 0;
        }
        if (muteRes.status === 'fulfilled' && muteRes.value) {
          cache.muted = Boolean(muteRes.value.CurrentMute);
        }
        if (bassRes.status === 'fulfilled' && bassRes.value) {
          cache.bass = Number(bassRes.value.CurrentBass) || 0;
        }
        if (trebleRes.status === 'fulfilled' && trebleRes.value) {
          cache.treble = Number(trebleRes.value.CurrentTreble) || 0;
        }
        if (loudnessRes.status === 'fulfilled' && loudnessRes.value) {
          cache.loudness = Boolean(loudnessRes.value.CurrentLoudness);
        }
        if (ledRes.status === 'fulfilled' && ledRes.value) {
          cache.ledEnabled = String(ledRes.value.CurrentLEDState).toLowerCase() === 'on';
        }
        if (btnRes.status === 'fulfilled' && btnRes.value) {
          cache.touchLocked = String(btnRes.value.CurrentButtonLockState).toLowerCase() === 'on';
        }

        // Subwoofer EQ (for rooms with a bonded Sub / Sub Mini)
        if (bonded && bonded.hasSub) {
          const [subEnRes, subGainRes] = await Promise.allSettled([
            device.RenderingControlService.GetEQ({ InstanceID: 0, EQType: 'SubEnable' }),
            device.RenderingControlService.GetEQ({ InstanceID: 0, EQType: 'SubGain' }),
          ]);
          if (subEnRes.status === 'fulfilled' && subEnRes.value) {
            cache.subEnabled = Boolean(Number(subEnRes.value.CurrentValue));
          }
          if (subGainRes.status === 'fulfilled' && subGainRes.value) {
            cache.subGain = Number(subGainRes.value.CurrentValue) || 0;
          }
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

        const coordUuid = this.getCoordinatorUuidForDevice(device);
        if (coordUuid === device.Uuid) {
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

  getAllRawDevices() {
    if (!this.manager) return [];
    try {
      return this.manager.Devices || [];
    } catch {
      return [];
    }
  }

  getVisibleDevices() {
    return this.getAllRawDevices().filter((d) => !this.invisibleUuids.has(d.Uuid));
  }

  getDevice(uuid) {
    const dev =
      this.getVisibleDevices().find((d) => d.Uuid === uuid) ||
      this.getAllRawDevices().find((d) => d.Uuid === uuid);
    if (!dev) throw new Error(`Sonos speaker not found: ${uuid}`);
    return dev;
  }

  getCoordinatorUuidForDevice(dev) {
    const mapped = this.coordinatorByUuid.get(dev.Uuid);
    if (mapped && !this.invisibleUuids.has(mapped)) return mapped;
    return dev.Coordinator ? dev.Coordinator.Uuid : dev.Uuid;
  }

  getCoordinator(uuid) {
    const dev = this.getDevice(uuid);
    const coordUuid = this.getCoordinatorUuidForDevice(dev);
    return this.getVisibleDevices().find((d) => d.Uuid === coordUuid) || dev.Coordinator || dev;
  }

  getSpeakerIp(speakerId) {
    const dev = this.getAllRawDevices().find((d) => d.Uuid === speakerId);
    return dev ? dev.Host : null;
  }

  getFirstSpeakerIp() {
    const dev = this.getVisibleDevices()[0] || this.getAllRawDevices()[0];
    return dev ? dev.Host : null;
  }

  getSpeakerCount() {
    return this.getVisibleDevices().length;
  }

  getZones() {
    const devices = this.getVisibleDevices();
    const groups = new Map();

    for (const dev of devices) {
      const coordUuid = this.getCoordinatorUuidForDevice(dev);
      const coordDev = devices.find((d) => d.Uuid === coordUuid) || dev;
      if (!groups.has(coordDev.Uuid)) {
        groups.set(coordDev.Uuid, { coordinator: coordDev, members: [] });
      }
      groups.get(coordDev.Uuid).members.push(dev);
    }

    const zones = [];
    for (const { coordinator, members } of groups.values()) {
      const cache = this.ensureCache(coordinator);
      const transportState = coordinator.CurrentTransportState || 'STOPPED';
      const isPlaying = transportState === 'PLAYING';
      const pm = parsePlayMode(coordinator.CurrentPlayMode);

      const memberSnapshots = members.map((m) => {
        const mc = this.ensureCache(m);
        const bonded = this.bondedMeta.get(m.Uuid) || {
          isStereoPair: false,
          hasSub: false,
          hasSurrounds: false,
          bondedCount: 0,
          label: '',
        };
        const vol = Number.isFinite(mc.volume)
          ? mc.volume
          : Number(m.Volume) || 0;
        return {
          uuid: m.Uuid,
          name: m.Name,
          ip: m.Host,
          model: mc.model,
          bondedLabel: bonded.label,
          hasSub: bonded.hasSub,
          isStereoPair: bonded.isStereoPair,
          isCoordinator: m.Uuid === coordinator.Uuid,
          volume: vol,
          muted: Boolean(mc.muted),
          isSoundbar: Boolean(mc.isSoundbar),
          nightMode: mc.nightMode,
          speechEnhancement: mc.speechEnhancement,
          bass: mc.bass,
          treble: mc.treble,
          loudness: mc.loudness,
          ledEnabled: mc.ledEnabled,
          touchLocked: mc.touchLocked,
          subEnabled: mc.subEnabled,
          subGain: mc.subGain,
        };
      });

      const groupVolume = Math.round(
        memberSnapshots.reduce((sum, m) => sum + m.volume, 0) /
          Math.max(1, memberSnapshots.length)
      );
      const groupMuted = memberSnapshots.every((m) => m.muted);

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
          memberSnapshots.length > 1
            ? `${coordinator.Name} + ${memberSnapshots.length - 1}`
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
        members: memberSnapshots,
      });
    }

    zones.sort((a, b) => a.coordinatorName.localeCompare(b.coordinatorName));
    return zones;
  }

  async transport(uuid, action) {
    const coord = this.getCoordinator(uuid);
    const makeHttpErr = (status, msg) => {
      const e = new Error(msg);
      e.status = status;
      return e;
    };

    try {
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
          throw makeHttpErr(400, `Unsupported transport action: ${action}`);
      }
    } catch (err) {
      const code = Number(err && err.UpnpErrorCode);
      if (code === 701 && (action === 'play' || action === 'toggle')) {
        // Speaker may have an unloaded transport URI while queue still has items
        try {
          const q = await coord.GetQueue();
          if (Array.isArray(q && q.Result) && q.Result.length > 0) {
            await coord.SwitchToQueue();
            await coord.Play();
          } else {
            throw makeHttpErr(
              409,
              'Nothing is loaded on this room yet — pick a favorite, radio station, or YouTube track from Browse.'
            );
          }
        } catch (inner) {
          if (inner.status) throw inner;
          throw makeHttpErr(
            409,
            'Nothing is loaded on this room yet — pick a favorite, radio station, or YouTube track from Browse.'
          );
        }
      } else if (code === 701 && (action === 'pause' || action === 'stop')) {
        // Already stopped/paused — treat cleanly as no-op
      } else if ((code === 701 || code === 711) && (action === 'next' || action === 'previous')) {
        throw makeHttpErr(409, 'Skip is not available on the current stream.');
      } else {
        throw err;
      }
    }

    await this.refreshDevicePosition(coord);
    this.scheduleEmit('state.updated');
  }

  async seek(uuid, positionSeconds) {
    const coord = this.getCoordinator(uuid);
    try {
      await coord.SeekPosition(formatSecondsToHms(positionSeconds));
    } catch (err) {
      const code = Number(err && err.UpnpErrorCode);
      if (code === 701 || code === 711 || code === 710) {
        const e = new Error('Seek is not available on the current stream.');
        e.status = 409;
        throw e;
      }
      throw err;
    }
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
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    await dev.SetVolume(clamped);
    const cache = this.ensureCache(dev);
    cache.volume = clamped;
    if (clamped > 0 && cache.muted) cache.muted = false;
    this.scheduleEmit('state.updated');
  }

  async setRoomMute(uuid, muted) {
    const dev = this.getDevice(uuid);
    await dev.RenderingControlService.SetMute({
      InstanceID: 0,
      Channel: 'Master',
      DesiredMute: Boolean(muted),
    });
    this.ensureCache(dev).muted = Boolean(muted);
    this.scheduleEmit('state.updated');
  }

  async setGroupMute(uuid, muted) {
    const coord = this.getCoordinator(uuid);
    await coord.GroupRenderingControlService.SetGroupMute({
      InstanceID: 0,
      DesiredMute: Boolean(muted),
    });
    for (const d of this.getVisibleDevices()) {
      if (this.getCoordinatorUuidForDevice(d) === coord.Uuid) {
        this.ensureCache(d).muted = Boolean(muted);
      }
    }
    this.scheduleEmit('state.updated');
  }

  async groupSpeakers({ coordinatorUuid, memberUuids, action }) {
    const devices = this.getVisibleDevices();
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
      await this.syncTopology();
      this.emit('topology.updated');
      return;
    }

    if (action === 'ungroup_all') {
      for (const dev of devices) {
        await dev.AVTransportService.BecomeCoordinatorOfStandaloneGroup({
          InstanceID: 0,
        });
      }
      await this.syncTopology();
      this.emit('topology.updated');
      return;
    }

    const coord = this.getDevice(coordinatorUuid);
    const desired = new Set(Array.isArray(memberUuids) ? memberUuids : []);
    desired.add(coord.Uuid);

    for (const dev of devices) {
      if (dev.Uuid === coord.Uuid) continue;
      const inThisGroup = this.getCoordinatorUuidForDevice(dev) === coord.Uuid;
      if (desired.has(dev.Uuid) && !inThisGroup) {
        await dev.JoinGroup(coord.Name);
      } else if (!desired.has(dev.Uuid) && inThisGroup) {
        await dev.AVTransportService.BecomeCoordinatorOfStandaloneGroup({
          InstanceID: 0,
        });
      }
    }
    // Immediately pull fresh ZoneGroupState so master volume & UI see every newly grouped room
    await this.syncTopology();
    this.emit('topology.updated');
  }

  async transferPlayback(sourceUuid, targetUuid) {
    const sourceCoord = this.getCoordinator(sourceUuid);
    const target = this.getDevice(targetUuid);
    if (sourceCoord.Uuid === target.Uuid) return;

    // Join target into source group, then delegate coordination to target & ungroup source
    await target.JoinGroup(sourceCoord.Name);
    await sourceCoord.AVTransportService.DelegateGroupCoordinationTo({
      InstanceID: 0,
      NewCoordinator: target.Uuid,
      RejoinGroup: false,
    });
    await this.syncTopology();
    this.emit('topology.updated');
  }

  async switchSource(uuid, source) {
    const dev = this.getDevice(uuid);
    if (source === 'tv') {
      await dev.SwitchToTV();
    } else if (source === 'line_in') {
      await dev.SwitchToLineIn();
    } else {
      throw new Error(`Unsupported source: ${source}`);
    }
    await this.syncTopology();
    await this.refreshDevicePosition(dev);
    this.scheduleEmit('state.updated');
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

  async addToQueue(uuid, { uri, metadata = '', title = 'Audio Track', albumArtUrl = null, playNext = false }) {
    const coord = this.getCoordinator(uuid);
    if (!uri) throw new Error('URI is required');
    const rawMeta =
      metadata ||
      (String(uri).includes('/api/stream/')
        ? buildAudioTrackDidlMetadata(uri, title, albumArtUrl)
        : '');
    await coord.AVTransportService.AddURIToQueue({
      InstanceID: 0,
      EnqueuedURI: uri,
      EnqueuedURIMetaData: encodeSoapMetadata(rawMeta),
      DesiredFirstTrackNumberEnqueued: 0,
      EnqueueAsNext: Boolean(playNext),
    });
    this.scheduleEmit('state.updated');
  }

  async saveQueueAsPlaylist(uuid, title) {
    const coord = this.getCoordinator(uuid);
    const clean = String(title || '').trim();
    if (!clean) throw new Error('Playlist title is required');
    await coord.AVTransportService.SaveQueue({
      InstanceID: 0,
      Title: clean,
      ObjectID: '',
    });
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

  captureYoutubeMusicServiceInfo(uri = '', resMd = '') {
    const u = String(uri || '');
    if (!u.includes('sid=284')) return;
    const snMatch = u.match(/[?&]sn=(\d+)/i);
    const cdudnMatch = String(resMd || '').match(/SA_RINCON\d+[^<"]+/i);
    if (snMatch || cdudnMatch) {
      this.ytMusicAccount = {
        sn: snMatch ? snMatch[1] : (this.ytMusicAccount && this.ytMusicAccount.sn) || '1',
        cdudn: cdudnMatch
          ? cdudnMatch[0]
          : (this.ytMusicAccount && this.ytMusicAccount.cdudn) ||
            'SA_RINCON72711_X_#Svc72711-0-Token',
      };
    }
  }

  /**
   * Attempts native Sonos YouTube Music (sid=284) playback directly using the
   * user's linked paid YouTube Music account in Sonos (zero download / zero transcoding).
   * Returns true if Sonos accepted native playback, false to fall back to M4A stream.
   */
  async tryPlayNativeYoutubeMusic(uuid, { videoId, title, albumArtUrl, mode = 'play' }) {
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return false;
    if (!this.ytMusicAccount) {
      // Trigger a quick favorites check once to see if sid=284 is linked
      await this.getFavorites().catch(() => {});
    }
    if (!this.ytMusicAccount) return false;

    const coord = this.getCoordinator(uuid);
    const { sn, cdudn } = this.ytMusicAccount;
    const trackUri = `x-sonos-http:t%3a${videoId}.mp4?sid=284&flags=8224&sn=${sn}`;
    const safeTitle = String(title || 'YouTube Music')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const artTag =
      albumArtUrl && /^https?:\/\//i.test(String(albumArtUrl))
        ? `<upnp:albumArtURI>${String(albumArtUrl).replace(/&/g, '&amp;')}</upnp:albumArtURI>`
        : '';
    const didl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="10032028t%3a${videoId}" parentID="1004206c" restricted="true"><dc:title>${safeTitle}</dc:title>${artTag}<upnp:class>object.item.audioItem.musicTrack</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">${cdudn}</desc></item></DIDL-Lite>`;
    const encoded = encodeSoapMetadata(didl);

    try {
      if (mode === 'queue' || mode === 'next') {
        await coord.AVTransportService.AddURIToQueue({
          InstanceID: 0,
          EnqueuedURI: trackUri,
          EnqueuedURIMetaData: encoded,
          DesiredFirstTrackNumberEnqueued: 0,
          EnqueueAsNext: mode === 'next',
        });
      } else {
        // Sonos S2 requires cloud service tracks (x-sonos-http:?sid=284) to be enqueued
        // via AddURIToQueue -> SwitchToQueue -> Play (SetAVTransportURI returns UPnP 800).
        const added = await coord.AVTransportService.AddURIToQueue({
          InstanceID: 0,
          EnqueuedURI: trackUri,
          EnqueuedURIMetaData: encoded,
          DesiredFirstTrackNumberEnqueued: 0,
          EnqueueAsNext: true,
        });
        await coord.SwitchToQueue();
        const trackNum = Number(added && added.FirstTrackNumberEnqueued) || 1;
        await coord.SeekTrack(trackNum);
        await coord.Play();
      }
      console.log(`[YouTube Music] Native sid=284 playback started for ${videoId} (sn=${sn})`);
      await this.refreshDevicePosition(coord);
      this.scheduleEmit('state.updated');
      return true;
    } catch (err) {
      console.warn(
        `[YouTube Music] Native sid=284 fallback to M4A for ${videoId}: ${err.message}`
      );
      return false;
    }
  }

  async getFavorites() {
    const devices = this.getVisibleDevices();
    if (devices.length === 0) return [];
    const dev = devices[0];
    const [favRes, radioRes] = await Promise.allSettled([
      dev.GetFavorites(),
      dev.GetFavoriteRadioStations(),
    ]);

    const items = [];
    const seen = new Set();

    const appendList = (list, defaultSource) => {
      for (const item of list) {
        const uri = item.TrackUri || '';
        if (!uri || seen.has(uri)) continue;
        seen.add(uri);
        this.captureYoutubeMusicServiceInfo(uri, item.ResMD || '');
        items.push({
          id: item.ItemId || `fav-${items.length}`,
          title: item.Title || 'Favorite',
          description: item.Artist || item.Album || defaultSource,
          source: inferSourceName(uri, item) || defaultSource,
          uri,
          metadata: item.ResMD || '',
          albumArtUrl: rewriteAlbumArtUrl(item.AlbumArtUri, dev.Uuid),
        });
      }
    };

    if (favRes.status === 'fulfilled' && Array.isArray(favRes.value?.Result)) {
      appendList(favRes.value.Result, 'Sonos Favorite');
    }
    if (radioRes.status === 'fulfilled' && Array.isArray(radioRes.value?.Result)) {
      appendList(radioRes.value.Result, 'Radio Station');
    }
    return items;
  }

  async getPlaylists() {
    const devices = this.getVisibleDevices();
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
      metadata: item.ResMD || '',
      albumArtUrl: rewriteAlbumArtUrl(item.AlbumArtUri, dev.Uuid),
    }));
  }

  async browseLibrary(objectId = 'A:ARTIST') {
    const devices = this.getVisibleDevices();
    if (devices.length === 0) return [];
    const dev = devices[0];
    const safeId = String(objectId || 'A:ARTIST').trim();
    const res = await dev.ContentDirectoryService.BrowseParsedWithDefaults(safeId);
    const items = Array.isArray(res && res.Result) ? res.Result : [];
    return items.map((item, idx) => ({
      id: item.ItemId || `lib-${idx}`,
      title: item.Title || 'Untitled',
      artist: item.Artist || '',
      album: item.Album || '',
      isContainer: !item.TrackUri || String(item.UpnpClass || '').includes('container'),
      uri: item.TrackUri || '',
      albumArtUrl: rewriteAlbumArtUrl(item.AlbumArtUri, dev.Uuid),
    }));
  }

  async playFavorite(uuid, { uri, metadata = '', title = 'Favorite', albumArtUrl = null }) {
    const coord = this.getCoordinator(uuid);
    if (!uri) throw new Error('Favorite URI is required');

    const playViaQueue = async () => {
      await coord.AVTransportService.RemoveAllTracksFromQueue({ InstanceID: 0 });
      const added = await coord.AVTransportService.AddURIToQueue({
        InstanceID: 0,
        EnqueuedURI: uri,
        EnqueuedURIMetaData: encodeSoapMetadata(metadata),
        DesiredFirstTrackNumberEnqueued: 0,
        EnqueueAsNext: false,
      });
      await coord.SwitchToQueue();
      const firstTrack = Number(added && added.FirstTrackNumberEnqueued) || 1;
      await coord.SeekTrack(firstTrack);
      await coord.Play();
    };

    if (isQueueContainerUri(uri, metadata)) {
      await playViaQueue();
    } else {
      const rawMeta =
        metadata ||
        (String(uri).startsWith('x-rincon-mp3radio://')
          ? buildRadioDidlMetadata(uri, title, albumArtUrl)
          : String(uri).includes('/api/stream/')
            ? buildAudioTrackDidlMetadata(uri, title, albumArtUrl)
            : '');
      const encodedMeta = encodeSoapMetadata(rawMeta);
      try {
        if (encodedMeta) {
          await coord.AVTransportService.SetAVTransportURI({
            InstanceID: 0,
            CurrentURI: uri,
            CurrentURIMetaData: encodedMeta,
          });
        } else {
          await coord.SetAVTransportURI(uri);
        }
        await coord.Play();
      } catch (err) {
        const code = Number(err && err.UpnpErrorCode);
        if (code === 714 || code === 800) {
          await playViaQueue();
        } else {
          throw err;
        }
      }
    }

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
    if (typeof settings.ledEnabled === 'boolean') {
      await dev.DevicePropertiesService.SetLEDState({
        DesiredLEDState: settings.ledEnabled ? 'On' : 'Off',
      });
      cache.ledEnabled = settings.ledEnabled;
    }
    if (typeof settings.touchLocked === 'boolean') {
      await dev.DevicePropertiesService.SetButtonLockState({
        DesiredButtonLockState: settings.touchLocked ? 'On' : 'Off',
      });
      cache.touchLocked = settings.touchLocked;
    }
    if (typeof settings.subEnabled === 'boolean') {
      await dev.RenderingControlService.SetEQ({
        InstanceID: 0,
        EQType: 'SubEnable',
        DesiredValue: settings.subEnabled ? 1 : 0,
      });
      cache.subEnabled = settings.subEnabled;
    }
    if (settings.subGain !== undefined) {
      const val = Math.max(-15, Math.min(15, Math.round(Number(settings.subGain))));
      await dev.RenderingControlService.SetEQ({
        InstanceID: 0,
        EQType: 'SubGain',
        DesiredValue: val,
      });
      cache.subGain = val;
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

  async listAlarms() {
    const devices = this.getVisibleDevices();
    if (devices.length === 0) return [];
    const alarms = await devices[0].AlarmList();
    return (Array.isArray(alarms) ? alarms : []).map((a) => ({
      id: a.ID,
      startTime: a.StartLocalTime,
      recurrence: a.Recurrence,
      enabled: Boolean(a.Enabled),
      roomUuid: a.RoomUUID,
      volume: Number(a.Volume) || 0,
      duration: a.Duration,
      programTitle: a.ProgramMetaData?.Title || a.ProgramURI || 'Chime',
    }));
  }

  async patchAlarm(id, { enabled }) {
    const devices = this.getVisibleDevices();
    if (devices.length === 0) throw new Error('No Sonos speakers available');
    await devices[0].AlarmPatch({ ID: Number(id), Enabled: Boolean(enabled) });
  }

  async playAnnouncement({ targetUuid = 'all', streamUrl, volume }) {
    const opts = {
      trackUri: streamUrl,
      onlyWhenPlaying: false,
      timeout: 15,
      ...(volume !== undefined && volume !== null ? { volume: Number(volume) } : {}),
    };

    const playOnDevice = async (dev) => {
      // Prefer Sonos S2 native AudioClip API (instant playback, ducks music/TV without
      // interrupting playback or locking on AVTransport RestoreState).
      try {
        await dev.PlayNotificationAudioClip(opts);
        return;
      } catch {
        // Fallback for older Sonos S1 speakers without local :1443 AudioClip endpoint
        const coord = this.getCoordinator(dev.Uuid);
        await coord.PlayNotification(opts);
      }
    };

    if (targetUuid === 'all') {
      const devices = this.getVisibleDevices();
      await Promise.allSettled(devices.map((d) => playOnDevice(d)));
    } else {
      const dev = this.getDevice(targetUuid);
      await playOnDevice(dev);
    }
    this.scheduleEmit('state.updated');
  }

  async pauseAll({ includeTv = false } = {}) {
    const coordinators = new Map();
    for (const dev of this.getVisibleDevices()) {
      const coord = this.getCoordinator(dev.Uuid);
      coordinators.set(coord.Uuid, coord);
    }

    const toPause = [];
    const skippedTvRooms = [];

    for (const coord of coordinators.values()) {
      const uri = String(coord.CurrentTrackUri || '').toLowerCase();
      const isTv = uri.startsWith('x-sonos-htastream:');
      if (isTv && !includeTv) {
        skippedTvRooms.push(coord.Name);
        continue;
      }
      if (coord.CurrentTransportState === 'PLAYING') {
        toPause.push(coord);
      }
    }

    await Promise.allSettled(toPause.map((c) => c.Pause()));
    this.scheduleEmit('state.updated');
    return { pausedCount: toPause.length, skippedTvRooms };
  }
}

module.exports = {
  RealSonosProvider,
  analyzeZoneGroups,
  isQueueContainerUri,
  buildRadioDidlMetadata,
  encodeSoapMetadata,
};
