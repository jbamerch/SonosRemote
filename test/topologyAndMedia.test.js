const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { analyzeZoneGroups } = require('../src/sonos/realProvider');
const { isValidYoutubeUrl } = require('../src/media/streamProxy');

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
