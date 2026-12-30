// S35: the TV's own sound leaking into the wireless mic (original singer + backing band, 20-80 ms late, with room echo).
// Part 1 runs the real pitch worklet and Scorer across -15..-30 dB bleed.
// Part 2 verifies the TV page (SHTV.message) scores 0 with 0 dots on gated bleed alone and scores high when singing.
// Part 3 drives "Check my setup" -> Measure TV / room (8 s) -> sing -> Use gate -> reload, plus the too-loud warning
// and a 360 px narrow phone check.
//   node tests/e2e/room-bleed.cjs
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('./lib.cjs');

const HERE = __dirname;
const ROOT = path.join(HERE, '..', '..');
const workletSrc = fs.readFileSync(path.join(ROOT, 'pitch-worklet.js'), 'utf8').replace(/currentTime;/, 'env.currentTime;');

function runWorklet(sig, sr, gate) {
  const out = [];
  const env = { currentTime: 0 };
  const Cls = new Function(
    'AudioWorkletProcessor', 'registerProcessor', 'env', 'sampleRate',
    'let currentTime = 0;\n' + workletSrc + '\nreturn PitchProcessor;',
  )(
    class { constructor() { this.port = { postMessage: (m) => out.push(m) }; } },
    () => {},
    env,
    sr,
  );
  const proc = new Cls({ processorOptions: { gate } });
  for (let i = 0; i + 128 <= sig.length; i += 128) {
    env.currentTime = (i + 128) / sr;
    proc.process([[sig.subarray(i, i + 128)]]);
  }
  const frames = [];
  let next = 0;
  for (const m of out) {
    if (m.t >= next) {
      frames.push({ t: m.t - 0.01, hz: m.f || 0, conf: m.conf || 0, rms: m.rms || 0 });
      next = m.t + 0.02;
    }
  }
  return frames;
}

function broadbandMaxRms(sig) {
  let best = 0;
  for (let i = 0; i + 2048 <= sig.length; i += 2048) {
    let e = 0;
    for (let j = 0; j < 2048; j++) e += sig[i + j] * sig[i + j];
    const r = Math.sqrt(e / 2048);
    if (r > best) best = r;
  }
  return best;
}

function makeVoice(notes, N, sr, rmsTarget, transpose = 0) {
  const x = new Float32Array(N);
  let phase = 0;
  for (let i = 0; i < N; i++) {
    const ms = (i / sr) * 1000;
    const n = notes.find((k) => ms >= k.t && ms < k.t + k.dur);
    if (!n) continue;
    const env = Math.min(1, (ms - n.t) / 25, (n.t + n.dur - ms) / 35);
    const vib = 0.12 * Math.sin(2 * Math.PI * 5.5 * (i / sr));
    const hz = 440 * Math.pow(2, (n.midi + transpose + vib - 69) / 12);
    phase += (2 * Math.PI * hz) / sr;
    const amps = [1, 0.65, 0.45, 0.3, 0.18, 0.1];
    let s = 0;
    for (let h = 0; h < amps.length; h++) s += amps[h] * Math.sin(phase * (h + 1));
    x[i] = s * env;
  }
  let e = 0, c = 0;
  for (let i = 0; i < N; i++) if (Math.abs(x[i]) > 1e-6) { e += x[i] * x[i]; c++; }
  const g = c ? rmsTarget / Math.sqrt(e / c) : 0;
  for (let i = 0; i < N; i++) x[i] *= g;
  return x;
}

function makeBand(N, sr, rmsTarget) {
  const x = new Float32Array(N);
  const freqs = [130.81, 164.81, 196.0, 261.63];
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (const f of freqs) s += Math.sin((2 * Math.PI * f * i) / sr);
    x[i] = s;
  }
  let e = 0;
  for (let i = 0; i < N; i++) e += x[i] * x[i];
  const g = rmsTarget / Math.sqrt(e / N);
  for (let i = 0; i < N; i++) x[i] *= g;
  return x;
}

function makeRoomBleed(clean, sr, dbRel, delayMs) {
  const x = new Float32Array(clean.length);
  const scale = Math.pow(10, dbRel / 20);
  const taps = [[delayMs, 1.0], [delayMs + 23, 0.38], [delayMs + 57, 0.2], [delayMs + 105, 0.1]];
  for (const [d, a] of taps) {
    const off = Math.round((d / 1000) * sr);
    for (let i = off; i < clean.length; i++) x[i] += clean[i - off] * a * scale;
  }
  return x;
}

function fakeRoomMic() {
  const make = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (stream) {
    if (window.__roomMic) return make.call(this, stream);
    const osc = this.createOscillator(), env = this.createGain();
    osc.setPeriodicWave(this.createPeriodicWave(new Float32Array(7), new Float32Array([0, 1, 0.65, 0.45, 0.3, 0.18, 0.1]), { disableNormalization: true }));
    osc.frequency.value = 261.63;
    // Gain = rms * sqrt(2) / sqrt(sum a_k^2); sum(a_k^2) = 1.8474, so rms / 0.9611 ~= rms * 1.04
    const rmsToGain = (rms) => rms * 1.04;
    env.gain.value = rmsToGain(0.044);
    osc.connect(env);
    osc.start();
    window.__roomMic = {
      setRms(rms) { env.gain.setValueAtTime(rmsToGain(rms), osc.context.currentTime); },
    };
    return env;
  };
}

test('room-bleed', async ({ url, newPage, check }) => {
  const { Scorer, LEVELS, hzToMidi, suggestGate, encodePitch } = await import('../../karaoke.js');

  // ---- Part 1: worklet + Scorer across living-room TV bleed levels and delays
  const sr = 48000;
  const chart = {
    notes: [
      { t: 500, dur: 600, midi: 60 },
      { t: 1150, dur: 600, midi: 64 },
      { t: 1800, dur: 600, midi: 67 },
      { t: 2500, dur: 800, midi: 65 },
      { t: 3400, dur: 700, midi: 62 },
    ],
  };
  const N = Math.floor(4.6 * sr);
  const tvFull = new Float32Array(N);
  const tvOrig = makeVoice(chart.notes, N, sr, 0.14);
  const band = makeBand(N, sr, 0.08);
  for (let i = 0; i < N; i++) tvFull[i] = tvOrig[i] + band[i];

  const scoreOf = (frames) => {
    const s = new Scorer(chart, { tolerance: LEVELS.normal });
    for (const f of frames) s.frame(f.t * 1000, f.hz > 0 ? hzToMidi(f.hz) : null);
    return { pts: s.points, dots: frames.filter((f) => f.hz > 0).length };
  };

  let defaultBleedWorst = 0;
  let gatedBleedWorst = 0;
  let gatedDotsWorst = 0;
  let gatedMixWorstDrop = 0;
  let gatedOffWorst = 0;
  let tvSampleBleed = null;
  let tvSampleMix = null;

  for (const voiceRms of [0.15, 0.08]) {
    const singer = makeVoice(chart.notes, N, sr, voiceRms);
    const singerOff = makeVoice(chart.notes, N, sr, voiceRms, 2);
    const clean = scoreOf(runWorklet(singer, sr, 0.008)).pts;
    for (const db of [-15, -20, -25, -30]) {
      for (const delayMs of [20, 50, 80]) {
        const bleed = makeRoomBleed(tvFull, sr, db, delayMs);
        const defAlone = scoreOf(runWorklet(bleed, sr, 0.008));
        if (db >= -25) defaultBleedWorst = Math.max(defaultBleedWorst, defAlone.pts);

        const sg = suggestGate(broadbandMaxRms(bleed), voiceRms);
        const gatedFrames = runWorklet(bleed, sr, sg.gate);
        const gatedAlone = scoreOf(gatedFrames);
        gatedBleedWorst = Math.max(gatedBleedWorst, gatedAlone.pts);
        gatedDotsWorst = Math.max(gatedDotsWorst, gatedAlone.dots);

        const mix = new Float32Array(N);
        const mixOff = new Float32Array(N);
        for (let i = 0; i < N; i++) { mix[i] = singer[i] + bleed[i]; mixOff[i] = singerOff[i] + bleed[i]; }
        const mixFrames = runWorklet(mix, sr, sg.gate);
        const gatedMix = scoreOf(mixFrames);
        gatedMixWorstDrop = Math.max(gatedMixWorstDrop, clean - gatedMix.pts);
        gatedOffWorst = Math.max(gatedOffWorst, scoreOf(runWorklet(mixOff, sr, sg.gate)).pts);

        if (voiceRms === 0.15 && db === -15 && delayMs === 50) {
          tvSampleBleed = gatedFrames;
          tvSampleMix = mixFrames;
        }
      }
    }
  }
  check('default 0.008 gate lets living-room TV bleed score high (reproduces S35)', defaultBleedWorst > 5000, defaultBleedWorst);
  check('suggested gate: nobody singing scores 0 with 0 dots at -15..-30 dB, 20-80 ms echo', gatedBleedWorst === 0 && gatedDotsWorst === 0, `pts=${gatedBleedWorst}, dots=${gatedDotsWorst}`);
  check('suggested gate: singer score barely changes (<= 500 pt drop, incl. quiet voice)', gatedMixWorstDrop <= 500, gatedMixWorstDrop);
  check('suggested gate: off-pitch singer gets no free points from TV bleed', gatedOffWorst === 0, gatedOffWorst);

  // (Real singers, and how the 8 s measurement does at different places in a song: tests/real-room.mjs.)

  // ---- Part 2: TV page scorer (tv.html) with gated phone messages
  // #BPM:300 -> 50 ms beats, #GAP:500 -> matches chart notes exactly (500/600, 1150/600, 1800/600, 2500/800, 3400/700 ms)
  const tvChart = '#TITLE:BleedTest\n#BPM:300\n#GAP:500\n: 0 12 0 a \n: 13 12 4 b \n: 26 12 7 c \n: 40 16 5 d \n: 58 14 2 e\nE\n';
  const tvScore = async (frames) => {
    const tv = await newPage({ viewport: { width: 960, height: 540 } });
    await tv.route('**/songs/index.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ txt: 'songs/bleed.txt' }]) }));
    await tv.route('**/songs/bleed.txt', (r) => r.fulfill({ contentType: 'text/plain', body: tvChart }));
    await tv.goto(url + 'tv.html');
    await tv.waitForSelector('#songs button');
    await tv.evaluate(() => { localStorage.setItem('tv_lag', '0'); });
    await tv.reload();
    await tv.waitForSelector('#songs button');
    await tv.click('#songs button[data-i="0"]');
    await tv.waitForFunction(() => SHTV.state().screen === 'sing');
    const msgs = frames.map((f, i) => ({ t: f.t * 1000, msg: encodePitch(i + 1, f.hz, f.conf) }));
    const res = await tv.evaluate((items) => {
      // replay against the TV's song clock: shift arrival relative to current song time
      const t0 = SHTV.state().t;
      const now0 = performance.now();
      for (const it of items) SHTV.message(it.msg, now0 + (it.t - t0));
      return { pts: SHTV.state().points, dots: document.getElementById('score').textContent };
    }, msgs);
    await tv.close();
    return res;
  };
  const tvBleedRes = await tvScore(tvSampleBleed);
  const tvMixRes = await tvScore(tvSampleMix);
  check('TV scorer: gated -15 dB room bleed alone scores 0', tvBleedRes.pts === 0, tvBleedRes.pts);
  check('TV scorer: singer over gated -15 dB bleed scores high', tvMixRes.pts >= 9000, tvMixRes.pts);

  // ---- Part 3: "Check my setup" room measurement + one-tap gate apply (including > 0.05 persistence)
  const p = await newPage({ viewport: { width: 360, height: 700 }, isMobile: true, hasTouch: true });
  await p.addInitScript(fakeRoomMic);
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.click('#setup-btn');
  await p.waitForFunction(() => document.getElementById('setup').open && window.__state.node && window.__roomMic);
  await p.click('#setup-room');
  await p.waitForFunction(() => /Room measured/.test(document.getElementById('setup-copied').textContent), null, { timeout: 15000 });
  await p.waitForTimeout(300);
  check('a high gate is not offered before his own voice was measured', await p.evaluate(() => document.getElementById('setup-gate-apply').hidden));
  await p.evaluate(() => window.__roomMic.setRms(0.15));
  await p.waitForFunction(() => !document.getElementById('setup-gate-apply').hidden && /dB above TV/.test(document.getElementById('setup-body').textContent), null, { timeout: 4000 });
  check('10 dB apart: says soft singing may be missed', /Soft singing may be missed/.test(await p.textContent('#setup-body')));
  const sideways = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('360 px phone: Check my setup with room gate buttons does not scroll sideways', sideways <= 0, sideways);
  await p.click('#setup-gate-apply');
  const applied = await p.evaluate(() => ({ val: +document.getElementById('gate').value, lbl: document.getElementById('gate-v').textContent, saved: JSON.parse(localStorage.getItem('prefs') || '{}').gate }));
  check('Use gate sets a value above 0.05 without clamping and updates #gate-v', applied.val > 0.05 && applied.val <= 0.15 && applied.lbl === applied.val.toFixed(3) && +applied.saved === applied.val, JSON.stringify(applied));
  await p.reload();
  const after = await p.evaluate(() => ({ val: +document.getElementById('gate').value, lbl: document.getElementById('gate-v').textContent }));
  check('high room gate (> 0.05) persists across reload', after.val === applied.val && after.lbl === applied.lbl, JSON.stringify(after));

  // TV too loud relative to voice -> warns, hides apply button
  // Reset saved gate low so a 0.10 voice with 0.08 bleed is heard as pitched frames by the worklet
  await p.evaluate(() => { const g = document.getElementById('gate'); g.value = '0.008'; g.dispatchEvent(new Event('input')); g.dispatchEvent(new Event('change')); });
  await p.click('#setup-btn');
  await p.waitForFunction(() => document.getElementById('setup').open && window.__state.node && window.__roomMic);
  await p.evaluate(() => window.__roomMic.setRms(0.08));
  await p.click('#setup-room');
  await p.waitForFunction(() => /Room measured/.test(document.getElementById('setup-copied').textContent), null, { timeout: 15000 });
  await p.evaluate(() => window.__roomMic.setRms(0.10));
  await p.waitForFunction(() => /TV is too close/.test(document.getElementById('setup-body').textContent), null, { timeout: 4000 });
  check('TV nearly as loud as voice: warns and hides apply button', await p.evaluate(() => document.getElementById('setup-gate-apply').hidden));
  // a gate left over his voice (a louder evening): he isn't heard, so the lower one is offered without his voice
  await p.evaluate(() => { const g = document.getElementById('gate'); g.value = '0.12'; g.dispatchEvent(new Event('input')); g.dispatchEvent(new Event('change')); window.__roomMic.setRms(0.03); });
  // and the report couldn't be copied just before (that stops the dialog's updates)
  await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
  await p.click('#setup-copy');
  await p.waitForFunction(() => document.getElementById('setup-report'));
  await p.click('#setup-room');
  await p.waitForFunction(() => /Room measured/.test(document.getElementById('setup-copied').textContent), null, { timeout: 15000 }).catch(() => {});
  check('measuring works after a report that couldn’t be copied', /Room measured/.test(await p.textContent('#setup-copied')), await p.textContent('#setup-copied'));
  await p.evaluate(() => window.__roomMic.setRms(0.09)); await p.waitForTimeout(500);
  check('a gate over his voice: the lower one is offered at once', await p.evaluate(() => !document.getElementById('setup-gate-apply').hidden));
  await p.click('#setup-gate-apply'); await p.waitForTimeout(1800);
  check('then he is heard and measured', /voice −?-?\d+ dB/.test(await p.textContent('#setup-body')), await p.textContent('#setup-body'));
  await p.close();
});
