// Unit tests for range.js ("Find my range"). Node only.
//   node tests/range.mjs
import { RangeFinder, voiceType, exerciseKey, songKeyFit, loadRange, noteName, HOLD_MS } from '../range.js';

let fails = 0;
const check = (label, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? '  (' + detail + ')' : ''}`); if (!ok) fails++; };
// frames every 10 ms; parts: [durMs, fromMidi, toMidi] (a glide when they differ), null midi = silence
function feed(rf, parts, vib = 0.3) {
  let t = 0;
  for (const [d, a, b] of parts) {
    for (let i = 0; i < d / 10; i++, t += 10) {
      if (a == null) { rf.add(t, null); continue; }
      rf.add(t, a + (b - a) * (i / (d / 10)) + vib * Math.sin(t / 30));
    }
  }
  return rf;
}

{
  // held low G2 (43), siren up, held E4 (64), a quick crack up to A5 and back, silence
  const rf = feed(new RangeFinder(), [[600, 43, 43], [2000, 43, 64], [700, 64, 64], [60, 81, 81], [200, 64, 64], [300, null]]);
  const r = rf.result();
  check('held lowest and highest notes found (G2-E4)', r && r.lo === 43 && r.hi === 64, JSON.stringify(r));
  check('a 60 ms crack to A5 is not the top', r && r.hi < 70);
  check('names', noteName(43) === 'G2' && noteName(64) === 'E4' && noteName(60) === 'C4');
}
{
  // a glide alone (never held): nothing kept but its held ends
  const rf = feed(new RangeFinder(), [[3000, 45, 70]], 0);
  check('a continuous slide with no held note gives no range', rf.result() === null, JSON.stringify([rf.lo, rf.hi]));
}
{
  // gaps break a held note: 200 ms + 200 ms with a breath in between is not a 350 ms hold
  const rf = feed(new RangeFinder(), [[600, 50, 50], [200, 40, 40], [100, null], [200, 40, 40], [600, 60, 60]]);
  const r = rf.result();
  check('two short bits around a breath are not a held note', r && r.lo === 50 && r.hi === 60, JSON.stringify(r));
  check('HOLD_MS is about a third of a second', HOLD_MS >= 250 && HOLD_MS <= 500);
}
{
  const rf = feed(new RangeFinder(), [[600, 60, 60], [600, 62, 62]]);
  check('2 semitones is not a range yet', rf.result() === null);
}
check('voice types', voiceType({ lo: 45, hi: 67 }) === 'baritone' && voiceType({ lo: 40, hi: 62 }) === 'bass' && voiceType({ lo: 60, hi: 84 }) === 'soprano' && voiceType({ lo: 49, hi: 71 }) === 'tenor',
  [voiceType({ lo: 45, hi: 67 }), voiceType({ lo: 40, hi: 62 }), voiceType({ lo: 60, hi: 84 }), voiceType({ lo: 49, hi: 71 })].join());
check('no range: no type', voiceType(null) === null);

{
  const scale = [48, 50, 52, 53, 55, 57, 59, 60]; // C3-C4, as the warm-up
  check('baritone G2-E4: the C3 scale already fits, no shift', exerciseKey(scale, { lo: 43, hi: 64 }) === 0, exerciseKey(scale, { lo: 43, hi: 64 }));
  const sop = exerciseKey(scale, { lo: 60, hi: 84 });
  check('soprano C4-C6: moved up into her range', sop >= 12 && scale.every((m) => m + sop >= 60 && m + sop <= 84), sop);
  const bass = exerciseKey(scale, { lo: 38, hi: 57 });
  check('low bass D2-A3: moved down so the top fits', scale.every((m) => m + bass <= 57 && m + bass >= 38), bass);
  check('narrow range: the most notes fit', (() => { const k = exerciseKey(scale, { lo: 50, hi: 56 }); return k <= 0 && k >= -4; })(), exerciseKey(scale, { lo: 50, hi: 56 }));
  check('no range: key 0', exerciseKey(scale, null) === 0);
}
{
  // a song spanning G4-G5, a singer with A2-D4: in no octave does it fit as written -> another key suggested, and it fits
  const song = [67, 69, 71, 72, 74, 76, 77, 79, 72, 74];
  const f = songKeyFit(song, { lo: 45, hi: 62 });
  check('a song that never fits as written: a key suggested and it fits', f && f.at0 >= 0.1 && f.suggest != null && f.bestShare === 0
    && song.every((m) => [-24, -12, 0].some((o) => song.every((x) => x + f.suggest + o >= 45 && x + f.suggest + o <= 62))), JSON.stringify(f));
  const ok = songKeyFit([55, 57, 59, 60, 62], { lo: 43, hi: 64 });
  check('a song that fits: nothing suggested', ok && ok.suggest === null && ok.at0 === 0, JSON.stringify(ok));
  const octave = songKeyFit([67, 69, 71, 72], { lo: 43, hi: 64 });
  check('one octave down fits (any octave): nothing suggested', octave.suggest === null && octave.at0 === 0, JSON.stringify(octave));
  check('no notes / no range: null', songKeyFit([], { lo: 43, hi: 64 }) === null && songKeyFit(song, null) === null);
}
check('saved range read back', JSON.stringify(loadRange('{"lo":43,"hi":64,"at":1}')) === '{"lo":43,"hi":64}');
check('damaged saved range ignored', loadRange('{"lo":"x"}') === null && loadRange('nope') === null && loadRange(null) === null && loadRange('{"lo":60,"hi":61}') === null);
{
  const rf = new RangeFinder();
  for (let t = 5000; t <= 5600; t += 50) rf.add(t, 60);
  for (let t = 0; t <= 600; t += 50) rf.add(t, 48);
  const res = rf.result();
  check('RangeFinder recovers after backwards clock reset', res && res.lo === 48 && res.hi === 60, JSON.stringify(res));
}

console.log(fails ? `${fails} FAILED` : 'range: passed');
process.exitCode = fails ? 1 : 0;
