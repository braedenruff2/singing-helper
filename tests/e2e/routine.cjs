// S29: "Today's 10 minutes" daily routine (warm-up, range slide, echo, daily song), day streak and weekly trend.
//   node tests/e2e/routine.cjs
const { test } = require('./lib.cjs');

test('routine', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => { window.__today = new Date(2026, 11, 29, 10, 0); });
  await p.goto(url);
  await p.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('range', JSON.stringify({ lo: 45, hi: 69 }));
    const old = (daysAgo, pct) => {
      const d = new Date(2026, 11, 29 - daysAgo, 9, 0);
      const z = (n) => String(n).padStart(2, '0');
      return { day: `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`, at: d.getTime(), pct, totalNotes: 20, steps: [] };
    };
    // 1-day streak alive from yesterday, plus one routine last week (70%)
    localStorage.setItem('routine', JSON.stringify([old(7, 0.7), old(1, 0.8)]));
    // manual exercise shift must not push the generated Range slide outside the measured range
    localStorage.setItem('key_ex_adj', '8');
  });
  await p.reload();

  const initialStats = await p.textContent('#routine-stats');
  check('shows existing streak and weekly baseline on load', /1-day streak.*This week: 80%.*vs last week 70%.*up 10 pts/.test(initialStats), initialStats);

  const waitStep = (n) => p.waitForFunction((k) => window.__state.routine && !window.__state.routine.loading && window.__state.routine.i === k - 1, n);
  // Start routine and skip through all 4 steps with zero notes -> nothing saved to streak
  await p.click('#routine-btn');
  await waitStep(1);
  check('step 1 starts warm-up and shows Next step button', (await p.textContent('#routine-status')).includes('Major scale warm-up') && !(await p.isHidden('#routine-next')) && !(await p.isHidden('#routine-skip')) && !(await p.isDisabled('#routine-next')));
  await p.click('#routine-next');
  await waitStep(2);
  const slideRange = await p.evaluate(() => {
    const ms = window.__state.chart.notes.map((n) => n.midi);
    return { lo: Math.min(...ms), hi: Math.max(...ms), key: window.__state.key, title: window.__state.chart.title };
  });
  check('step 2 generates Range slide centered inside measured range even with key_ex_adj set', slideRange.title === 'Range slide' && slideRange.lo === 51 && slideRange.hi === 63 && slideRange.key === 0, JSON.stringify(slideRange));
  await p.click('#routine-skip');
  await waitStep(3);
  check('step 3 runs an echo exercise', await p.evaluate(() => !!window.__state.chart && !!window.__state.chart.echo));
  // Advance clock past the first echo note without singing anything: skipping must still count as skipped, not 0%
  await p.evaluate(() => {
    const first = window.__state.chart.notes.find((n) => !n.listen && !n.free);
    window.__state.manualClock = performance.now() - (first.t + first.dur + 200);
  });
  await p.click('#routine-next');
  await waitStep(4);
  check('step 4 runs a built-in song with guide tone turned on automatically', await p.evaluate(() => !!window.__state.chart && !!window.__state.chart.melody && document.getElementById('guide').checked && !!window.__state.guideAuto));
  check('last step labels button Finish', (await p.textContent('#routine-next')) === 'Finish' && (await p.textContent('#routine-skip')) === 'Finish routine');
  await p.click('#routine-next');
  await p.waitForFunction(() => document.getElementById('summary').open);
  check('skipping with zero notes (even past an echo note) does not add to streak', /no notes sung/.test(await p.textContent('#summary-body')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('routine')).length)) === 2);
  check('guide tone turns back off after routine ends', await p.evaluate(() => !document.getElementById('guide').checked && !window.__state.guideAuto));
  await p.click('#summary button');

  // Now run with simulated singing hits on step 1 (6/6 = 100%) and step 4 (4/6 = 67%), auto-advancing step 1
  await p.click('#routine-btn');
  await waitStep(1);
  await p.evaluate(() => {
    for (let i = 0; i < 6; i++) window.__state.hits.set(i, { good: 10, total: 10, near: 10, sum: 0, sq: 0, trace: [] });
    // jump clock past the end of step 1 so auto-advance triggers step 2
    window.__state.manualClock = performance.now() - (window.__state.routine.lastEnd + 3000);
  });
  await waitStep(2);
  check('auto-advances when a step finishes', await p.evaluate(() => window.__state.routine.results.length === 1 && window.__state.routine.results[0].notes === 6));
  await p.click('#routine-next');
  await waitStep(3);
  await p.click('#routine-next');
  await waitStep(4);
  await p.evaluate(() => {
    for (let i = 0; i < 6; i++) window.__state.hits.set(i, { good: i < 4 ? 10 : 0, total: 10, near: 10, sum: 0, sq: 0, trace: [] });
  });
  await p.click('#routine-next');
  await p.waitForFunction(() => document.getElementById('summary').open);
  const sumText = await p.textContent('#summary-body');
  const statsAfter = await p.textContent('#routine-stats');
  check('completing with sung notes saves routine and updates streak to 2', /Routine complete: 83% across 2 steps/.test(sumText) && /2-day streak/.test(statsAfter), `${sumText} | ${statsAfter}`);
  await p.click('#summary button');

  // Stop routine mid-way restores idle UI cleanly
  await p.click('#routine-btn');
  await p.waitForFunction(() => /Step 1\/4/.test(document.getElementById('routine-status').textContent));
  await p.click('#routine-btn');
  await p.waitForFunction(() => !window.__state.routine && !window.__state.exerciseMode);
  check('Stop routine exits exercise mode and hides Next step buttons', (await p.isHidden('#routine-next')) && (await p.isHidden('#routine-skip')) && (await p.textContent('#routine-btn')) === 'Today’s 10 min');

  // Phone sizes with #routine-next visible: no sideways scroll and Next step stays on screen
  for (const [name, width, height] of [['small phone', 360, 700], ['small phone on its side', 740, 330]]) {
    const m = await newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    await m.goto(url);
    await m.click('#routine-btn');
    await m.waitForFunction(() => /Step 1\/4/.test(document.getElementById('routine-status').textContent));
    await sleep(150);
    const lay = await m.evaluate(() => {
      const b = document.getElementById('routine-next').getBoundingClientRect();
      return {
        sideways: document.documentElement.scrollWidth - innerWidth,
        onScreen: b.width > 0 && b.height > 0 && b.top >= -1 && b.left >= -1 && b.bottom <= innerHeight + 1 && b.right <= innerWidth + 1,
      };
    });
    check(`${name}: no sideways scroll and Next step fits on screen`, lay.sideways <= 0 && lay.onScreen, JSON.stringify(lay));
    await m.close();
  }
});
