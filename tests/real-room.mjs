// S35 on real singers: the TV's own sound in the mic. The song's track (its original singer over a band 6 dB under) comes
// out of a small speaker and across a room into the mic, 40 ms late with echoes, 12 / 18 / 24 dB under the singer.
// "Measure TV / room" is run at six places in the song (Check my setup: mic levels every 100 ms -> roomRmsOf -> suggestGate).
// How much does the TV score with nobody singing, and what does the gate cost somebody who sings (over a synthetic
// original singer, so the two voices aren't the same recording)?
// 30 Dec 2026 (all 40): nobody singing scored 6004 / 4361 / 589 with the TV 12 / 18 / 24 dB under him, with the measured
// gate 114 / 97 / 89 (worst place to press the button 1663 / 1541 / 789); singing 8023 / 8703 / 8993 (no TV sound: 8999).
// Run: VOCADITO=/path/to/vocadito node tests/real-room.mjs   (every 4th singer, ~4 min; ALL=1 all 40; skips without the data)
import { HAVE, ids, readWav, chartOf, detect, median } from './vocadito.mjs';
import { synth } from './melody.mjs';
import { Scorer, LEVELS, hzToMidi, suggestGate, roomRmsOf, ROOM_TICKS, GATE_FLOOR } from '../karaoke.js';
if (!HAVE) { console.log('real-room: skipped (no Vocadito data)'); process.exit(0); }
const dB = (v) => 10 ** (v / 20), LEVEL = dB(-22); // the singer: -22 dBFS RMS while singing
const rand = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const rmsOf = (x, m) => { let e = 0, n = 0; for (let i = 0; i < x.length; i++) if (!m || m[i]) { e += x[i] * x[i]; n++; } return Math.sqrt(e / Math.max(1, n)); };
function room(x, sr, seed) { // no deep bass from the speaker; the direct sound after 40 ms, then 50 echoes dying in 0.4 s
  const r = rand(seed), a = Math.exp((-2 * Math.PI * 140) / sr), h = new Float32Array(x.length), o = new Float32Array(x.length);
  let px = 0, y = 0;
  for (let i = 0; i < x.length; i++) { y = a * (y + x[i] - px); px = x[i]; h[i] = y; }
  const taps = [[Math.round(0.04 * sr), 1]];
  for (let k = 0; k < 50; k++) { const d = 0.005 + 0.3 * r(); taps.push([Math.round((0.04 + d) * sr), 0.35 * (r() < 0.5 ? -1 : 1) * 10 ** ((-3 * d) / 0.4)]); }
  for (const [d, g] of taps) for (let i = d; i < x.length; i++) o[i] += g * h[i - d];
  return o;
}
const DB = [-12, -18, -24], rows = [];
for (const id of ids().filter((_, i) => process.env.ALL || i % 4 === 0)) {
  const { sr, x } = readWav(id), { tune, notes } = chartOf(id), m = new Uint8Array(x.length);
  for (const n of notes) m.fill(1, Math.round((n.t * sr) / 1000), Math.round(((n.t + n.dur) * sr) / 1000));
  const g = LEVEL / rmsOf(x, m), voice = x.map((v) => v * g);
  const band = synth({ voice: 0, melody: new Array(Math.ceil(x.length / 48000 / 0.45) + 2).fill(60), shift: (((notes[0].midi % 12) + 12) % 12) - 6 }).x;
  const br = rmsOf(band.subarray(0, Math.min(band.length, x.length)));
  const lead = new Float32Array(x.length); let ph = 0; // a second singer, exactly on the notes
  for (const n of notes) {
    const f0 = 440 * 2 ** ((n.midi + tune - 69) / 12), a = Math.round((n.t * sr) / 1000), b = Math.min(x.length, Math.round(((n.t + n.dur) * sr) / 1000));
    for (let i = a; i < b; i++) { ph += (2 * Math.PI * f0 * 2 ** ((0.3 / 12) * Math.sin((2 * Math.PI * 5.5 * i) / sr))) / sr; let s = 0; for (let h = 1; h < 8; h++) s += Math.sin(h * ph) / h; lead[i] = s * Math.min(1, (i - a) / 500, (b - i) / 500); }
  }
  const track = (v, r) => { const t = room(v.map((s, i) => s / r + (0.5 * band[i % band.length]) / br), sr, +id), k = LEVEL / rmsOf(t, m); return t.map((s) => s * k); };
  const tvReal = track(voice, LEVEL), tvLead = track(lead, rmsOf(lead, m));
  const pts = (rd, gate) => { // one pass of the detector at a very low gate; the gate is applied to its levels
    const s = new Scorer({ notes }, { tolerance: LEVELS.normal }); let next = 0;
    for (const q of rd) if (q.t >= next) { s.frame((q.t - 0.01) * 1000, q.f && q.rms >= gate ? hzToMidi(q.f) - tune : null); next = q.t + 0.02; }
    return s.points;
  };
  const level = (sig) => { const l = []; for (let t = 0.1; t * sr < sig.length; t += 0.1) { let e = 0; const i0 = Math.max(0, Math.round(t * sr) - 2048); for (let i = i0; i < i0 + 2048; i++) e += sig[i] * sig[i]; l.push(Math.sqrt(e / 2048)); } return l; };
  const his = median(level(voice).filter((_, i) => m[Math.round(((i + 1) / 10) * sr)]));
  const row = { id, clean: pts(detect(voice, sr, { gate: 0.0005 }), GATE_FLOOR) };
  for (const d of DB) {
    const tv = tvReal.map((v) => v * dB(d)), only = detect(tv, sr, { gate: 0.0005 }), both = detect(voice.map((v, i) => v + tvLead[i] * dB(d)), sr, { gate: 0.0005 }), l = level(tv);
    const sg = [0, 1, 2, 3, 4, 5].map((k) => { const t0 = Math.round((Math.max(0, l.length - ROOM_TICKS) * k) / 5); return suggestGate(roomRmsOf(l.slice(t0, t0 + ROOM_TICKS)), his); });
    const ok = sg.filter((s) => s.ok);
    row[d] = { before: pts(only, GATE_FLOOR), none: ok.map((s) => pts(only, s.gate)), sing: ok.map((s) => pts(both, s.gate)), refused: sg.length - ok.length, tight: ok.filter((s) => s.tight).length };
  }
  rows.push(row); if (process.env.V) console.log(JSON.stringify(row));
}
let fails = 0;
const check = (l, ok, d) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}  (${d})`); if (!ok) fails++; };
const clean = median(rows.map((r) => r.clean));
console.log(`${rows.length} singers, median ${clean} with no TV sound`);
for (const d of DB) {
  const at = rows.map((r) => r[d]), none = at.flatMap((a) => a.none), sing = at.flatMap((a) => a.sing);
  console.log(`TV ${-d} dB under: nobody singing ${median(at.map((a) => a.before))} -> median ${median(none)}, worst ${Math.max(...none)}; singing median ${median(sing)}, lowest ${Math.min(...sing)}; refused ${at.reduce((a, b) => a + b.refused, 0)}, "soft singing" warning ${at.reduce((a, b) => a + b.tight, 0)} of ${6 * at.length}`);
  check(`TV ${-d} dB under: with the measured gate nobody singing scores next to nothing`, median(none) <= 300 && Math.max(...none) <= 2000, `${median(none)}, worst ${Math.max(...none)}`);
  check(`TV ${-d} dB under: singing keeps its score`, median(sing) >= clean - (d === -12 ? 1500 : 500), `${median(sing)} vs ${clean}`);
}
check('at 18 dB or more under, no refusal', rows.every((r) => !r[-18].refused && !r[-24].refused), rows.map((r) => r[-18].refused).join(','));
console.log(fails ? `real-room: ${fails} FAILED` : 'real-room: passed');
process.exitCode = fails ? 1 : 0;
