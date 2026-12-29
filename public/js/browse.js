(function () {
  const api = window.SonosApi;
  const icons = window.SonosIcons;

  const RADIO_GENRES = [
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

  const INTERCOM_PRESETS = [
    'Dinner is ready!',
    'Time to head out!',
    'Someone is at the door!',
    'Come downstairs please!',
  ];

  function renderBrowse(state, h) {
    const zone = h.getSelectedZone();
    const tab = state.favFilter || 'favorites';

    const subTabs = [
      ['favorites', 'Favorites'],
      ['radio', 'Live Radio'],
      ['youtube', 'YouTube'],
      ['playlists', 'Playlists'],
      ['library', 'Library'],
      ['recent', 'Recent'],
    ];

    let bodyHtml = '';
    if (tab === 'favorites') {
      bodyHtml = renderFavoritesSection(state, h);
    } else if (tab === 'radio') {
      bodyHtml = renderRadioSection(state, h);
    } else if (tab === 'youtube') {
      bodyHtml = renderYoutubeSection(state, h);
    } else if (tab === 'playlists') {
      bodyHtml = renderPlaylistsSection(state, h);
    } else if (tab === 'library') {
      bodyHtml = renderLibrarySection(state, h);
    } else if (tab === 'recent') {
      bodyHtml = renderRecentSection(state, h);
    }

    return `
      <!-- Interactive Target Room Selector & Custom Stream -->
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 flex-1 min-w-0">
          <label for="browse-room-select" class="text-xs text-slate-400 shrink-0">Play on:</label>
          <select id="browse-room-select" class="rounded-xl bg-obsidian-850 border border-sky-400/35 px-3 py-2 min-h-[40px] text-xs font-semibold text-sky-300 flex-1 min-w-0 focus:outline-none focus:ring-2 focus:ring-sky-400/60">
            ${
              state.zones.length === 0
                ? '<option value="">No speakers found</option>'
                : state.zones
                    .map(
                      (z) =>
                        `<option value="${h.esc(z.coordinatorUuid)}" ${
                          zone && z.coordinatorUuid === zone.coordinatorUuid ? 'selected' : ''
                        }>${h.esc(z.name)}${z.isPlaying ? ' (Playing)' : ''}</option>`
                    )
                    .join('')
            }
          </select>
        </div>
        <button id="btn-custom-stream" class="btn-secondary text-xs py-2 px-3 min-h-[40px] shrink-0">
          ${icons.get('radio')} Custom URL
        </button>
      </div>

      <!-- Browse Sub-Tabs -->
      <div class="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        ${subTabs
          .map(
            ([id, label]) => `
            <button data-fav-filter="${id}" class="pill-tab text-xs ${
              tab === id
                ? 'bg-sky-500 text-slate-950 font-semibold shadow-glow'
                : 'bg-white/8 text-slate-300 hover:bg-white/12 border border-white/10'
            }">${label}</button>
          `
          )
          .join('')}
      </div>

      ${bodyHtml}
    `;
  }

  function renderFavoritesSection(state, h) {
    const q = (state.favSearch || '').trim().toLowerCase();
    const bookmarks = (state.bookmarks || []).filter((b) =>
      !q || `${b.title} ${b.subtitle || ''} ${b.kind}`.toLowerCase().includes(q)
    );
    const favs = (state.favorites || []).filter((f) =>
      !q || `${f.title} ${f.description || ''} ${f.source || ''}`.toLowerCase().includes(q)
    );

    return `
      <div class="relative">
        <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">${icons.get('search')}</span>
        <input id="fav-search" type="search" value="${h.esc(state.favSearch)}" placeholder="Filter favorites & pinned..." class="input-field pl-10" />
      </div>

      ${
        bookmarks.length > 0
          ? `<div class="space-y-2.5">
              <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-sky-300">
                ${icons.get('bookmark', 'w-3.5 h-3.5')} Pinned in SonosRemote
              </div>
              <div class="space-y-2">
                ${bookmarks
                  .map(
                    (b) => `
                    <div class="glass-card rounded-2xl p-3 flex items-center gap-3">
                      <img src="${h.esc(b.album_art_url || '/icons/icon.svg')}" alt="" class="w-11 h-11 rounded-xl object-cover bg-obsidian-950 shrink-0" />
                      <div class="flex-1 min-w-0">
                        <div class="text-sm font-semibold text-white truncate">${h.esc(b.title)}</div>
                        <div class="text-[11px] text-slate-400 truncate uppercase">${h.esc(b.kind)}${b.subtitle ? ` • ${h.esc(b.subtitle)}` : ''}</div>
                      </div>
                      <button data-play-bookmark="${b.id}" title="Play" class="touch-target rounded-xl bg-sky-400 text-slate-950">${icons.get('play', 'w-4 h-4 ml-0.5')}</button>
                      <button data-del-bookmark="${b.id}" title="Unpin" class="touch-target rounded-xl bg-white/8 text-slate-400 hover:text-rose-300">${icons.get('trash')}</button>
                    </div>
                  `
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="space-y-2.5">
        <div class="text-xs font-semibold uppercase tracking-wider text-slate-400">Sonos Favorites &amp; Radio (${favs.length})</div>
        ${
          favs.length === 0
            ? `<div class="glass-card rounded-3xl p-6 text-center text-sm text-slate-400">No Sonos favorites found. Star playlists or stations in the Sonos app, or explore Live Radio &amp; YouTube tabs above!</div>`
            : `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
                ${favs
                  .map(
                    (item, idx) => `
                    <div class="glass-card rounded-2xl p-2.5 flex flex-col gap-2">
                      <button data-play-fav-idx="${idx}" class="text-left group flex flex-col gap-2">
                        <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-obsidian-900 border border-white/10">
                          <img src="${h.esc(item.albumArtUrl || '/icons/icon.svg')}" alt="${h.esc(item.title)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
                          <span class="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center shadow-lg">
                            ${icons.get('play', 'w-4 h-4 ml-0.5')}
                          </span>
                          <span class="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/65 backdrop-blur-md text-slate-200">
                            ${h.esc(item.source || 'Sonos')}
                          </span>
                        </div>
                        <div class="px-0.5 min-w-0">
                          <div class="text-sm font-semibold text-white truncate">${h.esc(item.title)}</div>
                          <div class="text-[11px] text-slate-400 truncate">${h.esc(item.description || '')}</div>
                        </div>
                      </button>
                      <button data-queue-fav-idx="${idx}" class="text-[11px] text-slate-300 hover:text-sky-300 bg-white/5 hover:bg-white/10 rounded-xl py-1.5 flex items-center justify-center gap-1 min-h-[34px]">
                        ${icons.get('listPlus', 'w-3.5 h-3.5')} Add to Queue
                      </button>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  function renderYtmSection(state, h) {
    if (!state.ytmLinked) {
      const pending = state.ytmPendingLink;
      return `
        <div class="glass-card rounded-3xl p-5 space-y-4">
          <div class="flex items-start gap-3">
            <div class="w-11 h-11 rounded-2xl bg-rose-500/20 border border-rose-400/30 flex items-center justify-center text-rose-400 shrink-0">
              ${icons.get('youtube', 'w-6 h-6')}
            </div>
            <div>
              <h3 class="text-base font-bold text-white">Native YouTube Music (Instant)</h3>
              <p class="text-xs text-slate-400 mt-0.5">Connect your paid YouTube Music account via official Sonos SMAPI. Songs play in &lt;0.5s directly on Sonos with zero downloading, zero ads, and full access to your Library &amp; Playlists.</p>
            </div>
          </div>

          ${
            !h.isAdmin()
              ? '<p class="text-xs text-amber-300">Ask an admin to connect YouTube Music once.</p>'
              : !pending
                ? `<button id="btn-ytm-start-link" class="btn-primary w-full">Connect Paid YouTube Music</button>`
                : `<div class="rounded-2xl bg-white/5 border border-sky-400/30 p-4 space-y-3">
                    <div class="text-xs font-semibold text-sky-300">Step 1: Sign in with your Google / YouTube Music account</div>
                    <a href="${h.esc(pending.regUrl)}" target="_blank" rel="noopener noreferrer" class="btn-primary w-full text-sm">Open Google Sign-In Page</a>
                    ${
                      pending.showLinkCode
                        ? `<div class="text-center text-xs text-slate-300">Code: <span class="font-mono font-bold text-base text-white tracking-widest px-2 py-1 rounded bg-black/40">${h.esc(pending.linkCode)}</span></div>`
                        : ''
                    }
                    <div class="text-xs font-semibold text-sky-300 pt-1">Step 2: After clicking Allow on Google, tap below</div>
                    <button id="btn-ytm-complete-link" class="btn-secondary w-full text-sm">I've Signed In — Finish Connection</button>
                  </div>`
          }
        </div>
      `;
    }

    const cat = state.ytmCategory || 'tracks';
    const isSearchMode = Boolean((state.ytmQuery || '').trim());
    const stack = state.ytmStack || [{ id: 'root', label: 'My YouTube Music' }];
    const currentFolder = stack[stack.length - 1];
    const items = isSearchMode ? state.ytmSearchResults || [] : state.ytmBrowseItems || [];

    return `
      <form id="ytm-search-form" class="flex gap-2">
        <div class="relative flex-1">
          <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-rose-400 pointer-events-none">${icons.get('youtube')}</span>
          <input id="ytm-search-input" type="search" value="${h.esc(state.ytmQuery || '')}" placeholder="Search paid YouTube Music (instant)..." class="input-field pl-10" />
        </div>
        <button type="submit" class="btn-primary px-4 text-sm shrink-0">Search</button>
      </form>

      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          ${[
            ['tracks', 'Songs'],
            ['playlists', 'Playlists'],
            ['albums', 'Albums'],
            ['artists', 'Artists'],
          ]
            .map(
              ([id, label]) => `
              <button data-ytm-cat="${id}" class="px-3 py-1.5 rounded-full text-xs font-medium min-h-[34px] shrink-0 ${
                cat === id
                  ? 'bg-rose-500/25 text-rose-200 border border-rose-400/40'
                  : 'bg-white/6 text-slate-300 border border-white/10'
              }">${label}</button>
            `
            )
            .join('')}
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          ${
            isSearchMode
              ? '<button id="btn-ytm-clear-search" class="text-xs px-2.5 py-1.5 rounded-xl bg-white/10 text-slate-200 min-h-[34px]">My Library</button>'
              : stack.length > 1
                ? '<button id="btn-ytm-back" class="text-xs px-2.5 py-1.5 rounded-xl bg-white/10 text-slate-200 min-h-[34px]">Back</button>'
                : ''
          }
          ${
            h.isAdmin()
              ? '<button id="btn-ytm-unlink" title="Disconnect YouTube Music" class="text-[11px] px-2.5 py-1.5 rounded-xl bg-rose-500/15 text-rose-300 min-h-[34px]">Unlink</button>'
              : ''
          }
        </div>
      </div>

      ${
        !isSearchMode
          ? `<div class="text-xs text-slate-400">Browsing: <span class="text-white font-semibold">${h.esc(currentFolder.label)}</span></div>`
          : ''
      }

      ${
        state.ytmLoading
          ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">Loading YouTube Music...</div>'
          : items.length === 0
            ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">No items found. Try searching for a song or artist above!</div>'
            : `<div class="space-y-2.5">
                ${items
                  .map(
                    (it, idx) => `
                    <div class="glass-card rounded-2xl p-3 flex items-center gap-3">
                      <div class="w-12 h-12 rounded-xl overflow-hidden bg-obsidian-950 flex items-center justify-center text-rose-400 shrink-0">
                        ${
                          it.albumArtUrl
                            ? `<img src="${h.esc(it.albumArtUrl)}" alt="" class="w-full h-full object-cover" />`
                            : icons.get(it.isContainer ? 'folder' : 'music')
                        }
                      </div>
                      <button data-ytm-open="${idx}" class="flex-1 min-w-0 text-left">
                        <div class="text-sm font-semibold text-white truncate">${h.esc(it.title)}</div>
                        <div class="text-[11px] text-slate-400 truncate">${h.esc(
                          [it.artist, it.album, it.durationSeconds ? h.formatTime(it.durationSeconds) : '']
                            .filter(Boolean)
                            .join(' • ') || (it.isContainer ? 'Folder / Playlist' : 'YouTube Music')
                        )}</div>
                      </button>
                      ${
                        it.canPlay
                          ? `<button data-ytm-play="${idx}" title="Play Instantly" class="touch-target rounded-xl bg-sky-400 text-slate-950 shrink-0">${icons.get('play', 'w-4 h-4 ml-0.5')}</button>
                             <button data-ytm-queue="${idx}" title="Add to Queue" class="touch-target rounded-xl bg-white/8 text-slate-200 shrink-0">${icons.get('listPlus')}</button>`
                          : ''
                      }
                    </div>
                  `
                  )
                  .join('')}
              </div>`
      }
    `;
  }

  function renderRadioSection(state, h) {
    const stations = state.radioStations || [];
    const activeTag = state.radioTag || 'top';

    return `
      <form id="radio-search-form" class="flex gap-2">
        <div class="relative flex-1">
          <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">${icons.get('search')}</span>
          <input id="radio-search-input" type="search" value="${h.esc(state.radioQuery || '')}" placeholder="Search 40,000+ live radio stations..." class="input-field pl-10" />
        </div>
        <button type="submit" class="btn-primary px-4 text-sm shrink-0">Search</button>
      </form>

      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        ${RADIO_GENRES.map(
          (g) => `
          <button data-radio-genre="${g}" class="px-3 py-1.5 rounded-full text-xs font-medium capitalize min-h-[36px] shrink-0 transition ${
            activeTag === g && !state.radioQuery
              ? 'bg-sky-500/25 text-sky-300 border border-sky-400/40'
              : 'bg-white/6 text-slate-300 hover:bg-white/12 border border-white/10'
          }">${g === 'top' ? 'Top Stations' : g}</button>
        `
        ).join('')}
      </div>

      ${
        state.radioLoading
          ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">Loading live radio stations...</div>'
          : stations.length === 0
            ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">No stations found. Try another search or genre.</div>'
            : `<div class="space-y-2.5">
                ${stations
                  .map(
                    (st, idx) => `
                    <div class="glass-card rounded-2xl p-3 flex items-center gap-3">
                      <img src="${h.esc(st.albumArtUrl || '/icons/icon.svg')}" alt="" class="w-12 h-12 rounded-xl object-cover bg-obsidian-950 shrink-0" />
                      <div class="flex-1 min-w-0">
                        <div class="text-sm font-semibold text-white truncate">${h.esc(st.title)}</div>
                        <div class="text-[11px] text-slate-400 truncate">${h.esc(st.description)}</div>
                      </div>
                      <button data-radio-play="${idx}" title="Play Now" class="touch-target rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 shrink-0">
                        ${icons.get('play', 'w-4 h-4 ml-0.5')}
                      </button>
                      <button data-radio-pin="${idx}" title="Pin to Favorites" class="touch-target rounded-xl bg-white/8 hover:bg-white/15 text-slate-300 shrink-0">
                        ${icons.get('bookmark')}
                      </button>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
      }
    `;
  }

  function renderYoutubeSection(state, h) {
    const results = state.ytResults || [];

    return `
      <form id="yt-search-form" class="flex gap-2">
        <div class="relative flex-1">
          <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-rose-400 pointer-events-none">${icons.get('youtube')}</span>
          <input id="yt-search-input" type="search" value="${h.esc(state.ytQuery || '')}" placeholder="Search YouTube or paste a YouTube URL..." class="input-field pl-10" />
        </div>
        <button type="submit" class="btn-primary px-4 text-sm shrink-0">Go</button>
      </form>

      <p class="text-[11px] text-slate-400">Search any song or paste a YouTube link (audio-only M4A, cached for instant replay). Tip: paste your YouTube Premium <code class="text-slate-300">cookies.txt</code> in <strong>Settings</strong> to avoid YouTube's anonymous anti-bot delay &amp; unlock 256 kbps audio — or play starred YouTube Music playlists instantly from <strong>Favorites</strong>.</p>

      ${
        state.ytLoading
          ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">Searching YouTube...</div>'
          : results.length === 0
            ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">Search for a song or artist above to play YouTube audio on Sonos.</div>'
            : `<div class="space-y-2.5">
                ${results
                  .map(
                    (item, idx) => `
                    <div class="glass-card rounded-2xl p-3 space-y-2.5">
                      <div class="flex items-center gap-3">
                        <img src="${h.esc(item.thumbnail || '/icons/icon.svg')}" alt="" class="w-16 h-12 rounded-xl object-cover bg-obsidian-950 shrink-0" />
                        <div class="flex-1 min-w-0">
                          <div class="text-sm font-semibold text-white line-clamp-2 leading-snug">${h.esc(item.title)}</div>
                          <div class="text-[11px] text-slate-400 truncate mt-0.5">${h.esc(item.channel)}${
                            item.durationSeconds ? ` • ${h.formatTime(item.durationSeconds)}` : ''
                          }</div>
                        </div>
                      </div>
                      <div class="grid grid-cols-4 gap-1.5">
                        <button data-yt-play="${idx}" class="py-2 rounded-xl bg-sky-400 text-slate-950 text-xs font-semibold min-h-[38px]">Play</button>
                        <button data-yt-next="${idx}" class="py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-medium min-h-[38px]">Next</button>
                        <button data-yt-queue="${idx}" class="py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-medium min-h-[38px]">+Queue</button>
                        <button data-yt-pin="${idx}" class="py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-medium min-h-[38px] flex items-center justify-center gap-1">${icons.get('bookmark', 'w-3.5 h-3.5')} Pin</button>
                      </div>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
      }
    `;
  }

  function renderPlaylistsSection(state, h) {
    const list = state.playlists || [];
    if (list.length === 0) {
      return '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">No Sonos Playlists found. You can also save any active queue as a Sonos Playlist from the Queue modal!</div>';
    }
    return `
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
        ${list
          .map(
            (item, idx) => `
            <div class="glass-card rounded-2xl p-2.5 flex flex-col gap-2">
              <button data-play-pl-idx="${idx}" class="text-left group flex flex-col gap-2">
                <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-obsidian-900 border border-white/10">
                  <img src="${h.esc(item.albumArtUrl || '/icons/icon.svg')}" alt="" class="w-full h-full object-cover" />
                  <span class="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center shadow-lg">
                    ${icons.get('play', 'w-4 h-4 ml-0.5')}
                  </span>
                </div>
                <div class="px-0.5 min-w-0">
                  <div class="text-sm font-semibold text-white truncate">${h.esc(item.title)}</div>
                  <div class="text-[11px] text-slate-400 truncate">${h.esc(item.description || 'Sonos Playlist')}</div>
                </div>
              </button>
              <button data-queue-pl-idx="${idx}" class="text-[11px] text-slate-300 hover:text-sky-300 bg-white/5 hover:bg-white/10 rounded-xl py-1.5 flex items-center justify-center gap-1 min-h-[34px]">
                ${icons.get('listPlus', 'w-3.5 h-3.5')} Add to Queue
              </button>
            </div>
          `
          )
          .join('')}
      </div>
    `;
  }

  function renderLibrarySection(state, h) {
    const stack = state.libraryStack || [{ id: 'A:ARTIST', label: 'Artists' }];
    const current = stack[stack.length - 1];
    const items = state.libraryItems || [];

    return `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          ${[
            ['A:ARTIST', 'Artists'],
            ['A:ALBUM', 'Albums'],
            ['A:TRACKS', 'Tracks'],
            ['A:GENRE', 'Genres'],
          ]
            .map(
              ([id, lbl]) => `
              <button data-lib-root="${id}" data-lib-label="${lbl}" class="px-3 py-1.5 rounded-full text-xs font-medium min-h-[36px] ${
                stack[0].id === id
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                  : 'bg-white/8 text-slate-300'
              }">${lbl}</button>
            `
            )
            .join('')}
        </div>
        ${
          stack.length > 1
            ? '<button id="btn-lib-back" class="btn-secondary text-xs py-1.5 px-3 min-h-[36px]">Back</button>'
            : ''
        }
      </div>

      <div class="text-xs text-slate-400">Browsing: <span class="text-white font-medium">${h.esc(current.label)}</span></div>

      ${
        state.libraryLoading
          ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">Loading NAS music library...</div>'
          : items.length === 0
            ? '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">No local library tracks indexed in Sonos.</div>'
            : `<div class="space-y-2">
                ${items
                  .map(
                    (it, idx) => `
                    <div class="glass-card rounded-2xl p-3 flex items-center gap-3">
                      <div class="w-10 h-10 rounded-xl bg-white/8 flex items-center justify-center text-sky-400 shrink-0 overflow-hidden">
                        ${
                          it.albumArtUrl
                            ? `<img src="${h.esc(it.albumArtUrl)}" alt="" class="w-full h-full object-cover" />`
                            : icons.get(it.isContainer ? 'folder' : 'music')
                        }
                      </div>
                      <button data-lib-open="${idx}" class="flex-1 text-left min-w-0">
                        <div class="text-sm font-semibold text-white truncate">${h.esc(it.title)}</div>
                        ${it.artist ? `<div class="text-[11px] text-slate-400 truncate">${h.esc(it.artist)}</div>` : ''}
                      </button>
                      ${
                        it.uri
                          ? `<button data-lib-play="${idx}" title="Play" class="touch-target rounded-xl bg-sky-400 text-slate-950">${icons.get('play', 'w-4 h-4 ml-0.5')}</button>
                             <button data-lib-queue="${idx}" title="Add to Queue" class="touch-target rounded-xl bg-white/8 text-slate-200">${icons.get('listPlus')}</button>`
                          : ''
                      }
                    </div>
                  `
                  )
                  .join('')}
              </div>`
      }
    `;
  }

  function renderRecentSection(state, h) {
    const items = state.recentlyPlayed || [];
    if (items.length === 0) {
      return '<div class="glass-card rounded-3xl p-8 text-center text-sm text-slate-400">Nothing played recently yet.</div>';
    }
    return `
      <div class="space-y-2">
        ${items
          .map(
            (r, idx) => `
            <div class="glass-card rounded-2xl p-3 flex items-center gap-3">
              <img src="${h.esc(r.album_art_url || '/icons/icon.svg')}" alt="" class="w-11 h-11 rounded-xl object-cover bg-obsidian-950 shrink-0" />
              <div class="flex-1 min-w-0">
                <div class="text-sm font-semibold text-white truncate">${h.esc(r.title)}</div>
                <div class="text-[11px] text-slate-400 truncate">${h.esc(r.source || 'Sonos')}</div>
              </div>
              <button data-play-recent="${idx}" class="touch-target rounded-xl bg-sky-400 text-slate-950">${icons.get('play', 'w-4 h-4 ml-0.5')}</button>
            </div>
          `
          )
          .join('')}
      </div>
    `;
  }

  function bindBrowseEvents(container, state, h) {
    const roomSelect = container.querySelector('#browse-room-select');
    if (roomSelect) {
      roomSelect.onchange = () => {
        if (roomSelect.value) {
          if (typeof h.selectZone === 'function') h.selectZone(roomSelect.value);
          else state.selectedZoneId = roomSelect.value;
          h.renderCurrentTab();
        }
      };
    }

    container.querySelectorAll('[data-fav-filter]').forEach((btn) => {
      btn.onclick = async () => {
        state.favFilter = btn.dataset.favFilter;
        h.renderCurrentTab();
        if (state.favFilter === 'ytm') {
          await initYtmTab(state, h);
        } else if (state.favFilter === 'radio' && (!state.radioStations || state.radioStations.length === 0)) {
          await loadRadio(state, h);
        } else if (state.favFilter === 'library' && (!state.libraryItems || state.libraryItems.length === 0)) {
          await loadLibrary(state, h, 'A:ARTIST', 'Artists', true);
        }
      };
    });

    // Native Paid YouTube Music (SMAPI sid=284)
    const ytmStartBtn = container.querySelector('#btn-ytm-start-link');
    if (ytmStartBtn) {
      ytmStartBtn.onclick = async () => {
        ytmStartBtn.disabled = true;
        ytmStartBtn.textContent = 'Requesting Google login link…';
        try {
          state.ytmPendingLink = await api.startYtmLink();
          h.renderCurrentTab();
        } catch (err) {
          h.toast(err.message, 'error');
          ytmStartBtn.disabled = false;
          ytmStartBtn.textContent = 'Connect Paid YouTube Music';
        }
      };
    }

    const ytmCompleteBtn = container.querySelector('#btn-ytm-complete-link');
    if (ytmCompleteBtn) {
      ytmCompleteBtn.onclick = async () => {
        if (!state.ytmPendingLink) return;
        ytmCompleteBtn.disabled = true;
        ytmCompleteBtn.textContent = 'Completing link…';
        try {
          await api.completeYtmLink(state.ytmPendingLink.linkCode);
          state.ytmLinked = true;
          state.ytmPendingLink = null;
          h.toast('YouTube Music connected!', 'success');
          await loadYtmFolder(state, h, 'root', 'My YouTube Music', true);
        } catch (err) {
          h.toast(err.message, 'error');
          ytmCompleteBtn.disabled = false;
          ytmCompleteBtn.textContent = "I've Signed In — Finish Connection";
        }
      };
    }

    const ytmUnlinkBtn = container.querySelector('#btn-ytm-unlink');
    if (ytmUnlinkBtn) {
      ytmUnlinkBtn.onclick = async () => {
        await api.unlinkYtm();
        state.ytmLinked = false;
        state.ytmBrowseItems = [];
        state.ytmSearchResults = [];
        h.renderCurrentTab();
        h.toast('YouTube Music unlinked', 'info');
      };
    }

    const ytmForm = container.querySelector('#ytm-search-form');
    if (ytmForm) {
      ytmForm.onsubmit = async (e) => {
        e.preventDefault();
        state.ytmQuery = document.getElementById('ytm-search-input').value.trim();
        if (!state.ytmQuery) return h.renderCurrentTab();
        await runYtmSearch(state, h);
      };
    }

    container.querySelectorAll('[data-ytm-cat]').forEach((btn) => {
      btn.onclick = async () => {
        state.ytmCategory = btn.dataset.ytmCat;
        if ((state.ytmQuery || '').trim()) {
          await runYtmSearch(state, h);
        } else {
          h.renderCurrentTab();
        }
      };
    });

    const ytmClearBtn = container.querySelector('#btn-ytm-clear-search');
    if (ytmClearBtn) {
      ytmClearBtn.onclick = () => {
        state.ytmQuery = '';
        h.renderCurrentTab();
      };
    }

    const ytmBackBtn = container.querySelector('#btn-ytm-back');
    if (ytmBackBtn) {
      ytmBackBtn.onclick = () => {
        if (state.ytmStack && state.ytmStack.length > 1) {
          state.ytmStack.pop();
          const top = state.ytmStack[state.ytmStack.length - 1];
          loadYtmFolder(state, h, top.id, top.label, false, false);
        }
      };
    }

    const isYtmSearch = Boolean((state.ytmQuery || '').trim());
    const ytmItems = isYtmSearch ? state.ytmSearchResults || [] : state.ytmBrowseItems || [];

    const playYtm = async (item, mode) => {
      const zone = h.getSelectedZone();
      if (!item || !zone) return h.toast('No speaker available', 'error');
      try {
        const res = await api.playYtm(zone.coordinatorUuid, {
          id: item.id,
          itemType: item.itemType,
          title: item.title,
          artist: item.artist,
          album: item.album,
          albumArtUrl: item.albumArtUrl,
          mode,
        });
        if (res.zones) state.zones = res.zones;
        h.toast(
          mode === 'play' ? `Playing "${item.title}"` : `Added "${item.title}" to queue`,
          'success'
        );
        if (mode === 'play') h.switchTab('now-playing');
      } catch (err) {
        h.toast(err.message, 'error');
      }
    };

    container.querySelectorAll('[data-ytm-open]').forEach((btn) => {
      btn.onclick = () => {
        const it = ytmItems[Number(btn.dataset.ytmOpen)];
        if (!it) return;
        if (it.isContainer) {
          state.ytmQuery = '';
          loadYtmFolder(state, h, it.id, it.title, false, true);
        } else {
          playYtm(it, 'play');
        }
      };
    });

    container.querySelectorAll('[data-ytm-play]').forEach((btn) => {
      btn.onclick = () => playYtm(ytmItems[Number(btn.dataset.ytmPlay)], 'play');
    });

    container.querySelectorAll('[data-ytm-queue]').forEach((btn) => {
      btn.onclick = () => playYtm(ytmItems[Number(btn.dataset.ytmQueue)], 'queue');
    });

    const streamBtn = container.querySelector('#btn-custom-stream');
    if (streamBtn) streamBtn.onclick = h.openCustomStreamModal;

    const searchInput = container.querySelector('#fav-search');
    if (searchInput) {
      searchInput.oninput = () => {
        state.favSearch = searchInput.value;
        const caret = searchInput.selectionStart;
        h.renderCurrentTab();
        const next = document.getElementById('fav-search');
        if (next) {
          next.focus();
          next.setSelectionRange(caret, caret);
        }
      };
    }

    // Pinned bookmarks
    container.querySelectorAll('[data-play-bookmark]').forEach((btn) => {
      btn.onclick = async () => {
        const b = (state.bookmarks || []).find((x) => String(x.id) === btn.dataset.playBookmark);
        const zone = h.getSelectedZone();
        if (!b || !zone) return h.toast('No active speaker', 'error');
        try {
          let res;
          if (b.kind === 'youtube') {
            h.toast(`Loading YouTube "${b.title}"...`, 'info');
            res = await api.playYoutube(zone.coordinatorUuid, {
              url: b.uri,
              title: b.title,
              albumArtUrl: b.album_art_url,
            });
          } else if (b.kind === 'radio' || b.kind === 'stream') {
            res = await api.playStream(zone.coordinatorUuid, b.uri, b.title);
          } else {
            res = await api.playFavorite(zone.coordinatorUuid, {
              uri: b.uri,
              title: b.title,
              albumArtUrl: b.album_art_url,
            });
          }
          if (res && res.zones) state.zones = res.zones;
          h.toast(`Playing "${b.title}"`, 'success');
          h.switchTab('now-playing');
        } catch (err) {
          h.toast(err.message, 'error');
        }
      };
    });

    container.querySelectorAll('[data-del-bookmark]').forEach((btn) => {
      btn.onclick = async () => {
        await api.deleteBookmark(btn.dataset.delBookmark);
        state.bookmarks = (state.bookmarks || []).filter(
          (b) => String(b.id) !== btn.dataset.delBookmark
        );
        h.renderCurrentTab();
        h.toast('Bookmark removed', 'info');
      };
    });

    // Sonos Favorites
    const q = (state.favSearch || '').trim().toLowerCase();
    const visibleFavs = (state.favorites || []).filter(
      (f) => !q || `${f.title} ${f.description || ''} ${f.source || ''}`.toLowerCase().includes(q)
    );
    container.querySelectorAll('[data-play-fav-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = visibleFavs[Number(btn.dataset.playFavIdx)];
        const zone = h.getSelectedZone();
        if (!item || !zone) return h.toast('No speaker available', 'error');
        try {
          const res = await api.playFavorite(zone.coordinatorUuid, item);
          if (res.zones) state.zones = res.zones;
          h.toast(`Playing "${item.title}"`, 'success');
          h.switchTab('now-playing');
        } catch (err) {
          h.toast(err.message, 'error');
        }
      };
    });

    container.querySelectorAll('[data-queue-fav-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = visibleFavs[Number(btn.dataset.queueFavIdx)];
        const zone = h.getSelectedZone();
        if (!item || !zone) return;
        try {
          await api.addToQueue(zone.coordinatorUuid, {
            uri: item.uri,
            metadata: item.metadata || '',
            title: item.title,
          });
          h.toast(`Added "${item.title}" to queue`, 'success');
        } catch (err) {
          h.toast(err.message, 'error');
        }
      };
    });

    // Live Radio
    const radioForm = container.querySelector('#radio-search-form');
    if (radioForm) {
      radioForm.onsubmit = async (e) => {
        e.preventDefault();
        state.radioQuery = document.getElementById('radio-search-input').value.trim();
        await loadRadio(state, h);
      };
    }

    container.querySelectorAll('[data-radio-genre]').forEach((btn) => {
      btn.onclick = async () => {
        state.radioTag = btn.dataset.radioGenre;
        state.radioQuery = '';
        await loadRadio(state, h);
      };
    });

    container.querySelectorAll('[data-radio-play]').forEach((btn) => {
      btn.onclick = async () => {
        const st = (state.radioStations || [])[Number(btn.dataset.radioPlay)];
        const zone = h.getSelectedZone();
        if (!st || !zone) return h.toast('No speaker available', 'error');
        try {
          const res = await api.playStream(zone.coordinatorUuid, st.uri, st.title);
          if (res.zones) state.zones = res.zones;
          h.toast(`Playing ${st.title}`, 'success');
          h.switchTab('now-playing');
        } catch (err) {
          h.toast(err.message, 'error');
        }
      };
    });

    container.querySelectorAll('[data-radio-pin]').forEach((btn) => {
      btn.onclick = async () => {
        const st = (state.radioStations || [])[Number(btn.dataset.radioPin)];
        if (!st) return;
        const res = await api.saveBookmark({
          title: st.title,
          kind: 'radio',
          uri: st.uri,
          subtitle: st.country || 'Live Radio',
          albumArtUrl: st.albumArtUrl,
        });
        if (res.bookmark) {
          state.bookmarks = [
            res.bookmark,
            ...(state.bookmarks || []).filter((b) => b.id !== res.bookmark.id),
          ];
        }
        h.toast(`Pinned "${st.title}"`, 'success');
      };
    });

    // YouTube
    const ytForm = container.querySelector('#yt-search-form');
    if (ytForm) {
      ytForm.onsubmit = async (e) => {
        e.preventDefault();
        const val = document.getElementById('yt-search-input').value.trim();
        state.ytQuery = val;
        if (!val) return;
        // Direct YouTube URL? Play right away!
        if (/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(val)) {
          const zone = h.getSelectedZone();
          if (!zone) return h.toast('No speaker available', 'error');
          try {
            h.toast('Starting YouTube audio stream...', 'info');
            const res = await api.playYoutube(zone.coordinatorUuid, {
              url: val,
              title: 'YouTube Stream',
            });
            if (res.zones) state.zones = res.zones;
            h.toast('Playing YouTube audio!', 'success');
            h.switchTab('now-playing');
          } catch (err) {
            h.toast(err.message, 'error');
          }
          return;
        }

        state.ytLoading = true;
        h.renderCurrentTab();
        try {
          const res = await api.searchYoutube(val);
          state.ytResults = res.results || [];
        } catch (err) {
          h.toast(err.message, 'error');
          state.ytResults = [];
        } finally {
          state.ytLoading = false;
          h.renderCurrentTab();
        }
      };
    }

    const bindYtAction = (attr, mode) => {
      container.querySelectorAll(`[${attr}]`).forEach((btn) => {
        btn.onclick = async () => {
          const item = (state.ytResults || [])[Number(btn.getAttribute(attr))];
          const zone = h.getSelectedZone();
          if (!item || !zone) return h.toast('No speaker available', 'error');
          const origText = btn.textContent;
          btn.disabled = true;
          btn.textContent = mode === 'play' ? 'Loading…' : 'Adding…';
          try {
            h.toast(
              mode === 'play' ? `Preparing "${item.title}"…` : `Queueing "${item.title}"…`,
              'info'
            );
            const res = await api.playYoutube(zone.coordinatorUuid, {
              url: item.url,
              title: item.title,
              mode,
              albumArtUrl: item.thumbnail,
            });
            if (res.zones) state.zones = res.zones;
            h.toast(
              mode === 'play' ? `Playing "${item.title}"` : `Added "${item.title}" to queue`,
              'success'
            );
            if (mode === 'play') h.switchTab('now-playing');
          } catch (err) {
            h.toast(err.message, 'error');
          } finally {
            btn.disabled = false;
            btn.textContent = origText;
          }
        };
      });
    };
    bindYtAction('data-yt-play', 'play');
    bindYtAction('data-yt-next', 'next');
    bindYtAction('data-yt-queue', 'queue');

    container.querySelectorAll('[data-yt-pin]').forEach((btn) => {
      btn.onclick = async () => {
        const item = (state.ytResults || [])[Number(btn.dataset.ytPin)];
        if (!item) return;
        const res = await api.saveBookmark({
          title: item.title,
          kind: 'youtube',
          uri: item.url,
          subtitle: item.channel || 'YouTube',
          albumArtUrl: item.thumbnail,
        });
        if (res.bookmark) {
          state.bookmarks = [
            res.bookmark,
            ...(state.bookmarks || []).filter((b) => b.id !== res.bookmark.id),
          ];
        }
        h.toast(`Pinned "${item.title}"`, 'success');
      };
    });

    // Playlists
    container.querySelectorAll('[data-play-pl-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = (state.playlists || [])[Number(btn.dataset.playPlIdx)];
        const zone = h.getSelectedZone();
        if (!item || !zone) return;
        const res = await api.playFavorite(zone.coordinatorUuid, item);
        if (res.zones) state.zones = res.zones;
        h.toast(`Playing "${item.title}"`, 'success');
        h.switchTab('now-playing');
      };
    });

    container.querySelectorAll('[data-queue-pl-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = (state.playlists || [])[Number(btn.dataset.queuePlIdx)];
        const zone = h.getSelectedZone();
        if (!item || !zone) return;
        await api.addToQueue(zone.coordinatorUuid, {
          uri: item.uri,
          metadata: item.metadata || '',
          title: item.title,
        });
        h.toast(`Added "${item.title}" to queue`, 'success');
      };
    });

    // NAS Library
    container.querySelectorAll('[data-lib-root]').forEach((btn) => {
      btn.onclick = () =>
        loadLibrary(state, h, btn.dataset.libRoot, btn.dataset.libLabel, true);
    });

    const backBtn = container.querySelector('#btn-lib-back');
    if (backBtn) {
      backBtn.onclick = () => {
        if (state.libraryStack && state.libraryStack.length > 1) {
          state.libraryStack.pop();
          const top = state.libraryStack[state.libraryStack.length - 1];
          loadLibrary(state, h, top.id, top.label, false, false);
        }
      };
    }

    container.querySelectorAll('[data-lib-open]').forEach((btn) => {
      btn.onclick = () => {
        const item = (state.libraryItems || [])[Number(btn.dataset.libOpen)];
        if (!item) return;
        if (item.isContainer) {
          loadLibrary(state, h, item.id, item.title, false, true);
        } else if (item.uri) {
          const zone = h.getSelectedZone();
          if (zone) {
            api.playFavorite(zone.coordinatorUuid, {
              uri: item.uri,
              title: item.title,
              source: 'Library',
            }).then((res) => {
              if (res.zones) state.zones = res.zones;
              h.toast(`Playing "${item.title}"`, 'success');
              h.switchTab('now-playing');
            });
          }
        }
      };
    });

    container.querySelectorAll('[data-lib-play]').forEach((btn) => {
      btn.onclick = async () => {
        const item = (state.libraryItems || [])[Number(btn.dataset.libPlay)];
        const zone = h.getSelectedZone();
        if (!item || !zone || !item.uri) return;
        const res = await api.playFavorite(zone.coordinatorUuid, {
          uri: item.uri,
          title: item.title,
          source: 'Library',
        });
        if (res.zones) state.zones = res.zones;
        h.toast(`Playing "${item.title}"`, 'success');
        h.switchTab('now-playing');
      };
    });

    container.querySelectorAll('[data-lib-queue]').forEach((btn) => {
      btn.onclick = async () => {
        const item = (state.libraryItems || [])[Number(btn.dataset.libQueue)];
        const zone = h.getSelectedZone();
        if (!item || !zone || !item.uri) return;
        await api.addToQueue(zone.coordinatorUuid, { uri: item.uri, title: item.title });
        h.toast(`Added "${item.title}" to queue`, 'success');
      };
    });

    // Recently played
    container.querySelectorAll('[data-play-recent]').forEach((btn) => {
      btn.onclick = async () => {
        const r = (state.recentlyPlayed || [])[Number(btn.dataset.playRecent)];
        const zone = h.getSelectedZone();
        if (!r || !zone) return;
        const res = await api.playFavorite(zone.coordinatorUuid, {
          uri: r.uri,
          metadata: r.metadata || '',
          title: r.title,
          source: r.source || 'Recent',
          albumArtUrl: r.album_art_url,
        });
        if (res.zones) state.zones = res.zones;
        h.toast(`Playing "${r.title}"`, 'success');
        h.switchTab('now-playing');
      };
    });
  }

  async function initYtmTab(state, h) {
    try {
      const st = await api.getYtmStatus();
      state.ytmLinked = Boolean(st && st.linked);
      if (state.ytmLinked && (!state.ytmBrowseItems || state.ytmBrowseItems.length === 0)) {
        await loadYtmFolder(state, h, 'root', 'My YouTube Music', true);
      } else {
        h.renderCurrentTab();
      }
    } catch (err) {
      h.toast(err.message, 'error');
    }
  }

  async function loadYtmFolder(state, h, id, label, resetStack = false, push = false) {
    if (resetStack || !state.ytmStack) {
      state.ytmStack = [{ id, label }];
    } else if (push) {
      state.ytmStack.push({ id, label });
    }
    state.ytmLoading = true;
    h.renderCurrentTab();
    try {
      const res = await api.browseYtm(id);
      state.ytmBrowseItems = res.items || [];
    } catch (err) {
      h.toast(err.message, 'error');
      state.ytmBrowseItems = [];
    } finally {
      state.ytmLoading = false;
      h.renderCurrentTab();
    }
  }

  async function runYtmSearch(state, h) {
    state.ytmLoading = true;
    h.renderCurrentTab();
    try {
      const res = await api.searchYtm(state.ytmQuery, state.ytmCategory || 'tracks');
      state.ytmSearchResults = res.items || [];
    } catch (err) {
      h.toast(err.message, 'error');
      state.ytmSearchResults = [];
    } finally {
      state.ytmLoading = false;
      h.renderCurrentTab();
    }
  }

  async function loadRadio(state, h) {
    state.radioLoading = true;
    h.renderCurrentTab();
    try {
      const res = await api.searchRadio({
        q: state.radioQuery || '',
        tag: state.radioTag || 'top',
      });
      state.radioStations = res.stations || [];
    } catch (err) {
      h.toast(err.message, 'error');
      state.radioStations = [];
    } finally {
      state.radioLoading = false;
      h.renderCurrentTab();
    }
  }

  async function loadLibrary(state, h, objectId, label, resetStack = false, push = false) {
    if (resetStack || !state.libraryStack) {
      state.libraryStack = [{ id: objectId, label }];
    } else if (push) {
      state.libraryStack.push({ id: objectId, label });
    }
    state.libraryLoading = true;
    h.renderCurrentTab();
    try {
      const res = await api.browseLibrary(objectId);
      state.libraryItems = res.items || [];
    } catch (err) {
      h.toast(err.message, 'error');
      state.libraryItems = [];
    } finally {
      state.libraryLoading = false;
      h.renderCurrentTab();
    }
  }

  function openIntercomModal(state, h) {
    const rooms = h.allRoomsList();
    const html = `
      <form id="intercom-form" class="space-y-4">
        <p class="text-xs text-slate-400">Broadcast a spoken voice announcement. Sonos automatically pauses music, speaks your message, and resumes playback.</p>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Message</label>
          <textarea id="intercom-text" name="text" rows="2" maxlength="200" required placeholder="e.g. Dinner is ready!" class="input-field resize-none"></textarea>
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${INTERCOM_PRESETS.map(
            (msg) =>
              `<button type="button" data-intercom-preset="${h.esc(msg)}" class="text-xs px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200">${h.esc(msg)}</button>`
          ).join('')}
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Speak On</label>
            <select name="targetUuid" class="input-field">
              <option value="all">All Rooms</option>
              ${rooms.map((r) => `<option value="${h.esc(r.uuid)}">${h.esc(r.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Volume (optional)</label>
            <input name="volume" type="number" min="10" max="100" value="45" class="input-field" />
          </div>
        </div>
        <button id="btn-intercom-send" type="submit" class="btn-primary w-full">
          ${icons.get('megaphone')} Broadcast Announcement
        </button>
      </form>
    `;

    h.openModal('Home Intercom', html, (root) => {
      const textEl = root.querySelector('#intercom-text');
      root.querySelectorAll('[data-intercom-preset]').forEach((btn) => {
        btn.onclick = () => {
          textEl.value = btn.dataset.intercomPreset;
        };
      });
      root.querySelector('#intercom-form').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        const btn = root.querySelector('#btn-intercom-send');
        btn.disabled = true;
        btn.textContent = 'Broadcasting…';
        try {
          await api.announce({
            text: f.text.value,
            targetUuid: f.targetUuid.value,
            volume: f.volume.value !== '' ? Number(f.volume.value) : undefined,
          });
          h.closeModal();
          h.toast('Announcement sent!', 'success');
        } catch (err) {
          h.toast(err.message, 'error');
          btn.disabled = false;
          btn.textContent = 'Broadcast Announcement';
        }
      };
    });
  }

  function openTransferModal(zone, state, h) {
    const others = h.allRoomsList().filter((r) => r.uuid !== zone.coordinatorUuid);
    const html =
      others.length === 0
        ? '<p class="text-sm text-slate-400">No other rooms available to transfer to.</p>'
        : `
      <p class="text-xs text-slate-400">Move what's playing on <strong class="text-white">${h.esc(zone.name)}</strong> to another room:</p>
      <div class="space-y-2">
        ${others
          .map(
            (r) => `
            <button data-transfer-to="${h.esc(r.uuid)}" class="w-full p-3.5 rounded-2xl bg-white/6 hover:bg-sky-500/20 border border-white/10 flex items-center justify-between text-left min-h-[52px]">
              <div>
                <div class="text-sm font-semibold text-white">${h.esc(r.name)}</div>
                <div class="text-xs text-slate-400">${h.esc(r.model || 'Sonos')}</div>
              </div>
              <span class="text-sky-400">${icons.get('transfer')}</span>
            </button>
          `
          )
          .join('')}
      </div>
    `;

    h.openModal('Move Music to Room', html, (root) => {
      root.querySelectorAll('[data-transfer-to]').forEach((btn) => {
        btn.onclick = async () => {
          const targetUuid = btn.dataset.transferTo;
          try {
            const res = await api.transferPlayback(zone.coordinatorUuid, targetUuid);
            if (res.zones) state.zones = res.zones;
            state.selectedZoneId = targetUuid;
            h.closeModal();
            h.renderCurrentTab();
            h.toast('Playback moved!', 'success');
          } catch (err) {
            h.toast(err.message, 'error');
          }
        };
      });
    });
  }

  function renderAlarmsSection(state, h) {
    const alarms = state.alarms || [];
    const roomsByUuid = Object.fromEntries(h.allRoomsList().map((r) => [r.uuid, r.name]));

    return `
      <section class="pt-3 space-y-3">
        <div class="flex items-center gap-2">
          <span class="text-sky-400">${icons.get('bell')}</span>
          <div>
            <h3 class="text-base font-bold text-white">Native Sonos Alarms</h3>
            <p class="text-xs text-slate-400">Alarms stored directly on your Sonos speakers</p>
          </div>
        </div>
        ${
          alarms.length === 0
            ? '<div class="glass-card rounded-3xl p-5 text-center text-xs text-slate-400">No native Sonos alarms configured.</div>'
            : `<div class="space-y-2.5">
                ${alarms
                  .map(
                    (a) => `
                    <div class="glass-card rounded-2xl p-4 flex items-center justify-between gap-3 ${a.enabled ? '' : 'opacity-65'}">
                      <div class="min-w-0">
                        <div class="flex items-baseline gap-2">
                          <span class="text-xl font-bold font-mono text-white">${h.esc(String(a.startTime || '').slice(0, 5))}</span>
                          <span class="text-xs text-sky-300 font-medium">${h.esc(a.recurrence || '')}</span>
                        </div>
                        <div class="text-xs text-slate-300 truncate">${h.esc(roomsByUuid[a.roomUuid] || 'Sonos Room')} • Vol ${a.volume}%</div>
                        <div class="text-[11px] text-slate-400 truncate">${h.esc(a.programTitle || 'Chime')}</div>
                      </div>
                      ${
                        h.isAdmin()
                          ? `<button data-toggle-alarm="${a.id}" data-enabled="${a.enabled ? '1' : '0'}" class="w-12 h-7 rounded-full transition relative shrink-0 ${
                              a.enabled ? 'bg-sky-500' : 'bg-white/15'
                            }">
                              <span class="absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                                a.enabled ? 'left-6' : 'left-1'
                              }"></span>
                            </button>`
                          : `<span class="text-xs px-2 py-1 rounded-full ${a.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-slate-400'}">${a.enabled ? 'On' : 'Off'}</span>`
                      }
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </section>
    `;
  }

  function bindAlarmsEvents(container, state, h) {
    container.querySelectorAll('[data-toggle-alarm]').forEach((btn) => {
      btn.onclick = async () => {
        const next = btn.dataset.enabled !== '1';
        try {
          const res = await api.toggleAlarm(btn.dataset.toggleAlarm, next);
          state.alarms = res.alarms || state.alarms;
          h.renderCurrentTab();
          h.toast(`Sonos alarm ${next ? 'enabled' : 'disabled'}`, 'success');
        } catch (err) {
          h.toast(err.message, 'error');
        }
      };
    });
  }

  window.SonosBrowse = {
    renderBrowse,
    bindBrowseEvents,
    openIntercomModal,
    openTransferModal,
    renderAlarmsSection,
    bindAlarmsEvents,
  };
})();
