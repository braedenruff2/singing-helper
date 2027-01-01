// Runs the benchmark, the unit tests and every browser test; a failing browser test is retried once
// (the fake mic isn't synced to the app clock, so timing-based scores can miss under load).
//   node tests/run-all.cjs            (add MAKE_NOTES=1 with tools/server.py running on 8124 for make-notes,
//                                      MELODY_REAL=1 for Live song pitch on real singers, ~5 min, needs Vocadito)
//   NO_RETRY=1 node tests/run-all.cjs   (flake hunt: a browser test that fails even once counts)
// Needs Node and the `playwright` package with Chromium (npm i playwright && npx playwright install chromium).
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const here = __dirname;
const only = process.argv.slice(2);
const run = (file, args = []) => spawnSync(process.execPath, [path.join(here, file), ...args], { stdio: 'pipe', encoding: 'utf8', env: process.env });
const results = [];
function step(name, file, retry) {
  if (only.length && !only.some((o) => name.includes(o))) return;
  let r = run(file), tries = 1;
  if (r.status !== 0 && retry && !process.env.NO_RETRY) { process.stdout.write(r.stdout + r.stderr + `(retrying ${name} once)\n`); r = run(file); tries++; }
  process.stdout.write(r.stdout + r.stderr);
  results.push({ name, ok: r.status === 0, tries });
}
step('unit', 'unit.mjs', false);
step('notes', 'notes.mjs', false); // "Make notes from this song"
step('chart-parity', 'chart-parity.mjs', false); // the page's charts and tools/make_chart.py's follow the same rules; skips without numpy
step('backup', 'backup.mjs', false); // back up / restore: contents, merge, refusals
step('news', 'news.mjs', false); // "What's new" after an update
step('practice', 'practice.mjs', false); // "Today's practice": steps, days, streaks
step('karaoke', 'karaoke.mjs', false); // the karaoke screen's logic (UltraStar read/write, scoring, lyric lines)
step('mic', 'mic.mjs', false); // when each pitch was sung, and how many go on
step('range', 'range.mjs', false); // "Find my range": held lowest/highest notes, voice type, fitting keys
step('bench', 'bench.cjs', false);
step('mic-chain', 'mic-chain.cjs', false); // synthetic wireless-mic/USB-C cable chain (60/50 Hz hum, hiss, clip, comp, drift)
step('java', 'java.cjs', false); // the phone app's plain-Java helpers
step('ship', 'ship.cjs', false); // tools/ship-signed.sh: needs BT (Android build-tools), else skipped
step('real-voice', 'real-voice.cjs', false); // real singers (Vocadito, CC BY 4.0); skips unless VOCADITO points at the data
step('real-chain', 'real-chain.cjs', false); // the same singers through hum, hiss, automatic gain, clipping; skips without the data
step('real-score', 'real-score.mjs', false); // the TV's scores and Mic delay finder on the same singers; skips without the data
step('real-room', 'real-room.mjs', false); // the TV's own sound in the mic, and the gate measured against it; skips without the data
step('real-flicker', 'real-flicker.mjs', false); // the big letter's flicker inside sung notes; skips without the data
step('melody', 'melody.mjs', false);
if (process.env.MELODY_REAL) step('melody-real', 'melody-real.mjs', false); // real singers over a synthetic band, ~5 min
// chart-maker tests (Python + numpy); skipped when Python or numpy is missing
{
  const py = ['python', 'python3', 'py'].find((c) => spawnSync(c, ['-c', 'import numpy'], { stdio: 'ignore' }).status === 0);
  if (py && (!only.length || only.some((o) => 'make_chart'.includes(o)))) {
    for (const t of ['test_make_chart.py', 'test_server.py']) {
      const r = spawnSync(py, [path.join(here, '..', 'tools', t)], { encoding: 'utf8' });
      process.stdout.write(r.stdout + r.stderr.split('\n').filter((l) => !/^127\.0\.0\.1 - -/.test(l)).join('\n'));
      results.push({ name: t.replace(/^test_|\.py$/g, ''), ok: r.status === 0, tries: 1 });
    }
  } else if (!py) console.log('(make_chart tests skipped: no Python with numpy)');
}
// "Start Singing Helper.bat" serves GitHub's newest copy (tools/update.py): needs Python and git only
{
  const py = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
  if (py && (!only.length || only.some((o) => 'update songs song_notes'.includes(o)))) {
    for (const t of ['update', 'songs', 'song_notes']) { // songs: the karaoke songs folder in tools/server.py; song_notes: its pitch bars, made in the background
      const r = spawnSync(py, [path.join(here, '..', 'tools', `test_${t}.py`)], { encoding: 'utf8' });
      process.stdout.write(r.stdout + r.stderr);
      results.push({ name: t, ok: r.status === 0, tries: 1 });
    }
  } else if (!py) console.log('(update test skipped: no Python)');
}
for (const f of fs.readdirSync(path.join(here, 'e2e')).filter((f) => f.endsWith('.cjs') && f !== 'lib.cjs').sort()) {
  if (f === 'make-notes.cjs' && !process.env.MAKE_NOTES) continue;
  if (f === 'lyrics-live.cjs' && !process.env.LIVE) continue; // needs internet
  step(f.replace('.cjs', ''), path.join('e2e', f), true);
}
console.log('\n==== summary');
for (const r of results) console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.name}${r.tries > 1 ? ' (after a retry)' : ''}`);
const bad = results.filter((r) => !r.ok).length;
console.log(bad ? `${bad} FAILED` : `all ${results.length} passed`);
process.exitCode = bad ? 1 : 0;
