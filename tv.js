// Karaoke on the living-room TV (tv.html): a laptop plugged into the TV shows this page full screen. It plays the song and
// shows the lyrics, big, with a wipe; with pitch bars on, the song's notes scroll past and the singer's pitch is drawn over
// them and scored. The mic is the laptop's own (mic.js), so nothing travels over Wi-Fi. Only one singer: a karaoke
// receiver mixes every mic into one signal, so for duets or groups turn pitch bars off and just sing.
// Songs: songs/index.json (tools/server.py makes it from his songs folder: [{"txt": "songs/x.txt", "audio": "songs/x.mp3"}],
// or only "audio", with its words from "lrc" or looked up by the file's name;
// "audio" defaults to the chart's #MP3 next to it), then the built-in songs and carols (karaoke.js builtinSongs: no audio, their
// melody is played) and three warm-ups from examples/ (no audio; they run on a clock). And whatever Spotify is playing
// ("Sing with Spotify"): its words from LRCLIB, and bars and a score when the practice page has a chart for it.
import { parseUltraStar, Scorer, LEVELS, foldTo, foldNear, hzToMidi, rating, lyricView, duetLines, estimateLag, shiftChart, nextOffset, OFFSET_MAX, builtinSongs, isCarol, songFromFile, songMatch, cleanName, readSingers, singerAfter, readRuns, ranking, SINGERS_MAX } from './karaoke.js';
import { decodeText, fetchSyncedLyrics, lineWords, parseLrc } from './lyrics.js';
import * as sp from './spotify.js';
import { LocalMic } from './mic.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('tv_' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem('tv_' + k, JSON.stringify(v)); } catch (_) { /* storage off: keep going */ } },
};
const boolOr = (v, d) => (typeof v === 'boolean' ? v : d);
const levelOr = (v) => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(LEVELS, v) ? v : 'normal');
const lagOr = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 500 ? v : 120);
const offsOr = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, v)) : 0);
const bestOf = (k) => { const v = store.get(k, null); return Number.isInteger(v) && v >= 0 && v <= 10000 ? v : null; };
const WARMUPS = ['examples/warmup-scale.txt', 'examples/arpeggios.txt', 'examples/sustain.txt'];
const LAGS = [0, 40, 80, 120, 160, 200, 250, 300, 400, 500];
const HEAR = [0, 20, 40, 60, 80, 100];

const S = {
  songs: [], song: null, chart: null, scorer: null, screen: 'library',
  pitchOn: boolOr(store.get('pitch', true), true), melOn: boolOr(store.get('melody', true), true), // melOn: the TV plays carols' and warm-ups' notes
  level: levelOr(store.get('level', 'normal')), lag: lagOr(store.get('lag', 120)),
  clock: null,  // {base, at}: song ms at performance.now() = at (no audio, or between audio updates)
  paused: false, trail: [], raw: [], heard: null, ended: false,
  names: readSingers(store.get('singers', [])), turn: store.get('turn', null), who: null, // several singers taking turns: whose turn it is, and who sings the song that's on
  hear: HEAR.includes(store.get('hear', 0)) ? store.get('hear', 0) : 0,
};

// ---------------------------------------------------------------- the singer's pitch
const mic = new LocalMic({ onpitch: heard, onchange: () => { controls(); status(); micNote(); } });
function heard(hz, at) {
  if (hz > 0) S.heard = { hz, at: performance.now() };
  pitch(hz, at);
  if (S.screen === 'library' && performance.now() - (S.statusAt || 0) > 250) { S.statusAt = performance.now(); status(); } // a few times a second is plenty
}
window.SHTV = { // for the tests: a pitch as if sung (at: performance.now() then), Back, and what's going on
  sing(hz, at = performance.now()) { heard(hz, at); },
  back() { return back(); },
  songsChanged() { songsChanged(); },
  mic,
  state: () => ({ screen: S.screen, points: S.scorer ? S.scorer.points : 0, song: S.song && S.song.title, pitchOn: S.pitchOn, t: songTime(), paused: S.paused, offset: S.offset || 0, first: S.chart && S.chart.notes[0] ? S.chart.notes[0].t : null, mel: mel ? mel.ctx.state : null }),
};
// songs were added: the list reloads now, or when he's back on it
function songsChanged() { if (S.screen !== 'sing') return loadLibrary().then((ok) => { if (ok && S.screen === 'library' && document.activeElement === document.body) show('library'); }); S.reload = true; return Promise.resolve(); }
// A song among those on the list now: by its chart, or by its sound (a song gets another address when its chart is made)
const songAt = (x) => { const i = S.songs.findIndex((s) => s.txt === x.txt); return i >= 0 || !x.audio ? i : S.songs.findIndex((s) => s.audio === x.audio); };
const songNow = (x) => S.songs[songAt(x)] || x;
function pitch(hz, arrived) {
  if (S.screen !== 'sing' || !S.pitchOn || S.paused || !S.scorer) return;
  const t = songTime(arrived) - S.lag;
  const midi = hz > 0 ? hzToMidi(hz) : null;
  if (midi != null) S.voiced = true;
  if (S.raw.length < 30000) S.raw.push({ t: t + S.lag, midi }); // as it arrived: for working out the right Mic delay
  S.scorer.frame(t, midi);
  S.trail.push({ t, midi });
  if (S.trail.length > 400) S.trail.splice(0, S.trail.length - 400);
}

function status() {
  const el = $('status');
  el.className = mic.on ? 'on' : '';
  // while choosing a song: the note the mic hears right now, to check it before singing
  const hearing = mic.on && S.heard && performance.now() - S.heard.at < 400 ? ' · hearing ' + noteName(hzToMidi(S.heard.hz)) : '';
  const d = mic.hearPct ? mic.delay() : null;
  if (mic.on) el.textContent = (mic.missing ? mic.missing + ' isn’t connected, using ' : 'Mic: ') + mic.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') + (d != null ? ' · your voice ' + d + ' ms late, plus the TV’s own delay' : '') + hearing;
  else if (mic.starting) el.textContent = 'Mic: starting (allow it if the browser asks)…';
  else if (mic.error) el.textContent = 'Mic ' + mic.error;
  else el.textContent = S.pitchOn || S.hear ? 'Mic is off: press Mic to turn it on' : '';
}
// while singing with the bars on: why nothing is scored (the list's status line isn't on the screen then)
function micNote() {
  const el = $('mic-note'); let s = '';
  if (S.screen === 'sing' && S.pitchOn && !S.paused && S.scorer) {
    if (mic.starting) s = 'Mic: starting…';
    else if (!mic.on) s = 'No score, mic: ' + (mic.error || 'off');
    else if (!S.voiced && S.due > 10000) s = 'Nothing heard from ' + mic.label + ': is it switched on? (Escape, then Mic for another one)';
  }
  if (el.textContent !== s) { el.textContent = s; el.hidden = !s; }
}
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
function noteName(midi) { const m = Math.round(midi); return NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }
setInterval(() => { if (S.screen === 'library') status(); }, 1000);

// ---------------------------------------------------------------- the song list
// Charts are often saved as Windows-1252 (ANSI) or their #ENCODING code page, not UTF-8: decodeText (as the PC page).
async function getText(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(url + ': ' + r.status);
  const b = await r.arrayBuffer();
  return decodeText(b);
}
let libTicket = 0;
async function loadLibrary() {
  const ticket = ++libTicket;
  const entries = [];
  try {
    const list = JSON.parse(await getText('songs/index.json'));
    if (Array.isArray(list)) for (const e of list) if (e && typeof e.txt === 'string') entries.push({ txt: e.txt, audio: typeof e.audio === 'string' ? e.audio : null });
      else if (e && typeof e.audio === 'string') entries.push({ audio: e.audio, lrc: typeof e.lrc === 'string' ? e.lrc : null });
  } catch (_) { /* no songs folder yet: warm-ups only */ }
  for (const c of builtinSongs(window.__today || new Date())) entries.push({ txt: c, audio: null, builtin: true });
  for (const w of WARMUPS) entries.push({ txt: w, audio: null, warmup: true, builtin: true });
  const songs = [];
  const texts = []; let at0 = 0; // 8 at a time: a big folder one by one takes long
  await Promise.all(Array.from({ length: 8 }, async () => { while (at0 < entries.length && ticket === libTicket) { const i = at0++; if (entries[i].txt) texts[i] = await getText(entries[i].txt).catch(() => null); } }));
  for (const [i, e] of entries.entries()) {
    try {
      if (!e.txt) { songs.push({ txt: e.audio, audio: e.audio, lrc: e.lrc, words: true, parts: 1, ...songFromFile(decodeURIComponent(e.audio)) }); continue; }
      const text = texts[i]; if (text == null) continue;
      const c = parseUltraStar(text);
      const mp3 = (/^#AUDIO:(.*)$/mi.exec(text) || /^#MP3:(.*)$/mi.exec(text) || [])[1]; // #AUDIO: UltraStar format 1.x
      const audio = e.builtin ? null : e.audio || (mp3 && mp3.trim() ? new URL(encodeURIComponent(mp3.trim()), new URL(e.txt, location.href)).href : null);
      const made = e.audio && /^#COMMENT:generated by Singing Helper make_chart/m.test(text) ? songFromFile(decodeURIComponent(e.audio)) : null; // (a header can't hold every title: the file's name as it was listed before)
      if (made && made.title.replace(/[#:]/g, ' ').trim() === c.title) { c.title = made.title; c.artist = made.artist; }
      songs.push({ txt: e.txt, text, audio, title: c.title || e.txt.replace(/^.*\//, ''), artist: c.artist || '', warmup: !!e.warmup, builtin: !!e.builtin, parts: c.parts, ...(c.melody || e.warmup ? { melody: true } : {}) }); // warm-ups: no audio either, so their notes are played
    } catch (_) { /* a bad chart is left out */ }
  }
  if (ticket !== libTicket) return false;
  // the highlighted song stays highlighted, found by its file: songs added above it move it down the list
  const a = document.activeElement, lit = S.screen === 'library' && a && a.dataset.i != null ? S.songs[+a.dataset.i] : null;
  S.songs = songs;
  drawLibrary();
  const at = lit ? songAt(lit) : -1;
  if (S.screen === 'library' && at >= 0) document.querySelector('#songs button[data-i="' + at + '"]').focus();
  return true;
}
function drawLibrary() {
  const ol = $('songs');
  ol.innerHTML = '';
  S.songs.forEach((s, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.dataset.i = i;
    const best = bestOf('best_' + s.txt);
    b.innerHTML = '<span class="t"></span><span class="a"></span><span class="best"></span>';
    const pfx = s.warmup && !/^Warm-up:\s*/i.test(s.title) ? 'Warm-up: ' : isCarol(s.txt) && !/^Carol:\s*/i.test(s.title) ? 'Carol: ' : '';
    b.querySelector('.t').textContent = pfx + s.title;
    b.querySelector('.a').textContent = s.artist;
    b.querySelector('.best').textContent = best != null ? 'best ' + best.toLocaleString() : '';
    b.onclick = () => start(s);
    li.appendChild(b); ol.appendChild(li);
  });
  filterSongs();
  controls();
  status();
  drawMaker();
}
// Finding a song: whatever is typed on the list goes into the box above it, and only the songs that fit stay. Enter sings the
// one marked (the best fit), Escape shows them all again.
let picked = -1;
const songButton = (i) => $('songs').children[i].firstElementChild; // (not a search through the list: a big one is filtered at every key)
function filterSongs() {
  const q = $('find').value; let top = 0, n = 0; picked = -1;
  S.songs.forEach((s, i) => {
    const fit = songMatch(q, s), li = songButton(i).parentNode;
    li.hidden = !fit; li.classList.remove('pick'); if (fit) n++;
    if (fit > top) { top = fit; picked = i; }
  });
  const typed = !!q.trim();
  if (typed && picked >= 0) { const li = songButton(picked).parentNode; li.classList.add('pick'); li.scrollIntoView({ block: 'nearest' }); }
  $('none').hidden = n > 0 || !typed;
  $('none').textContent = 'No song like “' + q.trim() + '” here. ' + (folder ? 'Add songs, or play it in Spotify and press Sing with Spotify.' : 'Play it in Spotify and press Sing with Spotify.');
}
function clearFind() { if (!$('find').value) return false; $('find').value = ''; filterSongs(); return true; }
$('find').oninput = filterSongs;
// Any song from those on the list: one of his own if there are any, not one of the last sung ones (half the list at most)
function surprise() {
  const shown = S.songs.filter((s, i) => !songButton(i).parentNode.hidden), own = shown.filter((s) => !s.builtin), from = own.length ? own : shown.filter((s) => !s.warmup);
  if (!from.length) return;
  const sung = sungLately().slice(0, Math.floor(from.length / 2)), fresh = from.filter((s) => !sung.includes(s.txt) && !sung.includes(s.audio)), pick = fresh.length ? fresh : from;
  start(pick[Math.floor(Math.random() * pick.length)]);
}
// Several singers: names once, then the list says whose turn it is; a song sung to its end gives its score to its singer and the turn
// goes on (a song stopped with Escape doesn't count).
const turn = () => (S.names.includes(S.turn) ? S.turn : S.names[0] || null);
function setTurn(who) { S.turn = who; store.set('turn', who); drawTurn(); }
function drawTurn() {
  const who = turn();
  $('whose').textContent = who ? ': ' + who + '’s turn' : '';
  $('skip').hidden = S.names.length < 2; $('skip').textContent = 'Next singer (' + singerAfter(S.names, who) + ')';
  $('singers-open').textContent = S.names.length ? 'Singers: ' + S.names.length : 'Singers';
}
$('skip').onclick = () => setTurn(singerAfter(S.names, turn()));
$('singers-open').onclick = () => { clearFind(); drawSingers(); show('singers'); };
function drawSingers(note = '') {
  $('who-list').innerHTML = '';
  for (const n of S.names) {
    const b = document.createElement('button'); b.textContent = n + ' ✕'; b.title = 'Take ' + n + ' off the list';
    b.onclick = () => { // whose turn it was: the one after takes it
      const now = turn(), then = singerAfter(S.names, n), i = S.names.indexOf(n);
      S.names = S.names.filter((x) => x !== n); store.set('singers', S.names); if (now === n) setTurn(then); else drawTurn();
      drawSingers(); ($('who-list').children[Math.min(i, S.names.length - 1)] || $('who')).focus();
    };
    $('who-list').appendChild(b);
  }
  $('who-note').textContent = note;
}
$('who-form').onsubmit = (e) => { e.preventDefault(); if (!addSinger()) $('who-done').focus(); }; // Enter on nothing, and again: back to the songs
function addSinger() {
  const n = cleanName($('who').value); $('who').value = '';
  if (!n) return false;
  const had = S.names.length; S.names = readSingers([...S.names, n]); store.set('singers', S.names);
  drawSingers(S.names.length > had ? '' : had >= SINGERS_MAX ? 'That’s the most: ' + SINGERS_MAX + ' singers' : n + ' is on the list already'); drawTurn(); $('who').focus();
  return true;
}
$('who-done').onclick = () => { addSinger(); toLibrary(); }; // a name typed but not added yet counts
// the song is over: its score to its singer, the turn to the next
function turnOver(pts) {
  const el = $('tonight'); el.hidden = true; el.innerHTML = '';
  if (!S.who || !S.names.includes(S.who)) return;
  const runs = [...readRuns(store.get('tonight', [])), { who: S.who, pts, at: Date.now() }].slice(-300);
  store.set('tonight', runs); setTurn(singerAfter(S.names, S.who));
  const rank = ranking(runs, S.names).filter((r) => r.best != null), bit = (t, tag) => { const x = document.createElement(tag || 'span'); x.textContent = t; el.appendChild(x); };
  if (rank.length > 1) { bit('So far: '); rank.forEach((r, i) => { bit((i ? ' · ' : '') + (i + 1) + '. '); bit(r.who, 'b'); bit(' ' + r.best.toLocaleString()); }); }
  if (S.names.length > 1) { if (rank.length > 1) el.appendChild(document.createElement('br')); bit('Next: '); bit(turn(), 'b'); }
  el.hidden = !el.firstChild;
}
const sungLately = () => { const v = store.get('sung', []); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; };
$('surprise').onclick = surprise;
function controls() {
  $('mic').textContent = 'Mic: ' + (mic.on ? 'On' : mic.starting ? '…' : 'Off');
  $('mic').title = mic.on ? 'Press for the next mic' : 'Turn the mic on';
  $('hear').textContent = 'Hear my mic: ' + (S.hear ? S.hear + '%' : 'Off');
  $('pitch').textContent = 'Pitch bars: ' + (S.pitchOn ? 'On' : 'Off');
  $('pitch').setAttribute('aria-pressed', String(S.pitchOn));
  $('level').textContent = 'Level: ' + S.level[0].toUpperCase() + S.level.slice(1);
  $('lag').textContent = 'Mic delay: ' + S.lag + ' ms';
  $('mel').textContent = 'Melody: ' + (S.melOn ? 'On' : 'Off');
  $('mel').setAttribute('aria-pressed', String(S.melOn));
}
$('mic').onclick = () => (mic.on ? mic.next() : mic.open());
$('hear').onclick = () => { S.hear = HEAR[(HEAR.indexOf(S.hear) + 1) % HEAR.length]; store.set('hear', S.hear); mic.hear(S.hear); if (S.hear && !mic.on && !mic.starting) mic.open(); controls(); status(); };
$('pitch').onclick = () => { S.pitchOn = !S.pitchOn; store.set('pitch', S.pitchOn); controls(); status(); };
$('level').onclick = () => { const k = Object.keys(LEVELS); S.level = k[(k.indexOf(S.level) + 1) % k.length]; store.set('level', S.level); controls(); };
// Melody off: sing a carol or warm-up without the tone (also if the mic picks it up and scores it)
$('mel').onclick = () => { S.melOn = !S.melOn; store.set('melody', S.melOn); controls(); };
$('lag').onclick = () => { const i = LAGS.findIndex((x) => x > S.lag); S.lag = LAGS[i < 0 ? 0 : i]; store.set('lag', S.lag); controls(); }; // also from a measured value between steps

// ---------------------------------------------------------------- singing
const audio = $('audio');
let micPerm = null; // whether the browser will ask for the mic
function show(screen) {
  S.screen = screen;
  for (const id of ['library', 'sing', 'done', 'singers']) $(id).hidden = id !== screen;
  document.body.classList.toggle('pitch-off', !S.pitchOn);
  if (screen !== 'sing') document.body.classList.remove('no-notes', 'video', 'lrc');
  // the song he last sang, found by its file (after songs are added the list holds new objects for the same songs)
  const at = S.song ? songAt(S.song) : 0;
  const first = screen === 'library' ? (document.querySelector('#songs button[data-i="' + Math.max(0, at) + '"]') || $('pitch')) : screen === 'done' ? $('again') : screen === 'singers' ? $('who') : null;
  if (first) first.focus();
}
const nowLine = (song, more) => (S.who ? S.who + ': ' : '') + song.title + (more || (song.artist ? ' · ' + song.artist : ''));
const noNotes = () => ({ notes: [], lines: [], parts: 1, part: 1, partNames: ['Singer 1'] });
const lrcLines = (l) => l.filter((x) => x.text).map((x) => ({ t: x.t, end: x.end, text: x.text, words: lineWords(x).map((w) => ({ ...w })) }));
// A song file without a chart: its timed words, from the .lrc beside it or looked up by its name and length. The song plays
// meanwhile (and without words if there are none).
const hasPicture = (song) => /\.(mp4|m4v|webm)$/i.test(song.audio) && audio.videoWidth > 0; // (not a cover inside an .mp3)
async function findWords(song) {
  const still = () => S.song === song && S.screen === 'sing' && !S.ended && !worded(S.lines);
  S.msg = 'Looking up the words…';
  try {
    if (!(audio.duration > 0)) await new Promise((r) => { for (const e of ['loadedmetadata', 'error']) audio.addEventListener(e, r, { once: true }); });
    if (!still()) return;
    if (song.words && hasPicture(song)) { document.body.classList.add('video'); document.body.classList.toggle('lrc', !!song.lrc); if (!song.lrc) { S.msg = ''; return; } } // its words are in the picture
    if (!song.found && song.lrc) song.found = parseLrc(await getText(song.lrc));
    if (!song.found || !song.found.some((l) => l.text)) {
      const durationMs = audio.duration * 1000, ask = (name, firstArtist) => fetchSyncedLyrics({ name, firstArtist, durationMs });
      if (!Number.isFinite(durationMs)) throw new Error('no length');
      song.found = await ask(song.title, song.artist) || (song.artist && await ask(song.artist, song.title)) || []; // "Title - Artist" too
    }
  } catch (_) { if (still() && !song.words) S.msg = ''; else if (still() && !S.clock) S.msg = 'Couldn’t look up the words (no internet?)'; return; }
  if (!still()) return;
  const lines = lrcLines(song.found);
  if (!lines.length) { S.msg = !song.words ? '' : 'No timed words found for this song. It goes by the file’s name: Artist - Title'; return; }
  S.msg = ''; S.lines = lines; S.chart.lines = lines; S.chart.parts = 1; // (looked-up words don't say who sings what)
  shiftChart({ notes: [], lines: [] }, S.lines, S.offset); S.endT = songEnd(); // (a chart's notes moved when the song began)
}
const worded = (lines) => (lines || []).some((l) => l.text);
function start(song, who = turn()) {
  S.who = who;
  clearFind();
  store.set('sung', [song.txt, ...sungLately().filter((x) => x !== song.txt && x !== song.audio)].slice(0, 100));
  S.song = song; S.msg = '';
  S.chart = song.words ? noNotes() : parseUltraStar(song.text);
  S.lines = song.words ? [] : duetLines(song.text, S.chart); // a duet shows both singers' words
  // words early or late against this song's audio: the shift he chose last time (left / right while singing)
  S.offset = offsOr(store.get('offs_' + song.txt, 0)); // (not one from before its chart was made: that's in the chart's words, and its notes are on time)
  shiftChart(S.chart, S.lines, S.offset);
  S.endT = songEnd();
  S.scorer = song.words ? null : new Scorer(S.chart, { tolerance: LEVELS[S.level] || LEVELS.normal });
  document.body.classList.toggle('no-notes', !!song.words); document.body.classList.remove('video', 'lrc');
  $('offs').hidden = true;
  S.trail = []; S.raw = []; S.voiced = false; S.due = 0; S.dueAt = null; S.paused = false; S.ended = false; S.holding = false; $('paused').hidden = true;
  $('now').textContent = nowLine(song);
  $('score').textContent = '0';
  $('line').dataset.cur = ''; $('line').textContent = ''; $('line2').hidden = true; $('line2').textContent = ''; $('next').textContent = ''; $('dots').textContent = ''; $('progress').firstElementChild.style.width = '0'; // another song's words must not stay
  show('sing');
  resize();
  if (song.audio) {
    audio.src = song.audio;
    audio.currentTime = 0;
    S.clock = null;
    audio.play().catch((e) => { if (!(e && e.name === 'AbortError')) noAudio(song); }); // AbortError: paused or stopped while loading
  } else {
    if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
    S.clock = { base: 0, at: performance.now() };
  }
  if (song.melody && S.melOn) melodyStart(); // a key or click: the audio may start now (Melody Off: no stream at all)
  if (song.words || (song.audio && !worded(S.lines))) findWords(song); // (also a chart made when there was no internet: notes without words)
  if ((song.words ? S.hear : S.pitchOn) && !mic.on && !mic.starting) {
    const opening = mic.open();
    // the first time the browser asks for the mic: the song waits for the answer (or Enter), its start isn't missed
    if (micPerm && micPerm.state === 'prompt') {
      togglePause(true);
      opening.then(() => { if (S.holding && S.song === song && S.screen === 'sing' && S.paused) togglePause(); });
    }
  }
  micNote();
}
// ---------------------------------------------------------------- the melody of carols and warm-ups (no backing track)
// A soft tone plays each note of a #MELODY:yes chart, struck at the note's start and fading a little while held, so
// repeated notes are heard as separate notes. Quiet while paused, between notes, and off the singing screen.
let mel = null;
function melodyStart() {
  if (mel) { mel.ctx.resume().catch(() => {}); return; } // suspended after the last one (always: a suspend may still be on its way)

  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx(), o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), g2 = ctx.createGain();
    o.type = 'triangle'; g2.gain.value = 0.25; o2.connect(g2).connect(g); o.connect(g); g.gain.value = 0; g.connect(ctx.destination);
    o.start(); o2.start();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    mel = { ctx, o, o2, g, k: -1 };
  } catch (_) { mel = null; } // no sound: the words and bars still run
}
function melodyAt(t, off) {
  if (!mel) return;
  const on = !off && S.melOn && S.screen === 'sing' && S.song && S.song.melody && !S.paused && !S.ended;
  const n = on ? S.chart.notes.find((x) => t >= x.t && t < x.t + x.dur) : null;
  const now = mel.ctx.currentTime;
  if (!n) { if (mel.k !== -1) { mel.g.gain.cancelScheduledValues(now); mel.g.gain.setTargetAtTime(0, now, 0.03); mel.k = -1; window.__melody = null; } return; }
  if (n.i === mel.k) return;
  mel.k = n.i;
  const f = 440 * Math.pow(2, (n.midi - 69) / 12);
  mel.o.frequency.setValueAtTime(f, now); mel.o2.frequency.setValueAtTime(2 * f, now);
  mel.g.gain.cancelScheduledValues(now);
  mel.g.gain.setValueAtTime(0, now);
  mel.g.gain.linearRampToValueAtTime(0.2, now + 0.015);
  mel.g.gain.setTargetAtTime(0.12, now + 0.015, 0.25);
  window.__melody = { midi: n.midi, i: n.i }; // for the tests
}
// Song time in ms. With audio: its currentTime, moved on smoothly between the element's coarse updates.
let anchor = { ct: -1, at: 0 };
// When the last note of ANY part ends (a duet's second singer can sing after the first one's last note): the clock
// path finishes 1.5 s after it and the progress bar fills up to it.
function songEnd() {
  const ns = S.chart.notes, last = ns[ns.length - 1];
  let end = last ? last.t + last.dur : 0;
  for (const l of S.lines || []) { const w = l.words && l.words[l.words.length - 1]; if (w && w.end > end) end = w.end; }
  return end;
}
function songTime(now) {
  const real = performance.now();
  now = now == null ? real : now;
  if (S.clock) return S.paused ? S.clock.base : S.clock.base + (now - S.clock.at);
  if (!S.song || !S.song.audio) return 0;
  const ct = audio.currentTime * 1000;
  // paused or not really playing yet (loading, just resumed): the element's time as it is, no running ahead
  // (the anchor is always the real present: a pitch sung earlier is placed back from it, below)
  if (audio.paused || audio.readyState < 3 || ct !== anchor.ct) anchor = { ct, at: real };
  const t = ct + Math.max(-250, Math.min(250, real - anchor.at));
  // a moment in the past (a pitch handled late, after a page stall): that much before now, while the song plays
  return now < real && !audio.paused ? Math.max(0, t - (real - now)) : t;
}
// The song's audio won't play (missing file, a format the browser can't play): lyrics and bars run on the clock instead.
function noAudio(song) {
  if (S.song !== song || S.screen !== 'sing' || S.clock || S.ended) return;
  // the audio failed part way (the file went away): the words carry on from where it got to, not from the start
  const from = Math.max(0, (audio.currentTime || 0) * 1000) || 0;
  S.clock = { base: from, at: performance.now() };
  if (S.paused) S.clock = { base: from, at: 0 };
  if (song.words && !S.lines.length) { document.body.classList.remove('video'); S.endT = Infinity; S.msg = 'This browser can’t play this file (Escape: back to the songs)'; return; } // nothing to show without it
  $('now').textContent = nowLine(song, ' · (no sound: the audio file didn’t play)');
}
audio.onerror = () => { if (S.song && S.song.audio && S.screen === 'sing') noAudio(S.song); };
function togglePause(hold = false) {
  if (S.screen !== 'sing') return;
  if (S.sp) { spotifyPause(); return; }
  if (S.song && S.song.audio && !S.clock && audio.ended) { finish(); return; } // in the wait after the audio ended: play would restart it
  S.paused = !S.paused; S.holding = hold && S.paused;
  $('paused-why').textContent = S.holding ? 'Allow the microphone (the browser is asking, top left). Enter: sing without it' : 'Paused: Enter to carry on, Escape to stop';
  $('paused').hidden = !S.paused;
  if (S.clock) { if (S.paused) S.clock = { base: S.clock.base + (performance.now() - S.clock.at), at: 0 }; else S.clock.at = performance.now(); }
  else if (S.paused) audio.pause(); else audio.play().catch(() => {});
  if (S.scorer) S.scorer.last = null; // no credit for the paused time
  micNote();
  if (S.paused) melodyAt(0, true); // now: a page hidden by Home draws no more frames to quiet it
}
// Left / right while singing: the words (and pitch bars) come earlier / later, 50 ms a press, kept for this song.
let offsTimer = null;
function moveWords(dir) {
  if (S.screen !== 'sing' || !S.chart || (S.song.words && !S.lines.length)) return; // no words: nothing to move
  const to = nextOffset(S.offset, dir), d = to - (S.offset || 0);
  if (!d) return;
  shiftChart(S.chart, S.lines, d);
  S.offset = to; store.set('offs_' + S.song.txt, to);
  if (S.sp) store.set('offs_spotify', to); // Spotify's own lateness is much the same for every song: the next new one starts with it
  S.endT = songEnd();
  if (S.scorer) S.scorer.k = 0; // notes moved: find the current one again
  const el = $('offs');
  el.textContent = to ? 'Words ' + Math.abs(to) + ' ms ' + (to > 0 ? 'later' : 'earlier') + ' (kept for this song)' : 'Words as the chart has them';
  el.hidden = false; clearTimeout(offsTimer); offsTimer = setTimeout(() => { el.hidden = true; }, 2500);
}
function stopSong() {
  stopSpotify();
  audio.pause(); S.clock = null; melodyAt(0, true); clearTimeout(endTimer);
  if (mel && mel.ctx.state !== 'closed') { // no audio stream left running on the list (silent at once: no old note on resume)
    const now = mel.ctx.currentTime; mel.g.gain.cancelScheduledValues(now); mel.g.gain.setValueAtTime(0, now);
    mel.ctx.suspend().catch(() => {});
  }
}
function finish() {
  if (S.ended) return;
  S.ended = true;
  stopSong();
  const scored = S.pitchOn && !!S.scorer, pts = scored ? S.scorer.points : 0, key = 'best_' + S.song.txt, best = bestOf(key);
  if (scored && (best == null || pts > best)) store.set(key, pts);
  $('done-title').textContent = (S.who ? S.who + ': ' : '') + S.song.title;
  $('final').textContent = scored ? pts.toLocaleString() : '♪';
  $('rating').textContent = scored ? rating(pts) : 'Nice singing';
  $('best').textContent = !S.scorer ? 'This song has no notes to score.' : S.pitchOn ? (best == null || pts > best ? (S.who ? 'The best yet for this song' : 'Your best for this song') : (S.who ? 'Best for this song: ' : 'Your best: ') + best.toLocaleString()) : 'Pitch bars were off, so no score.';
  turnOver(scored ? pts : null);
  lagOffer();
  show('done');
  drawWant(); if (S.reload) { S.reload = false; songsChanged(); } // its pitch bars may have been made meanwhile
  if (S.who && S.names.length > 1) $('back').focus(); // the next singer picks a song
}
// After a song: if the pitch clearly came later (or earlier) than Mic delay allows for, offer the delay that
// fits, with the score it would have given. One tap sets it for next time.
function lagOffer() {
  const box = $('lag-offer'); box.hidden = true; box.innerHTML = '';
  if (!S.pitchOn || !S.scorer || !S.raw || !S.chart) return;
  const e = estimateLag(S.chart, S.raw, { current: S.lag });
  if (!e || Math.abs(e.lag - S.lag) < 40) return;
  if (e.current != null && e.current >= e.hits * 0.98) return; // the delay in use fits as well (a flat stretch): no offer
  const sc = new Scorer(S.chart, { tolerance: LEVELS[S.level] || LEVELS.normal });
  for (const f of S.raw) sc.frame(f.t - e.lag, f.midi);
  const now = new Scorer(S.chart, { tolerance: LEVELS[S.level] || LEVELS.normal });
  for (const f of S.raw) now.frame(f.t - S.lag, f.midi);
  if (sc.points <= now.points || sc.points <= (S.scorer ? S.scorer.points : 0)) return; // it wouldn't have scored more: keep his Mic delay
  const nice = Math.round(e.lag / 10) * 10;
  box.innerHTML = '<p>Your pitch came about <b>' + nice + ' ms</b> after the song (Mic delay is ' + S.lag + ' ms). With ' + nice + ' ms this would have scored ' + sc.points.toLocaleString() + '.</p>';
  const b = document.createElement('button'); b.id = 'lag-use'; b.textContent = 'Use ' + nice + ' ms from now on';
  b.onclick = () => { S.lag = nice; store.set('lag', nice); controls(); box.innerHTML = '<p>Mic delay set to ' + nice + ' ms.</p>'; $('again').focus(); };
  box.appendChild(b); box.hidden = false;
}
// ---------------------------------------------------------------- Sing with Spotify
// Spotify plays the song (this laptop, a browser tab, or his phone); this screen follows it: asks every 1.5 s what plays and
// where it is, shows the words, and goes on to the next song by itself. The login is the practice page's (same address).
const SP_EVERY = 1500, SP_RETRY = 15000;
function startSpotify() {
  if (!sp.isLoggedIn()) { say('Connect Spotify once on the practice page (Practice page, then Connect Spotify), then come back here.'); return; }
  clearFind(); stopSong();
  S.sp = { track: null, none: 0, failed: 0, seq: 0, wait: 0, busy: false, timer: setInterval(spotifyPoll, SP_EVERY) };
  if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
  spotifyBlank('', 'Asking Spotify what’s playing…');
  show('sing');
  if (S.hear && !mic.on && !mic.starting) mic.open(); // (for a score: when a song has notes)
  spotifyPoll();
}
function stopSpotify() { if (!S.sp) return; clearInterval(S.sp.timer); S.sp = null; $('paused').hidden = true; }
// no song on the screen: only a message
function spotifyBlank(now, text) {
  S.song = { txt: 'spotify', title: 'Spotify', spotify: true };
  S.chart = null; S.lines = null; S.scorer = null; S.clock = { base: 0, at: performance.now() }; S.paused = false; S.ended = false; S.holding = false;
  document.body.classList.add('no-notes');
  $('now').textContent = now; $('line').dataset.cur = ''; $('line').textContent = text; $('line').dataset.part = '';
  $('line2').hidden = true; $('next').textContent = ''; $('dots').textContent = ''; $('paused').hidden = true; $('progress').firstElementChild.style.width = '0';
  micNote();
}
function toast(text, ms) { const el = $('offs'); el.textContent = text; el.hidden = false; clearTimeout(offsTimer); offsTimer = setTimeout(() => { el.hidden = true; }, ms); }
async function spotifyPoll() {
  const me = S.sp;
  if (!me || me.busy || document.hidden || performance.now() < me.wait) return;
  me.busy = true;
  try {
    const np = await sp.nowPlaying();
    if (S.sp !== me) return;
    me.failed = 0; me.out = false;
    if (!np) { // also for a moment between songs or devices: only believed the second time
      if (++me.none >= 2 && (me.track || !me.told)) { spotifyRunEnd(); me.track = null; me.told = true; me.seq++; spotifyBlank('Spotify', 'Play a song in Spotify, here or on your phone'); }
      return;
    }
    me.none = 0; me.told = false;
    const old = me.track;
    if (!old || old.id !== np.id) { spotifyRunEnd(); me.track = np; spotifySong(np); } else {
      const expected = old.isPlaying ? old.progressMs + (np.at - old.at) : old.progressMs, diff = np.progressMs - expected;
      if (np.progressMs < 5000 && expected > np.progressMs + 15000) { spotifyRunEnd(); if (S.scorer) S.scorer.reset(); S.trail = []; } // the same song again: a run of its own
      // its position jitters: small differences are blended in, a real jump (a seek) counts at once
      if (old.isPlaying && np.isPlaying && Math.abs(diff) < 500) np.progressMs = expected + diff * 0.2;
      me.track = np;
    }
    spotifyClock();
  } catch (e) {
    if (S.sp !== me) return;
    if (e.retryAfterMs) me.wait = performance.now() + e.retryAfterMs;
    if (e.loggedOut) { if (me.out) return; me.out = true; me.told = false; me.track = null; me.seq++; spotifyBlank('Spotify', 'Spotify wants you to log in again: Escape, Practice page, Connect Spotify'); }
    else if (++me.failed >= 3 && !me.track) { me.told = false; $('line').textContent = 'No answer from Spotify: is the laptop online?'; } // with a song on, its words go on by themselves
  } finally { me.busy = false; }
}
// the song's clock, from Spotify's last answer (and the practice page's Offset for this song)
function spotifyClock() {
  const tr = S.sp.track, paused = !tr.isPlaying;
  S.clock = { base: tr.progressMs + (S.sp.shift || 0), at: tr.at };
  if (paused !== S.paused) {
    S.paused = paused;
    $('paused-why').textContent = 'Paused in Spotify: Enter to carry on, Escape for the song list';
    $('paused').hidden = !paused;
    if (S.scorer) S.scorer.last = null;
    micNote();
  }
}
const lsNum = (k) => { try { const v = parseFloat(localStorage.getItem(k)); return Number.isFinite(v) ? v : 0; } catch (_) { return 0; } };
async function spotifySong(np) {
  const me = S.sp, seq = ++me.seq, name = np.name + (np.artist ? ' · ' + np.artist : '');
  me.shift = lsNum('offset_' + np.id);
  let chart = null, text = null;
  try { text = localStorage.getItem('chart_' + np.id); if (text) chart = parseUltraStar(text, { part: lsNum('part_' + np.id) || 1 }); } catch (_) { chart = null; }
  if (chart) { const key = Math.max(-12, Math.min(12, Math.round(lsNum('key_' + np.id)))); if (key) for (const n of chart.notes) n.midi += key; }
  const worded = chart && chart.lines.some((l) => l.text);
  if (worded) { spotifyShow(np, chart, duetLines(text, chart)); return; }
  spotifyBlank(name, 'Looking up the words…');
  for (;;) {
    let lines = null, failed = false;
    try { lines = await fetchSyncedLyrics(np); } catch (_) { failed = true; }
    if (S.sp !== me || me.seq !== seq) return; // another song by now
    if (lines && lines.some((l) => l.text)) { spotifyShow(np, chart || noNotes(), lrcLines(lines)); return; }
    if (!failed) { if (chart) spotifyShow(np, chart, []); else $('line').textContent = 'No timed words found for this song'; return; }
    $('line').textContent = 'Couldn’t look up the words, trying again soon…';
    await new Promise((r) => setTimeout(r, SP_RETRY));
    if (S.sp !== me || me.seq !== seq) return;
  }
}
function spotifyShow(np, chart, lines) {
  const txt = 'spotify:' + np.id;
  S.song = { txt, title: np.name, artist: np.artist || '', spotify: true };
  S.msg = ''; S.chart = chart; S.lines = lines; if (!S.chart.lines.length) S.chart.lines = lines;
  S.offset = offsOr(store.get('offs_' + txt, store.get('offs_spotify', 0)));
  shiftChart(S.chart, S.lines, S.offset);
  S.endT = songEnd();
  S.scorer = chart.notes.length ? new Scorer(chart, { tolerance: LEVELS[S.level] || LEVELS.normal }) : null;
  S.trail = []; S.raw = []; S.voiced = false; S.due = 0; S.dueAt = null;
  $('now').textContent = np.name + (np.artist ? ' · ' + np.artist : ''); $('score').textContent = '0';
  $('line').dataset.cur = ''; $('line').textContent = ''; $('next').textContent = '';
  document.body.classList.toggle('no-notes', !chart.notes.length);
  resize();
  if (S.scorer && S.pitchOn && !mic.on && !mic.starting) mic.open();
  if (!S.spTold && lines.length) { S.spTold = true; toast('Words early or late? ◀ ▶ moves them', 5000); }
  spotifyClock(); micNote();
}
// a song sung to its end, or left for the next one: its score is kept, and said over the next song's start
function spotifyRunEnd() {
  if (!S.sp || !S.sp.track || !S.scorer || !S.pitchOn) return;
  const pts = S.scorer.points, key = 'best_' + S.song.txt, best = bestOf(key);
  if (!pts) return;
  if (best == null || pts > best) store.set(key, pts);
  const text = S.song.title + ': ' + pts.toLocaleString() + ' · ' + rating(pts) + (best != null && pts > best ? ' · your best' : '');
  toast(text, 7000);
  return text;
}
async function spotifyPause() {
  const me = S.sp, tr = me && me.track; if (!tr) return;
  try { await sp.setPlaying(!tr.isPlaying); if (S.sp === me) { me.wait = 0; setTimeout(spotifyPoll, 300); } } catch (_) { if (S.sp === me) toast((tr.isPlaying ? 'Pause' : 'Play') + ' it in Spotify itself: it doesn’t take that from here', 4000); }
}
$('spotify').onclick = startSpotify;

// The song's audio ended: the pitch for its last moments still arrives up to Mic delay later, so the score waits for it.
let endTimer = null;
audio.onended = () => {
  if (S.screen !== 'sing' || S.ended || S.clock || !S.song || !S.song.audio) return;
  const song = S.song;
  clearTimeout(endTimer);
  endTimer = setTimeout(() => { if (S.song === song && S.screen === 'sing' && !S.ended && !S.clock) finish(); }, S.lag + 300);
};
// another tab, or the window minimised: the song pauses
document.addEventListener('visibilitychange', () => { if (document.hidden && S.screen === 'sing' && !S.paused && !S.sp) togglePause(); if (!document.hidden) spotifyPoll(); }); // (Spotify plays on: he may be choosing the next song in it)
$('again').onclick = () => start(songNow(S.song), S.who);
// (songs added meanwhile: the list reloads, and shows again only if he is still on it, not over a song he just started)
function toLibrary() { drawLibrary(); show('library'); if (S.reload) { S.reload = false; songsChanged(); } }
$('back').onclick = toLibrary;
function back() {
  if (S.screen === 'sing') {
    const said = spotifyRunEnd(); // Spotify's songs have no last screen: Escape at the end mustn't lose the score
    stopSong(); toLibrary(); if (said) say(said);
    return true;
  }
  if (S.screen === 'done' || S.screen === 'singers') { toLibrary(); return true; }
  return false; // the song list: nothing to go back to
}

// ---------------------------------------------------------------- keys
// Arrows, Enter, Escape or Backspace, and media keys: a keyboard across the room, a wireless presenter or a TV-style remote.
document.addEventListener('keydown', (e) => {
  const k = e.key;
  // OK held a little long repeats: one press starts a song, it must not then pause and resume it
  if (e.repeat && (k === 'Enter' || k === ' ' || /^Media/.test(k))) { e.preventDefault(); return; }
  if (e.isComposing) return; // typing with an input method: its Enter only picks the word
  if (S.screen === 'library' && findKey(e)) return;
  if (document.activeElement === $('who')) { // typing a name (its form takes Enter)
    if (k === 'Escape') { e.preventDefault(); toLibrary(); return; }
    if (k !== 'ArrowDown' && k !== 'ArrowUp') return;
    e.preventDefault(); ($('who-list').querySelector('button') || $('who-done')).focus(); return;
  }
  // a letter on the singers' screen is the start of a name, wherever the focus is (Backspace there: nothing, not away)
  if (S.screen === 'singers' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (/^[\p{L}\p{N}]$/u.test(k)) { $('who').focus(); return; }
    if (k === 'Backspace') { e.preventDefault(); $('who').focus(); return; }
  }
  if (S.screen !== 'library' && (k === 'f' || k === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); fullScreen(); return; }
  if (S.screen === 'sing') {
    if (k === 'Enter' || k === ' ' || k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause') { e.preventDefault(); togglePause(); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); moveWords(k === 'ArrowRight' ? 1 : -1); }
    else if (k === 'Escape' || k === 'Backspace' || k === 'GoBack' || k === 'BrowserBack') { e.preventDefault(); back(); }
    return;
  }
  if (k === 'Escape' || k === 'Backspace' || k === 'GoBack' || k === 'BrowserBack') { if (back()) e.preventDefault(); return; }
  if (!/^Arrow(Up|Down|Left|Right)$/.test(k)) return;
  const sec = $(S.screen);
  const all = Array.from(sec.querySelectorAll('button, #who')).filter((b) => !b.hidden && b.offsetParent !== null);
  if (!all.length) return;
  e.preventDefault();
  let i = all.indexOf(document.activeElement);
  const fwd = k === 'ArrowDown' || k === 'ArrowRight';
  i = i < 0 ? 0 : Math.max(0, Math.min(all.length - 1, i + (fwd ? 1 : -1)));
  all[i].focus();
  all[i].scrollIntoView({ block: 'nearest' });
});

// Typing on the song list. True: the key was for the find box.
function findKey(e) {
  const k = e.key, box = $('find'), inBox = document.activeElement === box, mod = e.ctrlKey || e.metaKey || e.altKey;
  if (mod && (k === 'f' || k === 'F') && !e.altKey) { e.preventDefault(); box.focus(); box.select(); return true; } // Ctrl+F: this list, not the browser's search
  if (k === 'Escape' && clearFind()) { e.preventDefault(); show('library'); return true; }
  if (inBox) {
    if (k === 'Enter') { e.preventDefault(); if (!e.repeat && box.value.trim() && picked >= 0) start(S.songs[picked]); return true; }
    if (k === 'ArrowDown') { e.preventDefault(); if (picked >= 0) songButton(picked).focus(); return true; }
    if (k === 'ArrowUp') { e.preventDefault(); $('mel').focus(); return true; }
    if (k === 'Escape') { e.preventDefault(); show('library'); return true; }
    return !/^Media/.test(k); // the rest is typing
  }
  // a letter or a digit anywhere on the list, and more of it (a space, Backspace) once something is typed: into the box
  if (mod || !(/^[\p{L}\p{N}]$/u.test(k) || (box.value && (k === ' ' || k === 'Backspace')))) return false;
  box.focus(); box.setSelectionRange(box.value.length, box.value.length); // the browser types this same key into it
  return true;
}

// ---------------------------------------------------------------- drawing
const cv = $('bars'), g = cv.getContext('2d');
function resize() {
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(cv.clientWidth * dpr)); cv.height = Math.max(1, Math.round(cv.clientHeight * dpr));
}
window.addEventListener('resize', resize);
const BEFORE = 1500, AFTER = 4000; // ms of song shown behind and ahead of the "now" line
let lo = 55, hi = 72;
function frame() {
  requestAnimationFrame(frame);
  if (S.screen !== 'sing' || !S.chart) return;
  const t = songTime();
  melodyAt(t);
  if (!S.ended && !S.sp && (!S.song.audio || S.clock) && t > S.endT + 1500) { finish(); return; } // on the clock (no audio, or it wouldn't play)
  // lyrics
  const lines = S.lines || S.chart.lines;
  const v = lyricView(lines, t);
  const line = $('line'), line2 = $('line2');
  if (S.msg && line.textContent !== S.msg) { line.dataset.cur = 'msg'; line.dataset.part = ''; line.textContent = S.msg; }
  // duets: when the other singer's line overlaps (also), both rows show, the lower part on top; the same words at the
  // same time show once, marked for both singers
  const duet = (S.chart.parts || 1) > 1;
  const two = duet && v.also >= 0 && !v.both;
  const rows = two && lines[v.also].part < lines[v.cur].part ? [[v.also, v.alsoWords], [v.cur, v.words]] : [[v.cur, v.words], [two ? v.also : -1, two ? v.alsoWords : []]];
  const key = rows[0][0] + '/' + rows[1][0] + '/' + v.next + (v.both ? 'b' : '');
  if (!S.msg && line.dataset.cur !== key) {
    line.dataset.cur = key;
    const nx = v.next >= 0 ? lines[v.next] : null, who = (l) => (duet && l ? (S.chart.partNames[l.part - 1] || 'Singer ' + l.part) + ': ' : '');
    const fill = (el, idx, words) => {
      el.innerHTML = '';
      for (const w of words) { const s = document.createElement('span'); s.textContent = w.text; el.appendChild(s); }
      el.dataset.part = idx >= 0 && duet ? (v.both && el === line ? 'both' : String(lines[idx].part)) : '';
      el.title = idx >= 0 ? (v.both && el === line ? 'Both' : who(lines[idx]).replace(/: $/, '')) : '';
    };
    fill(line, rows[0][0], rows[0][1]);
    fill(line2, rows[1][0], rows[1][1]);
    line2.hidden = rows[1][0] < 0;
    $('next').dataset.part = nx && duet ? String(nx.part) : '';
    const nx2 = nx ? lines[v.next + 1] : null, nxBoth = !!(nx2 && nx2.part !== nx.part && nx2.text.trim().toLowerCase() === nx.text.trim().toLowerCase() && Math.abs(nx2.t - nx.t) < 250);
    $('next').textContent = nx ? (nxBoth ? 'Both: ' : who(nx)) + nx.text : '';
  }
  rows.forEach(([idx, words], r) => {
    const el = r ? line2 : line;
    Array.from(el.children).forEach((s, i) => { const f = words[i] ? words[i].frac : 0; s.style.setProperty('--p', (f * 100).toFixed(1) + '%'); });
  });
  $('dots').textContent = v.countdown > 0 ? '•'.repeat(Math.ceil(v.countdown * 3)) : '';
  const total = (S.sp && S.sp.track && S.sp.track.durationMs) || (S.song.words && audio.duration * 1000) || S.endT || 1;
  $('progress').firstElementChild.style.width = Math.max(0, Math.min(100, (t / total) * 100)).toFixed(1) + '%';
  // how long there have been notes to sing (ms), for "nothing heard"
  if (S.pitchOn && S.scorer && !S.voiced && !S.paused) { if (S.dueAt != null && t > S.dueAt && t - S.dueAt < 500 && S.scorer.noteAt(t) >= 0) S.due += t - S.dueAt; S.dueAt = t; }
  micNote();
  if (S.pitchOn && S.scorer) { $('score').textContent = S.scorer.points.toLocaleString(); bars(t); }
}
// A sung pitch in the octave it's drawn in: the note due then, else the notes around it, else the middle of the bars.
function placed(p, k = S.scorer.noteAt(p.t)) {
  if (k >= 0) return foldTo(p.midi, S.chart.notes[k].midi);
  const m = foldNear(p.midi, p.t, S.chart.notes);
  return m != null ? m : foldTo(p.midi, (lo + hi) / 2);
}
function bars(t) {
  const W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  const from = t - BEFORE, to = t + AFTER;
  const vis = S.chart.notes.filter((n) => n.t + n.dur >= from && n.t <= to && !n.listen);
  if (vis.length) {
    let vlo = Math.min(...vis.map((n) => n.midi)) - 3, vhi = Math.max(...vis.map((n) => n.midi)) + 3;
    // a wrong note outside the bars stays on the screen (the page does the same)
    const p = S.trail[S.trail.length - 1];
    if (p && p.midi != null && p.t >= from) { const m = placed(p); vlo = Math.min(vlo, m - 2); vhi = Math.max(vhi, m + 2); }
    lo += (Math.min(vlo, vhi - 12) - lo) * 0.05; hi += (Math.max(vhi, vlo + 12) - hi) * 0.05;
  }
  const x = (ms) => ((ms - from) / (to - from)) * W;
  const y = (m) => H - ((m - lo) / (hi - lo)) * H;
  const bh = Math.max(6, H / (hi - lo) * 0.8);
  const nowX = x(t);
  g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(nowX - 1, 0, 2, H);
  for (const n of vis) {
    const i = n.i != null ? n.i : S.chart.notes.indexOf(n), sc = S.scorer.noteScore(i);
    g.fillStyle = n.golden ? '#fbbf24' : n.rap ? (sc > 0.6 ? '#34d399' : '#a78bfa') : n.free ? 'rgba(169,177,214,0.35)' : sc > 0.6 ? '#34d399' : '#7c8cff';
    g.globalAlpha = n.t + n.dur < t && sc < 0.3 && !n.free ? 0.45 : 1;
    roundRect(x(n.t), y(n.midi) - bh / 2, Math.max(4, x(n.t + n.dur) - x(n.t)), bh, bh / 2);
  }
  g.globalAlpha = 1;
  // the singer: dots over the last 1.5 s, moved into the octave of the note there (any voice fits)
  const r = Math.max(3, bh * 0.28);
  for (const p of S.trail) {
    if (p.midi == null || p.t < from || p.t > t + 100) continue;
    const k = S.scorer.noteAt(p.t), target = k >= 0 ? S.chart.notes[k].midi : null;
    const m = placed(p, k);
    const on = k >= 0 && (S.chart.notes[k].rap || Math.abs(m - target) <= (LEVELS[S.level] || 0.75));
    g.fillStyle = on ? '#ffffff' : '#f87171';
    g.beginPath(); g.arc(x(p.t), y(m), r, 0, Math.PI * 2); g.fill();
  }
}
function roundRect(x0, y0, w, h, rad) {
  rad = Math.min(rad, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x0 + rad, y0); g.arcTo(x0 + w, y0, x0 + w, y0 + h, rad); g.arcTo(x0 + w, y0 + h, x0, y0 + h, rad);
  g.arcTo(x0, y0 + h, x0, y0, rad); g.arcTo(x0, y0, x0 + w, y0, rad); g.closePath(); g.fill();
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- full screen, the screen kept awake
// Escape stays "Back" in full screen where the browser allows it (Chrome, Edge: holding Escape leaves full screen; F always does)
async function fullScreen() {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    await document.documentElement.requestFullscreen();
    if (navigator.keyboard && navigator.keyboard.lock) await navigator.keyboard.lock(['Escape']);
  } catch (_) { /* not allowed here: F11 does it */ }
}
$('full').onclick = fullScreen;
document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; });
let awake = null;
async function keepAwake() { try { if (!document.hidden && navigator.wakeLock && (!awake || awake.released)) awake = await navigator.wakeLock.request('screen'); } catch (_) { /* battery saver: the screen may dim */ } }
document.addEventListener('visibilitychange', keepAwake);

// ---------------------------------------------------------------- his songs (tools/server.py keeps them in a folder)
const say = (t) => { $('add').textContent = t; };
let folder = '';
const home = () => { say(folder ? 'Your songs: audio files, best with their UltraStar .txt, or karaoke videos, in ' + folder + '. Add songs copies them there, or drop files or whole song folders on this page.' : ''); };
// what was dropped, folders and all: [{file, folder}] (downloaded songs are a folder each, often all with a "notes.txt" in
// it, so each keeps its folder; the covers and a chart's video stay behind)
async function dropped(dt) {
  const roots = Array.from(dt.items || []).map((x) => x.webkitGetAsEntry && x.webkitGetAsEntry()).filter(Boolean); // now: gone after the first await
  if (!roots.some((e) => e.isDirectory)) return Array.from(dt.files, (file) => ({ file, folder: '' }));
  const out = [];
  const walk = async (e, folder, deep) => {
    if (e.isFile) { const file = await new Promise((ok, no) => e.file(ok, no)); if (!folder || /\.(txt|lrc|mp3|m4a|ogg|opus|wav|flac|webm|mp4|m4v)$/i.test(file.name)) out.push({ file, folder }); return; }
    if (deep > 5) return;
    const rd = e.createReader(), sub = folder + (folder ? '/' : '') + e.name;
    for (;;) { const some = await new Promise((ok, no) => rd.readEntries(ok, no)); if (!some.length) break; for (const x of some) await walk(x, sub, deep + 1); } // it hands them out 100 at a time
  };
  for (const e of roots) await walk(e, '', 1).catch(() => { /* a folder that can't be read: the others still go */ });
  const charted = new Map(); // a chart's own video is only its background (beside a readme it is the song), unless the chart's sound is in it
  for (const x of out) if (/\.txt$/i.test(x.file.name)) {
    const head = (await x.file.slice(0, 8192).text().catch(() => '')).replace(/\0/g, '');
    if (/^\s*#\s*\w+\s*:/m.test(head)) charted.set(x.folder, (charted.get(x.folder) || '') + Array.from(head.matchAll(/^\s*#(?:MP3|AUDIO):(.*)$/gmi), (m) => '\n' + m[1].trim().toLowerCase() + '\n').join(''));
  }
  return out.filter((x) => !x.folder || !/\.(mp4|m4v)$/i.test(x.file.name) || !charted.has(x.folder) || charted.get(x.folder).includes('\n' + x.file.name.toLowerCase() + '\n'));
}
async function addSongs(all) {
  if (!folder) return;
  if (!all.length) { say('No songs in there: a song is an audio file, best with its UltraStar .txt file, or a karaoke video.'); return; }
  let done = 0; const bad = [];
  for (const { file: f, folder: sub } of all) {
    say('Adding ' + f.name + ' (' + (done + bad.length + 1) + ' of ' + all.length + ')…');
    try {
      const r = await fetch('api/songs?name=' + encodeURIComponent(f.name) + (sub ? '&folder=' + encodeURIComponent(sub) : ''), { method: 'PUT', body: f });
      if (r.ok) done++; else bad.push(f.name + ': ' + ((await r.json().catch(() => ({}))).error || r.status));
    } catch (_) { bad.push(f.name + ': the Singing Helper window on this laptop was closed'); }
  }
  await songsChanged();
  say((done ? 'Added ' + done + (done === 1 ? ' file. ' : ' files. ') : '') + (bad.length ? 'Not added: ' + bad.slice(0, 3).join('; ') + (bad.length > 3 ? '; and ' + (bad.length - 3) + ' more' : '') : ''));
}
$('add-songs').onclick = () => $('files').click();
$('files').onchange = (e) => { const f = Array.from(e.target.files, (file) => ({ file, folder: '' })); if (f.length) addSongs(f); e.target.value = ''; };
$('open-songs').onclick = async () => { try { const r = await fetch('api/songs/open', { method: 'POST' }); if (!r.ok) throw 0; say('The folder is open on the laptop (it may be behind this window). Press Look again after changing it.'); } catch (_) { home(); } };
$('look').onclick = () => songsChanged().then(home);
// ---------------------------------------------------------------- pitch bars for his own songs
// A song without a chart gets one on this laptop (tools/song_notes.py), in the background: the voice is separated, its notes
// written beside the song. A few minutes a song; the first time it needs a big download, so that's asked first.
let maker = null, makerAsk = false, makerTimer = null, made = [], unmade = [];
const noSinging = () => { const v = store.get('nosinging', []); return Array.isArray(v) ? v : []; };
const making = (url) => !!maker && ((maker.now && maker.now.audio === url) || maker.wait.includes(url));
// his songs that can get them (a video has its words in the picture; an instrumental was tried already), the last sung ones first
function toMake() {
  const not = noSinging(), sung = sungLately(), at = (s) => { const i = sung.indexOf(s.txt); return i < 0 ? sung.length : i; };
  return S.songs.filter((s) => s.words && !/\.(mp4|m4v|webm)$/i.test(s.txt) && !not.includes(s.txt) && !making(s.txt)).sort((a, b) => at(a) - at(b));
}
const songName = (url) => { const s = S.songs.find((x) => x.txt === url || x.audio === url); return s ? s.title : decodeURIComponent(url).replace(/^.*\//, ''); };
function drawMaker() {
  const b = $('notes'), p = $('making'), n = maker ? toMake().length : 0, busy = !!maker && (!!maker.now || maker.wait.length > 0);
  b.hidden = !maker || !(busy || n);
  if (busy) makerAsk = false;
  b.textContent = busy ? 'Stop making pitch bars' : makerAsk ? 'Yes, get it' : 'Make pitch bars (' + n + (n === 1 ? ' song)' : ' songs)');
  let t = '';
  if (busy) {
    const now = maker.now || { audio: maker.wait[0], step: 'waiting', seconds: 0 }, rest = maker.wait.filter((x) => x !== now.audio && x !== 'setup').length;
    const min = now.seconds >= 60 ? ', ' + Math.floor(now.seconds / 60) + ' min so far' : '';
    t = (now.audio === 'setup' ? 'Getting the parts for pitch bars: ' : 'Making pitch bars for ' + songName(now.audio) + ': ') + now.step + min + (rest ? ' · ' + rest + ' more after it' : '') + '. You can go on singing.';
  } else if (makerAsk) {
    t = 'This laptop can work out the notes of your songs itself, for pitch bars and a score. Once, that needs a download of about 400 MB (1.5 GB on the disk); then a few minutes a song, while you sing.';
  } else {
    if (made.length) t = 'Pitch bars made for ' + (made.length > 3 ? made.length + ' songs' : made.map(songName).join(', ')) + '. ';
    if (unmade.length) t += 'Not made: ' + unmade.slice(-3).map(([u, why]) => (u === 'setup' ? '' : songName(u) + ': ') + why).join('; ');
  }
  if (p.textContent !== t) p.textContent = t;
  p.hidden = !t;
  drawWant();
}
// after a song without notes: offered, or they're there by now
function drawWant() {
  if (S.screen !== 'done') return;
  const now = songNow(S.song);
  $('want').hidden = !(maker && maker.ready && S.song.words && toMake().includes(now));
  $('again').textContent = S.song.words && !now.words ? 'Sing again, with pitch bars' : 'Sing again';
}
async function askMaker(body) {
  clearTimeout(makerTimer);
  let next = null;
  try {
    const r = await fetch('api/songs/notes', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    if (r.ok) next = await r.json();
  } catch (_) { /* the Singing Helper window was closed, or it's an older one: no button */ }
  const ok = !!next && Array.isArray(next.wait) && !!next.done, was = maker;
  if (!ok && body == null && was && (was.now || was.wait.length)) { makerTimer = setTimeout(askMaker, 10000); return; } // one answer missed
  maker = ok ? next : null;
  let fresh = false;
  if (ok && was) for (const [u, r] of Object.entries(next.done)) { // what's finished since the last look
    if (was.done[u] && was.done[u].ok === r.ok && was.done[u].why === r.why) continue;
    if (r.ok) { if (u !== 'setup') { made.push(u); fresh = true; } } else {
      unmade.push([u, r.why]);
      if (/^no singing/.test(r.why)) store.set('nosinging', [...noSinging().filter((x) => x !== u), u].slice(-2000));
    }
  }
  drawMaker();
  if (fresh) songsChanged();
  if (ok && (next.now || next.wait.length)) makerTimer = setTimeout(askMaker, 2000);
}
const askFor = (songs) => songs.map((s) => ({ audio: s.txt, artist: s.artist, title: s.title, shift: offsOr(store.get('offs_' + s.txt, 0)) }));
$('notes').onclick = () => {
  if (!maker) return;
  if (maker.now || maker.wait.length) { askMaker({ stop: true }); return; }
  if (!maker.ready && !makerAsk) { makerAsk = true; drawMaker(); return; }
  made = []; unmade = []; makerAsk = false;
  askMaker({ setup: !maker.ready, songs: askFor(toMake()) });
};
$('want-notes').onclick = () => { $('want').hidden = true; made = []; unmade = []; askMaker({ songs: askFor([S.song]), first: true }); $('back').focus(); };
document.addEventListener('dragover', (e) => { if (folder) e.preventDefault(); });
document.addEventListener('drop', (e) => { if (!folder || !e.dataTransfer) return; e.preventDefault(); dropped(e.dataTransfer).then(addSongs); });
(async () => {
  try { const r = await fetch('api/songs', { cache: 'no-store' }); if (r.ok) folder = (await r.json()).folder || ''; } catch (_) { /* not started with the .bat: built-in songs only */ }
  for (const id of ['add-songs', 'open-songs', 'look']) $(id).hidden = !folder;
  home();
  if (folder) askMaker();
})();

// the mic comes on by itself once he has allowed it; the first time, with the first song or the Mic button
(async () => {
  mic.hear(S.hear);
  try { const p = micPerm = await navigator.permissions.query({ name: 'microphone' }); if (p.state === 'granted' && (S.pitchOn || S.hear)) mic.open(); } catch (_) { /* Firefox: with the first song */ }
})();
drawTurn();
controls();
keepAwake();
// opened from the practice page while Spotify plays: straight to that song
loadLibrary().then(() => { if (S.screen !== 'library') return; if (!$('find').value) show('library'); /* (typing already: the focus stays there) */ if (location.hash === '#spotify') { history.replaceState(null, '', location.pathname); if (sp.isLoggedIn()) startSpotify(); } });
