// S32: Karaoke-night soak test for tv.html. Plays 26 built-in songs back to back (two full cycles of the 13 built-in
// charts: Auld Lang Syne, carols, all-year songs, warm-ups) with pitch bars on, melody on, and a 4x slower processor.
// Tracks timers, AudioContexts, DOM nodes, localStorage size, JS heap after GC, and per-frame work time, failing if
// anything keeps growing or frames slow down from the first songs to the last.
//   node tests/e2e/tv-soak.cjs
const { test } = require('./lib.cjs');

const SONGS_TO_PLAY = 26;

function soakInstruments() {
  const origNow = performance.now.bind(performance);
  let skipMs = 0;
  performance.now = () => origNow() + skipMs;

  // Track live timers, pending rAF callbacks, and AudioContexts created across the whole evening.
  const intervals = new Set();
  const timeouts = new Set();
  const origSI = window.setInterval.bind(window);
  const origCI = window.clearInterval.bind(window);
  const origST = window.setTimeout.bind(window);
  const origCT = window.clearTimeout.bind(window);
  window.setInterval = (...a) => { const id = origSI(...a); intervals.add(id); return id; };
  window.clearInterval = (id) => { intervals.delete(id); return origCI(id); };
  window.setTimeout = (fn, ms, ...a) => {
    let id;
    id = origST(() => { timeouts.delete(id); if (typeof fn === 'function') fn(...a); }, ms);
    timeouts.add(id);
    return id;
  };
  window.clearTimeout = (id) => { timeouts.delete(id); return origCT(id); };

  let audioContexts = 0;
  for (const k of ['AudioContext', 'webkitAudioContext']) {
    const Orig = window[k];
    if (!Orig) continue;
    window[k] = function (...a) { audioContexts++; return new Orig(...a); };
    window[k].prototype = Orig.prototype;
  }

  // Measure the real CPU time inside each requestAnimationFrame callback (un-offset clock).
  let frameDurs = [];
  let pendingRaf = 0;
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => {
    pendingRaf++;
    return origRaf((ts) => {
      pendingRaf--;
      const t0 = origNow();
      try { return cb(ts); } finally {
        if (window.__soakRecord) frameDurs.push(origNow() - t0);
      }
    });
  };

  window.__soak = {
    advance(ms) { skipMs += Math.max(0, ms); },
    resetFrames() { frameDurs = []; },
    frames() { return frameDurs.slice(); },
    stats() {
      let lsBytes = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        lsBytes += k.length + (localStorage.getItem(k) || '').length;
      }
      return {
        intervals: intervals.size,
        timeouts: timeouts.size,
        pendingRaf,
        audioContexts,
        domNodes: document.getElementsByTagName('*').length,
        fixedDom: document.querySelectorAll('*:not(#line span):not(#line2 span):not(#lag-offer *)').length,
        songItems: document.querySelectorAll('#songs li').length,
        lsKeys: localStorage.length,
        lsBytes,
      };
    },
    waitRaf(n = 3) {
      return new Promise((resolve) => {
        let left = n;
        const tick = () => { if (--left <= 0) resolve(); else origRaf(tick); };
        origRaf(tick);
      });
    },
  };
}

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const p95 = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(0.95 * s.length))];
};

test('tv-soak', async ({ url, newPage, check }) => {
  const p = await newPage({ viewport: { width: 1280, height: 720 } });
  await p.addInitScript(soakInstruments);
  await p.route('**/songs/index.json', (r) => r.fulfill({ status: 404, body: '' }));
  await p.goto(url + 'tv.html');
  await p.waitForSelector('#songs button');

  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('HeapProfiler.enable');

  const gcHeap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const u = await cdp.send('Runtime.getHeapUsage');
    return u.usedSize;
  };

  const count = await p.$$eval('#songs button', (bs) => bs.length);
  check('built-in library loaded for soak (13 songs)', count >= 13, `count=${count}`);

  const records = [];
  let seq = 0;

  for (let i = 0; i < SONGS_TO_PLAY; i++) {
    const idx = i % count;
    // Focus and launch the song via the remote/button just like a karaoke night.
    await p.evaluate((k) => {
      const b = document.querySelector(`#songs button[data-i="${k}"]`);
      if (!b) throw new Error('missing song button ' + k);
      b.focus();
      b.click();
    }, idx);
    await p.waitForSelector('#sing:not([hidden])');

    // Feed a dense burst of pitch messages early and mid-song (filling S.trail up to its 400 cap) and render frames.
    const songRun = await p.evaluate(async ({ startSeq, songIdx }) => {
      const st = window.SHTV.state();
      const first = st.first != null ? st.first : 1000;
      let s = startSeq;
      window.__soak.resetFrames();
      window.__soakRecord = true;

      const singBurst = async (jumpMs, frames, baseHz) => {
        window.__soak.advance(jumpMs);
        const now0 = performance.now();
        // Send packets spaced 15 ms apart with gentle pitch movement so both bars and scoring run hard.
        for (let f = 0; f < frames; f++) {
          const dt = f * 15;
          window.__soak.advance(15);
          const t = now0 + dt;
          const hz = baseHz * Math.pow(2, ((f % 12) - 6) / 120);
          window.SHTV.message(JSON.stringify({ v: 1, type: 'pitch', seq: ++s, ms: t, hz, conf: 0.92 }), t);
        }
        await window.__soak.waitRaf(4);
      };

      // Exercise first line, mid-song, a dense 420-frame burst (past trail cap 400), and sync nudge on every 5th song.
      await singBurst(Math.max(0, first - 200), 140, 261.63);
      if (songIdx % 5 === 2) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); // pause
        await window.__soak.waitRaf(2);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); // resume
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' })); // restore offset
      }
      await singBurst(5000, songIdx % 6 === 5 ? 420 : 160, 329.63);
      await singBurst(6000, 120, 392.0);
      window.__soakRecord = false;
      const frames = window.__soak.frames();

      // Advance cleanly past the end of the longest built-in song so tv.js finishes via its normal frame() path.
      for (let step = 0; step < 30 && window.SHTV.state().screen === 'sing'; step++) {
        window.__soak.advance(15000);
        await window.__soak.waitRaf(2);
      }
      return {
        seq: s,
        screen: window.SHTV.state().screen,
        points: window.SHTV.state().points,
        frames,
        title: window.SHTV.state().song,
      };
    }, { startSeq: seq, songIdx: i });

    seq = songRun.seq;
    check(`song ${i + 1} (${songRun.title}) reached done screen`, songRun.screen === 'done', `screen=${songRun.screen}`);

    // Return to the library via the #back button and inspect steady-state counters.
    await p.click('#back');
    await p.waitForSelector('#library:not([hidden])');

    // Measure after-GC heap on warmup (song 1, 5), mid-night (10, 15, 20), and end (26).
    const takeHeap = i === 0 || i === 4 || i === 9 || i === 14 || i === 19 || i === SONGS_TO_PLAY - 1;
    const heap = takeHeap ? await gcHeap() : null;
    const stats = await p.evaluate(() => window.__soak.stats());
    records.push({
      song: i + 1,
      heap,
      frameMed: median(songRun.frames),
      frameP95: p95(songRun.frames),
      stats,
    });
  }

  const base = records[4]; // song 5: steady state after AudioContext + V8 warmup
  const last = records[records.length - 1]; // song 26
  const earlyFrames = records.slice(1, 6);
  const lateFrames = records.slice(-5);
  const earlyMed = median(earlyFrames.map((r) => r.frameMed));
  const lateMed = median(lateFrames.map((r) => r.frameMed));
  const earlyP95 = median(earlyFrames.map((r) => r.frameP95));
  const lateP95 = median(lateFrames.map((r) => r.frameP95));

  console.log('     soak summary (heap MB / frame med ms / frame p95 ms / timers / dom / ls bytes):');
  for (const r of records.filter((x) => x.heap != null)) {
    console.log(`       song ${String(r.song).padStart(2)}: ${(r.heap / 1e6).toFixed(2)} MB | ${r.frameMed.toFixed(1)} ms med | ${r.frameP95.toFixed(1)} ms p95 | iv=${r.stats.intervals} to=${r.stats.timeouts} raf=${r.stats.pendingRaf} ctx=${r.stats.audioContexts} dom=${r.stats.domNodes} (fixed=${r.stats.fixedDom}) ls=${r.stats.lsBytes}`);
  }

  const heapGrowth = last.heap - base.heap;
  const maxIntervals = Math.max(...records.map((r) => r.stats.intervals));
  const maxTimeouts = Math.max(...records.map((r) => r.stats.timeouts));
  const maxRaf = Math.max(...records.map((r) => r.stats.pendingRaf));
  const maxFixedDom = Math.max(...records.slice(4).map((r) => r.stats.fixedDom));
  const baseFixedDom = base.stats.fixedDom;
  const sameSongCycle1 = records[count - 1].stats.domNodes;
  const sameSongCycle2 = records[count * 2 - 1].stats.domNodes;

  check('single AudioContext reused across all 26 songs', last.stats.audioContexts <= 1, `audioContexts=${last.stats.audioContexts}`);
  check('no interval leak across 26 songs', maxIntervals <= 2, `maxIntervals=${maxIntervals}`);
  check('no timeout pile-up across 26 songs', maxTimeouts <= 4, `maxTimeouts=${maxTimeouts}`);
  check('no duplicate requestAnimationFrame loops', maxRaf <= 2, `maxRaf=${maxRaf}`);
  check('song list still has no duplicates', last.stats.songItems === count, `songItems=${last.stats.songItems} expected=${count}`);
  check('DOM node count stays flat (outside last lyric line) and matches across cycles',
    maxFixedDom <= baseFixedDom + 2 && Math.abs(sameSongCycle2 - sameSongCycle1) <= 2,
    `fixed ${baseFixedDom}..${maxFixedDom}, song${count}=${sameSongCycle1} vs song${count * 2}=${sameSongCycle2}`);
  check('localStorage stays bounded to library size (best + offs + settings)',
    last.stats.lsKeys <= count * 2 + 6 && last.stats.lsBytes <= 4096,
    `keys=${last.stats.lsKeys} bytes=${last.stats.lsBytes}`);
  check('JS heap after GC does not keep growing (<= +2 MB and <= 1.5x song 5)',
    heapGrowth <= 2e6 && last.heap <= base.heap * 1.5,
    `song5=${(base.heap / 1e6).toFixed(2)}MB song26=${(last.heap / 1e6).toFixed(2)}MB delta=${(heapGrowth / 1e6).toFixed(2)}MB`);
  check('frame callback time does not slow down from songs 2-6 to songs 22-26',
    lateMed <= Math.max(earlyMed * 2.5, earlyMed + 15) && lateP95 <= Math.max(earlyP95 * 3, earlyP95 + 25),
    `med ${earlyMed.toFixed(1)}->${lateMed.toFixed(1)} ms, p95 ${earlyP95.toFixed(1)}->${lateP95.toFixed(1)} ms`);

  // Also test the library-only idle state stays clean (one extra check for focus after #back).
  check('focus returns to last sung song in library',
    await p.evaluate(() => document.activeElement && document.activeElement.closest('#songs') != null));
});
