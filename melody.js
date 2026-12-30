// Predominant-melody pitch (usually the lead vocal) from one spectrum of a full song mix.
// A mix has no single period, so instead of YIN we look for the strongest harmonic series.
// Used by "Live song pitch" in app.js; a pure module so tests/melody.mjs can run it in Node.
//
// Plain harmonic sums favour low candidates in a busy mix (a bass note's "harmonics" collect the
// partials of the chord and the voice), so on 18 Nov 2026 five things were added, tuned on
// synthetic mixes and checked on a held-out set (tests/melody.mjs; held-out right 53% -> 100%):
//  - harmonic contrast: each partial counts only by how far it stands above the spectrum halfway
//    to its neighbours (a voice's partials stand alone; a dense chord fills the gaps),
//  - a gentle tilt toward higher candidates (the tune is usually the top line) and a stronger
//    penalty below MIDI 53 (F3, where bass lines live),
//  - prefer the octave above when it's nearly as strong,
//  - a small bonus for staying within a semitone of the last frame (less flicker).
// Later the same day: 12 equally weighted harmonics instead of 10 decaying ones (a voice much quieter than the band:
// 42% -> 72% right; others unchanged).

export const SAL_LO = 43, SAL_HI = 86, SAL_STEP = 0.25;
// tuning (tests may change these to compare settings)
export const PARAMS = { harm: 12, decay: 1, tilt: 0.2, lowPen: 0.5, lowEnd: 53, octUp: 0.7, keep: 0.15 };
const NCAND = Math.round((SAL_HI - SAL_LO) / SAL_STEP) + 1;

let mag = null;
const mono = { prev: null }; // the last frame's pitch
const sals = new Float32Array(NCAND);

// Forget the previous frame (call when a new capture starts).
export function resetMelody() { mono.prev = null; }

// specDb: AnalyserNode.getFloatFrequencyData() output (dB); binHz: sampleRate / fftSize.
// Returns MIDI (quarter-semitone steps) or null.
export function melodyPitch(specDb, binHz) {
  const n = specDb.length;
  if (!mag || mag.length !== n) mag = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = Math.pow(10, specDb[i] / 40); // sqrt-magnitude
    mag[i] = Number.isFinite(p) && p >= 0 ? p : 0;
  }
  return strongest(mag, binHz, mono);
}

// The strongest harmonic series in one spectrum of sqrt-magnitudes; mem.prev: the frame before's answer.
function strongest(mag, binHz, mem) {
  if (!Number.isFinite(binHz) || binHz <= 0) { mem.prev = null; return null; }
  const n = mag.length, prev = mem.prev;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += mag[i];
  mean /= n;
  if (!(mean >= 1e-4)) { mem.prev = null; return null; }
  const { harm, decay, tilt, lowPen, lowEnd, octUp, keep } = PARAMS;
  let best = -1, bestK = 0, total = 0;
  for (let k = 0; k < NCAND; k++) {
    const m = SAL_LO + k * SAL_STEP;
    const f = 440 * Math.pow(2, (m - 69) / 12);
    let sal = 0, w = 1;
    for (let h = 1; h <= harm; h++, w *= decay) {
      const bin = Math.round((h * f) / binHz);
      if (bin < 1) continue;
      if (bin + 1 >= n) break;
      const peak = Math.max(mag[bin - 1], mag[bin], mag[bin + 1]);
      const b1 = Math.round(((h - 0.5) * f) / binHz), b2 = Math.round(((h + 0.5) * f) / binHz);
      const valley = 0.5 * (b1 > 0 ? mag[b1] : 0) + 0.5 * (b2 < n ? mag[b2] : 0);
      sal += w * Math.max(0, peak - valley);
    }
    sal *= Math.pow(2, (tilt * (m - 64)) / 12);
    if (m < lowEnd) sal *= 1 - (lowPen * (lowEnd - m)) / (lowEnd - SAL_LO);
    if (prev != null && Math.abs(m - prev) <= 1) sal *= 1 + keep;
    sals[k] = sal; total += sal;
    if (sal > best) { best = sal; bestK = k; }
  }
  // a low winner whose octave above is nearly as strong: take the octave above (up to twice)
  for (let step = 0; step < 2; step++) {
    const up = bestK + Math.round(12 / SAL_STEP);
    let bu = -1, bk = -1;
    for (let d = -1; d <= 1; d++) if (up + d >= 0 && up + d < NCAND && sals[up + d] > bu) { bu = sals[up + d]; bk = up + d; }
    if (bk < 0 || bu < octUp * best) break;
    bestK = bk; best = Math.max(best, bu);
  }
  // voiced only when one harmonic series clearly stands out
  const r = best > 2.2 * (total / NCAND) ? SAL_LO + bestK * SAL_STEP : null;
  mem.prev = r;
  return r;
}

// ---- the same with the song's stereo sound (30 Dec 2026)
// A mix puts the lead singer in one place, nearly always the middle, and spreads guitars, keys and backing singers left
// and right. So each frequency counts less the more of it lies outside the singer's place. Where that is comes from the
// plain (mono) answer's harmonics over the last ~15 s, so a singer mixed off the middle is found too. Eight real songs
// with their lead vocal published (tests/melody-songs.mjs): right 73.3% -> 78.5% of the sung time, seven songs the
// same or up to 11 points better, one 0.8 worse; always taking the middle instead cost the one with the singer to the left a third. A mono song changes nothing.
export const PLACE = { off: 2.5, floor: 0.3, keep: Math.exp(-0.02 / 15), harm: 8, sure: 500 };
export class SongMelody {
  constructor() { this.plain = { prev: null }; this.lead = { prev: null }; this.mm = this.ss = this.ms = this.n = 0; }

  // dB spectra (AnalyserNode) of the middle (L+R)/2, the sides (L-R)/2, left and right -> MIDI or null
  pitch(mid, side, left, right, binHz) {
    const n = mid.length;
    if (!this.mag || this.mag.length !== n) { this.mag = new Float32Array(n); this.M = new Float64Array(n); this.S = new Float64Array(n); this.X = new Float64Array(n); }
    const { mag, M, S, X } = this, pow = (db) => { const p = Math.pow(10, db / 10); return Number.isFinite(p) && p >= 0 ? p : 0; }; // NaN / Infinity: 0
    for (let i = 0; i < n; i++) {
      M[i] = pow(mid[i]); S[i] = pow(side[i]);
      X[i] = (pow(left[i]) - pow(right[i])) / 4; // how much the sides go with the middle: > 0 = to the left
      mag[i] = Math.sqrt(Math.sqrt(M[i]));
    }
    const at = strongest(mag, binHz, this.plain);
    this.mm *= PLACE.keep; this.ss *= PLACE.keep; this.ms *= PLACE.keep;
    if (at != null) {
      this.n++;
      const f = 440 * Math.pow(2, (at - 69) / 12);
      for (let h = 1; h <= PLACE.harm; h++) {
        const b = Math.round((h * f) / binHz);
        if (b < 1) continue;
        if (b + 1 >= n) break;
        for (let i = b - 1; i <= b + 1; i++) { this.mm += M[i]; this.ss += S[i]; this.ms += X[i]; }
      }
    }
    // 0 = the middle, taken at first: a few seconds say too little (it could stay with whoever sings beside)
    const a = 0.5 * Math.atan2(2 * this.ms, this.mm - this.ss) * (1 - Math.exp(-this.n / PLACE.sure)), c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < n; i++) {
      const along = Math.sqrt(Math.max(0, c * c * M[i] + s * s * S[i] + 2 * c * s * X[i]));
      const beside = Math.sqrt(Math.max(0, s * s * M[i] + c * c * S[i] - 2 * c * s * X[i]));
      mag[i] = Math.sqrt(Math.max(PLACE.floor * along, along - PLACE.off * beside));
    }
    return strongest(mag, binHz, this.lead);
  }
}
