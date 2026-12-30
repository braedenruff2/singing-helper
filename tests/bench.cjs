// Offline accuracy + latency benchmark for pitch-worklet.js. Run: node tests/bench.cjs
// Synthesises voice-like signals (harmonics, vibrato, breath noise) and feeds them
// through the real worklet code in 128-sample quanta, like the browser does.
const fs = require('fs');
const path = require('path');

function loadProcessor(sampleRate) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'pitch-worklet.js'), 'utf8');
  const out = [];
  const env = { sampleRate, currentTime: 0 };
  const fn = new Function('AudioWorkletProcessor', 'registerProcessor', 'env',
    'let sampleRate = env.sampleRate; let currentTime = 0;\n' +
    src.replace(/currentTime;/, 'env.currentTime;') + '\nreturn PitchProcessor;');
  class AWP { constructor() { this.port = { postMessage: (m) => out.push(m) }; } }
  const Cls = fn(AWP, () => {}, env);
  return { make: (o) => new Cls({ processorOptions: o || {} }), out, env };
}

function rand(seed) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// voice: sum of harmonics with a formant-ish rolloff, vibrato, noise
// amps: harmonic amplitudes (index 0 = fundamental); jitter: random period jitter (fraction)
function voice(sr, segs, { vibrato = 0, noise = 0, seed = 1, amps = null, jitter = 0 } = {}) {
  const r = rand(seed);
  const total = segs.reduce((a, s) => a + s.dur, 0);
  const x = new Float32Array(Math.round(total * sr));
  let phase = 0, i = 0;
  const truth = new Float32Array(x.length);
  for (const s of segs) {
    const n = Math.round(s.dur * sr);
    for (let k = 0; k < n; k++, i++) {
      const t = i / sr;
      const f = s.f ? s.f * Math.pow(2, (vibrato / 1200) * Math.sin(2 * Math.PI * 5.5 * t)) : 0;
      truth[i] = f;
      phase += (2 * Math.PI * f * (1 + jitter * (r() * 2 - 1))) / sr;
      let v = 0;
      if (f) for (let h = 1; h <= 8; h++) v += Math.sin(h * phase) * (amps ? amps[h - 1] || 0 : h === 2 || h === 3 ? 0.7 : 1 / h);
      x[i] = 0.15 * v + noise * (r() * 2 - 1);
    }
  }
  return { x, truth };
}

function run(sr, sig, opts) {
  const { make, out, env } = loadProcessor(sr);
  const p = make(opts);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i + 128 <= sig.x.length; i += 128) {
    env.currentTime = (i + 128) / sr;
    p.process([[sig.x.subarray(i, i + 128)]]);
  }
  const cpu = Number(process.hrtime.bigint() - t0) / 1e6;
  return { out, cpu };
}

function score(sr, sig, out) {
  let good = 0, octave = 0, voicedFrames = 0, missed = 0;
  for (const m of out) {
    const idx = Math.min(sig.truth.length - 1, Math.round(m.t * sr) - 1);
    const f = sig.truth[idx];
    // skip frames within 40 ms of a change (that's what the latency test measures)
    const back = sig.truth[Math.max(0, idx - Math.round(0.04 * sr))];
    if (!f || !back || Math.abs(1200 * Math.log2(f / back)) > 150) continue;
    voicedFrames++;
    if (!m.f) { missed++; continue; }
    const c = Math.abs(1200 * Math.log2(m.f / f));
    if (c < 25) good++; else if (Math.abs(c - 1200) < 60 || Math.abs(c - 1902) < 60) octave++;
  }
  return { accuracy: good / voicedFrames, octaveErr: octave / voicedFrames, missed: missed / voicedFrames };
}

function lockTimes(sr, segs, out) {
  const res = [];
  let t = 0;
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (k > 0 && s.f) {
      const hit = out.find((m) => m.t > t && m.f && Math.abs(1200 * Math.log2(m.f / s.f)) < 50);
      res.push(hit ? (hit.t - t) * 1000 : NaN);
    }
    t += s.dur;
  }
  return res;
}

const sr = 48000;
const jumps = [];
const notes = [98, 147, 220, 330, 440, 196, 523, 131, 262, 87, 175, 349, 698, 110];
for (const f of notes) jumps.push({ f, dur: 0.4 });
const legato = jumps;
const staccato = notes.flatMap((f) => [{ f, dur: 0.3 }, { f: 0, dur: 0.1 }]);
// a singer really leaping an octave (and a fifth+octave) must be followed at once, not held at the old octave
const leaps = [110, 220, 440, 220, 110, 220, 330, 660, 330, 165, 494, 988, 494, 247, 123].map((f) => ({ f, dur: 0.4 }));

let failed = 0;
const configs = JSON.parse(process.argv[2] || '[{}]');
for (const cfg of configs) {
  console.log('config', JSON.stringify(cfg));
  for (const [name, segs, opt] of [
    ['legato clean', legato, {}],
    ['legato vibrato+noise', legato, { vibrato: 40, noise: 0.03 }],
    ['staccato vibrato+noise', staccato, { vibrato: 40, noise: 0.03 }],
    ['breathy (heavy noise)', legato, { vibrato: 30, noise: 0.12 }],
    ['weak fundamental', legato, { vibrato: 30, noise: 0.02, amps: [0.08, 1, 0.8, 0.5, 0.3, 0.2, 0.1, 0.05] }],
    ['loud 2nd harmonic', legato, { vibrato: 30, noise: 0.02, amps: [0.5, 1.4, 0.3, 0.2, 0.1, 0.05, 0, 0] }],
    ['rough (period jitter)', legato, { vibrato: 30, noise: 0.03, jitter: 0.03 }],
    ['octave leaps', leaps, { vibrato: 30, noise: 0.02 }],
    ['octave leaps, loud 2nd harm.', leaps, { vibrato: 30, noise: 0.02, amps: [0.5, 1.4, 0.3, 0.2, 0.1, 0.05, 0, 0] }],
    ['octave leaps, breathy', leaps, { vibrato: 30, noise: 0.12 }],
    ['octave leaps, weak fund.', leaps, { vibrato: 30, noise: 0.02, amps: [0.08, 1, 0.8, 0.5, 0.3, 0.2, 0.1, 0.05] }],
  ]) {
    const sig = voice(sr, segs, opt);
    const { out, cpu } = run(sr, sig, cfg);
    const s = score(sr, sig, out);
    const lt = lockTimes(sr, segs, out).filter((v) => !isNaN(v));
    const sorted = [...lt].sort((a, b) => a - b);
    console.log(`  ${name.padEnd(26)} acc ${(s.accuracy * 100).toFixed(1)}%  octave ${(s.octaveErr * 100).toFixed(1)}%  miss ${(s.missed * 100).toFixed(1)}%  ` +
      `lock median ${sorted[sorted.length >> 1].toFixed(1)} ms, max ${sorted[sorted.length - 1].toFixed(1)} ms  cpu ${(cpu / (sig.x.length / sr) / 10).toFixed(1)}%`);
    // pass/fail limits for the shipped settings (README: 99.8-100%, no octave errors, ~8-11 ms median, 16-19 ms worst)
    if (!process.argv[2]) {
      const med = sorted[sorted.length >> 1], max = sorted[sorted.length - 1];
      if (s.accuracy < 0.99 || s.octaveErr > 0.005 || med > 14 || max > 25) { failed++; console.log(`  FAIL ${name}: below the accuracy/latency limits`); }
    }
  }
  {
    const sig = voice(sr, legato, {});
    sig.x[256] = NaN;
    sig.x[512] = Infinity;
    const { out } = run(sr, sig, {});
    const s = score(sr, sig, out);
    if (s.accuracy < 0.99) { failed++; console.log('  FAIL NaN resilience: detector did not recover'); }
    else console.log('  NaN resilience             recovered cleanly');
  }
}
// Other sample rates (a USB interface or recording cable may run at 44.1/88.2/96/192 kHz): the same accuracy and lock
// limits, and at high rates only every k-th sample is analysed, so the CPU stays near 48 kHz's (it grew with the cube
// of the rate before: 6x/8x/64x). CPU: best of 3 runs, as a share of real time, against 48 kHz's.
if (!process.argv[2]) {
  const cpuOf = (rate, segs, opt) => { const sig = voice(rate, segs, opt); let best = Infinity; for (let i = 0; i < 3; i++) best = Math.min(best, run(rate, sig, {}).cpu); return best / (sig.x.length / rate); };
  const base = cpuOf(48000, legato, { vibrato: 40, noise: 0.03 });
  for (const rate of [44100, 88200, 96000, 192000]) {
    for (const [name, segs, opt] of [['legato vibrato+noise', legato, { vibrato: 40, noise: 0.03 }], ['octave leaps', leaps, { vibrato: 30, noise: 0.02 }]]) {
      const sig = voice(rate, segs, opt);
      const { out } = run(rate, sig, {});
      const s = score(rate, sig, out);
      const lt = lockTimes(rate, segs, out).filter((v) => !isNaN(v)).sort((a, b) => a - b);
      const med = lt[lt.length >> 1], max = lt[lt.length - 1];
      const bad = s.accuracy < 0.99 || s.octaveErr > 0.005 || !(med <= 14) || !(max <= 25);
      if (bad) failed++;
      console.log(`  ${(rate / 1000).toFixed(1).padStart(5)} kHz ${name.padEnd(22)} acc ${(s.accuracy * 100).toFixed(1)}%  octave ${(s.octaveErr * 100).toFixed(1)}%  lock median ${(med || NaN).toFixed(1)} ms, max ${(max || NaN).toFixed(1)} ms${bad ? '  FAIL' : ''}`);
    }
    const ratio = cpuOf(rate, legato, { vibrato: 40, noise: 0.03 }) / base;
    const bad = ratio > 2.5;
    if (bad) failed++;
    console.log(`  ${(rate / 1000).toFixed(1).padStart(5)} kHz CPU ${ratio.toFixed(2)}x of 48 kHz${bad ? '  FAIL (over 2.5x)' : ''}`);
  }
}
// Parabolic interpolation must not extrapolate off a monotonic slope (e.g. a continuity() window edge where d[h] is not a local minimum).
{
  const { make } = loadProcessor(48000);
  const p = make({ minF: 70, maxF: 1400, cont: true });
  p.prevTau = 100;
  p.buf.fill(0.2); // above voice gate
  // Fake a monotonic concave slope around lag 200 where den = a + c - 2b < 0 could push t negative
  const origContinuity = p.continuity.bind(p);
  p.continuity = () => 200;
  p.fill = () => {};
  const origDetect = p.detect.bind(p);
  // Force the early-exit path cleanly by providing a tiny periodic signal, then inspect d at lag 200
  const sig = voice(48000, [{ f: 480, dur: 0.08 }]);
  p.push(sig.x.subarray(0, p.size));
  p.d[199] = 0.25; p.d[200] = 0.20; p.d[201] = 0.149;
  p.continuity = () => { p.d[199] = 0.25; p.d[200] = 0.20; p.d[201] = 0.149; return 200; };
  const r = origDetect();
  const ok = Number.isFinite(r.f) && r.f > 0 && Math.abs(48000 / r.f - 200) <= 0.5;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} parabolic slope guard (lag ${(48000 / r.f).toFixed(2)}, f ${r.f.toFixed(2)} Hz)`);
  void origContinuity;
}
// port.onmessage must ignore null/non-object messages and non-finite/out-of-range threshold or gate values.
{
  const { make } = loadProcessor(48000);
  const p = make({ threshold: 0.1, gate: 0.008 });
  let threw = false;
  try {
    p.port.onmessage({ data: null });
    p.port.onmessage({ data: 'bad' });
    p.port.onmessage({ data: { threshold: NaN, gate: -1 } });
    p.port.onmessage({ data: { threshold: -0.5, gate: Infinity } });
  } catch (_) { threw = true; }
  const ok = !threw && p.threshold === 0.1 && p.gate === 0.008;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} port.onmessage guard (threw=${threw}, th=${p.threshold}, gate=${p.gate})`);
}
console.log(failed ? `bench: ${failed} FAILED` : 'bench: passed');
process.exitCode = failed ? 1 : 0;

