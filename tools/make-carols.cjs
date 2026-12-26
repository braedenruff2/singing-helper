#!/usr/bin/env node
// Writes the built-in Christmas carols (examples/carol-*.txt) and all-year songs (examples/song-*.txt) as UltraStar charts. Public-domain tunes and words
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
    file: 'carol-silent-night.txt', title: 'Silent Night', bpm: 100, // Gruber 1818, words tr. J. F. Young 1859 (3/4); notes checked against Mutopia ftp/GruberFX/stille_nacht (CC0)
    lines: [
      'G4:6:Si A4:2:lent_ G4:4:night,_ E4:12:~',
      'G4:6:Ho A4:2:ly_ G4:4:night,_ E4:12:~',
      'D5:8:All_ D5:4:is_ B4:12:calm,_',
      'C5:8:All_ C5:4:is_ G4:12:bright_',
      'A4:8:Round_ A4:4:yon_ C5:6:Vir B4:2:~ A4:4:gin_ G4:6:Mo A4:2:ther_ G4:4:and_ E4:12:Child,_',
      'A4:8:Ho A4:4:ly_ C5:6:In B4:2:fant_ A4:4:so_ G4:6:ten A4:2:der_ G4:4:and_ E4:12:mild,_',
      'D5:8:Sleep_ D5:4:in_ F5:6:hea D5:2:ven B4:4:ly_ C5:12:peace,_ E5:12:~',
      'C5:6:Sleep_ G4:2:in_ E4:4:hea G4:6:ven F4:2:ly_ D4:4:~ C4:24:peace._',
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
  // The next two: notes and lengths copied from the Mutopia Project's public-domain (CC0) engravings
  // (ftp/HandelGF/antioch/antioch.ly, from cyberhymnal.org; ftp/WadeJF/adeste_fideles/adeste_fideles.ly, with the
  // word placement of ftp/WadeJF/adeste/adeste.ly), not written from memory.
  {
    file: 'carol-joy-to-the-world.txt', title: 'Joy to the World', bpm: 100, // tune ANTIOCH (L. Mason 1839), words I. Watts 1719 (2/4)
    lines: [
      'D5:4:Joy_ C#5:3:to_ B4:1:the_ A4:6:world!_ G4:2:the_ F#4:4:Lord_ E4:4:is_ D4:6:come!_',
      'A4:2:Let_ B4:6:earth_ B4:2:re C#5:6:ceive_ C#5:2:her_ D5:6:King;_',
      'D5:2:Let_ D5:2:ev C#5:2:ery_ B4:2:heart_ A4:2:pre A4:3:pare_ G4:1:Him_ A4:2:room,_',
      'D5:2:And_ D5:2:heav C#5:2:en_ B4:2:and_ A4:2:na A4:3:ture_ G4:1:~ F#4:2:sing,_',
      'F#4:2:And_ F#4:2:heav F#4:2:en_ F#4:2:and_ F#4:1:na G4:1:ture_ A4:6:sing,_',
      'G4:1:And_ F#4:1:~ E4:2:heav E4:2:en_ E4:2:and_ E4:1:na F#4:1:ture_ G4:6:sing,_',
      'F#4:1:And_ E4:1:~ D4:2:heav\'n,_ D5:4:and_ B4:2:heav\'n,_ A4:3:and_ G4:1:~ F#4:2:na G4:2:ture_ F#4:4:sing._ E4:4:~ D4:8:~',
    ],
  },
  {
    file: 'carol-o-come-all-ye-faithful.txt', title: 'O Come, All Ye Faithful', bpm: 88, // tune ADESTE FIDELES (J. F. Wade c. 1751), words tr. F. Oakeley 1841 (4/4)
    lines: [
      'G4:4:O_ G4:8:come,_ D4:4:all_ G4:4:ye_ A4:8:faith D4:8:ful,_',
      'B4:4:joy A4:4:ful_ B4:4:and_ C5:4:tri B4:8:um A4:4:phant,_',
      'G4:4:O_ G4:8:come_ F#4:4:ye,_ E4:4:O_ F#4:4:come_ G4:4:~ A4:4:ye_ B4:4:to_ F#4:8:Beth E4:6:~ D4:2:le D4:16:hem;_',
      'D5:8:Come_ C5:4:and_ B4:4:be C5:8:hold_ B4:8:Him,_',
      'A4:4:born_ B4:4:the_ G4:4:King_ A4:4:of_ F#4:6:an E4:2:~ D4:4:gels;_',
      'B4:4:O_ B4:4:come,_ A4:4:let_ B4:4:us_ C5:4:a B4:8:dore_ A4:4:Him,_',
      'B4:4:O_ B4:4:come,_ A4:4:let_ B4:4:us_ C5:4:a B4:8:dore_ A4:4:Him,_',
      'B4:4:O_ C5:4:come,_ B4:4:let_ A4:4:us_ G4:4:a F#4:8:dore_ G4:4:Him,_',
      'C5:4:Christ_ B4:8:the_ A4:6:~ G4:14:Lord._',
    ],
  },
  // All year round (examples/song-*.txt)
  {
    file: 'song-auld-lang-syne.txt', title: 'Auld Lang Syne', bpm: 100, // words R. Burns 1788, Scots tune (4/4), as usually sung today; outline checked against Thompson 1799 (folktunefinder 129621)
    lines: [
      'C4:4:Should_ F4:6:auld_ F4:2:ac F4:4:quain A4:4:tance_ G4:6:be_ F4:2:for G4:4:got,_',
      'A4:4:and_ F4:6:nev F4:2:er_ A4:4:brought_ C5:4:to_ D5:12:mind?_',
      'D5:4:Should_ C5:6:auld_ A4:2:ac A4:4:quain F4:4:tance_ G4:6:be_ F4:2:for G4:4:got,_',
      'A4:4:and_ F4:6:days_ D4:2:of_ D4:4:auld_ C4:4:lang_ F4:12:syne?_',
      'D5:4:For_ C5:6:auld_ A4:2:~ A4:4:lang_ F4:4:~ G4:6:syne,_ F4:2:my_ G4:4:dear,_',
      'D5:4:for_ C5:6:auld_ A4:2:~ A4:4:lang_ C5:4:~ D5:12:syne,_',
      'D5:4:we\'ll_ C5:6:take_ A4:2:a_ A4:4:cup_ F4:4:of_ G4:6:kind F4:2:ness_ G4:4:yet,_',
      'A4:4:for_ F4:6:auld_ D4:2:~ D4:4:lang_ C4:4:~ F4:12:syne._',
    ],
  },
  {
    file: 'song-amazing-grace.txt', title: 'Amazing Grace', bpm: 90, // tune NEW BRITAIN (1829), words J. Newton 1779 (3/4); notes checked against folktunefinder 112231 (hymn setting)
    lines: [
      'D4:4:A G4:8:maz B4:2:ing_ G4:2:~ B4:8:grace,_ A4:4:how_ G4:8:sweet_ E4:4:the_ D4:8:sound_',
      'D4:4:that_ G4:8:saved_ B4:2:a_ G4:2:~ B4:8:wretch_ A4:4:like_ D5:20:me!_',
      'B4:4:I_ D5:6:once_ B4:2:~ D5:2:was_ B4:2:~ G4:8:lost,_ D4:4:but_ E4:6:now_ G4:2:~ G4:2:am_ E4:2:~ D4:8:found,_',
      'D4:4:was_ G4:8:blind,_ B4:2:but_ G4:2:~ B4:8:now_ A4:4:I_ G4:12:see._',
    ],
  },
  {
    file: 'song-twinkle-twinkle.txt', title: 'Twinkle, Twinkle, Little Star', bpm: 110, // French tune (1761), words J. Taylor 1806
    lines: [
      'C4:4:Twin C4:4:kle,_ G4:4:twin G4:4:kle,_ A4:4:lit A4:4:tle_ G4:8:star,_',
      'F4:4:how_ F4:4:I_ E4:4:won E4:4:der_ D4:4:what_ D4:4:you_ C4:8:are!_',
      'G4:4:Up_ G4:4:a F4:4:bove_ F4:4:the_ E4:4:world_ E4:4:so_ D4:8:high,_',
      'G4:4:like_ G4:4:a_ F4:4:dia F4:4:mond_ E4:4:in_ E4:4:the_ D4:8:sky._',
      'C4:4:Twin C4:4:kle,_ G4:4:twin G4:4:kle,_ A4:4:lit A4:4:tle_ G4:8:star,_',
      'F4:4:how_ F4:4:I_ E4:4:won E4:4:der_ D4:4:what_ D4:4:you_ C4:8:are!_',
    ],
  },
  {
    file: 'song-happy-birthday.txt', title: 'Happy Birthday to You', bpm: 110, // tune M. & P. Hill 1893, words by 1912 (3/4); public domain
    lines: [
      'C4:3:Hap C4:1:py_ D4:4:birth C4:4:day_ F4:4:to_ E4:8:you,_',
      'C4:3:hap C4:1:py_ D4:4:birth C4:4:day_ G4:4:to_ F4:8:you,_',
      'C4:3:hap C4:1:py_ C5:4:birth A4:4:day,_ F4:4:dear_ E4:4:friend,_ D4:4:~',
      'Bb4:3:hap Bb4:1:py_ A4:4:birth F4:4:day_ G4:4:to_ F4:8:you!_',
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
