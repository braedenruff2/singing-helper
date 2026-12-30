// "Find my range": the mic hears a siren (hold C4, glide up, hold G5); the page keeps the held lowest and highest notes,
// names a voice type, starts exercises in a key inside that range, and offers a key for a song chart that doesn't fit.
// node tests/e2e/range.cjs
const fs = require('fs');
const path = require('path');
const { test, OUT } = require('./lib.cjs');

// a voice-like siren (fundamental + harmonics, light vibrato), 48 kHz mono 16-bit; the fake mic loops it
function sirenWav(file) {
  const sr = 48000, parts = [[0.4, 0], [1.2, 261.63, 261.63], [2.6, 261.63, 783.99], [1.4, 783.99, 783.99], [0.8, 0]];
  const samples = [];
  let ph = 0;
  for (const [d, a, b] of parts) {
    const n = Math.round(d * sr);
    for (let i = 0; i < n; i++) {
      if (!a) { samples.push(0); continue; }
      const f = a * Math.pow(b / a, i / n) * Math.pow(2, (0.3 * Math.sin(2 * Math.PI * 5.5 * (samples.length / sr))) / 12);
      ph += (2 * Math.PI * f) / sr;
      samples.push(0.35 * Math.sin(ph) + 0.15 * Math.sin(2 * ph) + 0.07 * Math.sin(3 * ph));
    }
  }
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  fs.writeFileSync(file, buf);
}
fs.mkdirSync(OUT, { recursive: true });
sirenWav(path.join(OUT, 'siren.wav'));

test('range', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  check('before: says what it does', /About a minute/.test(await p.textContent('#range-status')));
  await p.click('#range-btn');
  check('needs the mic first', /Start the mic first/.test(await p.textContent('#range-status')));
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  await p.click('#range-btn');
  check('button turns into Done', (await p.textContent('#range-btn')) === 'Done');
  await p.click('#drone');
  await p.keyboard.press('d');
  await sleep(100);
  check('drone refuses to start during Find my range', (await p.evaluate(() => window.__state.drone)) === null && (await p.textContent('#drone')) === 'Drone');
  await p.waitForFunction(() => /highest G5/.test(document.getElementById('range-status').textContent), null, { timeout: 15000 }).catch(() => {});
  check('shows lowest and highest so far while singing', /Lowest C4 · highest G5/.test(await p.textContent('#range-status')), await p.textContent('#range-status'));
  await p.click('#range-btn');
  const st = await p.textContent('#range-status');
  check('result: C4–G5, about 1.6 octaves, a voice type', /Your range: C4–G5 \(1\.6 octaves\), closest to (mezzo-soprano|soprano)/.test(st), st);
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('range')));
  check('saved', saved && saved.lo === 60 && saved.hi === 79, JSON.stringify(saved));
  check('button back to Find my range', (await p.textContent('#range-btn')) === 'Find my range');

  // exercises start inside that range
  await p.selectOption('#exercise', 'examples/warmup-scale.txt');
  await p.waitForFunction(() => window.__state.exerciseMode && window.__state.chart);
  const ex = await p.evaluate(() => ({ key: window.__state.key, ms: window.__state.chart.notes.map((n) => n.midi) }));
  check('the C3 warm-up moves up into C4–G5', ex.key >= 12 && ex.ms.every((m) => m >= 60 && m <= 79), JSON.stringify(ex));
  // his own Key +/- on top is kept for the next exercise
  await p.click('#key-down');
  await p.selectOption('#exercise', 'examples/arpeggios.txt');
  await p.waitForFunction(() => window.__state.chart && /Arpeggios/.test(window.__state.chart.title));
  const ar = await p.evaluate(() => ({ key: window.__state.key, adj: localStorage.getItem('key_ex_adj'), ms: window.__state.chart.notes.map((n) => n.orig) }));
  check('Key − during one exercise carries to the next (on top of its fitted key)', ar.adj === '-1', JSON.stringify(ar));
  await p.click('#clock'); // leave the exercise

  // a song chart that sits outside the range in every octave (F#2–C4 spans more than the range allows at that place)
  const chart = ['#TITLE:Low song', '#ARTIST:Test', '#BPM:120', '#GAP:1000', ...[-18, -16, -14, -12, -10, -8, -6, -4, 0].map((pt, i) => `: ${i * 4} 3 ${pt} la `), 'E'].join('\n');
  const f = path.join(OUT, 'low-song.txt');
  fs.writeFileSync(f, chart);
  await p.setInputFiles('#usfile', f);
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'Low song');
  check('a key that fits is offered', !(await p.$eval('#key-fit', (e) => e.hidden)) && /outside your range/.test(await p.textContent('#key-fit')), await p.textContent('#key-fit'));
  const btn = await p.textContent('#key-fit button');
  await p.click('#key-fit button');
  const key = await p.evaluate(() => window.__state.key);
  check('the button sets that key and the hint goes', btn === `Use key ${key > 0 ? '+' : ''}${key}` && key !== 0 && await p.$eval('#key-fit', (e) => e.hidden), `${btn} -> ${key}`);
  // a chart that fits: no hint
  await p.click('#key-down'); await p.click('#key-up');
  const fitChart = ['#TITLE:Fits', '#ARTIST:Test', '#BPM:120', '#GAP:1000', ...[0, 2, 4, 5, 7].map((pt, i) => `: ${i * 4} 3 ${pt} la `), 'E'].join('\n');
  fs.writeFileSync(f, fitChart);
  await p.setInputFiles('#usfile', f);
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'Fits');
  await p.click('#key-down'); await p.click('#key-up'); // whatever key the hint left, the chart fits at many keys
  check('a chart that fits: no hint', await p.$eval('#key-fit', (e) => e.hidden), await p.textContent('#key-fit'));
}, { mic: path.relative(require('./lib.cjs').FIXTURES, path.join(OUT, 'siren.wav')) });
