const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validateArtProxyRequest, rewriteAlbumArtUrl } = require('../src/artProxy');

const TRUSTED_SPEAKERS = {
  RINCON_LIVING_1400: '192.168.1.50',
  RINCON_PATIO_1400: '192.168.1.51',
};

const getSpeakerIp = (id) => TRUSTED_SPEAKERS[id] || null;

describe('Album Art Proxy SSRF Protection (/api/art)', () => {
  it('allows valid /getaa path for a discovered Sonos speaker', () => {
    const res = validateArtProxyRequest({
      speakerId: 'RINCON_LIVING_1400',
      artPath: '/getaa?s=1&u=x-sonos-spotify%3Atrack123',
      getSpeakerIp,
    });
    assert.equal(res.ok, true);
    assert.equal(
      res.targetUrl,
      'http://192.168.1.50:1400/getaa?s=1&u=x-sonos-spotify%3Atrack123'
    );
  });

  it('allows valid /albumart path for a discovered Sonos speaker', () => {
    const res = validateArtProxyRequest({
      speakerId: 'RINCON_PATIO_1400',
      artPath: '/albumart/cover.jpg',
      getSpeakerIp,
    });
    assert.equal(res.ok, true);
    assert.equal(res.targetUrl, 'http://192.168.1.51:1400/albumart/cover.jpg');
  });

  it('blocks unknown / undiscovered speakerIds (including raw IPs)', () => {
    const r1 = validateArtProxyRequest({
      speakerId: '169.254.169.254',
      artPath: '/getaa?s=1',
      getSpeakerIp,
    });
    assert.equal(r1.ok, false);
    assert.equal(r1.status, 404);

    const r2 = validateArtProxyRequest({
      speakerId: '192.168.1.1',
      artPath: '/getaa?s=1',
      getSpeakerIp,
    });
    assert.equal(r2.ok, false);
    assert.equal(r2.status, 404);
  });

  it('blocks external host URLs and scheme-relative URLs in path', () => {
    const attempts = [
      'http://evil.com/getaa?s=1',
      'https://169.254.169.254/latest/meta-data/',
      '//evil.com/getaa',
      '/getaa@evil.com/hack',
      'file:///etc/passwd',
    ];
    for (const artPath of attempts) {
      const res = validateArtProxyRequest({
        speakerId: 'RINCON_LIVING_1400',
        artPath,
        getSpeakerIp,
      });
      assert.equal(res.ok, false, `Expected blocked path: ${artPath}`);
      assert.equal(res.status, 400);
    }
  });

  it('blocks non-/getaa and non-/albumart paths and traversal attempts', () => {
    const attempts = [
      '/status/zp',
      '/xml/device_description.xml',
      '/getaa/../../status/zp',
      '/getaa\\..\\status',
      '/getaa\r\nX-Injected: 1',
      '/getaax?s=1',
    ];
    for (const artPath of attempts) {
      const res = validateArtProxyRequest({
        speakerId: 'RINCON_LIVING_1400',
        artPath,
        getSpeakerIp,
      });
      assert.equal(res.ok, false, `Expected blocked path: ${artPath}`);
      assert.equal(res.status, 400);
    }
  });

  it('rewrites local Sonos :1400/getaa URLs to /api/art proxy URLs', () => {
    const rewritten = rewriteAlbumArtUrl(
      'http://192.168.1.50:1400/getaa?s=1&u=abc',
      'RINCON_LIVING_1400'
    );
    assert.equal(
      rewritten,
      '/api/art?speakerId=RINCON_LIVING_1400&path=%2Fgetaa%3Fs%3D1%26u%3Dabc'
    );

    const externalHttps = rewriteAlbumArtUrl(
      'https://i.scdn.co/image/abc123',
      'RINCON_LIVING_1400'
    );
    assert.equal(externalHttps, 'https://i.scdn.co/image/abc123');
  });
});
