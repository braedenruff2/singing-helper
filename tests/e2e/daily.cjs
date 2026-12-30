// S29 "Today's practice": one button runs six steps by itself; the banner names each; skip, stop, picking something else;
// the day, streak and week-to-week line; his own chart and key back afterwards; fits on a phone.
// (The steps' clocks are moved on in the test: the whole routine is about 3 minutes.)   node tests/e2e/daily.cjs
const path = require('path');
const { test, EXAMPLES } = require('./lib.cjs');
const offScreen = (p, sels) => p.evaluate((ss) => ss.filter((s) => { const r = document.querySelector(s).getBoundingClientRect(); return !(r.width > 0 && r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1); }), sels);

test('daily', async ({ url, newPage, check, shot, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => { const D = Date; const now = new D(2026, 11, 30, 20, 0).getTime() - D.now(); window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() + now); } static now() { return D.now() + now; } }; });
  await p.goto(url);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('range', JSON.stringify({ lo: 50, hi: 66 })); localStorage.setItem('key_ex_adj', '3'); localStorage.setItem('daily', JSON.stringify([{ day: '2026-12-28', pct: 0.5, sung: 6, of: 6 }, { day: '2026-12-29', pct: 0.6, sung: 6, of: 6 }])); });
  await p.reload();
  await p.setInputFiles('#usfile', path.join(EXAMPLES, 'sustain.txt'));
  await p.waitForFunction(() => window.__state.chart);
  await p.click('#key-up');
  const bar = () => p.textContent('#daily-bar');
  const nthStep = (n) => p.waitForFunction((k) => document.getElementById('daily-bar').textContent.startsWith(k + ' of 6') && window.__state.exerciseMode && performance.now() - window.__state.manualClock < window.__state.chart.notes[0].t, n, { timeout: 15000 });
  // sing a while on the step's notes (the fake mic sings the scale: any note counts as sung), then to its end
  const singOn = async (ms) => { await p.evaluate(() => { window.__state.manualClock -= 2000; }); await sleep(ms); };
  const toEnd = () => p.evaluate(() => { const st = window.__state, l = st.chart.notes[st.chart.notes.length - 1]; st.manualClock = performance.now() - (l.t + l.dur + 600); });

  await p.click('#daily');
  await nthStep(1);
  check('starts the mic and the first step', await p.evaluate(() => !!window.__state.node && window.__state.chart.title.length > 0), await bar());
  check('Loop and Summary make room for Skip and Stop', await p.evaluate(() => ['loop', 'summary-btn', 'daily'].every((i) => document.getElementById(i).hidden) && ['daily-skip', 'daily-stop'].every((i) => !document.getElementById(i).hidden)));
  await singOn(4500); await toEnd();
  await p.waitForFunction(() => /Next: Range slide/.test(document.getElementById('daily-bar').textContent), null, { timeout: 4000 });
  check('between steps: how it went and what is next', /^\d+% on pitch\. Next: /.test(await bar()), await bar());
  await nthStep(2);
  const slide = await p.evaluate(() => { const m = window.__state.chart.notes.map((n) => n.midi); return { lo: Math.min(...m), hi: Math.max(...m), key: window.__state.key, title: window.__state.chart.title }; });
  check('the slide fits his measured range, whatever key the exercises have', slide.title === 'Range slide' && slide.key === 0 && slide.lo >= 50 && slide.hi <= 66 && slide.hi - slide.lo >= 11, JSON.stringify(slide));
  check('his own key shift is untouched', await p.evaluate(() => localStorage.getItem('key_ex_adj')) === '3');
  await singOn(4500); await toEnd();
  await nthStep(3);
  await singOn(4500); await toEnd();
  await nthStep(4);
  await p.click('#daily-skip');
  await nthStep(5);
  check('Skip goes straight to the next step', true, await bar());
  await singOn(14000); await toEnd();
  await nthStep(6);
  check('the song’s melody plays', await p.evaluate(() => document.getElementById('guide').checked));
  await singOn(4500); await toEnd();
  await p.waitForFunction(() => document.getElementById('summary').open, null, { timeout: 6000 });
  const sum = await p.textContent('#summary-body');
  check('at the end: done, with every step', /Today’s practice done: \d+% on pitch/.test(sum) && /Long held notes: skipped/.test(sum) && /Arpeggios: \d+%/.test(sum), sum);
  check('streak counts the days before', /3 days in a row/.test(sum), sum);
  const after = await p.evaluate(() => ({ days: JSON.parse(localStorage.getItem('daily')), hist: JSON.parse(localStorage.getItem('history')).length, ex: window.__state.exerciseMode, chart: window.__state.chart && window.__state.chart.title, key: window.__state.key, guide: document.getElementById('guide').checked, btn: document.getElementById('daily').textContent, bar: document.getElementById('daily-bar').hidden }));
  check('the day is saved, and the sung steps are in Progress', after.days.length === 3 && after.days[2].day === '2026-12-30' && after.days[2].sung >= 4 && after.hist >= 3 && after.hist <= 5, JSON.stringify(after));
  check('his own chart and key are back, the guide tone is off', !after.ex && after.chart === 'Sustain practice' && after.key === 1 && !after.guide && after.bar, JSON.stringify(after));
  check('the button shows today is done', /✓/.test(after.btn), after.btn);
  await p.click('#summary button');

  // stopping part way counts nothing and changes nothing
  await p.click('#daily'); await nthStep(1); await p.click('#daily-stop');
  check('Stop: back to his chart, no day changed', await p.evaluate(() => !window.__state.exerciseMode && window.__state.chart.title === 'Sustain practice' && document.getElementById('daily-bar').hidden && JSON.parse(localStorage.getItem('daily')).length === 3 && !document.getElementById('loop').hidden));
  // picking another exercise takes over
  await p.click('#daily'); await nthStep(1);
  await p.selectOption('#exercise', 'examples/arpeggios.txt');
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'Arpeggios');
  await toEnd(); await sleep(1500);
  check('picking an exercise ends the practice and stays on it', await p.evaluate(() => window.__state.exerciseMode && window.__state.chart.title === 'Arpeggios' && document.getElementById('daily-bar').hidden && !document.getElementById('daily').hidden));
  await p.selectOption('#exercise', '');
  // all skipped: not a day, and says why
  await p.evaluate(() => localStorage.removeItem('daily'));
  await p.click('#daily');
  for (let i = 1; i <= 6; i++) { await nthStep(i); await p.click('#daily-skip'); }
  await p.waitForFunction(() => document.getElementById('summary').open);
  check('nothing sung: today isn’t counted', /isn’t counted yet/.test(await p.textContent('#summary-body')) && await p.evaluate(() => localStorage.getItem('daily')) == null);
  await p.close();

  for (const [name, width, height] of [['phone upright', 360, 700], ['phone on its side', 740, 330]]) {
    const q = await newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    await q.goto(url);
    let off = await offScreen(q, ['#daily', '#loop', '#summary-btn', '#lyr-next', '#roll']);
    check(`${name}: the button is on the first screen`, !off.length, off.join(' '));
    await q.click('#daily');
    await q.waitForFunction(() => /^1 of 6/.test(document.getElementById('daily-bar').textContent) && document.getElementById('lyr-next').textContent);
    off = await offScreen(q, ['#daily-bar', '#daily-skip', '#daily-stop', '#lyr-cur', '#lyr-next', '#roll', '#note']);
    check(`${name}: banner, Skip, Stop, notes and words all on the screen`, !off.length && await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), off.join(' '));
    if (process.env.SHOTS) await shot(q, `daily-${width}.png`);
    await q.close();
  }
}, { mic: 'sing.wav' });
