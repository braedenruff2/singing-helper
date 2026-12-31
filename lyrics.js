// Synced lyrics from LRCLIB (free, no key, CORS-enabled) and UltraStar note charts.

// ---- LRCLIB ---------------------------------------------------------------
export const MAX_DURATION_DIFF_S = 10;
// a hung request (flaky Wi-Fi, after sleep) would leave "Looking up synced lyrics…" for the whole song
const timeout = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(ms) } : {});
export async function fetchSyncedLyrics({ name, firstArtist, album, durationMs }) {
  const base = 'https://lrclib.net/api/';
  const q = new URLSearchParams({
    track_name: name, artist_name: firstArtist || '', album_name: album || '',
    duration: String(Math.round(durationMs / 1000)),
  });
  try {
    const r = await fetch(base + 'get?' + q, timeout(8000));
    if (r.ok) {
      const j = await r.json();
      const l = j.syncedLyrics && parseLrc(j.syncedLyrics);
      if (l && l.length) return l;
    }
  } catch (_) { /* fall through to search */ }
  const s = await fetch(base + 'search?' + new URLSearchParams({ track_name: name, artist_name: firstArtist || '' }), timeout(10000));
  // the server is busy or down: not "no lyrics" (the page then tries once more, as after a lost connection)
  if (s.status >= 500 || s.status === 429) throw new Error('LRCLIB ' + s.status);
  if (!s.ok) return null;
  const list = await s.json();
  const dur = durationMs / 1000;
  // a version more than 10 s longer or shorter (live, extended, another song of the same name)
  // would put every line at the wrong time, so it's better to show none
  const hit = (Array.isArray(list) ? list : [])
    .filter((x) => x && x.syncedLyrics && Number.isFinite(x.duration) && Math.abs(x.duration - dur) <= MAX_DURATION_DIFF_S)
    .sort((a, b) => Math.abs(a.duration - dur) - Math.abs(b.duration - dur))[0];
  const l = hit && parseLrc(hit.syncedLyrics);
  return l && l.length ? l : null;
}

// A chart or lyrics file's bytes -> text. UTF-16 by its BOM; UTF-8 when the bytes are valid UTF-8; otherwise the
// file's own "#ENCODING:" tag (USDB charts: CP1250 for Polish/Czech/Hungarian, CP1251, CP1252...), else
// Windows-1252 (ANSI), the usual UltraStar default.
export function decodeText(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (_) { /* not UTF-8 */ }
  const ansi = new TextDecoder('windows-1252').decode(u8);
  const em = /^#ENCODING:\s*([\w.-]+)\s*$/im.exec(ansi);
  // a UTF-8 / UTF-16 tag on bytes that aren't (a chart re-saved as ANSI in Notepad keeps its tag): ANSI it is
  if (em && !/^(utf|unicode|ucs)/i.test(em[1])) {
    const label = em[1].toLowerCase().replace(/^cp-?(\d+)$/, 'windows-$1').replace(/^ansi$/, 'windows-1252');
    try { return new TextDecoder(label).decode(u8); } catch (_) { /* a label the browser doesn't know */ }
  }
  return ansi;
}

// Returns [{ t, end, text, words?: [{t, text}] }], times in ms.
// Supports enhanced LRC word tags: [00:12.00]<00:12.00>Hello <00:12.50>world
export function parseLrc(text) {
  const lines = [];
  // [offset:+500]: the lyrics should show 500 ms earlier
  const om = text.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im), off = om ? +om[1] : 0;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    // only stamps at the line start are line stamps; later [mm:ss.xx] or <mm:ss.xx> are word times
    const lm = raw.match(/^\s*((?:\[\d+:\d+(?:[.:]\d+)?\])+)(.*)$/);
    if (!lm) continue;
    const times = [];
    const stamp = /\[(\d+):(\d+)(?:[.:](\d+))?\]/g;
    let m;
    while ((m = stamp.exec(lm[1]))) {
      times.push((+m[1] * 60 + +(m[2] + '.' + (m[3] || '0'))) * 1000 - off); // < 0 with a positive [offset:]: see below
    }
    if (!times.length) continue;
    let body = lm[2];
    let words;
    const WORD_TAG = /[<\[]\d+:\d{2}(?:[.:]\d+)?[>\]]/;
    const BAD_TAG = /[<\[]\d+:\d{2}[.:][^>\]]*[>\]]/;
    if (WORD_TAG.test(body)) {
      words = [];
      const firstTag = body.search(WORD_TAG);
      const lead = body.slice(0, firstTag);
      if (lead.trim()) words.push({ t: times[0], text: lead });
      let tags = 0;
      body.replace(/[<\[](\d+):(\d{2})(?:[.:](\d+))?[>\]]([\s\S]*?)(?=[<\[]\d+:\d{2}(?:[.:]\d+)?[>\]]|$)/g, (_, mm, ss, fr, w) => {
        tags++;
        words.push({ t: (+mm * 60 + +(ss + '.' + (fr || '0'))) * 1000 - off, text: w }); // clamped to 0 below
      });
      if (tags) body = words.map((w) => w.text).join('');
      else { words = undefined; body = body.replace(/[<\[][^>\]]*[>\]]/g, ''); } // tags we couldn't read: keep the words, estimate their times
    } else if (BAD_TAG.test(body)) {
      body = body.replace(new RegExp(BAD_TAG.source, 'g'), '');
    }
    // a line stamped more than once (a repeated chorus) gets its word times moved along with it
    for (const t of times) lines.push({ t, text: body.trim(), words: words && words.map((w) => ({ t: w.t + t - times[0], text: w.text })) });
  }
  lines.sort((a, b) => a.t - b.t);
  // a positive [offset:] can put lines before the song starts: only the last of those is showing at 0 (merging them
  // all into one line at 0 would show "first / second")
  let firstOn = lines.findIndex((l) => l.t >= 0);
  if (firstOn < 0) firstOn = lines.length;
  // (a line already exactly at 0 wins: the ones before it are gone)
  if (firstOn < lines.length && lines[firstOn].t === 0) lines.splice(0, firstOn);
  else if (firstOn > 1) lines.splice(0, firstOn - 1);
  for (const l of lines) { l.t = Math.max(0, l.t); if (l.words) for (const w of l.words) w.t = Math.max(0, w.t); }
  // two lines at the same moment (e.g. a line and its translation): one line, or the first would never show
  for (let i = lines.length - 1; i > 0; i--) {
    if (lines[i].t !== lines[i - 1].t) continue;
    const a = lines[i - 1], b = lines[i];
    if (b.text) a.text = a.text ? a.text + ' / ' + b.text : b.text;
    if (b.text) a.words = undefined;
    lines.splice(i, 1);
  }
  for (let i = 0; i < lines.length; i++) lines[i].end = i + 1 < lines.length ? lines[i + 1].t : lines[i].t + 5000;
  return lines.filter((l) => l.text || l.end - l.t > 3000);
}

// Word timings for a line: real ones when the source has them, otherwise an estimate
// spread over a plausible sung length, weighted by characters.
export function lineWords(l) {
  if (l._words) return l._words;
  let ws;
  if (l.words) {
    ws = l.words.map((w, k) => ({
      t: w.t, text: w.text,
      end: w.end != null ? w.end : (l.words[k + 1] ? l.words[k + 1].t : Math.min(l.end, w.t + 600)),
    }));
  } else {
    const parts = l.text.split(/(?<=\s)/);
    const chars = l.text.length || 1;
    const dur = Math.min((l.end - l.t) * 0.9, 400 + 110 * chars);
    let t = l.t;
    ws = parts.map((p) => { const d = (dur * p.length) / chars; const w = { t, end: t + d, text: p }; t += d; return w; });
  }
  return (l._words = ws);
}

// ---- UltraStar .txt -------------------------------------------------------
// Community karaoke charts with per-syllable pitch + timing (the "pitch ahead" data).
// Returns { title, artist, notes: [{t, dur, midi, text, golden, free}], lines: [...], parts, partNames }
// Duet charts (P1 / P2 sections): opts.part picks the singer (1 by default); parts says how many there are.
export function parseUltraStar(text, opts = {}) {
  const want = Math.max(1, Math.floor(+opts.part) || 1);
  let parts = 1;
  const head = {};
  const notes = [];
  const breaks = [];
  const relOf = { 1: 0 }; // #RELATIVE:yes charts count beats from the start of each line, per part
  let part = 1; // duet charts: P1 / P2 sections
  const tempo = []; // mid-song BPM changes (B lines): one list for the whole song, whichever part they're written in
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^\uFEFF/, '');
    if (line.startsWith('#')) {
      const i = line.indexOf(':');
      if (i > 0) head[line.slice(1, i).toUpperCase()] = line.slice(i + 1).trim();
      continue;
    }
    // duets: only the chosen singer's part; the other's notes would be mixed in with it
    const pm = /^P\s*(\d+)\s*$/.exec(line);
    if (pm) { part = +pm[1]; parts = Math.max(parts, part); relOf[part] = 0; continue; } // each part counts its own beats
    if (line.startsWith('E')) break;
    const rel = relOf[part] || 0;
    // "B beat bpm": the tempo changes from that beat on (older charts and some live recordings); in a duet both
    // singers follow it, so a B line counts whichever part it sits in (or before P1)
    const bc = /^B\s+(-?\d+)\s+([\d.,]+)\s*$/.exec(line);
    if (bc) { const v = parseFloat(bc[2].replace(',', '.')); if (v > 0) tempo.push({ beat: +bc[1] + rel, bpm: v }); continue; }
    const b = /^-\s+(-?\d+)(?:\s+(-?\d+))?/.exec(line);
    if (b) {
      if (part === want) breaks.push(+b[1] + rel);
      // relative mode: "- a b" ends the line at a and starts the next one b beats on (just a when there's one number)
      if (/^yes$/i.test(head.RELATIVE || '')) relOf[part] = rel + (b[2] != null ? +b[2] : +b[1]);
      continue;
    }
    if (part !== want) continue;
    const m = /^([:*FRG])\s+(-?\d+)\s+(\d+)\s+(-?\d+)\s?(.*)$/.exec(line);
    if (m) {
      notes.push({ beat: +m[2] + rel, len: +m[3], pitch: +m[4], text: m[5], golden: m[1] === '*' || m[1] === 'G', free: m[1] === 'F' || m[1] === 'R' || m[1] === 'G', rap: m[1] === 'R' || m[1] === 'G' }); // G = golden rap: pitch doesn't matter
      continue;
    }
  }
  const bpm = parseFloat((head.BPM || '0').replace(',', '.'));
  if (!(bpm > 0)) throw new Error('Not a valid UltraStar file');
  if (!notes.length) {
    if (want > 1 && want > parts) return parseUltraStar(text);         // a part that isn't there: the first one
    throw new Error('Not a valid UltraStar file');
  }
  const gap = parseFloat((head.GAP || '0').replace(',', '.'));
  const msPerBeat = 60000 / (bpm * 4); // UltraStar beats are quarter-beats
  // beat -> ms from the GAP, through any tempo changes (each B line sets the BPM from its beat on)
  tempo.sort((a, b) => a.beat - b.beat);
  const at = (x) => {
    let t = gap, from = 0, ms = msPerBeat;
    for (const c of tempo) {
      if (c.beat <= from) { ms = 60000 / (c.bpm * 4); continue; } // at the start (or the same beat as the last change)
      if (c.beat > x) break;
      t += (c.beat - from) * ms; from = c.beat; ms = 60000 / (c.bpm * 4);
    }
    return t + (x - from) * ms;
  };
  notes.sort((a, b) => a.beat - b.beat);
  const out = notes.map((n, i) => ({
    i,
    t: at(n.beat),
    dur: at(n.beat + n.len) - at(n.beat),
    midi: 60 + n.pitch, // pitch 0 = C4
    text: n.text.replace(/~/g, ''), golden: n.golden, free: n.free, ...(n.rap ? { rap: true } : {}), // '~' = held note
  }));
  // group into lyric lines using the "-" line breaks
  const lines = [];
  let cur = [];
  let bi = 0;
  const bts = breaks.slice().sort((a, b) => a - b).map(at);
  for (const n of out) {
    while (bi < bts.length && n.t >= bts[bi]) { if (cur.length) lines.push(cur); cur = []; bi++; }
    cur.push(n);
  }
  if (cur.length) lines.push(cur);
  const lyricLines = lines.map((ns, i) => ({
    t: ns[0].t,
    end: i + 1 < lines.length ? lines[i + 1][0].t : ns[ns.length - 1].t + ns[ns.length - 1].dur + 1000,
    text: ns.map((n) => n.text).join('').trim(),
    words: ns.map((n) => ({ t: n.t, end: n.t + n.dur, text: n.text })),
  }));
  const partNames = [];
  for (let k = 1; k <= parts; k++) partNames.push(head['DUETSINGERP' + k] || head['P' + k] || 'Singer ' + k);
  // "#ECHO:yes" (Singing Helper's own exercises): freestyle notes are played for you to hear, then you sing them back
  const echo = /^(yes|1|true)$/i.test(head.ECHO || '');
  if (echo) for (const n of out) if (n.free) n.listen = true;
  // "#MELODY:yes" (the built-in carols): no backing track, so the page plays the melody as the guide tone by default
  const melody = /^(yes|1|true)$/i.test(head.MELODY || '');
  return { title: head.TITLE, artist: head.ARTIST, notes: out, lines: lyricLines, parts, part: want, partNames, echo, ...(melody ? { melody } : {}) };
}
