// Built-in carols on the TV (examples/carol-*.txt): listed with no songs added, a carol runs on the clock and the TV
// plays its melody note by note (the right note at the right time), silent while paused and after Back.
//   node tests/e2e/tv-carols.cjs
const { test } = require('./lib.cjs');
test('tv-carols', async ({ newPage, url, check, sleep }) => {
  const p = await newPage({ viewport: { width: 960, height: 540 } });
  await p.route('**/songs/index.json', (r) => r.fulfill({ status: 404, body: '' })); // no songs added yet
  await p.goto(url + 'tv.html');
  await p.waitForSelector('#songs button');
  const titles = await p.$$eval('#songs .t', (e) => e.map((x) => x.textContent));
  check('with no songs added the carols come first', titles[0] === 'Carol: Silent Night' && titles.filter((t) => t.startsWith('Carol: ')).length === 6, titles.join('|'));
  check('no melody before a carol starts', await p.evaluate(() => window.__melody == null));
  await p.keyboard.press('Enter'); // Silent Night (focused first)
  await p.waitForSelector('#sing:not([hidden])');
  const notes = await p.evaluate(() => fetch('examples/carol-silent-night.txt').then((r) => r.text()));
  // first notes: G4 A4 G4 E4 at #GAP 2000, 100 BPM (150 ms beats); E4 from beat 12
  await p.waitForFunction(() => SHTV.state().t > 2100, null, { timeout: 6000 });
  const m1 = await p.evaluate(() => window.__melody);
  check('first note G4 sounds at its time', m1 && m1.midi === 67 && m1.i === 0, JSON.stringify(m1));
  await p.waitForFunction(() => SHTV.state().t > 2000 + 12 * 150 + 100, null, { timeout: 6000 });
  const m4 = await p.evaluate(() => window.__melody);
  check('then E4 on "night" (the 4th note)', m4 && m4.midi === 64 && m4.i === 3, JSON.stringify(m4));
  check('words on screen', /Si/.test(await p.textContent('#line')), await p.textContent('#line'));
  // Home on the remote hides the page: it pauses, and no frame comes after that to quiet the melody, so the pause
  // itself must (checked in the same task, before any frame)
  const quiet = await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    const r = SHTV.state().paused && window.__melody == null;
    delete document.hidden;
    return r;
  });
  check('hidden (Home): paused and the melody quiet at once', quiet);
  await p.keyboard.press('Enter'); await sleep(250); // play
  check('playing again: melody back', await p.evaluate(() => window.__melody != null && window.__melody.midi === 64));
  await p.keyboard.press('Escape'); await sleep(200); // Back to the list
  check('back on the list: melody silent', await p.evaluate(() => SHTV.state().screen === 'library' && window.__melody == null));
  check('chart text served', /#MELODY:yes/.test(notes));
});
