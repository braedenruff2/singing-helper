// S33: does the big letter flicker on real singers? The 40 Vocadito singers through the detector, then what the page would
// show at 60 drawings a second. A flicker: inside a sung stretch (the listener's f0 says so 70 ms back to 20 ms ahead), a drawing with
// "–" or a note that is neither where the voice is nor where it was. Before and after karaoke.js's Readout.
// Found: big leaps are not the problem (2 of 355 flickers); lost pitch and octave slips inside held notes are.
// Run: VOCADITO=/path/to/vocadito node tests/real-flicker.mjs   (~1.5 min; skips without the data)
import fs from 'node:fs';
import { HAVE, DIR, ids, readWav, detect } from './vocadito.mjs';
import { Readout, hzToMidi } from '../karaoke.js';
if (!HAVE) { console.log('real-flicker: skipped (no Vocadito data)'); process.exit(0); }
const all = { before: {}, after: {} };
let minutes = 0;
for (const id of ids()) {
  const { sr, x } = readWav(id), tr = fs.readFileSync(`${DIR}/Annotations/F0/vocadito_${id}_f0.csv`, 'utf8').trim().split(/\r?\n/).map((l) => l.split(',').map(Number));
  const hop = tr[1][0] - tr[0][0], f0 = (t) => { const r = tr[Math.round(t / hop)]; return r && r[1] > 0 ? hzToMidi(r[1]) : null; };
  const rd = detect(x, sr), ro = new Readout(), len = x.length / sr;
  const raw = rd.map((r) => (r.f ? hzToMidi(r.f) : null)), shown = rd.map((r, i) => { const s = ro.next(raw[i] == null ? null : { midi: raw[i] }, r.t * 1000); return s && s.midi; });
  minutes += len / 60;
  for (const [name, seq] of [['before', raw], ['after', shown]]) {
    const n = all[name];
    let k = 0, run = 0, was = '';
    const end = () => { if (was) { const b = run <= 2 ? 'brief' : 'long'; n[`${was} ${b}`] = (n[`${was} ${b}`] || 0) + 1; } was = ''; run = 0; };
    for (let t = 0.1; t < len - 0.1; t += 1 / 60) {
      while (k + 1 < rd.length && rd[k + 1].t <= t) k++;
      const m = seq[k], near = []; let sung = true;
      for (let u = -0.07; u <= 0.021; u += hop) { const v = f0(t + u); if (v == null) sung = false; else near.push(v); }
      const q = !sung ? '' : m == null ? 'no note' : m >= Math.min(...near) - 1 && m <= Math.max(...near) + 1 ? '' : 'wrong';
      if (q !== was) end();
      was = q; run++;
      if (sung) n.drawings = (n.drawings || 0) + 1;
    }
    end();
  }
}
const f = (n) => (n['no note brief'] || 0) + (n['wrong brief'] || 0), g = (n) => (n['no note long'] || 0) + (n['wrong long'] || 0);
console.log(`${minutes.toFixed(1)} minutes; before ${JSON.stringify(all.before)}; after ${JSON.stringify(all.after)}`);
const ok = f(all.after) <= f(all.before) * 0.35 && g(all.after) <= g(all.before) + 10;
console.log(`${ok ? 'ok  ' : 'FAIL'} brief flickers (1-2 drawings) cut to a third or less, longer ones not more  (${f(all.before)} -> ${f(all.after)}, ${g(all.before)} -> ${g(all.after)})`);
console.log(ok ? 'real-flicker: passed' : 'real-flicker: FAILED');
process.exitCode = ok ? 0 : 1;
