// S32: karaoke-night soak test for tv.html. Plays 26 built-in songs back to back (two full rounds of the 13 built-in
// songs, pitch bars on, melody on, 4x slower CPU) with 450+ phone pitch packets per song so scoring, melody audio,
// lyrics, pitch-trail trimming, lag estimation and end-of-song summaries all run repeatedly. Checks that JS memory,
// DOM nodes, event listeners, AudioContexts, active timers and frame times don't keep growing from early to late songs.
//   node tests/e2e/tv-soak.cjs
const { test } = require('./lib.cjs');

const ROUNDS = 2; // 2 * 13 built-in songs = 26 songs back to back
const PITCH_PER_SONG = 460; // exceeds tv.js's 400-entry trail cap on every song

test('tv-soak', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 720 } });
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await p.addInitScript(() => {
    window.__today = new Date(2026, 11, 29);
    const realNow = performance.now.bind(performance);
    window.__realNow = realNow;
    let jump = 0;
    window.__advanceMs = (ms) => { jump += ms; };
    performance.now = () => realNow() + jump;

    // Count AudioContexts created (melody tone should reuse a single AudioContext across all songs).
    window.__audioContexts = 0;
    for (const k of ['AudioContext', 'webkitAudioContext']) {
      const Orig = window[k];
      if (!Orig) continue;
      window[k] = function (...a) { window.__audioContexts++; return new Orig(...a); };
      window[k].prototype = Orig.prototype;
    }

    // Track live setTimeout / setInterval counts so a leaking timer per song stands out immediately.
    const liveTimeouts = new Set();
    const liveIntervals = new Set();
    const origST = window.setTimeout.bind(window);
    const origCT = window.clearTimeout.bind(window);
    const origSI = window.setInterval.bind(window);
    const origCI = window.clearInterval.bind(window);
    window.setTimeout = (fn, d, ...rest) => {
      let id;
      id = origST((...args) => { liveTimeouts.delete(id); if (typeof fn === 'function') fn(...args); }, d, ...rest);
      liveTimeouts.add(id);
      return id;
    };
    window.clearTimeout = (id) => { liveTimeouts.delete(id); return origCT(id); };
    window.setInterval = (fn, d, ...rest) => {
      const id = origSI(fn, d, ...rest);
      liveIntervals.add(id);
      return id;
    };
    window.clearInterval = (id) => { liveIntervals.delete(id); return origCI(id); };
    window.__timers = () => ({ timeouts: liveTimeouts.size, intervals: liveIntervals.size });

    // Measure wall-clock requestAnimationFrame intervals while singing.
    window.__measureFrames = (count) => new Promise((resolve) => {
      const dts = [];
      let prev = null;
      const step = () => {
        const now = realNow();
        if (prev != null) dts.push(now - prev);
        prev = now;
        if (dts.length >= count) resolve(dts);
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  });

  await p.route('**/songs/index.json', (r) => r.fulfill({ status: 404, body: '' }));
  await p.goto(url + 'tv.html');
  await p.waitForSelector('#songs button');
  const songCount = await p.$$eval('#songs button', (bs) => bs.length);
  check('at least 13 built-in songs loaded', songCount >= 13, String(songCount));

  const metrics = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const [{ metrics: raw }, domAndTimers] = await Promise.all([
      cdp.send('Performance.getMetrics'),
      p.evaluate(() => ({ timers: window.__timers(), audioContexts: window.__audioContexts })),
    ]);
    const map = Object.fromEntries(raw.map((m) => [m.name, m.value]));
    return {
      heapMB: map.JSHeapUsedSize / (1024 * 1024),
      nodes: map.Nodes,
      listeners: map.JSEventListeners,
      timeouts: domAndTimers.timers.timeouts,
      intervals: domAndTimers.timers.intervals,
      audioContexts: domAndTimers.audioContexts,
    };
  };

  let seq = 1;
  const totalSongs = songCount * ROUNDS;
  const samples = [];

  // Warm up one GC snapshot on the library screen before the run starts.
  const base = await metrics();

  for (let run = 0; run < totalSongs; run++) {
    const idx = run % songCount;
    await p.click(`#songs button[data-i="${idx}"]`);
    await p.waitForSelector('#sing:not([hidden])');

    // Play through start -> middle -> end with real rAF rendering and 460 pitch frames per song.
    const info = await p.evaluate(({ seqStart, pitchCount }) => {
      const st = window.SHTV.state();
      const first = st.first != null ? st.first : 1000;
      let seq = seqStart;
      // Early singing before/into the first note (exercises foldNear and countdown dots).
      window.__advanceMs(Math.max(0, first - 400));
      const baseHz = 220;
      for (let i = 0; i < 80; i++) {
        const now = performance.now();
        const hz = i % 15 === 0 ? 0 : baseHz * Math.pow(2, ((i % 7) - 3) / 12);
        window.SHTV.message(JSON.stringify({ v: 1, type: 'pitch', seq: seq++, hz, conf: 0.9, ms: now }), now);
        window.__advanceMs(25);
      }
      return { seq, title: st.song };
    }, { seqStart: seq, pitchCount: PITCH_PER_SONG });
    seq = info.seq;

    // Render live frames during singing (under 4x CPU throttle).
    const frameDts = await p.evaluate(() => window.__measureFrames(6));

    // Exercise pause/resume and word-shift timers periodically (as happens during a real karaoke night).
    if (run % 4 === 0) {
      await p.keyboard.press('Enter');
      await p.waitForFunction(() => SHTV.state().paused);
      await p.keyboard.press('Enter');
      await p.waitForFunction(() => !SHTV.state().paused);
    }
    if (run === 0 || run === songCount) {
      await p.keyboard.press('ArrowRight');
      await p.keyboard.press('ArrowLeft');
    }

    // Stream remaining pitch frames past 400 (forces S.trail trimming + S.raw growth), then finish the song.
    const after = await p.evaluate(({ seqStart, remaining }) => {
      let seq = seqStart;
      const midNotes = [220, 246.94, 261.63, 293.66, 329.63, 293.66, 261.63, 196];
      for (let i = 0; i < remaining; i++) {
        const now = performance.now();
        const hz = i % 12 === 0 ? 0 : midNotes[i % midNotes.length];
        window.SHTV.message(JSON.stringify({ v: 1, type: 'pitch', seq: seq++, hz, conf: 0.92, ms: now }), now);
        window.__advanceMs(25);
      }
      // Jump past endT + 1500 so the next rAF calls finish().
      window.__advanceMs(120000);
      return seq;
    }, { seqStart: seq, remaining: PITCH_PER_SONG - 80 });
    seq = after;

    await p.waitForSelector('#done:not([hidden])', { timeout: 6000 });
    const scoreText = (await p.textContent('#final')).trim();
    if (run === 0 || run === totalSongs - 1) {
      check(`song ${run + 1} (${info.title}) reached end screen with a score`, /^\d/.test(scoreText), scoreText);
    }

    // Exercise D-pad/Back return to library (also runs stopSong() and drawLibrary()).
    await p.keyboard.press('Escape');
    await p.waitForSelector('#library:not([hidden])', { timeout: 6000 });

    const melOff = await p.evaluate(() => window.__melody == null);
    if (!melOff) check(`song ${run + 1} silenced melody on library return`, false);

    // Measure every song in early/late windows (and every 4th mid song) with GC so comparisons match the same songs.
    const roundIdx = run % songCount;
    const doGc = roundIdx < 5 || run % 4 === 0 || run === totalSongs - 1;
    let m;
    if (doGc) m = await metrics();
    const sorted = [...frameDts].sort((a, b) => a - b);
    const medFrame = sorted[Math.floor(sorted.length / 2)];
    samples.push({ run: run + 1, round: Math.floor(run / songCount) + 1, roundIdx, title: info.title, medFrame, ...(m || {}) });
    if (doGc) {
      console.log(`     song ${String(run + 1).padStart(2)}/${totalSongs}: heap ${m.heapMB.toFixed(2)} MB, nodes ${m.nodes}, listeners ${m.listeners}, timers ${m.timeouts}/${m.intervals}, ctx ${m.audioContexts}, frame ${medFrame.toFixed(1)} ms`);
    }
  }

  // Wait briefly for any transient short timeout, then inspect final steady state.
  await sleep(100);
  const end = await metrics();
  const r1 = samples.filter((s) => s.round === 1 && s.roundIdx < 5 && s.heapMB != null);
  const r2 = samples.filter((s) => s.round === 2 && s.roundIdx < 5 && s.heapMB != null);
  const avg = (arr, k) => arr.reduce((a, x) => a + x[k], 0) / arr.length;
  const earlyHeap = avg(r1, 'heapMB'), lateHeap = avg(r2, 'heapMB');
  const earlyNodes = avg(r1, 'nodes'), lateNodes = avg(r2, 'nodes');
  const earlyListeners = avg(r1, 'listeners'), lateListeners = avg(r2, 'listeners');
  const earlyFrame = avg(samples.slice(1, 6), 'medFrame'); // skip song 1 cold JIT
  const lateFrame = avg(samples.slice(-5), 'medFrame');

  console.log(`     base: heap ${base.heapMB.toFixed(2)} MB, nodes ${base.nodes}, listeners ${base.listeners}, timers ${base.timeouts}/${base.intervals}`);
  console.log(`     round 1 avg (songs 1-5):  heap ${earlyHeap.toFixed(2)} MB, nodes ${earlyNodes.toFixed(1)}, listeners ${earlyListeners.toFixed(1)}, frame ${earlyFrame.toFixed(1)} ms`);
  console.log(`     round 2 avg (same songs): heap ${lateHeap.toFixed(2)} MB, nodes ${lateNodes.toFixed(1)}, listeners ${lateListeners.toFixed(1)}, frame ${lateFrame.toFixed(1)} ms`);

  check('played at least 25 songs back to back', totalSongs >= 25, String(totalSongs));
  check('reused at most one AudioContext across all songs', end.audioContexts <= 1, String(end.audioContexts));
  check('JS heap did not keep growing (<= +2.0 MB and <= +50%)', lateHeap - earlyHeap <= 2.0 && lateHeap <= earlyHeap * 1.5 + 0.5, `${earlyHeap.toFixed(2)} -> ${lateHeap.toFixed(2)} MB`);
  check('DOM nodes did not keep growing (<= +20)', lateNodes - earlyNodes <= 20, `${earlyNodes.toFixed(1)} -> ${lateNodes.toFixed(1)}`);
  check('event listeners did not keep growing (<= +5)', lateListeners - earlyListeners <= 5, `${earlyListeners.toFixed(1)} -> ${lateListeners.toFixed(1)}`);
  check('active timers stayed bounded', end.timeouts <= base.timeouts + 2 && end.intervals <= base.intervals, `timeouts ${base.timeouts}->${end.timeouts}, intervals ${base.intervals}->${end.intervals}`);
  check('frame times did not slow down (> 2x + 15 ms)', lateFrame <= earlyFrame * 2 + 15, `${earlyFrame.toFixed(1)} -> ${lateFrame.toFixed(1)} ms`);
  check('still on library with melody silenced after last song', await p.evaluate(() => SHTV.state().screen === 'library' && window.__melody == null));
});
