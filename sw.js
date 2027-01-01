// Offline support: network first (so updates show up immediately), cached copy when offline.
const CACHE = 'singing-helper-v14';
const SHELL = ['./', 'index.html', 'app.js', 'spotify.js', 'lyrics.js', 'karaoke.js', 'tv.html', 'tv.js', 'mic.js', 'melody.js', 'notes.js', 'range.js', 'backup.js', 'practice.js', 'news.js', 'autopilot-bar.js', 'pitch-worklet.js', 'manifest.webmanifest', 'icon.svg',
  'examples/warmup-scale.txt', 'examples/sustain.txt', 'examples/arpeggios.txt', 'examples/echo.txt', 'examples/echo-intervals.txt',
  'examples/carol-silent-night.txt', 'examples/carol-jingle-bells.txt', 'examples/carol-deck-the-halls.txt', 'examples/carol-we-wish-you.txt',
  'examples/carol-joy-to-the-world.txt', 'examples/carol-o-come-all-ye-faithful.txt',
  'examples/song-auld-lang-syne.txt', 'examples/song-amazing-grace.txt', 'examples/song-twinkle-twinkle.txt', 'examples/song-happy-birthday.txt'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
// drop caches from older versions of this file
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /\/(api|songs)\//.test(u.pathname)) return; // his songs are files on this computer: no second copy, and Range requests go straight through
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        // cache pages without their query (?code=… after each Spotify login would otherwise add an entry every time)
        const key = e.request.mode === 'navigate' ? u.origin + u.pathname : e.request;
        if (r.status === 200 && r.type !== 'opaque') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}); }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
