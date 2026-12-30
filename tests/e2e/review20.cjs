// 30 Dec review before the first signed build:
// 1. leaving the app (Home, screen off, the update's restart) in the middle of a run keeps it in Progress, once
// 2. the same Spotify song again from the start (repeat-one, "previous") is a run of its own; a loop or a small skip back isn't
// 3. an exercise picked while "Find my range" is still listening stops it (the carol's melody stayed silent)
// 4. LRCLIB down for a moment: the lyrics are looked up once more (it said "No synced lyrics found")
// 5. one seek that fails (Wi-Fi, Spotify 5xx) keeps Loop line on and tries again; no pop-up
// 6. "Start clock" works after the Spotify login expired in the middle of a song
//   node tests/e2e/review20.cjs
const { test, fakeSpotifyLogin, trackJson } = require('./lib.cjs');
const CHART = '#TITLE:Ours\n#ARTIST:T\n#BPM:300\n#GAP:1000\n' + Array.from({ length: 40 }, (_, i) => `: ${i * 20} 10 ${i % 5} la\n${i % 4 === 3 ? '- ' + (i * 20 + 12) + '\n' : ''}`).join('') + 'E\n';
test('review20', async ({ url, newPage, check, sleep }) => {
  const hist = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('history') || '[]').map((h) => ({ song: h.song, notes: h.notes, pct: Math.round(h.pct * 100) })));
  const sing = (p, from, n, good) => p.evaluate(([from, n, good]) => { const s = window.__state; if (!s.hits.size) s.runSong = s.exerciseMode ? s.chart.title : s.track ? s.track.name : s.chart.title; for (let i = from; i < from + n; i++) s.hits.set(i, { good, total: 4, near: 4, sum: 0, sq: 0, trace: [] }); }, [from, n, good]);
  const hide = (p, h) => p.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, h);

  // 1.
  const p = await newPage();
  await p.goto(url);
  await p.selectOption('#exercise', 'examples/arpeggios.txt');
  await p.waitForFunction(() => window.__state.exerciseMode);
  await sing(p, 0, 3, 4); await hide(p, true);
  check('three notes and away: too little to keep', (await hist(p)).length === 0);
  await hide(p, false); await sing(p, 3, 4, 4); await hide(p, true);
  let h = await hist(p);
  check('leaving in the middle of an exercise: it\'s in Progress', h.length === 1 && h[0].song === 'Arpeggios' && h[0].notes === 7, JSON.stringify(h));
  await hide(p, false); await sing(p, 7, 5, 4); await p.selectOption('#exercise', '');
  h = await hist(p);
  check('back and carried on: the same record, brought up to date', h.length === 1 && h[0].notes === 12, JSON.stringify(h));

  // 3. (the same page)
  await p.click('#start'); await p.waitForFunction(() => window.__state.node);
  await p.click('#range-btn');
  check('Find my range is listening', await p.evaluate(() => !!window.__state.rangeFind));
  await p.selectOption('#exercise', 'examples/carol-silent-night.txt');
  await p.waitForFunction(() => window.__state.exerciseMode && window.__state.chart.title);
  check('a carol picked meanwhile: the range finder stops and says so', (await p.evaluate(() => !window.__state.rangeFind)) && /stopped for the exercise/.test(await p.textContent('#range-status')) && (await p.textContent('#range-btn')) === 'Find my range', await p.textContent('#range-status'));
  await p.close();

  // 2, 5, 6. a song on Spotify
  const q = await newPage();
  const sp = { ms: 30000, at: Date.now(), seeks: 0, seek: 204, auth: true };
  const now = () => sp.ms + Date.now() - sp.at, jump = (ms) => { sp.ms = ms; sp.at = Date.now(); };
  await q.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => (sp.auth ? r.fulfill({ json: trackJson('trk1', 'Our song', now()) }) : r.fulfill({ status: 401, json: {} })));
  await q.route('https://api.spotify.com/v1/me/player/seek**', (r) => { sp.seeks++; if (sp.seek === 0) return r.abort(); if (sp.seek === 204) jump(+new URL(r.request().url()).searchParams.get('position_ms')); return r.fulfill({ status: sp.seek, body: '' }); });
  await q.route('https://accounts.spotify.com/**', (r) => r.fulfill({ status: 400, json: { error: 'invalid_grant' } }));
  await q.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
  await q.goto(url);
  await fakeSpotifyLogin(q);
  await q.evaluate((c) => localStorage.setItem('chart_trk1', c), CHART);
  await q.reload();
  await q.waitForFunction(() => window.__state.track && window.__state.chart);
  await sing(q, 0, 10, 1); // missed
  jump(22000); await sleep(1800);
  check('a small skip back: the same run', (await q.evaluate(() => window.__state.hits.size)) >= 10 && (await hist(q)).length === 0);
  jump(40000); await sleep(1800); jump(0);
  await q.waitForFunction(() => window.__state.track.progressMs < 5000, null, { timeout: 4000 }); await sleep(100);
  h = await hist(q);
  check('the song again from the start: the first run is kept, the score starts over', h.length === 1 && h[0].pct === 0 && (await q.evaluate(() => window.__state.hits.size)) < 5, JSON.stringify(h));
  await sing(q, 0, 10, 4); await hide(q, true); await hide(q, false);
  h = await hist(q);
  check('... and the second is a record of its own', h.length === 2 && h[1].pct === 100 && h[1].song === 'Our song', JSON.stringify(h));
  // a loop near the song's start jumps back again and again: never a new run
  jump(24000); await sleep(1800);
  await q.evaluate(() => { window.__state.loop = { start: 1000, end: 20000, busy: false }; document.getElementById('loop').textContent = 'Stop loop'; });
  await sleep(2500);
  check('Loop line back to the start: still the same run', sp.seeks >= 1 && (await q.evaluate(() => window.__state.hits.size)) >= 10 && (await hist(q)).length === 2, 'seeks ' + sp.seeks);
  // 5.
  for (const bad of [0, 503]) {
    sp.seek = bad; sp.seeks = 0; jump(24000);
    await q.waitForFunction(() => /tries again/.test(document.getElementById('sp-status').textContent), null, { timeout: 5000 }).catch(() => {});
    const kept = await q.evaluate(() => ({ loop: !!window.__state.loop, say: document.getElementById('sp-status').textContent })), n = sp.seeks;
    await sleep(700);
    check(`a seek that fails (${bad || 'no connection'}): the loop stays, says so, and doesn't hammer Spotify`, kept.loop && /tries again/.test(kept.say) && sp.seeks <= n + 1, JSON.stringify([kept, n, sp.seeks]));
    sp.seek = 204; sp.seeks = 0; await sleep(3000);
    check('... and jumps when Spotify answers', sp.seeks >= 1 && (await q.evaluate(() => !!window.__state.loop)), 'seeks ' + sp.seeks);
  }
  await q.click('#loop');
  // 6.
  jump(30000); await sleep(1700);
  sp.auth = false;
  await q.waitForFunction(() => !document.getElementById('clock-row').hidden, null, { timeout: 6000 });
  await q.click('#clock'); await sleep(400);
  const pos = await q.evaluate(() => window.__songPos());
  check('login expired, then Start clock: the song starts from 0', pos > 0 && pos < 1500, Math.round(pos));
  await q.close();

  // 4.
  const l = await newPage(); let asked = 0;
  await l.clock.install();
  await l.route('https://api.spotify.com/**', (r) => r.fulfill({ json: trackJson('trk2', 'Another', 1000) }));
  await l.route('https://lrclib.net/**', (r) => { asked++; return asked <= 2 ? r.fulfill({ status: 503, json: {} }) : r.fulfill({ json: { syncedLyrics: '[00:01.00]the words' } }); });
  await l.goto(url); await fakeSpotifyLogin(l); await l.reload();
  await l.waitForFunction(() => /trying again in 15 s/.test(document.getElementById('us-status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('LRCLIB down: it says it tries again', /trying again/.test(await l.textContent('#us-status')), await l.textContent('#us-status'));
  await l.clock.runFor(15500);
  await l.waitForFunction(() => window.__state.lyrics, null, { timeout: 4000 }).catch(() => {});
  check('... and then the words are there', await l.evaluate(() => !!window.__state.lyrics && window.__state.lyrics[0].text === 'the words'), await l.textContent('#us-status'));
}, { mic: 'sing.wav', ignore: /status of (400|401|503)|ERR_FAILED/ });
