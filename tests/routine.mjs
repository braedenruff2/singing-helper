// routine.js: Today's 10 minutes (slide chart, daily steps, streak, weekly trend). node tests/routine.mjs
import { dayKey, slideChart, buildRoutine, loadRoutines, saveRoutine, routineStreak, routineTrend, routineStatsText } from '../routine.js';
import { parseUltraStar } from '../lyrics.js';

let fails = 0;
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok || detail === undefined ? '' : '  (' + detail + ')'}`);
  if (!ok) fails++;
};

// dayKey uses local calendar date
check('dayKey pads month and day', dayKey(new Date(2026, 0, 5)) === '2026-01-05', dayKey(new Date(2026, 0, 5)));

// slideChart parses cleanly for default, baritone, soprano, narrow, and out-of-bounds ranges
const defSlide = parseUltraStar(slideChart(null));
const defMidis = defSlide.notes.map((n) => n.midi);
check('default slide parses around C3-C4', defSlide.title === 'Range slide' && Math.min(...defMidis) === 48 && Math.max(...defMidis) === 60, `${Math.min(...defMidis)}..${Math.max(...defMidis)}`);

const bari = parseUltraStar(slideChart({ lo: 45, hi: 69 }));
const bariMidis = bari.notes.map((n) => n.midi);
check('baritone slide is centered inside comfortable range', Math.min(...bariMidis) === 51 && Math.max(...bariMidis) === 63, `${Math.min(...bariMidis)}..${Math.max(...bariMidis)}`);

const narrow = parseUltraStar(slideChart({ lo: 55, hi: 60 }));
const narrowMidis = narrow.notes.map((n) => n.midi);
check('narrow range slide stays inside lo..hi', Math.min(...narrowMidis) === 55 && Math.max(...narrowMidis) === 60, `${Math.min(...narrowMidis)}..${Math.max(...narrowMidis)}`);

const extreme = parseUltraStar(slideChart({ lo: 5, hi: 150 }));
const extMidis = extreme.notes.map((n) => n.midi);
check('extreme range slide clamps to MIDI bounds', Math.min(...extMidis) >= 24 && Math.max(...extMidis) <= 108, `${Math.min(...extMidis)}..${Math.max(...extMidis)}`);

// buildRoutine produces 4 steps matching today's season and rotates echo + song
const r1 = buildRoutine({ lo: 45, hi: 69 }, new Date(2026, 11, 29));
const r2 = buildRoutine({ lo: 45, hi: 69 }, new Date(2026, 11, 30));
check('routine has 4 steps in order', r1.map((s) => s.id).join() === 'warmup,slide,echo,song', r1.map((s) => s.id).join());
check('echo alternates across consecutive days', r1[2].file !== r2[2].file, `${r1[2].file} vs ${r2[2].file}`);
check('song rotates across consecutive days', r1[3].file !== r2[3].file, `${r1[3].file} vs ${r2[3].file}`);
check('slide step includes inline UltraStar chart', typeof r1[1].text === 'string' && r1[1].text.includes('#TITLE:Range slide'));

// loadRoutines drops invalid/damaged rows and sorts by timestamp
const loaded = loadRoutines(JSON.stringify([
  null,
  { day: 'bad', at: 1, pct: 0.5 },
  { day: '2026-12-28', at: 20, pct: 1.5 },
  { day: '2026-12-28', at: 200, pct: 0.8, totalNotes: 'oops' },
  { day: '2026-12-27', at: 100, pct: 0.6, totalNotes: 12 },
]));
check('loadRoutines filters bad rows, normalizes totalNotes, and sorts', loaded.map((x) => x.day).join() === '2026-12-27,2026-12-28' && loaded[0].totalNotes === 12 && loaded[1].totalNotes === 0, JSON.stringify(loaded));
check('loadRoutines handles broken JSON', loadRoutines('{bad').length === 0);

// saveRoutine replaces same timestamp and caps at 365
const s1 = saveRoutine([{ day: '2026-12-28', at: 10, pct: 0.5 }], { day: '2026-12-28', at: 10, pct: 0.9 });
check('saveRoutine replaces matching timestamp', s1.length === 1 && s1[0].pct === 0.9);
let many = [];
for (let i = 0; i < 380; i++) many = saveRoutine(many, { day: '2026-01-01', at: i, pct: 0.5 });
check('saveRoutine caps at 365', many.length === 365 && many[0].at === 15);

// routineStreak: consecutive days ending today or yesterday, deduplicating same day
const today = new Date(2026, 11, 29);
const mk = (daysAgo, pct, totalNotes = 20) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo);
  return { day: dayKey(d), at: d.getTime() + 1000 + daysAgo, pct, totalNotes };
};
check('streak counts today + previous consecutive days', routineStreak([mk(0, 0.8), mk(0, 0.9), mk(1, 0.7), mk(2, 0.6), mk(4, 0.5)], today) === 3);
check('streak stays alive if only yesterday is done', routineStreak([mk(1, 0.7), mk(2, 0.6)], today) === 2);
check('streak resets when missed yesterday and today', routineStreak([mk(2, 0.6), mk(3, 0.5)], today) === 0);

// routineStreak works across DST spring-forward boundary (March 2026)
const postDst = new Date(2026, 2, 10, 0, 30);
const dstRecs = [
  { day: '2026-03-10', at: 3, pct: 0.8, totalNotes: 10 },
  { day: '2026-03-09', at: 2, pct: 0.7, totalNotes: 10 },
  { day: '2026-03-08', at: 1, pct: 0.6, totalNotes: 10 },
];
check('streak crosses DST date cleanly', routineStreak(dstRecs, postDst) === 3);

// routineTrend: this 7-day window vs previous 7-day window, ignores 0-note rows
const tr = routineTrend([
  mk(0, 0.8), mk(3, 0.9), mk(6, 0.7), // this week avg 0.80
  mk(1, 0.1, 0),                      // 0 notes: ignored
  mk(7, 0.6), mk(10, 0.8),            // last week avg 0.70
], today);
check('trend averages this week vs last week', tr.thisWeek.count === 3 && Math.abs(tr.thisWeek.avg - 0.8) < 1e-9 && tr.lastWeek.count === 2 && tr.deltaPts === 10, JSON.stringify(tr));

// routineStatsText
check('stats text empty', /No routines yet/.test(routineStatsText([], today)));
check('stats text this week only', /2-day streak.*This week: 80% \(2 runs\)\./.test(routineStatsText([mk(0, 0.9), mk(1, 0.7)], today)), routineStatsText([mk(0, 0.9), mk(1, 0.7)], today));
check('stats text up pts', /up 10 pts/.test(routineStatsText([mk(0, 0.8), mk(7, 0.7)], today)), routineStatsText([mk(0, 0.8), mk(7, 0.7)], today));
check('stats text down pts', /down 10 pts/.test(routineStatsText([mk(0, 0.7), mk(7, 0.8)], today)), routineStatsText([mk(0, 0.7), mk(7, 0.8)], today));
check('stats text steady', /steady/.test(routineStatsText([mk(0, 0.75), mk(7, 0.75)], today)), routineStatsText([mk(0, 0.75), mk(7, 0.75)], today));

console.log(fails ? `routine: ${fails} FAILED` : 'routine: passed');
process.exitCode = fails ? 1 : 0;
