const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  analyzeZoneGroups,
  isQueueContainerUri,
  buildRadioDidlMetadata,
  encodeSoapMetadata,
} = require('../src/sonos/realProvider');
const { isValidYoutubeUrl, getLanIp } = require('../src/media/streamProxy');

describe('Bonded Speaker Filtering (Stereo Pair + Sub Mini)', () => {
  it('filters out invisible stereo pair right speaker and bonded Sub Mini while keeping primary room', () => {
    const groups = [
      {
        groupId: 'RINCON_BASEMENT_L:1',
        name: 'Basement + 1',
        coordinator: { uuid: 'RINCON_BASEMENT_L', name: 'Basement' },
        members: [
          {
            uuid: 'RINCON_BASEMENT_L',
            name: 'Basement',
            Invisible: false,
            ChannelMapSet: {
              'LF,LF': 'RINCON_BASEMENT_L',
              'RF,RF': 'RINCON_BASEMENT_R',
              SW: 'RINCON_SUB_MINI',
            },
            Satellites: [
              { uuid: 'RINCON_SUB_MINI', name: 'Basement', Invisible: true },
            ],
          },
          {
            uuid: 'RINCON_BASEMENT_R',
            name: 'Basement',
            Invisible: true,
          },
          {
            uuid: 'RINCON_SUB_MINI',
            name: 'Basement',
            Invisible: true,
          },
          {
            uuid: 'RINCON_LIVING',
            name: 'Living Room',
            Invisible: false,
          },
        ],
      },
    ];

    const { invisibleUuids, bondedMeta, coordinatorByUuid } = analyzeZoneGroups(groups);

    assert.equal(invisibleUuids.has('RINCON_BASEMENT_L'), false);
    assert.equal(invisibleUuids.has('RINCON_LIVING'), false);
    assert.equal(invisibleUuids.has('RINCON_BASEMENT_R'), true);
    assert.equal(invisibleUuids.has('RINCON_SUB_MINI'), true);

    const basementMeta = bondedMeta.get('RINCON_BASEMENT_L');
    assert.equal(basementMeta.isStereoPair, true);
    assert.equal(basementMeta.hasSub, true);
    assert.equal(basementMeta.label, 'Stereo Pair + Sub');

    // Both Basement and Living Room map cleanly to Basement coordinator
    assert.equal(coordinatorByUuid.get('RINCON_LIVING'), 'RINCON_BASEMENT_L');
    assert.equal(coordinatorByUuid.get('RINCON_BASEMENT_L'), 'RINCON_BASEMENT_L');
  });
});

describe('YouTube URL Validation', () => {
  it('accepts valid YouTube and YouTube Music URLs', () => {
    assert.equal(isValidYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(isValidYoutubeUrl('https://youtu.be/dQw4w9WgXcQ'), true);
    assert.equal(isValidYoutubeUrl('https://music.youtube.com/watch?v=jfKfPfyJRdk'), true);
  });

  it('rejects non-YouTube URLs and SSRF hosts', () => {
    assert.equal(isValidYoutubeUrl('http://192.168.1.1/admin'), false);
    assert.equal(isValidYoutubeUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isValidYoutubeUrl('https://evil.com/youtube.com/watch?v=123'), false);
    assert.equal(isValidYoutubeUrl('file:///etc/passwd'), false);
  });
});

describe('Pause All skips TV / HDMI Audio', () => {
  it('pauses music rooms while leaving TV HDMI soundbars playing', async () => {
    const { MockSonosProvider } = require('../src/sonos/mockProvider');
    const provider = new MockSonosProvider();
    // Dining Room -> TV Audio, Patio -> Playing Music
    await provider.switchSource('RINCON_MOCK_DINING01400', 'tv');
    await provider.transport('RINCON_MOCK_PATIO001400', 'play');

    const res = await provider.pauseAll();
    assert.equal(res.pausedCount, 1);
    assert.deepEqual(res.skippedTvRooms, ['Dining Room']);

    const zones = provider.getZones();
    const dining = zones.find((z) => z.coordinatorName === 'Dining Room');
    const patio = zones.find((z) => z.coordinatorName === 'Patio');
    assert.equal(dining.isPlaying, true);
    assert.equal(patio.isPlaying, false);
  });
});

describe('Sonos Container Favorites & Subnet-Aware LAN IP', () => {
  it('identifies YouTube Music / Spotify / Sonos Playlist containers for queue playback', () => {
    assert.equal(
      isQueueContainerUri('x-rincon-cpcontainer:1006206cplaylist?sid=284', ''),
      true
    );
    assert.equal(
      isQueueContainerUri('file:///jffs/settings/savedqueues.rsq#0', ''),
      true
    );
    assert.equal(
      isQueueContainerUri('x-sonos-http:song123.mp3', '<upnp:class>object.container.playlistContainer</upnp:class>'),
      true
    );
    assert.equal(
      isQueueContainerUri('x-rincon-mp3radio://192.168.1.77:3050/api/stream/abc.mp3', ''),
      false
    );
  });

  it('builds valid DIDL-Lite radio metadata and XML-escapes it for SOAP envelopes', () => {
    const xml = buildRadioDidlMetadata(
      'x-rincon-mp3radio://192.168.1.77:3050/api/stream/abc.mp3',
      'Rock & Roll <Live>'
    );
    assert.ok(xml.includes('object.item.audioItem.audioBroadcast'));
    assert.ok(xml.includes('Rock &amp; Roll &lt;Live&gt;'));

    const soapSafe = encodeSoapMetadata(xml);
    assert.ok(soapSafe.startsWith('&lt;DIDL-Lite'));
    assert.equal(soapSafe.includes('<'), false);
    assert.equal(encodeSoapMetadata(soapSafe), soapSafe); // idempotent
  });

  it('prefers host LAN IP matching Sonos speaker subnet over docker0 172.17.0.1', () => {
    const fakeIfaces = {
      docker0: [{ family: 'IPv4', internal: false, address: '172.17.0.1' }],
      br0: [{ family: 'IPv4', internal: false, address: '192.168.1.77' }],
    };
    assert.equal(getLanIp({}, '192.168.1.50', fakeIfaces), '192.168.1.77');
    assert.equal(getLanIp({}, null, fakeIfaces), '192.168.1.77');
  });
});
