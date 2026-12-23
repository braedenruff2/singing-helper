// Review of 22-23 Dec's new code (Find my range, Check my setup):
// 1. No clipboard (plain http on the home network, some WebViews): the report is shown selected and stops updating
// 2. The mic stops while Find my range listens: nothing is saved (it used to save the half-sung range after 60 s)
// 3. Find my range stops a running exercise first (the mic would take its tones for held notes)
// 4. Starting an exercise whose fitted key is clamped at +12 doesn't shrink his saved Key +/- shift
// node tests/e2e/review11.cjs
const { test } = require('./lib.cjs');

test('review11', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => {
    if (navigator.clipboard) navigator.clipboard.writeText = () => Promise.reject(new Error('not allowed'));
  });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();

  // 4. range C4-G5 (fits the C3 warm-up at +12, the clamp) and a saved shift of +5
  await p.evaluate(() => { localStorage.setItem('range', JSON.stringify({ lo: 60, hi: 79 })); localStorage.setItem('key_ex_adj', '5'); });
  await p.reload();
  await p.selectOption('#exercise', 'examples/warmup-scale.txt');
  await p.waitForFunction(() => window.__state.exerciseMode && window.__state.chart);
  const k = await p.evaluate(() => ({ key: window.__state.key, adj: localStorage.getItem('key_ex_adj') }));
  check('a clamped exercise key leaves his shift alone', k.key === 12 && k.adj === '5', JSON.stringify(k));
  await p.click('#key-down');
  check('his own Key − still saves the shift', await p.evaluate(() => localStorage.getItem('key_ex_adj')) !== '5');

  // 3. Find my range during the exercise: the exercise stops first
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  await p.click('#range-btn');
  const r3 = await p.evaluate(() => ({ ex: window.__state.exerciseMode, rf: !!window.__state.rangeFind, st: document.getElementById('range-status').textContent }));
  check('Find my range stops the exercise first and says so', !r3.ex && r3.rf && /Exercise stopped/.test(r3.st), JSON.stringify(r3));

  // 2. a few held notes, then the mic stops: nothing saved, button back
  await p.evaluate(() => { localStorage.removeItem('range'); const rf = window.__state.rangeFind; rf.lo = 48; rf.hi = 53; });
  await p.evaluate(() => window.__state.micStream.getAudioTracks()[0].dispatchEvent(new Event('ended')));
  const r2 = await p.evaluate(() => ({ rf: !!window.__state.rangeFind, btn: document.getElementById('range-btn').textContent, st: document.getElementById('range-status').textContent, saved: localStorage.getItem('range') }));
  check('mic stopped mid-way: range finding ends, nothing saved', !r2.rf && r2.btn === 'Find my range' && r2.saved === null && /mic stopped/i.test(r2.st), JSON.stringify(r2));

  // 1. Check my setup without a clipboard
  await p.click('#setup-btn');
  await p.waitForFunction(() => document.getElementById('setup').open && window.__state.node);
  await sleep(300);
  await p.click('#setup-copy');
  await sleep(400);
  const r1 = await p.evaluate(() => {
    const ta = document.getElementById('setup-report');
    return { ta: !!ta, sel: ta ? ta.selectionEnd - ta.selectionStart : 0, len: ta ? ta.value.length : 0, focused: document.activeElement === ta, msg: document.getElementById('setup-copied').textContent };
  });
  check('no clipboard: the report is shown, selected', r1.ta && r1.len > 50 && r1.sel === r1.len && r1.focused, JSON.stringify(r1));
  await sleep(400);
  check('and stays (no longer redrawn away)', await p.evaluate(() => !!document.getElementById('setup-report')));
}, { ignore: /not allowed/ });
