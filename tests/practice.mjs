// "Today's practice": the steps of a day, what counts as a day, streaks and week-to-week (practice.js), and its days in
// the backup (backup.js).   node tests/practice.mjs
import fs from 'node:fs';
import { steps, dayKey, dayOf, dayResult, readDays, addDays, streak, weekChange, slideChart, SONGS } from '../practice.js';
import { parseUltraStar } from '../lyrics.js';
import { makeBackup, readBackup, restoreBackup } from '../backup.js';
let fails = 0;
const check = (l, ok, d) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}${d !== undefined ? '  (' + d + ')' : ''}`); if (!ok) fails++; };
const add = (day, n) => new Date((dayOf(day) + n) * 864e5).toISOString().slice(0, 10);
const D = '2026-12-30';

const week = Array.from({ length: 8 }, (_, i) => steps(add(D, i)));
check('every step has a file that exists, or its own chart', week.flat().every((s) => s.text || fs.existsSync(new URL('../' + s.file, import.meta.url))));
check('offline copy has every step and this file', (() => { const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'); return week.flat().every((s) => s.text || sw.includes(`'${s.file}'`)) && sw.includes("'practice.js'"); })());
check('the phone app gets this file', /WEB=.*\bpractice\.js\b/.test(fs.readFileSync(new URL('../tools/build-apk.sh', import.meta.url), 'utf8')));
check('the song changes every day, all of them in turn', new Set(week.slice(0, SONGS.length).map((s) => s[5].file)).size === SONGS.length);
check('one-note and two-note matching take turns', week[0][4].file !== week[1][4].file && week[0][4].file === week[2][4].file);
check('his own calendar day, not UTC', dayKey(new Date(2026, 0, 5, 23, 59)) === '2026-01-05' && dayKey(new Date(2026, 0, 5, 0, 1)) === '2026-01-05');
for (const [lo, hi] of [[45, 69], [40, 47], [60, 84], [57, 62], [30, 90]]) {
  const c = parseUltraStar(slideChart({ lo, hi })), m = c.notes.map((n) => n.midi), jump = Math.max(...m.slice(1).map((x, i) => Math.abs(x - m[i])));
  check(`range slide for ${lo}-${hi}: inside it, up and down by semitones, an octave at most`, Math.min(...m) >= lo && Math.max(...m) <= hi && jump <= 1 && Math.max(...m) - Math.min(...m) <= 12 && m[0] === m[m.length - 1] && m.length > 5, `${Math.min(...m)}-${Math.max(...m)}, ${m.length} notes`);
}
check('range slide without a measured range: C3 to C4', (() => { const m = parseUltraStar(slideChart(null)).notes.map((n) => n.midi); return Math.min(...m) === 48 && Math.max(...m) === 60; })());

const r = (pct, notes = 20) => ({ pct, notes });
check('a day: the average of what was sung', JSON.stringify(dayResult(D, [r(1), r(0.5), r(0.6), r(0.7), null, r(0.7)])) === JSON.stringify({ day: D, pct: 0.7, sung: 5, of: 6 }));
check('half or less sung is not a day', dayResult(D, [r(1), r(1), r(1), null, null, null]) === null && dayResult(D, [r(1), r(1), r(1), r(1, 2), null, null]) === null);

const run = (...ds) => ds.map((n) => ({ day: add(D, n), pct: 0.5, sung: 6, of: 6 }));
check('streak: today and the days before', streak(run(0, -1, -2, -4), D) === 3);
check('streak: not lost before today is done', streak(run(-1, -2), D) === 2);
check('streak: a missed day ends it', streak(run(-2, -3), D) === 0 && streak([], D) === 0);
check('streak: over new year and a clock change', streak(run(...Array.from({ length: 300 }, (_, i) => -i)), D) === 300);
const d = [...run(-8, -9, -10).map((x) => ({ ...x, pct: 0.6 })), ...run(0, -1, -2).map((x) => ({ ...x, pct: 0.72 }))];
check('week to week in points; nothing with too few days', weekChange(d, D) === 12 && weekChange(d.slice(1), D) === null);
check('the same day twice keeps the better one', JSON.stringify(addDays(run(0), [{ day: D, pct: 0.9, sung: 6, of: 6 }]).map((x) => x.pct)) === '[0.9]' && addDays([{ day: D, pct: 0.9 }], run(0))[0].pct === 0.9);
check('damaged storage is an empty list, bad days are left out', readDays('{oops').length === 0 && readDays('{"a":1}').length === 0
  && readDays(JSON.stringify([{ day: '2026-02-31', pct: 0.5 }, { day: 'x', pct: 1 }, { day: D, pct: 'a' }, { day: D, pct: 4 }, null, { day: D, pct: 0.5 }])).length === 1);
check('at most 400 days kept, the newest', (() => { const l = addDays([], run(...Array.from({ length: 450 }, (_, i) => -i))); return l.length === 400 && l[399].day === D; })());

const store = (o) => { const m = new Map(Object.entries(o)); return { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const file = readBackup(makeBackup(store({ daily: JSON.stringify(run(-1, -2)) })).text);
const here = store({ daily: JSON.stringify(run(0)) });
restoreBackup(here, file);
check('a restored backup adds its practice days to the ones here', streak(readDays(here.getItem('daily')), D) === 3, here.getItem('daily'));
check('steps handles pre-1970 and invalid dates without throwing', steps('1969-12-31').length === 6 && Boolean(steps('1969-12-31')[5].file) && Boolean(steps('bad')[5].file));
console.log(fails ? `practice: ${fails} FAILED` : 'practice: passed');
process.exitCode = fails ? 1 : 0;
