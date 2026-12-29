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
      bondedLabel: 'Stereo Pair + Sub',
      hasSub: true,
      isStereoPair: true,
      isSoundbar: true,
      volume: 42,
      muted: false,
      coordinatorUuid: diningUuid,
      nightMode: false,
      speechEnhancement: true,
      bass: 2,
      treble: 1,
      loudness: true,
      ledEnabled: true,
      touchLocked: false,
      subEnabled: true,
      subGain: 3,
    });

    this.speakers.set(barUuid, {
      uuid: barUuid,
      name: 'Bar',
      ip: '192.168.10.22',
      model: 'Sonos Era 300',
      bondedLabel: '',
      hasSub: false,
      isStereoPair: false,
      isSoundbar: false,
      volume: 38,
      muted: false,
      coordinatorUuid: diningUuid, // Grouped with Dining Room initially
      nightMode: null,
      speechEnhancement: null,
      bass: 0,
      treble: 0,
      loudness: true,
      ledEnabled: true,
      touchLocked: false,
      subEnabled: null,
      subGain: null,
    });

    this.speakers.set(patioUuid, {
      uuid: patioUuid,
      name: 'Patio',
      ip: '192.168.10.23',
      model: 'Sonos Move 2',
      bondedLabel: '',
      hasSub: false,
      isStereoPair: false,
      isSoundbar: false,
      volume: 30,
      muted: false,
      coordinatorUuid: patioUuid, // Standalone
      nightMode: null,
      speechEnhancement: null,
      bass: 1,
      treble: 0,
      loudness: true,
      ledEnabled: true,
      touchLocked: false,
      subEnabled: null,
      subGain: null,
    });

    this.alarms = [
      {
        id: 1,
        startTime: '07:30:00',
        recurrence: 'WEEKDAYS',
        enabled: true,
        roomUuid: diningUuid,
        volume: 30,
        duration: '01:00:00',
        programTitle: 'Evening Jazz Lounge',
      },
      {
        id: 2,
        startTime: '09:00:00',
        recurrence: 'WEEKENDS',
        enabled: false,
        roomUuid: patioUuid,
        volume: 35,
        duration: '01:30:00',
        programTitle: 'Patio Sunset Chill',
      },
    ];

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
          bondedLabel: m.bondedLabel || '',
          hasSub: Boolean(m.hasSub),
          isStereoPair: Boolean(m.isStereoPair),
          isCoordinator: m.uuid === coordUuid,
          volume: m.volume,
          muted: m.muted,
          isSoundbar: m.isSoundbar,
          nightMode: m.nightMode,
          speechEnhancement: m.speechEnhancement,
          bass: m.bass,
          treble: m.treble,
          loudness: m.loudness,
          ledEnabled: Boolean(m.ledEnabled),
          touchLocked: Boolean(m.touchLocked),
          subEnabled: m.subEnabled,
          subGain: m.subGain,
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
    if (typeof settings.ledEnabled === 'boolean') {
      sp.ledEnabled = settings.ledEnabled;
    }
    if (typeof settings.touchLocked === 'boolean') {
      sp.touchLocked = settings.touchLocked;
    }
    if (sp.hasSub && typeof settings.subEnabled === 'boolean') {
      sp.subEnabled = settings.subEnabled;
    }
    if (sp.hasSub && settings.subGain !== undefined) {
      sp.subGain = Math.max(-15, Math.min(15, Math.round(Number(settings.subGain))));
    }
    this.emit('state.updated');
  }

  async transferPlayback(sourceUuid, targetUuid) {
    const srcCoord = this.getCoordinatorUuid(sourceUuid);
    const targetSp = this.speakers.get(targetUuid);
    if (!targetSp) throw new Error(`Speaker not found: ${targetUuid}`);
    if (srcCoord === targetUuid) return;

    const srcState = this.groupStates.get(srcCoord);
    this.groupStates.set(targetUuid, {
      ...srcState,
      queue: [...srcState.queue],
    });
    targetSp.coordinatorUuid = targetUuid;
    srcState.transportState = 'PAUSED_PLAYBACK';
    this.emit('topology.updated');
  }

  async switchSource(uuid, source) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const label = source === 'tv' ? 'TV Audio (HDMI eARC)' : 'Line-In Audio';
    st.queue = [
      {
        title: label,
        artist: source === 'tv' ? 'Home Theater' : 'External Input',
        album: source === 'tv' ? 'TV' : 'Line-In',
        durationSeconds: 0,
        source: source === 'tv' ? 'TV' : 'Line-In',
        artPath: `/getaa?s=1&u=mock-${source}&label=${encodeURIComponent(label)}`,
      },
    ];
    st.queueIndex = 0;
    st.positionSeconds = 0;
    st.transportState = 'PLAYING';
    this.emit('state.updated');
  }

  async addToQueue(uuid, { uri, title = 'Queued Track', playNext = false }) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const item = {
      title,
      artist: 'Queued',
      album: uri && uri.includes('/api/stream/') ? 'YouTube' : 'Sonos Queue',
      durationSeconds: 215,
      source: uri && uri.includes('/api/stream/') ? 'YouTube' : 'Sonos',
      artPath: `/getaa?s=1&u=mock-q&label=${encodeURIComponent(title.slice(0, 14))}`,
    };
    if (playNext) {
      st.queue.splice(st.queueIndex + 1, 0, item);
    } else {
      st.queue.push(item);
    }
    this.emit('state.updated');
  }

  async saveQueueAsPlaylist(uuid, title) {
    MOCK_PLAYLISTS.push({
      id: `pl-${Date.now()}`,
      title,
      description: 'Saved Sonos Playlist',
      source: 'Sonos Playlist',
      uri: `file:///jffs/settings/savedqueues.rsq#${MOCK_PLAYLISTS.length}`,
      metadata: '',
      albumArtPath: `/getaa?s=1&u=mock-pl&label=${encodeURIComponent(title.slice(0, 14))}`,
    });
  }

  async browseLibrary(objectId = 'A:ARTIST') {
    const firstUuid = Array.from(this.speakers.keys())[0];
    return SAMPLE_TRACKS.map((t, i) => ({
      id: `${objectId}/${i}`,
      title: objectId === 'A:ARTIST' ? t.artist : objectId === 'A:ALBUM' ? t.album : t.title,
      artist: t.artist,
      album: t.album,
      isContainer: false,
      uri: `x-file-cifs://nas/music/track-${i}.flac`,
      albumArtUrl: rewriteAlbumArtUrl(t.artPath, firstUuid),
    }));
  }

  async listAlarms() {
    return this.alarms.map((a) => ({ ...a }));
  }

  async patchAlarm(id, { enabled }) {
    const match = this.alarms.find((a) => Number(a.id) === Number(id));
    if (!match) throw new Error('Alarm not found');
    match.enabled = Boolean(enabled);
  }

  async playAnnouncement({ targetUuid = 'all', streamUrl, volume }) {
    // In mock mode, acknowledge announcement cleanly without disrupting playback
    this.emit('state.updated', { announcement: { targetUuid, streamUrl, volume } });
  }

  async startYoutubeMusicLink() {
    return {
      regUrl: 'https://music.youtube.com/sonos/link?code=MOCK-CODE',
      linkCode: 'MOCK-CODE',
      showLinkCode: true,
    };
  }

  async completeYoutubeMusicLink(linkCode, onSaveCreds) {
    if (!linkCode) throw new Error('linkCode required');
    if (typeof onSaveCreds === 'function') {
      onSaveCreds({ key: 'mock-key', authToken: 'mock-token' });
    }
    return { ok: true };
  }

  async browseYoutubeMusic(id = 'root') {
    const firstUuid = Array.from(this.speakers.keys())[0];
    if (id === 'root') {
      return [
        {
          id: 'ALkSOiMockLibrary',
          title: 'Your Liked Songs',
          artist: 'YouTube Music',
          album: '',
          itemType: 'playlist',
          isContainer: true,
          canPlay: true,
          durationSeconds: 0,
          albumArtUrl: rewriteAlbumArtUrl('/getaa?s=1&u=mock-ytm-liked&label=Liked+Songs', firstUuid),
        },
        {
          id: 'ALkSOiMockPunjabi',
          title: 'Punjabi Party Hits',
          artist: 'YouTube Music Playlist',
          album: '',
          itemType: 'playlist',
          isContainer: true,
          canPlay: true,
          durationSeconds: 0,
          albumArtUrl: rewriteAlbumArtUrl('/getaa?s=1&u=mock-ytm-punjabi&label=Punjabi+Hits', firstUuid),
        },
      ];
    }
    return SAMPLE_TRACKS.map((t, i) => ({
      id: `ALkSOiMockTrack${i}`,
      title: t.title,
      artist: t.artist,
      album: t.album,
      itemType: 'track',
      isContainer: false,
      canPlay: true,
      durationSeconds: t.durationSeconds,
      albumArtUrl: rewriteAlbumArtUrl(t.artPath, firstUuid),
    }));
  }

  async searchYoutubeMusic(term) {
    const firstUuid = Array.from(this.speakers.keys())[0];
    return [
      {
        id: 'ALkSOiMockSearch1',
        title: `${term} (Official Audio)`,
        artist: 'YouTube Music Artist',
        album: 'Top Hits',
        itemType: 'track',
        isContainer: false,
        canPlay: true,
        durationSeconds: 214,
        albumArtUrl: rewriteAlbumArtUrl('/getaa?s=1&u=mock-ytm-1&label=YT+Music', firstUuid),
      },
      {
        id: 'ALkSOiMockSearch2',
        title: `${term} — Remix`,
        artist: 'YouTube Music Artist',
        album: 'Club Mix',
        itemType: 'track',
        isContainer: false,
        canPlay: true,
        durationSeconds: 198,
        albumArtUrl: rewriteAlbumArtUrl('/getaa?s=1&u=mock-ytm-2&label=YT+Remix', firstUuid),
      },
    ];
  }

  async playYoutubeMusicItem(uuid, { id, title, artist, album, mode = 'play' }) {
    if (mode === 'queue' || mode === 'next') {
      return this.addToQueue(uuid, { uri: `x-sonosapi-hls-static:${id}?sid=284`, title, playNext: mode === 'next' });
    }
    return this.playFavorite(uuid, {
      uri: `x-sonosapi-hls-static:${id}?sid=284`,
      title: artist ? `${title} — ${artist}` : title,
      source: 'YouTube Music',
    });
  }

  async setSleepTimer(uuid, minutes) {
    const coordUuid = this.getCoordinatorUuid(uuid);
    const st = this.groupStates.get(coordUuid);
    const mins = Number(minutes) || 0;
    st.sleepTimerEndsAt = mins > 0 ? Date.now() + mins * 60 * 1000 : null;
    this.emit('state.updated');
  }

  async pauseAll({ includeTv = false } = {}) {
    let pausedCount = 0;
    const skippedTvRooms = [];

    for (const [coordUuid, st] of this.groupStates.entries()) {
      const sp = this.speakers.get(coordUuid);
      if (!sp || sp.coordinatorUuid !== coordUuid) continue;
      const track = st.queue[st.queueIndex];
      const isTv = Boolean(track && track.source === 'TV');

      if (isTv && !includeTv) {
        skippedTvRooms.push(sp.name);
        continue;
      }
      if (st.transportState === 'PLAYING') {
        st.transportState = 'PAUSED_PLAYBACK';
        pausedCount += 1;
      }
    }
    this.emit('state.updated');
    return { pausedCount, skippedTvRooms };
  }
}

module.exports = { MockSonosProvider };
