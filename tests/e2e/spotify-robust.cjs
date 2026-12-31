// Spotify edge cases (all mocked): a brief "nothing playing" keeps the song's chart and score,
// lyrics for an old song never replace the new song's, an expired token is refreshed without
// a "Nothing playing" blink, Loop line ignores a stale position right after seeking, and a
// "too many requests" answer pauses polling.
// node tests/e2e/spotify-robust.cjs
const path = require('path');
const { test, fakeSpotifyLogin, trackJson, EXAMPLES } = require('./lib.cjs');

test('spotify-robust', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  // a scripted Spotify: mode decides what /currently-playing answers
  const sp = { mode: 'play', id: 'trkA', name: 'Song A', base: Date.now(), startPos: 2000, calls: 0, seeks: [], stale: 0, tokens: 0, after429: 0, seek401Once: false, omitExpires: false };
  const pos = () => sp.startPos + (Date.now() - sp.base);
  await p.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => {
    sp.calls++;
    if (sp.mode === 'gap') return r.fulfill({ status: 204, body: '' });
    if (sp.mode === 'episode') return r.fulfill({ json: { is_playing: true, progress_ms: 5000, item: { type: 'episode', id: 'ep1', name: 'Episode 1', show: { name: 'Pod' } } } });
    if (sp.mode === 'noartists') return r.fulfill({ json: { is_playing: true, progress_ms: 2000, item: { type: 'track', id: 'trkNoArt', name: 'No Artists Track', duration_ms: 120000 } } });
    if (sp.mode === '401once') { sp.mode = 'play'; return r.fulfill({ status: 401, json: { error: { status: 401 } } }); }
    if (sp.mode === '429') { sp.after429++; return r.fulfill({ status: 429, headers: { 'Retry-After': '4' }, json: {} }); }
    // right after a seek, report the position from before it for a while (Spotify's lag)
    if (sp.stale > 0) { sp.stale--; return r.fulfill({ json: trackJson(sp.id, sp.name, sp.preSeek + (Date.now() - sp.preSeekAt)) }); }
    r.fulfill({ json: trackJson(sp.id, sp.name, pos(), sp.uri ? { item: { id: null, uri: sp.uri, name: sp.name, duration_ms: 200000, artists: [{ name: 'A' }], album: { name: 'B', images: [] } } } : {}) });
  });
  await p.route('https://api.spotify.com/v1/me/player/seek**', (r) => {
    if (sp.seek401Once) { sp.seek401Once = false; return r.fulfill({ status: 401, json: { error: { status: 401 } } }); }
    const ms = +new URL(r.request().url()).searchParams.get('position_ms');
    sp.seeks.push(ms);
    sp.preSeek = pos(); sp.preSeekAt = Date.now(); sp.stale = 2;
    sp.startPos = ms; sp.base = Date.now();
    r.fulfill({ status: 204, body: '' });
  });
  await p.route('https://accounts.spotify.com/api/token', (r) => {
    sp.tokens++;
    if (sp.tokenMode === '429') return r.fulfill({ status: 429, headers: { 'Retry-After': '4' }, json: { error: 'rate_limit' } });
    if (sp.tokenMode === 'revoked') return r.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Refresh token revoked' } });
    if (sp.omitExpires) { sp.omitExpires = false; return r.fulfill({ json: { access_token: 'a3' } }); }
    if (sp.noAccessToken) { sp.noAccessToken = false; return r.fulfill({ json: { expires_in: 3600 } }); }
    r.fulfill({ json: { access_token: 'a2', expires_in: 3600 } });
  });
  // LRCLIB: Song A's lyrics arrive slowly, Song B's at once
  await p.route('https://lrclib.net/**', async (r) => {
    const u = r.request().url();
    if (/track_name=Song\+A/.test(u)) { await sleep(2500); return r.fulfill({ json: { syncedLyrics: '[00:01.00]old song words\n[00:30.00]more old' } }); }
    r.fulfill({ json: { syncedLyrics: '[00:01.00]new song words\n[00:30.00]more new' } });
  });
  await p.goto(url);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('outDelay', '300'); }); // Bluetooth-like speaker delay
  await fakeSpotifyLogin(p);
  await p.reload();
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkA');

  // 1. lyrics race: switch to Song B while Song A's lyrics are still loading
  sp.id = 'trkB'; sp.name = 'Song B';
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkB', null, { timeout: 5000 });
  await sleep(3200); // Song A's slow answer arrives during this wait
  const lyr = await p.evaluate(() => window.__state.lyrics && window.__state.lyrics[0].text);
  check("old song's late lyrics don't replace the new song's", lyr === 'new song words', lyr);

  // 2. brief "nothing playing": chart, score and loop survive when the same song comes back
  await p.setInputFiles('#usfile', path.join(EXAMPLES, 'warmup-scale.txt'));
  await p.waitForFunction(() => window.__state.chart);
  await p.evaluate(() => { window.__state.hits.set(0, { good: 5, total: 5, near: 5, sum: 0, sq: 0, trace: [] }); });
  sp.mode = 'gap';
  await p.waitForFunction(() => !window.__state.track, null, { timeout: 5000 });
  check('gap shows Nothing playing', /Nothing playing/.test(await p.textContent('#np')));
  sp.mode = 'play';
  await p.waitForFunction(() => window.__state.track, null, { timeout: 5000 });
  const kept = await p.evaluate(() => ({ chart: !!window.__state.chart, hits: window.__state.hits.size }));
  check('same song after a gap keeps its chart and score', kept.chart && kept.hits === 1, JSON.stringify(kept));
  check('now playing shown again after the gap', /Song B/.test(await p.textContent('#np')));

  // 3. expired token: one 401 -> refresh and retry, no "Nothing playing"
  const tokensBefore = sp.tokens;
  await p.evaluate(() => { window.__npSeen = []; new MutationObserver(() => window.__npSeen.push(document.getElementById('np').textContent)).observe(document.getElementById('np'), { childList: true, subtree: true, characterData: true }); });
  sp.mode = '401once';
  await p.waitForFunction(() => localStorage.getItem('sp_access') === 'a2', null, { timeout: 5000 });
  await sleep(1700);
  const seen = await p.evaluate(() => window.__npSeen);
  check('401 refreshes the token', sp.tokens === tokensBefore + 1, sp.tokens - tokensBefore);
  check('401 never blinks "Nothing playing" or resets the song', !seen.some((t) => /Nothing playing/.test(t)) && (await p.evaluate(() => window.__state.hits.size)) === 1, JSON.stringify(seen));

  // 4. Loop line with a stale position after the seek: exactly one seek per pass
  await p.evaluate(() => { window.__state.hits.clear(); });
  sp.startPos = 3000; sp.base = Date.now(); // song time 3 s: inside the warm-up's first line
  await p.waitForFunction(() => { const s = window.__state, t = s.track; return t && Math.abs(t.progressMs + performance.now() - t.at - 3000) < 1500; }, null, { timeout: 5000 });
  await sleep(300);
  await p.click('#loop');
  const lp = await p.evaluate(() => window.__state.loop);
  check('loop set', !!lp, JSON.stringify(lp));
  if (lp) {
    // jump to just past the loop end so it fires now
    sp.startPos = lp.end + 900; sp.base = Date.now(); // heard 300 ms later, so song time = end + 600
    await p.waitForFunction(() => window.__state.track && window.__state.track.progressMs > window.__state.loop.end, null, { timeout: 5000 }).catch(() => {});
    await sleep(5000);
    check('loop seeks once, not again on the stale position', sp.seeks.length === 1, JSON.stringify(sp.seeks));
    // you hear the seek target 300 ms later, so seeking to start - 1500 gives the full 1.5 s lead-in
    check('seek goes 1.5 s before the line (speaker delay not added)', sp.seeks.length && Math.abs(sp.seeks[0] - (lp.start - 1500)) <= 5, sp.seeks[0]);
    await p.click('#loop');
  }

  // 5. 429: polling pauses for Retry-After (4 s) instead of every 1.5 s
  sp.mode = '429'; sp.after429 = 0;
  await sleep(5000);
  check('429 pauses polling', sp.after429 >= 1 && sp.after429 <= 2, sp.after429 + ' calls in 5 s');
  check('429 message shown', /slow down/.test(await p.textContent('#sp-status')));
  sp.mode = 'play';
  await sleep(3000);
  check('polling resumes after the pause', (await p.textContent('#sp-status')) === '');

  // 6. offsets are per song: B's offset doesn't carry over to C, and comes back with B
  await p.$eval('#offset', (el) => { el.value = '300'; el.dispatchEvent(new Event('input')); });
  await p.evaluate(() => { window.__state.loop = { start: 1000, end: 4000 }; document.getElementById('loop').textContent = 'Stop loop'; }); // a loop running
  sp.id = 'trkC'; sp.name = 'Song C';
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkC', null, { timeout: 5000 });
  check('a new song: the loop is gone and its button says "Loop line" again (23 Dec regression)', (await p.evaluate(() => window.__state.loop)) === null && (await p.textContent('#loop')) === 'Loop line', await p.textContent('#loop'));
  check('a new song starts at offset 0', (await p.evaluate(() => window.__state.offset)) === 0 && (await p.textContent('#offset-v')) === '0');
  sp.id = 'trkB'; sp.name = 'Song B';
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkB', null, { timeout: 5000 });
  check("back to B: B's offset restored", (await p.evaluate(() => window.__state.offset)) === 300);

  // 7. local files have no Spotify id (null): one after another must still count as a new song, with its own offset
  sp.id = null; sp.uri = 'spotify:local:A:B:Local+One:200'; sp.name = 'Local One';
  await p.waitForFunction(() => window.__state.track && window.__state.track.name === 'Local One', null, { timeout: 5000 });
  await p.$eval('#offset', (el) => { el.value = '200'; el.dispatchEvent(new Event('input')); });
  sp.uri = 'spotify:local:A:B:Local+Two:180'; sp.name = 'Local Two';
  await p.waitForFunction(() => window.__state.track && window.__state.track.name === 'Local Two', null, { timeout: 5000 });
  await sleep(500);
  const lt = await p.evaluate(() => ({ shown: window.__state.shownId, off: window.__state.offset, nul: localStorage.getItem('offset_null') }));
  check('a second local file is a new song (own id, offset 0)', lt.shown && /Local\+Two/.test(lt.shown) && lt.off === 0 && lt.nul === null, JSON.stringify(lt));
  sp.id = 'trkB'; sp.uri = null; sp.name = 'Song B';
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkB', null, { timeout: 5000 });

  // 7b. podcast episode (no item.artists): treated as nothing playing instead of crashing
  sp.mode = 'episode';
  await p.waitForFunction(() => !window.__state.track, null, { timeout: 5000 });
  check('podcast episode shows Nothing playing without crashing', /Nothing playing/.test(await p.textContent('#np')));
  sp.mode = 'noartists'; // a song without an artists list is still a song
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkNoArt', null, { timeout: 5000 });
  check('a track without artists is shown by its name', (await p.evaluate(() => window.__state.track.artist)) === '' && /No Artists Track/.test(await p.textContent('#np')));
  sp.mode = 'play';
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkB', null, { timeout: 5000 });

  // 7c. seek 401 once + missing expires_in: refreshes token, retries seek cleanly, and stores a valid expiry
  sp.seek401Once = true; sp.omitExpires = true; sp.seeks = [];
  const tokBeforeSeek = sp.tokens;
  await p.evaluate(async () => {
    const m = await import('/spotify.js');
    await m.seek(4500);
  });
  const expVal = Number(await p.evaluate(() => localStorage.getItem('sp_expires')));
  check('seek 401 refreshes token and retries once', sp.tokens === tokBeforeSeek + 1 && sp.seeks.length === 1 && sp.seeks[0] === 4500, `tokens +${sp.tokens - tokBeforeSeek}, seeks ${JSON.stringify(sp.seeks)}`);
  check('missing expires_in falls back to a valid future expiry (not NaN)', Number.isFinite(expVal) && expVal > Date.now() + 3000e3, String(expVal));
  sp.noAccessToken = true;
  const badTokErr = await p.evaluate(async () => {
    localStorage.setItem('sp_expires', '0');
    const m = await import('/spotify.js');
    try { await m.nowPlaying(); return ''; } catch (e) { return e.message; }
  });
  check('200 token response without access_token rejects without storing "undefined"', /no access token/i.test(badTokErr) && await p.evaluate(() => localStorage.getItem('sp_access') !== 'undefined'), badTokErr);

  // 7d. 429 on token refresh pauses polling instead of hammering /api/token every 1.5 s
  sp.tokenMode = '429'; sp.tokens = 0;
  await p.evaluate(() => localStorage.setItem('sp_expires', '0'));
  await sleep(3600);
  check('token 429 pauses refresh polling', sp.tokens === 1 && /slow down/.test(await p.textContent('#sp-status')), `${sp.tokens} token requests in 3.6 s`);
  sp.tokenMode = null;

  // 8. the refresh token was revoked: log out with a clear visible message instead of asking Spotify every 1.5 s forever
  sp.tokenMode = 'revoked'; sp.tokens = 0;
  await p.evaluate(() => localStorage.setItem('sp_expires', '0'));
  await sleep(5000);
  const st = await p.evaluate(() => {
    const el = document.getElementById('sp-status');
    return { refresh: localStorage.getItem('sp_refresh'), msg: el.textContent, visible: !el.closest('[hidden]') && el.offsetParent !== null, setup: !document.getElementById('sp-setup').hidden };
  });
  check('revoked login: logged out, visible reconnect message, setup shown', st.refresh === null && /Connect Spotify again/.test(st.msg) && st.visible && st.setup, JSON.stringify(st));
  check('revoked login: token endpoint not hammered', sp.tokens === 1, sp.tokens + ' token requests in 5 s');

  // 9. redirect callback without sp_verifier fails cleanly without sending an empty code_verifier
  sp.tokens = 0;
  const p2 = await newPage();
  p2.removeAllListeners('dialog');
  const msgs = [];
  p2.on('dialog', (d) => { msgs.push(d.message()); d.dismiss().catch(() => {}); });
  await p2.goto(url);
  await p2.evaluate(() => { localStorage.setItem('sp_client_id', 'x'); localStorage.removeItem('sp_verifier'); });
  await p2.goto(url + '?code=abc123');
  await p2.waitForTimeout(800);
  check('missing PKCE verifier: fails cleanly with no token request', sp.tokens === 0 && msgs.some((m) => /session was lost/i.test(m)), JSON.stringify({ tokens: sp.tokens, msgs }));
  await p2.close();

  // 10. loop seek hitting a revoked refresh token updates the UI immediately (not waiting for the next poll)
  const p3 = await newPage();
  p3.removeAllListeners('dialog');
  const p3msgs = [];
  p3.on('dialog', (d) => { p3msgs.push(d.message()); d.dismiss().catch(() => {}); });
  await p3.route('https://accounts.spotify.com/api/token', (r) => {
    sp.tokens++;
    return r.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Revoked' } });
  });
  await p3.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 5000, item: { id: 'trkC', name: 'Song C', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } },
  }));
  await p3.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00]song c words' } }));
  await p3.goto(url);
  await p3.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p3.reload();
  await p3.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkC' && performance.now() - window.__state.track.at < 400, null, { timeout: 5000 });
  sp.tokens = 0;
  await p3.evaluate(() => {
    localStorage.setItem('sp_expires', '0');
    window.__state.loop = { start: 1000, end: 2000, busy: false };
    document.getElementById('loop').textContent = 'Stop loop';
  });
  await p3.waitForFunction(() => !document.getElementById('sp-setup').hidden && document.getElementById('sp-on').hidden && localStorage.getItem('sp_refresh') === null, null, { timeout: 3000 });
  const l3 = await p3.evaluate(() => {
    const el = document.getElementById('sp-status');
    return { loop: window.__state.loop, btn: document.getElementById('loop').textContent, clock: !document.getElementById('clock-row').hidden, msg: el.textContent, visible: !el.closest('[hidden]') && el.offsetParent !== null };
  });
  check('loop seek on revoked login: alerts, clears loop, logs out with visible message immediately', p3msgs.some((m) => /Connect Spotify again/.test(m)) && l3.loop === null && l3.btn === 'Loop line' && l3.clock && /Connect Spotify again/.test(l3.msg) && l3.visible, JSON.stringify({ p3msgs, l3 }));
  await p3.close();

  // 11. pollSpotify hitting a revoked refresh token while a loop is active clears the loop without a late checkLoop alert
  const p4 = await newPage();
  p4.removeAllListeners('dialog');
  const p4msgs = [];
  p4.on('dialog', (d) => { p4msgs.push(d.message()); d.dismiss().catch(() => {}); });
  let p4tok = 0;
  await p4.route('https://accounts.spotify.com/api/token', (r) => {
    p4tok++;
    return r.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Revoked' } });
  });
  await p4.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 5000, item: { id: 'trkD', name: 'Song D', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } },
  }));
  await p4.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00]song d words' } }));
  await p4.goto(url);
  await p4.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p4.reload();
  await p4.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkD', null, { timeout: 5000 });
  // Trigger logout via poll (progress_ms 5000 < loop.end + 500 so checkLoop waits while poll hits 400)
  await p4.evaluate(() => {
    localStorage.setItem('sp_expires', '0');
    window.__state.loop = { start: 1000, end: 9000, busy: false };
    document.getElementById('loop').textContent = 'Stop loop';
  });
  await p4.waitForFunction(() => !document.getElementById('sp-setup').hidden && localStorage.getItem('sp_refresh') === null, null, { timeout: 4000 });
  await sleep(300);
  const l4 = await p4.evaluate(() => ({ loop: window.__state.loop, btn: document.getElementById('loop').textContent, msg: document.getElementById('sp-status').textContent }));
  check('pollSpotify on revoked login clears active loop without redundant alert', l4.loop === null && l4.btn === 'Loop line' && /Connect Spotify again/.test(l4.msg) && p4msgs.length === 0 && p4tok === 1, JSON.stringify({ l4, p4msgs, p4tok }));
  await p4.close();

  // 12. jumpTo seek finishing after the song changed does not overwrite the new song's progressMs
  const p5 = await newPage();
  let releaseSeek;
  const seekStarted = new Promise((res) => {
    p5.route('https://api.spotify.com/v1/me/player/seek**', async (r) => {
      res();
      await new Promise((ok) => { releaseSeek = ok; });
      return r.fulfill({ status: 204 });
    });
  });
  await p5.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 5000, item: { id: 'trkE', name: 'Song E', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } },
  }));
  await p5.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00]song e words' } }));
  await p5.goto(url);
  await p5.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p5.reload();
  await p5.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkE', null, { timeout: 5000 });
  await p5.evaluate(() => { window.__state.loop = { start: 2000, end: 2500, busy: false }; });
  await seekStarted;
  await p5.evaluate(() => {
    window.__state.track = { id: 'trkF', name: 'Song F', isPlaying: true, progressMs: 42000, at: performance.now() };
  });
  releaseSeek();
  await sleep(150);
  const tr5 = await p5.evaluate(() => ({ id: window.__state.track.id, ms: window.__state.track.progressMs, sg: window.__state.seekGuard }));
  check('seek finishing after track change keeps new track progressMs', tr5.id === 'trkF' && tr5.ms === 42000 && !tr5.sg, JSON.stringify(tr5));
  await p5.close();

  // 13. same-track poll refreshing state.track while sp.seek is in flight still updates progressMs and sets seekGuard
  const p6 = await newPage();
  let releaseSeek6;
  const seekStarted6 = new Promise((res) => {
    p6.route('https://api.spotify.com/v1/me/player/seek**', async (r) => {
      res();
      await new Promise((ok) => { releaseSeek6 = ok; });
      return r.fulfill({ status: 204 });
    });
  });
  await p6.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 5000, item: { id: 'trkG', name: 'Song G', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } },
  }));
  await p6.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00]song g words' } }));
  await p6.goto(url);
  await p6.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p6.reload();
  await p6.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkG' && performance.now() - window.__state.track.at < 400, null, { timeout: 5000 });
  await p6.evaluate(() => { window.__state.loop = { start: 2000, end: 2500, busy: false }; });
  await seekStarted6;
  await p6.evaluate(() => {
    window.__state.track = { id: 'trkG', name: 'Song G', isPlaying: true, progressMs: 5200, at: performance.now() };
  });
  releaseSeek6();
  await sleep(150);
  const tr6 = await p6.evaluate(() => ({ id: window.__state.track.id, ms: window.__state.track.progressMs, sg: !!window.__state.seekGuard }));
  check('seek finishing after same-track poll refresh still updates progressMs and sets seekGuard', tr6.id === 'trkG' && tr6.ms === 500 && tr6.sg, JSON.stringify(tr6));
  await p6.close();

  // 14. checkLoop hitting loggedOut after pollSpotify already logged out does not fire a redundant alert
  const p7 = await newPage();
  p7.removeAllListeners('dialog');
  const p7msgs = [];
  p7.on('dialog', (d) => { p7msgs.push(d.message()); d.dismiss().catch(() => {}); });
  let npCalls = 0, releaseHeldNp, heldNpStarted;
  const npHeld = new Promise((res) => { heldNpStarted = res; });
  await p7.route('https://accounts.spotify.com/api/token', (r) => r.fulfill({
    status: 400, json: { error: 'invalid_grant', error_description: 'Revoked' },
  }));
  await p7.route('https://api.spotify.com/v1/me/player/currently-playing', async (r) => {
    npCalls++;
    if (npCalls === 2) {
      heldNpStarted();
      await new Promise((ok) => { releaseHeldNp = ok; });
      return r.fulfill({ status: 401, json: { error: { status: 401, message: 'Revoked' } } });
    }
    return r.fulfill({ json: { is_playing: true, progress_ms: 5000, item: { id: 'trkH', name: 'Song H', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } } });
  });
  await p7.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00]song h words' } }));
  await p7.goto(url);
  await p7.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p7.reload();
  await p7.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkH' && performance.now() - window.__state.track.at < 400, null, { timeout: 5000 });
  await p7.evaluate(() => { window.__state.loop = { start: 2000, end: 2500, busy: false }; });
  await npHeld; // checkLoop's pre-seek nowPlaying() is now in flight
  await p7.evaluate(() => { localStorage.setItem('sp_expires', '0'); });
  await p7.waitForFunction(() => !document.getElementById('sp-setup').hidden && localStorage.getItem('sp_refresh') === null, null, { timeout: 4000 });
  releaseHeldNp();
  await sleep(250);
  check('checkLoop seeing loggedOut after pollSpotify already logged out skips redundant alert', p7msgs.length === 0, JSON.stringify({ p7msgs, npCalls }));
  await p7.close();

  // 15. A -> B -> A track switch does not let the first A lyrics lookup overwrite the fresh A lyrics
  const p8 = await newPage();
  let cur8 = 'trkA', lyrA = 0, releaseFirstA;
  const firstAStarted = new Promise((res) => {
    p8.route('https://lrclib.net/**', async (r) => {
      const u = r.request().url();
      if (/Song\+A|Song%20A/.test(u)) {
        lyrA++;
        if (lyrA === 1) {
          res();
          await new Promise((ok) => { releaseFirstA = ok; });
          return r.fulfill({ json: { syncedLyrics: '[00:01.00]stale a words' } });
        }
        return r.fulfill({ json: { syncedLyrics: '[00:01.00]fresh a words' } });
      }
      return r.fulfill({ json: { syncedLyrics: '[00:01.00]b words' } });
    });
  });
  await p8.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 5000, item: { id: cur8, name: cur8 === 'trkA' ? 'Song A' : 'Song B', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } },
  }));
  await p8.goto(url);
  await p8.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p8.reload();
  await firstAStarted;
  cur8 = 'trkB';
  await p8.waitForFunction(() => window.__state.shownId === 'trkB', null, { timeout: 4000 });
  cur8 = 'trkA';
  await p8.waitForFunction(() => window.__state.shownId === 'trkA' && window.__state.lyrics && window.__state.lyrics[0] && window.__state.lyrics[0].text === 'fresh a words', null, { timeout: 4000 });
  releaseFirstA();
  await sleep(200);
  const txt8 = await p8.evaluate(() => window.__state.lyrics && window.__state.lyrics[0] && window.__state.lyrics[0].text);
  check('A -> B -> A lyrics race keeps fresh A words', txt8 === 'fresh a words', String(txt8));
  await p8.close();

  // 16. logout() while a token refresh is in flight prevents the late response from restoring tokens
  const p9 = await newPage();
  let releaseTok9, tok9StartedResolve;
  const tok9Started = new Promise((res) => { tok9StartedResolve = res; });
  await p9.route('https://accounts.spotify.com/api/token', async (r) => {
    tok9StartedResolve();
    await new Promise((ok) => { releaseTok9 = ok; });
    return r.fulfill({ json: { access_token: 'late-access', refresh_token: 'late-refresh', expires_in: 3600 } });
  });
  await p9.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({ status: 204 }));
  await p9.goto(url);
  await p9.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'old-access');
    localStorage.setItem('sp_refresh', 'old-refresh');
    localStorage.setItem('sp_expires', '0');
  });
  await p9.reload();
  await tok9Started;
  await p9.evaluate(async () => { const m = await import('./spotify.js'); m.logout(); });
  releaseTok9();
  await sleep(250);
  const st9 = await p9.evaluate(() => ({ access: localStorage.getItem('sp_access'), refresh: localStorage.getItem('sp_refresh') }));
  check('logout during in-flight refresh keeps user logged out', st9.access === null && st9.refresh === null, JSON.stringify(st9));
  await p9.close();

  // 17. lyrics lookup resolving after entering an exercise does not write stale lyrics onto the exercise
  const p10 = await newPage();
  let releaseLyr10, lyr10StartedResolve;
  const lyr10Started = new Promise((res) => { lyr10StartedResolve = res; });
  await p10.route('https://lrclib.net/**', async (r) => {
    lyr10StartedResolve();
    await new Promise((ok) => { releaseLyr10 = ok; });
    return r.fulfill({ json: { syncedLyrics: '[00:01.00]stale track words' } });
  });
  await p10.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 5000, item: { id: 'trkJ', name: 'Song J', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 200000 } },
  }));
  await p10.goto(url);
  await p10.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p10.reload();
  await lyr10Started;
  await p10.selectOption('#exercise', 'examples/sustain.txt');
  await p10.waitForFunction(() => window.__state.exerciseMode && window.__state.chart && window.__state.chart.title === 'Sustain practice', null, { timeout: 4000 });
  releaseLyr10();
  await sleep(250);
  const st10 = await p10.evaluate(() => ({ ex: window.__state.exerciseMode, lyrics: window.__state.lyrics }));
  check('lyrics resolving during an exercise are discarded', st10.ex && st10.lyrics === null, JSON.stringify(st10));
  await p10.close();

  // 18. logout() while nowPlaying() is in flight prevents a late 401 from writing sp_expires='0' or a late 200 from returning a track
  const p11 = await newPage();
  let releaseNp11, np11StartedResolve;
  const np11Started = new Promise((res) => { np11StartedResolve = res; });
  await p11.route('https://api.spotify.com/v1/me/player/currently-playing', async (r) => {
    np11StartedResolve();
    await new Promise((ok) => { releaseNp11 = ok; });
    return r.fulfill({ status: 401, json: { error: { status: 401, message: 'expired' } } });
  });
  await p11.goto(url);
  await p11.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p11.reload();
  await np11Started;
  await p11.evaluate(async () => { const m = await import('./spotify.js'); m.logout(); });
  releaseNp11();
  await sleep(250);
  const st11 = await p11.evaluate(() => ({ expires: localStorage.getItem('sp_expires'), refresh: localStorage.getItem('sp_refresh'), access: localStorage.getItem('sp_access') }));
  check('logout during in-flight nowPlaying 401 leaves storage clean', st11.expires === null && st11.refresh === null && st11.access === null, JSON.stringify(st11));
  await p11.close();

  // 19. authorization_code exchange missing refresh_token throws a clear error instead of leaving half-saved tokens
  const p12 = await newPage();
  p12.removeAllListeners('dialog');
  let alerted12 = '';
  p12.on('dialog', (d) => { alerted12 = d.message(); d.dismiss().catch(() => {}); });
  await p12.route('https://accounts.spotify.com/api/token', (r) => r.fulfill({
    json: { access_token: 'only-access', expires_in: 3600 },
  }));
  await p12.goto(url);
  await p12.evaluate(() => { localStorage.setItem('sp_client_id', 'x'); localStorage.setItem('sp_verifier', 'v123'); });
  await p12.goto(url + '?code=goodcode');
  await sleep(300);
  const st12 = await p12.evaluate(() => ({ access: localStorage.getItem('sp_access'), refresh: localStorage.getItem('sp_refresh') }));
  check('authorization_code missing refresh_token shows error and saves nothing', /refresh token/i.test(alerted12) && st12.access === null && st12.refresh === null, JSON.stringify({ alerted12, st12 }));
  await p12.close();

  // 20. throwing localStorage.getItem for offset_/key_ must not abort onTrackChange or lyrics lookup
  const p13 = await newPage();
  await p13.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({
    json: { is_playing: true, progress_ms: 4000, item: { id: 'trkM', name: 'Song M', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration_ms: 180000 } },
  }));
  await p13.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00] Hello world' } }));
  await p13.addInitScript(() => {
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      if (k === 'offset_trkM' || k === 'key_trkM') throw new DOMException('blocked', 'SecurityError');
      return orig.call(this, k);
    };
  });
  await p13.goto(url);
  await p13.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p13.reload();
  await p13.waitForFunction(() => window.__state.lyrics && window.__state.lyrics.length > 0, null, { timeout: 5000 }).catch(() => {});
  const st13 = await p13.evaluate(() => ({ shownId: window.__state.shownId, lyrics: !!(window.__state.lyrics && window.__state.lyrics.length), spStatus: document.getElementById('sp-status').textContent }));
  check('throwing offset_/key_ storage does not break onTrackChange or lyrics', st13.shownId === 'trkM' && st13.lyrics && st13.spStatus === '', JSON.stringify(st13));
  await p13.close();

  // 21. 200 OK with empty or malformed JSON in nowPlaying() throws a temporary error (not raw SyntaxError)
  const p14 = await newPage();
  let np14Mode = 'play';
  await p14.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => {
    if (np14Mode === 'badjson') return r.fulfill({ status: 200, contentType: 'application/json', body: '<html>oops' });
    if (np14Mode === 'nullprog') return r.fulfill({ json: { is_playing: true, progress_ms: null, item: { type: 'track', id: 'trkN', name: 'Song N', artists: [{ name: 'Art' }], duration_ms: 180000 } } });
    if (np14Mode === 'nulldur') return r.fulfill({ json: { is_playing: true, progress_ms: 5000, item: { type: 'track', id: 'trkN', name: 'Song N', artists: [{ name: 'Art' }], duration_ms: null } } });
    return r.fulfill({ json: { is_playing: true, progress_ms: 40000, item: { type: 'track', id: 'trkN', name: 'Song N', artists: [{ name: 'Art' }], duration_ms: 180000 } } });
  });
  await p14.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
  await p14.goto(url);
  await p14.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
    localStorage.setItem('chart_trkN', '#TITLE:Song N\n#BPM:300\n#GAP:1000\n: 0 10 0 a\nE\n');
  });
  await p14.reload();
  await p14.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkN' && window.__state.chart, null, { timeout: 5000 });
  np14Mode = 'badjson';
  const badJsonRes = await p14.evaluate(async () => {
    const m = await import('/spotify.js');
    try { await m.nowPlaying(); return { ok: true }; } catch (e) { return { ok: false, temp: !!e.temporary, msg: e.message }; }
  });
  check('200 malformed JSON in nowPlaying throws temporary error', !badJsonRes.ok && badJsonRes.temp && /unreadable/i.test(badJsonRes.msg), JSON.stringify(badJsonRes));

  // 22. progress_ms: null keeps existing run intact (never falsely triggers newRun), duration_ms: null -> 0
  await p14.evaluate(() => {
    window.__state.runSong = 'Song N';
    for (let i = 0; i < 6; i++) window.__state.hits.set(i, { good: 4, total: 4, near: 4, sum: 0, sq: 0, trace: [] });
  });
  np14Mode = 'nullprog';
  await p14.waitForFunction(() => !window.__state.track, null, { timeout: 4000 }).catch(() => {});
  const nullProgSt = await p14.evaluate(() => ({ track: window.__state.track, hits: window.__state.hits.size, hist: JSON.parse(localStorage.getItem('history') || '[]').length }));
  check('progress_ms: null is treated as no position without resetting the run', nullProgSt.track === null && nullProgSt.hits === 6 && nullProgSt.hist === 0, JSON.stringify(nullProgSt));
  np14Mode = 'nulldur';
  const durRes = await p14.evaluate(async () => { const m = await import('/spotify.js'); return m.nowPlaying(); });
  check('duration_ms: null becomes 0 instead of null', !!durRes && durRes.durationMs === 0, JSON.stringify(durRes));
  await p14.close();

  // 23. onSpotifyLoggedOut freezes track.isPlaying so lyrics/clock stop advancing on a logged-out ghost song
  const p15 = await newPage();
  let rev15 = false;
  await p15.route('https://accounts.spotify.com/api/token', (r) => r.fulfill({ status: 400, json: { error: 'invalid_grant' } }));
  await p15.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => (rev15
    ? r.fulfill({ status: 401, json: {} })
    : r.fulfill({ json: { is_playing: true, progress_ms: 20000, item: { type: 'track', id: 'trkP', name: 'Song P', artists: [{ name: 'Art' }], duration_ms: 180000 } } })));
  await p15.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
  await p15.goto(url);
  await p15.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p15.reload();
  await p15.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkP', null, { timeout: 5000 });
  rev15 = true;
  await p15.waitForFunction(() => !document.getElementById('sp-setup').hidden, null, { timeout: 5000 });
  const pos1 = await p15.evaluate(() => ({ playing: window.__state.track && window.__state.track.isPlaying, pos: window.__songPos() }));
  await sleep(350);
  const pos2 = await p15.evaluate(() => window.__songPos());
  check('logged out mid-song freezes track playback instead of ghost-scrolling', pos1.playing === false && Math.abs(pos2 - pos1.pos) < 5, JSON.stringify({ pos1, pos2 }));
  await p15.close();

  // 24. #sp-login handles throwing storage cleanly; #sp-logout keeps an in-progress run before reload
  const p16 = await newPage();
  p16.removeAllListeners('dialog');
  const p16msgs = [], p16errs = [];
  p16.on('dialog', (d) => { p16msgs.push(d.message()); d.dismiss().catch(() => {}); });
  p16.on('pageerror', (e) => p16errs.push(e.message));
  await p16.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({ status: 204 }));
  await p16.goto(url);
  await p16.evaluate(() => {
    Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError'); };
  });
  await p16.click('#sp-login');
  await sleep(150);
  check('Connect Spotify with blocked storage alerts cleanly without uncaught error', p16msgs.length === 1 && p16errs.length === 0, JSON.stringify({ p16msgs, p16errs }));
  await p16.close();

  const p17 = await newPage();
  await p17.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({ status: 204 }));
  await p17.goto(url);
  await p17.evaluate(() => {
    localStorage.setItem('sp_client_id', 'x');
    localStorage.setItem('sp_access', 'a1');
    localStorage.setItem('sp_refresh', 'r1');
    localStorage.setItem('sp_expires', String(Date.now() + 3600e3));
  });
  await p17.reload();
  await p17.waitForSelector('#sp-on:not([hidden])');
  await p17.evaluate(() => {
    window.__state.chart = { title: 'Logout song', notes: [] };
    window.__state.runSong = 'Logout song';
    for (let i = 0; i < 6; i++) window.__state.hits.set(i, { good: 4, total: 4, near: 4, sum: 0, sq: 0, trace: [] });
  });
  await Promise.all([p17.waitForNavigation(), p17.click('#sp-logout')]);
  const savedHist = await p17.evaluate(() => JSON.parse(localStorage.getItem('history') || '[]'));
  check('Disconnect mid-song keeps the in-progress run before reload', savedHist.some((r) => r.song === 'Logout song' && r.notes === 6), JSON.stringify(savedHist));
  await p17.close();
}, { mic: 'sing.wav', ignore: /status of (400|401|429)/ });
