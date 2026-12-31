// The laptop's own mic, shared by the practice page (app.js) and the karaoke screen (tv.js): hearing it through the
// speakers / TV, placing each pitch at the moment it was sung, and (karaoke screen) opening and re-opening the mic.
import { GATE_FLOOR } from './karaoke.js';

// Hear my mic: mic -> volume -> soft limit -> speakers / TV. The limit (no look-ahead, so no added delay) keeps a squeal
// from getting louder than HEAR_MAX.
export const HEAR_MAX = 0.5, HEAR_GAIN = 3;
export function hearThrough(ctx, src) {
  const gain = ctx.createGain(), limit = ctx.createWaveShaper(), curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) curve[i] = HEAR_MAX * Math.tanh((i / 1024 - 1) / HEAR_MAX);
  limit.curve = curve; gain.gain.value = 0;
  src.connect(gain).connect(limit).connect(ctx.destination);
  return {
    src, gain, limit,
    volume(pct) { const v = pct / 100; gain.gain.setTargetAtTime(HEAR_GAIN * v * v, ctx.currentTime, 0.03); },
    stop() { try { src.disconnect(gain); } catch (_) { /* already */ } gain.disconnect(); limit.disconnect(); },
  };
}

// When it was sung, on the page's clock: the worklet stamps each pitch with the audio clock (at, seconds), so after a
// stall of the page (garbage collection, drawing) the queued pitches keep their own moments instead of all getting
// the moment the page caught up. The audio clock is placed on the page clock by the smallest delay seen (the pitches
// that came straight through); a new mic (new audio clock) or a pause starts that again.
export class SungClock {
  place(now, at) {
    if (at == null || !isFinite(at)) return now;
    const off = now - at * 1000, o = this.c;
    if (!o || off < o.min || off - o.min > 1000 || now - o.seen > 1000) this.c = { min: off, seen: now, n: 0, cand: off };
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
    return Math.min(now, at * 1000 + this.c.min);
  }
}

// About 50 pitches a second are enough to score and draw; the first "not singing" after a pitch goes at once (the last
// pitch would otherwise be credited into the silence), then one every 100 ms.
export class Pace {
  constructor() { this.last = -1e9; this.lastHz = 0; }
  take(hz, t) {
    const gap = hz > 0 ? 20 : this.lastHz > 0 ? 0 : 100;
    if (t - this.last < gap && t >= this.last) return false;
    this.last = t; this.lastHz = hz;
    return true;
  }
}

// Chrome lists the default mic a second time, as "Default - <its name>" (in the browser's language), with the id
// "default" and the group of the real one.
const real = (id) => id && id !== 'default' && id !== 'communications';
// where the mic in use is in the list: by its id, else its group (it was opened as the default), else its name (two
// receivers of the same make have the same name, so that comes last); -1: not there
export function micIndex(all, { deviceId, groupId, label } = {}) {
  let i = real(deviceId) ? all.findIndex((d) => d.deviceId === deviceId) : -1;
  if (i < 0 && !real(deviceId) && groupId) { const g = all.filter((d) => d.groupId === groupId); i = g.length ? all.indexOf(g.find((d) => (label || '').endsWith(d.label)) || g[0]) : -1; }
  return i < 0 && label ? all.findIndex((d) => d.label === label) : i;
}

const saved = () => { try { return JSON.parse(localStorage.getItem('mic') || 'null') || null; } catch (_) { return null; } };
const save = (m) => { try { if (m) localStorage.setItem('mic', JSON.stringify(m)); else localStorage.removeItem('mic'); } catch (_) { /* storage off */ } };
// the gate set on the practice page ("Check my setup" can measure one for the TV's own sound), else the usual one
const gate = () => { try { const g = +JSON.parse(localStorage.getItem('prefs') || '{}').gate; return g > 0 && g < 1 ? g : GATE_FLOOR; } catch (_) { return GATE_FLOOR; } };

// The karaoke screen's mic. It shares the practice page's choice of mic (kept by id and name; a mic that isn't there falls
// back to the default one), lets go when unplugged and comes back by itself when it's plugged in again.
export class LocalMic {
  constructor({ onpitch, onchange }) {
    this.onpitch = onpitch; this.onchange = onchange || (() => {});
    this.on = false; this.starting = false; this.want = false; this.error = ''; this.label = ''; this.missing = ''; this.hearPct = 0;
    this.ticket = 0; this.ctx = null;
    const md = navigator.mediaDevices;
    if (md && md.addEventListener) md.addEventListener('devicechange', () => { clearTimeout(this.again); this.again = setTimeout(() => { if (this.want && (!this.on || this.missing)) this.open(); else this.onchange(); }, 400); });
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => this.wake(), true); // the browser may hold sound until a key or click
  }
  wake() { const c = this.ctx; if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); }
  async list() { try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.label && real(d.deviceId)); } catch (_) { return []; } }
  async context() {
    if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
    const ctx = new AudioContext({ latencyHint: 0 });
    try { await ctx.audioWorklet.addModule('pitch-worklet.js'); } catch (e) { ctx.close().catch(() => {}); throw e; }
    if (this.ctx && this.ctx.state !== 'closed') { ctx.close().catch(() => {}); return this.ctx; } // another start got there first
    return (this.ctx = ctx);
  }
  // every step of the browser's own voice processing adds delay: all off
  async stream() {
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, latency: 0 };
    const get = (id) => navigator.mediaDevices.getUserMedia({ audio: id ? { ...audio, deviceId: { exact: id } } : audio });
    const m = saved(); this.missing = '';
    if (!m || !m.id) return get();
    try { return await get(m.id); } catch (e) {
      if (!['OverconstrainedError', 'NotFoundError', 'NotReadableError'].includes(e.name)) throw e;
      let s = null;
      if (e.name !== 'NotReadableError') { // a new id for the same mic? (names only show once a mic is open)
        s = await get();
        const same = m.label && (await this.list()).find((d) => d.label === m.label);
        if (same) { s.getTracks().forEach((t) => t.stop()); save({ id: same.deviceId, label: same.label }); return get(same.deviceId); }
      }
      this.missing = m.label || 'your mic';
      return s || get();
    }
  }
  async open() {
    const ticket = ++this.ticket;
    this.want = true; this.stop(); this.starting = true; this.error = ''; this.onchange();
    let stream = null;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('open this page as http://127.0.0.1:8000/tv.html (the browser only gives the mic there)');
      stream = await this.stream();
      const ctx = await this.context();
      if (ticket !== this.ticket) { stream.getTracks().forEach((t) => t.stop()); return; } // another mic was chosen meanwhile
      ctx.resume().catch(() => {}); // not awaited: it waits for the first key or click
      const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'pitch-processor', { processorOptions: { minF: 70, maxF: 1400, hop: 128, gate: gate() } });
      const mute = ctx.createGain(); mute.gain.value = 0; src.connect(node); node.connect(mute).connect(ctx.destination); // a worklet only runs while connected
      const clock = new SungClock(), pace = new Pace();
      node.port.onmessage = (e) => { const r = e.data, now = performance.now(), t = clock.place(now, r.t), hz = r.f || 0; if (this.node === node && pace.take(hz, t)) this.onpitch(hz, t); };
      const track = stream.getAudioTracks()[0];
      track.addEventListener('ended', () => { if (this.track !== track) return; this.stop(); this.error = 'unplugged'; this.onchange(); });
      Object.assign(this, { on: true, src, node, mute, track, label: track.label || 'default mic' });
      this.hear(this.hearPct);
      const all = await this.list(), at = micIndex(all, { ...track.getSettings(), label: track.label });
      if (this.track === track && at >= 0) this.label = all[at].label; // "Default - Microphone (...)": its own name, as the Mic button shows it
    } catch (e) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (ticket !== this.ticket) return;
      this.error = e.name === 'NotAllowedError' ? 'not allowed: click the icon left of the address, allow the microphone, then press Mic'
        : e.name === 'NotFoundError' ? 'none found: plug it into the laptop' : e.name === 'NotReadableError' ? 'busy: another app is using it' : e.message;
    } finally { if (ticket === this.ticket) { this.starting = false; this.onchange(); } }
  }
  stop() {
    if (!this.on) return;
    this.on = false;
    if (this.monitor) { this.monitor.stop(); this.monitor = null; }
    this.node.port.postMessage({ stop: true });
    for (const n of [this.src, this.node, this.mute]) n.disconnect();
    this.track.stop(); this.node = this.track = null;
  }
  // the next mic after this one
  async next() {
    const all = await this.list();
    if (all.length) { const i = this.on ? micIndex(all, { ...this.track.getSettings(), label: this.label }) : -1, d = all[(i + 1) % all.length]; save({ id: d.deviceId, label: d.label }); }
    return this.open();
  }
  hear(pct) {
    this.hearPct = pct;
    if (!pct || !this.on) { if (this.monitor) { this.monitor.stop(); this.monitor = null; } return; }
    if (!this.monitor) this.monitor = hearThrough(this.ctx, this.src);
    this.monitor.volume(pct);
  }
  // mic to sound card, as the browser counts it (ms); what the TV adds after that isn't in it
  delay() {
    if (!this.on || !this.ctx) return null;
    const s = this.track.getSettings();
    return Math.round(((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0) + (s.latency || 0.01)) * 1000);
  }
}
