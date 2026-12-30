// The update itself: he uses the apps as last shipped (the files inside dist/*.apk), then the update puts today's files
// under the same address, with the same storage. Everything he had must still be there and mean the same: practice
// history, settings, his song's chart, key and timing, the TV's address; on the TV best scores, timing, level, Mic delay.
// And the two apps don't update at the same minute: the shipped phone app must work with today's TV app, and the reverse.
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
  const shipped = { phone: webFiles('SingingHelper.apk'), tv: webFiles('SingingHelperTV.apk') };
  check('the shipped apps\' files are read from dist/', !!shipped.phone['index.html'] && !!shipped.phone['app.js'] && !!shipped.tv['tv.html'] && !!shipped.tv['tv.js']);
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
    window.__sent = [];
    window.SHAndroid = {
      isApp: () => true, updateStatus: () => JSON.stringify({ version: '0.1.1', code: 1, allowed: true, checked: 0 }), updateCheck() {}, updateAllow() {}, updateInstall() {},
      tvSend: (ip, msg) => { window.__sent.push(msg); return true; }, tvFind() {},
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
  await set('tv-ip', '192.168.1.50');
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
  // pitch to the TV
  await ph.evaluate(() => { document.getElementById('tv-on').click(); });
  await sleep(3000);
  const oldMsgs = await ph.evaluate(() => { document.getElementById('tv-on').click(); return window.__sent; });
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
  check('shipped phone app: used as he would, all of it saved', ['history', 'prefs', 'tv_ip', 'chart_trk1', 'key_trk1', 'offset_trk1', 'key_exercises'].every((k) => before[k]) && JSON.parse(before.history).length === 2, Object.keys(before).join());

  ph.update(); await ph.reload();
  await ph.waitForFunction(() => window.__state && window.__state.track && window.__state.chart);
  await sleep(1500); // a Spotify poll or two
  const after = await store(ph);
  const same = (k) => k === 'prefs' ? Object.entries(JSON.parse(before.prefs)).every(([i, v]) => JSON.parse(after.prefs || '{}')[i] === v) : /^sp_/.test(k) || after[k] === before[k];
  const lost = Object.keys(before).filter((k) => !same(k));
  check('updated phone app: nothing he had is lost or changed', lost.length === 0, lost.map((k) => k + ': ' + String(before[k]).slice(0, 60) + ' -> ' + String(after[k]).slice(0, 60)).join(' | '));
  const now = await ph.evaluate(() => {
    const v = (id) => { const e = document.getElementById(id); return e.type === 'checkbox' ? e.checked : e.value; };
    return { fold: v('fold'), smooth: v('smooth'), gate: v('gate'), drone: v('drone-note'), ahead: v('ahead-s'), tv: v('tv-ip'), out: document.getElementById('outdelay-v').textContent, chart: window.__state.chart.title, key: window.__state.key, off: window.__state.offset, sp: !document.getElementById('sp-on').hidden };
  });
  check('... his settings are the ones in use', JSON.stringify([now.fold, now.smooth, now.gate, now.drone, now.ahead, now.tv, now.out]) === JSON.stringify([false, true, '0.015', '62', '3', '192.168.1.50', '180']), JSON.stringify(now));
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
  await ph.evaluate(() => { window.__sent.length = 0; document.getElementById('tv-on').click(); });
  await sleep(4000);
  const newMsgs = await ph.evaluate(() => window.__sent.slice());
  await ph.evaluate(() => { for (let i = 0; i < 8; i++) window.__state.hits.set(i, { good: 4, total: 4, near: 4, sum: 0, sq: 0, trace: [] }); });
  await ph.keyboard.press('y');
  const sum = await ph.textContent('#summary-body');
  check('... the summary lists the runs from before the update with the new one', (sum.match(/Arpeggios: \d+%/g) || []).length === 2 && /scale warm-up: \d+%/.test(sum), sum.slice(-300));
  await ph.keyboard.press('Escape');

  // ================================================================ the TV app
  const songs = async (p) => {
    await p.route('**/songs/index.json', (r) => r.fulfill({ contentType: 'application/json', body: '[{"txt":"songs/short.txt"}]' }));
    await p.route('**/songs/short.txt', (r) => r.fulfill({ contentType: 'text/plain', body: SONG }));
  };
  const bridge = () => { window.SHTVAndroid = { info: () => JSON.stringify({ ip: '192.168.1.50', port: 47321, upload: 'http://192.168.1.50:47322/', code: '0427', name: 'TV' }) }; };
  const tv = await install('tv', { width: 960, height: 540 }, bridge);
  await songs(tv);
  await tv.goto(url + 'tv.html'); await tv.waitForSelector('#songs button');
  const heardBy = (p, msgs) => p.evaluate((msgs) => { const got = msgs.filter((m) => SHTV.message(m)).length; return { got, status: document.getElementById('status').textContent }; }, msgs);
  const sung = (msgs) => msgs.filter((m) => JSON.parse(m).hz > 0).length;
  check('both phone apps sent sung pitches', sung(oldMsgs) > 5 && sung(newMsgs) > 5, sung(oldMsgs) + ' and ' + sung(newMsgs));
  let h = await heardBy(tv, newMsgs);
  check('the phone updated first: the shipped TV app takes every message', h.got === newMsgs.length && /mic connected/.test(h.status), h.got + ' of ' + newMsgs.length + ', ' + h.status);
  // a song sung on it, with his level, Mic delay and timing
  const text = (p, id) => p.textContent('#' + id);
  await tv.click('#level'); await tv.click('#lag');
  const level = await text(tv, 'level'), lag = await text(tv, 'lag');
  await sleep(2200); // after a quiet moment the TV takes new numbers
  const sing = async (p) => {
    await p.focus('#songs button[data-i="0"]'); await p.keyboard.press('Enter');
    await p.waitForSelector('#sing:not([hidden])');
    await p.evaluate(() => {
      const notes = [{ t: 500, dur: 400, midi: 60 }, { t: 900, dur: 400, midi: 64 }, { t: 1500, dur: 400, midi: 67 }]; let seq = Date.now() % 1e9;
      const lag = +(/(\d+)/.exec(document.getElementById('lag').textContent) || [0, 0])[1];
      window.__sim = setInterval(() => {
        const st = SHTV.state(); if (st.screen !== 'sing') return;
        const t = st.t - lag, n = notes.find((x) => t >= x.t + (st.first - 500) && t < x.t + (st.first - 500) + x.dur);
        SHTV.message(JSON.stringify({ v: 1, type: 'pitch', seq: ++seq, hz: n ? 440 * Math.pow(2, (n.midi - 69) / 12) : 0, conf: 0.9 }));
      }, 20);
    });
  };
  await sing(tv);
  await tv.keyboard.press('ArrowRight'); // the words 50 ms later
  await tv.waitForSelector('#done:not([hidden])', { timeout: 9000 });
  await tv.evaluate(() => clearInterval(window.__sim));
  const tvBefore = await store(tv), best = JSON.parse(tvBefore['tv_best_songs/short.txt'] || '0'), offs = tvBefore['tv_offs_songs/short.txt'];
  check('shipped TV app: a song sung, its score and timing kept', best > 3000 && +offs !== 0 && offs != null, JSON.stringify(tvBefore));

  tv.update(); await tv.reload(); await tv.waitForSelector('#songs button');
  const tvAfter = await store(tv), tvLost = Object.keys(tvBefore).filter((k) => tvAfter[k] !== tvBefore[k]);
  check('updated TV app: nothing lost or changed', tvLost.length === 0, tvLost.join());
  const row = await text(tv, 'songs button[data-i="0"]');
  check('... his best shows by the song', row.replace(/\D/g, '').includes(String(best)), row);
  check('... the same level and Mic delay', (await text(tv, 'level')) === level && (await text(tv, 'lag')) === lag, [level, await text(tv, 'level'), lag, await text(tv, 'lag')].join(' | '));
  h = await heardBy(tv, oldMsgs);
  check('the TV updated first: it takes every message of the shipped phone app', h.got === oldMsgs.length && /mic connected/.test(h.status), h.got + ' of ' + oldMsgs.length + ', ' + h.status);
  await sleep(2200);
  await sing(tv);
  check('... the song starts with the timing he set', (await tv.evaluate(() => SHTV.state().offset)) === +offs, offs);
  await tv.waitForSelector('#done:not([hidden])', { timeout: 9000 });
  await tv.evaluate(() => clearInterval(window.__sim));
  const best2 = JSON.parse((await store(tv))['tv_best_songs/short.txt']);
  check('... and sung again as well, his best is the same or higher', best2 >= best && best2 > 3000, best + ' -> ' + best2);
}, { mic: 'sing.wav' });
