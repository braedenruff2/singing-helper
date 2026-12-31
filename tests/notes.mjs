// Unit tests for notes.js ("Make notes from this song": song pitch frames -> UltraStar chart). Node only.
//   node tests/notes.mjs
import { framesToNotes, syllables, attachLyrics, keepSung, chartFromFrames, STEP_MS, sungText, singingWindows, sungAt } from '../notes.js';
import { parseLrc } from '../lyrics.js';
import { parseUltraStar } from '../lyrics.js';

let fails = 0;
const check = (label, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? '  (' + detail + ')' : ''}`); if (!ok) fails++; };
// a sung line: [startMs, durMs, midi] -> 20 ms frames, with vibrato (+-0.3 semitone) and a little noise
const sing = (parts, vib = 0.3) => parts.flatMap(([s, d, m]) => Array.from({ length: Math.round(d / STEP_MS) }, (_, i) => [s + i * STEP_MS, m + vib * Math.sin(i / 2.5)]));

{
  const n = framesToNotes(sing([[1000, 400, 60], [1400, 300, 62], [1900, 500, 64]]));
  check('three notes: pitches and starts (vibrato doesn\'t split them)', n.length === 3 && n.map((x) => x.m).join() === '60,62,64' && n[0].s === 1000 && n[1].s === 1400 && n[2].s === 1900, JSON.stringify(n));
  check('lengths close to what was sung', Math.abs(n[0].d - 400) <= 40 && Math.abs(n[2].d - 500) <= 40, n.map((x) => x.d).join());
}
{
  const blip = framesToNotes(sing([[0, 60, 70], [1000, 300, 60]]));
  check('a 60 ms blip is dropped', blip.length === 1 && blip[0].m === 60, JSON.stringify(blip));
  const cons = framesToNotes(sing([[0, 300, 60], [340, 300, 60]], 0));
  check('same pitch across a consonant gap: one note', cons.length === 1 && cons[0].d >= 600, JSON.stringify(cons));
  const shuffled = sing([[0, 300, 60], [300, 300, 65]]).reverse();
  check('frames in any order (a seek back fills in later)', framesToNotes(shuffled).map((x) => x.m).join() === '60,65');
  check('nothing heard: no notes', framesToNotes([]).length === 0 && framesToNotes([[0, NaN]]).length === 0);
}
check('syllables like make_chart.py', [['singing', 'sing|ing'], ['little', 'lit|tle'], ['mother', 'mo|ther'], ['music', 'mu|sic'], ['time', 'time'], ['the', 'the'], ['love', 'love']]
  .every(([w, want]) => syllables(w).join('|') === want), ['singing', 'little', 'mother', 'music', 'time'].map((w) => syllables(w).join('|')).join(' '));
{
  const notes = [{ s: 1000, d: 200, m: 60 }, { s: 1250, d: 200, m: 62 }, { s: 1500, d: 400, m: 64 }, { s: 5000, d: 300, m: 60 }];
  const { texts, lineStarts } = attachLyrics(notes, [{ t: 950, text: 'hello there' }, { t: 4900, text: 'singing little songs' }]);
  check('lyrics: syllables onto notes, a line start per line', texts.slice(0, 3).join('|') === 'hel|lo |there ' && lineStarts.join() === '0,3', texts.join('|'));
  check('more syllables than notes: shared out', texts[3] === 'singing little songs ', texts[3]);
  const kept = keepSung([{ s: 500, d: 200, m: 50 }, ...notes, { s: 20000, d: 300, m: 40 }], [{ t: 950, text: 'hello there' }, { t: 4900, text: 'singing', end: 6000 }]);
  check('with lyrics, notes far from any sung line (the band) are left out', kept.length === 4 && kept[0].s === 1000, kept.map((x) => x.s).join());
}
{
  const frames = sing([[1000, 400, 60], [1400, 300, 62], [1900, 500, 64], [2600, 300, 65], [3000, 300, 67], [3400, 300, 65], [3800, 300, 64], [4200, 600, 62], [5000, 400, 60]]);
  const r = chartFromFrames(frames, { lines: [{ t: 950, text: 'twinkle twinkle little star' }, { t: 4100, text: 'how I wonder' }], artist: 'Me', title: 'Test: song' });
  const c = parseUltraStar(r.text);
  check('a chart the app reads: notes, lyrics, title', r.notes === 9 && r.lyrics && c.notes.length === 9 && c.title === 'Test  song' && c.lines.length === 2, r.text.split('\n').slice(0, 8).join(' / '));
  check('the chart\'s notes keep the song\'s timing and pitch', Math.abs(c.notes[0].t - 1000) <= 20 && c.notes[0].midi === 60 && Math.abs(c.notes[8].t - 5000) <= 20, JSON.stringify(c.notes[0]));
  check('too little heard (under 8 notes): no chart', chartFromFrames(sing([[0, 300, 60]])).text === null);
  const noLyr = chartFromFrames(frames, {});
  check('no synced lyrics: notes only', noLyr.text && !noLyr.lyrics && parseUltraStar(noLyr.text).notes.length === 9);
}
// ---- the faster splitRun gives the same notes as the old sort-every-frame one; a 4-minute drone is quick
{
  const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const oldSplit = (run, th = 0.7, hold = 3) => { // the version before 27 Nov, kept here as the reference
    const out = []; let start = 0;
    for (let k = 0; k < run.length; k++) {
      if (k - start < hold || k + hold > run.length) continue;
      const cur = med(run.slice(start, k + 1).map((x) => x[1]));
      if (run.slice(k, k + hold).every((x) => Math.abs(x[1] - cur) > th)) { out.push([run[start][0], run[k][0], Math.round(med(run.slice(start, k).map((x) => x[1])))]); start = k; }
    }
    out.push([run[start][0], run[run.length - 1][0] + STEP_MS, Math.round(med(run.slice(start).map((x) => x[1])))]);
    return out;
  };
  const oldNotes = (frames, minMs = 100, gapMs = 40, mergeGapMs = 60) => {
    const f = frames.filter((x) => isFinite(x[0]) && isFinite(x[1])).sort((a, b) => a[0] - b[0]);
    const runs = []; for (const x of f) { const r = runs[runs.length - 1]; if (r && x[0] - r[r.length - 1][0] <= gapMs) r.push(x); else runs.push([x]); }
    const notes = []; for (const r of runs) for (const [s0, e, m] of oldSplit(r)) if (e - s0 >= minMs) notes.push({ s: s0, d: e - s0, m });
    const merged = []; for (const n of notes) { const q = merged[merged.length - 1]; if (q && q.m === n.m && n.s - (q.s + q.d) <= mergeGapMs) q.d = n.s + n.d - q.s; else merged.push({ ...n }); }
    return merged;
  };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let same = 0;
  for (let trial = 0; trial < 40; trial++) {
    const parts = []; let t = 0;
    for (let i = 0; i < 25; i++) { const d = 60 + Math.round(rnd() * 600 / 20) * 20; parts.push([t, d, 50 + Math.floor(rnd() * 20)]); t += d + (rnd() < 0.3 ? 20 * Math.floor(rnd() * 6) : 0); }
    const fr = sing(parts, rnd() * 0.6).map(([ms, m]) => [ms, m + (rnd() - 0.5) * 0.4]);
    if (JSON.stringify(framesToNotes(fr)) === JSON.stringify(oldNotes(fr))) same++;
  }
  check('faster note splitting: same notes as before on 40 random sung lines', same === 40, same + '/40');
  const drone = []; for (let t = 0; t < 240000; t += 20) drone.push([t, 57 + 0.3 * Math.sin(t / 90)]);
  const t0 = Date.now(), dn = framesToNotes(drone), ms = Date.now() - t0;
  check('a 4-minute held drone: one note, well under a second', dn.length === 1 && ms < 1000, ms + ' ms');
}
// ---- music marks in synced lyrics aren't sung words
{
  check('sungText: music marks and (Instrumental) are not words', sungText('♪') === '' && sungText(' ♪ ♪ ') === '' && sungText('(Instrumental)') === '' && sungText('[Music]') === '' && sungText('🎵') === '');
  check('sungText: real words stay (marks around them dropped)', sungText('♪ Hello there ♪') === 'Hello there' && sungText('Sing (yeah)') === 'Sing (yeah)' && sungText('99 Luftballons') === '99 Luftballons');
  const notes = [{ s: 1000, d: 300, m: 60 }, { s: 6000, d: 300, m: 62 }, { s: 6500, d: 300, m: 64 }];
  const lines = [{ t: 900, text: 'la la' }, { t: 5000, text: '♪' }, { t: 9000, text: '' }];
  check('keepSung: notes in a "♪" stretch are the band, dropped', JSON.stringify(keepSung(notes, lines).map((n) => n.s)) === '[1000]', JSON.stringify(keepSung(notes, lines)));
  const at = attachLyrics(notes, lines);
  check('attachLyrics: no "♪" syllable on a note', at.texts.every((x) => !/♪/.test(x)) && at.lineStarts.length === 1, JSON.stringify(at));
}
{
  // Live song pitch voicing from the lyrics: a line, then a 20 s guitar solo, "♪", "(Instrumental)", a word-timed line
  const lines = [{ t: 1000, end: 5000, text: 'Hello there' }, { t: 5000, end: 30000, text: 'And again' }, { t: 30000, end: 40000, text: '♪' },
    { t: 40000, end: 43000, text: '(Instrumental)' }, { t: 43000, end: 48000, text: 'Last line', words: [{ t: 43000, text: 'Last ' }, { t: 44000, text: 'line' }] }];
  const w = singingWindows(lines);
  check('sung from 0.3 s before a line', sungAt(w, 800) && !sungAt(w, 600), JSON.stringify(w));
  check('the next line straight after: still sung', sungAt(w, 5100) && sungAt(w, 8500));
  check('the long instrumental after a line: not sung (from ~4 s into a short line)', !sungAt(w, 10000) && !sungAt(w, 25000));
  check('"♪" and "(Instrumental)" lines: not sung', !sungAt(w, 35000) && !sungAt(w, 41000));
  check('word-timed line: sung until 1.5 s after its last word', sungAt(w, 45400) && !sungAt(w, 46000));
  const long = singingWindows([{ t: 0, end: 20000, text: 'A very long line that is sung slowly over many many seconds' }]);
  check('a long line gets time for its letters (~250 ms each)', sungAt(long, 11000), JSON.stringify(long));
  // review14: chart lines carry each word's end; a held "~" note (text '') at the end of a line is still sung
  const chart = singingWindows([{ t: 0, text: 'love', words: [{ t: 0, end: 1000, text: 'love' }, { t: 1000, end: 4000, text: '' }] }, { t: 10000, text: '', words: [{ t: 10000, end: 13000, text: '' }] }]);
  check('chart: a long held note at the end of a line stays sung to its end', sungAt(chart, 3800) && sungAt(chart, 4250) && !sungAt(chart, 4600), JSON.stringify(chart));
  check('chart: a line of held notes only (auto-made charts) is sung', sungAt(chart, 12000) && !sungAt(chart, 8000), JSON.stringify(chart));
  check('no lyrics: no windows', singingWindows(null).length === 0 && singingWindows([{ t: 0, text: '♪' }]).length === 0);
  const lrc = parseLrc('[00:01.00]First line\n[00:20.00]Second line\n');
  const wl = singingWindows(lrc);
  // review15: keepSung keeps notes during held-only chart lines, and handles unsorted lines
  const chartLines = [{ t: 1000, text: 'start', words: [{ t: 1000, end: 2000, text: 'start' }] }, { t: 5000, text: '', words: [{ t: 5000, end: 8000, text: '' }] }];
  const k = keepSung([{ s: 1200, d: 200, m: 60 }, { s: 6000, d: 500, m: 62 }, { s: 15000, d: 200, m: 50 }], chartLines);
  check('keepSung: notes during held-only lines are kept', k.length === 2 && k[1].s === 6000, JSON.stringify(k));
  const unsorted = [{ t: 9000, text: 'second' }, { t: 1000, text: 'first' }];
  const ku = keepSung([{ s: 1200, d: 200, m: 60 }, { s: 6000, d: 200, m: 50 }, { s: 9200, d: 200, m: 62 }], unsorted);
  check('keepSung: unsorted lines do not keep notes in the gap', ku.length === 2 && ku[0].s === 1200 && ku[1].s === 9200, JSON.stringify(ku));
  // a slow LRCLIB line ("Silent night" sung over ~6 s): its later notes are the singer, not the band (singingWindows'
  // 250 ms-a-letter guess cut it at 4.2 s); a long instrumental after a short line is still dropped
  const slow = keepSung([{ s: 0, d: 900, m: 64 }, { s: 1500, d: 900, m: 66 }, { s: 5000, d: 1200, m: 64 }, { s: 6200, d: 600, m: 61 }, { s: 12000, d: 300, m: 40 }, { s: 20000, d: 300, m: 64 }],
    parseLrc('[00:00.00]Silent night\n[00:20.00]Holy night\n'));
  check('keepSung: a slow line keeps its later notes, the gap after it is dropped', JSON.stringify(slow.map((n) => n.s)) === '[0,1500,5000,6200,20000]', JSON.stringify(slow.map((n) => n.s)));
  const heldLong = keepSung([{ s: 0, d: 300, m: 60 }, { s: 6000, d: 2000, m: 62 }], [{ t: 0, text: 'oh', words: [{ t: 0, end: 300, text: 'oh' }, { t: 300, end: 8000, text: '' }] }, { t: 10000, text: 'next' }]);
  check('keepSung: a chart line held past 4 s keeps its held notes', heldLong.length === 2, JSON.stringify(heldLong));
}
{ // review16 (chart maker)
  // a pickup note 300 ms before a line's time belongs to that line, not to the line before the instrumental
  const lrc = parseLrc('[00:01.00]one two three four\n[00:06.00]♪\n[00:36.00]five six seven eight\n');
  const fr = sing([[1000, 400, 60], [1500, 400, 62], [2000, 400, 64], [2500, 400, 65], [35700, 250, 67], [36000, 400, 65], [36500, 400, 64], [37000, 400, 62], [37500, 400, 60]], 0);
  const r = chartFromFrames(fr, { lines: lrc, artist: 'A', title: 'T' });
  const back = parseUltraStar(r.text);
  const l1 = back && back.lines[0], l2 = back && back.lines[1];
  check('chart: a pickup note just before a line starts that line', l1 && l2 && l1.words.length === 4 && Math.abs(l2.t - 35700) < 30, r.text && r.text.split('\n').slice(5, 12).join(' | '));
  const win = back ? singingWindows(back.lines) : [];
  check('chart: the instrumental after line 1 is not sung in the made chart', win.length && !sungAt(win, 20000), JSON.stringify(win));
  // legato into the next line: the break goes after the previous note ends, never inside it
  const lrc2 = parseLrc('[00:00.50]la la\n[00:02.00]do re\n');
  const fr2 = sing([[500, 500, 60], [1000, 1000, 62], [2000, 500, 64], [2500, 500, 65], [3000, 300, 64], [3300, 300, 62], [3600, 300, 60], [3900, 300, 62]], 0);
  const t2 = chartFromFrames(fr2, { lines: lrc2 }).text || '';
  const rows = t2.split('\n'), bi = rows.findIndex((x) => x.startsWith('- '));
  const prev = bi > 0 ? rows[bi - 1].split(' ') : [], brk = bi > 0 ? +rows[bi].split(' ')[1] : NaN;
  check('chart: line break not inside the previous note', bi > 0 && brk >= +prev[1] + +prev[2], rows.slice(Math.max(0, bi - 1), bi + 2).join(' | '));
  // Chinese / Japanese lines: one character per note; capital accented vowels split
  check('syllables: CJK one per character', JSON.stringify(syllables('我爱你')) === '["我","爱","你"]' && JSON.stringify(syllables('きょうも')) === '["きょ","う","も"]', JSON.stringify([syllables('我爱你'), syllables('きょうも')]));
  // review of this run: mixed CJK + Latin, brackets; a fast song's last syllable stays on its line
  check('syllables: mixed CJK and Latin, brackets', JSON.stringify(syllables('我love你')) === '["我","love","你"]' && JSON.stringify(syllables('「こんにちは」')) === '["「こ","ん","に","ち","は」"]' && JSON.stringify(syllables('我爱你baby')) === '["我","爱","你","ba","by"]', JSON.stringify([syllables('我love你'), syllables('「こんにちは」'), syllables('我爱你baby')]));
  const fast = attachLyrics([{ s: 0, d: 280, m: 60 }, { s: 300, d: 280, m: 62 }, { s: 600, d: 280, m: 64 }, { s: 900, d: 280, m: 65 }, { s: 1200, d: 280, m: 64 }, { s: 1500, d: 280, m: 62 }],
    [{ t: 0, text: 'one two three four' }, { t: 1200, text: 'five six' }]);
  check('attachLyrics: legato last syllable 300 ms before the next line stays on its line', JSON.stringify(fast.lineStarts) === '[0,4]' && fast.texts[3].trim() === 'four', JSON.stringify(fast));
  check('syllables: capital accented vowels', syllables('ÉTÉ').length === 2, JSON.stringify(syllables('ÉTÉ')));
  // unsorted lyrics and a same-timestamp instrumental marker must not starve the sung line
  const dup = attachLyrics([{ s: 1000, d: 300, m: 60 }, { s: 1400, d: 300, m: 62 }],
    [{ t: 5000, text: 'later' }, { t: 950, text: 'hi there' }, { t: 950, text: '♪' }]);
  check('attachLyrics: unsorted lines and same-timestamp marker still attach lyrics', dup.texts[0].trim() === 'hi' && dup.texts[1].trim() === 'there' && dup.lineStarts.join() === '0', JSON.stringify(dup));
  const two = attachLyrics([1000, 1400, 1800, 2200].map((s) => ({ s, d: 300, m: 60 })), [{ t: 950, text: 'one two three four' }, { t: 950, text: 'uno dos' }]);
  check('attachLyrics: two sung lines at one moment: the first, not a mix', two.texts.map((x) => x.trim()).join() === 'one,two,three,four' && two.lineStarts.join() === '0', JSON.stringify(two));
  // malformed word with non-finite t must not stretch keepSung's window
  const badHeld = keepSung([{ s: 1000, d: 300, m: 60 }, { s: 12000, d: 300, m: 62 }],
    [{ t: 1000, text: '', end: 20000, words: [{ t: 1000, end: 2000, text: '' }, { t: NaN, end: 18000, text: '' }] }]);
  check('keepSung: malformed held word with NaN t does not stretch window', badHeld.length === 1 && badHeld[0].s === 1000, JSON.stringify(badHeld));
}
console.log(fails ? `notes: ${fails} FAILED` : 'notes: passed');
process.exit(fails ? 1 : 0);
