// Review 14 (23 Dec): Live song pitch voicing with a duet chart counts while EITHER singer sings (it used only his
// part's lines, so the other singer's pitch was hidden as "band"). Fails on the code before the fix.
//   node tests/e2e/review14.cjs
const { test } = require('./lib.cjs');
// BPM 300 = 50 ms beats, #GAP 0: P1 sings 0-1 s, P2 sings 10-11 s
const DUET = '#TITLE:Duet\n#ARTIST:Two\n#BPM:300\n#GAP:0\n#P1:Ann\n#P2:Bob\nP1\n: 0 20 0 Ann\nP2\n: 200 20 4 Bob\nE\n';
test('review14', async ({ url, newPage, check }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.waitForFunction(() => window.__voice && window.__state);
  const r = await p.evaluate(async (txt) => {
    const { parseUltraStar } = await import('./lyrics.js');
    const c = parseUltraStar(txt, { part: 1 }); c.src = txt;
    window.__state.chart = c; window.__state.lyrics = null;
    return { ann: window.__voice.sung(500), bob: window.__voice.sung(10500), gap: window.__voice.sung(6000), parts: c.parts };
  }, DUET);
  check('duet chart: his own line counts as sung', r.ann, JSON.stringify(r));
  check('duet chart: the other singer\'s line counts as sung too', r.bob, JSON.stringify(r));
  check('duet chart: the gap between them does not', !r.gap, JSON.stringify(r));
});
