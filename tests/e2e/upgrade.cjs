// The update itself: he uses the apps as last shipped (the files inside dist/SingingHelper.apk), then the update puts today's files
// under the same address, with the same storage. Everything he had must still be there and mean the same: practice
// history, settings, his song's chart, key and timing.
//   node tests/e2e/upgrade.cjs
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { test, fakeSpotifyLogin, trackJson, ROOT, EXAMPLES } = require('./lib.cjs');

// the web files inside an APK (a zip): {'index.html': Buffer, ...}
function webFiles(apk) {
  const b = fs.readFileSync(path.join(ROOT, 'dist', apk)), out = {};
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  let p = b.readUInt32LE(e + 16);
  for (let n = b.readUInt16LE(e + 10); n > 0; n--) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl);
    if (name.startsWith('assets/www/')) {
      const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(from, from + size);
      out[name.slice(11)] = method ? zlib.inflateRawSync(raw) : raw;
    }
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', webmanifest: 'application/manifest+json' };
const SONG = '#TITLE:Short song\n#ARTIST:Tester\n#BPM:300\n#GAP:500\n: 0 8 0 Do \n: 8 8 4 re \n- 18\n* 20 8 7 mi\nE\n';

test('upgrade', async ({ url, newPage, check, sleep }) => {
  const shipped = { phone: webFiles('SingingHelper.apk') };
  check('the shipped apps\' files are read from dist/', !!shipped.phone['index.html'] && !!shipped.phone['app.js']);
  // a page whose address serves the shipped files until page.update()
  const install = async (kind, view, bridge) => {
    const p = await newPage({ viewport: view });
    let old = true;
    await p.route(url + '**', (r) => {
      if (!old) return r.fallback();
      let f = decodeURIComponent(new URL(r.request().url()).pathname).slice(1) || 'index.html';
      const b = shipped[kind][f];
      return b ? r.fulfill({ body: b, contentType: TYPES[f.split('.').pop()] || 'application/octet-stream', headers: { 'Cache-Control': 'no-store' } }) : r.fulfill({ status: 404, body: '' });
    });
    await p.addInitScript(bridge);
    p.update = () => { old = false; };
    return p;
  };
  const store = (p) => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));

  // ================================================================ the phone app
  const ph = await install('phone', { width: 412, height: 915 }, () => {
    window.SHAndroid = {
      isApp: () => true, updateStatus: () => JSON.stringify({ version: '0.1.1', code: 1, allowed: true, checked: 0 }), updateCheck() {}, updateAllow() {}, updateInstall() {},
    };
  });
  const t0 = Date.now(); let playing = true;
  await ph.route('https://api.spotify.com/**', (r) => (playing ? r.fulfill({ json: trackJson('trk1', 'Our song', 5000 + Date.now() - t0) }) : r.fulfill({ status: 204, body: '' })));
  await ph.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
  await ph.goto(url);
  await ph.waitForFunction(() => window.__state);
  // his settings, by the controls themselves
  const set = (id, v) => ph.$eval('#' + id, (el, v) => { if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  await set('fold', false); await set('smooth', true); await set('gate', '0.015'); await set('drone-note', '62'); await set('ahead-s', '3');
  await ph.evaluate(() => localStorage.setItem('outDelay', '180')); // as "Measure" leaves it
  // two exercises sung (in his key), each with its summary
  await ph.click('#start');
  await ph.waitForFunction(() => window.__state.node);
  for (const ex of ['examples/arpeggios.txt', 'examples/warmup-scale.txt']) {
    await ph.selectOption('#exercise', ex);
    await ph.waitForFunction(() => window.__state.exerciseMode && window.__state.chart);
    if (/arp/.test(ex)) { await ph.click('#key-up'); await ph.click('#key-up'); }
    await sleep(4500);
    // enough notes for the history list, whatever the fake mic hit
    await ph.evaluate(() => { for (let i = 0; i < 8; i++) window.__state.hits.set(i, { good: 3, total: 4, near: 3, sum: 6, sq: 12, trace: [] }); });
    await ph.keyboard.press('y'); await ph.keyboard.press('Escape');
  }
  await ph.selectOption('#exercise', '');
  // his song on Spotify, with a chart, a key and a timing of its own
  await fakeSpotifyLogin(ph);
  await ph.reload();
  await ph.waitForFunction(() => window.__state && window.__state.track && window.__state.track.id === 'trk1');
  await ph.setInputFiles('#usfile', path.join(EXAMPLES, 'sustain.txt'));
  await ph.waitForFunction(() => window.__state.chart && localStorage.getItem('chart_trk1'));
  await ph.click('#key-down');
  await set('offset', '140');
  await sleep(300);
  const before = await store(ph);
  check('shipped phone app: used as he would, all of it saved', ['history', 'prefs', 'chart_trk1', 'key_trk1', 'offset_trk1', 'key_exercises'].every((k) => before[k]) && JSON.parse(before.history).length === 2, Object.keys(before).join());

  ph.update(); await ph.reload();
  await ph.waitForFunction(() => window.__state && window.__state.track && window.__state.chart);
  await sleep(1500); // a Spotify poll or two
  const after = await store(ph);
  const same = (k) => k === 'prefs' ? Object.entries(JSON.parse(before.prefs)).every(([i, v]) => JSON.parse(after.prefs || '{}')[i] === v) : /^sp_/.test(k) || after[k] === before[k];
  const lost = Object.keys(before).filter((k) => !same(k));
  check('updated phone app: nothing he had is lost or changed', lost.length === 0, lost.map((k) => k + ': ' + String(before[k]).slice(0, 60) + ' -> ' + String(after[k]).slice(0, 60)).join(' | '));
  const now = await ph.evaluate(() => {
    const v = (id) => { const e = document.getElementById(id); return e.type === 'checkbox' ? e.checked : e.value; };
    return { fold: v('fold'), smooth: v('smooth'), gate: v('gate'), drone: v('drone-note'), ahead: v('ahead-s'), out: document.getElementById('outdelay-v').textContent, chart: window.__state.chart.title, key: window.__state.key, off: window.__state.offset, sp: !document.getElementById('sp-on').hidden };
  });
  check('... his settings are the ones in use', JSON.stringify([now.fold, now.smooth, now.gate, now.drone, now.ahead, now.out]) === JSON.stringify([false, true, '0.015', '62', '3', '180']), JSON.stringify(now));
  check('... still connected to Spotify, his song has its chart, key -1 and timing', now.sp && now.chart === 'Sustain practice' && now.key === -1 && now.off === 140, JSON.stringify(now));
  playing = false; // the news waits while a song's notes are up
  await ph.reload(); await ph.waitForFunction(() => window.__state);
  // (the day dist/ holds an app with "What's new" in it, there may be nothing newer to tell)
  if (!shipped.phone['news.js']) check('... and with no song on, it says what\'s new', await ph.isVisible('#news-bar'));
  // an exercise in the key he sings them in, and the old runs in the summary beside the new one
  await ph.click('#start'); await ph.waitForFunction(() => window.__state.node);
  await ph.selectOption('#exercise', 'examples/arpeggios.txt');
  await ph.waitForFunction(() => window.__state.exerciseMode && window.__state.chart.title === 'Arpeggios');
  check('... exercises are still two higher, as he left them', (await ph.evaluate(() => window.__state.key)) === 2, await ph.evaluate(() => window.__state.key));
  await ph.evaluate(() => { for (let i = 0; i < 8; i++) window.__state.hits.set(i, { good: 4, total: 4, near: 4, sum: 0, sq: 0, trace: [] }); });
  await ph.keyboard.press('y');
  const sum = await ph.textContent('#summary-body');
  check('... the summary lists the runs from before the update with the new one', (sum.match(/Arpeggios: \d+%/g) || []).length === 2 && /scale warm-up: \d+%/.test(sum), sum.slice(-300));
  await ph.keyboard.press('Escape');

}, { mic: 'sing.wav' });
