// S36 (synthetic mic chain): runs pitch-worklet.js through what a wireless mic receiver + USB-C recording cable can
// add (60 Hz / 50 Hz mains hum with 2nd/3rd harmonics, broadband hiss, hard clipping, soft compression/AGC, DC offset,
// slight 48 kHz clock drift, and a 96 kHz interface). Also checks that low bass notes (D2-A2) still track cleanly.
//   node tests/mic-chain.cjs
// (For real Vocadito singers through the clean detector, see tests/real-voice.cjs.)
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

const MID_NOTES = [87.3, 98, 110, 130.8, 146.8, 174.6, 196, 220, 261.6, 329.6, 349.2, 440, 523.3];
const BASS_NOTES = [73.4, 82.4, 87.3, 98, 110];

function synth(sr, notes, chain = {}) {
  const segs = notes.flatMap((f) => [{ f, dur: 0.35 }, { f: 0, dur: 0.25 }]);
  const r = rand(42);
  const total = segs.reduce((a, s) => a + s.dur, 0);
  const x = new Float32Array(Math.round(total * sr));
  const truth = new Float32Array(x.length);
  let ph = 0, i = 0;
  for (const s of segs) {
    const n = Math.round(s.dur * sr);
    for (let k = 0; k < n; k++, i++) {
      truth[i] = s.f;
      ph += (2 * Math.PI * s.f * (chain.drift || 1)) / sr;
      let v = 0;
      if (s.f) for (let h = 1; h <= 8; h++) v += Math.sin(h * ph) * (h === 2 || h === 3 ? 0.7 : 1 / h);
      let smp = (chain.gain != null ? chain.gain : 0.15) * v;
      if (chain.dc) smp += chain.dc;
      if (chain.hum) {
        const f0 = chain.humHz || 60, t = i / sr;
        const harm = chain.pureHum ? Math.sin(2 * Math.PI * f0 * t)
          : Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(2 * Math.PI * f0 * 2 * t) + 0.25 * Math.sin(2 * Math.PI * f0 * 3 * t);
        smp += chain.hum * harm;
      }
      if (chain.hiss) smp += chain.hiss * (r() * 2 - 1);
      if (chain.clip) smp = Math.max(-chain.clip, Math.min(chain.clip, smp));
      if (chain.comp) smp = (Math.tanh(smp * chain.comp) / Math.tanh(chain.comp)) * 0.35;
      x[i] = smp;
    }
  }
  return { x, truth };
}

function evalChain(label, sr, notes, chain, opts, lim) {
  const { x, truth } = synth(sr, notes, chain);
  const { make, out, env } = loadProcessor(sr);
  const p = make(opts);
  for (let i = 0; i + 128 <= x.length; i += 128) {
    env.currentTime = (i + 128) / sr;
    p.process([[x.subarray(i, i + 128)]]);
  }
  let vf = 0, good = 0, oct = 0, miss = 0, sil = 0, fa = 0;
  for (const m of out) {
    const idx = Math.min(truth.length - 1, Math.round(m.t * sr) - 1);
    const f = truth[idx], back = truth[Math.max(0, idx - Math.round(0.04 * sr))];
    if (f > 0 && back > 0 && f === back) {
      vf++;
      if (!m.f) { miss++; continue; }
      const c = Math.abs(1200 * Math.log2(m.f / f));
      if (c < 25) good++;
      else if (Math.abs(c - 1200) < 60 || Math.abs(c - 1902) < 60) oct++;
    } else if (f === 0 && back === 0) {
      sil++;
      if (m.f) fa++;
    }
  }
  const acc = vf ? good / vf : 1, o = vf ? oct / vf : 0, ms = vf ? miss / vf : 0, sfa = sil ? fa / sil : 0;
  const ok = (lim.acc == null || acc >= lim.acc)
    && (lim.oct == null || o <= lim.oct)
    && (lim.miss == null || ms <= lim.miss)
    && (lim.fa == null || sfa <= lim.fa);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(36)} acc ${(acc * 100).toFixed(1)}%  oct ${(o * 100).toFixed(1)}%  miss ${(ms * 100).toFixed(1)}%  silFA ${(sfa * 100).toFixed(1)}%`);
  return ok ? 0 : 1;
}

console.log('--- mic-chain');
let fails = 0;
const std = { acc: 0.98, oct: 0.01, miss: 0.01, fa: 0.01 };
fails += evalChain('clean voice (baseline)', 48000, MID_NOTES, {}, {}, std);
fails += evalChain('quiet bass (D2-A2)', 48000, BASS_NOTES, { gain: 0.06 }, {}, std);
fails += evalChain('60 Hz hum + harmonics (silence/mid)', 48000, MID_NOTES, { hum: 0.015 }, {}, std);
fails += evalChain('quiet voice + 60 Hz hum (-36 dBFS)', 48000, MID_NOTES, { gain: 0.04, hum: 0.015 }, {}, std);
fails += evalChain('quiet voice + pure 60 Hz hum', 48000, MID_NOTES, { gain: 0.04, hum: 0.02, pureHum: true }, {}, std);
fails += evalChain('quiet voice + 50 Hz hum (humNotch:50)', 48000, MID_NOTES, { gain: 0.04, hum: 0.015, humHz: 50 }, { humNotch: 50 }, std);
fails += evalChain('broadband hiss (0.015)', 48000, MID_NOTES, { hiss: 0.015 }, {}, std);
fails += evalChain('hard clipping (gain 0.35, clip 0.12)', 48000, MID_NOTES, { gain: 0.35, clip: 0.12 }, {}, std);
fails += evalChain('compressor + mild 60 Hz hum', 48000, MID_NOTES, { hum: 0.005, comp: 5 }, {}, std);
fails += evalChain('DC offset (0.05) + silence', 48000, [0, 0], { dc: 0.05 }, {}, { fa: 0 });
fails += evalChain('clock drift +2000 ppm (+3.5 cents)', 48000, MID_NOTES, { drift: 1.002 }, {}, std);
fails += evalChain('combined harsh chain', 48000, MID_NOTES, { gain: 0.08, hum: 0.015, hiss: 0.012, clip: 0.2, comp: 4, drift: 1.002 }, {}, std);
fails += evalChain('96 kHz interface + quiet hum', 96000, MID_NOTES, { gain: 0.04, hum: 0.015 }, {}, std);
console.log(fails ? `mic-chain: ${fails} FAILED` : 'mic-chain: passed');
process.exitCode = fails ? 1 : 0;
