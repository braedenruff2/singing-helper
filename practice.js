// "Today's practice" (S29): one button that runs a short routine by itself: a warm-up, the same a little higher,
// arpeggios, held notes, pitch matching and a song. This file: which steps, the days practised, the streak and the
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

// up: semitones above the exercise's usual key
export function steps(day) {
  const n = dayOf(day), song = SONGS[n % SONGS.length];
  return [
    { file: 'examples/warmup-scale.txt', name: 'Scale warm-up', tip: 'easy and light' },
    { file: 'examples/warmup-scale.txt', name: 'Scale, a little higher', tip: 'the same, up to two semitones up', up: 2 },
    { file: 'examples/arpeggios.txt', name: 'Arpeggios', tip: 'land in the middle of each note' },
    { file: 'examples/sustain.txt', name: 'Long held notes', tip: 'breathe low, keep the line straight' },
    n % 2 ? { file: 'examples/echo-intervals.txt', name: 'Hear two notes, sing them back', tip: 'listen first, then sing' }
      : { file: 'examples/echo.txt', name: 'Hear it, sing it back', tip: 'listen first, then sing' },
    { file: song[0], name: song[1], tip: 'sing along with the melody' },
  ];
}
// How far up a step may go: not past his highest note (hi: the top of his range or null; top: the highest note now)
export const upWithin = (up, top, hi) => Math.max(0, hi == null ? up : Math.min(up, hi - top));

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
