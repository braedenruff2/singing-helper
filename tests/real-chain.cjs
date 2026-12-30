// S36 on real singers: the 40 Vocadito voices through what a wireless mic's receiver and a USB-C recording cable can add,
// compared with the same voices clean. Levels are relative to each singer's own sung level, so they mean the same
// for everybody: "-30 dB hum" is a hum 30 dB under the singing.
// 29 Dec 2026, with the 60 Hz notch (without it in brackets): hum -20 dB 96.6% right (95.6), 1.7% octave (2.5), 1.3% missed
// (3.1); buzz with strong 120-420 Hz harmonics -20 dB 95.8% (95.1); hum 30 dB under the voice or less, hiss at -20 dB,
// clipping and automatic gain change the clean result (97.6%) by at most 0.4 points; clean voices the same with the notch.
// Run: VOCADITO=/path/to/vocadito node tests/real-chain.cjs ['{"humNotch":0}']   (skips if the data isn't there)
const { measure, HAVE } = require('./real-voice.cjs');
if (!HAVE) { console.log('real-chain: skipped (no Vocadito data)'); process.exit(0); }
const opts = JSON.parse(process.argv[2] || '{}');
const only = process.env.CHAIN; // one chain by (part of) its name; ALL=1: every chain (~11 min); default: the two with limits

function rand(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
const dB = (v) => Math.pow(10, v / 20);
const HUM = [1, 0.5, 0.25], BUZZ = [1, 0.8, 0.8, 0.4, 0.5, 0.2, 0.3]; // buzz: a ground loop / cheap USB supply

/* c: { level (sung RMS in dBFS), hum (dB re sung), hz, harm, hiss (dB re sung), agc, clip (x sung RMS) } */
function chain(c) {
  return (x, sr, id, sung) => {
    let e = 0, n = 0;
    for (let i = 0; i < x.length; i++) if (sung[i]) { e += x[i] * x[i]; n++; }
    const rms = Math.sqrt(e / Math.max(1, n)), to = dB(c.level === undefined ? -22 : c.level), g = to / rms;
    const y = new Float32Array(x.length), r = rand(1000 + id), harm = c.harm || HUM, hz = c.hz || 60;
    const hn = Math.sqrt(harm.reduce((a, h) => a + h * h, 0) / 2);
    const ha = c.hum === undefined ? 0 : (to * dB(c.hum)) / hn, hi = c.hiss === undefined ? 0 : to * dB(c.hiss) * Math.sqrt(3);
    const ph = r() * 6.283, w = (2 * Math.PI * hz) / sr;
    for (let i = 0; i < x.length; i++) {
      let v = g * x[i];
      if (ha) for (let h = 0; h < harm.length; h++) v += ha * harm[h] * Math.sin((h + 1) * w * i + ph * (h + 1.3));
      if (hi) v += hi * (r() * 2 - 1);
      y[i] = v;
    }
    if (c.agc) { // a receiver's automatic gain: 5 ms attack, 300 ms release, up to c.agc dB more on quiet parts
      let env = to; const a = 1 - Math.exp(-1 / (0.005 * sr)), b = 1 - Math.exp(-1 / (0.3 * sr)), max = dB(c.agc);
      for (let i = 0; i < y.length; i++) { const m = Math.abs(y[i]) * 1.4; env += (m > env ? a : b) * (m - env); y[i] *= Math.min(max, to / Math.max(1e-6, env)); }
    }
    if (c.clip) { const m = c.clip * to; for (let i = 0; i < y.length; i++) y[i] = Math.max(-m, Math.min(m, y[i])); }
    return y;
  };
}

const CHAINS = [
  ['clean, -22 dBFS', {}],
  ['quiet, -32 dBFS', { level: -32 }],
  ['60 Hz hum -40 dB', { hum: -40 }],
  ['60 Hz hum -30 dB', { hum: -30 }],
  ['60 Hz hum -20 dB', { hum: -20 }],
  ['60 Hz buzz -30 dB', { hum: -30, harm: BUZZ }],
  ['60 Hz buzz -20 dB', { hum: -20, harm: BUZZ }],
  ['50 Hz hum -30 dB', { hum: -30, hz: 50 }],
  ['hiss -30 dB', { hiss: -30 }],
  ['hiss -20 dB', { hiss: -20 }],
  ['clipping at 1.5 x RMS', { clip: 1.5 }],
  ['automatic gain +12 dB', { agc: 12 }],
  ['hum -26 dB + automatic gain', { hum: -26, agc: 12 }],
  ['buzz -26 dB + automatic gain', { hum: -26, harm: BUZZ, agc: 12 }],
  ['all: hum -36, hiss -40, gain, clip', { hum: -36, hiss: -40, agc: 12, clip: 2 }],
];
const pc = (a, b) => (100 * a) / Math.max(1, b), f1 = (v) => v.toFixed(1).padStart(5);
const LIM = { '60 Hz hum -20 dB': { good: 96.2, octave: 2.1, missed: 2, far: 2 }, 'all: hum -36, hiss -40, gain, clip': { good: 97, octave: 1.5, missed: 2.5, far: 2.5 } };
let failed = 0;
console.log('chain                                right   octave  missed  in pauses');
for (const [name, c] of CHAINS) {
  if (only ? !name.includes(only) : !process.env.ALL && !LIM[name]) continue;
  const { T } = measure(opts, chain(c)), sung = T.voiced - T.missed;
  console.log(name.padEnd(36), f1(pc(T.good, sung)), ' ', f1(pc(T.octave, sung)), ' ', f1(pc(T.missed, T.voiced)), ' ', f1(pc(T.farAlarm, T.farSilence)));
  const l = !process.argv[2] && LIM[name];
  if (l && (pc(T.good, sung) < l.good || pc(T.octave, sung) > l.octave || pc(T.missed, T.voiced) > l.missed || pc(T.farAlarm, T.farSilence) > l.far)) { failed++; console.log('FAIL ' + name + ': limits ' + JSON.stringify(l)); }
}
console.log(failed ? 'real-chain: FAILED' : 'real-chain: passed');
process.exitCode = failed ? 1 : 0;
