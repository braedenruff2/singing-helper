// S30: how long from a new note at the mic to the note on the screen? The fastest possible readout is the app's first
// promise, and the other tests check that the note is right, not how late it shows. A voice-like tone that steps from
// note to note goes in where the mic does (inside the page's own audio graph, so each step's time is known to the
// sample), and the page is watched for the moment the big letter changes. Measured: detector + message + drawing.
// Not measured: the microphone's own buffer and the screen (the calibration in the app covers those).
// node tests/e2e/screen-delay.cjs
const { test } = require('./lib.cjs');

// Runs in the page: Start mic gets a tone instead of the microphone.
function fakeVoice() {
  const make = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (stream) {
    if (window.__tone) return make.call(this, stream);
    const osc = this.createOscillator(), env = this.createGain();
    // falling harmonics, like a sung vowel
    osc.setPeriodicWave(this.createPeriodicWave(new Float32Array(9), new Float32Array([0, 1, 0.7, 0.5, 0.35, 0.2, 0.12, 0.08, 0.05])));
    env.gain.value = 0; osc.connect(env); osc.start();
    window.__tone = { ctx: this, osc, env };
    return env;
  };
  // Steps through the notes (midi, or 0 for a rest) and returns, for each, how long until #note showed it.
  window.__steps = async (midis, everyMs) => {
    const { ctx, osc, env } = window.__tone, NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    const seen = [];
    const mo = new MutationObserver(() => seen.push([performance.now(), document.getElementById('note').textContent]));
    mo.observe(document.getElementById('note'), { childList: true, characterData: true, subtree: true });
    // the page's clock at audio time 0: the earliest any detector message came in (every other one waited longer)
    let zero = Infinity;
    const node = window.__state.node, was = node.port.onmessage;
    node.port.onmessage = (e) => { zero = Math.min(zero, performance.now() - e.data.t * 1000); was.call(node.port, e); };
    const t0 = ctx.currentTime + 0.3, at = midis.map((_, i) => t0 + (i * everyMs) / 1000);
    midis.forEach((m, i) => {
      if (m) osc.frequency.setValueAtTime(440 * 2 ** ((m - 69) / 12), at[i]);
      env.gain.setValueAtTime(m ? 0.2 : 0, at[i]);
    });
    env.gain.setValueAtTime(0, t0 + (midis.length * everyMs) / 1000);
    await new Promise((r) => setTimeout(r, 300 + midis.length * everyMs + 300));
    mo.disconnect(); node.port.onmessage = was;
    return midis.map((m, i) => {
      const from = zero + at[i] * 1000, hit = seen.find(([t, s]) => t >= from && t < from + everyMs && s === (m ? NAMES[m % 12] + (Math.floor(m / 12) - 1) : '–'));
      return { m, ms: hit ? hit[0] - from : null, wrong: seen.filter(([t]) => hit && t >= from + 2 && t < hit[0]).map((x) => x[1]).join(' ') };
    });
  };
}
const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
// low and high voices, small and large steps, rests; no two neighbours the same
const TUNE = [45, 48, 52, 47, 0, 57, 59, 60, 55, 0, 64, 67, 62, 69, 0, 72, 74, 71, 76, 60, 0, 48, 60, 50, 65, 53, 0, 57, 58, 57, 56, 57];

test('screen-delay', async ({ url, newPage, check }) => {
  const measure = async (label, view, slow, song, limit) => {
    const p = await newPage({ viewport: view });
    await p.addInitScript(fakeVoice);
    await p.goto(url);
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    await p.click('#start');
    await p.waitForFunction(() => window.__state.node && window.__tone);
    if (song) await p.selectOption('#exercise', 'examples/song-amazing-grace.txt'); // notes, words and scoring drawn as well
    if (song) await p.waitForFunction(() => window.__state.chart && window.__state.exerciseMode);
    if (slow > 1) { const c = await p.context().newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: slow }); }
    const r = await p.evaluate(([t]) => window.__steps(t, 300), [TUNE]);
    const notes = r.filter((x) => x.m), rests = r.filter((x) => !x.m), ms = notes.filter((x) => x.ms != null).map((x) => x.ms);
    console.log(`     ${label}: ` + r.map((x) => `${x.m}:${x.ms == null ? 'never' : Math.round(x.ms)}${x.wrong ? '[' + x.wrong + ']' : ''}`).join(' '));
    console.log(`     ${label}: median ${q(ms, 0.5).toFixed(0)}, 90% within ${q(ms, 0.9).toFixed(0)}, rests ${rests.map((x) => x.ms == null ? 'never' : Math.round(x.ms)).join('/')}`);
    check(`${label}: every note shows, and every rest clears it`, r.every((x) => x.ms != null), r.filter((x) => x.ms == null).map((x) => x.m).join(' '));
    check(`${label}: half the notes within ${limit[0]} ms, nine in ten within ${limit[1]} ms`, q(ms, 0.5) <= limit[0] && q(ms, 0.9) <= limit[1], `${q(ms, 0.5).toFixed(0)}, ${q(ms, 0.9).toFixed(0)}`);
    await p.close();
  };
  // 28 Dec 2026 on the cloud machine: median 20-25 ms everywhere, 30 on the slow phone (90% within 40 / 50). The limits
  // leave room for a busy test machine; a step that adds a tenth of a second still fails.
  await measure('PC', { width: 1280, height: 800 }, 1, false, [60, 100]);
  await measure('phone', { width: 412, height: 840 }, 1, false, [60, 100]);
  await measure('phone, song running', { width: 412, height: 840 }, 1, true, [60, 100]);
  await measure('phone, song running, 4x slower', { width: 412, height: 840 }, 4, true, [90, 160]);
});
