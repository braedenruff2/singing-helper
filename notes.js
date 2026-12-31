// "Make notes from this song": turns the song pitch heard while a song plays (Live song pitch, the lead voice in
// the mix, frames every 20 ms keyed by the Spotify position) into an UltraStar chart with the synced lyrics spread
// over the notes. Only pitch numbers are kept, never the audio. The note cutting, syllables and chart format follow
// tools/make_chart.py, so charts made either way look alike.

export const STEP_MS = 20; // one frame of Live song pitch
const MS_PER_BEAT = 10; // chart resolution, as make_chart.py: BPM = 60000 / (MS_PER_BEAT * 4)

const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

// Split a voiced run where the pitch settles on a new semitone for 60 ms (vibrato and slides don't split it).
function splitRun(run, startMs, th = 0.7, hold = 3) {
  // the current note's pitches kept sorted as it grows (same medians as sorting each time, but a long held note no
  // longer re-sorts thousands of pitches on every frame: a 4-minute drone took 13-15 s)
  const at = (seg, v) => { let lo = 0, hi = seg.length; while (lo < hi) { const m = (lo + hi) >> 1; if (seg[m] < v) lo = m + 1; else hi = m; } return lo; };
  const out = [];
  let start = 0, seg = [];
  for (let k = 0; k < run.length; k++) {
    const v = run[k][1];
    seg.splice(at(seg, v), 0, v);
    if (k - start < hold || k + hold > run.length) continue;
    const cur = seg[seg.length >> 1];
    if (run.slice(k, k + hold).every((x) => Math.abs(x[1] - cur) > th)) {
      seg.splice(at(seg, v), 1); // the note so far, without this frame
      out.push([run[start][0], run[k][0], Math.round(seg[seg.length >> 1])]);
      start = k; seg = [v];
    }
  }
  out.push([run[start][0], run[run.length - 1][0] + STEP_MS, Math.round(median(run.slice(start).map((x) => x[1])))]);
  return out;
}

// frames: [[ms, midi], ...] (any order; one per 20 ms bucket). Returns notes [{s, d, m}] in ms, sorted.
export function framesToNotes(frames, { minMs = 100, gapMs = 40, mergeGapMs = 60 } = {}) {
  const f = frames.filter((x) => isFinite(x[0]) && isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  const runs = [];
  for (const x of f) {
    const r = runs[runs.length - 1];
    if (r && x[0] - r[r.length - 1][0] <= gapMs) r.push(x); else runs.push([x]);
  }
  let notes = [];
  for (const r of runs) for (const [s, e, m] of splitRun(r, r[0][0])) if (e - s >= minMs) notes.push({ s, d: e - s, m });
  // same pitch either side of a short gap (a consonant): one note
  const merged = [];
  for (const n of notes) {
    const p = merged[merged.length - 1];
    if (p && p.m === n.m && n.s - (p.s + p.d) <= mergeGapMs) p.d = n.s + n.d - p.s; else merged.push({ ...n });
  }
  return merged;
}

// ---- lyrics: rough English-ish syllables, like make_chart.py ('singing' -> sing|ing, 'little' -> lit|tle)
const VOWELS = new Set('aeiouyAEIOUYàáâäèéêëìíîïòóôöùúûüÀÁÂÄÈÉÊËÌÍÎÏÒÓÔÖÙÚÛÜ');
// Chinese, Japanese and Korean: each character (Hangul block, kana) is sung on its own note
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_TOKENS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー])[\p{L}\p{N}\p{M}'’-])+|[^\p{L}\p{N}]+/gu;
const DIGRAPHS = ['ng', 'ck', 'sh', 'ch', 'th', 'ph', 'wh', 'gh'];
export function syllables(word) {
  if (CJK.test(word)) { // one syllable per CJK character; small kana (ゃ, ッ, ー) and punctuation stay with the one
    // before (leading punctuation with the one after); a Latin run in the middle ("我love你") is split as a word
    const out = [];
    let lead = '';
    for (const tok of word.match(CJK_TOKENS) || []) {
      if (!/[\p{L}\p{N}]/u.test(tok)) { if (out.length) out[out.length - 1] += tok; else lead += tok; continue; }
      if (/^[ぁぃぅぇぉゃゅょっゎァィゥェォャュョッヮー]/u.test(tok) && out.length) { out[out.length - 1] += tok; continue; }
      const parts = CJK.test(tok) ? [tok] : syllables(tok);
      parts[0] = lead + parts[0]; lead = '';
      out.push(...parts);
    }
    if (lead) out.push(lead);
    return out.length ? out : [word];
  }
  const groups = [];
  for (let i = 0; i < word.length;) {
    if (VOWELS.has(word[i]) && !(i === 0 && /y/i.test(word[i]))) {
      let j = i; while (j < word.length && VOWELS.has(word[j])) j++;
      groups.push([i, j]); i = j;
    } else i++;
  }
  // silent final e: 'time', 'love', 'smiles' (but not 'the', 'be', 'little')
  const last = groups[groups.length - 1];
  if (groups.length > 1 && /[^aeiouy]e[sd]?$/i.test(word) && last[1] - last[0] === 1 && /e/i.test(word[last[0]]) && !/[^aeiouy]le$/i.test(word)) groups.pop();
  if (groups.length < 2) return [word];
  const cuts = [];
  for (let g = 0; g + 1 < groups.length; g++) {
    const end = groups[g][1], start = groups[g + 1][0], cons = word.slice(end, start);
    if (cons.length <= 1) cuts.push(end); // mu-sic
    else if (DIGRAPHS.includes(cons.slice(0, 2).toLowerCase())) cuts.push(cons.length > 2 || cons.toLowerCase() === 'ng' ? end + 2 : end); // sing-ing, mo-ther
    else cuts.push(end + 1); // lit-tle
  }
  const parts = []; let prev = 0;
  for (const c of cuts) { parts.push(word.slice(prev, c)); prev = c; }
  parts.push(word.slice(prev));
  return parts.filter(Boolean);
}

// The words of a synced-lyrics line, without music marks: "♪", "♪ ♪", "(Instrumental)", "[Music]" -> '' (not sung).
export function sungText(text) {
  const t = String(text || '').replace(/[♪♫♬♩🎵🎶]/gu, ' ').replace(/[(\[]\s*(instrumental|music|intro|outro|interlude|solo|guitar solo|break)\s*[)\]]/gi, ' ').trim();
  return /[\p{L}\p{N}]/u.test(t) ? t.replace(/\s+/g, ' ') : '';
}

// Notes from LEAD ms before a line's time belong to it (singers come in a little early; keepSung keeps them too).
const LEAD = 400;
// attachLyrics: a note right after a rest may come in up to LEAD early (a pickup); otherwise only 150 ms, so a line's
// last syllable sung just before the next line's time (fast songs, stamps a bit early) stays on its own line
const leadOf = (notes, k) => (k === 0 || notes[k].s - (notes[k - 1].s + notes[k - 1].d) >= 250 ? LEAD : 150);
// lines: [{t, text}] (synced lyrics, ms). Gives each note a syllable ("~" = a held vowel); returns {texts, lineStarts}.
export function attachLyrics(notes, lines) {
  const texts = notes.map(() => '~'), lineStarts = [];
  const ls = (lines || []).filter((l) => l && Number.isFinite(l.t)).slice().sort((a, b) => a.t - b.t);
  ls.forEach((ln, li) => {
    const body = sungText(ln.text);
    if (!body || ls.slice(0, li).some((x) => x.t === ln.t && sungText(x.text))) return; // a second line at the same moment would mix its words into the first's
    const next = ls.slice(li + 1).find((x) => x.t > ln.t);
    const end = next ? next.t : ln.t + 8000;
    const idx = [];
    notes.forEach((n, k) => { const at = n.s + leadOf(notes, k); if (at >= ln.t && at < end) idx.push(k); });
    if (!idx.length) return;
    lineStarts.push(idx[0]);
    const syl = [];
    for (const w of body.split(/\s+/)) { const ss = syllables(w); ss[ss.length - 1] += ' '; syl.push(...ss); }
    if (syl.length > idx.length) { // more syllables than notes: share them out
      const per = syl.length / idx.length;
      idx.forEach((k, j) => { texts[k] = syl.slice(Math.round(j * per), Math.round((j + 1) * per)).join('') || '~'; });
    } else { // spread over the notes in time; leftover notes are held vowels
      const span = idx.length / syl.length;
      syl.forEach((s, j) => { texts[idx[Math.floor(j * span)]] = s; });
    }
  });
  return { texts, lineStarts };
}

// When does the singer sing? From synced lyrics: each line with words, from 0.3 s before it starts until it's likely over
// (its last timed word + 1.5 s, or the end of a chart's last note, held "~" notes included, + 0.3 s; else about 250 ms
// a letter, at least 4 s; never past the next line), so the long
// instrumental after a line (and "♪" / "(Instrumental)" lines) count as not sung. [[start, end], ...] sorted, merged.
export function singingWindows(lines) {
  const out = [];
  const ls = (lines || []).filter((l) => l && Number.isFinite(l.t)).slice().sort((a, b) => a.t - b.t);
  ls.forEach((l, i) => {
    const text = sungText(l.text);
    // a chart line of held notes only ("~", text '') is still sung: its words carry their end times
    const held = (l.words || []).filter((w) => Number.isFinite(w.t) && Number.isFinite(w.end) && w.end > w.t);
    if (!text && !held.length) return;
    const next = ls.slice(i + 1).find((x) => x.t > l.t);
    const limit = Number.isFinite(l.end) && l.end > l.t ? l.end : next ? next.t : l.t + 8000;
    const words = (l.words || []).filter((w) => Number.isFinite(w.t) && sungText(w.text));
    const heldEnd = held.length ? Math.max(...held.map((w) => w.end)) + 300 : -Infinity; // chart words: until the last note ends
    const guess = words.length || held.length ? Math.max(words.length ? words[words.length - 1].t + 1500 : -Infinity, heldEnd)
      : l.t + Math.max(4000, text.replace(/\s/g, '').length * 250);
    const start = l.t - 300, end = Math.max(l.t + 500, Math.min(limit, guess)) + 200;
    if (out.length && start <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], end);
    else out.push([start, end]);
  });
  return out;
}
// is song time `t` inside one of the windows (binary search)
export function sungAt(win, t) {
  let lo = 0, hi = win.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (win[m][1] <= t) lo = m + 1; else if (win[m][0] > t) hi = m - 1; else return true; }
  return false;
}

// With synced lyrics, a note far from any sung line is the band (Live song pitch can't tell in instrumental parts).
// For a saved chart a dropped sung note is worse than a kept band note, so a line keeps its notes until the next line
// starts (or its own end; 8 s for the last) but at most ~700 ms a letter (at least 4 s): looser than singingWindows'
// 250 ms a letter, which cut slow lines ("Silent night" over 6 s lost its second word). Lines sorted; chart lines of
// held notes only count as sung.
export function keepSung(notes, lines) {
  const ls = (lines || []).filter((l) => l && Number.isFinite(l.t)).slice().sort((a, b) => a.t - b.t);
  const win = [];
  ls.forEach((l, i) => {
    const heldWords = (l.words || []).filter((w) => Number.isFinite(w.t) && Number.isFinite(w.end) && w.end > w.t);
    const held = heldWords.length > 0;
    if (!sungText(l.text) && !held) return;
    const next = ls.slice(i + 1).find((x) => x.t > l.t);
    // the last line: at least 8 s (parseLrc gives it a nominal 5 s end)
    const own = Number.isFinite(l.end) && l.end > l.t ? l.end : null;
    const limit = next ? (own != null ? own : next.t) : Math.max(own || 0, l.t + 8000);
    const letters = sungText(l.text).replace(/\s/g, '').length;
    const heldEnd = held ? Math.max(...heldWords.map((w) => w.end)) : -Infinity;
    const end = Math.min(limit, Math.max(l.t + Math.max(4000, letters * 700), heldEnd));
    const start = l.t - LEAD;
    if (win.length && start <= win[win.length - 1][1]) win[win.length - 1][1] = Math.max(win[win.length - 1][1], end + 200);
    else win.push([start, end + 200]);
  });
  if (!win.length) return notes;
  return notes.filter((n) => sungAt(win, n.s));
}

const clean = (s) => String(s || '').replace(/[\r\n#:]/g, ' ').trim();
export function toUltraStar(notes, texts, lineStarts, artist, title) {
  const bpm = 60000 / (MS_PER_BEAT * 4);
  const out = [`#TITLE:${clean(title) || 'Unknown'}`, `#ARTIST:${clean(artist) || 'Unknown'}`, `#BPM:${bpm}`, '#GAP:0',
    '#COMMENT:made by Singing Helper from the song as it played (Live song pitch)'];
  const starts = new Set(lineStarts);
  let prevEnd = null;
  notes.forEach((n, k) => {
    const b = Math.floor(n.s / MS_PER_BEAT), len = Math.max(1, Math.floor(n.d / MS_PER_BEAT));
    // the break goes after the previous note ends, never inside it (legato into the next line)
    if (starts.has(k) && k > 0) out.push(`- ${Math.min(b, Math.max(prevEnd, b - 1))}`);
    out.push(`: ${b} ${len} ${n.m - 60} ${texts[k]}`);
    prevEnd = b + len;
  });
  out.push('E');
  return out.join('\n') + '\n';
}

// The whole step: frames heard -> chart text (or null with too little sung). {text, notes, lyrics}
export function chartFromFrames(frames, { lines, artist, title } = {}) {
  const notes = keepSung(framesToNotes(frames), lines).filter((n) => n.s >= 0);
  if (notes.length < 8) return { text: null, notes: notes.length, lyrics: false };
  const { texts, lineStarts } = attachLyrics(notes, lines);
  return { text: toUltraStar(notes, texts, lineStarts, artist, title), notes: notes.length, lyrics: lineStarts.length > 0 };
}
