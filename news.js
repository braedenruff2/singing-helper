// "What's new" after an update (S16): the parts worth knowing about, newest first, and which of them he hasn't seen.
// Add a line here when something new should be found by him: day (its release), what it is in plain words, and optionally
// the button to try it with (an id on the page). Plain functions, no DOM: tests/news.mjs. The page part is in app.js.
export const NEWS = [
  { day: '2026-12-31', text: '“Hear my mic” plays your voice through the speakers or TV, with its own volume (Microphone panel; off until you tick it).' },
  { day: '2026-12-30', text: '“Today’s practice”: six short steps by themselves in about 3 minutes, with your days in a row.', btn: 'daily', label: 'Start it' },
  { day: '2026-12-30', text: 'Karaoke with the TV on: “Check my setup” can measure the room, so the TV’s own singer isn’t scored.', btn: 'setup-btn', label: 'Check my setup' },
  { day: '2026-12-26', text: 'Songs to sing with their melody: Amazing Grace, Auld Lang Syne, Twinkle Twinkle, Happy Birthday, and six carols (Exercise list).' },
  { day: '2026-12-26', text: '“Back up my progress” keeps your practice, range and charts in one file (bottom of the settings).' },
  { day: '2026-12-22', text: '“Find my range”: every exercise then starts in a key that fits you.', btn: 'range-btn', label: 'Find my range' },
  { day: '2026-12-22', text: '“Check my setup” shows whether the mic, Spotify and the TV work.', btn: 'setup-btn', label: 'Check my setup' },
];
const LAST_BEFORE = '2026-11-28'; // the version on his phone before this list existed
const USED = /^(history|prefs|mic|range|offset|outDelay|sp_|chart_|offset_|key_|part_|tv_ip$)/; // left by using the app
export const TV_NEWS = [
  { day: '2026-12-30', text: 'The song list tells you when a newer version of this TV app is out (it cannot update itself).' },
  { day: '2026-12-28', text: '“Back up this TV”: save and restore your best scores and song timing from the TV’s upload page.' },
  { day: '2026-12-26', text: 'Built-in songs all year: Auld Lang Syne, Amazing Grace, Twinkle Twinkle, Happy Birthday, and six carols.' },
  { day: '2026-12-23', text: 'Melody: On/Off plays the tune on built-in songs (turn it off to sing without it).' },
];
export const TV_USED = /^tv_(best_|offs_|lag$|level$|pitch$|melody$)/;
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d);

// What to tell him: the news since the day he last saw it. A first visit ever has no news (everything is new to him).
export function unseen(store, news = NEWS, opts = {}) {
  const key = opts.key || 'news', usedRe = opts.used || USED;
  let seen = null, used = false;
  try {
    seen = store.getItem(key);
    for (let i = 0; i < store.length && !used; i++) used = usedRe.test(store.key(i));
  } catch (_) { return []; }
  if (!isDay(seen)) { if (!used) return []; seen = LAST_BEFORE; }
  const btns = new Set(); // one line per button: the newest
  return news.filter((n) => n.day > seen && !(n.btn && (btns.has(n.btn) || !btns.add(n.btn))));
}
export function markSeen(store, news = NEWS, opts = {}) {
  const key = opts.key || 'news';
  try { store.setItem(key, news.reduce((a, n) => (n.day > a ? n.day : a), '')); } catch (_) { /* storage full: it shows again */ }
}
