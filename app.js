import * as sp from './spotify.js';
import { fetchSyncedLyrics, parseUltraStar, decodeText } from './lyrics.js';
import { encodePitch, duetLines, foldNear, builtinSongs, isCarol, suggestGate, roomRmsOf, ROOM_TICKS, Readout } from './karaoke.js';
import { SongMelody } from './melody.js';
import { chartFromFrames, STEP_MS, singingWindows, sungAt } from './notes.js';
import { NEWS, unseen, markSeen } from './news.js';
import * as practice from './practice.js';
import { makeBackup, backupName, readBackup, restoreBackup } from './backup.js';
import { RangeFinder, voiceType, exerciseKey, songKeyFit, loadRange, noteName as rangeNote } from './range.js';

const $ = (id) => document.getElementById(id);
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
// his range from "Find my range" ({lo, hi} MIDI), or null
let myRange = null;
try { myRange = loadRange(localStorage.getItem('range')); } catch (_) { /* ignore */ }
const PAST_MS = 2500, FUTURE_MS = 5000; // piano-roll window around "now"

const state = {
  ctx: null, node: null,
  pitch: null,          // latest {midi, f, conf, rms}
  trace: [],            // [{song, wall, midi}] recent user pitch points
  smoothMidi: 0,
  track: null,          // Spotify now-playing
  lyrics: null,         // [{t, end, text, words}]
  chart: null,          // UltraStar {notes, lines}
  manualClock: null,    // performance.now() when manual clock started
  offset: 0,
  key: 0,              // semitone shift applied to the chart
  outDelay: 0,          // ms between Spotify's reported position and what you hear (Bluetooth etc.)
  drone: null,          // MIDI of the reference tone, when on
  hits: new Map(),      // note index -> {good, total}
  ref: { pitch: null, trace: [], recent: [], hist: [] }, // live pitch of the captured song playback
};

// One context, made once its detector module has loaded. If loading fails (e.g. offline on a first visit) the next
// call tries again, instead of keeping a context with no detector (every Start mic then failed until a reload).
let ctxReady = null;
function audioCtx() {
  if (!ctxReady) ctxReady = makeCtx().catch((e) => { ctxReady = null; throw e; });
  return ctxReady;
}
async function makeCtx() {
  const ctx = new AudioContext({ latencyHint: 0 });
  try { await ctx.audioWorklet.addModule('pitch-worklet.js'); } catch (e) { ctx.close().catch(() => {}); throw e; }
  {
    state.ctx = ctx;
    // the browser can pause audio (sleep, another tab, a phone call); say so instead of silently freezing
    state.ctx.onstatechange = () => {
      if (state.ctx.state === 'running') { if (state.audioPausedMsg) { micLine(state.audioPausedMsg, state.audioPausedSpecs); state.audioPausedMsg = null; } }
      else if (state.ctx.state !== 'closed' && state.node && !state.audioPausedMsg) { state.audioPausedMsg = $('lat').textContent; state.audioPausedSpecs = $('lat').classList.contains('specs'); micLine('Audio paused by the browser: click or press a key to carry on.'); }
    };
  }
  return state.ctx;
}
// any click or key resumes audio the browser paused
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (state.ctx && state.ctx.state !== 'running' && state.ctx.state !== 'closed') state.ctx.resume(); }, true); // 'suspended', or Safari's 'interrupted'

function pitchNode(ctx, src, opts, onMsg) {
  const node = new AudioWorkletNode(ctx, 'pitch-processor', { processorOptions: opts });
  node.port.onmessage = (e) => onMsg(e.data);
  src.connect(node);
  // Worklets only run while connected to the graph; route to a muted gain.
  const mute = ctx.createGain(); mute.gain.value = 0; node.connect(mute).connect(ctx.destination);
  return node;
}

// ---------------------------------------------------------------- mic
let micStarting = false;
async function startMic() {
  if (micStarting || state.node) return; // a double click would open the mic twice
  micStarting = true;
  try { await openMic(); } finally { micStarting = false; }
}

// ---------------------------------------------------------------- hearing the mic (Hear my mic)
// mic -> volume -> soft limit -> speakers / TV. Off unless ticked. The limit (no look-ahead, so no added delay) keeps a
// squeal from getting louder than HEAR_MAX. Quiet while measuring speaker delay, TV/room noise, or finding vocal range.
const HEAR_MAX = 0.5, HEAR_GAIN = 3;
let hear = null; // { src, gain, limit }
function hearStop() {
  if (!hear) return;
  const h = hear; hear = null;
  try { h.src.disconnect(h.gain); } catch (_) { /* already */ }
  h.gain.disconnect(); h.limit.disconnect();
}
function hearMic() {
  const on = $('hear').checked && state.micSrc && !calibrating && !setup.roomBusy && !state.rangeFind;
  if (!on || (hear && hear.src !== state.micSrc)) hearStop();
  if (!on) return;
  const ctx = state.ctx;
  if (!hear) {
    const gain = ctx.createGain(), limit = ctx.createWaveShaper(), curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) curve[i] = HEAR_MAX * Math.tanh((i / 1024 - 1) / HEAR_MAX);
    limit.curve = curve; gain.gain.value = 0;
    state.micSrc.connect(gain).connect(limit).connect(ctx.destination);
    hear = { src: state.micSrc, gain, limit };
  }
  const v = +$('hear-vol').value / 100;
  hear.gain.gain.setTargetAtTime(HEAR_GAIN * v * v, ctx.currentTime, 0.03);
}
window.__hear = () => hear; // for the tests

// ---------------------------------------------------------------- choosing the mic
// He has a Bluetooth headset and an external mic: the choice is kept by device id (and its name, since a browser can
// give the same mic a new id) and used on every Start mic. A mic that isn't there falls back to the default, saying so.
const BT_RE = /bluetooth|headset|hands-?free|hfp|sco|airpods|buds|\bbt\b/i;
function savedMic() { try { return JSON.parse(localStorage.getItem('mic') || 'null') || null; } catch (_) { return null; } }
function saveMic(m) { try { if (m) localStorage.setItem('mic', JSON.stringify(m)); else localStorage.removeItem('mic'); } catch (_) { /* ignore */ } }
async function listMics() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
  let all = [];
  try { all = await navigator.mediaDevices.enumerateDevices(); } catch (_) { return []; }
  // 'default' / 'communications' are aliases of a real device: the first option already means "default"
  return all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
}
// the saved mic among the ones there now: same id, or else the same name
function findMic(mics, m) {
  if (!m) return null;
  return mics.find((d) => d.deviceId === m.id) || (m.label ? mics.find((d) => d.label && d.label === m.label) : null) || null;
}
async function fillMics() {
  const sel = $('mic-pick'); if (!sel) return;
  const mics = await listMics(), m = savedMic(), cur = findMic(mics, m);
  if (m && cur && cur.deviceId !== m.id) saveMic({ id: cur.deviceId, label: cur.label || m.label }); // the same mic under a new id
  const named = mics.some((d) => d.label);
  sel.innerHTML = '';
  const def = document.createElement('option'); def.value = ''; def.textContent = 'Phone / computer default'; sel.append(def);
  mics.forEach((d, i) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'Mic ' + (i + 1); sel.append(o); });
  if (m && !cur) { // chosen before and not listed: keep showing it, so the choice isn't lost
    // (until the mic is allowed in this visit the browser lists no mics at all, so "not connected" isn't known yet)
    const o = document.createElement('option'); o.value = m.id; o.textContent = (m.label || 'Your mic') + (named ? ' (not connected)' : ''); sel.append(o);
  }
  sel.value = m ? (cur ? cur.deviceId : m.id) : '';
  micHint();
  if (!named && mics.length) $('mic-hint').textContent = 'Press Start mic once to see the mics’ names.';
}
function micHint(label) {
  const h = $('mic-hint'); if (!h) return;
  const sel = $('mic-pick'), name = label || (sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '');
  h.textContent = BT_RE.test(name)
    ? 'Bluetooth mics add delay (often 0.1–0.2 s) and sound thinner, so the note shows a little late. A wired or USB mic is quickest.'
    : 'Pick the headset or external mic here. ↻ looks again after plugging one in.';
}
function micConstraints() {
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, latency: 0 };
  const m = savedMic();
  if (m && m.id) audio.deviceId = { exact: m.id };
  return audio;
}

async function openMic() {
  // Every browser DSP stage adds buffering, so turn them all off.
  let stream, note = '', missing = false;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
  } catch (e) {
    const m = savedMic();
    if (!m || !(e.name === 'OverconstrainedError' || e.name === 'NotFoundError' || e.name === 'NotReadableError')) throw e;
    const audio = micConstraints(); delete audio.deviceId;
    if (e.name === 'NotReadableError') {
      note = (m.label || 'Your mic') + ' is busy (another app may be using it); using default mic · ';
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    } else {
      // the chosen mic isn't there (unplugged, switched off, a new id): try it by name, else the default
      const again = (await listMics()).find((d) => d.label && d.label === m.label);
      if (again) audio.deviceId = { exact: again.deviceId };
      stream = await navigator.mediaDevices.getUserMedia({ audio });
      // the names only appear once a mic is open in this visit: look once more for it by name
      const late = !again && m.label ? (await listMics()).find((d) => d.label === m.label) : null;
      if (late) {
        stream.getTracks().forEach((t) => t.stop());
        stream = await navigator.mediaDevices.getUserMedia({ audio: Object.assign(audio, { deviceId: { exact: late.deviceId } }) });
      }
      const found = again || late;
      if (found) saveMic({ id: found.deviceId, label: found.label });
      else { missing = true; note = (m.label || 'Your mic') + ' isn’t connected: using the default mic · '; }
    }
  }
  let ctx;
  try {
    ctx = await audioCtx();
    if (ctx.state !== 'running') await ctx.resume();
  } catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e; } // don't leave the mic (and its indicator) on
  // the app went to the background while Android was asking for the mic: don't switch it on behind his back. Android's
  // own permission dialogs (mic, Nearby devices) hide the page for a moment too, so wait up to 1.5 s for it to come back
  if (NATIVE && document.hidden && !(await backWithin(1500))) {
    stream.getTracks().forEach((t) => t.stop());
    ctx.suspend().catch(() => {});
    micLine('Mic stopped while the app was in the background. Tap Start mic.');
    return;
  }
  state.micStream = stream; state.micMissing = missing;
  state.micSrc = ctx.createMediaStreamSource(stream);
  state.micLatency = (stream.getAudioTracks()[0].getSettings().latency || 0.01) * 1000;
  state.node = pitchNode(ctx, state.micSrc, { minF: 70, maxF: 1400, hop: 128, gate: +$('gate').value }, onPitch);
  hearMic();

  const track = stream.getAudioTracks()[0];
  const s = track.getSettings ? track.getSettings() : {};
  const parts = [`${(ctx.sampleRate / 1000).toFixed(1)} kHz`, `pitch updates every ${(128 * Math.max(1, Math.round(ctx.sampleRate / 48000)) / ctx.sampleRate * 1000).toFixed(1)} ms`, 'new notes lock in ~8–16 ms'];
  if (ctx.baseLatency) parts.push(`audio buffer ${(ctx.baseLatency * 1000).toFixed(1)} ms`);
  if (s.latency) parts.push(`device ${(s.latency * 1000).toFixed(1)} ms`);
  if (track.label) parts.unshift(track.label);
  micLine(note + parts.join(' · '), !note);
  fillMics(); // names are only given once the mic is allowed
  micHint(track.label);
  $('start').textContent = 'Mic on';
  $('start').disabled = true;
  // unplugged headset, Bluetooth switching, another app taking the mic: let Start mic open it again
  track.onended = () => stopMic('Mic disconnected. Click Start mic to use the current mic.');
}

// The line next to Start mic. specs: the mic's name and numbers, cut to one line on a phone so they don't push the lyrics
// off the screen; messages (errors, what to tap) always show in full.
function micLine(text, specs = false) {
  $('lat').textContent = text;
  $('lat').classList.toggle('specs', !!specs);
}

function stopMic(msg) {
  hearStop();
  // without this the worklet's process() keeps returning true and each stop/start left one running node behind
  try { if (state.node) state.node.port.postMessage({ stop: 1 }); } catch (_) { /* already */ }
  try { if (state.micSrc && state.node) state.micSrc.disconnect(state.node); } catch (_) { /* already */ }
  try { if (state.node) state.node.disconnect(); } catch (_) { /* already */ }
  if (state.micStream) state.micStream.getTracks().forEach((t) => t.stop());
  state.node = state.micSrc = state.micStream = null;
  state.pitch = state.shown = null; readout.reset(); state.smoothMidi = 0; state.audioPausedMsg = null;
  $('start').textContent = 'Start mic'; $('start').disabled = false;
  micLine(msg);
  // a range half sung when the mic went (background, unplugged) would be saved as far too narrow: drop it
  if (state.rangeFind) cancelRange('The mic stopped, so nothing was saved. Start mic and try Find my range again.');
}

const readout = new Readout(); // what the big letter shows: state.pitch without its flicker
function onPitch(r) {
  const now = performance.now();
  tvFeed(r.f || 0, r.conf || 0, now, r.t);
  if (state.rangeFind) rangeFrame(now, r.f ? 69 + 12 * Math.log2(r.f / 440) : null);
  // after a gap, the next note starts fresh: don't ease it toward the last note sung
  if (!r.f) { state.pitch = null; state.smoothMidi = 0; state.shown = readout.next(null, r.t * 1000); return; }
  let midi = 69 + 12 * Math.log2(r.f / 440);
  if ($('smooth').checked && state.smoothMidi && Math.abs(midi - state.smoothMidi) < 0.8) {
    midi = state.smoothMidi + 0.35 * (midi - state.smoothMidi); // no lag on note changes, only on wobble
  }
  state.smoothMidi = midi;
  state.pitch = { midi, f: r.f, conf: r.conf };
  state.shown = readout.next(state.pitch, r.t * 1000);
  const song = songPos();
  const tgt = songTarget(song);
  state.trace.push({ song, wall: now, midi, tgt, by: tgt == null ? byNotes(midi, song) : null });
  while (state.trace.length && now - state.trace[0].wall > PAST_MS + 500) state.trace.shift();
  if (song != null && state.chart && !songPaused()) scoreFrame(song, midi); // paused: humming or talking isn't scored
}

// ---------------------------------------------------------------- live song pitch
// Pitch-track the song itself from a shared browser tab (e.g. open.spotify.com).
// The full mix is noisier than a chart, but it works for any song.
// Look-ahead ("Show the song N s ahead"): the tab is muted and you hear it through this page N seconds
// late, so the pitch found now is drawn N seconds ahead of the now line, like a chart's notes.
// The delay lives only in the audio graph's memory; nothing is recorded or saved.
let captureGen = 0, capturing = false;
async function captureSong(stream) {
  if (capturing || state.refTrack) { if (stream) stream.getTracks().forEach((t) => t.stop()); return; }
  const gen = ++captureGen;
  capturing = true;
  let audio = null, src = null, both = null, split = null, dl = null;
  const parts = [];
  const cleanup = () => {
    try { if (split) split.disconnect(); } catch (_) { /* already */ }
    try { if (both) both.disconnect(); } catch (_) { /* already */ }
    try { if (src) src.disconnect(); } catch (_) { /* already */ }
    try { if (dl) dl.disconnect(); } catch (_) { /* already */ }
    if (stream) stream.getTracks().forEach((t) => t.stop());
  };
  try {
    const ahead = $('ahead').checked ? +$('ahead-s').value * 1000 : 0;
    if (!stream) {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true, // Chrome only offers tab audio alongside video
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: ahead > 0, channelCount: { ideal: 2 } },
        preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include',
      });
    }
    if (gen !== captureGen) { cleanup(); return; }
    audio = stream.getAudioTracks()[0];
    if (!audio) { cleanup(); throw new Error('No audio shared. Pick the Spotify tab and tick "Share tab audio".'); }
    stream.getVideoTracks().forEach((t) => t.stop()); // we only need the sound
    if (audio.readyState === 'ended') { cleanup(); return; }
    let ctx;
    try { ctx = await audioCtx(); } catch (err) { cleanup(); throw err; } // don't leave the tab shared (and muted)
    if (gen !== captureGen || audio.readyState === 'ended') { cleanup(); return; }
    // A full mix has no single period, so instead of YIN we look for the strongest
    // harmonic series in the spectrum (predominant melody, usually the lead vocal).
    // Four spectra (the middle, the sides, left, right): the singer has one place in the stereo sound, the band is spread.
    src = ctx.createMediaStreamSource(new MediaStream([audio]));
    both = ctx.createGain(); both.channelCount = 2; both.channelCountMode = 'explicit'; // a mono song: the same on both
    split = ctx.createChannelSplitter(2);
    src.connect(both).connect(split);
    const spectrum = (l, r) => { // of l x left + r x right
      const an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0;
      [l, r].forEach((g, ch) => { if (!g) return; const v = ctx.createGain(); v.gain.value = g; split.connect(v, ch).connect(an); });
      return { an, db: new Float32Array(an.frequencyBinCount) };
    };
    parts.push(spectrum(0.5, 0.5), spectrum(0.5, -0.5), spectrum(1, 0), spectrum(0, 1));
    if (ahead) {
      if (ctx.state !== 'running') await ctx.resume();
      if (gen !== captureGen || audio.readyState === 'ended') { cleanup(); return; }
      dl = ctx.createDelay(5); dl.delayTime.value = ahead / 1000;
      src.connect(dl).connect(ctx.destination);
      state.refDelay = dl;
    }
    state.lookAhead = ahead;
    state.refSrc = src;
    const binHz = ctx.sampleRate / 4096, melody = new SongMelody();
    state.refTimer = setInterval(() => {
      for (const p of parts) p.an.getFloatFrequencyData(p.db);
      onRefPitch(melody.pitch(...parts.map((p) => p.db), binHz));
    }, 20);
    state.refNode = split;
    audio.onended = stopCapture;
    state.refTrack = audio;
    $('capture').textContent = 'Stop song pitch';
  } catch (err) {
    if (gen === captureGen && !state.refTrack) cleanup();
    throw err;
  } finally {
    if (gen === captureGen) capturing = false;
  }
}

function stopCapture() {
  captureGen++; capturing = false;
  if (state.rec) finishRec('stop');
  if (state.refTrack) state.refTrack.stop();
  if (state.refNode) state.refNode.disconnect();
  if (state.refSrc) state.refSrc.disconnect();
  if (state.refDelay) state.refDelay.disconnect();
  clearInterval(state.refTimer);
  state.refTrack = state.refNode = state.refSrc = state.refDelay = state.refTimer = null;
  state.lookAhead = 0;
  state.ref.pitch = null; state.ref.trace = []; state.ref.recent = [];
  $('capture').textContent = 'Live song pitch';
}

// the live song pitch trails the audio by about half the FFT window plus the median filter
const REF_DELAY_MS = 90;
const lookAheadMs = () => (state.refTrack && state.lookAhead) || 0;
// ms between Spotify's reported position and what you hear: speakers/Bluetooth, plus the look-ahead delay
const heardDelay = () => (state.track ? state.outDelay + lookAheadMs() : 0);

// Lyrics say when the singer sings: Live song pitch outside those times is the band (intros, solos, the gap after a
// line), so it isn't drawn or used as the note to match. No synced lyrics (or no song clock): everything counts.
const lyricLines = () => (state.chart && state.chart.lines && state.chart.lines.some((l) => l.text) && state.chart.lines) || state.lyrics;
const winCache = new WeakMap();
// a duet chart: the song pitch counts while EITHER singer sings (the chart object only holds his part's lines)
const duetCache = new WeakMap();
function voiceLines() {
  const c = state.chart, lines = lyricLines();
  if (!c || lines !== c.lines || !(c.parts > 1) || !c.src) return lines;
  let d = duetCache.get(c);
  if (!d) { try { d = duetLines(c.src, c); } catch (_) { d = c.lines; } duetCache.set(c, d); }
  return d;
}
function refSung(s) {
  const lines = voiceLines();
  if (s == null || !lines || !lines.length) return true;
  let w = winCache.get(lines);
  if (!w) { w = singingWindows(lines); winCache.set(lines, w); }
  return !w.length || sungAt(w, s);
}

// the song pitch you're hearing right now (with look-ahead, the one found lookAhead ms ago)
function refHeardNow() {
  const la = lookAheadMs();
  if (!la) return state.ref.pitch && refSung(state.ref.pitch.s) ? state.ref.pitch.midi : null;
  const tr = state.ref.trace, t = performance.now() - la;
  let lo = 0, hi = tr.length - 1, k = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (tr[mid].wall <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
  return k >= 0 && t - tr[k].wall < 60 && refSung(tr[k].s) ? tr[k].midi : null;
}

function onRefPitch(midi) {
  const ref = state.ref, now = performance.now();
  // median of the last 5 frames (100 ms): a mix flickers between voice and instruments
  ref.recent.push(midi == null ? NaN : midi);
  if (ref.recent.length > 5) ref.recent.shift();
  const good = ref.recent.filter((m) => !isNaN(m)).sort((a, b) => a - b);
  ref.pitch = good.length >= 3 ? { midi: good[good.length >> 1] } : null;
  // its place in the song (the lyrics' clock, offset included), to tell singing from the band
  const at = songPos();
  const spot = state.track && !state.exerciseMode; // songPos takes the speaker lag off only for Spotify's clock
  if (ref.pitch && at != null) ref.pitch.s = at + (spot ? state.outDelay : 0) + lookAheadMs() - REF_DELAY_MS;
  if (ref.pitch) ref.trace.push({ wall: now, midi: ref.pitch.midi, s: ref.pitch.s });
  while (ref.trace.length && now - ref.trace[0].wall > PAST_MS + lookAheadMs() + 500) ref.trace.shift();
  // song-time history (without the offset) for auto-sync
  const song = songPos();
  if (song != null && ref.pitch) {
    // the tab capture hears the song before you do (speaker delay, and the look-ahead), so undo that here
    const early = (spot ? state.outDelay : 0) + lookAheadMs();
    ref.hist.push({ raw: song - state.offset + early - REF_DELAY_MS, midi: ref.pitch.midi });
    recFrame(song - state.offset + early - REF_DELAY_MS, ref.pitch.midi);
    while (ref.hist.length && ref.hist[ref.hist.length - 1].raw - ref.hist[0].raw > 30000) ref.hist.shift();
    if (ref.hist.length > 1600) ref.hist.splice(0, ref.hist.length - 1500); // looping a line never spans 30 s
  }
}

// ---------------------------------------------------------------- make notes from this song
// While the song plays, every song-pitch frame is kept by its Spotify position (20 ms buckets; a later pass over
// the same moment replaces it, so skipping back is fine). When the song ends or changes, or he presses Finish, the
// frames become notes (notes.js) with the synced lyrics, saved as that song's chart. Only numbers, never audio.
function recFrame(raw, midi) {
  const r = state.rec;
  if (!r || !state.track || state.exerciseMode || state.track.id !== r.track.id || songPaused() || raw < 0) return;
  if (r.track.durationMs && raw > r.track.durationMs) return; // past the end (repeat-one before the next poll)
  const k = Math.round(raw / STEP_MS);
  r.frames.set(k, midi);
  (r.since || (r.since = new Set())).add(k); // written since the last Spotify poll: dropped if that poll shows a jump
  if (!r.lyrics && state.lyrics && state.shownId === r.track.id) r.lyrics = state.lyrics;
}
function recProgress() {
  const r = state.rec; if (!r) return;
  const heard = r.frames.size ? new Set([...r.frames.keys()].map((k) => Math.floor(k * STEP_MS / 5000))).size * 5000 : 0; // 5 s blocks heard
  const dur = r.track.durationMs || 0, mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  $('rec-status').textContent = `Writing down “${r.track.name}”: ${mmss(Math.min(heard, dur || heard))}${dur ? ' of ' + mmss(dur) : ''} heard. Let it play to the end, or press Finish.`;
}
let recStarting = false;
async function startRec() {
  if (recStarting || state.rec) return;
  if (!state.track || state.exerciseMode) { $('rec-status').textContent = 'Play the song on Spotify first (connect Spotify above), then press this.'; return; }
  recStarting = true;
  try {
    if (!state.refTrack) {
      if (capturing) { $('rec-status').textContent = 'Already waiting for tab sharing — try again once it starts.'; return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { $('rec-status').textContent = 'This needs Chrome or Edge on a computer (sharing a tab’s audio).'; return; }
      try { await captureSong(); } catch (e) { $('rec-status').textContent = e.name === 'NotAllowedError' ? 'Not started: pick the Spotify tab and tick “Share tab audio”.' : e.message; return; }
    }
    if (!state.refTrack) { $('rec-status').textContent = 'Tab sharing stopped before notes started.'; return; }
    if (!state.track || state.exerciseMode) { $('rec-status').textContent = 'Play the song on Spotify first (connect Spotify above), then press this.'; return; }
    state.rec = { track: Object.assign({}, state.track), frames: new Map(), lyrics: state.shownId === state.track.id ? state.lyrics : null };
    $('rec-notes').textContent = 'Finish notes';
    recProgress();
    state.recTimer = setInterval(recProgress, 1000);
  } finally { recStarting = false; }
}
// why: 'button' (he pressed Finish), 'end' (the song changed or ended), 'stop' (tab sharing stopped)
function finishRec(why) {
  const r = state.rec; if (!r) return;
  state.rec = null; clearInterval(state.recTimer);
  $('rec-notes').textContent = 'Make notes from this song';
  const frames = [...r.frames].map(([k, m]) => [k * STEP_MS, m]);
  const res = chartFromFrames(frames, { lines: r.lyrics, artist: r.track.firstArtist || r.track.artist, title: r.track.name });
  if (!res.text) {
    $('rec-status').textContent = `Too little singing heard in “${r.track.name}” to make notes (${res.notes} notes)` + (why === 'stop' ? ': the tab sharing stopped.' : '. Let more of the song play next time.');
    return;
  }
  // the song is still the one on screen (Spotify may answer "nothing" for a moment while it's paused or between devices)
  const playing = r.track.id === (state.track ? state.track.id : state.shownId);
  useChart(res.text, 'notes from the song', playing ? undefined : r.track, true);
  // the notes sit at the song's own times: an offset saved for an older chart or the lyrics would shift them
  if (playing && daily) try { localStorage.removeItem('offset_' + r.track.id); } catch (_) { /* ignore */ }
  else if (playing) setOffset(0);
  if (!playing || !state.track) try { localStorage.removeItem('offset_' + r.track.id); } catch (_) { /* ignore */ }
  $('rec-status').textContent = `Made ${res.notes} notes for “${r.track.name}”` + (res.lyrics ? ' with the lyrics' : ' (no synced lyrics found, so notes only)') +
    (playing ? '. They show from now on; use Auto-sync or the offset slider if they sit a little early or late.' : '. They load when it plays again.');
}
$('rec-notes').onclick = () => (state.rec ? finishRec('button') : startRec());

// Find the offset that best lines the chart up with what the singer is actually singing.
function autoSync() {
  const hist = state.ref.hist;
  if (!state.chart) return 'Load or make a chart first.';
  if (hist.length < 150) return 'Turn on Live song pitch and let a few lines of singing play first.';
  const score = (off) => {
    let hit = 0;
    for (const p of hist) {
      // the song is heard in its own key: compare with the chart before the key shift
      const t = targetAt(p.raw + off), tgt = t == null ? null : t - (state.key || 0);
      if (tgt != null) { const d = ((p.midi - tgt) % 12 + 12) % 12; if (d < 0.5 || d > 11.5) hit++; }
    }
    return hit / hist.length;
  };
  let best = 0, bestScore = -1;
  const scores = [];
  for (let off = -3000; off <= 3000; off += 20) {
    const sc = score(off); scores.push(sc);
    if (sc > bestScore) { bestScore = sc; best = off; }
  }
  scores.sort((a, b) => a - b);
  const median = scores[scores.length >> 1];
  if (bestScore < 0.2 || bestScore < median * 1.5) return `Couldn't find a clear match (best ${Math.round(bestScore * 100)}% of the singing). Try again during a clearer vocal part.`;
  setOffset(best);
  return `Synced: offset ${best > 0 ? '+' : ''}${best} ms (${Math.round(bestScore * 100)}% of the singer's pitch lines up with the notes).`;
}

function setOffset(ms) {
  state.offset = ms;
  $('offset').value = ms; $('offset-v').textContent = ms;
  try {
    localStorage.setItem('offset', String(ms));
    // charts differ per song; 0 (the default) needs no entry, so songs played once don't leave one behind forever
    if (state.track && !state.exerciseMode) { if (ms) localStorage.setItem('offset_' + state.track.id, String(ms)); else localStorage.removeItem('offset_' + state.track.id); }
  } catch (_) { /* ignore */ }
}

// ---------------------------------------------------------------- loop a line
// resolves true as soon as the page is visible again, false if it is still hidden after `ms`
function backWithin(ms) {
  if (!document.hidden) return Promise.resolve(true);
  return new Promise((res) => {
    const on = () => { if (!document.hidden) { clearTimeout(t); document.removeEventListener('visibilitychange', on); res(true); } };
    const t = setTimeout(() => { document.removeEventListener('visibilitychange', on); res(!document.hidden); }, ms);
    document.addEventListener('visibilitychange', on);
  });
}

async function jumpTo(song, lp = null) {
  // Spotify position that you'll hear as `song`. Don't add the speaker/look-ahead delay: Spotify starts playing
  // `raw` now and you hear it that much later, so the lead-in would be cut short by the delay.
  let raw = song - state.offset;
  if (state.track && !state.exerciseMode) {
    raw = Math.max(0, raw); // Spotify can't go before the start (a line near 0:00): the clock must not either
    const tr = state.track;
    // Spotify's seek acts on whatever plays NOW: if he skipped to another song since the last poll, a loop jump
    // would seek that song. Ask first and leave another song alone (the next poll shows it). A failed check goes ahead.
    let np;
    try { np = await sp.nowPlaying(); } catch (e) { if (e.retryAfterMs || e.loggedOut) throw e; np = undefined; } // rate limit: no seek now
    if (np === null || (np && np.id !== tr.id) || !state.track || state.track.id !== tr.id) return;
    if (lp && (state.loop !== lp || state.exerciseMode)) return;
    const at = performance.now();
    const from = tr.isPlaying ? tr.progressMs + (at - tr.at) : tr.progressMs; // where Spotify was before the seek
    await sp.seek(raw);
    if (!state.track || state.track.id !== tr.id) return;
    state.track.progressMs = raw; state.track.at = performance.now();
    state.seekGuard = { until: state.track.at + 5000, from, fromAt: at };
  } else if (state.manualClock != null) {
    state.manualClock = performance.now() - raw;
  }
}

function toggleLoop() {
  if (state.loop) { state.loop = null; $('loop').textContent = 'Loop line'; return; }
  const lines = shown.lines, l = lines && lines[shown.i];
  if (!l) return;
  const words = lineWords(l);
  const last = words.length ? words[words.length - 1].end : l.end;
  state.loop = { start: l.t, end: Math.max(l.t + 1000, last), busy: false };
  $('loop').textContent = 'Stop loop';
}

// also when the page isn't drawn (Spotify's window in front pauses requestAnimationFrame): the loop still jumps back
setInterval(() => { if (state.loop) checkLoop(songPos()); }, 100);
function checkLoop(song) {
  const lp = state.loop;
  if (!lp || lp.busy || song == null || song < lp.end + 500 || document.hidden) return;
  if (performance.now() < pollPauseUntil || performance.now() < (lp.waitUntil || 0)) return; // Spotify said "too many requests": no calls; the loop waits
  lp.busy = true;
  jumpTo(lp.start - 1500, lp)
    .catch((e) => {
      // rate limited: keep the loop and jump when Spotify lets us (an alert and a lost loop before)
      if (e.retryAfterMs) { pollPauseUntil = performance.now() + e.retryAfterMs; $('sp-status').textContent = e.message; return; }
      if (e.loggedOut) {
        const notify = pollTimer !== 0 || !$('sp-on').hidden;
        onSpotifyLoggedOut(e);
        if (notify) alert(e.message);
        return;
      }
      // a slow answer, a Wi-Fi blip, Spotify's own trouble: the loop stays and tries again (a pop-up mid-line before)
      if (e.temporary || e instanceof TypeError) { lp.waitUntil = performance.now() + 2000; $('sp-status').textContent = 'Spotify didn’t answer; the loop tries again…'; return; }
      if (state.loop !== lp) return;
      state.loop = null; $('loop').textContent = 'Loop line'; alert(e.message);
    })
    .finally(() => { lp.busy = false; });
}

// ---------------------------------------------------------------- progress over time
const SESSION = Date.now();
function loadHistory() {
  try {
    const h = JSON.parse(localStorage.getItem('history') || '[]');
    // an older or damaged value must not stop the summary from opening
    return Array.isArray(h) ? h.filter((r) => r && Number.isFinite(r.pct) && Number.isFinite(r.at)) : [];
  } catch (_) { return []; }
}
// a saved number, or `d` when it's missing or not a number (damaged storage must not turn the song clock into NaN)
function num(v, d = 0) { return v != null && v !== '' && Number.isFinite(+v) ? +v : d; }

function runLabel() {
  return state.exerciseMode ? (state.chart?.title || 'Exercise') : (state.track && state.track.name) || state.chart?.title || 'Your chart';
}
// One record per run (a pass of a song or exercise from a cleared score): pressing Y again on the same run updates it,
// a second run of the same song or exercise in this visit is a record of its own.
function runStats() {
  let good = 0, tot = 0, near = 0, sum = 0;
  for (const h of state.hits.values()) { tot++; if (h.good / h.total > 0.5) good++; near += h.near; sum += h.sum; }
  let pct = tot ? good / tot : 0;
  // "Hear it, sing it back": notes found out of the notes to sing that have gone by (silent ones count), as the summary says
  const echo = state.chart && state.chart.echo ? echoStats(state.chart.notes, state.hits, songPos()) : null;
  if (echo) pct = echo.matched / echo.notes.length;
  return { pct, tot, near, sum, echo };
}
function saveSession() {
  const { pct, tot, near, sum, echo } = runStats();
  const song = state.runSong || runLabel();
  const run = state.runId || 0;
  const hist = loadHistory().filter((r) => !(r.session === SESSION && (r.run != null ? r.run === run : r.song === song)));
  hist.push({ session: SESSION, run, at: Date.now(), song, pct, notes: echo ? echo.notes.length : tot, bias: near ? sum / near : 0 });
  try { localStorage.setItem('history', JSON.stringify(hist.slice(-200))); } catch (_) { /* ignore */ }
}
// The score starts over (new song, exercise, part, chart or clock): a run with enough singing goes into Progress first,
// so stopping or switching an exercise (they never end by themselves) doesn't lose it when Y wasn't pressed.
function newRun() {
  if (state.chart && state.hits.size >= 5) saveSession();
  state.hits.clear(); put('score', '–');
  state.runId = (state.runId || 0) + 1; state.runSong = null;
}

// He leaves the app or the page in the middle of a run (Home, the screen off, the tab closed): Android may end the app
// before he's back, and its own update restarts it. So the run so far goes into Progress; if he carries on, the same
// record is brought up to date.
function keepRun() { if (state.chart && state.hits.size >= 5) saveSession(); }
document.addEventListener('visibilitychange', () => { if (document.hidden) keepRun(); });
window.addEventListener('pagehide', keepRun);

function showHistory(add) {
  const hist = loadHistory().filter((r) => r.notes >= 5);
  if (hist.length < 2) return;
  add('h3', 'Your recent practice');
  const ul = add('ul', '');
  for (const r of hist.slice(-6).reverse()) {
    const li = document.createElement('li');
    li.textContent = `${new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}  ${r.song}: ${Math.round(r.pct * 100)}%`;
    ul.append(li);
  }
  // trend: last 5 sessions vs the 5 before
  const pcts = hist.map((r) => r.pct);
  if (pcts.length >= 6) {
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const recent = avg(pcts.slice(-5)), before = avg(pcts.slice(-10, -5));
    const d = Math.round((recent - before) * 100);
    add('p', d > 2 ? `Up ${d} points on your earlier sessions. Nice.` : d < -2 ? `Down ${-d} points on your earlier sessions (harder songs count too).` : 'Holding steady compared with your earlier sessions.');
  }
}

// ---------------------------------------------------------------- practice summary
// Vibrato on held notes: smooth the cents trace, count crossings of its own mean.
// "Hear it, sing it back": per note to sing (every one already past `upTo`, sung or not), did he find it, how long it
// took (first moment he then stayed within 50¢ for 150 ms, from the note's start; a glide through it doesn't count)
// and how far off he was otherwise. Returns null when there's nothing to report.
const HOLD_MS = 150;
function echoStats(notes, hits, upTo) {
  if (upTo == null && hits && hits.size) {
    let maxT = 0;
    for (const [k, h] of hits) {
      const n = notes[k];
      if (n) maxT = Math.max(maxT, n.t + n.dur);
      if (h && h.trace && h.trace.length >= 2) maxT = Math.max(maxT, h.trace[h.trace.length - 2]);
    }
    upTo = maxT;
  }
  const out = [];
  for (const n of notes) {
    if (n.listen || n.free) continue;
    const h = hits.get(n.i);
    if (upTo != null ? n.t + n.dur > upTo : !h) continue; // not over yet (a note still being sung isn't a miss)
    let found = null, runStart = null;
    const tr = h ? h.trace : [];
    for (let i = 0; i + 1 < tr.length; i += 2) {
      if (i > 0 && tr[i] - tr[i - 2] > 80) runStart = null;
      if (Math.abs(tr[i + 1]) < 50) {
        if (runStart == null) runStart = tr[i];
        if (tr[i] - runStart >= HOLD_MS) { found = Math.max(0, runStart - n.t); break; }
      } else runStart = null;
    }
    out.push({ k: n.i, midi: n.midi, sung: !!h, ok: !!h && h.good / h.total > 0.5, found, off: h && h.near ? h.sum / h.near : null });
  }
  if (!out.length) return null;
  out.sort((a, b) => a.k - b.k);
  const times = out.filter((x) => x.found != null).map((x) => x.found).sort((a, b) => a - b);
  return { notes: out, matched: out.filter((x) => x.found != null).length, median: times.length ? times[Math.floor(times.length / 2)] : null };
}
function noteName(m) { return NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1); }

function vibratoStats(hits) {
  let long = 0, count = 0, rate = 0, depth = 0;
  for (const h of hits.values()) {
    const tr = h.trace, n = tr.length / 2;
    if (n < 80) continue;
    const dur = (tr[tr.length - 2] - tr[0]) / 1000;
    if (dur < 0.6) continue;
    long++;
    const c = [];
    for (let i = 0; i < n; i++) {
      let s = 0, k = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) { s += tr[2 * j + 1]; k++; }
      c.push(s / k);
    }
    // slow drift and steps within the note (sliding up to it, a held note going flat) out: around a ~0.4 s moving
    // average, not the note's overall mean (a drift or step left whole wobbles on one side of it, uncounted)
    const w = Math.max(5, Math.round(0.2 / (dur / n)));
    const res = c.map((v, i) => { let s = 0, k = 0; for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) { s += c[j]; k++; } return v - s / k; });
    const sorted = [...res].sort((a, b) => a - b);
    const d = (sorted[Math.floor(n * 0.95)] - sorted[Math.floor(n * 0.05)]) / 2;
    // crossings with a little hysteresis (noise near the middle isn't a wobble), rate over the crossings' own span
    // (whole half-wobbles: counting over the note's length was off by up to a crossing, +-0.6 Hz on short notes)
    const band = Math.max(3, d * 0.3), at = [];
    let side = 0;
    res.forEach((v, i) => { const sd = v > band ? 1 : v < -band ? -1 : 0; if (sd && side && sd !== side) at.push(tr[2 * i]); if (sd) side = sd; });
    const r = at.length >= 3 ? (at.length - 1) / 2 / ((at[at.length - 1] - at[0]) / 1000) : 0;
    if (r >= 3.5 && r <= 9 && d >= 12) { count++; rate += r; depth += d; }
  }
  if (!long) return null;
  return { long, count, rate: count ? rate / count : 0, depth: count ? depth / count : 0 };
}

function showSummary() {
  if ($('summary').open) return;
  const box = $('summary-body');
  box.textContent = '';
  const add = (tag, text, cls) => { const el = document.createElement(tag); el.textContent = text; if (cls) el.className = cls; box.append(el); return el; };
  if (!state.chart || !state.hits.size) {
    add('p', 'Sing along with a chart (loaded, generated or the warm-up) and the summary fills in here.');
  } else {
    const notes = state.chart.notes;
    let good = 0, tot = 0, near = 0, sum = 0, sq = 0;
    const perLine = state.chart.lines.map((l) => ({ text: l.text, good: 0, tot: 0, near: 0, sum: 0, sq: 0 }));
    for (const [k, h] of state.hits) {
      const n = notes[k];
      if (!n) continue;
      const li = state.chart.lines.findIndex((l) => n.t >= l.t && n.t < l.end);
      const ok = h.good / h.total > 0.5;
      tot++; good += ok; near += h.near; sum += h.sum; sq += h.sq;
      if (li >= 0) { const L = perLine[li]; L.tot++; L.good += ok; L.near += h.near; L.sum += h.sum; L.sq += h.sq; }
    }
    const bias = near ? sum / near : 0;
    const spread = near ? Math.sqrt(Math.max(0, sq / near - bias * bias)) : 0;
    add('p', `${Math.round((100 * good) / tot)}% of ${tot} notes on pitch.`, 'big');
    add('p', Math.abs(bias) < 8 ? `No overall flat/sharp tendency (${Math.round(bias) || 0}¢ on average).`
      : `You tend to sing ${bias < 0 ? 'flat' : 'sharp'}: ${Math.abs(bias).toFixed(0)}¢ on average.`);
    add('p', `Steadiness: notes wobble ±${spread.toFixed(0)}¢ around your average (under ±20¢ is very steady; vibrato raises it).`);
    const vib = vibratoStats(state.hits);
    if (vib) add('p', vib.count
      ? `Vibrato on ${vib.count} of ${vib.long} long notes: about ${vib.rate.toFixed(1)} wobbles per second, ±${vib.depth.toFixed(0)}¢ deep (classical singers sit around 5–7 per second).`
      : `No vibrato on your ${vib.long} long notes (straight tone).`);
    const echo = state.chart.echo ? echoStats(notes, state.hits, songPos()) : null;
    if (echo) {
      add('p', `Pitch matching: you found ${echo.matched} of ${echo.notes.length} notes` + (echo.median != null ? `, usually within ${(echo.median / 1000).toFixed(1)} s of starting.` : '.'));
      const miss = echo.notes.filter((x) => x.found == null || x.found > 600 || !x.ok);
      if (miss.length) {
        add('h3', 'Notes to work on');
        const ul = add('ul', '');
        miss.slice(0, 6).forEach((x) => {
          const li = document.createElement('li');
          const offTxt = x.off != null && Math.abs(x.off) >= 15 ? `mostly ${x.off < 0 ? 'flat' : 'sharp'} by ${Math.abs(x.off).toFixed(0)}¢` : '';
          li.textContent = noteName(x.midi) + ': ' + (!x.ok && offTxt ? offTxt : x.found != null ? `found it after ${(x.found / 1000).toFixed(1)} s` : !x.sung ? 'not sung' : 'not matched');
          ul.append(li);
        });
      } else add('p', 'Every note found quickly. Try it with the key moved up or down (Key +/−) to stretch your range.');
    }
    const rows = echo ? [] : perLine.filter((L) => L.tot).map((L) => ({ ...L, pct: L.good / L.tot, b: L.near ? L.sum / L.near : 0 }));
    const weak = rows.filter((L) => L.pct < 0.9);
    if (rows.length && !weak.length) add('p', 'Every line you sang was at least 90% on pitch.');
    if (weak.length) {
      add('h3', 'Lines to work on');
      const ul = add('ul', '');
      weak.sort((a, b) => a.pct - b.pct).slice(0, 5).forEach((L) => {
        const li = document.createElement('li');
        li.textContent = `${Math.round(L.pct * 100)}%  “${L.text || '…'}”` + (Math.abs(L.b) >= 15 ? ` (${L.b < 0 ? 'flat' : 'sharp'} ${Math.abs(L.b).toFixed(0)}¢)` : '');
        ul.append(li);
      });
    }
  }
  if (state.chart && state.hits.size) saveSession();
  showHistory(add);
  $('summary').showModal();
}



// ---------------------------------------------------------------- output delay calibration
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function click(ctx, t) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = 2000;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.6, t + 0.001); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
  o.connect(g).connect(state.clickOut || ctx.destination); o.start(t); o.stop(t + 0.04); // clickOut: test hook
}

// Speakers: play clicks and find them in the mic signal. Returns output delay in ms.
async function measureWithMic() {
  if (!state.micSrc) throw new Error('Start the mic first.');
  // the mic would hear the drone in the quiet lead-in and raise the click threshold to the click's own level
  if (droneOsc) { droneOsc.stop(); droneOsc = null; state.drone = null; $('drone').textContent = 'Drone'; }
  if (guide) { guide.stop(); guide = null; } // (updateGuide stays quiet while calibrating)
  const ctx = state.ctx;
  const tap = new AudioWorkletNode(ctx, 'tap-processor');
  const blocks = [];
  tap.port.onmessage = (e) => blocks.push(e.data);
  const mute = ctx.createGain(); mute.gain.value = 0;
  const src = state.micSrc;
  src.connect(tap); tap.connect(mute).connect(ctx.destination);
  // 0.8 s apart, each click looked for up to 0.75 s after it: Bluetooth speaker + mic round trips run 300-700 ms
  // (with 0.45 s, one over ~405 ms was found in the NEXT click's window: 550 ms measured as 100)
  const t0 = ctx.currentTime + 0.6, gap = 0.8, n = 8, look = 0.75;
  for (let i = 0; i < n; i++) click(ctx, t0 + i * gap);
  await sleep((0.6 + n * gap + 0.6) * 1000);
  try { src.disconnect(tap); } catch (_) { /* already gone */ }
  tap.disconnect();
  try { tap.port.postMessage({ stop: 1 }); } catch (_) { /* already */ }
  if (state.micSrc !== src) throw new Error('Mic disconnected during the test: start the mic and try again.');
  const sr = ctx.sampleRate;
  // noise floor from the quiet lead-in
  const quiet = [];
  for (const b of blocks) if (b.t < t0 - 0.05) for (const v of b.x) quiet.push(Math.abs(v));
  quiet.sort((a, b) => a - b);
  const floor = quiet.length ? quiet[Math.floor(quiet.length * 0.99)] : 0.01;
  const th = Math.max(0.02, floor * 4);
  const delays = [];
  for (let i = 0; i < n; i++) {
    const ts = t0 + i * gap;
    let hit = null;
    for (const b of blocks) {
      if (b.t + 128 / sr < ts || b.t > ts + look) continue;
      for (let k = 0; k < b.x.length && hit == null; k++) if (Math.abs(b.x[k]) > th && b.t + k / sr >= ts && b.t + k / sr <= ts + look) hit = b.t + k / sr;
      if (hit != null) break;
    }
    if (hit != null) delays.push((hit - ts) * 1000);
  }
  state.calDelays = delays.slice(); // for debugging
  if (delays.length < 5) throw new Error("Couldn't hear the clicks. With headphones on, use the tap test instead.");
  delays.sort((a, b) => a - b);
  // the round trip includes the mic's own input delay; take that off
  return Math.max(0, delays[delays.length >> 1] - (state.micLatency ?? 10));
}

// Headphones: tap along with clicks; your taps line up with when you hear them.
async function measureWithTaps() {
  // match measureWithMic: silence the drone and guide tone before the tap clicks play
  if (droneOsc) { droneOsc.stop(); droneOsc = null; state.drone = null; $('drone').textContent = 'Drone'; }
  if (guide) { guide.stop(); guide = null; }
  const ctx = await audioCtx();
  if (ctx.state !== 'running') await ctx.resume();
  // 0.8 s apart: a tap is matched to the click up to 0.1 s after it (tapping a little early) or 0.7 s before it
  // (Bluetooth headphones lag 150-500 ms; with 0.6 s and the nearest click, a 400 ms lag matched the NEXT click: 0 ms)
  const t0 = ctx.currentTime + 0.8, gap = 0.8, n = 12;
  for (let i = 0; i < n; i++) click(ctx, t0 + i * gap);
  state.tapClicks = { t0, gap, n }; // lets tests tap on time
  const taps = [];
  const onTap = (e) => {
    if (e.type !== 'pointerdown' && (e.repeat || e.metaKey || e.ctrlKey || e.altKey)) return;
    if (e.type === 'pointerdown' || e.code === 'Space' || (e.key || '').toLowerCase() === 't') { e.preventDefault(); taps.push(ctx.currentTime); }
  };
  addEventListener('keydown', onTap, true);
  const btn = $('tap-pad'); btn.hidden = false; btn.addEventListener('pointerdown', onTap);
  try { await sleep((0.8 + n * gap + 0.4) * 1000); }
  finally { removeEventListener('keydown', onTap, true); btn.removeEventListener('pointerdown', onTap); btn.hidden = true; }
  // match each tap to the nearest click, skip the first 4 while you find the beat
  const d = [];
  for (const t of taps) {
    const i = Math.floor((t - t0 + 0.1) / gap);
    if (i >= 4 && i < n) d.push((t - (t0 + i * gap)) * 1000);
  }
  if (d.length < 5) throw new Error('Not enough taps. Press Space (or the Tap button) on every click.');
  d.sort((a, b) => a - b);
  return Math.max(0, d[d.length >> 1]);
}

function setOutDelay(ms) {
  state.outDelay = Math.round(ms);
  $('outdelay-v').textContent = state.outDelay;
  try { localStorage.setItem('outDelay', String(state.outDelay)); } catch (_) { /* ignore */ }
}

let calibrating = false;
async function runCalibration(fn, label) {
  if (calibrating) return; // a second click would play a second click train and match the wrong taps
  calibrating = true; hearMic();
  const st = $('cal-status');
  st.textContent = label;
  try { const ms = await fn(); setOutDelay(ms); st.textContent = `Output delay set to ${Math.round(ms)} ms.`; }
  catch (e) { st.textContent = e.message; }
  finally { calibrating = false; hearMic(); }
}

// ---------------------------------------------------------------- reference tones
let droneOsc = null, guide = null, guideStarting = false;
function toneVoice(ctx) {
  const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), g2 = ctx.createGain();
  g2.gain.value = 0.3; o2.connect(g2).connect(g);
  o.connect(g); g.gain.value = 0; g.connect(ctx.destination);
  o.start(); o2.start();
  return {
    set(midi, on) {
      const f = 440 * Math.pow(2, (midi - 69) / 12), t = ctx.currentTime;
      if (midi != null) { o.frequency.setTargetAtTime(f, t, 0.005); o2.frequency.setTargetAtTime(2 * f, t, 0.005); }
      g.gain.setTargetAtTime(on ? 0.12 : 0, t, 0.02);
    },
    stop() { g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(() => { o.stop(); o2.stop(); }, 200); },
  };
}

let droneStarting = false;
async function toggleDrone() {
  if (droneStarting) return; // a double click while the audio starts would leave a second drone playing
  if (droneOsc) { droneOsc.stop(); droneOsc = null; state.drone = null; $('drone').textContent = 'Drone'; return; }
  if (calibrating || state.rangeFind) return; // never play the drone into the mic during calibration or Find my range
  droneStarting = true;
  try {
    const ctx = await audioCtx(); if (ctx.state !== 'running') await ctx.resume();
    if (calibrating || state.rangeFind) return; // calibration or Find my range began while audio was waking up
    state.drone = +$('drone-note').value;
    droneOsc = toneVoice(ctx); droneOsc.set(state.drone, true);
    $('drone').textContent = 'Stop drone';
  } finally { droneStarting = false; }
}

// guide tone: plays the chart's melody so you can learn it (use headphones)
// Echo exercises ("Hear it, sing it back"): the page plays each listen note, then stays quiet while you sing it back,
// whether or not the guide tone is on (hearing it while you sing would make it a copy, not pitch matching).
function listenAt(song) {
  if (!state.chart || !state.chart.echo || song == null) return null;
  const n = state.chart.notes[noteIndexAt(song)];
  return n && n.listen && song >= n.t && song < n.t + n.dur ? n.midi : null;
}
async function updateGuide(song) {
  const echo = !!(state.chart && state.chart.echo);
  const want = (echo || $('guide').checked) && state.chart && song != null && !songPaused() && !document.hidden && !state.rangeFind && !calibrating; // paused Spotify / hidden page / measuring: no tone
  if (!want) { if (guide) { guide.stop(); guide = null; } return; }
  if (!guide) {
    // frames keep coming while the audio context starts; make only one voice
    if (guideStarting) return;
    guideStarting = true;
    try {
      const ctx = await audioCtx();
      const chartNow = state.chart, songNow = songPos();
      const echoNow = !!(chartNow && chartNow.echo);
      if (!((echoNow || $('guide').checked) && chartNow && songNow != null && !songPaused() && !document.hidden && !state.rangeFind && !calibrating)) return;
      if (!guide) guide = toneVoice(ctx);
      song = songNow;
    } finally { guideStarting = false; }
  }
  const echoNow = !!(state.chart && state.chart.echo);
  // the tone is heard outDelay ms after it's played (calibrated: Bluetooth, speakers): play it that much early
  // (the melody guide too: with 250 ms headphones it was heard 250 ms after the note, so following it sang late)
  const t = echoNow ? listenAt(song + (state.outDelay || 0)) : targetAt(song + (state.outDelay || 0));
  guide.set(t, t != null);
}
// the tone is set from the drawing loop, which stops when the page is hidden: never leave it sounding then
setInterval(() => { if (guide && document.hidden) updateGuide(songPos()); }, 100);
// An exercise waits while the page is hidden (another tab or app, the phone's screen off): its tones stop then, so
// "Hear it, sing it back" would otherwise count every note played meanwhile as not sung.
document.addEventListener('visibilitychange', () => {
  if (!state.exerciseMode || state.manualClock == null) { state.exHiddenAt = null; return; }
  if (document.hidden) state.exHiddenAt = performance.now();
  else if (state.exHiddenAt != null) { state.manualClock += performance.now() - state.exHiddenAt; state.exHiddenAt = null; }
});

// ---------------------------------------------------------------- song clock
function songPos() {
  const tr = state.exerciseMode ? null : state.track; // an exercise runs on its own clock, even with Spotify on
  if (tr) return (tr.isPlaying ? tr.progressMs + (performance.now() - tr.at) : tr.progressMs) + state.offset - heardDelay();
  if (state.manualClock != null) return performance.now() - state.manualClock + state.offset;
  return null;
}

// (an exercise waits while the page is hidden: nothing sung then is scored against notes it will still play)
function songPaused() { return !!(state.exerciseMode ? state.exHiddenAt != null : state.track && !state.track.isPlaying); }

// Fold a sung pitch into the octave of the target so any voice range can match.
let foldOn = true;
function fold(midi, target) {
  if (!foldOn) return midi;
  return midi - 12 * Math.round((midi - target) / 12);
}

// ... and between the chart's notes, into the octave that suits the notes around it (null: no notes near)
function byNotes(midi, song) { return foldOn && state.chart && song != null ? foldNear(midi, song, state.chart.notes) : null; }

function scoreFrame(song, midi) {
  const k = noteIndexAt(song);
  const n = state.chart.notes[k];
  if (!n || song >= n.t + n.dur || n.free) return;
  if (!state.hits.size) state.runSong = runLabel();
  const h = state.hits.get(k) || { good: 0, total: 0, near: 0, sum: 0, sq: 0, trace: [] };
  const c = (fold(midi, n.midi) - n.midi) * 100;
  // song time went back (Loop line, a seek): keep only this pass, or vibrato is counted over several passes
  // (Spotify's small corrections can move the clock back up to ~100 ms: that's not a new pass)
  if (h.trace.length && song < h.trace[h.trace.length - 2] - 300) h.trace = [];
  if (h.trace.length < 2000) h.trace.push(song, c); // flat [t, cents, t, cents...] for vibrato analysis
  h.total++;
  if (Math.abs(c) < 50) h.good++;
  if (Math.abs(c) < 150) { h.near++; h.sum += c; h.sq += c * c; } // bias/steadiness ignore wrong notes
  state.hits.set(k, h);
}

// ---------------------------------------------------------------- drawing
const cv = $('roll');
const g = cv.getContext('2d');
let viewLo = 48, viewHi = 72; // MIDI range shown, eased toward what's on screen

function resize() {
  // the stage fills the window below the header, whose height changes when it wraps
  document.documentElement.style.setProperty('--hdr', document.querySelector('header').offsetHeight + 'px');
  const dpr = devicePixelRatio || 1;
  cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
// the roll's box changes size with the layout (stage view, settings column, phone rotation)
if (window.ResizeObserver) { const ro = new ResizeObserver(resize); ro.observe(cv.parentElement); ro.observe(document.querySelector('header')); }

function frame() {
  requestAnimationFrame(frame);
  const W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  const song = songPos();
  const nowX = W * (PAST_MS / (PAST_MS + FUTURE_MS));
  const pxPerMs = W / (PAST_MS + FUTURE_MS);

  // pick vertical range from visible targets, else from the voice
  const visible = [];
  if (state.chart && song != null) {
    for (const n of state.chart.notes) if (n.t + n.dur > song - PAST_MS && n.t < song + FUTURE_MS && (!n.free || n.listen)) visible.push(n);
  }
  let lo, hi;
  if (visible.length) {
    lo = Math.min(...visible.map((n) => n.midi)) - 3; hi = Math.max(...visible.map((n) => n.midi)) + 3;
    // keep your own pitch dot on screen when you're a few notes off (it's folded to within 6 semitones)
    if (state.pitch) {
      const tg = songTarget(song), by = tg == null ? byNotes(state.pitch.midi, song) : null;
      const m = tg != null ? fold(state.pitch.midi, tg) : by != null ? by : state.pitch.midi;
      if (Math.abs(m - (lo + hi) / 2) < 24) { lo = Math.min(lo, m - 2); hi = Math.max(hi, m + 2); }
    }
  } else if (state.pitch || state.ref.pitch) {
    const m = (state.pitch || state.ref.pitch).midi;
    lo = m - 9; hi = m + 9;
  } else { lo = viewLo; hi = viewHi; }
  if (hi - lo < 14) { const c = (hi + lo) / 2; lo = c - 7; hi = c + 7; }
  viewLo += (lo - viewLo) * 0.08; viewHi += (hi - viewHi) * 0.08;
  const y = (m) => H - ((m - viewLo) / (viewHi - viewLo)) * H;
  const rowH = H / (viewHi - viewLo);

  g.clearRect(0, 0, W, H);
  // semitone grid
  g.font = '11px system-ui'; g.textBaseline = 'middle';
  for (let m = Math.floor(viewLo); m <= Math.ceil(viewHi); m++) {
    const pc = ((m % 12) + 12) % 12;
    const black = [1, 3, 6, 8, 10].includes(pc);
    g.fillStyle = black ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)';
    g.fillRect(0, y(m + 0.5), W, rowH - 1);
    if (pc === 0 || pc === 5 || pc === 9 || rowH > 16) {
      g.fillStyle = '#5b6375'; g.fillText(NAMES[pc] + (Math.floor(m / 12) - 1), 6, y(m));
    }
  }
  // now line
  g.fillStyle = 'rgba(94,234,212,0.5)'; g.fillRect(nowX - 1, 0, 2, H);

  // target notes (the song's melody, scrolling in from the right)
  if (song != null) {
    for (const n of visible) {
      const x0 = nowX + (n.t - song) * pxPerMs, x1 = nowX + (n.t + n.dur - song) * pxPerMs;
      const idx = n.i;
      const h = state.hits.get(idx);
      const active = song >= n.t && song < n.t + n.dur;
      if (n.listen) {
        // a note to listen to: outlined, not scored
        g.strokeStyle = '#94a3b8'; g.lineWidth = 2; g.globalAlpha = active ? 1 : 0.6;
        g.beginPath(); g.roundRect ? g.roundRect(x0, y(n.midi) - rowH * 0.42, Math.max(3, x1 - x0), rowH * 0.84, Math.min(6, rowH / 3)) : g.rect(x0, y(n.midi) - rowH * 0.42, Math.max(3, x1 - x0), rowH * 0.84);
        g.stroke(); g.globalAlpha = 1;
      } else {
        g.fillStyle = n.golden ? '#f59e0b' : (h && h.good / h.total > 0.5 ? '#22c55e' : '#6366f1');
        g.globalAlpha = active ? 1 : 0.75;
        roundRect(x0, y(n.midi) - rowH * 0.42, Math.max(3, x1 - x0), rowH * 0.84, Math.min(6, rowH / 3));
        g.globalAlpha = 1;
      }
      if (x1 - x0 > 14 && n.text.trim()) {
        g.fillStyle = '#e8eaf0'; g.fillText(n.text.trim(), x0 + 3, y(n.midi) - rowH * 0.9);
      }
    }
  }

  // the singer's pitch trace (wall-clock based so it scrolls even with no song)
  const now = performance.now();
  g.lineWidth = 3; g.lineJoin = 'round'; g.lineCap = 'round';
  const centre = (viewLo + viewHi) / 2;
  const place = (midi, tgt, by) => (tgt != null ? fold(midi, tgt) : foldOn && by != null ? by : foldOn && visible.length ? fold(midi, centre) : midi);
  // live song pitch (from the shared tab), drawn under your own trace
  g.strokeStyle = 'rgba(165,180,252,0.8)'; g.lineWidth = 5;
  let rp = null;
  const la = lookAheadMs(); // with look-ahead, what was found now is heard la ms from now
  for (const p of state.ref.trace) {
    if (!refSung(p.s)) { rp = null; continue; } // the band between sung lines: not drawn
    const x = nowX - (now - la - p.wall) * pxPerMs;
    const yy = y(state.pitch && foldOn ? fold(p.midi, state.pitch.midi) : p.midi);
    if (rp && p.wall - rp.wall < 80 && Math.abs(yy - rp.y) < rowH * 4) { g.beginPath(); g.moveTo(rp.x, rp.y); g.lineTo(x, yy); g.stroke(); }
    rp = { wall: p.wall, x, y: yy };
  }
  g.lineWidth = 3;
  let prev = null;
  for (const p of state.trace) {
    const x = nowX - (now - p.wall) * pxPerMs;
    const yy = y(place(p.midi, p.tgt, p.by));
    const on = p.tgt != null && Math.abs(fold(p.midi, p.tgt) - p.tgt) < 0.5;
    if (prev && p.wall - prev.wall < 60 && Math.abs(yy - prev.y) < rowH * 4 && p.tgt === prev.tgt) {
      g.strokeStyle = on ? '#dcfce7' : '#f472b6';
      g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(x, yy); g.stroke();
    }
    prev = { wall: p.wall, x, y: yy, tgt: p.tgt };
  }
  if (state.pitch) {
    const tgt = songTarget(song);
    g.fillStyle = '#f472b6'; g.beginPath(); g.arc(nowX, y(place(state.pitch.midi, tgt, tgt == null ? byNotes(state.pitch.midi, song) : null)), 7, 0, Math.PI * 2); g.fill();
  }

  drawReadout(song);
  drawLyrics(song);
  checkLoop(song);
  updateGuide(song);
}

function roundRect(x, y0, w, h, r) {
  g.beginPath(); g.roundRect ? g.roundRect(x, y0, w, h, r) : g.rect(x, y0, w, h); g.fill();
}

// index of the last chart note starting at or before `song`
function noteIndexAt(song) {
  const notes = state.chart.notes;
  let lo = 0, hi = notes.length - 1, k = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (notes[mid].t <= song) { k = mid; lo = mid + 1; } else hi = mid - 1; }
  return k;
}

// what you should be singing now: the chart note, else the live song pitch
function songTarget(song) {
  const t = targetAt(song);
  if (t != null) return t;
  if (listenAt(song) != null) return null; // listening, not singing: no target from the drone or the song
  const heard = refHeardNow();
  if (heard != null) return heard;
  return state.drone;
}

function targetAt(song) {
  if (!state.chart || song == null) return null;
  const n = state.chart.notes[noteIndexAt(song)];
  return n && song < n.t + n.dur && !n.free ? n.midi : null;
}

// Write to the page only when something changed: the readout runs every frame.
const shownText = new Map();
function put(id, text, html) {
  if (shownText.get(id) === text) return;
  shownText.set(id, text);
  if (html) $(id).innerHTML = text; else $(id).textContent = text;
}

// "+12¢ vs C", or whole semitones when you're on another note: "3 semitones low vs C"
function centsLabel(cents, tgt) {
  const vs = tgt != null ? ' vs ' + NAMES[((Math.round(tgt) % 12) + 12) % 12] : '';
  if (tgt != null && Math.abs(cents) >= 50) {
    const st = Math.round(cents / 100);
    if (st) return `${Math.abs(st)} semitone${Math.abs(st) > 1 ? 's' : ''} ${st < 0 ? 'low' : 'high'}${vs}`;
  }
  const cr = Math.round(cents) || 0;
  return (cr > 0 ? '+' : '') + cr + '¢' + vs;
}

function drawReadout(song) {
  const p = state.shown;
  const needle = $('needle');
  if (!p) {
    // not singing: don't leave the last reading up; name the note to sing when there is one
    const t = songTarget(song);
    put('note', '–'); put('hz', '– Hz'); put('cents', t != null ? 'sing ' + NAMES[((Math.round(t) % 12) + 12) % 12] : '');
    needle.style.opacity = 0.25; return;
  }
  const tgt = songTarget(song);
  // big letter is always what you're singing; the needle compares to the song's note when there is one
  const near = Math.round(p.midi);
  const cents = tgt != null ? (fold(p.midi, tgt) - tgt) * 100 : (p.midi - near) * 100;
  const pc = ((near % 12) + 12) % 12;
  put('note', `${NAMES[pc]}<sub>${Math.floor(near / 12) - 1}</sub>`, true);
  const c = Math.max(-50, Math.min(50, cents));
  needle.style.left = (50 + c) + '%';
  needle.style.opacity = 1;
  needle.style.background = Math.abs(cents) < 10 ? '#22c55e' : Math.abs(cents) < 25 ? '#eab308' : '#f472b6';
  put('cents', centsLabel(cents, tgt));
  put('hz', p.f.toFixed(1) + ' Hz');

  if (state.chart && state.hits.size) {
    let good = 0, tot = 0;
    for (const h of state.hits.values()) { tot++; if (h.good / h.total > 0.5) good++; }
    put('score', Math.round((good / tot) * 100) + '%  (' + good + '/' + tot + ' notes)');
  }
}

// Word timings for a line: real ones when the source has them, otherwise an estimate
// spread over a plausible sung length, weighted by characters.
function lineWords(l) {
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

let shown = { lines: null, i: -2 }, wordEls = [];
function drawLyrics(song) {
  // a chart made without lyrics has only blank lines: show the song's own lyrics then
  const lines = lyricLines();
  const curEl = $('lyr-cur'), nextEl = $('lyr-next'), cd = $('lyr-count');
  if (!lines || !lines.length || song == null) {
    if (shown.i !== -2) { curEl.textContent = ''; nextEl.textContent = ''; cd.textContent = ''; shown = { lines: null, i: -2 }; }
    return;
  }
  let i = lines.findIndex((l) => song < l.end);
  if (i < 0) i = lines.length - 1;
  // skip empty instrumental-gap lines: show the next sung line instead
  while (i < lines.length - 1 && !lines[i].text) i++;
  const cur = lines[i];
  if (shown.lines !== lines || shown.i !== i) {
    shown = { lines, i };
    curEl.textContent = '';
    wordEls = lineWords(cur).map((w) => {
      const el = document.createElement('span'); el.className = 'w'; el.textContent = w.text; el._p = -1;
      curEl.append(el); return el;
    });
    const next = lines.slice(i + 1).find((l) => l.text);
    nextEl.textContent = next ? next.text : '';
  }
  // smooth per-word wipe
  const ws = lineWords(cur);
  for (let k = 0; k < ws.length; k++) {
    const w = ws[k];
    const p = Math.round(Math.max(0, Math.min(1, (song - w.t) / Math.max(1, w.end - w.t))) * 200) / 2;
    if (p !== wordEls[k]._p) { wordEls[k]._p = p; wordEls[k].style.setProperty('--p', p + '%'); }
  }
  // countdown dots before a line that follows a long gap
  const wait = cur.t - song;
  let pi = i - 1;
  while (pi >= 0 && !lines[pi].text) pi--; // an empty gap marker isn't singing
  const prevEnd = pi >= 0 ? lineWords(lines[pi]).slice(-1)[0].end : 0;
  const dots = wait > 0 && wait < 3000 && cur.t - prevEnd > 2500 ? Math.ceil(wait / 1000) : 0;
  const txt = '●'.repeat(dots);
  if (cd.textContent !== txt) cd.textContent = txt;
  curEl.style.opacity = wait > 0 ? 0.6 : 1;
}

// ---------------------------------------------------------------- spotify
let polling = false, pollPauseUntil = 0;
let pollTimer = 0;
async function pollSpotify() {
  if (polling) return; // a slow answer must not be overtaken by (and then overwrite) a newer one
  if (NATIVE && document.hidden) return; // the phone app in the background: no Spotify calls (battery, data)
  if (performance.now() < pollPauseUntil) return; // Spotify said "too many requests"
  polling = true;
  try {
    const np = await sp.nowPlaying();
    $('sp-status').textContent = '';
    if (!np) {
      // Spotify answers "nothing" for a moment between devices, after an ad, or when it stops.
      // Keep the song's chart, lyrics and score: if the same song comes back, carry on with it.
      if (state.track || !state.shownId) $('np').innerHTML = '<span class="hint">Nothing playing</span>';
      state.track = null;
      return;
    }
    const old = state.track;
    const changed = state.shownId !== np.id;
    // Spotify's position comes with network jitter. Small disagreements are blended in
    // gradually so lyrics and notes don't twitch; real jumps (seeks) snap immediately.
    if (!changed && old && old.id === np.id && old.isPlaying && np.isPlaying) {
      const predicted = old.progressMs + (np.at - old.at);
      const diff = np.progressMs - predicted;
      // Just after we seek (Loop line), Spotify can still report the old position for a moment:
      // ignore answers far from where we jumped to, or the loop would fire again and stutter.
      const sg = state.seekGuard;
      const stale = sg && np.at < sg.until && Math.abs(np.progressMs - (sg.from + (np.at - sg.fromAt))) < 1000;
      if (stale && Math.abs(diff) > 1000) np.progressMs = predicted;
      else if (Math.abs(diff) < 500) np.progressMs = predicted + diff * 0.2;
    }
    // making notes: pitch heard since the last poll was placed by the guessed position; if Spotify now says it jumped
    // (a seek on another device, a skip back, repeat-one), those frames sit at the wrong times: drop them
    const rec = state.rec;
    if (rec && !changed && old && old.id === np.id && rec.track.id === np.id) {
      if (old.isPlaying && np.isPlaying && rec.since && Math.abs(np.progressMs - (old.progressMs + (np.at - old.at))) >= 1000) {
        for (const k of rec.since) rec.frames.delete(k);
      }
      rec.since = new Set();
    }
    // the same song from the start again (repeat-one, "previous"): a run of its own, not mixed into the first one's score
    const was = state.lastAt;
    const again = !changed && !state.exerciseMode && !state.loop && was && was.id === np.id && Number.isFinite(np.progressMs) && Number.isFinite(was.ms) && np.progressMs < 5000 && was.ms > np.progressMs + 15000
      && !(state.seekGuard && np.at < state.seekGuard.until);
    state.lastAt = { id: np.id, ms: np.progressMs };
    state.track = np;
    if (again) newRun();
    if (changed) onTrackChange(np);
    else if (!old) showNowPlaying(np); // the same song is back after a gap
  } catch (e) {
    $('sp-status').textContent = e.message;
    if (e.retryAfterMs) pollPauseUntil = performance.now() + e.retryAfterMs;
    if (e.loggedOut) onSpotifyLoggedOut(e);
  } finally {
    polling = false;
  }
}

function onSpotifyLoggedOut(e) { // spotify.js logged out: stop polling, show Connect again
  $('sp-status').textContent = e.message;
  clearInterval(pollTimer); pollTimer = 0;
  if (state.loop) { state.loop = null; $('loop').textContent = 'Loop line'; }
  if (state.track && state.track.isPlaying) {
    const now = performance.now();
    state.track.progressMs += now - state.track.at;
    state.track.isPlaying = false;
    state.track.at = now;
  }
  $('sp-setup').hidden = false; $('sp-on').hidden = true; $('clock-row').hidden = false;
}

function showNowPlaying(np) {
  const el = $('np'); el.textContent = '';
  if (np.art) { const img = document.createElement('img'); img.src = np.art; img.alt = ''; el.append(img); }
  const box = document.createElement('div');
  const t = document.createElement('div'); t.className = 't'; t.textContent = np.name;
  const a = document.createElement('div'); a.className = 'a'; a.textContent = np.artist;
  box.append(t, a); el.append(box);
}

const LYRICS_RETRY = 'Lyrics lookup failed; trying again in 15 s…';
const LYRICS_RETRY_MS = 15000;
let lyricsSeq = 0;
async function onTrackChange(np) {
  const seq = ++lyricsSeq;
  if (state.rec && state.rec.track.id !== np.id) finishRec('end'); // the song ended or he skipped: write its notes
  state.shownId = np.id;
  showNowPlaying(np);
  // during an exercise leave everything alone; leaving it loads this song's chart, key, offset and lyrics
  if (state.exerciseMode) return;
  newRun();
  state.ref.hist = []; state.ref.trace = []; state.loop = null; $('loop').textContent = 'Loop line'; // trace: the last song's song times mean nothing now
  let savedOff = null, savedKey = null;
  try { savedOff = localStorage.getItem('offset_' + np.id); savedKey = localStorage.getItem('key_' + np.id); } catch (_) { /* ignore */ }
  // offsets belong to a song's chart/lyrics; another song's offset would put this one out of sync
  setOffset(num(savedOff));
  state.lyrics = null;
  state.chart = loadChartFor(np.id);
  if (state.pendingChart) { // loaded while nothing was playing (or shown): it's for this song, over any older chart
    try { localStorage.removeItem('part_' + np.id); } catch (_) { /* ignore */ } // loaded while nothing was playing: it's for this song
    try { const c = parseUltraStar(state.pendingChart); c.src = state.pendingChart; state.chart = c; localStorage.setItem('chart_' + np.id, state.pendingChart); } catch (_) { /* shown, not saved */ }
  }
  state.pendingChart = null;
  showParts();
  setKey(Math.max(-12, Math.min(12, Math.round(num(savedKey)))));
  const looking = state.chart ? `Chart loaded for this song (${state.chart.notes.length} notes).` : 'No chart for this song yet. Looking up synced lyrics…';
  $('us-status').textContent = looking;
  // the lookup's answer replaces only its own "Looking up…" line, never a newer message (e.g. "Made … for <the
  // previous song>" from a chart that finished meanwhile)
  const stillOurs = () => $('us-status').textContent === looking;
  // a failed lookup (a network blip at the song's start, or just after the phone woke up) is tried once more 15 s later
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const lyrics = await fetchSyncedLyrics(np);
      if (lyricsSeq !== seq || state.shownId !== np.id || state.exerciseMode) return; // the song changed or an exercise started while we waited
      state.lyrics = lyrics;
      if (!state.chart && (attempt ? $('us-status').textContent === LYRICS_RETRY : stillOurs())) $('us-status').textContent = state.lyrics ? 'Synced lyrics found (LRCLIB). Load an UltraStar chart to see the notes ahead.' : 'No synced lyrics found for this song.';
      return;
    } catch (_) {
      if (lyricsSeq !== seq || state.shownId !== np.id || state.exerciseMode) return;
      if (attempt) { if (!state.chart && $('us-status').textContent === LYRICS_RETRY) $('us-status').textContent = 'Lyrics lookup failed.'; return; }
      if (!state.chart && stillOurs()) $('us-status').textContent = LYRICS_RETRY;
      await new Promise((r) => setTimeout(r, LYRICS_RETRY_MS));
      if (lyricsSeq !== seq || state.shownId !== np.id || state.exerciseMode || state.lyrics) return;
    }
  }
}

function loadChartFor(id) {
  try {
    const t = localStorage.getItem('chart_' + id);
    if (!t) return null;
    const c = parseUltraStar(t, { part: num(localStorage.getItem('part_' + id)) || 1 });
    c.src = t;
    return c;
  } catch (_) { return null; }
}
// Duet charts: choose whose part to sing (remembered per Spotify track). Hidden for one-singer charts and exercises.
function showParts() {
  const c = state.chart, row = $('part-row');
  if (!c || !(c.parts > 1) || !c.src || state.exerciseMode) { row.hidden = true; return; }
  const sel = $('part');
  sel.innerHTML = '';
  c.partNames.forEach((name, i) => { const o = document.createElement('option'); o.value = String(i + 1); o.textContent = name; sel.appendChild(o); });
  sel.value = String(c.part || 1);
  row.hidden = false;
}
$('part').onchange = (e) => {
  const c = state.chart; if (!c || !c.src) return;
  const part = +e.target.value;
  try {
    const next = parseUltraStar(c.src, { part });
    next.src = c.src;
    newRun();
    state.chart = next;
    applyKey();
    state.loop = null; $('loop').textContent = 'Loop line';
    if (state.track) try { localStorage.setItem('part_' + state.track.id, String(part)); } catch (_) { /* ignore */ }
    $('us-status').textContent = `Singing ${next.partNames[part - 1]} (${next.notes.length} notes).`;
  } catch (err) { $('us-status').textContent = err.message; }
  e.target.blur(); // keys (L/A/M…) go back to the app
};

// ---------------------------------------------------------------- wiring
$('start').onclick = () => startMic().catch((e) => {
  micLine('Mic error: ' + e.message);
  // the phone app with the mic refused (Android stops asking after two refusals): offer its settings page
  if (NATIVE && NATIVE.openSettings && e.name === 'NotAllowedError') {
    micLine('The app isn’t allowed to use the mic. ');
    const b = document.createElement('button'); b.id = 'mic-settings'; b.textContent = 'Open app settings';
    b.onclick = () => NATIVE.openSettings();
    $('lat').append(b);
  }
});
$('capture').onclick = () => (state.refTrack ? stopCapture() : captureSong().catch((e) => { if (e.name !== 'NotAllowedError') alert(e.message); }));
window.__captureSong = captureSong; // lets tests feed a synthetic stream
window.__songTarget = () => songTarget(songPos()); // for tests
window.__songPos = () => songPos(); // for the tests (tests/e2e/review18.cjs)
window.__vibratoStats = (h) => vibratoStats(h); // for the tests (tests/e2e/vibrato-summary.cjs)
$('fold').onchange = (e) => { foldOn = e.target.checked; };
$('mic-pick').onchange = async (e) => {
  const sel = e.target, id = sel.value, label = id && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.replace(/ \(not connected\)$/, '') : '';
  saveMic(id ? { id, label } : null);
  micHint();
  sel.blur(); // keys go back to the app
  if (state.node) { stopMic('Switching mic…'); await startMic().catch((err) => { micLine('Mic error: ' + err.message); }); }
};
// Start mic was pressed before his mic was plugged in, so the default one is on: when it turns up, change over to it (the
// list showed it as chosen while the phone's own mic was still the one heard, and "Mic on" can't be pressed again).
async function micsChanged() {
  await fillMics();
  if (!state.node || !state.micMissing || micStarting || !findMic(await listMics(), savedMic())) return;
  if (!state.node || !state.micMissing || micStarting) return; // a second event meanwhile
  stopMic('Switching mic…');
  await startMic().catch((err) => { micLine('Mic error: ' + err.message); });
}
$('mic-refresh').onclick = micsChanged;
window.SHMicsChanged = micsChanged; // the phone app: "Nearby devices" was just allowed, so the headset may be listed now
if (navigator.mediaDevices && 'ondevicechange' in navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', micsChanged);
fillMics();
$('gate').oninput = (e) => {
  put('gate-v', (+e.target.value).toFixed(3));
  if (state.node) state.node.port.postMessage({ gate: +e.target.value });
};
$('hear').onchange = hearMic;
$('hear-vol').oninput = (e) => { put('hear-v', e.target.value); hearMic(); };
$('offset').oninput = (e) => setOffset(+e.target.value);
$('loop').onclick = toggleLoop;
$('key-down').onclick = () => setKey((state.key || 0) - 1);
$('key-up').onclick = () => setKey((state.key || 0) + 1);
$('summary-btn').onclick = showSummary;
$('sync').onclick = () => { $('sync-status').textContent = autoSync(); };
$('clock').onclick = () => {
  if (state.exerciseMode) { leaveExercise(); return; }
  // a new clock is a new time base: old auto-sync samples would point at the wrong offset
  state.ref.hist = [];
  if (state.manualClock == null) {
    state.manualClock = performance.now(); $('clock').textContent = 'Stop clock'; newRun();
    // the login expired in the middle of a song: that song's time went on counting and the clock did nothing
    if (state.track && !sp.isLoggedIn()) { state.track = null; state.shownId = null; }
  }
  else { state.manualClock = null; $('clock').textContent = 'Start clock'; state.loop = null; $('loop').textContent = 'Loop line'; }
};
// Key shift: move every chart note by whole semitones to suit your voice.
function applyKey() {
  if (state.chart) {
    const k = state.key || 0;
    for (const n of state.chart.notes) { if (n.orig == null) n.orig = n.midi; n.midi = n.orig + k; }
  }
  showKeyFit();
}
// fitted: the key was worked out for this exercise (its fit + his saved shift, maybe clamped): don't save it back as
// his shift, or a clamp at +-12 would quietly shrink the shift for every other exercise
function setKey(k, fitted) {
  k = Math.max(-12, Math.min(12, Math.round(+k) || 0)); // as saved keys are read back (Key + pressed 15 times was +15, then +12)
  state.key = k;
  $('key-v').textContent = (k > 0 ? '+' : '') + k;
  applyKey();
  if (state.track && !state.exerciseMode) try { if (k) localStorage.setItem('key_' + state.track.id, String(k)); else localStorage.removeItem('key_' + state.track.id); } catch (_) { /* ignore */ }
  // exercises share one key (moved to suit your voice once, it stays for every exercise)
  // (with a measured range each exercise gets its own fitting key; Key +/- then moves all of them by the same amount)
  if (state.exerciseMode && !fitted) try {
    if (state.exFit != null) { const a = k - state.exFit; if (a) localStorage.setItem('key_ex_adj', String(a)); else localStorage.removeItem('key_ex_adj'); }
    else localStorage.setItem('key_exercises', String(k));
  } catch (_) { /* ignore */ }
}

// forTrack: the Spotify song the chart is for (default: the one playing now). A chart made for a song that has
// since ended is saved for that song only, not shown on the next one. Loaded with nothing playing while logged in:
// kept until Spotify reports a song, then saved for it (instead of being thrown away).
// byItself: a “Make notes” job that finished on its own: today's practice carries on, and the chart waits for its end.
function useChart(text, label, forTrack, byItself = false) {
  // nothing playing for a moment (paused a while, ad, device switch) but a song still shown: the chart is for that song
  const shown = !state.track && state.shownId && !state.exerciseMode ? { id: state.shownId, name: $('np').querySelector('.t')?.textContent || 'that song' } : null;
  const tr = forTrack === undefined ? state.track || shown : forTrack;
  try {
    const chart = parseUltraStar(text);
    chart.src = text;
    if (tr && tr.id !== (state.track ? state.track.id : state.shownId)) {
      let ok = true;
      try { localStorage.setItem('chart_' + tr.id, text); localStorage.removeItem('part_' + tr.id); } catch (_) { ok = false; }
      $('us-status').textContent = ok ? `Made “${chart.title || label}” for “${tr.name}” (the song changed meanwhile): it loads when that song plays.`
        : `Made “${chart.title || label}” for “${tr.name}”, but couldn’t save it: browser storage is full.`;
      return;
    }
    if (byItself && daily) {
      const id = (state.track || tr || {}).id;
      let kept = true;
      if (id) try { localStorage.setItem('chart_' + id, text); localStorage.removeItem('part_' + id); } catch (_) { kept = false; }
      else {
        if (sp.isLoggedIn()) state.pendingChart = text;
        if (state.preExercise) Object.assign(state.preExercise, { chart, key: 0, offset: 0 });
        else if (!state.exerciseMode) { state.chart = chart; setKey(0); setOffset(0); }
      }
      $('us-status').textContent = kept ? `Made “${chart.title || label}”: it’s there when the practice ends.` : `Made “${chart.title || label}”, but couldn’t save it: browser storage is full.`;
      return;
    }
    if (state.exerciseMode || daily) leaveExercise(); // back to the song's key and offset first
    newRun();
    state.chart = chart;
    state.loop = null; $('loop').textContent = 'Loop line'; // a loop of the old chart's line would jump to its times
    state.pendingChart = null;
    if (state.track) try { localStorage.removeItem('part_' + state.track.id); } catch (_) { /* ignore */ }
    showParts();
    applyKey();
    const forId = state.track ? state.track.id : tr && tr.id === state.shownId ? tr.id : null;
    if (!state.track && forId) try { localStorage.removeItem('part_' + forId); } catch (_) { /* ignore */ }
    let saved = !!forId;
    if (forId) try { localStorage.setItem('chart_' + forId, text); } catch (_) { saved = false; }
    const waiting = !forId && sp.isLoggedIn();
    if (waiting) state.pendingChart = text;
    $('us-status').textContent = `Loaded “${state.chart.title || label}” (${state.chart.notes.length} notes)` +
      (saved ? ', saved for this Spotify track.' : forId ? ' (couldn’t save it for this song: browser storage is full).'
        : waiting ? '. Play the song on Spotify: it’s saved for the next song that starts.' : '. Press Start clock when the song starts.');
  } catch (err) { $('us-status').textContent = err.message; }
}
// ---------------------------------------------------------------- exercises
// Built-in warm-ups (examples/*.txt) on their own clock, with a short count-in. Works with or without Spotify.
let daily = null; // today's practice while it runs
let exerciseLoad = 0;
// the songs and carols in the order for the season (builtinSongs), the group that leads first
{
  const sel = $('exercise'), order = builtinSongs(window.__today || new Date());
  const at = (o) => order.indexOf(o.value);
  const groups = [...sel.querySelectorAll('optgroup')];
  for (const gr of groups) [...gr.children].sort((a, b) => at(a) - at(b)).forEach((o) => gr.append(o));
  groups.sort((a, b) => at(a.children[0]) - at(b.children[0])).forEach((gr) => sel.append(gr));
}
async function startExercise(file, made = null) { // made: a chart's text made by the page (file is '' then)
  const ticket = ++exerciseLoad;
  let text = made;
  if (text == null) {
    const r = await fetch(file);
    if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
    text = await r.text();
  }
  if (ticket !== exerciseLoad || $('exercise').value !== file) return; // changed your mind while it loaded
  const chart = parseUltraStar(text);
  // remember what to go back to when there's no Spotify song to reload it from
  if (!state.exerciseMode) state.preExercise = { chart: state.chart, key: state.key || 0, offset: state.offset, clock: state.manualClock };
  newRun(); // the song's or the previous exercise's run, before the new chart replaces it
  state.exerciseMode = true;
  state.chart = chart;
  showParts();
  setKey(exerciseKeyFor(chart), true);
  // it was made to fit his range already: key 0, and Key +/- still counts from the shift he has saved
  if (made && myRange) { let adj = 0; try { adj = num(localStorage.getItem('key_ex_adj')); } catch (_) { /* ignore */ } state.exFit = -Math.max(-12, Math.min(12, adj)); setKey(0, true); }
  state.loop = null; $('loop').textContent = 'Loop line'; state.ref.hist = [];
  state.manualClock = performance.now() - (chart.notes[0].t - 2000); // first note 2 s from now
  state.exHiddenAt = document.hidden ? performance.now() : null;
  state.offset = 0; $('offset').value = 0; $('offset-v').textContent = '0'; // not saved: the song keeps its offset
  $('clock').textContent = 'Stop exercise';
  showStage();
  autoGuide(!!chart.melody);
  const how = chart.echo ? 'Listen to each outlined note, then sing it back'
    : chart.melody ? `Sing along with the melody${state.guideAuto ? ' (guide tone on for this song; untick “guide tone” under Tuner to sing alone; headphones keep the mic from hearing it)' : ''}`
      : 'Sing along';
  $('us-status').textContent = `${chart.melody ? (isCarol(file) ? 'Carol' : 'Song') : 'Exercise'}: “${chart.title}” (${chart.notes.length} notes). ${how}; Y for the summary. Pick “—” to go back to the song.`;
}
// Carols (#MELODY:yes charts) have no song to sing with, so the guide tone plays their melody: ticked for the carol
// only, never saved as his setting, and unticked again when he leaves it (unless he ticked or unticked it himself)
function autoGuide(on) {
  const g = $('guide');
  if (on && !g.checked) { g.checked = true; state.guideAuto = true; }
  else if (!on && state.guideAuto) { g.checked = false; state.guideAuto = false; }
}

function leaveExercise() {
  if (daily) endDaily(); // stopped part way
  if (!state.exerciseMode) { $('exercise').value = ''; return; }
  exerciseLoad++;
  newRun(); // still on the exercise's chart and clock: it goes into Progress as it stands
  state.exerciseMode = false;
  $('exercise').value = '';
  autoGuide(false);
  const pre = state.preExercise || { chart: null, key: 0, offset: 0, clock: null };
  state.preExercise = null;
  state.exFit = null;
  state.loop = null; $('loop').textContent = 'Loop line'; state.ref.hist = [];
  state.manualClock = pre.clock;
  $('clock').textContent = state.manualClock == null ? 'Start clock' : 'Stop clock';
  if (sp.isLoggedIn()) {
    // reload the song's chart, key, offset and lyrics now, or when Spotify next reports a song
    state.shownId = null; state.chart = null; state.lyrics = null;
    if (state.track) onTrackChange(state.track);
    else $('us-status').textContent = 'Back to the song: waiting for Spotify.';
  } else {
    state.chart = pre.chart; setKey(pre.key); setOffset(pre.offset); showParts();
    $('us-status').textContent = state.chart ? `Back to “${state.chart.title || 'your chart'}”.` : 'No chart loaded.';
  }
}

// the key an exercise starts in: fitted to his range when he has measured it (plus his own Key +/- on top), else the
// one key all exercises share
function exerciseKeyFor(chart) {
  const clamp = (k) => Math.max(-12, Math.min(12, Math.round(k)));
  let saved = 0;
  if (myRange) {
    state.exFit = exerciseKey(chart.notes.filter((n) => !n.free).map((n) => (n.orig != null ? n.orig : n.midi)), myRange);
    try { saved = num(localStorage.getItem('key_ex_adj')); } catch (_) { /* ignore */ }
    return clamp(state.exFit + clamp(saved));
  }
  state.exFit = null;
  try { saved = num(localStorage.getItem('key_exercises')); } catch (_) { /* ignore */ }
  return clamp(saved);
}

// ---------------------------------------------------------------- find my range
// About a minute: hold your lowest comfortable note, slide up, hold your highest. Only held notes count (range.js).
const RANGE_MS = 60000;
const rangeText = (r) => `${rangeNote(r.lo)}–${rangeNote(r.hi)} (${((r.hi - r.lo) / 12).toFixed(1)} octaves), closest to ${voiceType(r)}`;
function showRange() {
  $('range-status').textContent = myRange ? `Your range: ${rangeText(myRange)}. Exercises start in a key that fits it.`
    : 'About a minute: then exercises start in a key that suits your voice.';
}
function rangeFrame(now, midi) {
  const rf = state.rangeFind, lo = rf.lo, hi = rf.hi;
  rf.add(now, midi);
  if (rf.lo != null && (rf.lo !== lo || rf.hi !== hi)) {
    $('range-status').textContent = `Lowest ${rangeNote(rf.lo)} · highest ${rangeNote(rf.hi)} so far. Slide on up and hold your top note, then press Done.`;
  }
}
function cancelRange(msg) {
  const rf = state.rangeFind;
  if (!rf) return;
  clearTimeout(rf.timer);
  state.rangeFind = null;
  hearMic();
  newsBar();
  $('range-btn').textContent = 'Find my range';
  $('range-status').textContent = msg;
}
function finishRange() {
  const rf = state.rangeFind;
  if (!rf) return;
  clearTimeout(rf.timer);
  state.rangeFind = null;
  hearMic();
  newsBar();
  $('range-btn').textContent = 'Find my range';
  const r = rf.result();
  if (!r) {
    $('range-status').textContent = 'I didn’t hear enough held notes. Try again: hold your lowest note for a moment, slide up, and hold your highest.' + (myRange ? ` (Still using ${rangeNote(myRange.lo)}–${rangeNote(myRange.hi)}.)` : '');
    return;
  }
  myRange = r;
  try { localStorage.setItem('range', JSON.stringify({ lo: r.lo, hi: r.hi, at: Date.now() })); localStorage.removeItem('key_ex_adj'); } catch (_) { /* ignore */ }
  showRange();
  if (state.exerciseMode && state.chart) setKey(exerciseKeyFor(state.chart), true);
  else showKeyFit();
}
$('range-btn').onclick = () => {
  if (state.rangeFind) { finishRange(); return; }
  if (calibrating) { $('range-status').textContent = 'Measuring the delay: start Find my range when that’s done.'; return; }
  if (!state.node) { $('range-status').textContent = 'Start the mic first, then press Find my range.'; return; }
  // the mic would hear the page's own tones as held notes (no echo cancelling here): exercise and drone off, guide quiet
  let stopped = '';
  if (state.exerciseMode || daily) { leaveExercise(); stopped = 'Exercise stopped. '; }
  if (droneOsc) { droneOsc.stop(); droneOsc = null; state.drone = null; $('drone').textContent = 'Drone'; stopped += 'Drone off. '; }
  state.rangeFind = new RangeFinder();
  hearMic();
  newsBar();
  state.rangeFind.timer = setTimeout(finishRange, RANGE_MS);
  $('range-btn').textContent = 'Done';
  $('range-status').textContent = stopped + 'Pause any music. Sing your lowest comfortable note and hold it, then slide slowly up to your highest comfortable note and hold that. No straining.';
};
showRange();

// A song chart with many notes outside his range (in every octave): offer the key that fits.
function showKeyFit() {
  const el = $('key-fit');
  if (!el) return;
  el.textContent = ''; el.hidden = true;
  if (!myRange || !state.chart || state.exerciseMode) return;
  const k = state.key || 0;
  const f = songKeyFit(state.chart.notes.filter((n) => !n.free).map((n) => (n.orig != null ? n.orig : n.midi) + k), myRange);
  if (!f || f.suggest == null || Math.abs(k + f.suggest) > 12) return;
  const to = k + f.suggest;
  el.append(`${Math.round(f.at0 * 100)}% of this chart is outside your range (${rangeNote(myRange.lo)}–${rangeNote(myRange.hi)}). `);
  const b = document.createElement('button');
  b.textContent = `Use key ${to > 0 ? '+' : ''}${to}`;
  b.onclick = () => setKey(to);
  el.append(b);
  el.hidden = false;
}

$('exercise').onchange = (e) => {
  if (daily) endDaily(); // he picked something else: that instead
  if (!e.target.value) { leaveExercise(); return; }
  // (it keeps the guide tone quiet, so a carol or "sing it back" would play nothing, and would hear his song as his range)
  if (state.rangeFind) cancelRange('Find my range stopped for the exercise.');
  startExercise(e.target.value).catch((err) => { $('us-status').textContent = 'Could not load the exercise: ' + err.message; });
};

// ---------------------------------------------------------------- today's practice (practice.js)
// The steps start one after another by themselves, each on the exercise list's own machinery; a banner over the notes says
// which one it is and what's next. A day counts once more than half of it was sung.
const REST_MS = 3000; // between two steps (each then starts 2 s before its first note)
function dailyDays() { try { return practice.readDays(localStorage.getItem('daily')); } catch (_) { return []; } }
let dailySwap = -1e9; // when the buttons last changed places
function dailyButtons() {
  const on = !!daily;
  if ($('daily').hidden !== on) dailySwap = performance.now();
  $('daily').hidden = on; $('daily-skip').hidden = $('daily-stop').hidden = !on; $('loop').hidden = $('summary-btn').hidden = on;
  if (!on) $('daily-bar').hidden = true;
  const today = practice.dayKey(), days = dailyDays(), n = practice.streak(days, today);
  $('daily').textContent = 'Today’s practice' + (days.some((r) => r.day === today) ? ' ✓' : '');
  $('daily').title = 'About 3 minutes: warm-up, arpeggios, held notes, pitch matching and a song, one after another' + (n > 1 ? `. ${n} days in a row` : '');
}
function endDaily() { clearInterval(daily.timer); daily = null; dailyButtons(); }
function dailyBar(text) { $('daily-bar').textContent = text; $('daily-bar').hidden = false; }
function dailyStep() {
  const d = daily, i = d.i, s = d.steps[i];
  d.restUntil = null; d.end = null; d.short = false;
  dailyBar(`${d.i + 1} of ${d.steps.length}: ${s.name} · ${s.tip}`);
  $('exercise').value = s.file;
  startExercise(s.file, s.text).then(() => {
    if (daily !== d || d.i !== i || d.restUntil != null || d.noMic || !state.node || !state.chart) return; // stopped, skipped or mic lost while it loaded
    const l = state.chart.notes[state.chart.notes.length - 1];
    d.end = l.t + l.dur + 700; // a moment for the last note
  }).catch((err) => {
    if (daily !== d || d.i !== i) return;
    leaveExercise();
    $('us-status').textContent = 'Could not load the next exercise: ' + err.message;
  });
}
// this step is over (or skipped): keep how it went, then the next one after a short rest, or the end
function dailyNext(skipped) {
  const d = daily, r = skipped ? null : runStats();
  d.results.push(r && { name: d.steps[d.i].name, pct: r.pct, notes: r.tot });
  d.i++; d.end = null;
  if (d.i >= d.steps.length) { dailyDone(); return; }
  const s = d.steps[d.i];
  if (skipped) {
    if (d.noMic || !state.node) { d.noMic = true; d.restUntil = null; dailyBar(`Skipped. The mic stopped: tap Start mic to carry on with ${s.name}.`); return; }
    dailyStep(); return;
  }
  d.restUntil = performance.now() + REST_MS;
  dailyBar((r.tot >= practice.MIN_NOTES ? `${Math.round(r.pct * 100)}% on pitch. ` : '') + `Next: ${s.name}`);
}
function dailyTick() {
  const d = daily;
  if (!state.node) { // unplugged, or the phone app was in the background: nothing would be heard, so it waits
    if (!d.noMic) { d.noMic = true; d.end = null; dailyBar('The mic stopped: tap Start mic to carry on with this step.'); }
    return;
  }
  if (d.noMic) { d.noMic = false; dailyStep(); return; } // this step again from its start
  if (d.restUntil != null) {
    if (document.hidden) d.restUntil = Math.max(d.restUntil, performance.now() + 1000); // he's away: wait for him
    else if (performance.now() >= d.restUntil) dailyStep();
    return;
  }
  // once he's singing the tip has done its job: a short banner covers fewer notes
  if (d.end != null && !d.short && songPos() > state.chart.notes[0].t) { d.short = true; dailyBar(`${d.i + 1} of ${d.steps.length}: ${d.steps[d.i].name}`); }
  if (d.end != null && state.exerciseMode && !songPaused() && !state.loop && songPos() > d.end) dailyNext(false);
}
function dailyDone() {
  const { day, results, steps } = daily, rec = practice.dayResult(day, results);
  leaveExercise(); // ends the routine too, and brings his song back
  let days = dailyDays();
  if (rec) {
    days = practice.addDays(days, [rec]);
    try { localStorage.setItem('daily', JSON.stringify(days)); } catch (_) { /* storage full: today's result still shows */ }
  }
  dailyButtons();
  const box = $('summary-body'); box.textContent = '';
  const add = (tag, text, cls) => { const el = document.createElement(tag); el.textContent = text; if (cls) el.className = cls; box.append(el); return el; };
  if (!rec) { add('p', 'Most of it wasn’t sung (or the mic didn’t hear you), so today isn’t counted yet. Check my setup shows what the mic hears.'); }
  else {
    add('p', `Today’s practice done: ${Math.round(rec.pct * 100)}% on pitch.`, 'big');
    const n = practice.streak(days, day), w = practice.weekChange(days, day);
    if (n > 1) add('p', `${n} days in a row.`);
    if (w != null) add('p', w > 0 ? `This week is ${w} point${w === 1 ? '' : 's'} up on last week.` : w < 0 ? `This week is ${-w} point${w === -1 ? '' : 's'} under last week.` : 'This week is level with last week.');
  }
  const ul = add('ul', '');
  results.forEach((r, i) => {
    const li = document.createElement('li');
    li.textContent = `${steps[i].name}: ` + (!r ? 'skipped' : r.notes < practice.MIN_NOTES ? 'not heard' : Math.round(r.pct * 100) + '%');
    ul.append(li);
  });
  const sung = results.filter((r) => r && r.notes >= practice.MIN_NOTES), low = sung.slice().sort((a, b) => a.pct - b.pct)[0];
  if (rec && low && low.pct < 0.8) add('p', `Hardest today: ${low.name}.`);
  if (!$('summary').open) $('summary').showModal();
}
// a double tap's second tap would land on whatever button has just taken the first one's place
document.querySelector('.tools').addEventListener('click', (e) => { if (performance.now() - dailySwap < 500) { e.stopPropagation(); e.preventDefault(); } }, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !daily) dailyButtons(); }); // a new day: yesterday's tick goes
$('daily').onclick = async () => {
  if (daily) return;
  if (calibrating) { micLine('Measuring the speakers: start the practice when that’s done.'); return; }
  if (!state.node) await startMic().catch((e) => { micLine('Mic error: ' + e.message); });
  if (!state.node || daily) return; // the line next to Start mic says why
  if (calibrating) { micLine('Measuring the speakers: start the practice when that’s done.'); return; }
  if (state.rangeFind) cancelRange('Find my range stopped for today’s practice.');
  const day = practice.dayKey();
  daily = { day, steps: practice.steps(day, myRange), i: 0, results: [], end: null, restUntil: null, timer: setInterval(dailyTick, 100) };
  dailyButtons();
  dailyStep();
};
$('daily-skip').onclick = () => { if (daily) dailyNext(true); };
$('daily-stop').onclick = () => { if (daily) leaveExercise(); };
dailyButtons();

// ---------------------------------------------------------------- what's new (news.js)
// After an update a small bar over the empty notes says there's something new; it never covers a song or exercise, and is
// gone for good once he has looked or closed it. "What's new" at the bottom of the settings shows the list any time.
let news = unseen(localStorage), newsTimer = 0;
if (!news.length) markSeen(localStorage);
function newsBar() { $('news-bar').hidden = !news.length || !!state.chart || !!daily || !!state.rangeFind; }
function newsSeen() { news = []; clearInterval(newsTimer); newsTimer = 0; markSeen(localStorage); newsBar(); }
function showNews(list) {
  const ul = document.createElement('ul');
  for (const n of list) {
    const li = document.createElement('li'); li.textContent = n.text;
    if (n.btn) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n.label;
      b.onclick = () => {
        $('news').close();
        const t = $(n.btn);
        if (document.body.classList.contains('stage') && t.closest('aside')) { toggleStage(false); resize(); }
        t.scrollIntoView({ block: 'center' }); t.click(); // (what it says is next to it)
      };
      li.append(b);
    }
    ul.append(li);
  }
  $('news-body').replaceChildren(ul);
  $('news').showModal();
}
$('news-open').onclick = () => { showNews(news); newsSeen(); };
$('news-later').onclick = newsSeen;
$('news-again').onclick = () => { showNews(NEWS); newsSeen(); };
newsBar();
if (news.length) newsTimer = setInterval(newsBar, 300);

$('usfile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  e.target.value = ''; // picking the same (edited) file again still loads it
  useChart(await readText(f), f.name);
};
// UltraStar charts are often saved as Windows-1252 (ANSI) or the code page in their #ENCODING tag (decodeText)
async function readText(f) {
  const b = await f.arrayBuffer();
  return decodeText(b);
}

// "Make notes from audio": only when the page is served by tools/server.py
fetch('api/health').then((r) => r.ok && r.json()).then((j) => { if (j && j.ok) $('gen').hidden = false; }).catch(() => {});
$('genfile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 200 * 1024 * 1024) { $('gen-status').textContent = 'That file is over 200 MB; use a smaller copy of the song (an mp3 is fine).'; e.target.value = ''; return; }
  const tr = state.track;
  const q = new URLSearchParams({ name: f.name, artist: tr ? tr.firstArtist || '' : '', title: tr ? tr.name : '' });
  const st = $('gen-status');
  const t0 = performance.now();
  const tick = setInterval(() => { st.textContent = `Separating vocals and tracking pitch… ${Math.round((performance.now() - t0) / 1000)} s (a few minutes on CPU)`; }, 1000);
  e.target.disabled = true;
  try {
    const r = await fetch('api/chart?' + q, { method: 'POST', body: f });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'failed');
    useChart(j.chart, f.name, tr, true);
    st.textContent = `Made ${j.notes} notes` + (j.lyrics ? ' with lyrics.' : ' (no lyrics found: play the song on Spotify first so the title is known).');
  } catch (err) {
    st.textContent = 'Could not make notes: ' + err.message;
  } finally { clearInterval(tick); e.target.disabled = false; e.target.value = ''; }
};

// On a phone the settings are below the stage: starting something from down there goes back up to the notes and lyrics
// (an exercise's first note is only 2 s away).
function showStage() {
  if (document.querySelector('section.stage').getBoundingClientRect().top < 0) scrollTo({ top: 0, behavior: 'instant' });
}
const toggleStage = (on) => {
  const st = document.body.classList.toggle('stage', on);
  if (st) scrollTo({ top: 0, behavior: 'instant' });
  $('stage').textContent = st ? 'Show settings' : 'Stage view';
  $('stage').title = st ? 'Show settings (S or Esc)' : 'Hide settings (S)';
  $('stage').setAttribute('aria-pressed', String(st));
};
$('stage').onclick = () => { toggleStage(); resize(); };
// a dropdown keeps focus after a pick, and typing a letter would pick another option: let go of it
addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') e.target.blur(); });
// keyboard shortcuts (ignored while typing or held down)
addEventListener('keydown', (e) => {
  if (e.repeat || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
  if ($('summary').open || $('setup').open || $('news').open) return; // Escape closes the dialog natively; shortcuts wait until it closes
  const k = e.key.toLowerCase();
  if (k === 's') { toggleStage(); resize(); }
  else if (k === 'escape' && document.body.classList.contains('stage')) { toggleStage(false); resize(); }
  else if (k === 'l') { if (!daily) toggleLoop(); }
  else if (k === 'y') showSummary();
  else if (k === 'd') toggleDrone();
  else if (k === 'a') { const row = $('sync').closest('.row'); if (!row || !row.hidden) $('sync').click(); }
  else if (k === 'm' && !state.node) $('start').click();
});
$('cal-mic').onclick = () => runCalibration(measureWithMic, 'Listening for clicks… keep quiet.');
$('cal-tap').onclick = () => runCalibration(measureWithTaps, 'Tap Space (or the Tap button) on every click you hear…');
$('cal-reset').onclick = () => { setOutDelay(0); $('cal-status').textContent = 'Output delay cleared.'; };
$('drone').onclick = toggleDrone;
$('drone-note').onchange = (e) => { if (droneOsc) { state.drone = +e.target.value; droneOsc.set(state.drone, true); } };
for (let m = 43; m <= 79; m++) {
  const o = document.createElement('option'); o.value = m; o.textContent = NAMES[m % 12] + (Math.floor(m / 12) - 1);
  if (m === 57) o.selected = true;
  $('drone-note').append(o);
}
{ const od = localStorage.getItem('outDelay'); if (od) setOutDelay(num(od)); }
// remember the settings panel between visits
const PREF_IDS = ['fold', 'smooth', 'guide', 'gate', 'drone-note', 'ahead', 'ahead-s', 'hear', 'hear-vol'];
function savePrefs() {
  const p = {};
  for (const id of PREF_IDS) { const el = $(id); p[id] = el.type === 'checkbox' ? el.checked : el.value; }
  if (state.guideAuto) p.guide = false; // ticked by a carol, not by him
  try { localStorage.setItem('prefs', JSON.stringify(p)); } catch (_) { /* ignore */ }
}
try {
  const p = JSON.parse(localStorage.getItem('prefs') || '{}');
  if (p && typeof p === 'object') {
    for (const id of PREF_IDS) {
      if (!(id in p)) continue;
      const el = $(id);
      if (el.type === 'checkbox') el.checked = !!p[id];
      else if (el.tagName === 'SELECT') {
        const v = String(p[id]);
        if ([...el.options].some((o) => o.value === v)) el.value = v;
      } else if (el.type === 'range') {
        if (p[id] != null && p[id] !== '' && Number.isFinite(+p[id])) el.value = String(+p[id]);
      } else el.value = p[id];
    }
  }
  foldOn = $('fold').checked;
  put('hear-v', $('hear-vol').value);
  if ($('gate-v')) put('gate-v', (+$('gate').value).toFixed(3));
} catch (_) { /* ignore */ }
$('guide').addEventListener('change', () => { state.guideAuto = false; }); // his own choice from now on (before savePrefs)
for (const id of PREF_IDS) $(id).addEventListener('change', savePrefs);
$('gate').addEventListener('change', () => { if ($('gate-v')) put('gate-v', (+$('gate').value).toFixed(3)); });
// ---------------------------------------------------------------- back up and restore (backup.js)
{
  const say = (t) => { $('bk-status').textContent = t; };
  const words = (c) => [`${c.sessions} practice session${c.sessions === 1 ? '' : 's'}`, `${c.charts} saved chart${c.charts === 1 ? '' : 's'}`, c.range ? 'your range' : ''].filter(Boolean).join(', ');
  // the phone app's answer; at once when the app was restarted while Android's "save where?" screen was open
  let saved = '';
  window.SHFileSaved = (r) => say(r === 'ok' ? `Saved ${saved || 'your backup'}.` : r === 'cancelled' ? 'Not saved.' : 'Couldn’t save the file (it may be there but empty: delete it). Try again, or another folder.');
  try { const r = window.SHAndroid?.saveResult?.(); if (r) window.SHFileSaved(r); } catch (_) { /* fine */ }
  $('bk-save').onclick = () => {
    if (state.chart && state.hits.size >= 5) saveSession(); // the run being sung counts too
    let ver = ''; try { ver = JSON.parse(window.SHAndroid?.updateStatus?.() || '{}').version || ''; } catch (_) { /* fine */ }
    const b = makeBackup(localStorage, ver), name = backupName();
    if (window.SHAndroid && window.SHAndroid.saveFile) { // the phone app: Android asks where to put it (Drive, Downloads)
      saved = `${name}: ${words(b.counts)}`;
      window.SHAndroid.saveFile(name, b.text);
      return;
    }
    if (window.SHAndroid) { say('This version of the app can’t save files yet: update it first (App updates, below).'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b.text], { type: 'application/json' })); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    say(`${name} is in your downloads: ${words(b.counts)}.`);
  };
  $('bk-load').onclick = () => $('bk-file').click();
  $('bk-file').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      if (f.size > 20e6) throw new Error('That file isn’t a Singing Helper backup.');
      const b = readBackup(await f.text());
      if (state.chart && state.hits.size >= 5) saveSession(); // the run being sung is kept with the restored ones
      const r = restoreBackup(localStorage, b);
      const day = b.at ? ` from ${new Date(b.at).toLocaleDateString()}` : '';
      try { sessionStorage.setItem('restored', `Backup${day} restored: ${words(r)}. ${r.total} session${r.total === 1 ? '' : 's'} in Progress now.`); } catch (_) { /* fine */ }
      location.reload(); // everything reads its saved value again
    } catch (err) { say(err.message); }
  };
  try { const t = sessionStorage.getItem('restored'); if (t) { sessionStorage.removeItem('restored'); say(t); } } catch (_) { /* fine */ }
}
// ---------------------------------------------------------------- phone app (android/: the same page in a WebView)
// ---------------------------------------------------------------- karaoke on the TV (phone app only)
// The TV app (tv.html in the Fire TV app) plays the song and shows lyrics and pitch bars; the phone, with the mic
// receiver plugged in, sends the singer's pitch to it over Wi-Fi (UDP, via the app). About 50 pitches a second while
// singing, a "not singing" every 100 ms otherwise (the first one straight after a sung pitch). One singer only: the receiver mixes every mic into one signal.
// seq starts from the clock (20 ms steps), so after the app restarts the TV still sees newer numbers
const tvLink = { on: false, ip: localStorage.getItem('tv_ip') || '', seq: Math.floor(Date.now() / 20) % 0x7fffffff, last: -1e9, sent: 0, failed: 0, ack: 0, since: 0 };
// the TV app answers about once a second while it gets the pitch (UDP alone never says nobody is listening)
// addresses compared as numbers, so a typed "192.168.001.050" still matches the TV's "192.168.1.50"
const tvAddr = (v) => { const m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*$/.exec(String(v || '')); return m && m.slice(1).every((x) => +x <= 255) ? m.slice(1).map(Number).join('.') : ''; };
window.SHTVAck = (ip) => { if (tvAddr(ip) && tvAddr(ip) === tvAddr(tvLink.ip)) tvLink.ack = Date.now(); };
// When it was sung, on this page's clock: the worklet stamps each pitch with the audio clock (at, seconds), so after a
// stall of the page (garbage collection, drawing) the queued pitches keep their own moments instead of all getting
// the moment the page caught up. The audio clock is placed on the page clock by the smallest delay seen (the pitches
// that came straight through); a new mic (new audio clock) or a pause starts that again.
function tvSungAt(now, at) {
  if (at == null || !isFinite(at)) return now;
  const off = now - at * 1000, o = tvLink.clk;
  if (!o || off < o.min || off - o.min > 1000 || now - o.seen > 1000) tvLink.clk = { min: off, seen: now, n: 0, cand: off };
  else {
    o.min += 0.002 * (off - o.min); o.seen = now; // creeps up if the audio clock runs slow against the page's
    // the audio clock stood still for a moment (an audio route switch) and is now behind for good: ~40 pitches in a
    // row (~0.1 s) all 30 ms or more past the smallest delay, and steady (within 10 ms of each other: a backlog after a
    // page stall isn't, its delays shrink as it catches up) -> take the smallest of those
    if (off - o.min >= 30 && (!o.n || (Math.max(o.hi, off) - Math.min(o.cand, off) < 10))) {
      o.cand = o.n ? Math.min(o.cand, off) : off; o.hi = o.n ? Math.max(o.hi, off) : off;
      if (++o.n >= 40) { o.min = o.cand; o.n = 0; }
    } else o.n = 0;
  }
  return Math.min(now, at * 1000 + tvLink.clk.min);
}
function tvFeed(hz, conf, now, at) {
  if (!tvLink.on || !tvLink.ip || !NATIVE || !NATIVE.tvSend) return;
  const t = tvSungAt(now, at);
  // ~50 pitches a second; the first "not singing" after a pitch goes at once (the TV would otherwise credit the last
  // pitch into the silence), then one every 100 ms
  const gap = hz > 0 ? 20 : tvLink.lastHz > 0 ? 0 : 100;
  if (t - tvLink.last < gap && t >= tvLink.last) return;
  tvLink.last = t; tvLink.lastHz = hz;
  if (NATIVE.tvSend(tvLink.ip, encodePitch(++tvLink.seq, hz, conf, t))) tvLink.sent++; else tvLink.failed++;
}
function tvPanel() {
  const box = document.createElement('div'); box.id = 'tv-panel';
  box.innerHTML = '<h2>Karaoke on TV</h2>' +
    '<p class="hint">Open Singing Helper TV on the TV, plug the mic receiver into the phone, then send your pitch to the TV for its pitch bars.</p>' +
    '<div class="row"><input id="tv-ip" inputmode="decimal" placeholder="TV address, e.g. 192.168.1.50" aria-label="TV address" autocomplete="off"><button id="tv-find">Find TV</button></div>' +
    '<label><input id="tv-on" type="checkbox"> Send my pitch to the TV</label>' +
    '<p class="hint" id="tv-status"></p>' +
    '<p class="hint">One singer at a time: the mic receiver mixes every mic together, so for duets or group songs untick this and turn Pitch bars off on the TV.</p>';
  document.querySelector('aside').append(box);
  const ip = $('tv-ip'), on = $('tv-on'), st = $('tv-status');
  ip.value = tvLink.ip;
  // the same rule as the app's Assets.lanIp (it refuses the rest, so the page must not say it's sending): a private
  // address, not ending in .0 or .255 (network / broadcast addresses on a home Wi-Fi)
  const ok = (v) => !!tvAddr(v) && /^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/.test(tvAddr(v)) && !/\.(0|255)$/.test(tvAddr(v));
  const show = () => {
    if (!tvLink.on) st.textContent = tvLink.ip ? 'Not sending.' : 'Type the address the TV shows, or Find TV.';
    else if (!state.node) st.textContent = 'Start mic to send your pitch.';
    else {
      const now = Date.now(), heard = now - tvLink.ack < 3500, waited = tvLink.sent > 0 && now - tvLink.since > 4000;
      st.textContent = 'Sending to ' + tvLink.ip + (heard ? ': the TV hears it.' : tvLink.failed > tvLink.sent ? ': the TV isn’t taking it (same Wi-Fi? Singing Helper TV open?)'
        : waited ? ', but the TV isn’t answering. Is Singing Helper TV open (and updated), on the same Wi-Fi? Find TV again if its address changed.' : '.');
    }
  };
  ip.onchange = () => {
    const v = tvAddr(ip.value) || ip.value.trim();
    if (!v) {
      tvLink.ip = ''; tvLink.on = false; on.checked = false;
      try { localStorage.removeItem('tv_ip'); } catch (_) { /* fine */ }
      show();
      return;
    }
    if (!ok(v)) {
      // a bad address: stop sending to the old one (the box no longer shows it)
      tvLink.ip = ''; tvLink.on = false; on.checked = false;
      st.textContent = 'That isn’t a home-network address (like 192.168.1.50).'; return;
    }
    if (v !== ip.value) ip.value = v;
    tvLink.ip = v; tvLink.ack = 0; tvLink.since = Date.now(); try { localStorage.setItem('tv_ip', v); } catch (_) { /* fine */ }
    show();
  };
  on.onchange = () => {
    if (on.checked && !ok(tvLink.ip)) { on.checked = false; st.textContent = 'Type the TV’s address first, or Find TV.'; return; }
    tvLink.on = on.checked; tvLink.sent = tvLink.failed = 0; tvLink.ack = 0; tvLink.since = Date.now();
    if (tvLink.on && !state.node) startMic().catch(() => {}).finally(show);
    show();
  };
  // the app answers within ~2 s, but not at all if Android doesn't know this page yet (right after the Spotify login):
  // the button comes back after 5 s either way
  let findTimer = null;
  $('tv-find').onclick = () => {
    $('tv-find').disabled = true; st.textContent = 'Looking for the TV…';
    clearTimeout(findTimer); findTimer = setTimeout(() => window.SHTVFound([]), 5000);
    try { NATIVE.tvFind(); } catch (_) { window.SHTVFound([]); }
  };
  window.SHTVFound = (list) => {
    clearTimeout(findTimer);
    $('tv-find').disabled = false;
    const valid = Array.isArray(list) ? list.filter((x) => x && ok(x.ip)) : [];
    if (!valid.length) { st.textContent = 'No TV answered. Is Singing Helper TV open, on the same Wi-Fi? You can type its address.'; return; }
    tvLink.ip = tvAddr(valid[0].ip); tvLink.ack = 0; tvLink.since = Date.now(); ip.value = tvLink.ip; try { localStorage.setItem('tv_ip', tvLink.ip); } catch (_) { /* fine */ }
    st.textContent = 'Found ' + valid[0].name + ' (' + tvLink.ip + ').' + (valid.length > 1 ? ' ' + (valid.length - 1) + ' more answered; type another address to use it.' : '');
  };
  setInterval(() => { if (tvLink.on) show(); }, 2000);
  show();
}

// window.SHAndroid is there only inside the phone app. There: no offline service worker (the files are inside the app),
// no tab-audio features (phones can't share another app's audio), app updates in the side panel, and the mic is
// let go when the app is in the background.
const NATIVE = window.SHAndroid || null;
function updState() { try { return NATIVE && NATIVE.updateStatus ? JSON.parse(NATIVE.updateStatus()) : null; } catch (_) { return null; } }
function updHtml() {
  const u = updState(); if (!u) return '';
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const when = u.checked ? new Date(u.checked).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'not yet';
  let h = '<h2>App updates</h2><p class="hint">Version ' + esc(u.version) + '. New versions download by themselves from GitHub and install when you leave the app.</p>';
  if (!u.allowed) h += '<p><b>One-time step:</b> let Singing Helper install its own updates.</p><div class="row"><button class="primary" id="upd-allow">Allow updates</button></div>';
  if (u.ready) h += '<p>Version ' + esc(u.readyName) + ' is downloaded.' + (u.allowed ? ' It installs when you leave the app, or now:' : '') + '</p>' +
    (u.allowed ? '<div class="row"><button class="primary" id="upd-install">Update now (the app restarts)</button></div>' : '');
  else h += '<p class="hint">' + (u.busy ? 'Checking…' : 'Up to date as of ' + esc(when) + '.') + '</p>';
  if (u.error) h += '<p class="hint">Last check: ' + esc(u.error) + '</p>';
  return h + '<div class="row"><button id="upd-check"' + (u.busy ? ' disabled' : '') + '>Check now</button></div>';
}
let updRetry = 0;
function drawUpdates() {
  const box = $('updates'); if (!box) return;
  box.innerHTML = updHtml();
  // right after the Spotify login comes back, Android may not know yet that this is our page: ask again shortly
  if (!box.innerHTML && updRetry < 5) { updRetry++; setTimeout(drawUpdates, 400); return; }
  updRetry = 0;
  const c = $('upd-check'); if (c) c.onclick = () => { NATIVE.updateCheck(); c.disabled = true; c.textContent = 'Checking…'; };
  const a = $('upd-allow'); if (a) a.onclick = () => NATIVE.updateAllow();
  const i = $('upd-install'); if (i) i.onclick = () => { i.disabled = true; keepRun(); NATIVE.updateInstall(); };
}
if (NATIVE) {
  document.documentElement.classList.add('in-app');
  for (const id of ['capture', 'sync']) { const el = $(id); if (el) el.closest('.row').hidden = true; }
  for (const id of ['ahead', 'sync-status', 'rec-status']) { const el = $(id); if (el) (el.closest('label') || el).hidden = true; }
  const hint = $('ahead') && $('ahead').closest('label') && $('ahead').closest('label').nextElementSibling; if (hint) hint.hidden = true;
  // Spotify's Google / Apple / Facebook buttons leave the app and can't come back: say so where he logs in
  const spHint = document.createElement('p'); spHint.className = 'hint'; spHint.id = 'sp-app-hint';
  spHint.textContent = 'In the app, log in with your Spotify email and password (Google / Apple / Facebook open the browser and can’t come back).';
  if ($('sp-setup')) $('sp-setup').append(spHint);
  const box = document.createElement('div'); box.id = 'updates'; document.querySelector('aside').append(box);
  window.SHUpdateState = drawUpdates;
  drawUpdates();
  // in the background the app lets go of the mic (and Android's mic indicator); Start mic again when you're back
  // and its audio (guide tone, drone) sleeps; it wakes when the app is back
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.node) stopMic('Mic stopped while the app was in the background. Tap Start mic.');
    const c = state.ctx;
    if (c && c.state !== 'closed') (document.hidden ? c.suspend() : c.resume()).catch(() => {});
  });
  if (NATIVE.tvSend) tvPanel();
} else if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
$('ruri').textContent = location.origin + location.pathname;
$('cid').value = sp.getClientId();
$('sp-login').onclick = () => { try { sp.setClientId($('cid').value); sp.login().catch((e) => alert(e.message)); } catch (e) { alert(e.message); } };
$('sp-logout').onclick = () => { keepRun(); sp.logout(); location.reload(); };
const savedOffset = localStorage.getItem('offset');
if (savedOffset && Number.isFinite(+savedOffset)) { $('offset').value = savedOffset; state.offset = +savedOffset; $('offset-v').textContent = savedOffset; }

(async () => {
  try { await sp.handleRedirect(); } catch (e) { alert('Spotify login failed: ' + e.message); }
  if (sp.isLoggedIn()) {
    $('sp-setup').hidden = true; $('sp-on').hidden = false; $('clock-row').hidden = true;
    pollSpotify(); pollTimer = setInterval(pollSpotify, 1500);
  }
})();

resize();
requestAnimationFrame(frame);
// ---------------------------------------------------------------- check my setup
// One page that shows whether each part works (mic and its level, a sung note, Spotify, the TV) and a plain-text report
// to paste into Notes for the autopilot. Nothing is recorded: only the level and the note names are shown.
const setup = { timer: null, an: null, buf: null, peak: 0, notes: new Map(), held: null, roomBusy: false, roomDone: false, roomRms: 0, roomSamples: [], voiceSamples: [], voiceRms: 0, gateMsg: '' };
const fmtDb = (v) => (v > 0 ? `${Math.round(20 * Math.log10(v))} dB` : 'silent');
const medianNum = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function roomGateText() {
  const cur = (+$('gate').value).toFixed(3);
  if (setup.roomBusy) return `measuring… stay quiet while the TV plays (${Math.ceil((ROOM_TICKS - setup.roomSamples.length) / 10)} s)`;
  if (!setup.roomDone) return `${setup.gateMsg ? setup.gateMsg + ' · ' : ''}gate ${cur} (press Measure TV / room to check TV bleed)`;
  const sg = suggestGate(setup.roomRms, setup.voiceRms);
  if (!sg.ok) return `TV is too close to your voice (${sg.gapDb != null ? `${Math.round(sg.gapDb)} dB quieter, ` : ''}room ${fmtDb(setup.roomRms)}) — lower the TV or hold the mic closer`;
  if (sg.reason === 'quiet') return `room is quiet (${fmtDb(setup.roomRms)}); default gate ${sg.gate.toFixed(3)} is fine (now ${cur})`;
  if (setup.voiceRms > 0) return `suggested gate ${sg.gate.toFixed(3)} (room ${fmtDb(setup.roomRms)}, voice ${fmtDb(setup.voiceRms)}, ${Math.round(sg.gapDb)} dB above TV; now ${cur})` + (sg.tight ? '. Soft singing may be missed: a quieter TV or a closer mic helps' : '');
  return `suggested gate ${sg.gate.toFixed(3)} (room ${fmtDb(setup.roomRms)}; now ${cur}; sing a line to check headroom)`;
}
function setupRows() {
  const r = [];
  const tr = state.micStream && state.micStream.getAudioTracks()[0];
  const mics = [...$('mic-pick').options].filter((o) => o.value).map((o) => o.textContent);
  r.push(['Mic', state.node ? `on: ${(tr && tr.label) || 'default mic'}` + (state.ctx ? ` (${(state.ctx.sampleRate / 1000).toFixed(1)} kHz)` : '') : 'off (press Start mic)']);
  r.push(['Mics seen', mics.length ? mics.join(', ') + (mics.some((m) => /usb/i.test(m)) ? ' (a USB one is there)' : ' (no USB one)') : 'none listed yet']);
  const lvl = setup.peak ? `${Math.round(20 * Math.log10(setup.peak))} dB peak` : 'nothing heard yet';
  r.push(['Level', state.node ? lvl + (setup.peak > 0.9 ? ' (too loud: it clips)' : setup.peak && setup.peak < 0.01 ? ' (very quiet)' : '') : '—']);
  const top = [...setup.notes.entries()].sort((a, b) => b[1] - a[1])[0];
  r.push(['Sung note', setup.held ? `${setup.held} held steadily` : top ? `${top[0]} heard (hold one note a moment)` : 'sing any note and hold it']);
  r.push(['Room / gate', roomGateText()]);
  r.push(['Spotify', sp.isLoggedIn() ? (state.track ? `connected, playing “${state.track.name}”` : 'connected, nothing playing') : 'not connected']);
  if (NATIVE && NATIVE.tvSend) r.push(['TV', tvLink.ip ? `${tvLink.ip}: ${$('tv-status') ? $('tv-status').textContent || 'not sending' : ''}` : 'no TV address yet (Karaoke on TV > Find TV)']);
  const u = updState();
  r.push(['App', u ? `phone app ${u.version}` : `web page (${/Android/.test(navigator.userAgent) ? 'Android' : /Windows/.test(navigator.userAgent) ? 'Windows' : 'other'}, ${location.protocol}//${location.host})`]);
  r.push(['Speaker lag', state.outDelay ? `${Math.round(state.outDelay)} ms (calibrated)` : 'not calibrated']);
  if (myRange) r.push(['Range', `${rangeNote(myRange.lo)}–${rangeNote(myRange.hi)}`]);
  return r;
}
function drawSetup() {
  const box = $('setup-body');
  box.textContent = '';
  const tbl = document.createElement('table');
  for (const [k, v] of setupRows()) {
    const tr = document.createElement('tr'), a = document.createElement('th'), b = document.createElement('td');
    a.textContent = k; a.style.textAlign = 'left'; a.style.paddingRight = '10px'; b.textContent = v; tr.append(a, b); tbl.append(tr);
  }
  box.append(tbl);
  const m = document.createElement('div');
  m.style.cssText = 'height:10px;background:var(--line);border-radius:5px;margin-top:8px;overflow:hidden';
  const bar = document.createElement('div');
  bar.style.cssText = `height:100%;width:${Math.min(100, Math.round((setup.level || 0) * 300))}%;background:${(setup.level || 0) > 0.3 ? '#e5484d' : '#46a758'}`;
  m.append(bar); box.append(m);
  const roomBtn = $('setup-room');
  if (roomBtn) roomBtn.disabled = !!setup.roomBusy;
  const apply = $('setup-gate-apply');
  if (apply) {
    const sg = setup.roomDone && !setup.roomBusy ? suggestGate(setup.roomRms, setup.voiceRms) : null;
    // a high gate only once his own voice was measured: set blind, it could shut him out too (a lower one than now can't:
    // and with a gate already over his voice, there's nothing to measure until it's lowered)
    const show = !!(sg && sg.ok && (setup.voiceRms > 0 || sg.gate <= 0.02 || sg.gate < +$('gate').value) && Math.abs(sg.gate - (+$('gate').value)) >= 0.001);
    apply.hidden = !show;
    if (show) apply.textContent = `Use gate ${sg.gate.toFixed(3)}`;
  }
}
function setupTick() {
  if (setup.an && setup.src !== state.micSrc) { // the mic was restarted (another mic, back from the background)
    try { setup.src.disconnect(setup.an); } catch (_) { /* already */ }
    setup.an = null;
  }
  if (setup.an) {
    setup.an.getFloatTimeDomainData(setup.buf);
    let pk = 0, e = 0;
    for (const v of setup.buf) { const a = Math.abs(v); if (a > pk) pk = a; e += v * v; }
    setup.peak = Math.max(setup.peak, pk);
    setup.level = Math.sqrt(e / setup.buf.length);
  } else if (state.micSrc && state.ctx) {
    setup.an = state.ctx.createAnalyser(); setup.an.fftSize = 2048; setup.buf = new Float32Array(2048);
    state.micSrc.connect(setup.an); setup.src = state.micSrc;
  }
  if (setup.roomBusy && !state.node) {
    setup.roomBusy = false;
    hearMic();
    setup.gateMsg = 'Mic stopped — try Measure TV / room again.';
  } else if (setup.roomBusy && setup.an) {
    setup.roomSamples.push(setup.level || 0);
    if (setup.roomSamples.length >= ROOM_TICKS) {
      setup.roomRms = roomRmsOf(setup.roomSamples);
      setup.roomBusy = false;
      setup.roomDone = true;
      hearMic();
      $('setup-copied').textContent = 'Room measured. Now sing a line to check headroom against the TV.';
    }
  }
  const p = state.pitch;
  if (p && !setup.roomBusy) {
    const n = NAMES[((Math.round(p.midi) % 12) + 12) % 12] + (Math.floor(Math.round(p.midi) / 12) - 1);
    setup.notes.set(n, (setup.notes.get(n) || 0) + 1);
    // held: within about half a semitone of where it started for 0.6 s (vibrato doesn't break it; this ticks every 100 ms)
    if (setup.run && Math.abs(p.midi - setup.runMidi) < 0.6) setup.run++; else { setup.run = 1; setup.runMidi = p.midi; }
    if (setup.run >= 6) setup.held = NAMES[((Math.round(setup.runMidi) % 12) + 12) % 12] + (Math.floor(Math.round(setup.runMidi) / 12) - 1);
    if (setup.an && setup.roomDone && setup.level > Math.max(0.001, setup.roomRms * 1.08)) {
      setup.voiceSamples.push(setup.level);
      if (setup.voiceSamples.length > 200) setup.voiceSamples.shift();
      if (setup.voiceSamples.length >= 10) setup.voiceRms = medianNum(setup.voiceSamples); // a second of singing, not a loud moment of the TV
    }
  } else setup.run = 0;
  drawSetup();
}
function closeSetup() {
  clearInterval(setup.timer); setup.timer = null;
  setup.roomBusy = false;
  hearMic();
  if ($('setup-room')) $('setup-room').disabled = false;
  try { if (setup.an && setup.src) setup.src.disconnect(setup.an); } catch (_) { /* already */ }
  setup.an = null;
}
$('setup-btn').onclick = async () => {
  try { if (setup.an && setup.src) setup.src.disconnect(setup.an); } catch (_) { /* already */ }
  setup.peak = 0; setup.level = 0; setup.notes = new Map(); setup.held = null; setup.run = 0; setup.an = null;
  setup.roomBusy = false; setup.roomDone = false; setup.roomRms = 0; setup.roomSamples = []; setup.voiceSamples = []; setup.voiceRms = 0; setup.gateMsg = '';
  $('setup-copied').textContent = '';
  if (!state.node) await startMic().catch(() => {});
  drawSetup();
  if (!$('setup').open) $('setup').showModal();
  clearInterval(setup.timer);
  setup.timer = setInterval(setupTick, 100);
};
$('setup-room').onclick = async () => {
  if (!state.node) await startMic().catch(() => {});
  if (!$('setup').open) return; // closed while waiting for the mic
  if (!state.node) { setup.gateMsg = 'Start the mic first to measure the room.'; drawSetup(); return; }
  setup.roomBusy = true; setup.roomDone = false; setup.roomRms = 0; setup.roomSamples = [];
  hearMic();
  setup.voiceSamples = []; setup.voiceRms = 0; setup.gateMsg = '';
  if (!setup.timer) setup.timer = setInterval(setupTick, 100); // stopped to show a report that couldn't be copied
  $('setup-copied').textContent = 'Stay quiet for 8 seconds while the TV plays a part with singing, as loud as you’ll have it…';
  drawSetup();
};
$('setup-gate-apply').onclick = () => {
  const sg = setup.roomDone ? suggestGate(setup.roomRms, setup.voiceRms) : null;
  if (!sg || !sg.ok) return;
  const v = sg.gate.toFixed(3);
  $('gate').value = v;
  put('gate-v', v);
  if (state.node) state.node.port.postMessage({ gate: sg.gate });
  savePrefs();
  setup.gateMsg = `Gate set to ${v} and saved.`;
  $('setup-copied').textContent = setup.gateMsg;
  drawSetup();
};
$('setup').addEventListener('close', closeSetup);
$('setup-copy').onclick = async () => {
  const text = 'Singing Helper setup check (' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC)\n' + setupRows().map(([k, v]) => `${k}: ${v}`).join('\n');
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (_) { /* not allowed here */ }
  setup.lastReport = text;
  if (ok) { $('setup-copied').textContent = 'Copied. Paste it into Notes for the autopilot.'; return; }
  // no clipboard here (plain http on the home network, some WebViews): stop updating and show the report to copy by hand
  clearInterval(setup.timer); setup.timer = null;
  setup.roomBusy = false; $('setup-room').disabled = false;
  hearMic();
  $('setup-copied').textContent = 'Couldn’t copy here: the report is selected below; copy it (long-press or Ctrl+C).';
  const old = $('setup-report'); if (old) old.remove();
  const ta = document.createElement('textarea');
  ta.id = 'setup-report'; ta.readOnly = true; ta.rows = 10; ta.style.width = '100%'; ta.value = text;
  $('setup-body').append(ta);
  ta.focus(); ta.select();
};

window.__state = state; // handy for debugging in the console
window.__voice = { sung: refSung }; // for the tests (tests/e2e/review14.cjs)
window.__tv = { link: tvLink, feed: tvFeed }; // for the tests (tests/e2e/review13.cjs)
