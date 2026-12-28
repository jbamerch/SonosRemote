const RADIO_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];

const CURATED_GENRES = [
  'top',
  'pop',
  'chill',
  'jazz',
  'lofi',
  'bollywood',
  'punjabi',
  'rock',
  'hiphop',
  'classical',
  'news',
  'country',
];

const MOCK_STATIONS = [
  {
    id: 'rb-mock-1',
    title: 'SomaFM Groove Salad',
    description: 'United States • Ambient / Chill • 128 kbps',
    country: 'United States',
    tags: 'ambient,chill,downtempo',
    bitrate: 128,
    codec: 'MP3',
    uri: 'https://ice1.somafm.com/groovesalad-128-mp3',
    albumArtUrl: null,
    source: 'Radio Browser',
  },
  {
    id: 'rb-mock-2',
    title: 'Jazz24',
    description: 'United States • Jazz • 128 kbps',
    country: 'United States',
    tags: 'jazz,smooth jazz',
    bitrate: 128,
    codec: 'MP3',
    uri: 'https://live.wostreaming.net/direct/ppm-jazz24mp3-ibc1',
    albumArtUrl: null,
    source: 'Radio Browser',
  },
  {
    id: 'rb-mock-3',
    title: 'Lofi Girl Radio',
    description: 'France • Lo-Fi / Study • 128 kbps',
    country: 'France',
    tags: 'lofi,chill,beats',
    bitrate: 128,
    codec: 'MP3',
    uri: 'https://play.streamafrica.net/lofiradio',
    albumArtUrl: null,
    source: 'Radio Browser',
  },
  {
    id: 'rb-mock-4',
    title: 'Radio Mirchi Bollywood',
    description: 'India • Bollywood / Pop • 128 kbps',
    country: 'India',
    tags: 'bollywood,hindi,pop',
    bitrate: 128,
    codec: 'MP3',
    uri: 'https://eu8.fastcast4u.com/proxy/clyedupq?mp=/1',
    albumArtUrl: null,
    source: 'Radio Browser',
  },
  {
    id: 'rb-mock-5',
    title: 'Punjabi Beats FM',
    description: 'Canada • Punjabi / Bhangra • 128 kbps',
    country: 'Canada',
    tags: 'punjabi,bhangra,pop',
    bitrate: 128,
    codec: 'MP3',
    uri: 'https://stream.zeno.fm/punjabibeats',
    albumArtUrl: null,
    source: 'Radio Browser',
  },
  {
    id: 'rb-mock-6',
    title: 'Classic Rock Florida',
    description: 'United States • Classic Rock • 128 kbps',
    country: 'United States',
    tags: 'rock,classic rock',
    bitrate: 128,
    codec: 'MP3',
    uri: 'https://vip2.fastcast4u.com/proxy/classicrockdoug?mp=/1',
    albumArtUrl: null,
    source: 'Radio Browser',
  },
];

function formatStation(raw) {
  const url = String(raw.url_resolved || raw.url || '').trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const parts = [];
  if (raw.country) parts.push(raw.country);
  if (raw.tags) {
    const firstTag = String(raw.tags).split(',')[0].trim();
    if (firstTag) parts.push(firstTag);
  }
  if (raw.bitrate) parts.push(`${raw.bitrate} kbps`);

  const favicon = String(raw.favicon || '').trim();
  const safeArt = favicon.startsWith('https://') ? favicon : null;

  return {
    id: raw.stationuuid || `rb-${Buffer.from(url).toString('base64url').slice(0, 16)}`,
    title: String(raw.name || 'Radio Station').trim(),
    description: parts.join(' • ') || 'Internet Radio',
    country: raw.country || '',
    tags: raw.tags || '',
    bitrate: Number(raw.bitrate) || 0,
    codec: raw.codec || '',
    uri: url,
    albumArtUrl: safeArt,
    source: 'Radio Browser',
  };
}

async function searchRadioStations({ q = '', tag = '', limit = 24, isMockMode = false } = {}) {
  const safeLimit = Math.max(1, Math.min(40, Number(limit) || 24));
  const query = String(q || '').trim();
  const cleanTag = String(tag || '').trim().toLowerCase();

  if (isMockMode) {
    return MOCK_STATIONS.filter((s) => {
      if (query) {
        const hay = `${s.title} ${s.tags} ${s.country}`.toLowerCase();
        if (!hay.includes(query.toLowerCase())) return false;
      }
      if (cleanTag && cleanTag !== 'top') {
        const hay = `${s.title} ${s.tags}`.toLowerCase();
        if (!hay.includes(cleanTag)) return false;
      }
      return true;
    }).slice(0, safeLimit);
  }

  const params = new URLSearchParams({
    limit: String(safeLimit),
    hidebroken: 'true',
    order: 'votes',
    reverse: 'true',
  });

  let endpoint = '/json/stations/topvote';
  if (query) {
    endpoint = '/json/stations/search';
    params.set('name', query);
  } else if (cleanTag && cleanTag !== 'top') {
    endpoint = '/json/stations/search';
    params.set('tag', cleanTag);
  }

  let lastError = null;
  for (const mirror of RADIO_MIRRORS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const res = await fetch(`${mirror}${endpoint}?${params.toString()}`, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'SonosRemote/1.0',
          Accept: 'application/json',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!Array.isArray(json)) throw new Error('Invalid Radio Browser response');
      const stations = json.map(formatStation).filter(Boolean);
      // Deduplicate by resolved URL
      const seen = new Set();
      return stations.filter((st) => {
        if (seen.has(st.uri)) return false;
        seen.add(st.uri);
        return true;
      });
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`Radio Browser unavailable: ${lastError ? lastError.message : 'network error'}`);
}

module.exports = {
  CURATED_GENRES,
  searchRadioStations,
};
