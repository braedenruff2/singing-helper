// Live song pitch only while someone sings: with synced lyrics, the song's pitch in an instrumental stretch (after a
// short line, "♪" lines) isn't drawn or used as the note to match; without lyrics everything counts as before.
// node tests/e2e/song-voicing.cjs
const { test } = require('./lib.cjs');
test('song-voicing', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  // the "band" holds A4 the whole time; the clock runs from now; one short line at 0 s, then "♪" at 10 s
  await p.evaluate(async () => {
    const ac = new AudioContext(); const dest = ac.createMediaStreamDestination();
    const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 440;
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2500; const g = ac.createGain(); g.gain.value = 0.25;
    o.connect(f).connect(g).connect(dest); o.start();
    await window.__captureSong(dest.stream);
    document.getElementById('clock').click();
    window.__state.lyrics = [{ t: 0, end: 10000, text: 'Hi' }, { t: 10000, end: 30000, text: '♪' }];
  });
  const sample = () => p.evaluate(() => ({ song: Math.round(performance.now() - window.__state.manualClock), target: window.__songTarget(),
    s: window.__state.ref.pitch && window.__state.ref.pitch.s }));
  await sleep(1500);
  const a = await sample();
  check('while the line is sung: the song pitch is the note to match', a.target != null && Math.abs(a.target - 69) < 0.6, JSON.stringify(a));
  check('song pitch carries its place in the song', a.s != null && Math.abs(a.s - a.song) < 400, JSON.stringify(a));
  await p.waitForFunction(() => performance.now() - window.__state.manualClock > 5200, null, { timeout: 10000 });
  const b = await sample();
  check('the band after the line: no note to match', b.target == null, JSON.stringify(b));
  // a trace point drawn? count the ones the page would draw now (sung) vs kept (all)
  const tr = await p.evaluate(() => { const t = window.__state.ref.trace; return { all: t.length, late: t.filter((q) => q.s > 4500).length }; });
  check('trace still kept (for when lyrics change), with song times', tr.all > 20 && tr.late > 0, JSON.stringify(tr));
  // no lyrics: everything counts again
  await p.evaluate(() => { window.__state.lyrics = null; });
  await sleep(200);
  const c = await sample();
  check('without lyrics the song pitch is the note to match again', c.target != null && Math.abs(c.target - 69) < 0.6, JSON.stringify(c));
}, { mic: 'sing.wav' });
