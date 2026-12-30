// The TV app can't update itself, so its song list says when GitHub has a newer one (dist/tv-version.json against the
// version the app gives in info()): not when it's the newest, not from an app that doesn't say, nothing broken without
// internet and asked again later, and never over a song.
//   node tests/e2e/tv-update.cjs
const { test } = require('./lib.cjs');
test('tv-update', async ({ url, newPage, check }) => {
  const open = async (app, answer) => {
    const p = await newPage({ viewport: { width: 960, height: 540 } });
    p.asked = 0;
    await p.clock.install();
    await p.route('https://raw.githubusercontent.com/**', (r) => { p.asked++; p.last = r.request().url(); return answer.v == null ? r.abort() : r.fulfill({ body: answer.v, contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' } }); });
    await p.route('**/songs/index.json', (r) => r.fulfill({ contentType: 'application/json', body: '[]' }));
    await p.addInitScript((app) => { window.SHTVAndroid = { info: () => JSON.stringify({ ip: '192.168.1.50', port: 47321, upload: 'http://192.168.1.50:47322/', code: '0427', name: 'TV', ...(app == null ? {} : { app }) }) }; }, app);
    await p.goto(url + 'tv.html'); await p.waitForSelector('#songs button');
    return p;
  };
  const later = async (p, ms) => { await p.clock.fastForward(ms); await p.clock.runFor(4100); await new Promise((r) => setTimeout(r, 300)); };
  const shown = (p) => p.isVisible('#newer');
  const file = (code) => JSON.stringify({ code, name: '0.1.x', size: 1 });

  const a = { v: file(20000000) }, p = await open(10477994, a);
  await later(p, 0);
  check('a newer one on GitHub: the list says how to get it', await shown(p) && /Downloader/.test(await p.textContent('#newer')) && /tv-version\.json$/.test(p.last), await p.textContent('#newer'));
  const fits = await p.evaluate(() => { const l = document.getElementById('library').getBoundingClientRect(), h = document.getElementById('help').getBoundingClientRect(), s = document.getElementById('songs').getBoundingClientRect(); return h.bottom <= l.bottom && s.height > 120 && document.documentElement.scrollWidth <= innerWidth; });
  check('... with the songs and the help still on the screen', fits);
  check('... and the remote still on a song', await p.evaluate(() => document.activeElement && document.activeElement.dataset.i === '0'));
  await later(p, 3600e3);
  check('... asked once, not every 2 seconds or every hour', p.asked === 1, p.asked);
  a.v = file(10477994);
  await later(p, 6 * 3600e3);
  check('... gone when there is nothing newer', !(await shown(p)) && p.asked === 2, p.asked);

  const none = { v: null }, q = await open(10477994, none);
  await later(q, 0); const first = q.asked;
  check('no internet: nothing shown, nothing broken', first === 1 && !(await shown(q)));
  none.v = '<html>sign in to the Wi-Fi</html>'; await later(q, 601e3);
  check('... an answer that isn\'t the file: nothing shown', q.asked === 2 && !(await shown(q)), q.asked);
  none.v = file(20000000);
  await q.keyboard.press('Enter'); await q.waitForSelector('#sing:not([hidden])');
  await q.clock.runFor(100);
  const n = q.asked; await q.keyboard.press('Enter'); // paused: the song stays on
  await later(q, 601e3);
  check('... not asked during a song', q.asked === n && await q.isVisible('#sing'), q.asked);
  await q.keyboard.press('Escape'); await q.waitForSelector('#library:not([hidden])');
  await later(q, 0);
  check('... and back on the list it is', await shown(q), q.asked);

  const o = await open(null, { v: file(20000000) });
  await later(o, 0);
  check('an app that doesn\'t give its version: not asked', o.asked === 0 && !(await shown(o)));
}, { ignore: /ERR_FAILED/ });
