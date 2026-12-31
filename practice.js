// "Today's practice" (S29): one button that runs a short routine by itself: a warm-up, a slide through his
// range, arpeggios, held notes, pitch matching and a song. This file: which steps, the days practised, the streak and the
// week-to-week line. Plain functions, no DOM: tests/practice.mjs. The page part is in app.js.

export const SONGS = [['examples/song-amazing-grace.txt', 'Amazing Grace'], ['examples/song-twinkle-twinkle.txt', 'Twinkle, Twinkle, Little Star'],
  ['examples/song-auld-lang-syne.txt', 'Auld Lang Syne'], ['examples/song-happy-birthday.txt', 'Happy Birthday to You']];

const z = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; // his own calendar day
const isDay = (k) => typeof k === 'string' && /^\d{4}-\d\d-\d\d$/.test(k) && dayOf(k) != null;
// days since 1970 of a day key (calendar days: a clock change between two of them doesn't matter)
export function dayOf(k) {
  const [y, m, d] = k.split('-').map(Number), t = Date.UTC(y, m - 1, d), b = new Date(t);
  return b.getUTCMonth() === m - 1 && b.getUTCDate() === d ? t / 864e5 : null;
}

// (from Gemini's version of this routine) A smooth stepwise slide across a comfortable slice of `range` (up to an octave inside lo..hi; C3-C4 if unmeasured).
export function slideChart(range) {
  let lo = 48, hi = 60;
  if (range && Number.isFinite(range.lo) && Number.isFinite(range.hi) && range.hi > range.lo) {
    const rlo = Math.max(24, Math.min(107, Math.round(range.lo)));
    const rhi = Math.max(rlo + 1, Math.min(108, Math.round(range.hi)));
    const span = rhi - rlo;
    const pad = span >= 10 ? 2 : span >= 7 ? 1 : 0;
    const innerLo = rlo + pad, innerHi = rhi - pad;
    if (innerHi - innerLo > 12) {
      lo = Math.round((innerLo + innerHi - 12) / 2);
      hi = lo + 12;
    } else if (innerHi > innerLo) {
      lo = innerLo;
      hi = innerHi;
    } else {
      lo = rlo;
      hi = rhi;
    }
  }
  const lines = ['#TITLE:Range slide', '#ARTIST:Singing Helper', '#BPM:120', '#GAP:2000'];
  let beat = 0;
  // Hold the low note, glide up chromatically, hold the top, glide back down, rest on the low note.
  lines.push(`: ${beat} 8 ${lo - 60} ooh `); beat += 8;
  for (let m = lo + 1; m < hi; m++) { lines.push(`: ${beat} 2 ${m - 60} ~`); beat += 2; }
  lines.push(`: ${beat} 8 ${hi - 60} aah`); beat += 8;
  lines.push(`- ${beat + 2}`); beat += 4;
  lines.push(`: ${beat} 4 ${hi - 60} aah `); beat += 4;
  for (let m = hi - 1; m > lo; m--) { lines.push(`: ${beat} 2 ${m - 60} ~`); beat += 2; }
  lines.push(`: ${beat} 8 ${lo - 60} ooh`);
  lines.push('E');
  return lines.join('\n') + '\n';
}

// text: a chart made here instead of a file
export function steps(day, range = null) {
  const raw = dayOf(day);
  const n = raw == null ? 0 : raw;
  const song = SONGS[((n % SONGS.length) + SONGS.length) % SONGS.length];
  return [
    { file: 'examples/warmup-scale.txt', name: 'Scale warm-up', tip: 'easy and light' },
    { file: '', text: slideChart(range), name: 'Range slide', tip: 'like a siren: up in one breath, then down' },
    { file: 'examples/arpeggios.txt', name: 'Arpeggios', tip: 'land in the middle of each note' },
    { file: 'examples/sustain.txt', name: 'Long held notes', tip: 'breathe low, keep the line straight' },
    ((n % 2) + 2) % 2 ? { file: 'examples/echo-intervals.txt', name: 'Hear two notes, sing them back', tip: 'listen first, then sing' }
      : { file: 'examples/echo.txt', name: 'Hear it, sing it back', tip: 'listen first, then sing' },
    { file: song[0], name: song[1], tip: 'sing along with the melody' },
  ];
}
export const MIN_NOTES = 3; // sung notes for a step to count
// results: [{name, pct 0..1, notes}] or null for a skipped step -> the day's record, or null when most of it wasn't sung
export function dayResult(day, results) {
  const sung = results.filter((r) => r && r.notes >= MIN_NOTES);
  if (sung.length * 2 <= results.length) return null;
  return { day, pct: Math.round((1000 * sung.reduce((a, r) => a + r.pct, 0)) / sung.length) / 1000, sung: sung.length, of: results.length };
}

const KEEP = 400; // days
export function readDays(text) {
  try {
    const l = JSON.parse(text || '[]');
    return Array.isArray(l) ? l.filter((r) => r && isDay(r.day) && Number.isFinite(r.pct) && r.pct >= 0 && r.pct <= 1) : [];
  } catch (_) { return []; }
}
// One record a day: doing it again keeps the better one. Also joins a backup's days with the ones here.
export function addDays(days, more) {
  const m = new Map();
  for (const r of [...days, ...more]) { const o = m.get(r.day); if (!o || r.pct > o.pct) m.set(r.day, r); }
  return [...m.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-KEEP);
}
// Days in a row up to today (or up to yesterday, when today isn't done yet)
export function streak(days, today) {
  const have = new Set(days.map((r) => dayOf(r.day)));
  let n = dayOf(today), c = 0;
  if (!have.has(n)) n--;
  while (have.has(n)) { c++; n--; }
  return c;
}
// The last 7 days against the 7 before, in points; null until both have at least 3 days
export function weekChange(days, today) {
  const t = dayOf(today), avg = (lo, hi) => {
    const l = days.filter((r) => { const a = t - dayOf(r.day); return a >= lo && a <= hi; });
    return l.length >= 3 ? l.reduce((a, r) => a + r.pct, 0) / l.length : null;
  };
  const now = avg(0, 6), before = avg(7, 13);
  return now == null || before == null ? null : Math.round((now - before) * 100);
}
