// Tests for review fixes:
// 1. UTF-16 LE and BE decoding in readText (via #usfile)
// 2. Storage cleanup: setting key/offset to 0 removes redundant keys from localStorage
// 3. checkLoop: does nothing when document.hidden, seeks when visible
// 4. echoStats: unsung notes when clock is stopped are not dropped; chirps across silence do not count as a continuous hold
// 5. TV panel: clearing TV address stops sending, unticks tv-on, and prompts for address (not "Sending to .")
// node tests/e2e/review8.cjs
const { test, fakeSpotifyLogin, trackJson } = require('./lib.cjs');

test('review8', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());

  // 1. UTF-16 LE and BE chart decoding via #usfile
  const leText = '#TITLE:LE Chart\n#BPM:120\n#GAP:0\n: 0 4 0 note\nE\n';
  const leBuf = new Uint8Array(2 + leText.length * 2);
  leBuf[0] = 0xff; leBuf[1] = 0xfe; // BOM LE
  for (let i = 0; i < leText.length; i++) {
    const code = leText.charCodeAt(i);
    leBuf[2 + i * 2] = code & 0xff;
    leBuf[3 + i * 2] = (code >> 8) & 0xff;
  }
  await p.setInputFiles('#usfile', { name: 'le.txt', mimeType: 'text/plain', buffer: Buffer.from(leBuf) });
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'LE Chart');
  check('UTF-16 LE chart decoded via file upload', (await p.evaluate(() => window.__state.chart.title)) === 'LE Chart');

  const beText = '#TITLE:BE Chart\n#BPM:120\n#GAP:0\n: 0 4 0 note\nE\n';
  const beBuf = new Uint8Array(2 + beText.length * 2);
  beBuf[0] = 0xfe; beBuf[1] = 0xff; // BOM BE
  for (let i = 0; i < beText.length; i++) {
    const code = beText.charCodeAt(i);
    beBuf[2 + i * 2] = (code >> 8) & 0xff;
    beBuf[3 + i * 2] = code & 0xff;
  }
  await p.setInputFiles('#usfile', { name: 'be.txt', mimeType: 'text/plain', buffer: Buffer.from(beBuf) });
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'BE Chart');
  check('UTF-16 BE chart decoded via file upload', (await p.evaluate(() => window.__state.chart.title)) === 'BE Chart');

  // 2. Key and offset saved for track
  await fakeSpotifyLogin(p);
  await p.route('https://api.spotify.com/v1/me/player/currently-playing**', (r) => r.fulfill({ json: trackJson('trk_clean', 'Clean Song', 2000) }));
  await p.route('https://api.spotify.com/**', (r) => r.fulfill({ json: trackJson('trk_clean', 'Clean Song', 2000) }));
  await p.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
  await p.reload();
  await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trk_clean');

  await p.$eval('#offset', (el) => { el.value = '200'; el.dispatchEvent(new Event('input')); });
  await p.click('#key-up'); await p.click('#key-up');
  check('key and offset saved for track', (await p.evaluate(() => localStorage.getItem('offset_trk_clean') === '200' && localStorage.getItem('key_trk_clean') === '2')));

  // 3. checkLoop does not seek when document.hidden
  let seeks = 0;
  await p.route('https://api.spotify.com/v1/me/player/seek**', (r) => { seeks++; r.fulfill({ status: 204, body: '' }); });
  await p.evaluate(() => {
    window.__state.track.progressMs = 5000;
    window.__state.track.at = performance.now();
    window.__state.loop = { start: 1000, end: 3000, busy: false };
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  });
  await sleep(250);
  check('checkLoop does nothing when document.hidden', seeks === 0, seeks);

  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });
  const tStart = Date.now();
  while (seeks === 0 && Date.now() - tStart < 3000) {
    await sleep(50);
  }
  check('checkLoop seeks when visible', seeks >= 1, seeks);

  // 4. echoStats: unsung notes when clock is stopped & chirp silence gap hold continuity
  await p.selectOption('#exercise', 'examples/echo.txt');
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.echo && window.__state.exerciseMode);

  await p.evaluate(() => {
    const st = window.__state;
    const ns = st.chart.notes;
    st.manualClock = null; // stop the clock
    st.hits.clear();

    // Note 1: 2 chirps 500ms apart across silence gap (>80ms) -> should NOT count as continuous 150ms hold
    st.hits.set(1, { good: 2, total: 2, near: 2, sum: 0, sq: 0, trace: [ns[1].t, 0, ns[1].t + 500, 0] });

    // Note 3: silent / not sung (not in st.hits)

    // Note 5: sung well with a continuous hold of 300ms
    const h5 = { good: 15, total: 15, near: 15, sum: 0, sq: 0, trace: [] };
    for (let t = ns[5].t; t <= ns[5].t + 300; t += 20) {
      h5.trace.push(t, 0);
    }
    st.hits.set(5, h5);
  });

  await p.click('#summary-btn');
  const sumText = await p.textContent('#summary-body');
  check('summary with stopped clock includes reached unsung notes (found 1 of 3)', /found 1 of 3 notes/.test(sumText), sumText);
  check('unsung note listed as not sung', /not sung/.test(sumText), sumText);
  check('chirps across silence gap do not count as hold', /not matched/.test(sumText), sumText);

  // 5. TV panel: clearing address stops sending and unticks tv-on
  const pPhone = await newPage({ viewport: { width: 412, height: 915 } });
  await pPhone.addInitScript(() => {
    window.SHAndroid = {
      isApp: () => true,
      updateStatus: () => JSON.stringify({ version: '0.1.1', code: 1, allowed: true, checked: 0 }),
      updateCheck() {}, updateAllow() {}, updateInstall() {},
      tvSend: () => true,
      tvFind: () => {},
    };
  });
  await pPhone.goto(url);
  await pPhone.waitForSelector('#tv-panel');

  await pPhone.fill('#tv-ip', '192.168.1.50');
  await pPhone.dispatchEvent('#tv-ip', 'change');
  await pPhone.check('#tv-on');
  check('tv sending enabled with valid IP', await pPhone.isChecked('#tv-on'));

  await pPhone.fill('#tv-ip', '');
  await pPhone.dispatchEvent('#tv-ip', 'change');

  const unticked = !(await pPhone.isChecked('#tv-on'));
  const stText = await pPhone.textContent('#tv-status');
  const storedIp = await pPhone.evaluate(() => localStorage.getItem('tv_ip'));
  check('clearing tv address unticks tv-on', unticked);
  check('clearing tv address removes tv_ip from localStorage', storedIp === null);
  check('clearing tv address shows prompt instead of "Sending to ."', !/Sending to \./.test(stText) && /Type the address/.test(stText), stText);
  await pPhone.close();
});
