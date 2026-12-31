// Review 12 (23 Dec) of the TV karaoke path; each check fails on the code before the fix:
// - a duet on the clock ran until the FIRST singer's last note only (the second singer's closing line was cut off)
// - the melody's AudioContext kept running after a carol (Back, end): now suspended, and resumed for the next one
// - a song with audio went to the score the moment the audio ended, dropping the last pitch (it arrives Mic delay later)
// - warm-ups on the TV had no sound at all: the TV now plays their notes like the carols' melody
// - and a "Melody: On/Off" button (kept) to sing without the TV's tone
//   node tests/e2e/tv-review12.cjs
const { test } = require('./lib.cjs');
// P1 sings 0.3-0.6 s, P2 3.3-3.6 s (BPM 300 = 50 ms beats, #GAP 300); no audio, so it runs on the clock
const DUET = '#TITLE:Late duet\n#ARTIST:Two\n#BPM:300\n#GAP:300\n#P1:Ann\n#P2:Bob\nP1\n: 0 6 0 Ann-one\nP2\n: 60 6 4 Bob-last\nE\n';
const WITH_AUDIO = '#TITLE:With audio\n#ARTIST:Tester\n#MP3:tones.wav\n#BPM:300\n#GAP:1000\n: 0 20 0 la \n: 20 20 2 la\nE\n';
const fs = require('fs');
const path = require('path');
const { FIXTURES } = require('./lib.cjs');
test('tv-review12', async ({ newPage, url, check, sleep }) => {
  const p = await newPage({ viewport: { width: 960, height: 540 } });
  let list = [{ txt: 'songs/duet.txt' }, { txt: 'songs/audio.txt' }];
  await p.route('**/songs/index.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(list) }));
  await p.route('**/songs/added.txt', (r) => r.fulfill({ contentType: 'text/plain', body: DUET.replace('Late duet', 'Just added') }));
  await p.route('**/songs/duet.txt', (r) => r.fulfill({ contentType: 'text/plain', body: DUET }));
  await p.route('**/songs/audio.txt', (r) => r.fulfill({ contentType: 'text/plain', body: WITH_AUDIO }));
  await p.route('**/songs/tones.wav', (r) => r.fulfill({ contentType: 'audio/wav', body: fs.readFileSync(path.join(FIXTURES, 'tones.wav')) }));
  await p.goto(url + 'tv.html');
  await p.waitForSelector('#songs button');

  // duet on the clock: still singing after P1's last note + 1.5 s, P2's closing line shows, then the score
  await p.keyboard.press('Enter'); // Late duet (focused first)
  await p.waitForSelector('#sing:not([hidden])');
  await p.waitForFunction(() => SHTV.state().t > 2600, null, { timeout: 6000 });
  check('duet: not finished at the first singer\'s last note + 1.5 s', (await p.evaluate(() => SHTV.state().screen)) === 'sing');
  await p.waitForFunction(() => /Bob-last/.test(document.querySelector('#line').textContent), null, { timeout: 4000 }).catch(() => {});
  check('duet: the second singer\'s closing line is shown', /Bob-last/.test(await p.textContent('#line')), await p.textContent('#line'));
  await p.waitForFunction(() => SHTV.state().t > 4800 || SHTV.state().screen !== 'sing', null, { timeout: 5000 }).catch(() => {});
  check('duet: still singing until 1.5 s after the last line of any part', (await p.evaluate(() => SHTV.state().screen)) === 'sing');
  await p.waitForFunction(() => SHTV.state().screen === 'done', null, { timeout: 3000 }).catch(() => {});
  check('duet: then the score', (await p.evaluate(() => SHTV.state().screen)) === 'done');
  await p.keyboard.press('Escape'); await sleep(150);

  // audio song: the end of the audio waits Mic delay (+300 ms) for the last pitch before the score
  await p.click('#songs button[data-i="1"]');
  await p.waitForSelector('#sing:not([hidden])');
  await p.waitForFunction(() => !document.getElementById('audio').paused, null, { timeout: 5000 });
  const lag = await p.evaluate(() => { document.getElementById('audio').dispatchEvent(new Event('ended')); return Number(localStorage.getItem('tv_lag')) || 120; });
  await sleep(60);
  check('audio ended: still on the singing screen for the last pitch', (await p.evaluate(() => SHTV.state().screen)) === 'sing');
  await sleep(lag + 600);
  check('... then the score', (await p.evaluate(() => SHTV.state().screen)) === 'done');
  await p.keyboard.press('Escape'); await sleep(150);
  // OK pressed in that wait: straight to the score (play on ended audio would restart the song, then cut it off)
  await p.click('#songs button[data-i="1"]');
  await p.waitForSelector('#sing:not([hidden])');
  await p.waitForFunction(() => !document.getElementById('audio').paused, null, { timeout: 5000 });
  // the audio reaches its end (a served test file can't be seeked, so the element is told it ended)
  await p.evaluate(() => { const a = document.getElementById('audio'); a.pause(); Object.defineProperty(a, 'ended', { configurable: true, get: () => true }); a.dispatchEvent(new Event('ended')); });
  await p.keyboard.press('Enter');
  await sleep(50);
  check('OK during the end wait: the score at once, the song not restarted', (await p.evaluate(() => SHTV.state().screen)) === 'done' && await p.evaluate(() => document.getElementById('audio').paused));
  await p.evaluate(() => { delete document.getElementById('audio').ended; });
  await p.keyboard.press('Escape'); await sleep(150);

  // carol: melody plays; Back suspends its AudioContext; the next carol resumes it
  const titles = await p.$$eval('#songs .t', (e) => e.map((x) => x.textContent));
  const carol = titles.findIndex((t) => t.startsWith('Carol: '));
  await p.focus(`#songs button[data-i="${carol}"]`); await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');
  await p.waitForFunction(() => window.__melody != null, null, { timeout: 6000 });
  check('carol: melody context running while it plays', (await p.evaluate(() => SHTV.state().mel)) === 'running');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => SHTV.state().mel === 'suspended', null, { timeout: 2000 }).catch(() => {});
  check('back on the list: the melody context is suspended (no audio stream left running)', (await p.evaluate(() => SHTV.state().mel)) === 'suspended', await p.evaluate(() => SHTV.state().mel));

  // warm-up: the TV plays its notes (it has no audio), and the context runs again
  const warm = titles.findIndex((t) => t.startsWith('Warm-up: '));
  await p.focus(`#songs button[data-i="${warm}"]`); await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');
  await p.waitForFunction(() => window.__melody != null, null, { timeout: 6000 }).catch(() => {});
  check('warm-up: its notes are played', await p.evaluate(() => window.__melody != null), titles[warm]);
  await p.waitForFunction(() => SHTV.state().mel === 'running', null, { timeout: 2000 }).catch(() => {});
  check('warm-up: melody context resumed', (await p.evaluate(() => SHTV.state().mel)) === 'running');
  await p.keyboard.press('Escape'); await sleep(150);

  // Melody: Off (a button by Mic delay, kept): a carol then plays no tone; On again brings it back
  check('melody button says On', (await p.textContent('#mel')) === 'Melody: On' && (await p.getAttribute('#mel', 'aria-pressed')) === 'true');
  await p.click('#mel');
  check('... Off after a press, kept for next time', (await p.textContent('#mel')) === 'Melody: Off' && (await p.evaluate(() => localStorage.getItem('tv_melody'))) === 'false');
  await p.focus(`#songs button[data-i="${carol}"]`); await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');
  await p.waitForFunction(() => SHTV.state().t > 2400, null, { timeout: 6000 });
  check('melody off: the carol runs (words) with no tone', await p.evaluate(() => window.__melody == null && /\S/.test(document.querySelector('#line').textContent)));
  check('melody off: its audio stream isn\'t even resumed', (await p.evaluate(() => SHTV.state().mel)) === 'suspended');
  await p.keyboard.press('Escape'); await sleep(150);
  await p.click('#mel');
  await p.focus(`#songs button[data-i="${carol}"]`); await p.keyboard.press('Enter');
  await p.waitForFunction(() => window.__melody != null, null, { timeout: 6000 }).catch(() => {});
  check('melody on again: the tone is back', await p.evaluate(() => window.__melody != null));
  await p.keyboard.press('Escape');
  await p.focus('#songs button[data-i="1"]');
  await p.evaluate(() => window.SHTV.songsChanged());
  await sleep(250);
  check('songsChanged reload preserves focus on the selected song', await p.evaluate(() => document.activeElement && document.activeElement.dataset.i === '1'), await p.evaluate(() => document.activeElement && document.activeElement.dataset.i));
  // a song added above it: the highlight stays on the song, not on its old place in the list
  const lit = () => p.evaluate(() => (document.activeElement.querySelector && document.activeElement.querySelector('.t') || {}).textContent);
  list = [{ txt: 'songs/added.txt' }, ...list];
  await p.evaluate(() => window.SHTV.songsChanged());
  await p.waitForFunction(() => /Just added/.test(document.querySelector('#songs').textContent));
  await sleep(150);
  check('a song added above the selected one: the same song stays selected', (await lit()) === 'With audio', await lit());
  list = list.filter((x) => x.txt !== 'songs/audio.txt');
  await p.evaluate(() => window.SHTV.songsChanged());
  await p.waitForFunction(() => !/With audio/.test(document.querySelector('#songs').textContent));
  await sleep(150);
  check('the selected song removed: another one is selected, the remote still works', !!(await lit()), await lit());
  // starting a new song clears #line2, #dots and #progress immediately (no flash from the song before)
  const cleanStart = await p.evaluate(() => {
    const l2 = document.getElementById('line2'), dots = document.getElementById('dots'), pr = document.getElementById('progress').firstElementChild;
    l2.hidden = false; l2.textContent = 'old duet line'; dots.textContent = '•••'; pr.style.width = '88%';
    document.querySelector('#songs button').click();
    return l2.hidden && l2.textContent === '' && dots.textContent === '' && pr.style.width === '0px';
  });
  check('starting a song clears old second line, countdown dots and progress immediately', cleanStart);
  // a clock song ignores any stray audio ended event (doesn't jump to the score early)
  await p.evaluate(() => { document.getElementById('audio').dispatchEvent(new Event('ended')); });
  await sleep(lag + 450);
  check('clock song ignores stray audio ended event and keeps singing', (await p.evaluate(() => SHTV.state().screen)) === 'sing');
  await p.keyboard.press('Escape'); await sleep(150);

  // async songsChanged() finishing after the user entered singing must not steal focus back to #songs
  let releaseIdx;
  const idxHeld = new Promise((r) => { releaseIdx = r; });
  let idxStartedResolve;
  const idxStarted = new Promise((r) => { idxStartedResolve = r; });
  await p.route('**/songs/index.json', async (r) => {
    idxStartedResolve();
    await idxHeld;
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(list) });
  });
  await p.focus('#songs button[data-i="0"]');
  await p.evaluate(() => window.SHTV.songsChanged());
  await idxStarted;
  await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');
  releaseIdx();
  await sleep(250);
  check('async songsChanged finishing while singing does not steal focus to #songs', await p.evaluate(() => !(document.activeElement && document.activeElement.closest('#songs'))));

  // out-of-order concurrent songsChanged(): an older slower fetch must not overwrite a newer song list
  await p.unroute('**/songs/index.json');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#library:not([hidden])');
  let releaseOld, oldStartedResolve, callNo = 0;
  const oldHeld = new Promise((r) => { releaseOld = r; });
  const oldStarted = new Promise((r) => { oldStartedResolve = r; });
  const lateList = [{ txt: 'songs/late.txt' }];
  await p.route('**/songs/late.txt', (r) => r.fulfill({ contentType: 'text/plain', body: '#TITLE:Late upload\n#ARTIST:Test\n#BPM:120\n: 0 2 0 hi\nE\n' }));
  await p.route('**/songs/index.json', async (r) => {
    const n = ++callNo;
    if (n === 1) { oldStartedResolve(); await oldHeld; return r.fulfill({ contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(lateList) });
  });
  await p.evaluate(() => window.SHTV.songsChanged());
  await oldStarted;
  await p.evaluate(() => window.SHTV.songsChanged());
  await p.waitForFunction(() => /Late upload/.test(document.querySelector('#songs').textContent));
  releaseOld();
  await sleep(250);
  check('stale earlier songsChanged response does not overwrite newer song list', await p.evaluate(() => /Late upload/.test(document.querySelector('#songs').textContent)));
}, { noMic: true });
