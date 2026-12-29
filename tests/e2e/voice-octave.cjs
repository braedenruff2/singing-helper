// S31: a singer whose voice is an octave (or two) from the song still sees his pitch on the bars, on the TV and on the
// phone / PC page. While a note is due that was always so; this also checks the moments just after a note (held a
// little long) and just before one (a little early), where there is no note to go by, and a wrong note far below the
// lowest bar, which must stay on the screen. What is drawn is read from the canvas calls, so no pixels are compared.
// node tests/e2e/voice-octave.cjs
const { test } = require('./lib.cjs');
// 50 ms beats: C4 0.5-1.3 s, E5 2.1-2.9 s, C4 3.7-4.7 s, then one far off so the song isn't over
const CHART = '#TITLE:Leaps\n#ARTIST:Tester\n#BPM:300\n#GAP:500\n: 0 16 0 low \n: 32 16 16 high \n: 64 20 0 low\n- 90\n: 110 10 0 end\nE\n';
const LOW = 60, HIGH = 76;
// what the singer sings at song time t: [note, what it is meant for]; the notes are held 400 ms long, E5 comes 250 ms early
const sings = `(t) => t >= 520 && t < 1300 ? ['low', 60] : t >= 1300 && t < 1650 ? ['held', 60] : t >= 1880 && t < 2100 ? ['early', 76]
  : t >= 2100 && t < 2900 ? ['high', 76] : t >= 2900 && t < 3250 ? ['heldHigh', 76] : t >= 3750 && t < 4650 ? ['wrong', 55] : null`;

// per frame: the bars drawn (middle, height) and the newest dot
function spy() {
  const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, arc = P.arc, arcTo = P.arcTo, rr = P.roundRect;
  let f = null;
  window.__frames = [];
  P.clearRect = function (...a) { f = { bars: [], dot: null, H: a[3] }; window.__frames.push(f); return clear.apply(this, a); };
  P.arc = function (x, y, ...r) { if (f) f.dot = { x, y, now: window.__now ? window.__now() : null }; return arc.call(this, x, y, ...r); };
  let n = 0;
  P.moveTo = ((was) => function (x, y) { n = 0; return was.call(this, x, y); })(P.moveTo);
  P.arcTo = function (x1, y1, x2, y2, r) { if (f && n++ === 0) f.bars.push({ y: (y1 + y2) / 2, h: y2 - y1 }); return arcTo.call(this, x1, y1, x2, y2, r); }; // tv.js's own rounded bars
  P.roundRect = function (x, y, w, h, r) { if (f) f.bars.push({ y: y + h / 2, h }); return rr.call(this, x, y, w, h, r); }; // the page's
}
// the dot's height in semitones above the low bar, for the frames of each part of the singing
function places(frames, kinds, per) {
  const out = {};
  frames.forEach((f, i) => {
    const k = kinds[i];
    if (!k || !f.dot || f.bars.length < 2) return;
    const low = f.bars.reduce((a, b) => (b.y > a.y ? b : a)), row = low.h / per;
    (out[k] = out[k] || []).push({ st: (low.y - f.dot.y) / row, inside: f.dot.y >= 0 && f.dot.y <= f.H });
  });
  return out;
}
const near = (list, want) => !!list && list.length > 5 && list.filter((p) => Math.abs(p.st - want) < 0.6).length >= list.length * 0.9;
const say = (list) => (list ? list.length + ' drawings, semitones above C4: ' + [...new Set(list.map((p) => Math.round(p.st)))].join(' ') : 'none');

test('voice-octave', async ({ url, newPage, check, shot }) => {
  const judge = (where, shift, r) => {
    const v = `${where}, voice ${shift > 0 ? '+' : ''}${shift}`;
    check(`${v}: on the bar while the note is due`, near(r.low, 0) && near(r.high, HIGH - LOW), say(r.low) + ' / ' + say(r.high));
    check(`${v}: a low note held too long stays at its bar`, near(r.held, 0), say(r.held));
    check(`${v}: a high note held too long stays at its bar`, near(r.heldHigh, HIGH - LOW), say(r.heldHigh));
    check(`${v}: a note sung a little early is at the bar to come`, near(r.early, HIGH - LOW), say(r.early));
    const w = r.wrong || [], late = w.slice(-Math.floor(w.length / 3));
    check(`${v}: a wrong note 5 under the lowest bar is on the screen`, late.length > 5 && late.every((p) => p.inside), late.filter((p) => !p.inside).length + ' of ' + late.length + ' outside');
  };
  for (const shift of [-12, 0, 12, -24]) {
    // ---- the TV, with the phone's pitch as messages
    const p = await newPage({ viewport: { width: 960, height: 540 } });
    await p.route('**/songs/index.json', (r) => r.fulfill({ contentType: 'application/json', body: '[{"txt":"songs/leaps.txt"}]' }));
    await p.route('**/songs/leaps.txt', (r) => r.fulfill({ contentType: 'text/plain', body: CHART }));
    await p.addInitScript(spy);
    await p.goto(url + 'tv.html');
    await p.waitForSelector('#songs button');
    await p.click('#songs button[data-i="0"]');
    await p.waitForSelector('#sing:not([hidden])');
    const tv = await p.evaluate(([src, up]) => new Promise((done) => {
      const sing = eval(src); let seq = 0, kinds = [], from = null, kind = null, was = null;
      const iv = setInterval(() => {
        const t = SHTV.state().t - 120, s = sing(t); // 120 ms: the TV's own Mic delay
        kind = s && s[0];
        SHTV.message(JSON.stringify({ v: 1, type: 'pitch', seq: ++seq, hz: s ? 440 * 2 ** ((s[1] + up - 69) / 12) : 0, conf: 0.9 }));
        // the drawings since the last message, when this message and the one before were the same kind of singing
        if (from == null) from = window.__frames.length;
        for (let i = kinds.length; i < window.__frames.length - from; i++) kinds.push(kind && kind === was ? kind : null);
        was = kind;
        if (t > 4700) { clearInterval(iv); done({ frames: window.__frames.slice(from), kinds }); }
      }, 15);
    }), [sings, shift]);
    if (shift === -12) await shot(p, 'voice-octave-tv.png');
    judge('TV', shift, places(tv.frames, tv.kinds, 0.8));
    await p.close();

    // ---- the phone / PC page, with its detector's messages
    const q = await newPage({ viewport: { width: 412, height: 840 } });
    await q.addInitScript(spy);
    await q.goto(url);
    await q.evaluate(() => localStorage.clear());
    await q.reload();
    await q.click('#start');
    await q.waitForFunction(() => window.__state.node);
    await q.setInputFiles('#usfile', { name: 'leaps.txt', mimeType: 'text/plain', buffer: Buffer.from(CHART) });
    await q.waitForFunction(() => window.__state.chart && window.__state.chart.notes.length === 4);
    const ph = await q.evaluate(([src, up]) => new Promise((done) => {
      const st = window.__state, sing = eval(src), hear = st.node.port.onmessage, port = st.node.port;
      port.onmessage = () => {}; // the test's fake mic stays out of it
      st.manualClock = performance.now(); st.offset = 0;
      let kinds = [], from = null, was = null;
      const iv = setInterval(() => {
        const t = window.__songPos(), s = sing(t), kind = s && s[0];
        hear.call(port, { data: { f: s ? 440 * 2 ** ((s[1] + up - 69) / 12) : 0, conf: 0.95, t: performance.now() / 1000, rms: 0.1, level: 0.1 } });
        if (from == null) from = window.__frames.length;
        for (let i = kinds.length; i < window.__frames.length - from; i++) kinds.push(kind && kind === was ? kind : null);
        was = kind;
        if (t > 4700) { clearInterval(iv); done({ frames: window.__frames.slice(from), kinds }); }
      }, 15);
    }), [sings, shift]);
    if (shift === -12) await shot(q, 'voice-octave-phone.png');
    judge('phone', shift, places(ph.frames, ph.kinds, 0.84));
    await q.close();
  }
});
