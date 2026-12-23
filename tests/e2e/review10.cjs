// Review of the exercise / practice-summary code (22 Dec 2026):
// 1. Stopping or switching an exercise (they never end by themselves) keeps the run in Progress, Y pressed or not
// 2. "Hear it, sing it back": a note sung but well off says "not matched", not "not sung"
// 3. The same exercise twice in one visit is two records in Progress, not one replacing the other
// 4. An exercise waits while the page is hidden (its tones stop then), so the notes played meanwhile aren't misses
// 5. A note still being sung isn't listed as a miss; Progress saves an echo run as found / notes to sing
// node tests/e2e/review10.cjs
const { test } = require('./lib.cjs');

test('review10', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  const hist = () => p.evaluate(() => JSON.parse(localStorage.getItem('history') || '[]'));
  // waits for the newly picked exercise's chart (switching from another one, the old chart is there until it loads)
  const pick = async (file) => {
    await p.evaluate(() => { window.__prevChart = window.__state.chart; });
    await p.selectOption('#exercise', file);
    await p.waitForFunction(() => window.__state.exerciseMode && window.__state.chart && window.__state.chart !== window.__prevChart && window.__state.chart.notes.length);
  };
  // sing the first `n` notes of the chart: `good` of every 10 frames on pitch
  const sing = (n, good) => p.evaluate(([n, good]) => {
    const st = window.__state;
    st.runSong = st.chart.title;
    st.chart.notes.slice(0, n).forEach((x, i) => st.hits.set(i, { good, total: 10, near: 10, sum: 0, sq: 0, trace: [x.t, 0, x.t + 20, 0] }));
  }, [n, good]);
  const summary = async () => {
    await p.click('#summary-btn');
    const t = await p.textContent('#summary-body');
    await p.evaluate(() => document.getElementById('summary').close());
    return t;
  };

  // 1. sing the scale warm-up, then stop it without pressing Y
  await pick('examples/warmup-scale.txt');
  await sing(8, 9);
  await p.click('#clock'); // "Stop exercise"
  let h = await hist();
  check('stopping an exercise keeps the run in Progress', h.length === 1 && h[0].notes === 8 && h[0].pct === 1, JSON.stringify(h));
  // switching straight to another exercise keeps it too
  await pick('examples/warmup-scale.txt');
  await sing(6, 2);
  await pick('examples/arpeggios.txt');
  h = await hist();
  check('switching exercise keeps the run in Progress', h.length === 2 && h[1].notes === 6 && h[1].pct === 0, JSON.stringify(h));
  check('the switched-to exercise starts with an empty score', await p.evaluate(() => window.__state.hits.size === 0));

  // 3. the same exercise again: Y on each run, two records (and Y twice on one run is still one)
  await p.selectOption('#exercise', '');
  await p.evaluate(() => localStorage.setItem('history', '[]'));
  await pick('examples/warmup-scale.txt');
  await sing(6, 2);
  await summary();
  await summary();
  check('Y twice on one run: one record', (await hist()).length === 1, JSON.stringify(await hist()));
  await p.click('#clock');
  await pick('examples/warmup-scale.txt');
  await sing(6, 9);
  await summary();
  h = await hist();
  check('a second run of the same exercise is a record of its own', h.length === 2 && h[0].pct === 0 && h[1].pct === 1, JSON.stringify(h));
  check('both are shown under recent practice', /Your recent practice/.test(await summary()));
  await p.click('#clock');

  // 2. + 5. echo: a sung-but-off note, a silent note, a note still being sung
  await p.evaluate(() => localStorage.setItem('history', '[]'));
  await pick('examples/echo.txt');
  const r = await p.evaluate(() => {
    const st = window.__state, ns = st.chart.notes;
    // notes to sing are 1, 3, 5...; put the clock in the middle of note 5
    st.manualClock = performance.now() - (ns[5].t + ns[5].dur / 2);
    const tr = (n, c) => { const a = []; for (let t = n.t; t < n.t + Math.min(n.dur, 600); t += 20) a.push(t, c); return a; };
    st.hits.set(1, { good: 0, total: 30, near: 0, sum: 0, sq: 0, trace: tr(ns[1], 200) }); // 2 semitones off throughout
    // note 3: silent
    st.hits.set(5, { good: 0, total: 3, near: 3, sum: 300, sq: 30000, trace: [ns[5].t, 100, ns[5].t + 20, 100, ns[5].t + 40, 100] }); // sliding in
    st.runSong = st.chart.title;
    return { m1: ns[1].midi, m3: ns[3].midi, m5: ns[5].midi };
  });
  const text = await summary();
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const nm = (m) => names[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
  const items = await p.$$eval('#summary-body li', (els) => els.map((e) => e.textContent));
  const line = (m, re) => items.some((s) => s.startsWith(nm(m) + ':') && re.test(s));
  check('a note sung 2 semitones off is "not matched", not "not sung"', line(r.m1, /not matched/), items.join(' | '));
  check('a silent note is "not sung"', line(r.m3, /not sung/), items.join(' | '));
  check('the note still being sung is not counted yet', /found 0 of 2 notes/.test(text), text);
  h = await hist();
  check('Progress saves the echo run as found / notes to sing (0 of 2)', h.length === 1 && h[0].pct === 0 && h[0].notes === 2, JSON.stringify(h));

  // 4. the page hidden for 3 s during an exercise: the exercise waits
  const hide = (v) => p.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { value: v, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, v);
  const pos = () => p.evaluate(() => performance.now() - window.__state.manualClock + window.__state.offset);
  const before = await pos();
  await hide(true);
  check('while hidden nothing is scored', await p.evaluate(() => !!window.__state.exHiddenAt));
  await sleep(3000);
  await hide(false);
  const moved = (await pos()) - before;
  check('back after 3 s hidden: the exercise carries on where it was (moved < 1 s)', moved >= 0 && moved < 1000, Math.round(moved));
  check('and scores again', await p.evaluate(() => window.__state.exHiddenAt == null));
  // a hidden page while a song (no exercise) plays: no change to the song clock
  await p.click('#clock');
  await p.click('#clock'); // Start clock
  const b2 = await pos();
  await hide(true); await sleep(1000); await hide(false);
  const m2 = (await pos()) - b2;
  check('outside an exercise the clock is not held while hidden', m2 >= 900, Math.round(m2));
});
