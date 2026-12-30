// Shared by the tests on real singers (Vocadito, CC BY 4.0, see real-voice.cjs): recordings, listeners' notes as a chart,
// and the real detector run over a signal.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hzToMidi } from '../karaoke.js';
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIR = process.env.VOCADITO || '/home/claude/data';
export const HAVE = fs.existsSync(path.join(DIR, 'Annotations', 'Notes'));
export const ids = () => fs.readdirSync(path.join(DIR, 'Audio')).map((f) => (/^vocadito_(\d+)\.wav$/.exec(f) || [])[1]).filter(Boolean).sort((a, b) => a - b);
export function readWav(id) {
  const b = fs.readFileSync(path.join(DIR, 'Audio', `vocadito_${id}.wav`)); let p = 12, sr = 0, x = null;
  while (p + 8 <= b.length) {
    const k = b.toString('ascii', p, p + 4), len = b.readUInt32LE(p + 4);
    if (k === 'fmt ') sr = b.readUInt32LE(p + 12);
    if (k === 'data') { x = new Float32Array(len >> 1); for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(p + 8 + i * 2) / 32768; }
    p += 8 + len + (len & 1);
  }
  return { sr, x };
}
// the notes a listener wrote down, as a chart in whole semitones; tune = how far this singer sits from A440
export function chartOf(id) {
  const raw = fs.readFileSync(path.join(DIR, 'Annotations', 'Notes', `vocadito_${id}_notesA1.csv`), 'utf8').trim().split(/\r?\n/).map((l) => l.split(',').map(Number)).filter((r) => r[1] > 0 && r[2] > 0);
  const ms = raw.map((r) => hzToMidi(r[1]));
  let tune = 0, best = Infinity;
  for (let o = -0.5; o < 0.5; o += 0.02) { const e = ms.reduce((a, m, i) => { const d = m - o - Math.round(m - o); return a + d * d * raw[i][2]; }, 0); if (e < best) { best = e; tune = o; } }
  return { tune, notes: raw.map((r, i) => ({ t: r[0] * 1000, dur: r[2] * 1000, midi: Math.round(ms[i] - tune) })) };
}
// the page's detector over a signal: every reading {t (s), f (Hz, 0 = none), rms}
export function detect(x, sr, opts = {}) {
  const out = [], env = { currentTime: 0 };
  const src = fs.readFileSync(path.join(HERE, '..', 'pitch-worklet.js'), 'utf8').replace(/currentTime;/, 'env.currentTime;');
  const Cls = new Function('AudioWorkletProcessor', 'registerProcessor', 'env', 'sampleRate', 'let currentTime = 0;\n' + src + '\nreturn PitchProcessor;')(class { constructor() { this.port = { postMessage: (m) => out.push(m) }; } }, () => {}, env, sr);
  const proc = new Cls({ processorOptions: opts });
  for (let i = 0; i + 128 <= x.length; i += 128) { env.currentTime = (i + 128) / sr; proc.process([[x.subarray(i, i + 128)]]); }
  return out;
}
// readings -> what the phone sends the TV: about every 20 ms, {t (s), midi|null}
export function sent(readings, tune = 0) {
  const f = []; let next = 0;
  for (const m of readings) if (m.t >= next) { f.push({ t: m.t - 0.01, midi: m.f ? hzToMidi(m.f) - tune : null }); next = m.t + 0.02; }
  return f;
}
export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
