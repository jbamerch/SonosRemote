(function () {
  let onUnauthorized = null;

  async function request(path, options = {}) {
    const opts = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    };

    const res = await fetch(path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.status === 401 && path !== '/api/auth/login') {
      if (typeof onUnauthorized === 'function') onUnauthorized();
      throw new Error((data && data.error) || 'Session expired');
    }

    if (!res.ok) {
      throw new Error((data && data.error) || `Request failed (${res.status})`);
    }
    return data;
  }

  class LiveEventClient {
    constructor({ onState, onSchedules, onScenes, onStatus }) {
      this.onState = onState;
      this.onSchedules = onSchedules;
      this.onScenes = onScenes;
      this.onStatus = onStatus;
      this.source = null;
      this.retryDelay = 1500;
      this.retryTimer = null;
      this.stopped = true;
    }

    start() {
      this.stopped = false;
      this.connect();
    }

    stop() {
      this.stopped = true;
      if (this.retryTimer) {
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }
      if (this.source) {
        this.source.close();
        this.source = null;
      }
    }

    connect() {
      if (this.stopped) return;
      if (this.source) {
        this.source.close();
        this.source = null;
      }

      this.onStatus && this.onStatus('connecting');
      const es = new EventSource('/api/events');
      this.source = es;

      es.onopen = () => {
        this.retryDelay = 1500;
        this.onStatus && this.onStatus('connected');
      };

      const handleZoneEvent = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          this.onState && this.onState(data);
        } catch {
          // ignore malformed payload
        }
      };

      es.addEventListener('state.updated', handleZoneEvent);
      es.addEventListener('topology.updated', handleZoneEvent);
      es.addEventListener('schedules.updated', () => {
        this.onSchedules && this.onSchedules();
      });
      es.addEventListener('scenes.updated', () => {
        this.onScenes && this.onScenes();
      });

      es.onerror = () => {
        es.close();
        this.source = null;
        if (this.stopped) return;
        this.onStatus && this.onStatus('reconnecting');
        const delay = this.retryDelay;
        this.retryDelay = Math.min(15000, Math.round(this.retryDelay * 1.6));
        this.retryTimer = setTimeout(() => this.connect(), delay);
      };
    }
  }

  window.SonosApi = {
    setUnauthorizedHandler(fn) {
      onUnauthorized = fn;
    },
    login: (email, password) =>
      request('/api/auth/login', { method: 'POST', body: { email, password } }),
    logout: () => request('/api/auth/logout', { method: 'POST' }),
    me: () => request('/api/auth/me'),
    changePassword: (currentPassword, newPassword) =>
      request('/api/auth/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      }),

    getZones: () => request('/api/zones'),
    rescan: () => request('/api/discovery/rescan', { method: 'POST' }),
    pauseAll: () => request('/api/zones/pause-all', { method: 'POST' }),
    transport: (uuid, action) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/transport`, {
        method: 'POST',
        body: { action },
      }),
    seek: (uuid, positionSeconds) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/seek`, {
        method: 'POST',
        body: { positionSeconds },
      }),
    setPlayMode: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/playmode`, {
        method: 'POST',
        body: payload,
      }),
    setVolume: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/volume`, {
        method: 'POST',
        body: payload,
      }),
    group: (payload) =>
      request('/api/zones/group', { method: 'POST', body: payload }),
    transferPlayback: (uuid, targetUuid) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/transfer`, {
        method: 'POST',
        body: { targetUuid },
      }),
    switchSource: (uuid, source) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/source`, {
        method: 'POST',
        body: { source },
      }),
    setAudioSettings: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/audio-settings`, {
        method: 'POST',
        body: payload,
      }),
    setSleepTimer: (uuid, minutes) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/sleep-timer`, {
        method: 'POST',
        body: { minutes },
      }),

    getQueue: (uuid) => request(`/api/zones/${encodeURIComponent(uuid)}/queue`),
    addToQueue: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/queue/add`, {
        method: 'POST',
        body: payload,
      }),
    saveQueue: (uuid, title) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/queue/save`, {
        method: 'POST',
        body: { title },
      }),
    playQueueIndex: (uuid, index) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/queue/play`, {
        method: 'POST',
        body: { index },
      }),
    removeQueueItem: (uuid, index) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/queue/${index}`, {
        method: 'DELETE',
      }),
    clearQueue: (uuid) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/queue`, {
        method: 'DELETE',
      }),

    getFavorites: () => request('/api/favorites'),
    getPlaylists: () => request('/api/playlists'),
    getRecentlyPlayed: () => request('/api/recently-played'),
    playFavorite: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/play-favorite`, {
        method: 'POST',
        body: payload,
      }),
    playStream: (uuid, url, title) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/play-stream`, {
        method: 'POST',
        body: { url, title },
      }),

    searchRadio: ({ q = '', tag = '' } = {}) => {
      const p = new URLSearchParams();
      if (q) p.set('q', q);
      if (tag) p.set('tag', tag);
      return request(`/api/media/radio?${p.toString()}`);
    },
    searchYoutube: (q) =>
      request(`/api/media/youtube/search?q=${encodeURIComponent(q)}`),
    playYoutube: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/play-youtube`, {
        method: 'POST',
        body: payload,
      }),
    browseLibrary: (id = 'A:ARTIST') =>
      request(`/api/media/library?id=${encodeURIComponent(id)}`),
    getBookmarks: () => request('/api/bookmarks'),
    saveBookmark: (payload) =>
      request('/api/bookmarks', { method: 'POST', body: payload }),
    deleteBookmark: (id) => request(`/api/bookmarks/${id}`, { method: 'DELETE' }),
    announce: (payload) =>
      request('/api/intercom/announce', { method: 'POST', body: payload }),
    getAlarms: () => request('/api/alarms'),
    toggleAlarm: (id, enabled) =>
      request(`/api/alarms/${id}`, { method: 'PATCH', body: { enabled } }),
    getYoutubeCookiesStatus: () => request('/api/youtube-cookies/status'),
    saveYoutubeCookies: (cookies) =>
      request('/api/youtube-cookies', { method: 'PUT', body: { cookies } }),
    deleteYoutubeCookies: () =>
      request('/api/youtube-cookies', { method: 'DELETE' }),

    getYtmStatus: () => request('/api/ytm/status'),
    startYtmLink: () => request('/api/ytm/link/start', { method: 'POST' }),
    completeYtmLink: (linkCode) =>
      request('/api/ytm/link/complete', { method: 'POST', body: { linkCode } }),
    unlinkYtm: () => request('/api/ytm/link', { method: 'DELETE' }),
    browseYtm: (id = 'root') =>
      request(`/api/ytm/browse?id=${encodeURIComponent(id)}`),
    searchYtm: (q, category = 'tracks') =>
      request(
        `/api/ytm/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`
      ),
    playYtm: (uuid, payload) =>
      request(`/api/zones/${encodeURIComponent(uuid)}/play-ytm`, {
        method: 'POST',
        body: payload,
      }),

    getScenes: () => request('/api/scenes'),
    captureScene: (payload) =>
      request('/api/scenes/capture', { method: 'POST', body: payload }),
    activateScene: (id) =>
      request(`/api/scenes/${id}/activate`, { method: 'POST' }),
    deleteScene: (id) => request(`/api/scenes/${id}`, { method: 'DELETE' }),

    getSchedules: () => request('/api/schedules'),
    createSchedule: (payload) =>
      request('/api/schedules', { method: 'POST', body: payload }),
    updateSchedule: (id, payload) =>
      request(`/api/schedules/${id}`, { method: 'PUT', body: payload }),
    deleteSchedule: (id) => request(`/api/schedules/${id}`, { method: 'DELETE' }),
    runSchedule: (id) => request(`/api/schedules/${id}/run`, { method: 'POST' }),

    getSettings: () => request('/api/settings'),
    updateSettings: (payload) =>
      request('/api/settings', { method: 'PUT', body: payload }),
    updateRoomPolicy: (uuid, payload) =>
      request(`/api/room-policies/${encodeURIComponent(uuid)}`, {
        method: 'PUT',
        body: payload,
      }),
    getUsers: () => request('/api/users'),
    createUser: (payload) =>
      request('/api/users', { method: 'POST', body: payload }),
    updateUser: (id, payload) =>
      request(`/api/users/${id}`, { method: 'PATCH', body: payload }),
    deleteUser: (id) => request(`/api/users/${id}`, { method: 'DELETE' }),
    getAuditLogs: (q = '') =>
      request(`/api/audit-logs?limit=80${q ? `&q=${encodeURIComponent(q)}` : ''}`),

    LiveEventClient,
  };
})();
