// The page ("Make notes from this song", notes.js + lyrics.js) and tools/make_chart.py put lyrics on notes and write
// charts by the same rules. This runs the same notes and lyrics through both and compares every chart line, so a fix in
// one can't miss the other (on 26 Dec 2026 make_chart.py turned out to lack all of notes.js's fixes of 23 Dec).
//   node tests/chart-parity.mjs      (needs Python with numpy; skipped without)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syllables, sungText, attachLyrics, toUltraStar } from '../notes.js';
import { parseLrc } from '../lyrics.js';
const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools');
const py = ['python', 'python3', 'py'].find((c) => spawnSync(c, ['-c', 'import numpy'], { stdio: 'ignore' }).status === 0);
if (!py) { console.log('chart-parity: skipped (no Python with numpy)'); process.exit(0); }

const words = ("singing little mother music time the love yesterday I beautiful remember together smiles don't rock'n'roll a été "
  + 'ÉTÉ Élodie naïve über yes you rhythm through strength night-time (hello) "wait," oh... 24 2nd kumain nag-aaral 我爱你 きゃっと ありがとう！ 「愛」 ラーメン ー 我love你 사랑해 〜 —').split(' ');
const texts = ['♪', '♪ la la ♪', '(Instrumental)', '[Music]', 'Hello  world', '', '...', '(Guitar Solo) hey', 'interlude', '♪ (outro) ♪', '你好'];
const run = (from, n, step, len, m = 60) => Array.from({ length: n }, (_, i) => ({ s: from + i * step, d: len, m: m + (i % 5) }));
const cases = {
  'plain lines': [run(1000, 8, 400, 300), '[00:01.00]hello world\n[00:03.00]\n[00:03.40]again and again'],
  'pickup before the line, after a mark line': [[...run(9000, 1, 1, 300), ...run(11700, 6, 300, 250)], '[00:08.90]♪\n[00:12.00]hi there my friend'],
  'legato into the next line': [run(1000, 12, 300, 300), '[00:01.00]one two three\n[00:02.00]four five six\n[00:03.10]se-ven'],
  'more syllables than notes': [run(1000, 3, 500, 400), '[00:01.00]so many beautiful words in here'],
  'syllables shared unevenly': [run(1000, 4, 500, 400), '[00:01.00]one two three four five six'],
  'CJK': [run(1000, 9, 300, 200), '[00:01.00]我爱你\n[00:02.00]きゃっと「愛」'],
  'offset, hundredths with a colon, short stamps, repeated chorus': [run(500, 30, 400, 300), '[offset:+500]\n[00:01:50]first line\n[0:04][00:09.00]la la chorus\n[00:06.123]then'],
  'offset past the start': [run(0, 10, 400, 300), '[offset:3000]\n[00:01.00]gone\n[00:02.00]showing\n[00:05.00]next one'],
  'word times': [run(1000, 8, 400, 300), '[00:01.00]<00:01.00>Hello <00:01.50>big <00:02.00>world\r\n[00:03.00] <00:03.00> bye'],
  'negative-free breaks, touching notes of one beat': [[{ s: 0, d: 5, m: 60 }, { s: 10, d: 10, m: 62 }, { s: 20, d: 400, m: 64 }], '[00:00.01]a\n[00:00.17]b c'],
  'no lyrics': [run(1000, 3, 500, 400), ''],
};
const input = { words, texts, cases: Object.entries(cases).map(([name, [notes, lrc]]) => ({ name, notes: notes.map((n) => [n.s, n.d, n.m]), lrc })), artist: 'A: b\nc', title: '#1 "Song"' };
const code = `
import sys, json, os, tempfile
sys.path.insert(0, sys.argv[1]); sys.stdin.reconfigure(encoding='utf-8'); sys.stdout.reconfigure(encoding='utf-8')
import make_chart as mc
j = json.load(sys.stdin); out = {'words': [mc.syllables(w) for w in j['words']], 'texts': [mc.sung_text(t) for t in j['texts']], 'cases': []}
p = os.path.join(tempfile.mkdtemp(), 'c.txt')
for c in j['cases']:
    n = [tuple(x) for x in c['notes']]; t, s = mc.attach_lyrics(n, mc.parse_lrc(c['lrc']))
    mc.write_ultrastar(p, n, t, s, j['artist'], j['title']); out['cases'].append(open(p, encoding='utf-8').read())
os.remove(p); os.rmdir(os.path.dirname(p)); json.dump(out, sys.stdout)
`;
const r = spawnSync(py, ['-c', code, TOOLS], { input: JSON.stringify(input), encoding: 'utf8' });
if (r.status !== 0) { console.log('FAIL make_chart.py ran\n' + r.stderr); process.exit(1); }
const got = JSON.parse(r.stdout);
let fails = 0;
const check = (l, ok, d = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}${ok || !d ? '' : '  (' + d + ')'}`); if (!ok) fails++; };
const diff = words.filter((w, i) => JSON.stringify(syllables(w)) !== JSON.stringify(got.words[i]));
check(`syllables: ${words.length} words split the same`, !diff.length, diff.map((w) => `${w}: page ${syllables(w).join('|')}, tool ${got.words[words.indexOf(w)].join('|')}`).join('; '));
const td = texts.filter((t, i) => sungText(t) !== got.texts[i]);
check('music marks and words told apart the same', !td.length, td.join(' / '));
const body = (s) => s.split('\n').filter((l) => !l.startsWith('#COMMENT')).join('\n');
input.cases.forEach((c, i) => {
  const notes = c.notes.map(([s, d, m]) => ({ s, d, m })), { texts: tx, lineStarts } = attachLyrics(notes, parseLrc(c.lrc));
  const a = body(toUltraStar(notes, tx, lineStarts, input.artist, input.title)).split('\n'), b = body(got.cases[i]).split('\n');
  const k = a.findIndex((l, j) => l !== b[j]);
  check(`same chart: ${c.name}`, a.length === b.length && k < 0, k < 0 ? `${a.length} lines, ${b.length}` : `line ${k + 1}: page "${a[k]}", tool "${b[k]}"`);
});
console.log(fails ? `chart-parity: ${fails} FAILED` : 'chart-parity: passed');
process.exitCode = fails ? 1 : 0;
