// "Find my range": while he slides from his lowest to his highest comfortable note (a siren, or note by note), keep the
// lowest and highest notes he HELD (steady for HOLD_MS, so a crack, an octave slip of the detector or a breath doesn't
// count), then name the closest voice type and pick keys that put exercises and song charts inside that range.
// Plain functions, no DOM: tests/range.mjs.

export const HOLD_MS = 350; // a note counts once held this long
const WOBBLE = 0.75;        // semitones: max spread inside a held note (vibrato is about +-0.5)
export const MIN_SPAN = 5;  // semitones: less than this isn't a range yet (one note, or speaking)
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (m) => NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);

export class RangeFinder {
  constructor() { this.win = []; this.lo = null; this.hi = null; }
  // t in ms, midi (fractional) or null for no pitch (silence, a breath): a gap starts a new held note
  add(t, midi) {
    if (midi == null || !Number.isFinite(midi)) { this.win = []; return; }
    const w = this.win;
    if (w.length && (t < w[w.length - 1][0] || t - w[w.length - 1][0] > 120)) w.length = 0; // frames stopped or clock restarted: not one held note
    w.push([t, midi]);
    while (w.length > 1 && t - w[1][0] >= HOLD_MS) w.shift(); // keep just over HOLD_MS
    if (t - w[0][0] < HOLD_MS || w.length < 6) return;
    let mn = Infinity, mx = -Infinity;
    for (const [, m] of w) { if (m < mn) mn = m; if (m > mx) mx = m; }
    if (mx - mn > WOBBLE) return; // still sliding
    const s = w.map((x) => x[1]).sort((a, b) => a - b);
    const held = Math.round(s[s.length >> 1]);
    if (this.lo == null || held < this.lo) this.lo = held;
    if (this.hi == null || held > this.hi) this.hi = held;
  }
  result() { return this.lo != null && this.hi - this.lo >= MIN_SPAN ? { lo: this.lo, hi: this.hi } : null; }
}

// Usual comfortable ranges (MIDI) of the voice types; a rough guide only, said as "closest to".
const TYPES = [['bass', 40, 64], ['baritone', 45, 69], ['tenor', 48, 72], ['alto', 53, 77], ['mezzo-soprano', 57, 81], ['soprano', 60, 84]];
export function voiceType(r) {
  if (!r) return null;
  let best = null, bestD = Infinity;
  for (const [name, lo, hi] of TYPES) {
    const d = Math.abs(r.lo - lo) + Math.abs(r.hi - hi);
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

// Semitones of `notes` (MIDI numbers) outside the range, summed: 0 = every note fits.
function outside(notes, r, k) {
  let c = 0;
  for (const m of notes) { const x = m + k; c += x < r.lo ? r.lo - x : x > r.hi ? x - r.hi : 0; }
  return c;
}

// Exercises: the key in -12..12 that puts the most of the exercise inside his range (ties: centred, then the smaller
// shift). Exercises are written around C3-C4; a soprano gets them an octave up, a bass a little down.
export function exerciseKey(notes, r) {
  if (!r || !notes.length) return 0;
  const lo = Math.min(...notes), hi = Math.max(...notes), mid = (r.lo + r.hi) / 2;
  let best = 0, bestCost = Infinity;
  for (let k = -12; k <= 12; k++) {
    const cost = outside(notes, r, k) * 100 + Math.abs((lo + hi) / 2 + k - mid) + Math.abs(k) * 0.01;
    if (cost < bestCost) { bestCost = cost; best = k; }
  }
  return best;
}

// Songs (sung in any octave, "Match any octave"): how much of the chart falls outside his range at key `k`, in the best
// octave for him, as the share of notes outside; and the key in -6..6 that fits best. `suggest` is only set when the
// chart as it is (key 0) leaves at least 10% of its notes outside and another key brings that down by half or more.
export function songKeyFit(notes, r) {
  if (!r || !notes.length) return null;
  const share = (k) => {
    let best = 1;
    for (let o = -24; o <= 24; o += 12) {
      let n = 0;
      for (const m of notes) { const x = m + k + o; if (x < r.lo || x > r.hi) n++; }
      best = Math.min(best, n / notes.length);
    }
    return best;
  };
  const at0 = share(0);
  let bestK = 0, bestS = at0;
  for (let k = -6; k <= 6; k++) { const s = share(k); if (s < bestS - 1e-9 || (Math.abs(s - bestS) < 1e-9 && Math.abs(k) < Math.abs(bestK))) { bestS = s; bestK = k; } }
  return { at0, best: bestK, bestShare: bestS, suggest: at0 >= 0.1 && bestK !== 0 && bestS <= at0 / 2 ? bestK : null };
}

// A saved range from storage, or null when missing or damaged.
export function loadRange(text) {
  try {
    const r = JSON.parse(text || 'null');
    return r && Number.isInteger(r.lo) && Number.isInteger(r.hi) && r.hi - r.lo >= MIN_SPAN && r.lo >= 24 && r.hi <= 108 ? { lo: r.lo, hi: r.hi } : null;
  } catch (_) { return null; }
}
