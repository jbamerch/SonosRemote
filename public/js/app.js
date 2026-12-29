(function () {
  const api = window.SonosApi;
  const icons = window.SonosIcons;

  const DAYS_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const DAY_LABELS = {
    mon: 'Mon',
    tue: 'Tue',
    wed: 'Wed',
    thu: 'Thu',
    fri: 'Fri',
    sat: 'Sat',
    sun: 'Sun',
  };

  const COMMON_TIMEZONES = [
    'America/Toronto',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'America/Vancouver',
    'Europe/London',
    'Europe/Paris',
    'Europe/Berlin',
    'Australia/Sydney',
    'Asia/Tokyo',
    'UTC',
  ];

  const state = {
    user: null,
    app: { title: 'SonosRemote', timezone: 'America/Toronto', defaultRoomId: '', mockMode: false },
    activeTab: 'now-playing',
    zones: [],
    selectedZoneId: (function () {
      try {
        return localStorage.getItem('sonosremote_selected_zone') || null;
      } catch {
        return null;
      }
    })(),
    favorites: [],
    playlists: [],
    recentlyPlayed: [],
    bookmarks: [],
    radioStations: [],
    radioTag: 'top',
    radioQuery: '',
    radioLoading: false,
    ytQuery: '',
    ytResults: [],
    ytLoading: false,
    ytmLinked: false,
    ytmPendingLink: null,
    ytmQuery: '',
    ytmCategory: 'tracks',
    ytmSearchResults: [],
    ytmBrowseItems: [],
    ytmStack: [{ id: 'root', label: 'My YouTube Music' }],
    ytmLoading: false,
    libraryStack: [{ id: 'A:ARTIST', label: 'Artists' }],
    libraryItems: [],
    libraryLoading: false,
    alarms: [],
    ytCookiesConfigured: false,
    scenes: [],
    schedules: [],
    settings: null,
    roomPolicies: {},
    users: [],
    auditLogs: [],
    auditSearch: '',
    favSearch: '',
    favFilter: 'favorites',
    expandedZones: new Set(),
    showNowPlayingMembers: false,
    draggingSlider: false,
    liveClient: null,
    progressTimer: null,
    volumeTimers: new Map(),
    modalOpen: false,
  };

  // ---- Utilities ----
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    }
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function formatSleepRemaining(sec) {
    const m = Math.ceil((Number(sec) || 0) / 60);
    if (m <= 0) return '';
    if (m >= 60) {
      const h = Math.floor(m / 60);
      const rem = m % 60;
      return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
    }
    return `${m}m`;
  }

  function toast(message, type = 'info') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    const colors =
      type === 'error'
        ? 'bg-rose-500/20 border-rose-400/40 text-rose-100'
        : type === 'success'
          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
          : 'bg-obsidian-800/95 border-white/15 text-slate-100';
    el.className = `pointer-events-auto rounded-2xl border backdrop-blur-xl px-4 py-3 text-sm font-medium shadow-xl transition-all duration-200 ${colors}`;
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  function isAdmin() {
    return Boolean(state.user && state.user.role === 'admin');
  }

  function selectZone(uuid) {
    state.selectedZoneId = uuid;
    try {
      if (uuid) localStorage.setItem('sonosremote_selected_zone', uuid);
    } catch {
      // ignore storage errors
    }
  }

  function getSelectedZone() {
    if (!state.zones.length) return null;
    const exact = state.zones.find((z) => z.coordinatorUuid === state.selectedZoneId);
    if (exact) return exact;
    const memberMatch = state.zones.find((z) =>
      z.members.some((m) => m.uuid === state.selectedZoneId)
    );
    if (memberMatch) {
      selectZone(memberMatch.coordinatorUuid);
      return memberMatch;
    }
    const defaultMatch =
      state.app.defaultRoomId &&
      state.zones.find(
        (z) =>
          z.coordinatorUuid === state.app.defaultRoomId ||
          z.members.some((m) => m.uuid === state.app.defaultRoomId)
      );
    const chosen = defaultMatch || state.zones.find((z) => z.isPlaying) || state.zones[0];
    selectZone(chosen.coordinatorUuid);
    return chosen;
  }

  function allRoomsList() {
    return state.zones
      .flatMap((z) => z.members)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function sliderStyle(value, max = 100, fill = '#38bdf8') {
    const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
    return `--slider-pct:${pct}%;--slider-fill:${fill};`;
  }

  // ---- Media Session API (Phone Lock Screen Controls) ----
  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const zone = getSelectedZone();
    if (!zone || !zone.track) return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: zone.track.title || 'SonosRemote',
        artist: zone.track.artist || zone.name,
        album: zone.track.album || zone.track.source || 'Sonos',
        artwork: zone.track.albumArtUrl
          ? [{ src: zone.track.albumArtUrl, sizes: '512x512' }]
          : [],
      });
      navigator.mediaSession.playbackState = zone.isPlaying ? 'playing' : 'paused';

      navigator.mediaSession.setActionHandler('play', () =>
        api.transport(zone.coordinatorUuid, 'play').catch(() => {})
      );
      navigator.mediaSession.setActionHandler('pause', () =>
        api.transport(zone.coordinatorUuid, 'pause').catch(() => {})
      );
      navigator.mediaSession.setActionHandler('previoustrack', () =>
        api.transport(zone.coordinatorUuid, 'previous').catch(() => {})
      );
      navigator.mediaSession.setActionHandler('nexttrack', () =>
        api.transport(zone.coordinatorUuid, 'next').catch(() => {})
      );
    } catch {
      // Ignore browsers with partial MediaSession support
    }
  }

  // ---- Modal Helpers ----
  function openModal(title, bodyHtml, onBind) {
    const root = document.getElementById('modal-root');
    state.modalOpen = true;
    root.innerHTML = `
      <div id="modal-card" class="w-full sm:max-w-lg max-h-[88dvh] flex flex-col bg-obsidian-900 border border-white/15 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden">
        <div class="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
          <h2 class="text-base font-bold text-white">${esc(title)}</h2>
          <button id="modal-close-btn" class="touch-target rounded-xl hover:bg-white/10 text-slate-400 hover:text-white">${icons.get('x')}</button>
        </div>
        <div class="p-5 overflow-y-auto space-y-4 safe-pb">${bodyHtml}</div>
      </div>
    `;
    root.classList.remove('hidden');

    document.getElementById('modal-close-btn').onclick = closeModal;
    root.onclick = (e) => {
      if (e.target === root) closeModal();
    };
    if (typeof onBind === 'function') onBind(root);
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.classList.add('hidden');
    root.innerHTML = '';
    state.modalOpen = false;
  }

  // ---- Debounced Volume Updates ----
  function sendVolumeDebounced(key, uuid, payload) {
    const existing = state.volumeTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
      state.volumeTimers.delete(key);
      try {
        const res = await api.setVolume(uuid, payload);
        if (res && res.capped) {
          toast(`Volume capped at ${res.maxVolume ?? res.volume}%`, 'info');
        }
        if (res && res.zones && !state.draggingSlider) {
          state.zones = res.zones;
          renderCurrentTab();
        }
      } catch (err) {
        toast(err.message, 'error');
      }
    }, 80);
    state.volumeTimers.set(key, timer);
  }

  // ---- View Renderers ----
  function getAmbientGlowClass(track) {
    const key = `${(track && track.title) || ''}:${(track && track.source) || ''}`;
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    const glows = [
      'bg-sky-500/25',
      'bg-indigo-500/25',
      'bg-amber-500/20',
      'bg-emerald-500/20',
      'bg-rose-500/20',
      'bg-violet-500/25',
      'bg-cyan-500/25',
    ];
    return glows[hash % glows.length];
  }

  function renderMiniPlayer() {
    const root = document.getElementById('mini-player');
    if (!root) return;
    const zone = getSelectedZone();
    if (!state.user || state.activeTab === 'now-playing' || !zone) {
      root.classList.add('hidden');
      root.innerHTML = '';
      return;
    }

    const track = zone.track;
    root.classList.remove('hidden');
    root.innerHTML = `
      <div class="max-w-2xl mx-auto pointer-events-auto glass-panel rounded-2xl border border-white/15 px-3 py-2 flex items-center gap-3 shadow-2xl">
        <button id="mini-open" class="flex-1 flex items-center gap-3 min-w-0 text-left">
          <img src="${esc((track && track.albumArtUrl) || '/icons/icon.svg')}" alt="" class="w-10 h-10 rounded-xl object-cover shrink-0 bg-obsidian-950" />
          <div class="min-w-0">
            <div class="text-xs font-bold text-white truncate">${esc(track ? track.title : zone.name)}</div>
            <div class="text-[11px] text-sky-300 truncate">${esc(zone.name)}${track && track.artist ? ` • ${esc(track.artist)}` : ''}</div>
          </div>
        </button>
        <button id="mini-toggle" title="${zone.isPlaying ? 'Pause' : 'Play'}" class="touch-target w-10 h-10 min-h-[40px] min-w-[40px] rounded-xl bg-sky-400 text-slate-950 shrink-0">
          ${zone.isPlaying ? icons.get('pause', 'w-4 h-4') : icons.get('play', 'w-4 h-4 ml-0.5')}
        </button>
        <button id="mini-next" title="Next" class="touch-target w-10 h-10 min-h-[40px] min-w-[40px] rounded-xl bg-white/10 text-white shrink-0">
          ${icons.get('next', 'w-4 h-4')}
        </button>
      </div>
    `;

    root.querySelector('#mini-open').onclick = () => switchTab('now-playing');
    root.querySelector('#mini-toggle').onclick = async () => {
      const res = await api.transport(zone.coordinatorUuid, 'toggle');
      if (res.zones) state.zones = res.zones;
      renderCurrentTab();
    };
    root.querySelector('#mini-next').onclick = async () => {
      const res = await api.transport(zone.coordinatorUuid, 'next');
      if (res.zones) state.zones = res.zones;
      renderCurrentTab();
    };
  }

  function renderNowPlaying() {
    const zone = getSelectedZone();

    if (!zone) {
      return `
        <div class="glass-card rounded-3xl p-8 text-center space-y-4">
          <div class="w-16 h-16 mx-auto rounded-2xl bg-white/5 flex items-center justify-center text-sky-400">
            ${icons.get('speakers', 'w-8 h-8')}
          </div>
          <div>
            <h2 class="text-lg font-bold text-white">No Sonos Speakers Found</h2>
            <p class="text-sm text-slate-400 mt-1">Make sure SonosRemote is running on the same LAN (host network) or configure a speaker IP in Settings.</p>
          </div>
          <button id="btn-empty-rescan" class="btn-primary">
            ${icons.get('refresh')} Rescan Network
          </button>
        </div>
      `;
    }

    const track = zone.track || {
      title: 'Nothing Playing',
      artist: 'Pick a favorite or press play',
      album: '',
      source: 'Sonos',
      durationSeconds: 0,
      positionSeconds: 0,
      albumArtUrl: null,
    };

    const artUrl = track.albumArtUrl || '/icons/icon.svg';
    const maxVolAllowed = isAdmin() ? 100 : zone.maxVolumeCap;
    const isCapped = !isAdmin() && maxVolAllowed < 100;
    const repeatBadge =
      zone.playMode.repeat === 'one'
        ? '<span class="absolute -top-1 -right-1 text-[9px] font-bold bg-sky-500 text-slate-950 rounded-full w-4 h-4 flex items-center justify-center">1</span>'
        : '';

    const soundbarMember = zone.members.find((m) => m.isSoundbar);
    const sleepLabel = formatSleepRemaining(zone.sleepTimerSeconds);

    return `
      <!-- Room Selector Pills -->
      <div class="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        ${state.zones
          .map((z) => {
            const active = z.coordinatorUuid === zone.coordinatorUuid;
            return `
              <button data-select-zone="${esc(z.coordinatorUuid)}" class="pill-tab ${
                active
                  ? 'bg-sky-500 text-slate-950 font-semibold shadow-glow'
                  : 'bg-white/8 text-slate-300 hover:bg-white/12 border border-white/10'
              }">
                ${
                  z.isPlaying
                    ? `<span class="inline-flex items-end gap-[2px] h-3.5">${
                        active
                          ? '<span class="w-[3px] bg-slate-950 rounded-full animate-pulse h-3"></span><span class="w-[3px] bg-slate-950 rounded-full animate-pulse h-2"></span><span class="w-[3px] bg-slate-950 rounded-full animate-pulse h-3.5"></span>'
                          : '<span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span>'
                      }</span>`
                    : ''
                }
                <span>${esc(z.name)}</span>
              </button>
            `;
          })
          .join('')}
      </div>

      <!-- Main Player Card -->
      <section class="glass-card rounded-3xl p-5 sm:p-6 relative overflow-hidden">
        <!-- Dynamic ambient glow -->
        <div class="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full ${getAmbientGlowClass(track)} blur-3xl transition-colors duration-700"></div>

        <!-- Album Art -->
        <div class="relative mx-auto w-full max-w-[300px] aspect-square rounded-2xl overflow-hidden shadow-2xl border border-white/10 bg-obsidian-900">
          <img id="np-art" src="${esc(artUrl)}" alt="${esc(track.title)}" class="w-full h-full object-cover" />
          <div class="absolute top-3 left-3 flex items-center gap-1.5">
            <span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-black/65 backdrop-blur-md text-slate-100 border border-white/15">
              ${esc(track.source || 'Sonos')}
            </span>
          </div>
          ${
            sleepLabel
              ? `<button id="btn-sleep-badge" class="absolute top-3 right-3 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/90 text-slate-950 flex items-center gap-1 shadow">
                  ${icons.get('moon', 'w-3 h-3')} ${esc(sleepLabel)}
                </button>`
              : ''
          }
        </div>

        <!-- Track Metadata -->
        <div class="mt-5 text-center space-y-1">
          <h2 class="text-xl font-bold text-white leading-tight truncate">${esc(track.title)}</h2>
          <p class="text-sm text-sky-300/90 font-medium truncate">${esc(track.artist || zone.name)}</p>
          ${track.album ? `<p class="text-xs text-slate-400 truncate">${esc(track.album)}</p>` : ''}
        </div>

        <!-- Interactive Seek Scrubber -->
        <div class="mt-5">
          <input
            id="np-seek"
            type="range"
            min="0"
            max="${Math.max(1, track.durationSeconds || 0)}"
            value="${Math.min(track.durationSeconds || 0, track.positionSeconds || 0)}"
            ${track.durationSeconds > 0 ? '' : 'disabled'}
            style="${sliderStyle(track.positionSeconds || 0, Math.max(1, track.durationSeconds || 1))}"
            class="sonos-slider"
          />
          <div class="flex justify-between text-xs font-mono text-slate-400 -mt-1">
            <span id="np-pos">${formatTime(track.positionSeconds)}</span>
            <span id="np-dur">${track.durationSeconds > 0 ? formatTime(track.durationSeconds) : 'LIVE'}</span>
          </div>
        </div>

        <!-- Transport Controls -->
        <div class="mt-4 flex items-center justify-between gap-2">
          <button id="btn-shuffle" title="Shuffle" class="touch-target rounded-2xl ${
            zone.playMode.shuffle ? 'text-sky-400 bg-sky-500/15' : 'text-slate-400 hover:bg-white/10'
          }">
            ${icons.get('shuffle')}
          </button>

          <button id="btn-prev" title="Previous" class="touch-target w-12 h-12 rounded-2xl bg-white/8 hover:bg-white/15 text-white">
            ${icons.get('prev', 'w-6 h-6')}
          </button>

          <button id="btn-play-pause" title="${zone.isPlaying ? 'Pause' : 'Play'}" class="w-16 h-16 rounded-full bg-sky-400 hover:bg-sky-300 active:scale-95 text-slate-950 flex items-center justify-center shadow-glow transition">
            ${zone.isPlaying ? icons.get('pause', 'w-7 h-7') : icons.get('play', 'w-7 h-7 ml-0.5')}
          </button>

          <button id="btn-next" title="Next" class="touch-target w-12 h-12 rounded-2xl bg-white/8 hover:bg-white/15 text-white">
            ${icons.get('next', 'w-6 h-6')}
          </button>

          <button id="btn-repeat" title="Repeat: ${zone.playMode.repeat}" class="touch-target rounded-2xl relative ${
            zone.playMode.repeat !== 'off' ? 'text-sky-400 bg-sky-500/15' : 'text-slate-400 hover:bg-white/10'
          }">
            ${icons.get('repeat')}
            ${repeatBadge}
          </button>
        </div>

        <!-- Secondary Utility Pills -->
        <div class="mt-5 grid grid-cols-4 gap-2">
          <button id="btn-crossfade" class="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-2xl text-[11px] font-medium border transition min-h-[52px] ${
            zone.playMode.crossfade
              ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
              : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
          }">
            ${icons.get('crossfade')}
            <span>Crossfade</span>
          </button>

          <button id="btn-queue" class="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-2xl text-[11px] font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 transition min-h-[52px]">
            ${icons.get('queue')}
            <span>Queue</span>
          </button>

          <button id="btn-audio-eq" class="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-2xl text-[11px] font-medium border transition min-h-[52px] ${
            soundbarMember && (soundbarMember.nightMode || soundbarMember.speechEnhancement)
              ? 'bg-indigo-500/15 border-indigo-400/40 text-indigo-300'
              : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
          }">
            ${icons.get('sliders')}
            <span>${soundbarMember ? 'Sound/EQ' : 'Audio EQ'}</span>
          </button>

          <button id="btn-sleep" class="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-2xl text-[11px] font-medium border transition min-h-[52px] ${
            sleepLabel
              ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
              : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
          }">
            ${icons.get('moon')}
            <span>${sleepLabel ? sleepLabel : 'Sleep'}</span>
          </button>
        </div>

        <!-- Master Group Volume -->
        <div class="mt-5 pt-4 border-t border-white/10 space-y-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <span class="text-xs font-semibold uppercase tracking-wider text-slate-400">
                ${zone.members.length > 1 ? 'Group Volume' : 'Volume'}
              </span>
              ${
                isCapped
                  ? `<span class="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">${icons.get('lock')} Cap ${maxVolAllowed}%</span>`
                  : ''
              }
            </div>
            <div class="flex items-center gap-2">
              <span id="np-vol-label" class="text-sm font-bold text-white tabular-nums">${zone.volume}%</span>
              ${
                zone.members.length > 1
                  ? `<button id="btn-toggle-np-members" class="text-xs text-sky-400 hover:text-sky-300 font-medium px-2 py-1 rounded-lg bg-sky-500/10">
                      ${state.showNowPlayingMembers ? 'Hide Rooms' : `${zone.members.length} Rooms`}
                    </button>`
                  : ''
              }
              <button id="btn-np-group-modal" class="text-xs text-slate-300 hover:text-white font-medium px-2.5 py-1 rounded-lg bg-white/10 flex items-center gap-1">
                ${icons.get('group', 'w-3.5 h-3.5')} Group
              </button>
            </div>
          </div>

          <div class="flex items-center gap-3">
            <button id="btn-np-mute" class="touch-target rounded-xl ${
              zone.muted ? 'bg-rose-500/20 text-rose-300' : 'bg-white/8 text-slate-200 hover:bg-white/15'
            }">
              ${zone.muted ? icons.get('mute') : icons.get('volume')}
            </button>
            <input
              id="np-group-vol"
              type="range"
              min="0"
              max="${maxVolAllowed}"
              value="${Math.min(zone.volume, maxVolAllowed)}"
              style="${sliderStyle(Math.min(zone.volume, maxVolAllowed), maxVolAllowed)}"
              class="sonos-slider flex-1"
            />
          </div>

          ${
            state.showNowPlayingMembers && zone.members.length > 1
              ? `<div class="pt-2 space-y-3 border-t border-white/5">
                  ${zone.members.map((m) => renderMemberVolumeRow(m)).join('')}
                </div>`
              : ''
          }

          <!-- Quick Move / Source Switcher -->
          <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-white/5">
            <button id="btn-np-transfer" class="text-xs px-3 py-1.5 rounded-xl bg-white/6 hover:bg-white/12 text-slate-300 flex items-center gap-1.5 min-h-[36px]">
              ${icons.get('transfer', 'w-3.5 h-3.5')} Move Music
            </button>
            <button id="btn-np-tv" class="text-xs px-3 py-1.5 rounded-xl bg-white/6 hover:bg-white/12 text-slate-300 flex items-center gap-1.5 min-h-[36px]">
              ${icons.get('tv', 'w-3.5 h-3.5')} TV Audio
            </button>
            <button id="btn-np-linein" class="text-xs px-3 py-1.5 rounded-xl bg-white/6 hover:bg-white/12 text-slate-300 flex items-center gap-1.5 min-h-[36px]">
              ${icons.get('radio', 'w-3.5 h-3.5')} Line-In
            </button>
          </div>
        </div>
      </section>
    `;
  }

  function renderMemberVolumeRow(m) {
    const cap = isAdmin() ? 100 : m.maxVolume;
    const clampedVal = Math.min(m.volume, cap);
    return `
      <div class="space-y-1">
        <div class="flex items-center justify-between text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <span class="font-medium text-slate-200 truncate">${esc(m.name)}</span>
            ${m.bondedLabel ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 shrink-0">${esc(m.bondedLabel)}</span>` : ''}
            ${m.isCoordinator ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">Lead</span>' : ''}
            ${!isAdmin() && m.maxVolume < 100 ? `<span class="text-[10px] text-amber-300 flex items-center gap-0.5">${icons.get('lock')} ${m.maxVolume}%</span>` : ''}
          </div>
          <span data-room-vol-label="${esc(m.uuid)}" class="font-mono text-slate-300 tabular-nums">${m.volume}%</span>
        </div>
        <div class="flex items-center gap-2.5">
          <button data-room-mute="${esc(m.uuid)}" data-muted="${m.muted ? '1' : '0'}" class="touch-target w-9 h-9 min-h-[38px] min-w-[38px] rounded-xl ${
            m.muted ? 'bg-rose-500/20 text-rose-300' : 'bg-white/8 text-slate-300 hover:bg-white/15'
          }">
            ${m.muted ? icons.get('mute', 'w-4 h-4') : icons.get('volume', 'w-4 h-4')}
          </button>
          <input
            type="range"
            min="0"
            max="${cap}"
            value="${clampedVal}"
            data-room-vol="${esc(m.uuid)}"
            style="${sliderStyle(clampedVal, cap)}"
            class="sonos-slider flex-1"
          />
        </div>
      </div>
    `;
  }

  function renderRooms() {
    return `
      <!-- Quick Topology Actions -->
      <section class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button id="btn-group-all" class="btn-primary text-xs sm:text-sm py-2.5 px-3">
          ${icons.get('group')} Group All
        </button>
        <button id="btn-ungroup-all" class="btn-secondary text-xs sm:text-sm py-2.5 px-3">
          Ungroup All
        </button>
        <button id="btn-rooms-pause-all" class="btn-secondary text-xs sm:text-sm py-2.5 px-3">
          ${icons.get('pause', 'w-4 h-4')} Pause All
        </button>
        <button id="btn-rescan" class="btn-secondary text-xs sm:text-sm py-2.5 px-3">
          ${icons.get('refresh')} Rescan
        </button>
      </section>

      <!-- Quick Scenes Strip -->
      <section class="glass-card rounded-3xl p-4 space-y-3">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="text-sky-400">${icons.get('sparkles')}</span>
            <h2 class="text-sm font-bold text-white">Quick Scenes</h2>
          </div>
          ${
            isAdmin()
              ? `<button id="btn-capture-scene" class="text-xs font-semibold text-sky-400 hover:text-sky-300 px-2.5 py-1.5 rounded-xl bg-sky-500/15 flex items-center gap-1 min-h-[36px]">
                  ${icons.get('plus', 'w-3.5 h-3.5')} Capture Current
                </button>`
              : ''
          }
        </div>
        ${
          state.scenes.length === 0
            ? `<p class="text-xs text-slate-400">Save current room grouping &amp; volume levels into 1-tap scenes (e.g. "Dinner Service", "Patio Chill").</p>`
            : `<div class="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
                ${state.scenes
                  .map(
                    (sc) => `
                    <div class="flex items-center rounded-2xl bg-white/8 border border-white/10 overflow-hidden shrink-0">
                      <button data-activate-scene="${sc.id}" class="px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-sky-500/20 min-h-[42px] flex items-center gap-1.5">
                        ${icons.get('sparkles', 'w-3.5 h-3.5 text-sky-400')}
                        <span>${esc(sc.name)}</span>
                      </button>
                      ${
                        isAdmin()
                          ? `<button data-delete-scene="${sc.id}" title="Delete Scene" class="px-2 py-2.5 text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 min-h-[42px]">${icons.get('x', 'w-3.5 h-3.5')}</button>`
                          : ''
                      }
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </section>

      <!-- Active Zones List -->
      <section class="space-y-3.5">
        ${
          state.zones.length === 0
            ? `<div class="glass-card rounded-3xl p-6 text-center text-sm text-slate-400">No speakers discovered yet. Tap Rescan above.</div>`
            : state.zones
                .map((z) => {
                  const expanded = state.expandedZones.has(z.coordinatorUuid);
                  const maxVolAllowed = isAdmin() ? 100 : z.maxVolumeCap;
                  const track = z.track;
                  return `
                    <div class="glass-card rounded-3xl p-4 space-y-3.5">
                      <div class="flex items-center gap-3">
                        <button data-open-zone="${esc(z.coordinatorUuid)}" class="w-14 h-14 rounded-2xl overflow-hidden bg-obsidian-900 border border-white/10 shrink-0 relative">
                          <img src="${esc((track && track.albumArtUrl) || '/icons/icon.svg')}" alt="" class="w-full h-full object-cover" />
                          ${
                            z.isPlaying
                              ? `<span class="absolute bottom-1 right-1 bg-black/75 rounded-md px-1 py-0.5 flex items-end gap-[2px] h-4"><span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span></span>`
                              : ''
                          }
                        </button>

                        <div data-open-zone="${esc(z.coordinatorUuid)}" class="flex-1 min-w-0 cursor-pointer">
                          <div class="flex items-center gap-2">
                            <h3 class="font-bold text-white truncate">${esc(z.name)}</h3>
                            ${z.members.length > 1 ? `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 shrink-0">${z.members.length} grouped</span>` : ''}
                          </div>
                          <p class="text-xs text-slate-300 truncate mt-0.5">${esc(track ? track.title : 'Idle')}</p>
                          <p class="text-[11px] text-slate-500 truncate">${esc(
                            z.members.map((m) => m.name).join(' • ')
                          )}</p>
                        </div>

                        <div class="flex items-center gap-1.5 shrink-0">
                          <button data-zone-toggle="${esc(z.coordinatorUuid)}" title="${z.isPlaying ? 'Pause' : 'Play'}" class="touch-target rounded-2xl ${
                            z.isPlaying
                              ? 'bg-sky-400 text-slate-950'
                              : 'bg-white/10 text-white hover:bg-white/15'
                          }">
                            ${z.isPlaying ? icons.get('pause') : icons.get('play')}
                          </button>
                          <button data-zone-group="${esc(z.coordinatorUuid)}" title="Edit Group" class="touch-target rounded-2xl bg-white/8 hover:bg-white/15 text-slate-200">
                            ${icons.get('group')}
                          </button>
                        </div>
                      </div>

                      <!-- Master Volume -->
                      <div class="flex items-center gap-2.5 pt-1">
                        <button data-zone-mute="${esc(z.coordinatorUuid)}" data-muted="${z.muted ? '1' : '0'}" class="touch-target w-10 h-10 min-h-[40px] min-w-[40px] rounded-xl ${
                          z.muted ? 'bg-rose-500/20 text-rose-300' : 'bg-white/8 text-slate-300'
                        }">
                          ${z.muted ? icons.get('mute', 'w-4 h-4') : icons.get('volume', 'w-4 h-4')}
                        </button>
                        <input
                          type="range"
                          min="0"
                          max="${maxVolAllowed}"
                          value="${Math.min(z.volume, maxVolAllowed)}"
                          data-zone-vol="${esc(z.coordinatorUuid)}"
                          style="${sliderStyle(Math.min(z.volume, maxVolAllowed), maxVolAllowed)}"
                          class="sonos-slider flex-1"
                        />
                        <span data-zone-vol-label="${esc(z.coordinatorUuid)}" class="w-10 text-right text-xs font-mono text-slate-300 tabular-nums">${z.volume}%</span>
                      </div>

                      ${
                        z.members.length > 1
                          ? `<div>
                              <button data-expand-zone="${esc(z.coordinatorUuid)}" class="w-full flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 py-1.5 px-2 rounded-xl bg-white/5">
                                <span>Per-Room Volumes (${z.members.length} speakers)</span>
                                <span class="transition-transform ${expanded ? 'rotate-180' : ''}">${icons.get('chevronDown')}</span>
                              </button>
                              ${
                                expanded
                                  ? `<div class="mt-3 space-y-3 pl-1">${z.members
                                      .map((m) => renderMemberVolumeRow(m))
                                      .join('')}</div>`
                                  : ''
                              }
                            </div>`
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')
        }
      </section>
    `;
  }

  function renderFavorites() {
    const zone = getSelectedZone();
    const q = state.favSearch.trim().toLowerCase();

    const favItems = state.favorites.map((f) => ({ ...f, kind: 'favorite' }));
    const plItems = state.playlists.map((p) => ({ ...p, kind: 'playlist' }));
    const recentItems = state.recentlyPlayed.map((r) => ({
      id: `recent-${r.id}`,
      title: r.title,
      description: `Played ${r.played_at || ''}`,
      source: r.source || 'Recent',
      uri: r.uri,
      metadata: r.metadata || '',
      albumArtUrl: r.album_art_url || null,
      kind: 'recent',
    }));

    let combined = [];
    if (state.favFilter === 'favorites') combined = favItems;
    else if (state.favFilter === 'playlists') combined = plItems;
    else if (state.favFilter === 'recent') combined = recentItems;
    else combined = [...favItems, ...plItems];

    if (q) {
      combined = combined.filter(
        (item) =>
          (item.title || '').toLowerCase().includes(q) ||
          (item.description || '').toLowerCase().includes(q) ||
          (item.source || '').toLowerCase().includes(q)
      );
    }

    return `
      <!-- Target Room + Custom Stream Button -->
      <div class="flex items-center justify-between gap-2">
        <div class="text-xs text-slate-400 truncate">
          Playing on: <span class="text-sky-300 font-semibold">${esc(zone ? zone.name : 'No Speaker')}</span>
        </div>
        <button id="btn-custom-stream" class="btn-secondary text-xs py-2 px-3 min-h-[40px]">
          ${icons.get('radio')} Custom Stream
        </button>
      </div>

      <!-- Search Input -->
      <div class="relative">
        <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">${icons.get('search')}</span>
        <input id="fav-search" type="search" value="${esc(state.favSearch)}" placeholder="Search favorites, playlists, radio..." class="input-field pl-10" />
      </div>

      <!-- Filter Tabs -->
      <div class="flex items-center gap-2 overflow-x-auto no-scrollbar">
        ${[
          ['all', `All (${favItems.length + plItems.length})`],
          ['favorites', `Favorites (${favItems.length})`],
          ['playlists', `Playlists (${plItems.length})`],
          ['recent', `Recent (${recentItems.length})`],
        ]
          .map(
            ([id, label]) => `
            <button data-fav-filter="${id}" class="pill-tab text-xs ${
              state.favFilter === id
                ? 'bg-sky-500 text-slate-950 font-semibold'
                : 'bg-white/8 text-slate-300 hover:bg-white/12'
            }">${label}</button>
          `
          )
          .join('')}
      </div>

      <!-- Grid -->
      ${
        combined.length === 0
          ? `<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">No matching favorites or playlists.</div>`
          : `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
              ${combined
                .map(
                  (item, idx) => `
                  <button data-play-fav-idx="${idx}" class="glass-card rounded-2xl p-2.5 text-left hover:border-sky-400/50 active:scale-[0.98] transition flex flex-col gap-2 group">
                    <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-obsidian-900 border border-white/10">
                      <img src="${esc(item.albumArtUrl || '/icons/icon.svg')}" alt="${esc(item.title)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
                      <span class="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center shadow-lg opacity-95">
                        ${icons.get('play', 'w-4 h-4 ml-0.5')}
                      </span>
                      <span class="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/65 backdrop-blur-md text-slate-200">
                        ${esc(item.source || 'Sonos')}
                      </span>
                    </div>
                    <div class="px-0.5 min-w-0">
                      <div class="text-sm font-semibold text-white truncate">${esc(item.title)}</div>
                      <div class="text-[11px] text-slate-400 truncate">${esc(item.description || item.source || '')}</div>
                    </div>
                  </button>
                `
                )
                .join('')}
            </div>`
      }
    `;
  }

  function renderSchedules() {
    const roomsByUuid = Object.fromEntries(allRoomsList().map((r) => [r.uuid, r.name]));

    return `
      <div class="flex items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-white">Daily Schedules</h2>
          <p class="text-xs text-slate-400">Timezone: <span class="text-slate-200">${esc(state.app.timezone)}</span></p>
        </div>
        ${
          isAdmin()
            ? `<button id="btn-add-schedule" class="btn-primary text-xs sm:text-sm py-2.5 px-3.5">
                ${icons.get('plus')} Add Schedule
              </button>`
            : '<span class="text-xs text-slate-500">Read-only</span>'
        }
      </div>

      ${
        state.schedules.length === 0
          ? `<div class="glass-card rounded-3xl p-8 text-center space-y-2">
              <div class="w-12 h-12 mx-auto rounded-2xl bg-white/5 flex items-center justify-center text-sky-400">${icons.get('clock')}</div>
              <h3 class="font-semibold text-white">No Schedules Yet</h3>
              <p class="text-xs text-slate-400">Automate opening playlists, evening volume drops, and closing auto-stop.</p>
            </div>`
          : `<div class="space-y-3">
              ${state.schedules
                .map((s) => {
                  const days = String(s.days || '').split(',').filter(Boolean);
                  const targetLabel =
                    s.target_type === 'all'
                      ? 'All Rooms'
                      : roomsByUuid[s.target_room_uuid] || 'Specific Room';
                  let actionDesc = '';
                  if (s.action === 'pause_all') {
                    actionDesc = 'Pause all speakers';
                  } else if (s.action === 'set_volume') {
                    actionDesc = `Set volume to ${s.volume}%`;
                  } else {
                    const extras = [];
                    if (s.group_all) extras.push('Group All');
                    if (s.volume !== null && s.volume !== undefined) extras.push(`Vol ${s.volume}%`);
                    actionDesc = `Play "${s.favorite_title || 'Favorite'}"${extras.length ? ` • ${extras.join(' • ')}` : ''}`;
                  }

                  return `
                    <div class="glass-card rounded-3xl p-4 space-y-3 ${s.enabled ? '' : 'opacity-65'}">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <div class="flex items-baseline gap-2.5">
                            <span class="text-2xl font-bold font-mono text-white tracking-tight">${esc(s.time_hhmm)}</span>
                            <span class="text-sm font-semibold text-sky-300 truncate">${esc(s.name)}</span>
                          </div>
                          <p class="text-xs text-slate-300 mt-1">${esc(actionDesc)}</p>
                          <p class="text-[11px] text-slate-400 mt-0.5">Target: ${esc(targetLabel)}${
                            s.last_run_at ? ` • Last run: ${esc(new Date(s.last_run_at).toLocaleString())}` : ''
                          }</p>
                        </div>

                        ${
                          isAdmin()
                            ? `<button data-toggle-schedule="${s.id}" aria-label="Toggle schedule" class="w-12 h-7 rounded-full transition relative shrink-0 ${
                                s.enabled ? 'bg-sky-500' : 'bg-white/15'
                              }">
                                <span class="absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                                  s.enabled ? 'left-6' : 'left-1'
                                }"></span>
                              </button>`
                            : `<span class="text-xs px-2 py-1 rounded-full ${
                                s.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-slate-400'
                              }">${s.enabled ? 'Active' : 'Paused'}</span>`
                        }
                      </div>

                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div class="flex flex-wrap gap-1">
                          ${DAYS_ORDER.map(
                            (d) =>
                              `<span class="px-2 py-0.5 rounded-lg text-[10px] font-semibold uppercase ${
                                days.includes(d)
                                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/30'
                                  : 'bg-white/5 text-slate-600'
                              }">${DAY_LABELS[d]}</span>`
                          ).join('')}
                        </div>

                        ${
                          isAdmin()
                            ? `<div class="flex items-center gap-1.5">
                                <button data-run-schedule="${s.id}" class="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-semibold min-h-[36px]">Run Now</button>
                                <button data-edit-schedule="${s.id}" class="px-3 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 text-xs font-medium min-h-[36px]">Edit</button>
                                <button data-delete-schedule="${s.id}" class="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 min-h-[36px]">${icons.get('trash')}</button>
                              </div>`
                            : ''
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>`
      }
      ${window.SonosBrowse.renderAlarmsSection(state, getBrowseHelpers())}
    `;
  }

  function renderSettings() {
    const rooms = allRoomsList();

    if (!isAdmin()) {
      return `
        <section class="glass-card rounded-3xl p-5 space-y-4">
          <div>
            <h2 class="text-lg font-bold text-white">Account</h2>
            <p class="text-sm text-slate-400 mt-0.5">${esc(state.user.name)} (${esc(state.user.email)})</p>
            <span class="inline-block mt-2 text-xs px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/30">Controller Role</span>
          </div>

          <div class="pt-3 border-t border-white/10 space-y-2">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-400">Active Room Volume Caps</h3>
            ${
              rooms.length === 0
                ? '<p class="text-xs text-slate-500">No rooms available.</p>'
                : rooms
                    .map(
                      (r) => `<div class="flex items-center justify-between text-sm py-1.5">
                        <span class="text-slate-200">${esc(r.name)}</span>
                        <span class="text-xs font-mono ${r.maxVolume < 100 ? 'text-amber-300' : 'text-slate-400'}">Max ${r.maxVolume}%</span>
                      </div>`
                    )
                    .join('')
            }
          </div>

          ${renderChangePasswordSection()}

          <button id="btn-logout" class="btn-danger w-full">
            ${icons.get('logout')} Sign Out
          </button>
        </section>
      `;
    }

    const s = state.settings || {
      app_title: state.app.title,
      timezone: state.app.timezone,
      manual_speaker_ips: '',
      default_room_id: '',
    };

    return `
      <!-- General & Network Discovery -->
      <section class="glass-card rounded-3xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="text-base font-bold text-white">Network &amp; App Settings</h2>
          <button id="btn-settings-rescan" class="btn-secondary text-xs py-2 px-3 min-h-[38px]">
            ${icons.get('refresh')} Rescan
          </button>
        </div>

        <form id="settings-form" class="space-y-3.5">
          <div>
            <label class="block text-xs text-slate-400 mb-1">App Title</label>
            <input name="app_title" value="${esc(s.app_title)}" class="input-field" required />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-slate-400 mb-1">Local Timezone (Schedules)</label>
              <input name="timezone" list="tz-list" value="${esc(s.timezone)}" class="input-field" required />
              <datalist id="tz-list">
                ${COMMON_TIMEZONES.map((tz) => `<option value="${tz}"></option>`).join('')}
              </datalist>
            </div>

            <div>
              <label class="block text-xs text-slate-400 mb-1">Default Room</label>
              <select name="default_room_id" class="input-field">
                <option value="">Auto (Active Speaker)</option>
                ${rooms
                  .map(
                    (r) =>
                      `<option value="${esc(r.uuid)}" ${
                        s.default_room_id === r.uuid ? 'selected' : ''
                      }>${esc(r.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div>
            <label class="block text-xs text-slate-400 mb-1">Manual Sonos Speaker IPs (VLAN Fallback)</label>
            <input name="manual_speaker_ips" value="${esc(s.manual_speaker_ips)}" placeholder="e.g. 192.168.1.50" class="input-field" />
            <p class="text-[11px] text-slate-500 mt-1">Only one speaker IP is needed to discover the entire household when SSDP multicast is blocked.</p>
          </div>

          <button type="submit" class="btn-primary w-full">Save Settings</button>
        </form>
      </section>

      <!-- Room Volume Safety Caps -->
      <section class="glass-card rounded-3xl p-5 space-y-4">
        <div>
          <h2 class="text-base font-bold text-white">Room Volume Safety Caps</h2>
          <p class="text-xs text-slate-400 mt-0.5">Enforced server-side for non-admin controller users.</p>
        </div>

        <div class="space-y-4">
          ${
            rooms.length === 0
              ? '<p class="text-xs text-slate-500">No rooms discovered yet.</p>'
              : rooms
                  .map((r) => {
                    const policy = state.roomPolicies[r.uuid] || {
                      max_volume: r.maxVolume ?? 100,
                      hidden: r.hidden ?? false,
                    };
                    return `
                      <div class="rounded-2xl bg-white/5 border border-white/10 p-3.5 space-y-2.5">
                        <div class="flex items-center justify-between gap-2">
                          <div>
                            <div class="text-sm font-semibold text-white">${esc(r.name)}</div>
                            <div class="text-[11px] text-slate-400">${esc(r.model || 'Sonos')} • ${esc(r.ip || '')}</div>
                          </div>
                          <label class="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                            <input type="checkbox" data-policy-hidden="${esc(r.uuid)}" data-room-name="${esc(r.name)}" ${
                              policy.hidden ? 'checked' : ''
                            } class="w-4 h-4 rounded accent-sky-400" />
                            <span>Hide from staff</span>
                          </label>
                        </div>

                        <div class="flex items-center gap-3">
                          <span class="text-xs text-slate-400 shrink-0">Max Vol</span>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value="${policy.max_volume}"
                            data-policy-cap="${esc(r.uuid)}"
                            data-room-name="${esc(r.name)}"
                            style="${sliderStyle(policy.max_volume, 100, '#f59e0b')}"
                            class="sonos-slider flex-1"
                          />
                          <span data-policy-cap-label="${esc(r.uuid)}" class="w-10 text-right text-xs font-mono font-bold text-amber-300">${policy.max_volume}%</span>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </section>

      <!-- YouTube Premium Cookies (Optional) -->
      <section class="glass-card rounded-3xl p-5 space-y-3.5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-base font-bold text-white flex items-center gap-2">
              <span class="text-rose-400">${icons.get('youtube')}</span> YouTube Account (Optional)
            </h2>
            <p class="text-xs text-slate-400 mt-0.5">Optional cookies.txt for your paid YouTube Premium account (higher bitrate, private/age-restricted tracks, anti-bot reliability).</p>
          </div>
          <span class="text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
            state.ytCookiesConfigured
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
              : 'bg-white/10 text-slate-400'
          }">${state.ytCookiesConfigured ? 'Connected' : 'Not set'}</span>
        </div>
        <form id="yt-cookies-form" class="space-y-2.5">
          <textarea name="cookies" rows="3" placeholder="Paste Netscape cookies.txt exported from youtube.com (stored safely in /app/data/youtube-cookies.txt)..." class="input-field text-xs font-mono resize-y"></textarea>
          <div class="flex gap-2">
            <button type="submit" class="btn-primary flex-1 text-xs py-2.5">Save YouTube Cookies</button>
            ${
              state.ytCookiesConfigured
                ? '<button id="btn-del-yt-cookies" type="button" class="btn-danger text-xs py-2.5 px-3.5">Remove</button>'
                : ''
            }
          </div>
        </form>
      </section>

      <!-- User Management -->
      <section class="glass-card rounded-3xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-base font-bold text-white">Users &amp; Roles</h2>
            <p class="text-xs text-slate-400">Add staff/guest controller accounts with capped volume access.</p>
          </div>
          <button id="btn-add-user" class="btn-primary text-xs py-2 px-3 min-h-[38px]">
            ${icons.get('plus')} Add User
          </button>
        </div>

        <div class="space-y-2.5">
          ${state.users
            .map(
              (u) => `
              <div class="rounded-2xl bg-white/5 border border-white/10 p-3.5 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-sm font-semibold text-white truncate">${esc(u.name)}</span>
                    <span class="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full ${
                      u.role === 'admin'
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'bg-indigo-500/20 text-indigo-300'
                    }">${esc(u.role)}</span>
                    ${!u.is_active ? '<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300">Disabled</span>' : ''}
                  </div>
                  <div class="text-xs text-slate-400 truncate">${esc(u.email)}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button data-edit-user="${u.id}" class="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-slate-200 min-h-[36px]">Edit</button>
                  ${
                    u.id !== state.user.id
                      ? `<button data-delete-user="${u.id}" class="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 min-h-[36px]">${icons.get('trash')}</button>`
                      : ''
                  }
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      </section>

      <!-- Audit Log -->
      <section class="glass-card rounded-3xl p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold text-white">Activity Audit Log</h2>
          <button id="btn-refresh-audit" class="text-xs text-sky-400 hover:text-sky-300 px-2 py-1">Refresh</button>
        </div>
        <input id="audit-search" type="search" value="${esc(state.auditSearch)}" placeholder="Filter by user or action..." class="input-field text-sm" />
        <div class="max-h-64 overflow-y-auto divide-y divide-white/5 text-xs">
          ${
            state.auditLogs.length === 0
              ? '<p class="text-slate-500 py-4 text-center">No activity logged yet.</p>'
              : state.auditLogs
                  .map(
                    (log) => `
                    <div class="py-2.5 flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <span class="font-semibold text-slate-200">${esc(log.user_name)}</span>
                        <span class="text-slate-400"> • ${esc(log.summary)}</span>
                      </div>
                      <span class="text-[10px] text-slate-500 shrink-0 font-mono">${esc((log.created_at || '').slice(5, 16))}</span>
                    </div>
                  `
                  )
                  .join('')
          }
        </div>
      </section>

      <!-- Account Security & Sign Out -->
      <section class="glass-card rounded-3xl p-5 space-y-4">
        ${renderChangePasswordSection()}
        <button id="btn-logout" class="btn-danger w-full">
          ${icons.get('logout')} Sign Out (${esc(state.user.email)})
        </button>
      </section>
    `;
  }

  function renderChangePasswordSection() {
    return `
      <form id="change-password-form" class="space-y-3 pt-1">
        <h3 class="text-sm font-bold text-white">Change My Password</h3>
        <input type="password" name="currentPassword" required placeholder="Current password" class="input-field text-sm" />
        <input type="password" name="newPassword" required minlength="6" placeholder="New password (min 6 chars)" class="input-field text-sm" />
        <button type="submit" class="btn-secondary w-full text-sm">Update Password</button>
      </form>
    `;
  }

  // ---- Modals ----
  function openGroupModal(zone) {
    const rooms = allRoomsList();
    const memberSet = new Set(zone.members.map((m) => m.uuid));

    const html = `
      <p class="text-xs text-slate-400">Select speakers to group with <strong class="text-white">${esc(zone.coordinatorName)}</strong>:</p>
      <div class="space-y-2">
        ${rooms
          .map((r) => {
            const checked = memberSet.has(r.uuid);
            const isLead = r.uuid === zone.coordinatorUuid;
            return `
              <label class="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10 cursor-pointer min-h-[52px]">
                <div>
                  <div class="text-sm font-semibold text-white">${esc(r.name)} ${isLead ? '<span class="text-[10px] text-sky-400 ml-1">(Lead)</span>' : ''}</div>
                  <div class="text-xs text-slate-400">${esc(r.model || 'Sonos')} • Vol ${r.volume}%</div>
                </div>
                <input type="checkbox" name="member" value="${esc(r.uuid)}" ${checked ? 'checked' : ''} ${
                  isLead ? 'disabled checked' : ''
                } class="w-5 h-5 accent-sky-400 rounded" />
              </label>
            `;
          })
          .join('')}
      </div>
      <div class="flex gap-2 pt-2">
        <button id="modal-group-all" type="button" class="btn-secondary flex-1 text-sm">Select All</button>
        <button id="modal-group-save" type="button" class="btn-primary flex-1 text-sm">Apply Group</button>
      </div>
    `;

    openModal(`Group Rooms • ${zone.coordinatorName}`, html, (root) => {
      root.querySelector('#modal-group-all').onclick = () => {
        root.querySelectorAll('input[name="member"]').forEach((cb) => {
          cb.checked = true;
        });
      };
      root.querySelector('#modal-group-save').onclick = async () => {
        const selected = Array.from(root.querySelectorAll('input[name="member"]:checked')).map(
          (cb) => cb.value
        );
        if (!selected.includes(zone.coordinatorUuid)) selected.push(zone.coordinatorUuid);
        try {
          const res = await api.group({
            coordinatorUuid: zone.coordinatorUuid,
            memberUuids: selected,
          });
          if (res.zones) state.zones = res.zones;
          closeModal();
          renderCurrentTab();
          toast('Group updated', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  async function openQueueModal(zone) {
    openModal(`Queue • ${zone.name}`, '<p class="text-sm text-slate-400 py-4 text-center">Loading queue...</p>');
    try {
      const q = await api.getQueue(zone.coordinatorUuid);
      const items = q.items || [];
      const html = `
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs text-slate-400">${items.length} track${items.length === 1 ? '' : 's'}</span>
          ${
            items.length > 0
              ? `<div class="flex items-center gap-1.5">
                  <button id="btn-save-queue" class="text-xs font-semibold text-sky-300 hover:text-sky-200 px-3 py-1.5 rounded-xl bg-sky-500/15">Save Playlist</button>
                  <button id="btn-clear-queue" class="text-xs font-semibold text-rose-300 hover:text-rose-200 px-3 py-1.5 rounded-xl bg-rose-500/15">Clear</button>
                </div>`
              : ''
          }
        </div>
        ${
          items.length === 0
            ? '<p class="text-sm text-slate-400 py-6 text-center">Queue is empty.</p>'
            : `<div class="space-y-2">
                ${items
                  .map(
                    (it) => `
                    <div class="flex items-center gap-3 p-2.5 rounded-2xl border ${
                      it.isCurrent
                        ? 'bg-sky-500/15 border-sky-400/40'
                        : 'bg-white/5 border-white/10'
                    }">
                      <button data-q-play="${it.index}" class="flex-1 flex items-center gap-3 min-w-0 text-left">
                        <img src="${esc(it.albumArtUrl || '/icons/icon.svg')}" alt="" class="w-11 h-11 rounded-xl object-cover shrink-0 bg-obsidian-950" />
                        <div class="min-w-0">
                          <div class="text-sm font-semibold ${it.isCurrent ? 'text-sky-300' : 'text-white'} truncate">${esc(it.title)}</div>
                          <div class="text-xs text-slate-400 truncate">${esc(it.artist || it.album || '')}</div>
                        </div>
                      </button>
                      <button data-q-del="${it.index}" title="Remove track" class="touch-target rounded-xl text-slate-400 hover:text-rose-300 hover:bg-rose-500/10">
                        ${icons.get('trash')}
                      </button>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      `;
      openModal(`Queue • ${zone.name}`, html, (root) => {
        const saveBtn = root.querySelector('#btn-save-queue');
        if (saveBtn) {
          saveBtn.onclick = async () => {
            const title = window.prompt('Save current queue as Sonos Playlist:');
            if (!title || !title.trim()) return;
            try {
              await api.saveQueue(zone.coordinatorUuid, title.trim());
              toast(`Saved playlist "${title.trim()}"`, 'success');
            } catch (err) {
              toast(err.message, 'error');
            }
          };
        }
        const clearBtn = root.querySelector('#btn-clear-queue');
        if (clearBtn) {
          clearBtn.onclick = async () => {
            await api.clearQueue(zone.coordinatorUuid);
            toast('Queue cleared', 'success');
            openQueueModal(zone);
          };
        }
        root.querySelectorAll('[data-q-play]').forEach((btn) => {
          btn.onclick = async () => {
            await api.playQueueIndex(zone.coordinatorUuid, Number(btn.dataset.qPlay));
            closeModal();
          };
        });
        root.querySelectorAll('[data-q-del]').forEach((btn) => {
          btn.onclick = async () => {
            await api.removeQueueItem(zone.coordinatorUuid, Number(btn.dataset.qDel));
            openQueueModal(zone);
          };
        });
      });
    } catch (err) {
      toast(err.message, 'error');
      closeModal();
    }
  }

  function openAudioModal(zone) {
    const html = `
      <div class="space-y-4">
        ${zone.members
          .map(
            (m) => `
            <div class="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-3.5">
              <div class="flex items-center justify-between">
                <div>
                  <div class="text-sm font-bold text-white">${esc(m.name)}</div>
                  <div class="text-xs text-slate-400">${esc(m.model || 'Sonos')}</div>
                </div>
                <label class="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input type="checkbox" data-eq-loudness="${esc(m.uuid)}" ${m.loudness ? 'checked' : ''} class="w-4 h-4 accent-sky-400" />
                  <span>Loudness</span>
                </label>
              </div>

              ${
                m.isSoundbar
                  ? `<div class="grid grid-cols-2 gap-2">
                      <button data-eq-night="${esc(m.uuid)}" data-val="${m.nightMode ? '1' : '0'}" class="py-2.5 px-3 rounded-xl text-xs font-semibold border min-h-[44px] ${
                        m.nightMode
                          ? 'bg-indigo-500/25 border-indigo-400/50 text-indigo-200'
                          : 'bg-white/5 border-white/10 text-slate-300'
                      }">Night Mode: ${m.nightMode ? 'ON' : 'OFF'}</button>
                      <button data-eq-speech="${esc(m.uuid)}" data-val="${m.speechEnhancement ? '1' : '0'}" class="py-2.5 px-3 rounded-xl text-xs font-semibold border min-h-[44px] ${
                        m.speechEnhancement
                          ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                          : 'bg-white/5 border-white/10 text-slate-300'
                      }">Speech: ${m.speechEnhancement ? 'ON' : 'OFF'}</button>
                    </div>`
                  : ''
              }

              <div class="space-y-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-slate-400">Bass</span>
                  <span data-bass-val="${esc(m.uuid)}" class="font-mono text-white">${m.bass > 0 ? `+${m.bass}` : m.bass}</span>
                </div>
                <input type="range" min="-10" max="10" value="${m.bass}" data-eq-bass="${esc(m.uuid)}" style="${sliderStyle(m.bass + 10, 20)}" class="sonos-slider" />

                <div class="flex items-center justify-between text-xs">
                  <span class="text-slate-400">Treble</span>
                  <span data-treble-val="${esc(m.uuid)}" class="font-mono text-white">${m.treble > 0 ? `+${m.treble}` : m.treble}</span>
                </div>
                <input type="range" min="-10" max="10" value="${m.treble}" data-eq-treble="${esc(m.uuid)}" style="${sliderStyle(m.treble + 10, 20)}" class="sonos-slider" />

                ${
                  m.hasSub
                    ? `<div class="pt-2 mt-2 border-t border-white/10 space-y-2">
                        <div class="flex items-center justify-between text-xs">
                          <label class="flex items-center gap-2 text-slate-200 cursor-pointer font-medium">
                            <input type="checkbox" data-eq-sub-en="${esc(m.uuid)}" ${m.subEnabled !== false ? 'checked' : ''} class="w-4 h-4 accent-sky-400" />
                            <span>Subwoofer Active</span>
                          </label>
                          <span data-sub-val="${esc(m.uuid)}" class="font-mono text-sky-300">${(m.subGain || 0) > 0 ? `+${m.subGain}` : (m.subGain || 0)}</span>
                        </div>
                        <input type="range" min="-15" max="15" value="${m.subGain || 0}" data-eq-sub-gain="${esc(m.uuid)}" style="${sliderStyle((m.subGain || 0) + 15, 30)}" class="sonos-slider" />
                      </div>`
                    : ''
                }
              </div>

              <!-- Speaker Hardware Toggles -->
              <div class="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">
                <label class="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input type="checkbox" data-hw-led="${esc(m.uuid)}" ${m.ledEnabled !== false ? 'checked' : ''} class="w-4 h-4 accent-sky-400" />
                  <span>Status LED</span>
                </label>
                <label class="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input type="checkbox" data-hw-lock="${esc(m.uuid)}" ${m.touchLocked ? 'checked' : ''} class="w-4 h-4 accent-amber-400" />
                  <span>Touch Lock (Kids/Guests)</span>
                </label>
              </div>
            </div>
          `
          )
          .join('')}
      </div>
    `;

    openModal(`Audio & Soundbar • ${zone.name}`, html, (root) => {
      root.querySelectorAll('[data-eq-night]').forEach((btn) => {
        btn.onclick = async () => {
          const next = btn.dataset.val !== '1';
          const res = await api.setAudioSettings(btn.dataset.eqNight, { nightMode: next });
          if (res.zones) state.zones = res.zones;
          openAudioModal(getSelectedZone());
        };
      });
      root.querySelectorAll('[data-eq-speech]').forEach((btn) => {
        btn.onclick = async () => {
          const next = btn.dataset.val !== '1';
          const res = await api.setAudioSettings(btn.dataset.eqSpeech, { speechEnhancement: next });
          if (res.zones) state.zones = res.zones;
          openAudioModal(getSelectedZone());
        };
      });
      root.querySelectorAll('[data-eq-loudness]').forEach((cb) => {
        cb.onchange = async () => {
          const res = await api.setAudioSettings(cb.dataset.eqLoudness, { loudness: cb.checked });
          if (res.zones) state.zones = res.zones;
        };
      });
      root.querySelectorAll('[data-eq-bass]').forEach((sl) => {
        sl.oninput = () => {
          const v = Number(sl.value);
          sl.style.setProperty('--slider-pct', `${((v + 10) / 20) * 100}%`);
          const lbl = root.querySelector(`[data-bass-val="${CSS.escape(sl.dataset.eqBass)}"]`);
          if (lbl) lbl.textContent = v > 0 ? `+${v}` : String(v);
        };
        sl.onchange = async () => {
          const res = await api.setAudioSettings(sl.dataset.eqBass, { bass: Number(sl.value) });
          if (res.zones) state.zones = res.zones;
        };
      });
      root.querySelectorAll('[data-eq-treble]').forEach((sl) => {
        sl.oninput = () => {
          const v = Number(sl.value);
          sl.style.setProperty('--slider-pct', `${((v + 10) / 20) * 100}%`);
          const lbl = root.querySelector(`[data-treble-val="${CSS.escape(sl.dataset.eqTreble)}"]`);
          if (lbl) lbl.textContent = v > 0 ? `+${v}` : String(v);
        };
        sl.onchange = async () => {
          const res = await api.setAudioSettings(sl.dataset.eqTreble, { treble: Number(sl.value) });
          if (res.zones) state.zones = res.zones;
        };
      });
      root.querySelectorAll('[data-eq-sub-en]').forEach((cb) => {
        cb.onchange = async () => {
          const res = await api.setAudioSettings(cb.dataset.eqSubEn, { subEnabled: cb.checked });
          if (res.zones) state.zones = res.zones;
        };
      });
      root.querySelectorAll('[data-eq-sub-gain]').forEach((sl) => {
        sl.oninput = () => {
          const v = Number(sl.value);
          sl.style.setProperty('--slider-pct', `${((v + 15) / 30) * 100}%`);
          const lbl = root.querySelector(`[data-sub-val="${CSS.escape(sl.dataset.eqSubGain)}"]`);
          if (lbl) lbl.textContent = v > 0 ? `+${v}` : String(v);
        };
        sl.onchange = async () => {
          const res = await api.setAudioSettings(sl.dataset.eqSubGain, { subGain: Number(sl.value) });
          if (res.zones) state.zones = res.zones;
        };
      });
      root.querySelectorAll('[data-hw-led]').forEach((cb) => {
        cb.onchange = async () => {
          const res = await api.setAudioSettings(cb.dataset.hwLed, { ledEnabled: cb.checked });
          if (res.zones) state.zones = res.zones;
          toast(`Status LED ${cb.checked ? 'on' : 'off'}`, 'info');
        };
      });
      root.querySelectorAll('[data-hw-lock]').forEach((cb) => {
        cb.onchange = async () => {
          const res = await api.setAudioSettings(cb.dataset.hwLock, { touchLocked: cb.checked });
          if (res.zones) state.zones = res.zones;
          toast(`Touch controls ${cb.checked ? 'locked' : 'unlocked'}`, 'info');
        };
      });
    });
  }

  function openSleepTimerModal(zone) {
    const presets = [15, 30, 45, 60, 90, 120];
    const html = `
      <p class="text-xs text-slate-400">Automatically pause <strong class="text-white">${esc(zone.name)}</strong> after a countdown:</p>
      <div class="grid grid-cols-3 gap-2.5">
        ${presets
          .map(
            (m) =>
              `<button data-sleep-min="${m}" class="btn-secondary text-sm py-3">${m >= 60 ? `${m / 60}h` : `${m} min`}</button>`
          )
          .join('')}
      </div>
      ${
        zone.sleepTimerSeconds > 0
          ? `<button data-sleep-min="0" class="btn-danger w-full text-sm">Cancel Sleep Timer (${formatSleepRemaining(zone.sleepTimerSeconds)} left)</button>`
          : ''
      }
    `;
    openModal('Sleep Timer', html, (root) => {
      root.querySelectorAll('[data-sleep-min]').forEach((btn) => {
        btn.onclick = async () => {
          const mins = Number(btn.dataset.sleepMin);
          try {
            const res = await api.setSleepTimer(zone.coordinatorUuid, mins);
            if (res.zones) state.zones = res.zones;
            closeModal();
            renderCurrentTab();
            toast(mins > 0 ? `Sleep timer set for ${mins} min` : 'Sleep timer cancelled', 'success');
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      });
    });
  }

  function openCustomStreamModal() {
    const zone = getSelectedZone();
    const html = `
      <form id="stream-form" class="space-y-3.5">
        <div>
          <label class="block text-xs text-slate-400 mb-1">Station Title</label>
          <input name="title" placeholder="e.g. SomaFM Groove Salad" class="input-field" required />
        </div>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Stream URL (HTTP / HTTPS MP3/AAC/PLS)</label>
          <input name="url" type="url" placeholder="https://ice1.somafm.com/groovesalad-128-mp3" class="input-field" required />
        </div>
        <div class="space-y-1.5">
          <div class="text-[11px] text-slate-400">Quick examples:</div>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" data-sample-title="SomaFM Groove Salad" data-sample-url="https://ice1.somafm.com/groovesalad-128-mp3" class="text-xs px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-300">Groove Salad</button>
            <button type="button" data-sample-title="SomaFM Lush" data-sample-url="https://ice1.somafm.com/lush-128-mp3" class="text-xs px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-300">SomaFM Lush</button>
          </div>
        </div>
        <button type="submit" class="btn-primary w-full">Play on ${esc(zone ? zone.name : 'Speaker')}</button>
      </form>
    `;

    openModal('Play Custom Stream URL', html, (root) => {
      const form = root.querySelector('#stream-form');
      root.querySelectorAll('[data-sample-url]').forEach((btn) => {
        btn.onclick = () => {
          form.title.value = btn.dataset.sampleTitle;
          form.url.value = btn.dataset.sampleUrl;
        };
      });
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!zone) return toast('No active speaker found', 'error');
        try {
          const res = await api.playStream(zone.coordinatorUuid, form.url.value, form.title.value);
          if (res.zones) state.zones = res.zones;
          closeModal();
          state.activeTab = 'now-playing';
          renderCurrentTab();
          toast(`Playing ${form.title.value}`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  function openCaptureSceneModal() {
    const allMedia = [...state.favorites, ...state.playlists];
    const html = `
      <form id="scene-form" class="space-y-3.5">
        <p class="text-xs text-slate-400">Snapshots your current speaker grouping and individual room volumes into a 1-tap scene.</p>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Scene Name</label>
          <input name="name" placeholder="e.g. Friday Dinner Service" class="input-field" required maxlength="60" />
        </div>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Optional Favorite / Playlist to Start</label>
          <select name="mediaIndex" class="input-field">
            <option value="">Keep current music (grouping &amp; volumes only)</option>
            ${allMedia
              .map((m, idx) => `<option value="${idx}">${esc(m.title)} (${esc(m.source)})</option>`)
              .join('')}
          </select>
        </div>
        <button type="submit" class="btn-primary w-full">Save Scene</button>
      </form>
    `;

    openModal('Capture Current Scene', html, (root) => {
      root.querySelector('#scene-form').onsubmit = async (e) => {
        e.preventDefault();
        const form = e.target;
        const idx = form.mediaIndex.value;
        const picked = idx !== '' ? allMedia[Number(idx)] : null;
        try {
          await api.captureScene({
            name: form.name.value,
            favorite_uri: picked ? picked.uri : null,
            favorite_metadata: picked ? picked.metadata : null,
            favorite_title: picked ? picked.title : null,
          });
          const res = await api.getScenes();
          state.scenes = res.scenes || [];
          closeModal();
          renderCurrentTab();
          toast('Scene saved!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  function openScheduleModal(existing = null) {
    const rooms = allRoomsList();
    const media = [...state.favorites, ...state.playlists];
    const selectedDays = existing
      ? String(existing.days).split(',')
      : ['mon', 'tue', 'wed', 'thu', 'fri'];

    const html = `
      <form id="schedule-form" class="space-y-3.5">
        <div>
          <label class="block text-xs text-slate-400 mb-1">Schedule Name</label>
          <input name="name" value="${esc(existing ? existing.name : '')}" placeholder="e.g. Opening Chill Music" class="input-field" required />
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Time (${esc(state.app.timezone)})</label>
            <input name="time_hhmm" type="time" value="${esc(existing ? existing.time_hhmm : '09:00')}" class="input-field" required />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Action</label>
            <select name="action" id="sched-action" class="input-field">
              <option value="play_favorite" ${existing?.action === 'play_favorite' ? 'selected' : ''}>Play Favorite</option>
              <option value="set_volume" ${existing?.action === 'set_volume' ? 'selected' : ''}>Set Volume</option>
              <option value="pause_all" ${existing?.action === 'pause_all' ? 'selected' : ''}>Pause All</option>
            </select>
          </div>
        </div>

        <div>
          <label class="block text-xs text-slate-400 mb-1.5">Days of Week</label>
          <div class="grid grid-cols-7 gap-1.5">
            ${DAYS_ORDER.map(
              (d) => `
              <label class="cursor-pointer">
                <input type="checkbox" name="days" value="${d}" ${selectedDays.includes(d) ? 'checked' : ''} class="peer hidden" />
                <span class="block text-center py-2.5 rounded-xl text-xs font-semibold bg-white/8 text-slate-400 peer-checked:bg-sky-500 peer-checked:text-slate-950 transition">${DAY_LABELS[d]}</span>
              </label>
            `
            ).join('')}
          </div>
        </div>

        <div id="sched-target-wrap" class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Target</label>
            <select name="target_type" id="sched-target-type" class="input-field">
              <option value="all" ${!existing || existing.target_type === 'all' ? 'selected' : ''}>All Rooms</option>
              <option value="room" ${existing?.target_type === 'room' ? 'selected' : ''}>Specific Room</option>
            </select>
          </div>
          <div id="sched-room-wrap">
            <label class="block text-xs text-slate-400 mb-1">Room</label>
            <select name="target_room_uuid" class="input-field">
              ${rooms
                .map(
                  (r) =>
                    `<option value="${esc(r.uuid)}" ${
                      existing?.target_room_uuid === r.uuid ? 'selected' : ''
                    }>${esc(r.name)}</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <div id="sched-fav-wrap">
          <label class="block text-xs text-slate-400 mb-1">Favorite / Playlist</label>
          <select name="favorite_uri" class="input-field">
            <option value="">Select a favorite...</option>
            ${media
              .map(
                (m) =>
                  `<option value="${esc(m.uri)}" data-id="${esc(m.id)}" data-title="${esc(m.title)}" data-meta="${esc(m.metadata || '')}" ${
                    existing?.favorite_uri === m.uri || existing?.favorite_title === m.title
                      ? 'selected'
                      : ''
                  }>${esc(m.title)} (${esc(m.source)})</option>`
              )
              .join('')}
          </select>
        </div>

        <div id="sched-vol-wrap">
          <label class="block text-xs text-slate-400 mb-1">Target Volume (0–100, optional for Play)</label>
          <input name="volume" type="number" min="0" max="100" value="${
            existing && existing.volume !== null && existing.volume !== undefined ? existing.volume : ''
          }" placeholder="e.g. 35" class="input-field" />
        </div>

        <label id="sched-group-wrap" class="flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer py-1">
          <input type="checkbox" name="group_all" ${existing?.group_all ? 'checked' : ''} class="w-4 h-4 accent-sky-400" />
          <span>Auto-group all rooms before playing</span>
        </label>

        <button type="submit" class="btn-primary w-full">${existing ? 'Save Changes' : 'Create Schedule'}</button>
      </form>
    `;

    openModal(existing ? 'Edit Schedule' : 'New Schedule', html, (root) => {
      const actionSel = root.querySelector('#sched-action');
      const targetSel = root.querySelector('#sched-target-type');
      const syncVisibility = () => {
        const act = actionSel.value;
        root.querySelector('#sched-target-wrap').classList.toggle('hidden', act === 'pause_all');
        root.querySelector('#sched-room-wrap').classList.toggle('hidden', targetSel.value !== 'room');
        root.querySelector('#sched-fav-wrap').classList.toggle('hidden', act !== 'play_favorite');
        root.querySelector('#sched-group-wrap').classList.toggle('hidden', act !== 'play_favorite');
        root.querySelector('#sched-vol-wrap').classList.toggle('hidden', act === 'pause_all');
      };
      actionSel.onchange = syncVisibility;
      targetSel.onchange = syncVisibility;
      syncVisibility();

      root.querySelector('#schedule-form').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        const days = Array.from(f.querySelectorAll('input[name="days"]:checked')).map((c) => c.value);
        const favOpt = f.favorite_uri.selectedOptions[0];

        const payload = {
          name: f.name.value,
          time_hhmm: f.time_hhmm.value,
          days: days.join(','),
          action: f.action.value,
          target_type: f.action.value === 'pause_all' ? 'all' : f.target_type.value,
          target_room_uuid:
            f.target_type.value === 'room' ? f.target_room_uuid.value : null,
          favorite_uri: f.action.value === 'play_favorite' ? f.favorite_uri.value : null,
          favorite_id:
            f.action.value === 'play_favorite' && favOpt ? favOpt.dataset.id || null : null,
          favorite_title:
            f.action.value === 'play_favorite' && favOpt ? favOpt.dataset.title || null : null,
          favorite_metadata:
            f.action.value === 'play_favorite' && favOpt ? favOpt.dataset.meta || null : null,
          volume: f.volume.value !== '' ? Number(f.volume.value) : null,
          group_all: Boolean(f.group_all.checked),
          enabled: existing ? existing.enabled : true,
        };

        try {
          if (existing) {
            await api.updateSchedule(existing.id, payload);
            toast('Schedule updated', 'success');
          } else {
            await api.createSchedule(payload);
            toast('Schedule created', 'success');
          }
          const res = await api.getSchedules();
          state.schedules = res.schedules || [];
          closeModal();
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  function openUserModal(existing = null) {
    const html = `
      <form id="user-form" class="space-y-3.5">
        <div>
          <label class="block text-xs text-slate-400 mb-1">Display Name</label>
          <input name="name" value="${esc(existing ? existing.name : '')}" required placeholder="e.g. Bar Staff" class="input-field" />
        </div>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Email</label>
          <input name="email" type="email" value="${esc(existing ? existing.email : '')}" required placeholder="staff@example.com" class="input-field" />
        </div>
        <div>
          <label class="block text-xs text-slate-400 mb-1">${existing ? 'New Password (leave blank to keep)' : 'Password (min 6 chars)'}</label>
          <input name="password" type="password" ${existing ? '' : 'required minlength="6"'} placeholder="••••••" class="input-field" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Role</label>
            <select name="role" class="input-field">
              <option value="controller" ${!existing || existing.role === 'controller' ? 'selected' : ''}>Controller (Volume Capped)</option>
              <option value="admin" ${existing?.role === 'admin' ? 'selected' : ''}>Admin (Full Access)</option>
            </select>
          </div>
          ${
            existing
              ? `<div class="flex items-end pb-2">
                  <label class="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
                    <input type="checkbox" name="is_active" ${existing.is_active ? 'checked' : ''} class="w-4 h-4 accent-sky-400" />
                    <span>Account Active</span>
                  </label>
                </div>`
              : ''
          }
        </div>
        <button type="submit" class="btn-primary w-full">${existing ? 'Save User' : 'Create User'}</button>
      </form>
    `;

    openModal(existing ? `Edit User • ${existing.name}` : 'Add Staff / Admin User', html, (root) => {
      root.querySelector('#user-form').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          if (existing) {
            const payload = {
              name: f.name.value,
              email: f.email.value,
              role: f.role.value,
              is_active: f.is_active ? f.is_active.checked : true,
            };
            if (f.password.value) payload.password = f.password.value;
            await api.updateUser(existing.id, payload);
            toast('User updated', 'success');
          } else {
            await api.createUser({
              name: f.name.value,
              email: f.email.value,
              password: f.password.value,
              role: f.role.value,
            });
            toast('User created', 'success');
          }
          const res = await api.getUsers();
          state.users = res.users || [];
          closeModal();
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  // ---- Event Binding per Tab ----
  function bindNowPlayingEvents(container) {
    const emptyRescan = container.querySelector('#btn-empty-rescan');
    if (emptyRescan) {
      emptyRescan.onclick = async () => {
        const res = await api.rescan();
        state.zones = res.zones || [];
        renderCurrentTab();
      };
    }

    container.querySelectorAll('[data-select-zone]').forEach((btn) => {
      btn.onclick = () => {
        selectZone(btn.dataset.selectZone);
        renderCurrentTab();
      };
    });

    const zone = getSelectedZone();
    if (!zone) return;

    const runTransport = async (action) => {
      try {
        const res = await api.transport(zone.coordinatorUuid, action);
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    const playPause = container.querySelector('#btn-play-pause');
    if (playPause) playPause.onclick = () => runTransport('toggle');

    const prevBtn = container.querySelector('#btn-prev');
    if (prevBtn) prevBtn.onclick = () => runTransport('previous');

    const nextBtn = container.querySelector('#btn-next');
    if (nextBtn) nextBtn.onclick = () => runTransport('next');

    const shuffleBtn = container.querySelector('#btn-shuffle');
    if (shuffleBtn) {
      shuffleBtn.onclick = async () => {
        try {
          const res = await api.setPlayMode(zone.coordinatorUuid, {
            shuffle: !zone.playMode.shuffle,
          });
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const repeatBtn = container.querySelector('#btn-repeat');
    if (repeatBtn) {
      repeatBtn.onclick = async () => {
        try {
          const order = ['off', 'all', 'one'];
          const next = order[(order.indexOf(zone.playMode.repeat) + 1) % order.length];
          const res = await api.setPlayMode(zone.coordinatorUuid, { repeat: next });
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const crossfadeBtn = container.querySelector('#btn-crossfade');
    if (crossfadeBtn) {
      crossfadeBtn.onclick = async () => {
        try {
          const res = await api.setPlayMode(zone.coordinatorUuid, {
            crossfade: !zone.playMode.crossfade,
          });
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const seekSlider = container.querySelector('#np-seek');
    if (seekSlider) {
      seekSlider.onpointerdown = () => (state.draggingSlider = true);
      seekSlider.oninput = () => {
        const v = Number(seekSlider.value);
        const max = Number(seekSlider.max) || 1;
        seekSlider.style.setProperty('--slider-pct', `${Math.round((v / max) * 100)}%`);
        const posEl = container.querySelector('#np-pos');
        if (posEl) posEl.textContent = formatTime(v);
      };
      seekSlider.onchange = async () => {
        state.draggingSlider = false;
        try {
          await api.seek(zone.coordinatorUuid, Number(seekSlider.value));
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const volSlider = container.querySelector('#np-group-vol');
    if (volSlider) {
      volSlider.onpointerdown = () => (state.draggingSlider = true);
      volSlider.onpointerup = () => (state.draggingSlider = false);
      volSlider.oninput = () => {
        const v = Number(volSlider.value);
        const max = Number(volSlider.max) || 100;
        volSlider.style.setProperty('--slider-pct', `${Math.round((v / max) * 100)}%`);
        const lbl = container.querySelector('#np-vol-label');
        if (lbl) lbl.textContent = `${v}%`;
        sendVolumeDebounced(`grp-${zone.coordinatorUuid}`, zone.coordinatorUuid, {
          volume: v,
          scope: zone.members.length > 1 ? 'group' : 'room',
        });
      };
      volSlider.onchange = () => {
        state.draggingSlider = false;
      };
    }

    const muteBtn = container.querySelector('#btn-np-mute');
    if (muteBtn) {
      muteBtn.onclick = async () => {
        const res = await api.setVolume(zone.coordinatorUuid, {
          mute: !zone.muted,
          scope: zone.members.length > 1 ? 'group' : 'room',
        });
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
      };
    }

    const toggleMembersBtn = container.querySelector('#btn-toggle-np-members');
    if (toggleMembersBtn) {
      toggleMembersBtn.onclick = () => {
        state.showNowPlayingMembers = !state.showNowPlayingMembers;
        renderCurrentTab();
      };
    }

    const groupModalBtn = container.querySelector('#btn-np-group-modal');
    if (groupModalBtn) groupModalBtn.onclick = () => openGroupModal(zone);

    const queueBtn = container.querySelector('#btn-queue');
    if (queueBtn) queueBtn.onclick = () => openQueueModal(zone);

    const eqBtn = container.querySelector('#btn-audio-eq');
    if (eqBtn) eqBtn.onclick = () => openAudioModal(zone);

    const sleepBtn = container.querySelector('#btn-sleep');
    if (sleepBtn) sleepBtn.onclick = () => openSleepTimerModal(zone);
    const sleepBadge = container.querySelector('#btn-sleep-badge');
    if (sleepBadge) sleepBadge.onclick = () => openSleepTimerModal(zone);

    const transferBtn = container.querySelector('#btn-np-transfer');
    if (transferBtn) {
      transferBtn.onclick = () => window.SonosBrowse.openTransferModal(zone, state, getBrowseHelpers());
    }
    const tvBtn = container.querySelector('#btn-np-tv');
    if (tvBtn) {
      tvBtn.onclick = async () => {
        try {
          const res = await api.switchSource(zone.coordinatorUuid, 'tv');
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
          toast('Switched to TV Audio', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
    const lineInBtn = container.querySelector('#btn-np-linein');
    if (lineInBtn) {
      lineInBtn.onclick = async () => {
        try {
          const res = await api.switchSource(zone.coordinatorUuid, 'line_in');
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
          toast('Switched to Line-In', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    bindRoomVolumeRows(container);
  }

  function bindRoomVolumeRows(container) {
    container.querySelectorAll('[data-room-vol]').forEach((sl) => {
      sl.onpointerdown = () => (state.draggingSlider = true);
      sl.onpointerup = () => (state.draggingSlider = false);
      sl.oninput = () => {
        const uuid = sl.dataset.roomVol;
        const v = Number(sl.value);
        const max = Number(sl.max) || 100;
        sl.style.setProperty('--slider-pct', `${Math.round((v / max) * 100)}%`);
        const lbl = container.querySelector(`[data-room-vol-label="${CSS.escape(uuid)}"]`);
        if (lbl) lbl.textContent = `${v}%`;
        sendVolumeDebounced(`room-${uuid}`, uuid, { volume: v, scope: 'room' });
      };
      sl.onchange = () => {
        state.draggingSlider = false;
      };
    });

    container.querySelectorAll('[data-room-mute]').forEach((btn) => {
      btn.onclick = async () => {
        const uuid = btn.dataset.roomMute;
        const nextMuted = btn.dataset.muted !== '1';
        const res = await api.setVolume(uuid, { mute: nextMuted, scope: 'room' });
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
      };
    });
  }

  function bindRoomsEvents(container) {
    const groupAll = container.querySelector('#btn-group-all');
    if (groupAll) {
      groupAll.onclick = async () => {
        const z = getSelectedZone();
        const res = await api.group({
          action: 'group_all',
          coordinatorUuid: z ? z.coordinatorUuid : undefined,
        });
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
        toast('Party Mode: All rooms grouped!', 'success');
      };
    }

    const ungroupAll = container.querySelector('#btn-ungroup-all');
    if (ungroupAll) {
      ungroupAll.onclick = async () => {
        const res = await api.group({ action: 'ungroup_all' });
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
        toast('All rooms ungrouped', 'info');
      };
    }

    const pauseAll = container.querySelector('#btn-rooms-pause-all');
    if (pauseAll) {
      pauseAll.onclick = async () => {
        const res = await api.pauseAll();
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
        const skipped = res.skippedTvRooms || [];
        toast(
          skipped.length > 0
            ? `Paused music (kept TV audio on ${skipped.join(', ')})`
            : 'Paused all music speakers',
          'info'
        );
      };
    }

    const rescan = container.querySelector('#btn-rescan');
    if (rescan) {
      rescan.onclick = async () => {
        toast('Scanning network for Sonos speakers...', 'info');
        const res = await api.rescan();
        state.zones = res.zones || [];
        renderCurrentTab();
        toast(`Found ${res.speakerCount} speaker(s)`, 'success');
      };
    }

    const captureBtn = container.querySelector('#btn-capture-scene');
    if (captureBtn) captureBtn.onclick = openCaptureSceneModal;

    container.querySelectorAll('[data-activate-scene]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          const res = await api.activateScene(btn.dataset.activateScene);
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
          toast('Scene activated', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    container.querySelectorAll('[data-delete-scene]').forEach((btn) => {
      btn.onclick = async () => {
        await api.deleteScene(btn.dataset.deleteScene);
        state.scenes = state.scenes.filter((s) => String(s.id) !== btn.dataset.deleteScene);
        renderCurrentTab();
      };
    });

    container.querySelectorAll('[data-open-zone]').forEach((el) => {
      el.onclick = () => {
        selectZone(el.dataset.openZone);
        switchTab('now-playing');
      };
    });

    container.querySelectorAll('[data-zone-toggle]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          const res = await api.transport(btn.dataset.zoneToggle, 'toggle');
          if (res.zones) state.zones = res.zones;
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    container.querySelectorAll('[data-zone-group]').forEach((btn) => {
      btn.onclick = () => {
        const zone = state.zones.find((z) => z.coordinatorUuid === btn.dataset.zoneGroup);
        if (zone) openGroupModal(zone);
      };
    });

    container.querySelectorAll('[data-expand-zone]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.expandZone;
        if (state.expandedZones.has(id)) state.expandedZones.delete(id);
        else state.expandedZones.add(id);
        renderCurrentTab();
      };
    });

    container.querySelectorAll('[data-zone-mute]').forEach((btn) => {
      btn.onclick = async () => {
        const uuid = btn.dataset.zoneMute;
        const zone = state.zones.find((z) => z.coordinatorUuid === uuid);
        const nextMuted = btn.dataset.muted !== '1';
        const res = await api.setVolume(uuid, {
          mute: nextMuted,
          scope: zone && zone.members.length > 1 ? 'group' : 'room',
        });
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
      };
    });

    container.querySelectorAll('[data-zone-vol]').forEach((sl) => {
      sl.onpointerdown = () => (state.draggingSlider = true);
      sl.onpointerup = () => (state.draggingSlider = false);
      sl.oninput = () => {
        const uuid = sl.dataset.zoneVol;
        const zone = state.zones.find((z) => z.coordinatorUuid === uuid);
        const v = Number(sl.value);
        const max = Number(sl.max) || 100;
        sl.style.setProperty('--slider-pct', `${Math.round((v / max) * 100)}%`);
        const lbl = container.querySelector(`[data-zone-vol-label="${CSS.escape(uuid)}"]`);
        if (lbl) lbl.textContent = `${v}%`;
        sendVolumeDebounced(`grp-${uuid}`, uuid, {
          volume: v,
          scope: zone && zone.members.length > 1 ? 'group' : 'room',
        });
      };
      sl.onchange = () => {
        state.draggingSlider = false;
      };
    });

    bindRoomVolumeRows(container);
  }

  function bindFavoritesEvents(container) {
    const searchInput = container.querySelector('#fav-search');
    if (searchInput) {
      searchInput.oninput = () => {
        state.favSearch = searchInput.value;
        const caret = searchInput.selectionStart;
        renderCurrentTab();
        const nextEl = document.getElementById('fav-search');
        if (nextEl) {
          nextEl.focus();
          nextEl.setSelectionRange(caret, caret);
        }
      };
    }

    container.querySelectorAll('[data-fav-filter]').forEach((btn) => {
      btn.onclick = () => {
        state.favFilter = btn.dataset.favFilter;
        renderCurrentTab();
      };
    });

    const streamBtn = container.querySelector('#btn-custom-stream');
    if (streamBtn) streamBtn.onclick = openCustomStreamModal;

    // Recompute visible list to match index
    const q = state.favSearch.trim().toLowerCase();
    const favItems = state.favorites.map((f) => ({ ...f, kind: 'favorite' }));
    const plItems = state.playlists.map((p) => ({ ...p, kind: 'playlist' }));
    const recentItems = state.recentlyPlayed.map((r) => ({
      id: `recent-${r.id}`,
      title: r.title,
      source: r.source || 'Recent',
      uri: r.uri,
      metadata: r.metadata || '',
      albumArtUrl: r.album_art_url || null,
    }));
    let combined =
      state.favFilter === 'favorites'
        ? favItems
        : state.favFilter === 'playlists'
          ? plItems
          : state.favFilter === 'recent'
            ? recentItems
            : [...favItems, ...plItems];
    if (q) {
      combined = combined.filter(
        (item) =>
          (item.title || '').toLowerCase().includes(q) ||
          (item.description || '').toLowerCase().includes(q) ||
          (item.source || '').toLowerCase().includes(q)
      );
    }

    container.querySelectorAll('[data-play-fav-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = combined[Number(btn.dataset.playFavIdx)];
        const zone = getSelectedZone();
        if (!zone || !item) return toast('No speaker available', 'error');
        try {
          const res = await api.playFavorite(zone.coordinatorUuid, {
            uri: item.uri,
            metadata: item.metadata || '',
            title: item.title,
            source: item.source || 'Sonos',
            albumArtUrl: item.albumArtUrl || null,
          });
          if (res.zones) state.zones = res.zones;
          toast(`Playing "${item.title}" on ${zone.name}`, 'success');
          api.getRecentlyPlayed().then((r) => (state.recentlyPlayed = r.items || [])).catch(() => {});
          switchTab('now-playing');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  function bindSchedulesEvents(container) {
    const addBtn = container.querySelector('#btn-add-schedule');
    if (addBtn) addBtn.onclick = () => openScheduleModal(null);

    container.querySelectorAll('[data-toggle-schedule]').forEach((btn) => {
      btn.onclick = async () => {
        const sched = state.schedules.find((s) => String(s.id) === btn.dataset.toggleSchedule);
        if (!sched) return;
        const res = await api.updateSchedule(sched.id, { enabled: !sched.enabled });
        if (res.schedule) {
          state.schedules = state.schedules.map((s) => (s.id === sched.id ? res.schedule : s));
          renderCurrentTab();
        }
      };
    });

    container.querySelectorAll('[data-run-schedule]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          const res = await api.runSchedule(btn.dataset.runSchedule);
          if (res.schedule) {
            state.schedules = state.schedules.map((s) =>
              s.id === res.schedule.id ? res.schedule : s
            );
          }
          toast('Schedule executed!', 'success');
          renderCurrentTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    container.querySelectorAll('[data-edit-schedule]').forEach((btn) => {
      btn.onclick = () => {
        const sched = state.schedules.find((s) => String(s.id) === btn.dataset.editSchedule);
        if (sched) openScheduleModal(sched);
      };
    });

    container.querySelectorAll('[data-delete-schedule]').forEach((btn) => {
      btn.onclick = async () => {
        await api.deleteSchedule(btn.dataset.deleteSchedule);
        state.schedules = state.schedules.filter((s) => String(s.id) !== btn.dataset.deleteSchedule);
        renderCurrentTab();
        toast('Schedule deleted', 'info');
      };
    });

    window.SonosBrowse.bindAlarmsEvents(container, state, getBrowseHelpers());
  }

  function bindSettingsEvents(container) {
    const logoutBtn = container.querySelector('#btn-logout');
    if (logoutBtn) {
      logoutBtn.onclick = async () => {
        try {
          await api.logout();
        } finally {
          showLogin();
        }
      };
    }

    const pwdForm = container.querySelector('#change-password-form');
    if (pwdForm) {
      pwdForm.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api.changePassword(pwdForm.currentPassword.value, pwdForm.newPassword.value);
          pwdForm.reset();
          toast('Password updated!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    if (!isAdmin()) return;

    const settingsForm = container.querySelector('#settings-form');
    if (settingsForm) {
      settingsForm.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api.updateSettings({
            app_title: settingsForm.app_title.value,
            timezone: settingsForm.timezone.value,
            manual_speaker_ips: settingsForm.manual_speaker_ips.value,
            default_room_id: settingsForm.default_room_id.value,
          });
          state.settings = res.settings;
          state.app.title = res.settings.app_title;
          state.app.timezone = res.settings.timezone;
          state.app.defaultRoomId = res.settings.default_room_id;
          document.getElementById('header-title').textContent = state.app.title;
          document.title = state.app.title;
          toast('Settings saved!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const rescanBtn = container.querySelector('#btn-settings-rescan');
    if (rescanBtn) {
      rescanBtn.onclick = async () => {
        toast('Rescanning network...', 'info');
        const res = await api.rescan();
        state.zones = res.zones || [];
        renderCurrentTab();
        toast(`Found ${res.speakerCount} speaker(s)`, 'success');
      };
    }

    container.querySelectorAll('[data-policy-cap]').forEach((sl) => {
      sl.oninput = () => {
        const uuid = sl.dataset.policyCap;
        const val = Number(sl.value);
        sl.style.setProperty('--slider-pct', `${val}%`);
        const lbl = container.querySelector(`[data-policy-cap-label="${CSS.escape(uuid)}"]`);
        if (lbl) lbl.textContent = `${val}%`;
      };
      sl.onchange = async () => {
        const uuid = sl.dataset.policyCap;
        const res = await api.updateRoomPolicy(uuid, {
          room_name: sl.dataset.roomName,
          max_volume: Number(sl.value),
        });
        state.roomPolicies[uuid] = res.policy;
        toast(`Saved max volume (${res.policy.max_volume}%) for ${sl.dataset.roomName}`, 'success');
      };
    });

    container.querySelectorAll('[data-policy-hidden]').forEach((cb) => {
      cb.onchange = async () => {
        const uuid = cb.dataset.policyHidden;
        const res = await api.updateRoomPolicy(uuid, {
          room_name: cb.dataset.roomName,
          hidden: cb.checked,
        });
        state.roomPolicies[uuid] = res.policy;
        toast('Updated room visibility', 'success');
      };
    });

    const addUserBtn = container.querySelector('#btn-add-user');
    if (addUserBtn) addUserBtn.onclick = () => openUserModal(null);

    const ytCookiesForm = container.querySelector('#yt-cookies-form');
    if (ytCookiesForm) {
      ytCookiesForm.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api.saveYoutubeCookies(ytCookiesForm.cookies.value);
          state.ytCookiesConfigured = true;
          ytCookiesForm.reset();
          renderCurrentTab();
          toast('YouTube Premium cookies saved!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const delYtBtn = container.querySelector('#btn-del-yt-cookies');
    if (delYtBtn) {
      delYtBtn.onclick = async () => {
        await api.deleteYoutubeCookies();
        state.ytCookiesConfigured = false;
        renderCurrentTab();
        toast('YouTube cookies removed', 'info');
      };
    }

    container.querySelectorAll('[data-edit-user]').forEach((btn) => {
      btn.onclick = () => {
        const u = state.users.find((x) => String(x.id) === btn.dataset.editUser);
        if (u) openUserModal(u);
      };
    });

    container.querySelectorAll('[data-delete-user]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api.deleteUser(btn.dataset.deleteUser);
          state.users = state.users.filter((x) => String(x.id) !== btn.dataset.deleteUser);
          renderCurrentTab();
          toast('User deleted', 'info');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    const refreshAudit = container.querySelector('#btn-refresh-audit');
    if (refreshAudit) {
      refreshAudit.onclick = async () => {
        const res = await api.getAuditLogs(state.auditSearch);
        state.auditLogs = res.logs || [];
        renderCurrentTab();
      };
    }

    const auditSearch = container.querySelector('#audit-search');
    if (auditSearch) {
      auditSearch.onkeydown = async (e) => {
        if (e.key === 'Enter') {
          state.auditSearch = auditSearch.value;
          const res = await api.getAuditLogs(state.auditSearch);
          state.auditLogs = res.logs || [];
          renderCurrentTab();
        }
      };
    }
  }

  function getBrowseHelpers() {
    return {
      esc,
      formatTime,
      toast,
      isAdmin,
      getSelectedZone,
      selectZone,
      allRoomsList,
      openModal,
      closeModal,
      openCustomStreamModal,
      renderCurrentTab,
      switchTab,
    };
  }

  // ---- Navigation & Rendering ----
  function renderCurrentTab() {
    if (!state.user) return;
    const main = document.getElementById('main-content');
    if (!main) return;

    if (state.activeTab === 'now-playing') {
      main.innerHTML = renderNowPlaying();
      bindNowPlayingEvents(main);
    } else if (state.activeTab === 'rooms') {
      main.innerHTML = renderRooms();
      bindRoomsEvents(main);
    } else if (state.activeTab === 'favorites') {
      main.innerHTML = window.SonosBrowse.renderBrowse(state, getBrowseHelpers());
      window.SonosBrowse.bindBrowseEvents(main, state, getBrowseHelpers());
    } else if (state.activeTab === 'schedules') {
      main.innerHTML = renderSchedules();
      bindSchedulesEvents(main);
    } else if (state.activeTab === 'settings') {
      main.innerHTML = renderSettings();
      bindSettingsEvents(main);
    }

    renderMiniPlayer();
    updateMediaSession();
  }

  async function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle('text-sky-400', active);
      btn.classList.toggle('bg-sky-500/10', active);
      btn.classList.toggle('text-slate-400', !active);
    });

    renderCurrentTab();

    // Refresh tab-specific data lazily
    try {
      if (tab === 'favorites') {
        const [fRes, pRes, rRes, bRes, ytmRes] = await Promise.all([
          api.getFavorites(),
          api.getPlaylists(),
          api.getRecentlyPlayed(),
          api.getBookmarks(),
          api.getYtmStatus().catch(() => ({ linked: false })),
        ]);
        state.favorites = fRes.favorites || [];
        state.playlists = pRes.playlists || [];
        state.recentlyPlayed = rRes.items || [];
        state.bookmarks = bRes.bookmarks || [];
        state.ytmLinked = Boolean(ytmRes && ytmRes.linked);
        if (state.activeTab === 'favorites') renderCurrentTab();
      } else if (tab === 'rooms') {
        const scRes = await api.getScenes();
        state.scenes = scRes.scenes || [];
        if (state.activeTab === 'rooms') renderCurrentTab();
      } else if (tab === 'schedules') {
        const [sRes, fRes, pRes, aRes] = await Promise.all([
          api.getSchedules(),
          api.getFavorites(),
          api.getPlaylists(),
          api.getAlarms(),
        ]);
        state.schedules = sRes.schedules || [];
        state.favorites = fRes.favorites || [];
        state.playlists = pRes.playlists || [];
        state.alarms = aRes.alarms || [];
        if (state.activeTab === 'schedules') renderCurrentTab();
      } else if (tab === 'settings' && isAdmin()) {
        const [setRes, uRes, aRes, ytRes] = await Promise.all([
          api.getSettings(),
          api.getUsers(),
          api.getAuditLogs(state.auditSearch),
          api.getYoutubeCookiesStatus().catch(() => ({ configured: false })),
        ]);
        state.settings = setRes.settings;
        state.roomPolicies = setRes.roomPolicies || {};
        state.users = uRes.users || [];
        state.auditLogs = aRes.logs || [];
        state.ytCookiesConfigured = Boolean(ytRes && ytRes.configured);
        if (state.activeTab === 'settings') renderCurrentTab();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ---- Local Smooth Progress Ticker ----
  function startProgressTicker() {
    if (state.progressTimer) clearInterval(state.progressTimer);
    state.progressTimer = setInterval(() => {
      if (state.draggingSlider) return;
      for (const z of state.zones) {
        if (z.isPlaying && z.track && z.track.durationSeconds > 0) {
          z.track.positionSeconds = Math.min(
            z.track.durationSeconds,
            (z.track.positionSeconds || 0) + 1
          );
        }
      }
      if (state.activeTab === 'now-playing') {
        const z = getSelectedZone();
        if (z && z.track && z.track.durationSeconds > 0) {
          const seekEl = document.getElementById('np-seek');
          const posEl = document.getElementById('np-pos');
          if (seekEl && posEl) {
            seekEl.value = String(z.track.positionSeconds);
            seekEl.style.setProperty(
              '--slider-pct',
              `${Math.round((z.track.positionSeconds / z.track.durationSeconds) * 100)}%`
            );
            posEl.textContent = formatTime(z.track.positionSeconds);
          }
        }
      }
    }, 1000);
  }

  // ---- SSE Live Sync ----
  function setSseIndicator(status) {
    const dot = document.getElementById('sse-dot');
    const lbl = document.getElementById('sse-label');
    if (!dot || !lbl) return;
    if (status === 'connected') {
      dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      lbl.textContent = 'Live';
    } else if (status === 'reconnecting') {
      dot.className = 'w-2 h-2 rounded-full bg-amber-400 animate-pulse';
      lbl.textContent = 'Reconnecting…';
    } else {
      dot.className = 'w-2 h-2 rounded-full bg-sky-400 animate-pulse';
      lbl.textContent = 'Connecting…';
    }
  }

  function startLiveEvents() {
    if (state.liveClient) state.liveClient.stop();
    state.liveClient = new api.LiveEventClient({
      onStatus: setSseIndicator,
      onState: (data) => {
        if (data && Array.isArray(data.zones)) {
          state.zones = data.zones;
          if (!state.draggingSlider && !state.modalOpen) {
            if (state.activeTab === 'now-playing' || state.activeTab === 'rooms') {
              renderCurrentTab();
            } else {
              renderMiniPlayer();
            }
          }
        }
      },
      onSchedules: async () => {
        if (state.activeTab === 'schedules') {
          const res = await api.getSchedules();
          state.schedules = res.schedules || [];
          renderCurrentTab();
        }
      },
      onScenes: async () => {
        if (state.activeTab === 'rooms') {
          const res = await api.getScenes();
          state.scenes = res.scenes || [];
          renderCurrentTab();
        }
      },
    });
    state.liveClient.start();
  }

  // ---- Auth Flow ----
  function showLogin() {
    state.user = null;
    if (state.liveClient) state.liveClient.stop();
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('login-screen').classList.remove('hidden');
  }

  async function enterApp(session) {
    state.user = session.user;
    state.app = session.app || state.app;

    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');

    document.getElementById('header-title').textContent = state.app.title;
    document.title = state.app.title;
    document.getElementById('header-user').textContent = `${state.user.name} (${state.user.role})`;
    document.getElementById('mock-badge').classList.toggle('hidden', !state.app.mockMode);
    document.getElementById('nav-settings-label').textContent = isAdmin() ? 'Settings' : 'Account';

    const zRes = await api.getZones();
    state.zones = zRes.zones || [];

    startLiveEvents();
    startProgressTicker();
    switchTab('now-playing');
  }

  // ---- Static Shell Setup & Keyboard Shortcuts ----
  function initShell() {
    const navMap = {
      'now-playing': 'music',
      rooms: 'speakers',
      favorites: 'heart',
      schedules: 'clock',
      settings: 'settings',
    };

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const iconName = navMap[btn.dataset.tab];
      btn.querySelector('.nav-icon').innerHTML = icons.get(iconName);
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    document.getElementById('icon-header-intercom').innerHTML = icons.get('megaphone', 'w-4 h-4');
    document.getElementById('btn-header-intercom').onclick = () => {
      window.SonosBrowse.openIntercomModal(state, getBrowseHelpers());
    };

    document.getElementById('icon-header-pause').innerHTML = icons.get('pause', 'w-4 h-4');
    document.getElementById('btn-header-pause-all').onclick = async () => {
      try {
        const res = await api.pauseAll();
        if (res.zones) state.zones = res.zones;
        renderCurrentTab();
        const skipped = res.skippedTvRooms || [];
        toast(
          skipped.length > 0
            ? `Paused music (kept TV audio on ${skipped.join(', ')})`
            : 'Paused all music speakers',
          'info'
        );
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    // Desktop keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (!state.user || state.modalOpen) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const zone = getSelectedZone();
      if (!zone) return;

      if (e.code === 'Space') {
        e.preventDefault();
        api.transport(zone.coordinatorUuid, 'toggle').catch(() => {});
      } else if (e.code === 'ArrowRight') {
        api.transport(zone.coordinatorUuid, 'next').catch(() => {});
      } else if (e.code === 'ArrowLeft') {
        api.transport(zone.coordinatorUuid, 'previous').catch(() => {});
      } else if (e.key === 'm' || e.key === 'M') {
        api
          .setVolume(zone.coordinatorUuid, {
            mute: !zone.muted,
            scope: zone.members.length > 1 ? 'group' : 'room',
          })
          .catch(() => {});
      }
    });

    // Login form
    const loginForm = document.getElementById('login-form');
    loginForm.onsubmit = async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('login-error');
      const submitBtn = document.getElementById('login-submit');
      errBox.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in…';

      try {
        const session = await api.login(
          document.getElementById('login-email').value,
          document.getElementById('login-password').value
        );
        await enterApp(session);
      } catch (err) {
        errBox.textContent = err.message || 'Login failed';
        errBox.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign In';
      }
    };

    api.setUnauthorizedHandler(() => {
      showLogin();
    });

    // Register Service Worker
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  async function boot() {
    initShell();
    try {
      const session = await api.me();
      await enterApp(session);
    } catch {
      showLogin();
    }
  }

  boot();
})();
