// Finding a song on the karaoke screen (31 Dec 2026): typing anywhere on the list filters it, Enter sings the best fit, Escape
// shows them all again, F is only a letter there; and "Surprise me".   node tests/e2e/tv-find.cjs
const { test } = require('./lib.cjs');
const chart = (t, a) => `#TITLE:${t}\n#ARTIST:${a}\n#BPM:300\n#GAP:300\n: 0 4 60 La \n: 4 40 64 la\nE\n`;
const SONGS = [['Bohemian Rhapsody', 'Queen'], ['Déjà Vu', 'Beyoncé'], ['Frozen Heart', 'Cast'], ['Let It Go (from Frozen)', 'Idina'], ['Somebody to Love', 'Queen'], ['Space Oddity 2', 'Bowie']];

test('tv-find', async ({ newPage, url, check, shot, sleep }) => {
  const p = await newPage({ viewport: { width: 1366, height: 768 } });
  let songs = SONGS;
  await p.route('**/songs/index.json', (r) => r.fulfill({ json: songs.map((_, i) => ({ txt: `songs/${i}.txt` })) }));
  await p.route('**/songs/*.txt', (r) => { const i = +/(\d+)\.txt/.exec(r.request().url())[1]; r.fulfill({ contentType: 'text/plain; charset=utf-8', body: chart(...songs[i]) }); });
  await p.goto(url + 'tv.html'); await p.waitForSelector('#songs button');
  const seen = () => p.$$eval('#songs button', (e) => e.filter((x) => x.offsetParent).map((x) => x.querySelector('.t').textContent).join('|'));
  const all = await seen(), state = () => p.evaluate(() => SHTV.state()), focus = () => p.evaluate(() => document.activeElement.id || document.activeElement.dataset.i);
  const box = () => p.inputValue('#find');

  await p.keyboard.type('fro');
  check('typing on the list filters it, F included; no full screen', await box() === 'fro' && await seen() === 'Frozen Heart|Let It Go (from Frozen)' && !(await p.evaluate(() => !!document.fullscreenElement)), await box() + ': ' + await seen());
  await shot(p, 'tv-find.png');
  await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace');
  check('Backspace to nothing: every song again, still on the list', await seen() === all && await p.isVisible('#library'));
  await p.keyboard.type('beyonce');
  check('accents don\'t matter', await seen() === 'Déjà Vu', await seen());
  await p.keyboard.press('Escape');
  check('Escape: all of them again, back on a song', await box() === '' && await seen() === all && await focus() === '0', await focus());
  await p.keyboard.type('queen'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  check('the arrows walk only through what was found', await focus() === '4', await focus());
  await p.keyboard.type(' some');
  check('typing on from a song adds to it (the space too, no song starts)', await box() === 'queen some' && await seen() === 'Somebody to Love' && (await state()).screen === 'library', await box());
  await p.keyboard.press('Enter'); await sleep(200);
  check('Enter sings it, and doesn\'t pause it', (await state()).song === 'Somebody to Love' && !(await state()).paused, JSON.stringify(await state()));
  await p.keyboard.press('f'); await sleep(300);
  check('F while singing: full screen', await p.evaluate(() => !!document.fullscreenElement));
  await p.keyboard.press('f'); await sleep(300);
  await p.keyboard.press('Escape');
  check('back on the list: every song, on the one just sung', await seen() === all && await box() === '' && await focus() === '4', await focus());
  await p.keyboard.type('xyzzy'); await p.keyboard.press('Enter');
  check('nothing like it: says so, Enter starts nothing', await seen() === '' && /No song like “xyzzy”/.test(await p.textContent('#none')) && await p.isVisible('#none') && (await state()).screen === 'library', await p.textContent('#none'));
  await p.keyboard.press('Control+a'); await p.keyboard.type('2');
  check('digits too', /Space Oddity 2/.test(await seen()), await seen());
  songs = [...SONGS, ['2 Become 1', 'New']]; await p.evaluate(() => SHTV.songsChanged()); await sleep(400);
  check('songs added meanwhile: still filtered, still typing', /Space Oddity 2/.test(await seen()) && /2 Become 1/.test(await seen()) && !/Queen|Bohemian/.test(await seen()) && await box() === '2' && await focus() === 'find', await seen());
  await p.keyboard.press('Enter'); await sleep(150);
  check('the best fit is sung: a title that begins with it', (await state()).song === '2 Become 1', (await state()).song);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Control+f'); check('Ctrl+F goes to the box', await focus() === 'find');
  await p.keyboard.press('ArrowUp'); check('up from the box: the buttons', await focus() === 'mel');

  // left for the singers' screen or Spotify with something typed: nothing of it left afterwards
  await p.keyboard.press('ArrowDown'); await p.keyboard.type('zzz'); await p.click('#singers-open'); await p.keyboard.press('Escape'); await p.keyboard.type('queen');
  check('typed, then Singers and back: a fresh search', await box() === 'queen' && /Bohemian/.test(await seen()), await box());
  await p.evaluate(() => { localStorage.setItem('sp_client_id', 'x'); localStorage.setItem('sp_refresh', 'r'); localStorage.setItem('sp_token', 't'); localStorage.setItem('sp_expires', String(Date.now() + 3600e3)); });
  await p.route('https://api.spotify.com/**', (r) => r.fulfill({ status: 204 })); await p.route('https://accounts.spotify.com/**', (r) => r.fulfill({ json: { access_token: 't', refresh_token: 'r', expires_in: 3600 } }));
  await p.keyboard.press('Control+a'); await p.keyboard.type('zzz'); await p.click('#spotify'); const inSp = (await state()).screen; await p.keyboard.press('Escape'); await p.keyboard.type('deja');
  check('… and after Sing with Spotify', inSp === 'sing' && await box() === 'deja' && await seen() === 'Déjà Vu', inSp + ' ' + await box());
  await p.keyboard.press('Escape');

  // typing while the list still loads: the marked song is the one Enter sings
  const keep = songs; songs = [['Alpha', 'Zed'], ['Beta', 'X'], ['Zed', 'Y']];
  await p.unroute('**/songs/index.json'); await p.route('**/songs/index.json', async (r) => { await sleep(700); r.fulfill({ json: songs.map((_, i) => ({ txt: `songs/${i}.txt` })) }); });
  await p.reload(); await p.waitForFunction(() => window.SHTV); await p.keyboard.type('zed'); await p.waitForSelector('#songs button'); await sleep(300);
  const at = await focus(); await p.keyboard.press('Enter'); await sleep(150);
  check('typed before the list was there: still typing, Enter sings the marked one', at === 'find' && (await state()).song === 'Zed', at + ' ' + (await state()).song);
  await p.keyboard.press('Escape'); songs = keep; await p.evaluate(() => SHTV.songsChanged()); await sleep(900);

  const got = [];
  for (let i = 0; i < 12; i++) { await p.click('#surprise'); got.push((await state()).song); await p.keyboard.press('Escape'); }
  const near = got.some((s, i) => got.slice(Math.max(0, i - 3), i).includes(s));
  check('Surprise me: only his own songs, none again within three', got.every((s) => songs.some((x) => x[0] === s)) && !near, got.join(', '));
  await p.keyboard.type('queen'); await p.click('#surprise');
  check('Surprise me after typing: one of those found', /Bohemian|Somebody/.test((await state()).song), (await state()).song);
  await p.keyboard.press('Escape');
  songs = []; await p.evaluate(() => { localStorage.setItem('tv_sung', '{"bad":1}'); return SHTV.songsChanged(); }); await sleep(300);
  await p.click('#surprise');
  check('no songs of his own: a built-in one, not a warm-up (and damaged saved data does no harm)', (await state()).screen === 'sing' && !/warm|arpeggio|sustain/i.test((await state()).song), (await state()).song);
}, { noMic: true });
