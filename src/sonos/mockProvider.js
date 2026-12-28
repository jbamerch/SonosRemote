const EventEmitter = require('events');
const { rewriteAlbumArtUrl } = require('../artProxy');

const MOCK_FAVORITES = [
  {
    id: 'fav-1',
    title: 'Evening Jazz Lounge',
    description: 'Spotify Playlist',
    source: 'Spotify',
    uri: 'x-rincon-cpcontainer:1006206cspotify%3aplaylist%3aeveningjazz',
    metadata: '<DIDL-Lite><item><dc:title>Evening Jazz Lounge</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-evening-jazz&label=Evening+Jazz',
  },
  {
    id: 'fav-2',
    title: 'Patio Sunset Chill',
    description: 'Apple Music Station',
    source: 'Apple Music',
    uri: 'x-sonosapi-radio:mock-patio-sunset',
    metadata: '<DIDL-Lite><item><dc:title>Patio Sunset Chill</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-patio-sunset&label=Patio+Sunset',
  },
  {
    id: 'fav-3',
    title: 'Acoustic Coffeehouse',
    description: 'Spotify Playlist',
    source: 'Spotify',
    uri: 'x-rincon-cpcontainer:1006206cspotify%3aplaylist%3aacoustic',
    metadata: '<DIDL-Lite><item><dc:title>Acoustic Coffeehouse</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-acoustic-cafe&label=Acoustic+Cafe',
  },
  {
    id: 'fav-4',
    title: 'Late Night Deep House',
    description: 'Spotify Playlist',
    source: 'Spotify',
    uri: 'x-rincon-cpcontainer:1006206cspotify%3aplaylist%3adeephouse',
    metadata: '<DIDL-Lite><item><dc:title>Late Night Deep House</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-deep-house&label=Deep+House',
  },
  {
    id: 'fav-5',
    title: 'SomaFM Groove Salad',
    description: 'TuneIn Internet Radio',
    source: 'TuneIn',
    uri: 'x-sonosapi-stream:s66790?sid=254',
    metadata: '<DIDL-Lite><item><dc:title>SomaFM Groove Salad</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-groove-salad&label=Groove+Salad',
  },
  {
    id: 'fav-6',
    title: 'Bistro Bossa Nova',
    description: 'Apple Music Playlist',
    source: 'Apple Music',
    uri: 'x-rincon-cpcontainer:1006206capple%3aplaylist%3abossa',
    metadata: '<DIDL-Lite><item><dc:title>Bistro Bossa Nova</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-bossa-nova&label=Bossa+Nova',
  },
];

const MOCK_PLAYLISTS = [
  {
    id: 'pl-1',
    title: 'Friday Dinner Service',
    description: 'Sonos Playlist • 28 tracks',
    source: 'Sonos Playlist',
    uri: 'file:///jffs/settings/savedqueues.rsq#0',
    metadata: '<DIDL-Lite><item><dc:title>Friday Dinner Service</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-dinner-service&label=Dinner+Mix',
  },
  {
    id: 'pl-2',
    title: 'Weekend Brunch Vibes',
    description: 'Sonos Playlist • 34 tracks',
    source: 'Sonos Playlist',
    uri: 'file:///jffs/settings/savedqueues.rsq#1',
    metadata: '<DIDL-Lite><item><dc:title>Weekend Brunch Vibes</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-brunch-vibes&label=Brunch+Vibes',
  },
  {
    id: 'pl-3',
    title: 'Closing Time Wind-Down',
    description: 'Sonos Playlist • 16 tracks',
    source: 'Sonos Playlist',
    uri: 'file:///jffs/settings/savedqueues.rsq#2',
    metadata: '<DIDL-Lite><item><dc:title>Closing Time Wind-Down</dc:title></item></DIDL-Lite>',
    albumArtPath: '/getaa?s=1&u=mock-closing-time&label=Wind+Down',
  },
];

const SAMPLE_TRACKS = [
  {
    title: 'Midnight in Kyoto',
    artist: 'Nujabes & Uyama Hiroto',
    album: 'Modal Soul Sessions',
    durationSeconds: 248,
    source: 'Spotify',
    artPath: '/getaa?s=1&u=mock-kyoto&label=Kyoto+Jazz',
  },
  {
    title: 'Golden Hour Terrace',
    artist: 'Khruangbin',
    album: 'Mordechai',
    durationSeconds: 222,
    source: 'Spotify',
    artPath: '/getaa?s=1&u=mock-terrace&label=Golden+Hour',
  },
  {
    title: 'Velvet Espresso',
    artist: 'Tom Misch',
    album: 'Beat Tape 2',
    durationSeconds: 196,
    source: 'Apple Music',
    artPath: '/getaa?s=1&u=mock-espresso&label=Velvet+Mix',
  },
  {
    title: 'Coastal Breeze',
    artist: 'Parcels',
    album: 'Day/Night',
    durationSeconds: 264,
    source: 'Spotify',
    artPath: '/getaa?s=1&u=mock-coastal&label=Coastal',
  },
  {
    title: 'Blue Note After Hours',
    artist: 'Robert Glasper',
    album: 'Black Radio III',
    durationSeconds: 285,
    source: 'Spotify',
    artPath: '/getaa?s=1&u=mock-bluenote&label=Blue+Note',
  },
];

class MockSonosProvider extends EventEmitter {
  constructor() {
    super();
    this.initialized = false;
    this.tickInterval = null;
    this.speakers = new Map();
    this.groupStates = new Map(); // coordinatorUuid -> playback state
    this.initFixtures();
  }

  initFixtures() {
    const diningUuid = 'RINCON_MOCK_DINING01400';
    const barUuid = 'RINCON_MOCK_BAR00001400';
    const patioUuid = 'RINCON_MOCK_PATIO001400';

    this.speakers.set(diningUuid, {
      uuid: diningUuid,
      name: 'Dining Room',
      ip: '192.168.10.21',
      model: 'Sonos Arc',
      isSoundbar: true,
      volume: 42,
      muted: false,
      coordinatorUuid: diningUuid,
      nightMode: false,
      speechEnhancement: true,
      bass: 2,
      treble: 1,
      loudness: true,
    });

    this.speakers.set(barUuid, {
      uuid: barUuid,
      name: 'Bar',
      ip: '192.168.10.22',
      model: 'Sonos Era 300',
      isSoundbar: false,
      volume: 38,
      muted: false,
      coordinatorUuid: diningUuid, // Grouped with Dining Room initially
      nightMode: null,
      speechEnhancement: null,
      bass: 0,
      treble: 0,
      loudness: true,
    });

    this.speakers.set(patioUuid, {
      uuid: patioUuid,
      name: 'Patio',
      ip: '192.168.10.23',
      model: 'Sonos Move 2',
      isSoundbar: false,
      volume: 30,
      muted: false,
      coordinatorUuid: patioUuid, // Standalone
      nightMode: null,
      speechEnhancement: null,
      bass: 1,
      treble: 0,
      loudness: true,
    });

    this.groupStates.set(diningUuid, this.createGroupState(0, 'PLAYING', 64));
    this.groupStates.set(barUuid, this.createGroupState(2, 'PAUSED_PLAYBACK', 0));
    this.groupStates.set(patioUuid, this.createGroupState(1, 'PAUSED_PLAYBACK', 45));
  }

  createGroupState(trackIdx, transportState, positionSeconds) {
    const queue = SAMPLE_TRACKS.map((t, i) => ({
      index: i + 1,
      ...t,
    }));
    return {
      transportState,
      positionSeconds,
      queueIndex: trackIdx,
      queue,
      shuffle: false,
      repeat: 'off', // 'off' | 'all' | 'one'
      crossfade: true,
      sleepTimerEndsAt: null,
    };
  }

  async initialize() {
    this.initialized = true;
    if (!this.tickInterval) {
      this.tickInterval = setInterval(() => this.tick(), 1000);
      if (this.tickInterval.unref) this.tickInterval.unref();
    }
    this.emit('topology.updated');
    return this.getZones();
  }

  async shutdown() {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
  }

  async rescan() {
    this.emit('topology.updated');
    return this.getZones();
  }

  tick() {
    const now = Date.now();
    let changed = false;

    for (const [coordUuid, st] of this.groupStates.entries()) {
      // Only tick active coordinators
      const sp = this.speakers.get(coordUuid);
      if (!sp || sp.coordinatorUuid !== coordUuid) continue;

      if (st.sleepTimerEndsAt && now >= st.sleepTimerEndsAt) {
        st.sleepTimerEndsAt = null;
        st.transportState = 'PAUSED_PLAYBACK';
        changed = true;
        continue;
      }

      if (st.transportState === 'PLAYING' && st.queue.length > 0) {
        const track = st.queue[st.queueIndex] || st.queue[0];
        st.positionSeconds += 1;
        if (st.positionSeconds >= track.durationSeconds) {
          if (st.repeat === 'one') {
            st.positionSeconds = 0;
          } else if (st.queueIndex + 1 < st.queue.length) {
            st.queueIndex += 1;
            st.positionSeconds = 0;
          } else if (st.repeat === 'all') {
            st.queueIndex = 0;
            st.positionSeconds = 0;
          } else {
            st.transportState = 'STOPPED';
            st.positionSeconds = 0;
          }
          changed = true;
        }
      }
    }

    if (changed) {
      this.emit('state.updated');
    }
  }

  getSpeakerIp(speakerId) {
    const sp = this.speakers.get(speakerId);
    return sp ? sp.ip : null;
  }

  getSpeakerCount() {
    return this.speakers.size;
  }

  getCoordinatorUuid(uuid) {
    const sp = this.speakers.get(uuid);
    if (!sp) throw new Error(`Speaker not found: ${uuid}`);
    return sp.coordinatorUuid;
  }

  getGroupMembers(coordinatorUuid) {
    const members = [];
    for (const sp of this.speakers.values()) {
      if (sp.coordinatorUuid === coordinatorUuid) {
        members.push(sp);
      }
    }
    return members;
  }

  getZones() {
    const groupMap = new Map();
    for (const sp of this.speakers.values()) {
      const coord = sp.coordinatorUuid;
      if (!groupMap.has(coord)) {
        groupMap.set(coord, []);
      }
      groupMap.get(coord).push(sp);
    }

    const zones = [];
    for (const [coordUuid, members] of groupMap.entries()) {
      const coordinator = this.speakers.get(coordUuid) || members[0];
      const st =
        this.groupStates.get(coordUuid) ||
        this.createGroupState(0, 'STOPPED', 0);
      const track = st.queue[st.queueIndex] || null;
      const groupVolume = Math.round(
        members.reduce((sum, m) => sum + m.volume, 0) / members.length
      );
      const groupMuted = members.every((m) => m.muted);
      const remainingSleepSeconds = st.sleepTimerEndsAt
        ? Math.max(0, Math.round((st.sleepTimerEndsAt - Date.now()) / 1000))
        : 0;

      const label =
        members.length > 1
          ? `${coordinator.name} + ${members.length - 1}`
          : coordinator.name;

      zones.push({
        id: coordUuid,
        coordinatorUuid: coordUuid,
        name: label,
        coordinatorName: coordinator.name,
        transportState: st.transportState,
        isPlaying: st.transportState === 'PLAYING',
        volume: groupVolume,
        muted: groupMuted,
        playMode: {
          shuffle: st.shuffle,
          repeat: st.repeat,
          crossfade: st.crossfade,
        },
        sleepTimerSeconds: remainingSleepSeconds,
        track: track
          ? {
              title: track.title,
              artist: track.artist,
              album: track.album,
              source: track.source,
              durationSeconds: track.durationSeconds,
              positionSeconds: Math.min(st.positionSeconds, track.durationSeconds),
              albumArtUrl: rewriteAlbumArtUrl(track.artPath, coordUuid),
            }
          : null,
        members: members.map((m) => ({
          uuid: m.uuid,
          name: m.name,
          ip: m.ip,
          model: m.model,
          isCoordinator: m.uuid === coordUuid,
          volume: m.volume,
          muted: m.muted,
          isSoundbar: m.isSoundbar,
          nightMode: m.nightMode,
          speechEnhancement: m.speechEnhancement,
          bass: m.bass,
          treble: m.treble,
          loudness: m.loudness,
        })),
      });
    }

    zones.sort((a, b) => a.coordinatorName.localeCompare(b.coordinatorName));
    return zones;
  }

  async transport(uuid, action) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    switch (action) {
      case 'play':
        st.transportState = 'PLAYING';
        break;
      case 'pause':
        st.transportState = 'PAUSED_PLAYBACK';
        break;
      case 'stop':
        st.transportState = 'STOPPED';
        st.positionSeconds = 0;
        break;
      case 'toggle':
        st.transportState =
          st.transportState === 'PLAYING' ? 'PAUSED_PLAYBACK' : 'PLAYING';
        break;
      case 'next':
        if (st.queue.length > 0) {
          st.queueIndex = (st.queueIndex + 1) % st.queue.length;
          st.positionSeconds = 0;
        }
        break;
      case 'previous':
        if (st.positionSeconds > 5) {
          st.positionSeconds = 0;
        } else if (st.queue.length > 0) {
          st.queueIndex = (st.queueIndex - 1 + st.queue.length) % st.queue.length;
          st.positionSeconds = 0;
        }
        break;
      default:
        throw new Error(`Unsupported transport action: ${action}`);
    }
    this.emit('state.updated');
  }

  async seek(uuid, positionSeconds) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const track = st.queue[st.queueIndex];
    const maxSec = track ? track.durationSeconds : 0;
    st.positionSeconds = Math.max(0, Math.min(maxSec, Math.round(positionSeconds)));
    this.emit('state.updated');
  }

  async setPlayMode(uuid, { shuffle, repeat, crossfade }) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    if (typeof shuffle === 'boolean') st.shuffle = shuffle;
    if (repeat === 'off' || repeat === 'all' || repeat === 'one') st.repeat = repeat;
    if (typeof crossfade === 'boolean') st.crossfade = crossfade;
    this.emit('state.updated');
  }

  async setRoomVolume(uuid, volume) {
    const sp = this.speakers.get(uuid);
    if (!sp) throw new Error(`Speaker not found: ${uuid}`);
    sp.volume = Math.max(0, Math.min(100, Math.round(volume)));
    if (sp.volume > 0 && sp.muted) sp.muted = false;
    this.emit('state.updated');
  }

  async setRoomMute(uuid, muted) {
    const sp = this.speakers.get(uuid);
    if (!sp) throw new Error(`Speaker not found: ${uuid}`);
    sp.muted = Boolean(muted);
    this.emit('state.updated');
  }

  async setGroupMute(uuid, muted) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    for (const m of this.getGroupMembers(coordUuid)) {
      m.muted = Boolean(muted);
    }
    this.emit('state.updated');
  }

  async groupSpeakers({ coordinatorUuid, memberUuids, action }) {
    const allUuids = Array.from(this.speakers.keys());
    if (allUuids.length === 0) return;

    if (action === 'group_all') {
      const targetCoord =
        coordinatorUuid && this.speakers.has(coordinatorUuid)
          ? coordinatorUuid
          : allUuids[0];
      for (const sp of this.speakers.values()) {
        sp.coordinatorUuid = targetCoord;
      }
      this.emit('topology.updated');
      return;
    }

    if (action === 'ungroup_all') {
      for (const sp of this.speakers.values()) {
        sp.coordinatorUuid = sp.uuid;
      }
      this.emit('topology.updated');
      return;
    }

    if (!coordinatorUuid || !this.speakers.has(coordinatorUuid)) {
      throw new Error('Valid coordinatorUuid is required');
    }

    const desiredMembers = new Set(
      Array.isArray(memberUuids)
        ? memberUuids.filter((u) => this.speakers.has(u))
        : []
    );
    desiredMembers.add(coordinatorUuid);

    // Ensure coordinator leads itself
    this.speakers.get(coordinatorUuid).coordinatorUuid = coordinatorUuid;

    for (const sp of this.speakers.values()) {
      if (desiredMembers.has(sp.uuid)) {
        sp.coordinatorUuid = coordinatorUuid;
      } else if (sp.coordinatorUuid === coordinatorUuid) {
        // Removed from this group -> standalone
        sp.coordinatorUuid = sp.uuid;
      }
    }

    this.emit('topology.updated');
  }

  async getQueue(uuid) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    return {
      currentIndex: st.queueIndex,
      items: st.queue.map((item, idx) => ({
        index: idx + 1,
        title: item.title,
        artist: item.artist,
        album: item.album,
        durationSeconds: item.durationSeconds,
        albumArtUrl: rewriteAlbumArtUrl(item.artPath, coordUuid),
        isCurrent: idx === st.queueIndex,
      })),
    };
  }

  async playQueueIndex(uuid, indexOneBased) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const idx = Math.max(0, Math.min(st.queue.length - 1, Number(indexOneBased) - 1));
    st.queueIndex = idx;
    st.positionSeconds = 0;
    st.transportState = 'PLAYING';
    this.emit('state.updated');
  }

  async removeQueueItem(uuid, indexOneBased) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const idx = Number(indexOneBased) - 1;
    if (idx >= 0 && idx < st.queue.length) {
      st.queue.splice(idx, 1);
      if (st.queueIndex >= st.queue.length) {
        st.queueIndex = Math.max(0, st.queue.length - 1);
      }
      if (st.queue.length === 0) {
        st.transportState = 'STOPPED';
        st.positionSeconds = 0;
      }
      this.emit('state.updated');
    }
  }

  async clearQueue(uuid) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    st.queue = [];
    st.queueIndex = 0;
    st.positionSeconds = 0;
    st.transportState = 'STOPPED';
    this.emit('state.updated');
  }

  async getFavorites() {
    const firstUuid = Array.from(this.speakers.keys())[0];
    return MOCK_FAVORITES.map((f) => ({
      id: f.id,
      title: f.title,
      description: f.description,
      source: f.source,
      uri: f.uri,
      metadata: f.metadata,
      albumArtUrl: rewriteAlbumArtUrl(f.albumArtPath, firstUuid),
    }));
  }

  async getPlaylists() {
    const firstUuid = Array.from(this.speakers.keys())[0];
    return MOCK_PLAYLISTS.map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      source: p.source,
      uri: p.uri,
      metadata: p.metadata,
      albumArtUrl: rewriteAlbumArtUrl(p.albumArtPath, firstUuid),
    }));
  }

  async playFavorite(uuid, { uri, title }) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const fav =
      MOCK_FAVORITES.find((f) => f.uri === uri) ||
      MOCK_PLAYLISTS.find((p) => p.uri === uri);
    const label = title || (fav ? fav.title : 'Custom Stream');
    const source = fav ? fav.source : 'Internet Radio';
    const artPath = fav
      ? fav.albumArtPath
      : `/getaa?s=1&u=mock-stream&label=${encodeURIComponent(label.slice(0, 16))}`;

    const newTrack = {
      title: label,
      artist: fav ? fav.description : 'Live Stream',
      album: source,
      durationSeconds: 240,
      source,
      artPath,
    };

    st.queue = [newTrack, ...SAMPLE_TRACKS];
    st.queueIndex = 0;
    st.positionSeconds = 0;
    st.transportState = 'PLAYING';
    this.emit('state.updated');
  }

  async setAudioSettings(uuid, settings = {}) {
    const sp = this.speakers.get(uuid);
    if (!sp) throw new Error(`Speaker not found: ${uuid}`);
    if (sp.isSoundbar) {
      if (typeof settings.nightMode === 'boolean') sp.nightMode = settings.nightMode;
      if (typeof settings.speechEnhancement === 'boolean') {
        sp.speechEnhancement = settings.speechEnhancement;
      }
    }
    if (settings.bass !== undefined) {
      sp.bass = Math.max(-10, Math.min(10, Math.round(Number(settings.bass))));
    }
    if (settings.treble !== undefined) {
      sp.treble = Math.max(-10, Math.min(10, Math.round(Number(settings.treble))));
    }
    if (typeof settings.loudness === 'boolean') {
      sp.loudness = settings.loudness;
    }
    this.emit('state.updated');
  }

  async setSleepTimer(uuid, minutes) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const mins = Number(minutes) || 0;
    st.sleepTimerEndsAt = mins > 0 ? Date.now() + mins * 60 * 1000 : null;
    this.emit('state.updated');
  }

  async pauseAll() {
    for (const st of this.groupStates.values()) {
      if (st.transportState === 'PLAYING') {
        st.transportState = 'PAUSED_PLAYBACK';
      }
    }
    this.emit('state.updated');
  }
}

module.exports = { MockSonosProvider };
