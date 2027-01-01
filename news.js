// "What's new" after an update (S16): the parts worth knowing about, newest first, and which of them he hasn't seen.
// Add a line here when something new should be found by him: day (its release), what it is in plain words, and optionally
// the button to try it with (an id on the page). Plain functions, no DOM: tests/news.mjs. The page part is in app.js.
export const NEWS = [
  { day: '2027-01-04', text: '“Note for autopilot” at the bottom of the page: write down an idea or a bug, and see its answer and what autopilot did last.' },
  { day: '2027-01-03', text: 'Karaoke on the laptop: “Make pitch bars” works out the notes of your own songs, for bars and a score, while you sing (a few minutes a song).' },
  { day: '2027-01-02', text: 'Karaoke with several people: put in names under “Singers” and take turns, each with their own score. Type on the song list to find a song, or press “Surprise me”.' },
  { day: '2027-01-02', text: 'Karaoke videos (.mp4) in your songs folder play full screen on the karaoke screen.' },
  // (the evening of 31 Dec; a day later here, or whoever had already seen that day's news would never be told)
  { day: '2027-01-01', text: '“Sing with Spotify” on the karaoke screen (laptop): big words for whatever Spotify plays, song after song.' },
  { day: '2026-12-31', text: 'Karaoke on the TV now runs on a laptop plugged into the TV, with the mic in the laptop: no Fire TV app, no Wi-Fi in between.' },
  { day: '2026-12-31', text: '“Hear my mic” plays your voice through the speakers or TV, with its own volume (Microphone panel; off until you tick it).' },
  { day: '2026-12-30', text: '“Today’s practice”: six short steps by themselves in about 3 minutes, with your days in a row.', btn: 'daily', label: 'Start it' },
  { day: '2026-12-30', text: 'Karaoke with the TV on: “Check my setup” can measure the room, so the TV’s own singer isn’t scored.', btn: 'setup-btn', label: 'Check my setup' },
  { day: '2026-12-26', text: 'Songs to sing with their melody: Amazing Grace, Auld Lang Syne, Twinkle Twinkle, Happy Birthday, and six carols (Exercise list).' },
  { day: '2026-12-26', text: '“Back up my progress” keeps your practice, range and charts in one file (bottom of the settings).' },
  { day: '2026-12-22', text: '“Find my range”: every exercise then starts in a key that fits you.', btn: 'range-btn', label: 'Find my range' },
  { day: '2026-12-22', text: '“Check my setup” shows whether the mic and Spotify work.', btn: 'setup-btn', label: 'Check my setup' },
];
const LAST_BEFORE = '2026-11-28'; // the version on his phone before this list existed
const USED = /^(history|prefs|mic|range|offset|outDelay|sp_|chart_|offset_|key_|part_)/; // left by using the app
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d);

// What to tell him: the news since the day he last saw it. A first visit ever has no news (everything is new to him).
export function unseen(store, news = NEWS) {
  let seen = null, used = false;
  try {
    seen = store.getItem('news');
    for (let i = 0; i < store.length && !used; i++) used = USED.test(store.key(i));
  } catch (_) { return []; }
  if (!isDay(seen)) { if (!used) return []; seen = LAST_BEFORE; }
  const btns = new Set(); // one line per button: the newest
  return news.filter((n) => n.day > seen && !(n.btn && (btns.has(n.btn) || !btns.add(n.btn))));
}
export function markSeen(store, news = NEWS) {
  try { store.setItem('news', news.reduce((a, n) => (n.day > a ? n.day : a), '')); } catch (_) { /* storage full: it shows again */ }
}
