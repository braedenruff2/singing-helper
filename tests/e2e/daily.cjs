// S29 "Today's practice": one button runs six steps by itself; the banner names each; skip, stop, picking something else;
// the day, streak and week-to-week line; his own chart and key back afterwards; fits on a phone.
// (The steps' clocks are moved on in the test: the whole routine is about 3 minutes.)   node tests/e2e/daily.cjs
const path = require('path');
const { test, EXAMPLES } = require('./lib.cjs');
const offScreen = (p, sels) => p.evaluate((ss) => ss.filter((s) => { const r = document.querySelector(s).getBoundingClientRect(); return !(r.width > 0 && r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1); }), sels);

test('daily', async ({ url, newPage, check, shot, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }); // (a slow file is played further down)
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
  await p.click('#key-up');
  check('Key + during the slide counts on from his own shift', await p.evaluate(() => localStorage.getItem('key_ex_adj')) === '4');
  await p.click('#key-down');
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
  await p.click('#summary button'); await sleep(600);

  // stopping part way counts nothing and changes nothing
  await p.click('#daily'); await nthStep(1); await sleep(600); await p.click('#daily-stop');
  check('Stop: back to his chart, no day changed', await p.evaluate(() => !window.__state.exerciseMode && window.__state.chart.title === 'Sustain practice' && document.getElementById('daily-bar').hidden && JSON.parse(localStorage.getItem('daily')).length === 3 && !document.getElementById('loop').hidden));
  // picking another exercise takes over
  await sleep(600); await p.click('#daily'); await nthStep(1);
  await p.selectOption('#exercise', 'examples/arpeggios.txt');
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'Arpeggios');
  await toEnd(); await sleep(1500);
  check('picking an exercise ends the practice and stays on it', await p.evaluate(() => window.__state.exerciseMode && window.__state.chart.title === 'Arpeggios' && document.getElementById('daily-bar').hidden && !document.getElementById('daily').hidden));
  await p.selectOption('#exercise', '');
  // all skipped: not a day, and says why
  await p.evaluate(() => localStorage.removeItem('daily'));
  await sleep(600); await p.click('#daily'); await sleep(600);
  for (let i = 1; i <= 6; i++) { await nthStep(i); await p.click('#daily-skip'); }
  await p.waitForFunction(() => document.getElementById('summary').open);
  check('nothing sung: today isn’t counted', /isn’t counted yet/.test(await p.textContent('#summary-body')) && await p.evaluate(() => localStorage.getItem('daily')) == null);
  await p.click('#summary button'); await sleep(600);

  // 30 Dec review
  const tap2 = await p.evaluate(() => { const b = document.getElementById('daily').getBoundingClientRect(); return [b.left + 12, b.top + b.height / 2]; });
  await p.mouse.dblclick(...tap2); await nthStep(1);
  check('a double tap starts it, and doesn’t stop it again', await p.evaluate(() => !document.getElementById('daily-stop').hidden));
  // the mic goes (unplugged; the phone app in the background): it waits, says so, and does the step again
  await sleep(500);
  await p.evaluate(() => { const st = window.__state; st.micStream.getAudioTracks()[0].onended(); });
  await toEnd(); await sleep(700);
  check('no mic: it waits on this step and says why', /mic stopped: tap Start mic/.test(await bar()), await bar());
  await p.click('#start');
  await nthStep(1);
  check('mic back: the same step from its start', true, await bar());
  // Skip while mic is stopped: keep the mic-stopped banner and carry on at the next step once the mic returns
  await p.evaluate(() => { window.__state.micStream.getAudioTracks()[0].onended(); });
  await sleep(300);
  await p.click('#daily-skip'); await sleep(300);
  check('Skip while mic is off keeps the mic-stopped banner and names the next step', /Skipped\. The mic stopped: tap Start mic to carry on with Range slide/.test(await bar()), await bar());
  await p.click('#start');
  await nthStep(2);
  check('mic back: carries on with the next step after Skip', true, await bar());
  // Skip while a slow step is still loading: its late answer must not end the next step
  let slow = null;
  await p.route('**/examples/arpeggios.txt', async (r) => { await new Promise((ok) => { slow = ok; }); await r.continue(); });
  await p.evaluate(() => { window.__state.manualClock -= 60000; }); // the slide is long over
  await p.waitForFunction(() => /^3 of 6/.test(document.getElementById('daily-bar').textContent), null, { timeout: 8000 });
  await sleep(300); await p.click('#daily-skip');
  await nthStep(4); slow(); await sleep(800);
  check('a skipped step’s late file changes nothing', /^4 of 6/.test(await bar()) && await p.evaluate(() => window.__state.chart.title === 'Sustain practice'), await bar());
  await p.unroute('**/examples/arpeggios.txt');
  // L would loop one line for ever with its button hidden
  await p.keyboard.press('l');
  check('L does nothing during the practice', await p.evaluate(() => !window.__state.loop));
  await p.click('#range-btn');
  check('Find my range stops the practice', await p.evaluate(() => !!window.__state.rangeFind && !window.__state.exerciseMode && document.getElementById('daily-bar').hidden));
  await p.evaluate(() => { const D = Date, at = D.now(); window.__plus = 0; window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() + window.__plus); } static now() { return D.now() + window.__plus; } }; });
  await p.evaluate(() => { localStorage.setItem('daily', JSON.stringify([{ day: '2026-12-30', pct: 0.5, sung: 6, of: 6 }])); document.dispatchEvent(new Event('visibilitychange')); });
  const t1 = await p.textContent('#daily');
  await p.evaluate(() => { window.__plus = 864e5; document.dispatchEvent(new Event('visibilitychange')); });
  check('the next day the tick is gone when he comes back to the page', /✓/.test(t1) && !/✓/.test(await p.textContent('#daily')), t1);
  await p.close();

  // "Make notes from audio" finishing during the practice: the practice goes on, the chart is there afterwards
  const m = await newPage();
  await m.route('**/api/health', (r) => r.fulfill({ json: { ok: true } }));
  let answer = null;
  await m.route('**/api/chart?**', async (r) => { await new Promise((ok) => { answer = ok; }); await r.fulfill({ json: { chart: '#TITLE:Made\n#BPM:300\n#GAP:500\n: 0 12 0 a \n: 13 12 4 b\nE\n', notes: 2, lyrics: true } }); });
  await m.goto(url);
  await m.waitForFunction(() => !document.getElementById('gen').hidden);
  await m.setInputFiles('#genfile', { name: 'song.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('x') });
  await m.click('#daily');
  await m.waitForFunction(() => /^1 of 6/.test(document.getElementById('daily-bar').textContent) && window.__state.exerciseMode);
  while (!answer) await sleep(50);
  answer();
  await m.waitForFunction(() => /Made 2 notes/.test(document.getElementById('gen-status').textContent));
  check('notes made meanwhile don’t end the practice', await m.evaluate(() => window.__state.exerciseMode && !document.getElementById('daily-bar').hidden && window.__state.chart.title !== 'Made'), await m.textContent('#us-status'));
  await sleep(600); await m.click('#daily-stop');
  check('and are there when it ends', await m.evaluate(() => window.__state.chart && window.__state.chart.title === 'Made'));
  await m.close();

  for (const [name, width, height] of [['phone upright', 360, 700], ['phone on its side', 740, 330]]) {
    const q = await newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    await q.goto(url);
    let off = await offScreen(q, ['#daily', '#loop', '#summary-btn', '#lyr-next', '#roll']);
    check(`${name}: the button is on the first screen`, !off.length, off.join(' '));
    await q.click('#daily');
    await q.waitForFunction(() => /^1 of 6/.test(document.getElementById('daily-bar').textContent) && document.getElementById('lyr-next').textContent);
    off = await offScreen(q, ['#daily-bar', '#daily-skip', '#daily-stop', '#lyr-cur', '#lyr-next', '#roll', '#note']);
    const barBox = await q.evaluate(() => {
      const el = document.getElementById('daily-bar'), old = el.textContent;
      const r1 = el.getBoundingClientRect();
      el.textContent = '5 of 6: Hear two notes, sing them back · listen first, then sing';
      const r2 = el.getBoundingClientRect();
      el.textContent = old;
      return { w: Math.round(r1.width), h: Math.round(r1.height), lw: Math.round(r2.width), lh: Math.round(r2.height) };
    });
    check(`${name}: banner, Skip, Stop, notes and words all on the screen`, !off.length && await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), off.join(' '));
    check(`${name}: banner uses available width (not squeezed to half screen)`, barBox.h <= 40 && barBox.lw > Math.min(width - 32, 420) && barBox.lh <= (width < 500 ? 60 : 40), JSON.stringify(barBox));
    if (process.env.SHOTS) await shot(q, `daily-${width}.png`);
    await q.close();
  }
}, { mic: 'sing.wav' });
