#!/usr/bin/env node
// Writes the built-in Christmas carols (examples/carol-*.txt) as UltraStar charts. Public-domain tunes and words
// (first verse / chorus only). Run: node tools/make-carols.cjs  (tests/unit.mjs checks the files match this script).
//
// Notation: one string per lyric line, notes separated by spaces: <note>:<sixteenths>:<syllable>
//   note: C4 = middle C (UltraStar pitch 0), sharps as F#4, flats as Bb4; "r" = a rest (no syllable)
//   syllable: "_" stands for a space (end of a word); "~" continues the syllable before (a slurred note)
// Each line is followed by a line break; every note is one sixteenth shorter than its slot (a short breath between
// notes, so the guide tone re-sounds repeated notes), except sixteenths, which keep their full length.
'use strict';
const fs = require('fs');
const path = require('path');

const CAROLS = [
  {
    file: 'carol-silent-night.txt', title: 'Silent Night', bpm: 100, // Gruber 1818, words tr. J. F. Young 1859 (3/4)
    lines: [
      'G4:6:Si A4:2:lent_ G4:4:night,_ E4:12:~',
      'G4:6:Ho A4:2:ly_ G4:4:night,_ E4:12:~',
      'D5:8:All_ D5:4:is_ B4:12:calm,_',
      'C5:8:All_ C5:4:is_ G4:12:bright_',
      'A4:8:Round_ A4:4:yon_ C5:6:Vir B4:2:~ A4:4:gin_ G4:6:Mo A4:2:ther_ G4:4:and_ E4:12:Child,_',
      'A4:8:Ho A4:4:ly_ C5:6:In B4:2:fant_ A4:4:so_ G4:6:ten A4:2:der_ G4:4:and_ E4:12:mild,_',
      'D5:8:Sleep_ D5:4:in_ F5:6:hea D5:2:ven B4:4:ly_ C5:12:peace,_ E5:12:~',
      'C5:6:Sleep_ G4:2:in_ E4:4:hea G4:6:ven F4:2:ly_ D4:4:~ C4:12:peace._',
    ],
  },
  {
    file: 'carol-jingle-bells.txt', title: 'Jingle Bells (chorus)', bpm: 120, // J. Pierpont 1857
    lines: [
      'E4:4:Jin E4:4:gle_ E4:8:bells,_ E4:4:jin E4:4:gle_ E4:8:bells,_',
      'E4:4:Jin G4:4:gle_ C4:6:all_ D4:2:the_ E4:16:way!_',
      'F4:4:Oh_ F4:4:what_ F4:6:fun_ F4:2:it_ F4:4:is_ E4:4:to_ E4:4:ride_ E4:2:in_ E4:2:a_',
      'E4:4:one_ D4:4:horse_ D4:4:o E4:4:pen_ D4:8:sleigh,_ G4:8:hey!_',
      'E4:4:Jin E4:4:gle_ E4:8:bells,_ E4:4:jin E4:4:gle_ E4:8:bells,_',
      'E4:4:Jin G4:4:gle_ C4:6:all_ D4:2:the_ E4:16:way!_',
      'F4:4:Oh_ F4:4:what_ F4:6:fun_ F4:2:it_ F4:4:is_ E4:4:to_ E4:4:ride_ E4:2:in_ E4:2:a_',
      'G4:4:one_ G4:4:horse_ F4:4:o D4:4:pen_ C4:16:sleigh._',
    ],
  },
  {
    file: 'carol-deck-the-halls.txt', title: 'Deck the Halls', bpm: 110, // Welsh tune, words T. Oliphant 1862
    lines: [
      'G4:6:Deck_ F4:2:the_ E4:4:halls_ D4:4:with_ C4:4:boughs_ D4:4:of_ E4:4:hol C4:4:ly,_',
      'D4:2:Fa_ E4:2:la_ F4:2:la_ D4:2:la_ E4:6:la,_ D4:2:la_ C4:4:la_ B3:4:la_ C4:8:la!_',
      'G4:6:\'Tis_ F4:2:the_ E4:4:sea D4:4:son_ C4:4:to_ D4:4:be_ E4:4:jol C4:4:ly,_',
      'D4:2:Fa_ E4:2:la_ F4:2:la_ D4:2:la_ E4:6:la,_ D4:2:la_ C4:4:la_ B3:4:la_ C4:8:la!_',
      'D4:6:Don\'t_ E4:2:we_ F4:4:now_ D4:4:our_ E4:6:gay_ F4:2:ap G4:4:par D4:4:el,_',
      'E4:2:Fa_ F#4:2:la_ G4:4:la,_ A4:2:la_ B4:2:la_ C5:4:la,_ B4:4:la_ A4:4:la_ G4:8:la!_',
      'G4:6:Troll_ F4:2:the_ E4:4:an D4:4:cient_ C4:4:Yule D4:4:tide_ E4:4:car C4:4:ol,_',
      'A4:2:Fa_ A4:2:la_ A4:2:la_ A4:2:la_ G4:6:la,_ F4:2:la_ E4:4:la_ D4:4:la_ C4:8:la!_',
    ],
  },
  {
    file: 'carol-we-wish-you.txt', title: 'We Wish You a Merry Christmas', bpm: 140, // traditional English
    lines: [
      'G4:4:We_ C5:4:wish_ C5:2:you_ D5:2:a_ C5:2:mer B4:2:ry_ A4:4:Christ A4:4:mas,_',
      'A4:4:we_ D5:4:wish_ D5:2:you_ E5:2:a_ D5:2:mer C5:2:ry_ B4:4:Christ G4:4:mas,_',
      'G4:4:we_ E5:4:wish_ E5:2:you_ F5:2:a_ E5:2:mer D5:2:ry_ C5:4:Christ A4:4:mas_',
      'G4:2:and_ G4:2:a_ A4:4:hap D5:4:py_ B4:4:New_ C5:8:Year!_',
    ],
  },
];

const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function pitch(n) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(n);
  if (!m) throw new Error('bad note ' + n);
  return NAMES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (+m[3] - 4) * 12; // C4 = 0
}

function chart(c) {
  const out = [`#TITLE:${c.title}`, '#ARTIST:Traditional (public domain)', `#BPM:${c.bpm}`, '#GAP:2000', '#MELODY:yes'];
  let beat = 0;
  for (const line of c.lines) {
    for (const tok of line.split(' ')) {
      const [note, len, syl = ''] = tok.split(':');
      const slot = +len;
      if (note !== 'r') {
        const dur = slot > 1 ? slot - 1 : 1;
        out.push(`: ${beat} ${dur} ${pitch(note)} ${syl.replace(/_/g, ' ')}`);
      }
      beat += slot;
    }
    out.push(`- ${beat}`);
    beat += 2; // a breath between lines
  }
  out.pop(); // no break after the last line
  out.push('E');
  return out.join('\n') + '\n';
}

if (require.main === module) {
  const dir = path.join(__dirname, '..', 'examples');
  for (const c of CAROLS) fs.writeFileSync(path.join(dir, c.file), chart(c));
  console.log('wrote', CAROLS.map((c) => c.file).join(', '));
}
module.exports = { CAROLS, chart };
