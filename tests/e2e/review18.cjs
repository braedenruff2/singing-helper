// review18 (older practice features): output-delay calibration with Bluetooth-sized lags (speaker loopback 550 ms,
// taps 420 ms late; both wrapped to the next click before), the melody guide tone played outDelay early (it was
// heard late), Key +/- stops at +-12 (as saved keys are read back), a new chart clears the old chart's loop.
// node tests/e2e/review18.cjs
const { test } = require('./lib.cjs');
test('review18', async ({ url, newPage, check }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => {
    window.__f = [];
    const orig = AudioParam.prototype.setTargetAtTime;
    // guide tone pitch changes (frequencies; gains are <= 1), with the song time they were set at
    AudioParam.prototype.setTargetAtTime = function (v, t, c) { if (v > 20 && window.__songPos) window.__f.push([window.__songPos(), v]); return orig.call(this, v, t, c); };
  });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);

  // speakers: clicks -> 550 ms -> "mic" (a Bluetooth speaker's round trip)
  await p.evaluate(() => {
    const s = window.__state, ctx = s.ctx;
    const out = ctx.createGain(), dl = ctx.createDelay(1); dl.delayTime.value = 0.55;
    const mic = ctx.createGain();
    out.connect(dl).connect(mic);
    s.clickOut = out; s.micSrc = mic; s.micLatency = 0;
  });
  await p.click('#cal-mic');
  await p.waitForFunction(() => /set to|Couldn't/.test(document.getElementById('cal-status').textContent), null, { timeout: 20000 });
  const mic = await p.textContent('#cal-status');
  const mm = /set to (\d+) ms/.exec(mic);
  check('speaker measurement ~550 ms (was 100: the next click)', mm && Math.abs(+mm[1] - 550) <= 15, mic);
  await p.evaluate(() => { window.__state.clickOut = null; });

  // headphones: taps 420 ms after each click
  await p.click('#cal-tap');
  await p.waitForFunction(() => window.__state.tapClicks);
  await p.evaluate(async () => {
    const ctx = window.__state.ctx, { t0, gap, n } = window.__state.tapClicks;
    for (let i = 0; i < n; i++) {
      while (ctx.currentTime < t0 + i * gap + 0.42) await new Promise((r) => setTimeout(r, 2));
      dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
    }
  });
  await p.waitForFunction(() => /set to|Not enough/.test(document.getElementById('cal-status').textContent), null, { timeout: 20000 });
  const tap = await p.textContent('#cal-status');
  const tm = /set to (\d+) ms/.exec(tap);
  check('tap test ~420 ms (was 0)', tm && Math.abs(+tm[1] - 420) <= 20, tap);

  // the melody guide plays the note that will be due when it's heard: song + outDelay
  await p.evaluate(() => { localStorage.setItem('outDelay', '300'); });
  await p.reload();
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node && window.__state.outDelay === 300);
  await p.selectOption('#exercise', 'examples/carol-joy-to-the-world.txt');
  await p.waitForFunction(() => window.__state.exerciseMode && window.__state.chart && window.__state.chart.melody);
  await p.evaluate(() => { window.__f = []; });
  await p.waitForTimeout(7000);
  const res = await p.evaluate(() => {
    const notes = window.__state.chart.notes;
    const at = (s) => { const n = notes.find((x) => s >= x.t && s < x.t + x.dur); return n ? n.midi : null; };
    const near = (s) => notes.some((x) => Math.abs(s - x.t) < 80 || Math.abs(s - (x.t + x.dur)) < 80);
    let early = 0, now = 0, all = 0;
    for (const [s, f] of window.__f) {
      if (s == null || near(s + 300)) continue;
      const m = Math.round(69 + 12 * Math.log2(f / 440));
      const want = at(s + 300);
      if (want == null || f > 2 * 440 * Math.pow(2, (want - 69) / 12) * 0.97) continue; // the octave partial
      all++; if (m === want) early++; if (m === at(s)) now++;
    }
    return { all, early, now };
  });
  check('guide tone plays the note due outDelay later', res.all > 20 && res.early / res.all > 0.9, JSON.stringify(res));
  await p.click('#clock'); // leave the exercise

  // Key +/- stops at +12
  for (let i = 0; i < 15; i++) await p.click('#key-up');
  check('Key + stops at +12', (await p.textContent('#key-v')) === '+12' && (await p.evaluate(() => window.__state.key)) === 12, await p.textContent('#key-v'));
  for (let i = 0; i < 30; i++) await p.click('#key-down');
  check('Key - stops at -12', (await p.textContent('#key-v')) === '-12', await p.textContent('#key-v'));
  for (let i = 0; i < 12; i++) await p.click('#key-up');

  // a loop on chart A, then chart B loaded: no loop left jumping to A's line times
  const chart = (name, t) => `#TITLE:${name}\n#ARTIST:T\n#BPM:300\n#GAP:${t}\n: 0 20 0 la\n: 25 20 2 la\n- 50\n: 60 20 4 lo\n: 85 20 5 lo\nE\n`;
  await p.click('#clock');
  await p.setInputFiles('#usfile', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from(chart('A', 500)) });
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'A');
  await p.waitForTimeout(800);
  await p.click('#loop');
  await p.waitForFunction(() => window.__state.loop || /Stop/.test(document.getElementById('loop').textContent), null, { timeout: 3000 }).catch(() => {});
  const looped = await p.evaluate(() => !!window.__state.loop);
  await p.setInputFiles('#usfile', { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from(chart('B', 20000)) });
  await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'B');
  check('a new chart clears the old loop', looped && !(await p.evaluate(() => window.__state.loop)) && (await p.textContent('#loop')) === 'Loop line', 'looped first: ' + looped);
});
