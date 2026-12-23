// Sing the sustain exercise with 5.5 Hz / ±40¢ vibrato; the summary should report it.
// node tests/e2e/vibrato-summary.cjs [fixtures/sustain-vibrato.wav]
const path = require('path');
const { test, EXAMPLES } = require('./lib.cjs');
test('vibrato-summary', async ({ url, newPage, check }) => {
  const p = await newPage();
  await p.goto(url);
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  await p.click('#clock');
  await p.setInputFiles('#usfile', path.join(EXAMPLES, 'sustain.txt'));
  await p.waitForTimeout(9000);
  await p.click('#summary-btn');
  const s = (await p.textContent('#summary-body')).replace(/\s+/g, ' ');
  const v = /about ([\d.]+) wobbles per second, ±(\d+)¢/.exec(s);
  check('vibrato found', !!v, s.slice(0, 200));
  if (v) {
    check('vibrato rate ~5.5 Hz', Math.abs(+v[1] - 5.5) <= 0.6, v[1]);
    check('vibrato depth ~40¢', Math.abs(+v[2] - 40) <= 10, v[2]);
  }
  // Loop-style jump back over the notes: vibrato must be measured per pass, not over all passes together
  await p.keyboard.press('Escape');
  await p.evaluate(() => { window.__state.manualClock += 9000; }); // song time back 9 s
  await p.waitForTimeout(8000);
  await p.click('#summary-btn');
  const s2 = (await p.textContent('#summary-body')).replace(/\s+/g, ' ');
  const v2 = /about ([\d.]+) wobbles per second/.exec(s2);
  check('vibrato still ~5.5 Hz after singing the notes again', v2 && Math.abs(+v2[1] - 5.5) <= 0.8, (v2 && v2[1]) || s2.slice(0, 160));
  // held notes that drift or step (sliding up to the note, going flat) still show their vibrato; a straight tone with
  // a little noise doesn't; the rate is right on a short note whatever the phase (it was off by up to 0.6 Hz)
  const syn = await p.evaluate(() => {
    const mk = (f, dur, ph = 0) => { const tr = []; let seed = 7; for (let t = 0; t <= dur; t += 3) { seed = (seed * 16807) % 2147483647; tr.push(t, f(t / 1000, ph) + 8 * (seed / 2147483647 - 0.5)); } return { trace: tr }; };
    const vib = (t, ph) => 40 * Math.sin(2 * Math.PI * (5.5 * t + ph));
    const one = (h) => window.__vibratoStats(new Map([[0, h]]));
    const shorts = []; for (let ph = 0; ph < 1; ph += 0.1) { const v = one(mk(vib, 700, ph)); shorts.push(v.count ? v.rate : 0); }
    return { drift: one(mk((t) => vib(t, 0) + 60 * t, 2000)), step: one(mk((t) => vib(t, 0) + (t > 1.3 ? 90 : 0), 2000)), straight: one(mk(() => 0, 2000)), shorts };
  });
  check('vibrato found on a drifting and a stepping held note (~5.5 Hz, ~40¢)', [syn.drift, syn.step].every((v) => v.count === 1 && Math.abs(v.rate - 5.5) < 0.4 && Math.abs(v.depth - 40) < 12), JSON.stringify([syn.drift, syn.step]));
  check('no vibrato on a straight tone', syn.straight.count === 0, JSON.stringify(syn.straight));
  check('short notes: rate within 0.25 Hz at any phase', syn.shorts.every((r) => Math.abs(r - 5.5) < 0.25), syn.shorts.map((r) => r.toFixed(2)).join(' '));
  check('notes on pitch', /(\d+)% of \d+ notes/.test(s) && +/(\d+)% of/.exec(s)[1] >= 66, s.slice(0, 40));
}, { mic: 'sustain-vibrato.wav' });
