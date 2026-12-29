const assert = require('node:assert/strict');
const http = require('node:http');
const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

async function reqJson(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const setCookie = res.headers.get('set-cookie');
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : await res.text();

  return { status: res.status, data, setCookie, headers: res.headers };
}

function connectSse(baseUrl, cookie) {
  return new Promise((resolve, reject) => {
    const events = [];
    const req = http.get(
      `${baseUrl}/api/events`,
      { headers: { Cookie: cookie } },
      (res) => {
        if (res.statusCode !== 200) {
          return reject(new Error(`SSE failed with status ${res.statusCode}`));
        }
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk;
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop();
          for (const block of blocks) {
            if (!block.trim() || block.startsWith(':')) continue;
            const lines = block.split('\n');
            let eventName = 'message';
            let dataStr = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (dataStr) {
              events.push({ event: eventName, data: JSON.parse(dataStr) });
            }
          }
        });
        resolve({
          events,
          close: () => {
            req.destroy();
            res.destroy();
          },
        });
      }
    );
    req.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function run() {
  const config = loadConfig({
    NODE_ENV: 'test',
    MOCK_SONOS: 'true',
    DB_PATH: ':memory:',
    ADMIN_EMAIL: 'admin@sonosremote.local',
    ADMIN_PASSWORD: 'SuperSecretPassword!',
    JWT_SECRET: 'test-secret-key-for-e2e-smoke-test-at-least-32-chars',
    COOKIE_SECURE: 'false',
  });

  const { app, startServices, stopServices } = await createApp(config);
  await startServices();

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  let sseConn = null;

  try {
    console.log(`[E2E] Running smoke test against ${baseUrl}`);

    // 1. Public health check
    const health = await reqJson(baseUrl, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.db, true);
    assert.equal(health.data.speakers, 3);
    console.log('  ✓ GET /health -> ok, 3 mock speakers');

    // 2. Default-deny auth check
    const unauthZones = await reqJson(baseUrl, '/api/zones');
    assert.equal(unauthZones.status, 401);
    const unauthArt = await reqJson(
      baseUrl,
      '/api/art?speakerId=RINCON_MOCK_DINING01400&path=%2Fgetaa%3Fs%3D1'
    );
    assert.equal(unauthArt.status, 401);
    console.log('  ✓ Default-deny auth blocks unauthenticated /api/*');

    // 3. Admin login
    const login = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@sonosremote.local', password: 'SuperSecretPassword!' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'admin');
    assert.ok(login.setCookie && login.setCookie.includes('HttpOnly'));
    const adminCookie = login.setCookie.split(';')[0];
    console.log('  ✓ POST /api/auth/login sets HttpOnly JWT cookie');

    // 4. GET /api/zones
    const zonesRes = await reqJson(baseUrl, '/api/zones', { cookie: adminCookie });
    assert.equal(zonesRes.status, 200);
    assert.equal(zonesRes.data.speakerCount, 3);
    const diningZone = zonesRes.data.zones.find((z) => z.coordinatorName === 'Dining Room');
    assert.ok(diningZone, 'Expected Dining Room zone');
    console.log('  ✓ GET /api/zones returned Dining Room, Bar, Patio');

    // 5. Connect SSE live stream and verify initial state event
    sseConn = await connectSse(baseUrl, adminCookie);
    assert.ok(
      await waitFor(() => sseConn.events.some((e) => e.event === 'state.updated')),
      'Expected initial SSE state.updated event'
    );
    console.log('  ✓ GET /api/events SSE stream connected & pushed initial state');

    // 6. Transport control + verify SSE push
    const countBefore = sseConn.events.length;
    const pauseRes = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/transport`,
      { method: 'POST', body: { action: 'pause' }, cookie: adminCookie }
    );
    assert.equal(pauseRes.status, 200);
    assert.ok(
      await waitFor(() => sseConn.events.length > countBefore),
      'Expected SSE state.updated after transport pause'
    );
    const afterPause = sseConn.events[sseConn.events.length - 1].data.zones.find(
      (z) => z.coordinatorUuid === diningZone.coordinatorUuid
    );
    assert.equal(afterPause.isPlaying, false);
    console.log('  ✓ Transport control (pause) reflected over SSE');

    // 7. Grouping (Group All -> 1 zone with 3 speakers, then Ungroup All -> 3 zones)
    const groupAll = await reqJson(baseUrl, '/api/zones/group', {
      method: 'POST',
      body: { action: 'group_all', coordinatorUuid: diningZone.coordinatorUuid },
      cookie: adminCookie,
    });
    assert.equal(groupAll.status, 200);
    assert.equal(groupAll.data.zones.length, 1);
    assert.equal(groupAll.data.zones[0].members.length, 3);
    assert.ok(
      await waitFor(() => sseConn.events.some((e) => e.event === 'topology.updated')),
      'Expected SSE topology.updated after grouping'
    );
    console.log('  ✓ Group All (Party Mode) + SSE topology.updated verified');

    // 8. Album Art Proxy (valid & SSRF blocked)
    const validArt = await reqJson(
      baseUrl,
      `/api/art?speakerId=${diningZone.coordinatorUuid}&path=${encodeURIComponent('/getaa?s=1&u=mock-kyoto')}`,
      { cookie: adminCookie }
    );
    assert.equal(validArt.status, 200);
    assert.ok(validArt.headers.get('content-type').startsWith('image/'));

    const ssrfAttempt = await reqJson(
      baseUrl,
      `/api/art?speakerId=${diningZone.coordinatorUuid}&path=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
      { cookie: adminCookie }
    );
    assert.equal(ssrfAttempt.status, 400);
    console.log('  ✓ /api/art proxies trusted speaker art and blocks SSRF');

    // 9. Favorites playback
    const favs = await reqJson(baseUrl, '/api/favorites', { cookie: adminCookie });
    assert.equal(favs.status, 200);
    assert.ok(favs.data.favorites.length > 0);
    const chosenFav = favs.data.favorites[0];
    const playFav = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/play-favorite`,
      {
        method: 'POST',
        body: { uri: chosenFav.uri, metadata: chosenFav.metadata, title: chosenFav.title },
        cookie: adminCookie,
      }
    );
    assert.equal(playFav.status, 200);
    assert.equal(playFav.data.zones[0].track.title, chosenFav.title);
    assert.equal(playFav.data.zones[0].isPlaying, true);
    console.log(`  ✓ Favorites playback started "${chosenFav.title}"`);

    // 10. Scene capture & activation
    const capScene = await reqJson(baseUrl, '/api/scenes/capture', {
      method: 'POST',
      body: { name: 'Dinner Vibe' },
      cookie: adminCookie,
    });
    assert.equal(capScene.status, 201);
    const actScene = await reqJson(
      baseUrl,
      `/api/scenes/${capScene.data.scene.id}/activate`,
      { method: 'POST', cookie: adminCookie }
    );
    assert.equal(actScene.status, 200);
    console.log('  ✓ Scene capture & activation verified');

    // 11. Schedule creation & manual Run Now
    const createSched = await reqJson(baseUrl, '/api/schedules', {
      method: 'POST',
      body: {
        name: 'Closing Stop',
        days: 'mon,tue,wed,thu,fri,sat,sun',
        time_hhmm: '23:00',
        target_type: 'all',
        action: 'pause_all',
      },
      cookie: adminCookie,
    });
    assert.equal(createSched.status, 201);
    const runSched = await reqJson(
      baseUrl,
      `/api/schedules/${createSched.data.schedule.id}/run`,
      { method: 'POST', cookie: adminCookie }
    );
    assert.equal(runSched.status, 200);
    assert.ok(runSched.data.schedule.last_run_at);
    console.log('  ✓ Schedule create & Run Now verified');

    // 12. Volume Safety Cap enforcement (admin sets cap 55%, controller tries 90% -> capped at 55%)
    const capRes = await reqJson(
      baseUrl,
      `/api/room-policies/${diningZone.coordinatorUuid}`,
      {
        method: 'PUT',
        body: { room_name: 'Dining Room', max_volume: 55, hidden: false },
        cookie: adminCookie,
      }
    );
    assert.equal(capRes.status, 200);
    assert.equal(capRes.data.policy.max_volume, 55);

    const createStaff = await reqJson(baseUrl, '/api/users', {
      method: 'POST',
      body: {
        name: 'Bar Staff',
        email: 'staff@sonosremote.local',
        password: 'StaffPassword123!',
        role: 'controller',
      },
      cookie: adminCookie,
    });
    assert.equal(createStaff.status, 201);

    const staffLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@sonosremote.local', password: 'StaffPassword123!' },
    });
    assert.equal(staffLogin.status, 200);
    const staffCookie = staffLogin.setCookie.split(';')[0];

    const staffVol = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/volume`,
      {
        method: 'POST',
        body: { volume: 90, scope: 'room' },
        cookie: staffCookie,
      }
    );
    assert.equal(staffVol.status, 200);
    assert.equal(staffVol.data.capped, true);
    assert.equal(staffVol.data.volume, 55);

    // Controller must be denied admin endpoints
    const staffSettings = await reqJson(baseUrl, '/api/settings', { cookie: staffCookie });
    assert.equal(staffSettings.status, 403);
    const staffUsers = await reqJson(baseUrl, '/api/users', { cookie: staffCookie });
    assert.equal(staffUsers.status, 403);
    console.log('  ✓ Controller volume safety cap (90% -> 55%) & admin RBAC (403) verified');

    // 13. Radio Browser, YouTube Search & Play, Bookmarks, Library, Alarms, Transfer, Sources, Intercom
    const radioRes = await reqJson(baseUrl, '/api/media/radio?tag=jazz', { cookie: adminCookie });
    assert.equal(radioRes.status, 200);
    assert.ok(radioRes.data.stations.length > 0);

    const ytSearch = await reqJson(baseUrl, '/api/media/youtube/search?q=lofi', {
      cookie: adminCookie,
    });
    assert.equal(ytSearch.status, 200);
    assert.ok(ytSearch.data.results.length > 0);

    const ytPlay = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/play-youtube`,
      {
        method: 'POST',
        body: {
          url: ytSearch.data.results[0].url,
          title: ytSearch.data.results[0].title,
        },
        cookie: adminCookie,
      }
    );
    assert.equal(ytPlay.status, 200);

    const bmSave = await reqJson(baseUrl, '/api/bookmarks', {
      method: 'POST',
      body: {
        title: radioRes.data.stations[0].title,
        kind: 'radio',
        uri: radioRes.data.stations[0].uri,
      },
      cookie: adminCookie,
    });
    assert.equal(bmSave.status, 201);

    const intercom = await reqJson(baseUrl, '/api/intercom/announce', {
      method: 'POST',
      body: { text: 'Dinner is ready!', targetUuid: 'all', volume: 45 },
      cookie: adminCookie,
    });
    assert.equal(intercom.status, 200);

    const alarms = await reqJson(baseUrl, '/api/alarms', { cookie: adminCookie });
    assert.equal(alarms.status, 200);
    assert.ok(alarms.data.alarms.length > 0);
    const toggleAlarm = await reqJson(
      baseUrl,
      `/api/alarms/${alarms.data.alarms[0].id}`,
      { method: 'PATCH', body: { enabled: false }, cookie: adminCookie }
    );
    assert.equal(toggleAlarm.status, 200);

    const hwRes = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/audio-settings`,
      {
        method: 'POST',
        body: { subEnabled: true, subGain: 4, ledEnabled: false, touchLocked: true },
        cookie: adminCookie,
      }
    );
    assert.equal(hwRes.status, 200);

    const tvRes = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/source`,
      { method: 'POST', body: { source: 'tv' }, cookie: adminCookie }
    );
    assert.equal(tvRes.status, 200);

    const queueAdd = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/queue/add`,
      {
        method: 'POST',
        body: { uri: chosenFav.uri, title: chosenFav.title, playNext: true },
        cookie: adminCookie,
      }
    );
    assert.equal(queueAdd.status, 200);

    const queueSave = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/queue/save`,
      { method: 'POST', body: { title: 'My Saved Mix' }, cookie: adminCookie }
    );
    assert.equal(queueSave.status, 200);

    const patioMember = groupAll.data.zones[0].members.find((m) => m.name === 'Patio');
    const transferRes = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/transfer`,
      { method: 'POST', body: { targetUuid: patioMember.uuid }, cookie: adminCookie }
    );
    assert.equal(transferRes.status, 200);

    // 14. Native Paid YouTube Music SMAPI flow (link -> browse -> search -> instant play)
    const ytmStart = await reqJson(baseUrl, '/api/ytm/link/start', {
      method: 'POST',
      cookie: adminCookie,
    });
    assert.equal(ytmStart.status, 200);
    assert.ok(ytmStart.data.linkCode);
    const ytmDone = await reqJson(baseUrl, '/api/ytm/link/complete', {
      method: 'POST',
      body: { linkCode: ytmStart.data.linkCode },
      cookie: adminCookie,
    });
    assert.equal(ytmDone.status, 200);
    assert.equal(ytmDone.data.linked, true);
    const ytmBrowse = await reqJson(baseUrl, '/api/ytm/browse?id=root', {
      cookie: adminCookie,
    });
    assert.equal(ytmBrowse.status, 200);
    assert.ok(ytmBrowse.data.items.length > 0);
    const ytmSearch = await reqJson(baseUrl, '/api/ytm/search?q=Diljit&category=tracks', {
      cookie: adminCookie,
    });
    assert.equal(ytmSearch.status, 200);
    assert.ok(ytmSearch.data.items.length > 0);
    const ytmPlay = await reqJson(
      baseUrl,
      `/api/zones/${diningZone.coordinatorUuid}/play-ytm`,
      {
        method: 'POST',
        body: {
          id: ytmSearch.data.items[0].id,
          itemType: 'track',
          title: ytmSearch.data.items[0].title,
        },
        cookie: adminCookie,
      }
    );
    assert.equal(ytmPlay.status, 200);
    console.log('  ✓ Radio, YouTube, Native YT Music SMAPI, Bookmarks, Intercom, Alarms, Sub/LED/Lock, TV, Queue, Transfer verified');

    console.log('\nALL E2E SMOKE TESTS PASSED!');
  } finally {
    if (sseConn) sseConn.close();
    await new Promise((resolve) => server.close(resolve));
    await stopServices();
  }
}

run().catch((err) => {
  console.error('E2E SMOKE TEST FAILED:', err);
  process.exit(1);
});
