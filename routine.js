// "Today's 10 minutes": a short 4-step daily practice routine (warm-up, a slide inside his measured range,
// one "Hear it, sing it back", and a built-in song), plus day-streak and week-over-week score tracking.
// Plain functions, no DOM: tests/routine.mjs.
import { builtinSongs } from './karaoke.js';

export const MAX_ROUTINES = 365;
const z2 = (n) => String(n).padStart(2, '0');

export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`;
}

function shiftDay(d, delta) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
}

function dayIndex(d = new Date()) {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

// A smooth stepwise slide across a comfortable slice of `range` (up to an octave inside lo..hi; C3-C4 if unmeasured).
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

export function buildRoutine(range = null, today = new Date()) {
  const n = dayIndex(today);
  const songs = builtinSongs(today);
  const echoFile = Math.abs(n) % 2 === 0 ? 'examples/echo.txt' : 'examples/echo-intervals.txt';
  const songFile = songs[Math.abs(n) % songs.length];
  return [
    { id: 'warmup', label: 'Warm-up', file: 'examples/warmup-scale.txt' },
    { id: 'slide', label: 'Range slide', text: slideChart(range) },
    { id: 'echo', label: 'Hear it, sing it back', file: echoFile },
    { id: 'song', label: 'Daily song', file: songFile },
  ];
}

export function loadRoutines(text) {
  try {
    const a = JSON.parse(text || '[]');
    if (!Array.isArray(a)) return [];
    return a.filter((r) => r && typeof r === 'object'
      && typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day)
      && Number.isFinite(r.at) && Number.isFinite(r.pct) && r.pct >= 0 && r.pct <= 1)
      .map((r) => (r.totalNotes != null && !(Number.isFinite(r.totalNotes) && r.totalNotes >= 0) ? { ...r, totalNotes: 0 } : r))
      .sort((x, y) => x.at - y.at)
      .slice(-MAX_ROUTINES);
  } catch (_) { return []; }
}

export function saveRoutine(records, entry) {
  const clean = Array.isArray(records) ? records.filter((r) => r && r.at !== entry.at) : [];
  clean.push(entry);
  clean.sort((x, y) => x.at - y.at);
  return clean.slice(-MAX_ROUTINES);
}

// Consecutive calendar days ending today (or yesterday if today hasn't been logged yet).
export function routineStreak(records, today = new Date()) {
  const days = new Set((records || []).map((r) => r.day));
  let count = 0;
  let d = days.has(dayKey(today)) ? today : shiftDay(today, -1);
  while (days.has(dayKey(d))) {
    count++;
    d = shiftDay(d, -1);
  }
  return count;
}

// Average routine score in the last 7 local days (incl. today) vs the 7 days before that.
// Only routines with at least one scored note contribute to the average.
export function routineTrend(records, today = new Date()) {
  const thisDays = new Set(), lastDays = new Set();
  for (let i = 0; i < 7; i++) thisDays.add(dayKey(shiftDay(today, -i)));
  for (let i = 7; i < 14; i++) lastDays.add(dayKey(shiftDay(today, -i)));
  const bucket = (set) => {
    const rows = (records || []).filter((r) => set.has(r.day) && (r.totalNotes == null || r.totalNotes > 0));
    if (!rows.length) return null;
    const avg = rows.reduce((s, r) => s + r.pct, 0) / rows.length;
    return { count: rows.length, avg };
  };
  const thisWeek = bucket(thisDays), lastWeek = bucket(lastDays);
  const deltaPts = thisWeek && lastWeek ? Math.round((thisWeek.avg - lastWeek.avg) * 100) : null;
  return { thisWeek, lastWeek, deltaPts };
}

export function routineStatsText(records, today = new Date()) {
  if (!records || !records.length) return 'No routines yet. Start today to begin a streak.';
  const streak = routineStreak(records, today);
  const sTxt = streak ? `${streak}-day streak.` : 'No active streak yet.';
  const tr = routineTrend(records, today);
  if (!tr.thisWeek) return `${sTxt} Run today to log this week.`;
  const thisPct = Math.round(tr.thisWeek.avg * 100);
  const thisRuns = `${tr.thisWeek.count} run${tr.thisWeek.count === 1 ? '' : 's'}`;
  if (!tr.lastWeek) return `${sTxt} This week: ${thisPct}% (${thisRuns}).`;
  const lastPct = Math.round(tr.lastWeek.avg * 100);
  const d = tr.deltaPts;
  const cmp = d > 1 ? `up ${d} pts` : d < -1 ? `down ${-d} pts` : 'steady';
  return `${sTxt} This week: ${thisPct}% (${thisRuns}) vs last week ${lastPct}% (${cmp}).`;
}
