// "Sing with Spotify" on the karaoke screen (Spotify and LRCLIB mocked): the words of what's playing, by themselves from song
// to song; bars and a score when the practice page has a chart for the song; pause, words moved, nothing playing, no words
// found, a failed lookup, the login gone.   node tests/e2e/tv-spotify.cjs
const { test, fakeSpotifyLogin } = require('./lib.cjs');
const CHART = '#TITLE:Beta\n#ARTIST:B\n#BPM:300\n#GAP:0\n: 0 100 9 Sing \n: 100 100 9 it\n- 200\n: 210 600 9 Long\nE\n'; // A4, 50 ms a beat
test('tv-spotify', async ({ url, newPage, check, sleep, shot }) => {
  const p = await newPage({ viewport: { width: 1366, height: 768 } });
  // Spotify: one player, moved by the test
  const pl = { id: 'a', name: 'Alpha', artist: 'Someone', ms: 0, at: Date.now(), on: true, status: 200 }, calls = [];
  const play = (id, name, ms = 0) => Object.assign(pl, { id, name, ms, at: Date.now(), on: true, status: 200 });
  const pos = () => pl.ms + (pl.on ? Date.now() - pl.at : 0);
  await p.route('https://api.spotify.com/**', (r) => {
    const m = r.request().method(), u = r.request().url();
    if (m === 'PUT') { calls.push(u.replace(/.*\//, '')); if (pl.refuse) return r.fulfill({ status: 403, json: {} }); pl.ms = pos(); pl.at = Date.now(); pl.on = /play$/.test(u); return r.fulfill({ status: 204 }); }
    if (pl.status !== 200) return r.fulfill({ status: pl.status, json: {} });
    r.fulfill({ json: { is_playing: pl.on, progress_ms: Math.round(pos()), item: { id: pl.id, name: pl.name, duration_ms: 60000, artists: [{ name: pl.artist }], album: { name: 'X', images: [] } } } });
  });
  await p.route('https://accounts.spotify.com/**', (r) => r.fulfill({ status: 400, json: { error: 'invalid_grant' } }));
  let down = 0, asked = 0;
  await p.route('https://lrclib.net/**', (r) => {
    asked++;
    if (down) return r.fulfill({ status: 503, json: {} });
    const q = new URL(r.request().url()).searchParams.get('track_name');
    if (q === 'Nowords') return /search/.test(r.request().url()) ? r.fulfill({ json: [] }) : r.fulfill({ status: 404, json: {} });
    r.fulfill({ json: { syncedLyrics: `[00:01.00] ${q} first line\n[00:04.00] second line of ${q}\n[00:08.00] \n[00:20.00] the end` } });
  });
  const line = () => p.textContent('#line'), now = () => p.textContent('#now'), t = () => p.evaluate(() => SHTV.state().t);
  const has = (re, ms = 9000) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById('line').textContent), re, { timeout: ms }).then(() => true, () => false);

  await p.goto(url + 'tv.html'); await p.waitForSelector('#songs button');
  await p.click('#spotify');
  check('not connected: says where to do it, stays on the list', /Connect Spotify once on the practice page/.test(await p.textContent('#add')) && await p.isVisible('#library'));
  await fakeSpotifyLogin(p); await p.reload(); await p.waitForSelector('#songs button');

  play('a', 'Alpha', 500);
  await p.focus('#spotify'); await p.keyboard.press('Enter');
  check('the words of what\'s playing', await has('Alpha first line') && /Alpha · Someone/.test(await now()) && /second line of Alpha/.test(await p.textContent('#next')), await line());
  check('told once how to move the words', /◀ ▶/.test(await p.textContent('#offs')) && await p.isVisible('#offs'));
  check('in time with Spotify', Math.abs((await t()) - pos()) < 250, `${Math.round(await t())} / ${pos()}`);
  check('no notes for it: big words, no empty bars and no score', !(await p.isVisible('#bars')) && !(await p.isVisible('#score')));
  await shot(p, 'tv-spotify-words.png');
  await p.waitForFunction(() => /second/.test(document.getElementById('line').textContent), null, { timeout: 6000 }).catch(() => {});
  const wipe = await p.$$eval('#line span', (e) => e.map((s) => parseFloat(s.style.getPropertyValue('--p'))));
  check('word by word', wipe.length === 4, wipe.join());

  // pause and carry on from here
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => SHTV.state().paused, null, { timeout: 4000 }).catch(() => {});
  const t1 = await t(); await sleep(400);
  check('Enter pauses Spotify, the words stand still', calls.join() === 'pause' && (await t()) === t1 && /Paused in Spotify/.test(await p.textContent('#paused')), calls.join());
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => !SHTV.state().paused, null, { timeout: 4000 }).catch(() => {});
  check('Enter again: on it goes', calls.join() === 'pause,play' && !(await p.isVisible('#paused')) && Math.abs((await t()) - pos()) < 250);
  pl.refuse = true; await p.keyboard.press('Enter'); await sleep(400);
  check('Spotify won\'t be paused from here (no Premium): says so, nothing stops', /in Spotify itself/.test(await p.textContent('#offs')) && !(await p.evaluate(() => SHTV.state().paused)));
  pl.refuse = false;

  // the words moved: kept for this song, and the start for the next new one
  const before = (await t()); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
  check('left / right move the words', (await p.evaluate(() => SHTV.state().offset)) === 100 && before > 0);

  // the next song, with a chart from the practice page
  await p.evaluate((c) => { localStorage.setItem('chart_b', c); localStorage.setItem('offset_b', '-100'); }, CHART);
  play('b', 'Beta');
  await p.waitForFunction(() => SHTV.state().song === 'Beta', null, { timeout: 5000 }).catch(() => {});
  check('the next song comes by itself, with its bars and score', /Beta/.test(await now()) && await p.isVisible('#bars') && await p.isVisible('#score') && /Sing it|Long/.test(await line()), await now());
  check('its Offset from the practice page and his shift count', Math.abs((await t()) + 100 - pos()) < 250 && (await p.evaluate(() => SHTV.state().offset)) === 100);
  await p.evaluate(async () => { const e = performance.now() + 5000; while (performance.now() < e) { SHTV.sing(440); await new Promise((r) => setTimeout(r, 20)); } });
  const pts = await p.evaluate(() => SHTV.state().points);
  check('sung right: points', pts > 1000, pts);
  await shot(p, 'tv-spotify-bars.png');
  play('n', 'Nowords');
  check('no words anywhere: says so', await has('No timed words found'), await line());
  check('the score of the song before is said and kept', /^Beta: [\d,]+ · /.test(await p.textContent('#offs')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('tv_best_spotify:b')))) >= pts, await p.textContent('#offs'));
  // a failed lookup isn't "no words"
  down = 1; play('c', 'Gamma');
  check('the lookup fails: tries again, doesn\'t say there are none', await has('trying again'), await line());
  down = 0; play('d', 'Delta');
  check('… and the next song isn\'t held up by it', await has('Delta first line'), await line());
  // nothing playing: a moment between songs is not believed at once
  pl.status = 204; await sleep(1700);
  check('nothing playing for a moment: the words stay', /Delta/.test(await now()));
  check('nothing playing: asks for a song', await has('Play a song in Spotify'), await line());
  play('d', 'Delta', 200);
  check('playing again: back', await has('Delta first line'));
  // hidden (he picks a song in another tab): Spotify isn't paused
  const n = calls.length;
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(300);
  check('another tab in front: Spotify plays on', calls.length === n && !(await p.evaluate(() => SHTV.state().paused)));
  play('e', 'Epsilon');
  await p.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  check('back again: the new song at once', await has('Epsilon first line', 1400), await line());
  // Escape: the list, and no more asking
  await p.keyboard.press('Escape');
  check('Escape: the song list', await p.isVisible('#library') && !(await p.isVisible('#sing')));
  await p.click('#songs button[data-i="0"]'); await sleep(300);
  check('a built-in song after it is itself again', (await p.isVisible('#bars')) && !/Epsilon/.test(await now()));
  await p.keyboard.press('Escape');
  // from the practice page, while Spotify plays
  await p.goto(url); await p.waitForFunction(() => window.__state && window.__state.track, null, { timeout: 5000 });
  await p.click('#karaoke-open');
  check('the practice page\'s button goes straight to the song that\'s playing', await has('Epsilon'), await line());
  // the login is gone, and back (connected again in another tab)
  pl.status = 401;
  check('login gone: says what to do', await has('log in again', 8000), await line());
  play('a', 'Alpha'); await fakeSpotifyLogin(p);
  check('connected again: the words come back', await has('Alpha first line', 4000), await line());
  play('d', 'Delta');
  check('… and it still follows from song to song', await has('Delta first line', 5000), await line());
  // Escape during a song with a score: kept, and said on the list
  play('b', 'Beta'); await p.waitForFunction(() => SHTV.state().song === 'Beta', null, { timeout: 5000 }).catch(() => {});
  await p.evaluate(async () => { localStorage.removeItem('tv_best_spotify:b'); const e = performance.now() + 1500; while (performance.now() < e) { SHTV.sing(440); await new Promise((r) => setTimeout(r, 20)); } });
  await p.keyboard.press('Escape');
  check('Escape during a scored song: the score is kept and said', /^Beta: [\d,]+ · /.test(await p.textContent('#add')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('tv_best_spotify:b')))) > 0, await p.textContent('#add'));
  // no internet from the start
  pl.status = 500; await p.click('#spotify');
  check('no answer from Spotify from the start: says so', await has('No answer from Spotify', 8000), await line());
  pl.status = 204;
  check('… answering again with nothing playing: that message goes', await has('Play a song in Spotify', 6000), await line());
}, { noMic: true, ignore: /status of (400|401|403|500|503)/ });
