// Built-in carols (examples/carol-*.txt, #MELODY:yes): picking one plays its melody as the guide tone (the guide is
// ticked for the carol only, never saved as his setting), shows its words, and leaving it unticks the guide again,
// unless he changed the tick himself meanwhile. A guide he already had on stays on.
// node tests/e2e/carols.cjs
const { test } = require('./lib.cjs');
test('carols', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => {
    window.__g = 0;
    const orig = AudioParam.prototype.setTargetAtTime;
    AudioParam.prototype.setTargetAtTime = function (v, t, c) { if (v === 0.12 || v === 0) window.__g = v; return orig.call(this, v, t, c); };
  });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  const opts = await p.evaluate(() => [...document.querySelectorAll('#exercise optgroup:has(option[value*="carol-"]) option')].map((o) => o.value));
  check('carols listed in their own group', opts.length >= 4 && opts.every((v) => /examples\/carol-/.test(v)), JSON.stringify(opts));

  await p.uncheck('#guide');
  await p.selectOption('#exercise', 'examples/carol-silent-night.txt');
  await p.waitForFunction(() => window.__state.exerciseMode && window.__state.chart && window.__state.chart.melody);
  check('guide ticked for the carol', await p.isChecked('#guide'));
  check('status says carol + melody', /Carol: “Silent Night”.*melody/.test(await p.textContent('#us-status')), await p.textContent('#us-status'));
  // the first note comes 2 s after picking: the tone should sound during it, at the chart's (key-shifted) note
  await p.waitForFunction(() => { const st = window.__state, n = st.chart.notes[0]; const song = performance.now() - st.manualClock + st.offset; return song > n.t + 150; }, null, { timeout: 8000 });
  await sleep(150);
  check('melody sounds during the first note', await p.evaluate(() => window.__g) === 0.12);
  const words = await p.evaluate(() => document.body.innerText);
  check('carol words on screen', /Silent night/.test(words));
  // another setting changed while the carol plays must not save the carol's tick as his own
  await p.click('#smooth');
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('prefs') || '{}'));
  check('auto guide not saved as his setting', saved.guide === false && saved.smooth === true, JSON.stringify(saved));
  await p.selectOption('#exercise', '');
  await p.waitForFunction(() => !window.__state.exerciseMode);
  check('guide unticked again after the carol', !(await p.isChecked('#guide')));

  // a carol, then a plain exercise: the guide goes back off for the exercise
  await p.selectOption('#exercise', 'examples/carol-jingle-bells.txt');
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.melody && window.__state.exerciseMode);
  check('guide on for the second carol', await p.isChecked('#guide'));
  await p.selectOption('#exercise', 'examples/warmup-scale.txt');
  await p.waitForFunction(() => window.__state.chart && !window.__state.chart.melody && window.__state.exerciseMode);
  check('guide off for a plain exercise after a carol', !(await p.isChecked('#guide')));

  // he unticks it during a carol: it stays off, and leaving doesn't change it either
  await p.selectOption('#exercise', 'examples/carol-deck-the-halls.txt');
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.melody);
  await p.uncheck('#guide');
  await sleep(300);
  check('his untick silences the melody', await p.evaluate(() => window.__g) === 0);
  await p.selectOption('#exercise', '');
  await p.waitForFunction(() => !window.__state.exerciseMode);
  check('stays off after leaving', !(await p.isChecked('#guide')));

  // he had the guide on already: a carol leaves it on, and so does leaving the carol
  await p.check('#guide');
  await p.selectOption('#exercise', 'examples/carol-we-wish-you.txt');
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.melody);
  await p.selectOption('#exercise', '');
  await p.waitForFunction(() => !window.__state.exerciseMode);
  check('his own guide setting kept', await p.isChecked('#guide') && (await p.evaluate(() => JSON.parse(localStorage.getItem('prefs')).guide)) === true);
  // the order follows the season: on New Year's Eve the Songs group leads with Auld Lang Syne
  for (const [d, want] of [[[2026, 11, 31], 'examples/song-auld-lang-syne.txt'], [[2026, 11, 10], 'examples/carol-silent-night.txt'], [[2026, 5, 10], 'examples/song-amazing-grace.txt']]) {
    const q = await newPage(); await q.addInitScript((x) => { window.__today = new Date(...x); }, d); await q.goto(url);
    const o = await q.evaluate(() => [...document.querySelectorAll('#exercise optgroup option')].map((x) => x.value));
    check(`list on ${d[0]}-${d[1] + 1}-${d[2]} starts with ${want.replace(/.*\//, '')}`, o[0] === want && o.length === 10, o[0]);
    if (d[2] === 31) {
      await q.selectOption('#exercise', want); await q.waitForFunction(() => window.__state.exerciseMode && window.__state.chart && window.__state.chart.melody);
      check('a song is called a song, not a carol', /^Song: “Auld Lang Syne”/.test(await q.textContent('#us-status')), await q.textContent('#us-status'));
    }
    await q.close();
  }
});
