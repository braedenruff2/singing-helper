// Hear my mic: off unless ticked, plays the mic through the page's sound, volume, limit, remembered, no leftovers.
// node tests/e2e/hear-mic.cjs
const { test } = require('./lib.cjs');
test('hear-mic', async ({ url, newPage, check, sleep }) => {
  const p = await newPage();
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  const level = () => p.evaluate(async () => { // loudest sample out of the limiter while the mic itself is loud (the recording has silent gaps)
    const h = window.__hear(); if (!h) return null;
    const mk = (n) => { const a = window.__state.ctx.createAnalyser(); a.fftSize = 2048; n.connect(a); return a; };
    const an = mk(h.limit), raw = mk(h.src);
    const b = new Float32Array(2048); let m = 0, loud = 0;
    const peak = (a) => { a.getFloatTimeDomainData(b); let k = 0; for (const x of b) k = Math.max(k, Math.abs(x)); return k; };
    for (let i = 0; i < 300 && loud < 20; i++) { await new Promise((r) => setTimeout(r, 30)); const k = peak(raw); m = Math.max(m, peak(an)); if (k > 0.05) loud++; }
    h.limit.disconnect(an); h.src.disconnect(raw);
    return loud < 20 ? NaN : m; // NaN: the recording never got loud, so nothing was tested
  });
  const vol = (v) => p.$eval('#hear-vol', (el, x) => { el.value = x; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }, String(v));
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  check('off by default', (await level()) === null);
  await p.check('#hear'); await sleep(400);
  const a = await level();
  check('ticked: the mic plays', a > 0.005, String(a));
  await vol(100); await sleep(400);
  const b = await level();
  check('volume up: louder', b > a * 1.3, `${a} -> ${b}`);
  check('never louder than the limit', b <= 0.5, String(b));
  await vol(0); await sleep(500);
  const z = await level();
  check('volume 0: silent', z < 0.001, String(z));
  await vol(60);
  check('pitch still found', await p.waitForFunction(() => window.__state.pitch, null, { timeout: 5000 }).then(() => true, () => false));
  await p.evaluate(() => window.__state.micStream.getAudioTracks()[0].dispatchEvent(new Event('ended')));
  check('mic gone: nothing left playing', (await level()) === null);
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  check('mic back: heard again', (await level()) > 0.005);
  await p.uncheck('#hear');
  check('unticked: stops', (await level()) === null);
  await p.check('#hear');
  check('re-ticked: active before setup/range', (await p.evaluate(() => !!window.__hear())));
  await p.click('#setup-btn');
  await p.waitForSelector('#setup[open]');
  await p.click('#setup-room');
  check('muted during Measure TV / room', (await p.evaluate(() => window.__hear())) === null);
  await p.$eval('#setup', (d) => d.close());
  check('resumed when Check my setup closes', await p.waitForFunction(() => !!window.__hear(), null, { timeout: 2000 }).then(() => true, () => false));
  await p.click('#range-btn');
  check('muted during Find my range', (await p.evaluate(() => window.__hear())) === null);
  await p.click('#range-btn');
  check('resumed when Find my range finishes', (await p.evaluate(() => !!window.__hear())));
  await p.click('#range-btn');
  check('muted again during second Find my range', (await p.evaluate(() => window.__hear())) === null);
  await p.selectOption('#exercise', { index: 1 });
  await p.waitForFunction(() => !window.__state.rangeFind);
  check('resumed when exercise cancels Find my range', (await p.evaluate(() => !!window.__hear())));
  await p.reload();
  const v = await p.evaluate(() => ({ on: document.getElementById('hear').checked, vol: document.getElementById('hear-vol').value, txt: document.getElementById('hear-v').textContent }));
  check('remembered after reload', v.on && v.vol === '60' && v.txt === '60', JSON.stringify(v));
}, { mic: 'sing.wav' });
