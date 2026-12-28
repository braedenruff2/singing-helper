// S14: do the karaoke scores make sense for real singers? The 40 Vocadito singers (CC BY 4.0, see real-voice.cjs) go
// through the real detector and the TV's Scorer, against a chart made from the notes a listener wrote down for that
// recording (pitches rounded to semitones, after taking out how far the singer as a whole sits from A440: they sing
// without a backing track). Each is also scored a semitone and two semitones off, and half a second late.
// S28: and an octave away from the chart, as most people sing most songs: the recording itself is played at half and at
// double speed (an octave down / up, the chart's times stretched to match), so the detector hears a real voice there too.
// Run: VOCADITO=/path/to/vocadito node tests/real-score.mjs   (skips if the data isn't there; -v lists every singer)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Scorer, LEVELS, hzToMidi, estimateLag } from '../karaoke.js';
const HERE = path.dirname(fileURLToPath(import.meta.url)), DIR = process.env.VOCADITO || '/home/claude/data';
if (!fs.existsSync(path.join(DIR, 'Annotations', 'Notes'))) { console.log('real-score: skipped (no Vocadito data at ' + DIR + ')'); process.exit(0); }

function detect(file, speed = 1) { // [{t (s), midi|null}] about every 20 ms, as the phone sends them
  const b = fs.readFileSync(file); let p = 12, sr = 0, x = null;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') sr = b.readUInt32LE(p + 12);
    if (id === 'data') { x = new Float32Array(len >> 1); for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(p + 8 + i * 2) / 32768; }
    p += 8 + len + (len & 1);
  }
  if (speed === 2) { const y = new Float32Array(x.length >> 1); for (let i = 0; i < y.length; i++) y[i] = (x[2 * i] + x[2 * i + 1]) / 2; x = y; }
  if (speed === 0.5) { const y = new Float32Array(x.length * 2 - 1); for (let i = 0; i < y.length; i++) y[i] = i & 1 ? (x[i >> 1] + x[(i >> 1) + 1]) / 2 : x[i >> 1]; x = y; }
  const out = [], env = { currentTime: 0 };
  const src = fs.readFileSync(path.join(HERE, '..', 'pitch-worklet.js'), 'utf8').replace(/currentTime;/, 'env.currentTime;');
  const Cls = new Function('AudioWorkletProcessor', 'registerProcessor', 'env', 'sampleRate', 'let currentTime = 0;\n' + src + '\nreturn PitchProcessor;')(class { constructor() { this.port = { postMessage: (m) => out.push(m) }; } }, () => {}, env, sr);
  const proc = new Cls({ processorOptions: {} });
  for (let i = 0; i + 128 <= x.length; i += 128) { env.currentTime = (i + 128) / sr; proc.process([[x.subarray(i, i + 128)]]); }
  const f = []; let next = 0;
  for (const m of out) if (m.t >= next) { f.push({ t: m.t - 0.01, midi: m.f ? hzToMidi(m.f) : null }); next = m.t + 0.02; }
  return f;
}
const LOWEST = 38; // D2, 73 Hz: the detector listens from 70 Hz up, so only singers who stay above that an octave down count
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const score = (notes, frames, level, late = 0) => { const s = new Scorer({ notes }, { tolerance: LEVELS[level] }); for (const f of frames) s.frame(f.t * 1000 + late, f.midi); return s.points; };

const ids = fs.readdirSync(path.join(DIR, 'Audio')).map((f) => (/^vocadito_(\d+)\.wav$/.exec(f) || [])[1]).filter(Boolean).sort((a, b) => a - b);
const rows = [];
for (const id of ids) {
  const raw = fs.readFileSync(path.join(DIR, 'Annotations', 'Notes', `vocadito_${id}_notesA1.csv`), 'utf8').trim().split(/\r?\n/).map((l) => l.split(',').map(Number)).filter((r) => r[1] > 0 && r[2] > 0);
  const ms = raw.map((r) => hzToMidi(r[1]));
  // the tuning that brings the notes closest to whole semitones
  let tune = 0, best = Infinity;
  for (let o = -0.5; o < 0.5; o += 0.02) { const e = ms.reduce((a, m, i) => { const d = m - o - Math.round(m - o); return a + d * d * raw[i][2]; }, 0); if (e < best) { best = e; tune = o; } }
  const notes = raw.map((r, i) => ({ t: r[0] * 1000, dur: r[2] * 1000, midi: Math.round(ms[i] - tune) }));
  const frames = detect(path.join(DIR, 'Audio', `vocadito_${id}.wav`)).map((f) => ({ t: f.t, midi: f.midi == null ? null : f.midi - tune }));
  const off = (d) => frames.map((f) => ({ t: f.t, midi: f.midi == null ? null : f.midi + d }));
  // the same recording an octave lower (half speed) and higher (double speed), against the same notes at that speed
  const voice = (speed) => score(notes.map((n) => ({ ...n, t: n.t / speed, dur: n.dur / speed })), detect(path.join(DIR, 'Audio', `vocadito_${id}.wav`), speed).map((f) => ({ t: f.t, midi: f.midi == null ? null : f.midi - tune })), 'normal');
  rows.push({ id, down: Math.min(...notes.map((n) => n.midi)) - 12 >= LOWEST ? voice(0.5) : null, up: voice(2), o12: Math.max(...[-24, -12, 12, 24].map((d) => Math.abs(score(notes, off(d), 'normal') - score(notes, frames, 'normal')))), o11: Math.max(...[-13, -11, 11, 13].map((d) => score(notes, off(d), 'normal'))), easy: score(notes, frames, 'easy'), own: score(notes, frames, 'normal'), hard: score(notes, frames, 'hard'), semi: score(notes, off(1), 'normal'), two: score(notes, off(2), 'normal'), late: score(notes, frames, 'normal', 500), late100: score(notes, frames, 'normal', 100),
    lags: [0, 80, 160, 300].map((d) => { const e = estimateLag({ notes }, frames.map((f) => ({ t: f.t * 1000 + d, midi: f.midi }))); return e == null ? null : (typeof e === 'number' ? e : e.lag) - d; }) });
}
if (process.argv.includes('-v')) console.table(rows);
let fails = 0;
const check = (l, ok, d) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}  (${d})`); if (!ok) fails++; };
const med = (k) => median(rows.map((r) => r[k])), low = (k) => Math.min(...rows.map((r) => r[k]));
console.log('median points: ' + ['easy', 'own', 'hard', 'semi', 'two', 'late100', 'late'].map((k) => `${k} ${med(k)}`).join(', ') + `; lowest own ${low('own')}`);
const errs = rows.flatMap((r) => r.lags);
console.log('mic delay found, error in ms (0/80/160/300 ms added): ' + rows.map((r) => `#${r.id} ${r.lags.map((x) => x ?? '-').join('/')}`).join('  '));
console.log(`none found ${errs.filter((x) => x == null).length} of ${errs.length}, median ${median(errs.filter((x) => x != null))}, over 60 ms off ${errs.filter((x) => x != null && Math.abs(x) > 60).length}`);
// 26 Dec 2026: own 8886 (lowest 7585), a semitone off 3493, two 358, 100 ms late 6455, 500 ms late 2125; delay within 10 ms for all.
check('singing your own chart scores well (Normal): median at least 8700, nobody under 7200', med('own') >= 8700 && low('own') >= 7200, `${med('own')}, ${low('own')}`);
check('Easy is kinder and Hard stricter for every singer', rows.every((r) => r.easy >= r.own && r.own >= r.hard) && med('easy') - med('hard') > 1000, `${med('easy')} / ${med('own')} / ${med('hard')}`);
check('a semitone off scores under half of it for everyone, two semitones next to nothing', rows.every((r) => r.semi < r.own / 2) && Math.max(...rows.map((r) => r.two)) < 1200, `${med('semi')}, ${med('two')}`);
check('half a second late scores under half of it for everyone', rows.every((r) => r.late < r.own / 2), med('late'));
check('the Mic delay is found within 20 ms for every singer, whatever it is', errs.every((x) => x != null && Math.abs(x) <= 20), `${errs.length} tries`);
const deep = rows.filter((r) => r.down != null);
console.log(`an octave down ${median(deep.map((r) => r.down))} (${deep.length} singers), up ${med('up')}`);
// 28 Dec 2026: down 8776 (at most 600 under his own octave), up 9075 (at most 280 under)
check('a real voice an octave below the chart scores about the same', deep.length >= 15 && deep.every((r) => r.down >= r.own - 800), `${deep.length} singers, worst ${Math.min(...deep.map((r) => r.down - r.own))}`);
check('a real voice an octave above the chart scores about the same', rows.every((r) => r.up >= r.own - 500), `worst ${Math.min(...rows.map((r) => r.up - r.own))}`);
check('the same pitches one or two octaves away score exactly the same', rows.every((r) => r.o12 === 0), `largest difference ${Math.max(...rows.map((r) => r.o12))}`);
check('11 or 13 semitones away is a wrong note: under half for everyone', rows.every((r) => r.o11 < r.own / 2), med('o11'));
console.log(fails ? `real-score: ${fails} FAILED` : 'real-score: passed');
process.exitCode = fails ? 1 : 0;
