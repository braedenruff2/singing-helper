// review19 (Spotify): a rate limit (429) while Loop line is on keeps the loop (no calls during the pause, no alert,
// it jumps once Spotify answers again; it was cancelled with "seek failed (429)"); a second 401 right after a
// refresh logs out instead of refreshing every poll forever; Cancel on Spotify's consent page (?error=access_denied)
// says so and leaves no verifier behind.
// node tests/e2e/review19.cjs
const { test, fakeSpotifyLogin, trackJson } = require('./lib.cjs');

test('review19', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  const sp = { mode: 'play', base: Date.now(), startPos: 8000, seeks: 0, tokens: 0, calls429: 0 };
  const pos = () => sp.startPos + (Date.now() - sp.base);
  await p.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => {
    if (sp.mode === '429') { sp.calls429++; return r.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} }); }
    if (sp.mode === '401') return r.fulfill({ status: 401, json: { error: { status: 401 } } });
    r.fulfill({ json: trackJson('trkA', 'Song A', pos()) });
  });
  await p.route('https://api.spotify.com/v1/me/player/seek**', (r) => {
    if (sp.mode === '429') { sp.calls429++; return r.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} }); }
    sp.seeks++; sp.startPos = +new URL(r.request().url()).searchParams.get('position_ms'); sp.base = Date.now();
    r.fulfill({ status: 204, body: '' });
  });
  await p.route('https://accounts.spotify.com/api/token', (r) => { sp.tokens++; r.fulfill({ json: { access_token: 'a2', expires_in: 3600 } }); });
  await p.route('https://lrclib.net/**', (r) => r.fulfill({ json: { syncedLyrics: '[00:01.00]one\n[00:04.00]two\n' } }));
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await fakeSpotifyLogin(p);
  await p.reload();
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkA');

  // 1. rate limited, then a loop whose end has passed: no seek, loop kept, no alert; it jumps after the pause
  sp.mode = '429';
  await p.waitForFunction(() => /slow down/.test(document.getElementById('sp-status').textContent), null, { timeout: 5000 });
  await p.evaluate(() => { window.__state.loop = { start: 3000, end: 4000, busy: false }; document.getElementById('loop').textContent = 'Stop loop'; });
  await sleep(4500);
  const during = await p.evaluate(() => !!window.__state.loop);
  check('rate limited: the loop is kept, nothing seeks', during && sp.seeks === 0, `loop ${during}, seeks ${sp.seeks}`);
  check('rate limited: few calls while paused', sp.calls429 <= 5, sp.calls429 + ' calls in ~5 s');
  sp.mode = 'play';
  await p.waitForFunction(() => window.__state.track && window.__state.track.progressMs < 4000, null, { timeout: 8000 }).catch(() => {});
  check('after the pause the loop jumps back', sp.seeks >= 1 && (await p.evaluate(() => !!window.__state.loop)), 'seeks ' + sp.seeks);
  await p.evaluate(() => { window.__state.loop = null; document.getElementById('loop').textContent = 'Loop line'; });

  // 2. 401, refresh, 401 again: logged out once, the token endpoint isn't asked every poll
  sp.mode = '401'; sp.tokens = 0;
  await sleep(5000);
  const st = await p.evaluate(() => ({ refresh: localStorage.getItem('sp_refresh'), msg: document.getElementById('sp-status').textContent, setup: !document.getElementById('sp-setup').hidden }));
  check('refused twice: logged out, Connect again shown', st.refresh === null && /Connect Spotify again/.test(st.msg) && st.setup, JSON.stringify(st));
  check('refused twice: one refresh, not one per poll', sp.tokens === 1, sp.tokens + ' token requests in 5 s');

  // 3. Cancel on Spotify's consent page
  const p2 = await newPage();
  p2.removeAllListeners('dialog');
  const msgs = [];
  p2.on('dialog', (d) => { msgs.push(d.message()); d.dismiss().catch(() => {}); });
  await p2.goto(url);
  await p2.evaluate(() => { localStorage.setItem('sp_client_id', 'x'); localStorage.setItem('sp_verifier', 'v'); });
  await p2.goto(url + '?error=access_denied');
  await p2.waitForTimeout(800);
  const left = await p2.evaluate(() => ({ q: location.search, v: localStorage.getItem('sp_verifier') }));
  check('Cancel on Spotify: says so, address cleaned, no verifier left', msgs.some((m) => /Cancel/.test(m)) && left.q === '' && left.v === null, JSON.stringify({ msgs, left }));
}, { mic: 'sing.wav', ignore: /status of (401|429)/ });
