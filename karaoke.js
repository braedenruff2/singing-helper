// Karaoke on the TV (tv.html): UltraStar files read and written exactly, scoring, the lyric line on screen, and the
// small messages the phone sends to the TV with the singer's pitch. Plain functions, no DOM, so Node tests cover them.
import { parseUltraStar } from './lyrics.js';

// ---- UltraStar .txt, kept as written ------------------------------------------------------------------------
// parseUltraStar (lyrics.js) turns a chart into timed notes for singing; this keeps every header and event in order
// so a chart can be saved again unchanged (or with an edited header, e.g. #GAP after syncing).
// { head: [[KEY, value], ...], parts: [{ p: null|1|2, events: [{kind, beat, len, pitch, text} | {kind: '-', beat, next} | {kind: 'B', beat, bpm}] }] }
const NOTE = /^([:*FRG])\s+(-?\d+)\s+(\d+)\s+(-?\d+)(?:\s(.*))?$/; // one space or tab before the text, like lyrics.js
export function readUltraStar(text) {
  const head = [];
  const parts = [{ p: null, events: [] }];
  let cur = parts[0];
  for (const raw of String(text).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^﻿/, '');
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      const i = line.indexOf(':');
      if (i > 0) head.push([line.slice(1, i).trim().toUpperCase(), line.slice(i + 1).trim()]);
      continue;
    }
    const pm = /^P\s*(\d+)\s*$/.exec(line);
    if (pm) {
      if (cur.p == null && !cur.events.length) parts.pop();
      cur = { p: +pm[1], events: [] }; parts.push(cur); continue;
    }
    if (line.startsWith('E')) break;
    const m = NOTE.exec(line);
    if (m) { cur.events.push({ kind: m[1], beat: +m[2], len: +m[3], pitch: +m[4], text: m[5] == null ? '' : m[5] }); continue; }
    const bc = /^B\s+(-?\d+)\s+(\S+)\s*$/.exec(line); // a mid-song tempo change, kept as written
    if (bc) { cur.events.push({ kind: 'B', beat: +bc[1], bpm: bc[2] }); continue; }
    const b = /^-\s+(-?\d+)(?:\s+(-?\d+))?/.exec(line);
    if (b) cur.events.push(b[2] != null ? { kind: '-', beat: +b[1], next: +b[2] } : { kind: '-', beat: +b[1] });
  }
  if (!head.some(([k]) => k === 'BPM')) throw new Error('Not a valid UltraStar file (no #BPM)');
  return { head, parts };
}
export function headValue(raw, key) { const h = raw.head.find(([k]) => k === key.toUpperCase()); return h ? h[1] : undefined; }
export function setHead(raw, key, value) {
  key = key.toUpperCase();
  const h = raw.head.find(([k]) => k === key);
  if (h) h[1] = String(value); else raw.head.push([key, String(value)]);
  return raw;
}
// One line per header and event, "E" at the end; the text after a note keeps its spaces (they mark word breaks).
export function writeUltraStar(raw) {
  const out = raw.head.map(([k, v]) => '#' + k + ':' + v);
  for (const part of raw.parts) {
    if (part.p != null) out.push('P' + part.p);
    for (const e of part.events) {
      if (e.kind === '-') out.push('- ' + e.beat + (e.next != null ? ' ' + e.next : ''));
      else if (e.kind === 'B') out.push('B ' + e.beat + ' ' + e.bpm);
      else out.push(e.kind + ' ' + e.beat + ' ' + e.len + ' ' + e.pitch + ' ' + (e.text || ''));
    }
  }
  out.push('E');
  return out.join('\n') + '\n';
}
// A timed chart ({notes: [{t, dur, midi, text, golden, free}], lines}) as an UltraStar file: 10 ms beats
// (#BPM:1500), #GAP at the first note, a line break before each new lyric line.
export function chartToUltraStar(chart, meta = {}) {
  const notes = (chart.notes || []).slice().sort((a, b) => a.t - b.t);
  if (!notes.length) throw new Error('No notes to save');
  const gap = Math.max(0, Math.round(notes[0].t));
  const beat = (ms) => Math.round((ms - gap) / 10);
  const starts = new Set((chart.lines || []).slice(1).map((l) => Math.round(l.t)));
  const head = [['TITLE', meta.title || chart.title || 'Untitled'], ['ARTIST', meta.artist || chart.artist || 'Unknown']];
  if (meta.mp3) head.push(['MP3', meta.mp3]);
  head.push(['BPM', '1500'], ['GAP', String(gap)]);
  const events = [];
  let prevEnd = null;
  for (const n of notes) {
    const b = beat(n.t);
    if (prevEnd != null && starts.has(Math.round(n.t))) events.push({ kind: '-', beat: Math.min(prevEnd, b) });
    events.push({ kind: n.rap ? (n.golden ? 'G' : 'R') : n.free ? 'F' : n.golden ? '*' : ':', beat: b, len: Math.max(1, Math.round(n.dur / 10)), pitch: Math.round(n.midi) - 60, text: n.text || '' });
    prevEnd = b + Math.max(1, Math.round(n.dur / 10));
  }
  return writeUltraStar({ head, parts: [{ p: null, events }] });
}
export { parseUltraStar };

// ---- Scoring -----------------------------------------------------------------------------------------------
// Like the karaoke games: 10,000 points for every note sung right all the way through; golden notes count double;
// freestyle notes aren't scored. A frame counts as right when the sung pitch, moved into the note's octave (any voice
// fits), is within `tolerance` semitones (0.5 = the right note; Easy 1.5, Normal 0.75, Hard 0.5). Time-based: each
// pitch frame credits the time since the last one (at most 60 ms), so staying silent scores nothing.
// The built-in songs with words (charts in examples/, no audio: the melody is played), in the order for this day: the
// carols lead from 1 December to 6 January, the all-year songs the rest of the year, and Auld Lang Syne around New Year.
const CAROLS = ['silent-night', 'jingle-bells', 'deck-the-halls', 'we-wish-you', 'joy-to-the-world', 'o-come-all-ye-faithful'].map((n) => `examples/carol-${n}.txt`);
const SONGS = ['amazing-grace', 'twinkle-twinkle', 'happy-birthday', 'auld-lang-syne'].map((n) => `examples/song-${n}.txt`);
export function builtinSongs(d = new Date()) {
  const m = d.getMonth() + 1, day = d.getDate(), auld = SONGS[3];
  const season = m === 12 || (m === 1 && day <= 6);
  const all = season ? [...CAROLS, ...SONGS] : [...SONGS, ...CAROLS];
  return (m === 12 && day >= 27) || (m === 1 && day <= 2) ? [auld, ...all.filter((f) => f !== auld)] : all;
}
export const isCarol = (file) => /(^|\/)carol-[^/]*$/.test(file || '');
export const LEVELS = { easy: 1.5, normal: 0.75, hard: 0.5 };
export function foldTo(midi, target) { return midi - 12 * Math.round((midi - target) / 12); }
// Where to draw a pitch sung at song time t when no note is due there (29 Dec 2026): in the octave that puts it closest to
// the note just over or the one coming up, so a note held a little long, or begun a little early, stays by its own bar.
// (Folding to the middle of the screen instead made the dot jump an octave at the end of a note.) Notes further than
// `within` ms away don't count; null when there are none. notes: in time order.
export function foldNear(midi, t, notes, within = 4000) {
  let lo = 0, hi = notes.length - 1, k = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (notes[mid].t <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
  const drawn = (n) => !n.free || n.listen;
  let i = k, j = k + 1;
  while (i >= 0 && !drawn(notes[i])) i--;
  while (j < notes.length && !drawn(notes[j])) j++;
  const a = i >= 0 ? notes[i] : null, b = j < notes.length ? notes[j] : null;
  const da = a ? Math.max(0, t - a.t - a.dur) : Infinity, db = b ? b.t - t : Infinity;
  const pa = da <= within ? foldTo(midi, a.midi) : null, pb = db <= within ? foldTo(midi, b.midi) : null;
  if (pa == null || pb == null || da === 0) return pa != null ? pa : pb;
  const ea = Math.abs(pa - a.midi), eb = Math.abs(pb - b.midi);
  return Math.abs(ea - eb) < 0.01 ? (da <= db ? pa : pb) : ea < eb ? pa : pb;
}
export function hzToMidi(hz) { return 69 + 12 * Math.log2(hz / 440); }
// The big letter without flicker (S33, tests/real-flicker.mjs: real singers over 13 minutes). In the middle of a sung note
// the detector sometimes loses the pitch, or reads it an octave (or an octave and a fifth) off, for a few hundredths of a
// second, and one drawing in ~150 showed "–" or that other octave. So: the last note stays up through a loss of up to 40 ms,
// and a jump of exactly that size shows once it has lasted 30 ms. Every other new note shows at once, as before.
// next(pitch, t): each reading ({midi, ...} or null) with its time in ms -> the reading to show. Scoring, the trace and
// the TV don't use this.
export class Readout {
  constructor() { this.reset(); }
  reset() { this.last = null; this.seen = 0; this.since = null; this.cand = null; }
  next(p, t) {
    const l = this.last;
    if (l && t < this.seen) { this.reset(); return this.next(p, t); } // another audio clock (the mic was restarted)
    if (!p) {
      if (l && t - this.seen < 40) return l;
      this.reset();
      return null;
    }
    const d = l ? Math.abs(p.midi - l.midi) : 0;
    if (l && [12, 19, 24].some((k) => Math.abs(d - k) < 0.8)) {
      if (this.since == null || this.cand == null || Math.abs(p.midi - this.cand) >= 0.8) { this.since = t; this.cand = p.midi; }
      if (t - this.since < 30) { this.seen = t; return l; }
    }
    this.since = null; this.cand = null; this.last = p; this.seen = t;
    return p;
  }
}
// The room's level from the mic levels measured every 100 ms while the song plays and nobody sings: the loudest twentieth
// left out (a cough, a clap). ROOM_TICKS = 8 s: on real singers over a band (tests/real-room.mjs) the loudest moment of 2 s
// depended on where in the song he pressed the button by 11 dB (half the time up to 1,500 points for nobody singing, once
// 4,900); 8 s by under 3 dB.
export const ROOM_TICKS = 80, GATE_FLOOR = 0.008; // GATE_FLOOR: the usual gate
export function roomRmsOf(levels) {
  const l = (levels || []).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  return l.length ? l[Math.floor(0.95 * (l.length - 1))] : 0;
}
// Suggest a mic sensitivity gate from the RMS levels "Check my setup" measures (TV/room between lines vs. singing).
// Returns { gate, gapDb, ok, reason }: gate in [floor, 0.15] (step 0.001) when the voice clears the room by >= 5 dB
// (1.8x), or ok: false / gate: null when the TV is too close to the voice (or too loud for the slider range).
export function suggestGate(roomRms, voiceRms, floor = GATE_FLOOR) {
  const max = 0.15;
  const room = Number.isFinite(roomRms) && roomRms > 0 ? roomRms : 0;
  const voice = Number.isFinite(voiceRms) && voiceRms > 0 ? voiceRms : 0;
  const round = (v) => Math.min(max, Math.max(floor, Math.round(v * 1000) / 1000));
  if (!room) return { gate: floor, gapDb: voice ? Infinity : null, ok: true, reason: 'quiet' };
  const gapDb = voice ? 20 * Math.log10(voice / room) : null;
  if (voice && voice < room * 1.8) return { gate: null, gapDb, ok: false, reason: 'too-loud' };
  const target = voice ? Math.min(room * 1.45, Math.sqrt(room * voice)) : room * 1.45;
  if (target > max) return { gate: null, gapDb, ok: false, reason: 'too-loud' };
  // tight: it works, but the softest singing falls under the gate (tests/real-room.mjs: TV 12 dB under him
  // -> 11% fewer points, 18 dB under -> 3%)
  return { gate: round(target), gapDb, ok: true, reason: target > floor ? 'bleed' : 'quiet', tight: target > floor && gapDb != null && gapDb < 11 };
}
export class Scorer {
  constructor(chart, opts = {}) {
    this.notes = chart.notes || [];
    this.tol = opts.tolerance != null ? opts.tolerance : LEVELS.normal;
    this.fold = opts.fold !== false;
    this.hit = new Float64Array(this.notes.length); // ms sung right, per note
    this.last = null; this.k = 0;
    // rap notes (R, golden rap G) count for being heard on time, at any pitch; freestyle (F) isn't scored
    this.scored = (n) => !n.free || !!n.rap;
    let w = 0; for (const n of this.notes) if (this.scored(n)) w += n.dur * (n.golden ? 2 : 1);
    this.weight = w;
  }
  noteAt(t) {
    const ns = this.notes;
    if (this.k >= ns.length || (ns[this.k] && ns[this.k].t > t)) this.k = 0; // a seek back
    while (this.k + 1 < ns.length && ns[this.k + 1].t <= t) this.k++;
    const n = ns[this.k];
    return n && t >= n.t && t < n.t + n.dur ? this.k : -1;
  }
  // t: song time (ms) the sound was sung at; midi: sung pitch or null for silence
  // The pitch counts for the time since the frame before (at most 60 ms), shared between the notes that time covers,
  // so a note's last few ms (after its last frame) count too: perfect singing reaches 10000.
  frame(t, midi) {
    const dt = this.last == null || t < this.last ? 0 : Math.min(60, t - this.last);
    this.last = t;
    const sung = midi != null && isFinite(midi), wasSung = this.prevMidi != null && isFinite(this.prevMidi);
    // a silent frame after a sung one: the singer stopped somewhere in (t - dt, t], so a note's tail in that time counts
    // when the last pitch fits it (11 Dec: every note before a rest lost its last frame, perfect singing got ~9600)
    if (!dt || (!sung && !wasSung)) { this.prevMidi = midi; return null; }
    const from = t - dt, ns = this.notes;
    const i = this.noteAt(t);
    let j = i >= 0 ? i : this.k;
    while (j > 0 && ns[j - 1].t + ns[j - 1].dur > from) j--;
    for (; j < ns.length && ns[j].t < t; j++) {
      const n = ns[j], a = Math.max(from, n.t), b = Math.min(t, n.t + n.dur);
      if (b <= a || !this.scored(n)) continue;
      const fit = (sung && (n.rap || Math.abs((this.fold ? foldTo(midi, n.midi) : midi) - n.midi) <= this.tol))
        || (wasSung && (n.rap || Math.abs((this.fold ? foldTo(this.prevMidi, n.midi) : this.prevMidi) - n.midi) <= this.tol));
      if (fit) this.hit[j] = Math.min(n.dur, this.hit[j] + (b - a));
    }
    this.prevMidi = midi;
    if (i < 0 || !sung) return null;
    const n = ns[i];
    if (!this.scored(n)) return null;
    if (n.rap) return { i, ok: true, off: 0 };
    const m = this.fold ? foldTo(midi, n.midi) : midi;
    return { i, ok: Math.abs(m - n.midi) <= this.tol, off: m - n.midi };
  }
  noteScore(i) { const n = this.notes[i]; return n && n.dur ? this.hit[i] / n.dur : 0; }
  get points() {
    if (!this.weight) return 0;
    let s = 0;
    this.notes.forEach((n, i) => { if (this.scored(n)) s += this.hit[i] * (n.golden ? 2 : 1); });
    return Math.round((10000 * s) / this.weight);
  }
  reset() { this.hit.fill(0); this.last = null; this.k = 0; this.prevMidi = null; }
}
export function rating(points) {
  return points >= 9000 ? 'Superstar' : points >= 7500 ? 'Lead singer' : points >= 6000 ? 'Rising star' : points >= 4000 ? 'Hero' : points >= 2000 ? 'Amateur' : 'Warming up';
}

// ---- How late the singer's pitch reaches the TV ----------------------------------------------------------------
// frames: [{t, midi}] with t = the song's time when each pitch arrived (no delay taken off). Tries delays 0..500 ms
// and keeps the one that puts the most pitches on the right note (any octave); null when there wasn't enough singing
// on notes to tell (or no delay stands out). Note changes are what give it away: a held note fits any delay.
export function estimateLag(chart, frames, opts = {}) {
  const notes = (chart.notes || []).filter((n) => !n.free && !n.listen);
  const voiced = frames.filter((f) => f.midi != null && isFinite(f.midi));
  if (!notes.length || voiced.length < (opts.min || 60)) return null;
  const tol = opts.tolerance != null ? opts.tolerance : 0.5;
  let k = 0;
  const at = (t) => { // the note sung at song time t (frames are in time order, so walk forward; restart on a step back)
    if (k >= notes.length || notes[k].t > t) k = 0;
    while (k + 1 < notes.length && notes[k + 1].t <= t) k++;
    const n = notes[k];
    return n && t >= n.t && t < n.t + n.dur ? n : null;
  };
  const hitsAt = (lag) => {
    k = 0;
    let hits = 0;
    for (const f of voiced) { const n = at(f.t - lag); if (n && Math.abs(foldTo(f.midi, n.midi) - n.midi) <= tol) hits++; }
    return hits;
  };
  let best = null, bi = 0;
  const scores = [];
  for (let lag = 0; lag <= 500; lag += 10) {
    const hits = hitsAt(lag);
    scores.push(hits);
    if (!best || hits > best.hits) { best = { lag, hits }; bi = scores.length - 1; }
  }
  if (best.hits < (opts.minHits || 40)) return null;
  const sorted = scores.slice().sort((a, b) => a - b), median = sorted[sorted.length >> 1];
  if (best.hits < median * 1.1) return null; // flat: every delay fits about as well (held notes only)
  // the middle of the best plateau (several delays often fit equally well): only the run of near-best delays around
  // the best one, so two separate good spots (a quick trill fits at 0 and at 380 ms) aren't averaged into neither
  let lo = bi, hi = bi;
  while (lo > 0 && scores[lo - 1] >= best.hits * 0.98) lo--;
  while (hi < scores.length - 1 && scores[hi + 1] >= best.hits * 0.98) hi++;
  const lag = (lo + ((hi - lo + 1) >> 1)) * 10;
  const out = { lag, hits: scores[lag / 10], best: best.hits, frames: voiced.length };
  // how well the delay in use now fits: the caller offers a change only when the new one clearly fits better
  if (opts.current != null && isFinite(opts.current)) out.current = hitsAt(opts.current);
  return out;
}

// ---- The lyric lines on screen -------------------------------------------------------------------------------
// The line being sung (or coming up next) and the one after it; each word's share sung so far (for the wipe), and
// a countdown (0..1) while a line is still to come after a gap of more than 3 s.
// A sung line stays up at most HOLD ms after its last word (then the next line takes over, with the countdown dots
// after a long gap); before, a line stayed until the next one's first note, all through an instrumental.
export const HOLD = 1000;
const lineDone = (l) => (l.words && l.words.length ? Math.min(l.end, l.words[l.words.length - 1].end + HOLD) : l.end);
const wordsAt = (l, t) => (l.words && l.words.length ? l.words : [{ t: l.t, end: l.end, text: l.text }]).map((w) => ({
  text: w.text,
  frac: t <= w.t ? 0 : t >= w.end ? 1 : (t - w.t) / (w.end - w.t),
}));
// Duets (lines with a part): when another singer's line overlaps the current one (both sing, or one answers while the
// other is still singing), it comes back as `also` with its own wipe, so it isn't hidden until the first line ends.
// `both`: the two lines are the same words at the same time (shown once, for both singers).
export function lyricView(lines, t) {
  let cur = lines.findIndex((l) => lineDone(l) > t);
  if (cur < 0) return { cur: -1, next: -1, words: [], countdown: 0, also: -1, alsoWords: [], both: false };
  const l = lines[cur];
  const words = wordsAt(l, t);
  // the gap before this line counts from the last sung word of any earlier line (in a duet the line just before in
  // time order can be a short one inside a longer line that ended later)
  let prevEnd = 0;
  for (let j = 0; j < cur; j++) { const p = lines[j]; prevEnd = Math.max(prevEnd, p.words && p.words.length ? p.words[p.words.length - 1].end : p.end); }
  let also = -1;
  if (l.part != null) {
    const until = lineDone(l);
    for (let j = cur + 1; j < lines.length && lines[j].t < until; j++) {
      const m = lines[j];
      if (m.part != null && m.part !== l.part && lineDone(m) > t) { also = j; break; }
    }
  }
  const a = also >= 0 ? lines[also] : null;
  const both = !!a && a.text.trim().toLowerCase() === l.text.trim().toLowerCase() && Math.abs(a.t - l.t) < 250;
  const first = a ? Math.min(l.t, a.t) : l.t;
  const countdown = t < first && first - prevEnd > 3000 ? Math.min(1, (first - t) / 3000) : 0;
  // the next line: not the one already shown, and not another singer's line already sung while the current one is up
  let next = cur + 1;
  while (next < lines.length && (next === also || lineDone(lines[next]) <= t)) next++;
  return { cur, next: next < lines.length ? next : -1, words, countdown, also, alsoWords: a ? wordsAt(a, t) : [], both };
}

// Duets: the lyric lines of every part, in time order, each with its part (1, 2, ...), so both singers see their words
// (scoring and pitch bars stay on the chart's own part). A one-part chart gives its lines with part 1.
// The words early or late against the song's audio (a chart made for another recording): move every note, lyric line and
// word by ms, each object once (duetLines' copies share their words with the chart's lines). Returns the chart.
export const OFFSET_STEP = 50, OFFSET_MAX = 3000;
export function shiftChart(chart, lines, ms) {
  ms = +ms || 0;
  if (!ms || !chart) return chart;
  const seen = new Set();
  const move = (o, ...keys) => { if (!o || seen.has(o)) return; seen.add(o); for (const k of keys) if (typeof o[k] === 'number') o[k] += ms; };
  for (const n of chart.notes || []) move(n, 't');
  for (const l of [...(chart.lines || []), ...(lines || [])]) { move(l, 't', 'end'); for (const w of l.words || []) move(w, 't', 'end'); }
  return chart;
}
export function nextOffset(cur, dir) { return Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, Math.round(((+cur || 0) + dir * OFFSET_STEP) / OFFSET_STEP) * OFFSET_STEP)); }

export function duetLines(text, chart) {
  const tag = (ls, p) => ls.map((l) => Object.assign({}, l, { part: p }));
  let all = tag(chart.lines || [], chart.part || 1);
  for (let k = 1; k <= (chart.parts || 1); k++) {
    if (k === (chart.part || 1)) continue;
    let c = null;
    try { c = parseUltraStar(text, { part: k }); } catch (e) { c = null; }
    if (c && c.part === k) all = all.concat(tag(c.lines, k));
  }
  return all.sort((a, b) => a.t - b.t || a.part - b.part);
}

// ---- The TV's own progress, for "Back up this TV" (TvServer.java's page) ----------------------------------------
// Best score and timing per song, and the settings, out of the TV page's storage (keys "tv_...") as one plain object;
// and back in: a best score only ever goes up, timing and settings become the backup's, anything odd is left out.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const PROGRESS = {
  pitch: (v) => typeof v === 'boolean', melody: (v) => typeof v === 'boolean', level: (v) => typeof v === 'string' && own(LEVELS, v),
  lag: (v) => Number.isFinite(v) && v >= 0 && v <= 500,
};
function okProgress(k, v) {
  if (k.length > 600) return false;
  if (k.startsWith('best_')) return Number.isInteger(v) && v >= 0 && v <= 10000;
  if (k.startsWith('offs_')) return Number.isFinite(v) && Math.abs(v) <= OFFSET_MAX;
  return own(PROGRESS, k) && PROGRESS[k](v);
}
export function tvProgress(storage) {
  const out = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key.startsWith('tv_')) continue;
    let v; try { v = JSON.parse(storage.getItem(key)); } catch (_) { continue; }
    if (okProgress(key.slice(3), v)) out[key.slice(3)] = v;
  }
  return out;
}
export function restoreTvProgress(storage, given) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) return 0;
  const now = tvProgress(storage);
  let n = 0;
  for (const [k, v] of Object.entries(given)) {
    if (!okProgress(k, v) || (k.startsWith('best_') && now[k] >= v)) continue;
    try { storage.setItem('tv_' + k, JSON.stringify(v)); n++; } catch (_) { break; } // storage full: what fitted stays
  }
  return n;
}

// ---- Phone -> TV messages -----------------------------------------------------------------------------------
// One small JSON text per message (UDP datagram to the TV app, port 47321). The phone sends a pitch about 50 times a
// second while pitch mode is on: {"v":1,"type":"pitch","seq":n,"hz":220.5,"conf":0.92,"ms":123456} (hz 0 = not singing).
// "hello" asks the TV to answer with its name; the TV ignores anything it doesn't understand.
export const PORT = 47321;
// ms: when it was sung, on the phone's own clock (ms); the TV lines these up with its song so a burst of late
// Wi-Fi packets still lands at the right moments.
export function encodePitch(seq, hz, conf, ms) {
  const m = { v: 1, type: 'pitch', seq: seq >>> 0, hz: hz > 0 ? Math.round(hz * 100) / 100 : 0, conf: Math.round(Math.max(0, Math.min(1, conf || 0)) * 100) / 100 };
  if (ms != null && isFinite(ms) && ms >= 0) m.ms = Math.round(ms);
  return JSON.stringify(m);
}
export function decodeMessage(text) {
  if (typeof text !== 'string' || text.length > 512) return null;
  let m; try { m = JSON.parse(text); } catch (_) { return null; }
  if (!m || m.v !== 1 || typeof m.type !== 'string') return null;
  if (m.type === 'pitch') {
    if (typeof m.hz !== 'number' || typeof m.conf !== 'number' || typeof m.seq !== 'number') return null;
    const { hz, conf, seq } = m;
    if (!isFinite(hz) || hz < 0 || hz > 4000 || (hz > 0 && hz < 40) || !isFinite(conf) || conf < 0 || conf > 1 || !Number.isInteger(seq) || seq < 0) return null;
    const out = { type: 'pitch', seq, hz, conf };
    if (m.ms != null) { if (typeof m.ms !== 'number' || !isFinite(m.ms) || m.ms < 0) return null; out.ms = m.ms; }
    return out;
  }
  if (m.type === 'hello') return { type: 'hello', name: String(m.name || 'Phone').slice(0, 40) };
  return null;
}
// Pitch frames can arrive late or twice over Wi-Fi: keep only ones newer than the last (sequence numbers wrap).
export function newer(seq, last) { if (last == null) return true; const d = (seq - last) >>> 0; return d !== 0 && d < 0x80000000; }

// ---- The name the TV app stores an upload under (TvFiles.safeName in Java: anything but letters, decimal digits and
// " ._()'&,!+-" becomes _, one _ per character, emoji included), so a chart's #MP3 / #AUDIO name finds its file.
export function uploadName(name, native = true) {
  // NFC first: a Mac or a phone may hand "Beyoncé" over as e + a combining accent, which would become "Beyonce_" here
  // and no longer match the chart's #MP3 "Beyoncé" (TvFiles.safeName does the same)
  const base = String(name || '').trim().replace(/^.*[\\/]/, '').normalize('NFC');
  return native ? base.replace(/[^\p{L}\p{Nd} ._()'&,!+-]/gu, '_') : base;
}
