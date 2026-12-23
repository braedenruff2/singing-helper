// Fixes from the 8-9 Dec PC-folder reviews that never reached GitHub, re-applied 22 Dec:
// 1. Key and offset back to 0 leave no per-song entry in storage (every song played used to leave two forever)
// 2. Loop line: Spotify's seek acts on whatever plays NOW, so a jump checks the song first and leaves another one alone
// 3. A failed LRCLIB lookup (network blip at the song's start) is tried once more 15 s later
// node tests/e2e/review9.cjs
const { test, fakeSpotifyLogin, trackJson } = require('./lib.cjs');

test('review9', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await fakeSpotifyLogin(p);
  let playing = 'trk_a', seeks = [], lrc = 0, lrcFail = true;
  await p.route('https://api.spotify.com/v1/me/player/seek**', (r) => { seeks.push(playing); r.fulfill({ status: 204, body: '' }); });
  await p.route('https://api.spotify.com/v1/me/player/currently-playing**', (r) => r.fulfill({ json: trackJson(playing, playing === 'trk_a' ? 'Song A' : 'Song B', 5000) }));
  await p.route('https://lrclib.net/**', (r) => {
    lrc++;
    if (lrcFail) return r.abort('internetdisconnected');
    if (/\/get\?/.test(r.request().url())) return r.fulfill({ json: { syncedLyrics: '[00:01.00]First line\n[00:04.00]Second line\n' } });
    return r.fulfill({ json: [] });
  });
  await p.reload();
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trk_a');

  // 3. the lookup fails at the song's start, then works 15 s later
  await p.waitForFunction(() => /trying again in 15 s/.test(document.getElementById('us-status').textContent), null, { timeout: 15000 });
  check('a failed lyrics lookup says it will try again', true);
  lrcFail = false;
  await p.waitForFunction(() => window.__state.lyrics && window.__state.lyrics.length === 2, null, { timeout: 25000 }).catch(() => {});
  check('the second try 15 s later finds the lyrics', (await p.evaluate(() => (window.__state.lyrics || []).length)) === 2, lrc);
  check('and says so', /Synced lyrics found/.test(await p.textContent('#us-status')), await p.textContent('#us-status'));

  // 1. key and offset back to 0: no entries left
  await p.$eval('#offset', (el) => { el.value = '200'; el.dispatchEvent(new Event('input')); });
  await p.click('#key-up');
  check('non-zero key and offset are kept for the song', await p.evaluate(() => localStorage.getItem('offset_trk_a') === '200' && localStorage.getItem('key_trk_a') === '1'));
  await p.$eval('#offset', (el) => { el.value = '0'; el.dispatchEvent(new Event('input')); });
  await p.click('#key-down');
  check('back to 0: the per-song entries are gone', await p.evaluate(() => localStorage.getItem('offset_trk_a') === null && localStorage.getItem('key_trk_a') === null),
    await p.evaluate(() => [localStorage.getItem('offset_trk_a'), localStorage.getItem('key_trk_a')].join()));

  // 2. loop line: he skipped to another song since the last poll: no seek on it
  const loopAt = () => p.evaluate(() => {
    const st = window.__state;
    st.track.progressMs = 5000; st.track.at = performance.now();
    st.loop = { start: 1000, end: 3000, busy: false };
  });
  playing = 'trk_b';
  await loopAt();
  await sleep(1200);
  check('the loop never seeks a song he skipped to', seeks.length === 0, seeks.join());
  await p.evaluate(() => { window.__state.loop = null; });
  // back on the looped song: it seeks
  playing = 'trk_a';
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trk_a', null, { timeout: 10000 }).catch(() => {});
  // a poll sent before the switch can still answer trk_b after this; the change back to trk_a would then clear the
  // loop set below (rare flake, 23 Dec): wait one more poll and check again
  await sleep(1700);
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trk_a', null, { timeout: 10000 }).catch(() => {});
  await loopAt();
  const t0 = Date.now();
  while (!seeks.length && Date.now() - t0 < 3000) await sleep(50);
  check('the loop seeks the song it loops', seeks.length >= 1 && seeks.every((s) => s === 'trk_a'), seeks.join());
}, { ignore: /ERR_INTERNET_DISCONNECTED/ }); // the lyrics lookups made to fail
