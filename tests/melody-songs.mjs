// Live song pitch (melody.js SongMelody, as captureSong in app.js uses it) on real produced songs: 90 s of eight mixes whose
// lead vocal is published next to them (ccMixter, see real-song.py, which must have run first: it downloads them to a folder
// outside the repo and works out the lead's pitch). Optional: skipped without that folder.
//   SONGS=/path node tests/melody-songs.mjs
// right / octave / none = share of the lead's sung time. 30 Dec 2026, mono -> with the singer's place in the stereo sound:
//   24642 80 -> 79   26852 87 -> 93   28397 89 -> 92   30378 41 -> 52   68853 63 -> 69   68893 88 -> 95   68969 62 = 62 (a mono mix)
//   70018 77 -> 86   on average 73.3 -> 78.5, octave errors 3.3 -> 2.5
import fs from 'node:fs';
import path from 'node:path';
import { melodyPitch, resetMelody, SongMelody } from '../melody.js';
import { fftMagDb } from './melody.mjs';
const DIR = process.env.SONGS || '/home/claude/data/s37', N = 4096;
const ids = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /_lead\.json$/.test(f)).map((f) => f.slice(0, -10)).filter((i) => fs.existsSync(path.join(DIR, i + '_mix_cut.wav'))) : [];
if (!ids.length) { console.log('melody-songs: skipped (run tests/real-song.py first; no songs in ' + DIR + ')'); process.exit(0); }

function readWav(file) { // 16-bit stereo -> [left, right]
  const b = fs.readFileSync(file);
  let p = 12, ch = 2, sr = 44100;
  for (;;) {
    const id = b.toString('ascii', p, p + 4), len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') { ch = b.readUInt16LE(p + 10); sr = b.readUInt32LE(p + 12); }
    if (id === 'data') {
      const n = Math.floor(len / 2 / ch), out = [new Float32Array(n), new Float32Array(n)];
      for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) out[c][i] = b.readInt16LE(p + 8 + 2 * (i * ch + Math.min(c, ch - 1))) / 32768;
      return { sr, x: out };
    }
    p += 8 + len + (len & 1);
  }
}
const median = (recent, v) => { recent.push(v == null ? NaN : v); if (recent.length > 5) recent.shift(); const g = recent.filter((x) => !isNaN(x)).sort((a, b) => a - b); return g.length >= 3 ? g[g.length >> 1] : null; };
const sum = { mono: [0, 0, 0], stereo: [0, 0, 0] };
for (const id of ids) {
  const { sr, x: [L, R] } = readWav(path.join(DIR, id + '_mix_cut.wav')), ref = JSON.parse(fs.readFileSync(path.join(DIR, id + '_lead.json'), 'utf8'));
  const M = L.map((v, i) => (v + R[i]) / 2), S = L.map((v, i) => (v - R[i]) / 2), hop = Math.round(sr * 0.02), song = new SongMelody();
  const recent = { mono: [], stereo: [] }, t = { mono: [0, 0, 0], stereo: [0, 0, 0] };
  let sung = 0;
  resetMelody();
  for (let e = N; e <= L.length; e += hop) {
    const [m, s, l, r] = [M, S, L, R].map((x) => fftMagDb(x.subarray(e - N, e)));
    const got = { mono: median(recent.mono, melodyPitch(m, sr / N)), stereo: median(recent.stereo, song.pitch(m, s, l, r, sr / N)) };
    const k = Math.round((e / sr - 0.09) * 100); // REF_DELAY_MS in app.js
    if (k < 3 || k + 3 >= ref.length || [ref[k - 3], ref[k], ref[k + 3]].some((v) => v == null)) continue;
    sung++;
    for (const w of ['mono', 'stereo']) {
      if (got[w] == null) t[w][2]++;
      else { const d = Math.abs(got[w] - ref[k]); if (d < 0.75) t[w][0]++; else if (Math.abs(((d + 6) % 12) - 6) < 0.75) t[w][1]++; }
    }
  }
  const pct = (w) => t[w].map((v) => (100 * v / sung).toFixed(1)).join(' / ');
  for (const w of ['mono', 'stereo']) t[w].forEach((v, i) => { sum[w][i] += 100 * v / sung / ids.length; });
  console.log(`  ${id}: right / octave / none   mono ${pct('mono')}   stereo ${pct('stereo')}`);
}
const f = (a) => a.map((v) => v.toFixed(1)).join(' / ');
const ok = sum.stereo[0] >= sum.mono[0] + 3 && sum.stereo[1] <= sum.mono[1];
console.log(`${ok ? 'ok  ' : 'FAIL'} ${ids.length} songs on average: mono ${f(sum.mono)}, stereo ${f(sum.stereo)}`);
console.log('melody-songs: ' + (ok ? 'passed' : 'FAILED'));
process.exitCode = ok ? 0 : 1;
