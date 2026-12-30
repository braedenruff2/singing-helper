// Live song pitch from a shared tab: a vocal-like melody over bass and noise should be tracked.
// node tests/e2e/live-song-pitch.cjs
const { test } = require('./lib.cjs');
test('live-song-pitch', async ({ url, newPage, check, shot }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url);
  await p.click('#start');
  const res = await p.evaluate(async () => {
    // fake "song": vocal-like melody + bass + noise, as a MediaStream
    const ac = new AudioContext(); const dest = ac.createMediaStreamDestination();
    const voice = ac.createOscillator(); voice.type = 'sawtooth';
    const vg = ac.createGain(); vg.gain.value = 0.25; const vf = ac.createBiquadFilter(); vf.type = 'lowpass'; vf.frequency.value = 2500;
    voice.connect(vf).connect(vg).connect(dest);
    const bass = ac.createOscillator(); bass.type = 'triangle'; bass.frequency.value = 55; const bg = ac.createGain(); bg.gain.value = 0.35; bass.connect(bg).connect(dest);
    const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.04;
    const ns = ac.createBufferSource(); ns.buffer = nb; ns.loop = true; ns.connect(dest);
    const melody = [196, 220, 247, 262, 294, 330, 349, 392];
    const t0 = ac.currentTime + 0.1;
    melody.forEach((f, i) => voice.frequency.setValueAtTime(f, t0 + i * 0.5));
    voice.start(); bass.start(); ns.start();
    await window.__captureSong(dest.stream);
    const got = [];
    await new Promise((r) => { let k = 0; const id = setInterval(() => { const rp = window.__state.ref.pitch; got.push(rp ? Math.round(440 * 2 ** ((rp.midi - 69) / 12)) : 0); if (++k >= 16) { clearInterval(id); r(); } }, 250); });
    return got;
  });
  const want = [196, 220, 247, 262, 294, 330, 349, 392].flatMap((f) => [f, f]);
  const right = res.filter((f, i) => f && Math.abs(12 * Math.log2(f / want[i])) < 0.6).length;
  check('melody tracked (at least 14 of 16 samples)', right >= 14, `${right}/16: ${res.join(',')}`);
  await shot(p, 'live-song-pitch.png');
  await p.click('#capture');
  check('Stop song pitch turns it off', (await p.evaluate(() => window.__state.ref.pitch)) == null && /Live song pitch/.test(await p.textContent('#capture')));

  // a stereo mix: the singer in the middle, a louder synth on the left and another on the right; then a one-channel sound
  const more = await p.evaluate(async () => {
    const listen = async (channels) => {
      const ac = new AudioContext(), dest = ac.createMediaStreamDestination(); dest.channelCount = channels;
      const merge = ac.createChannelMerger(2); merge.connect(dest);
      const saw = (f, g, chans) => { const o = ac.createOscillator(), v = ac.createGain(), lp = ac.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.value = f; lp.frequency.value = 2500; v.gain.value = g; o.connect(lp).connect(v); chans.forEach((c) => v.connect(merge, 0, c)); o.start(); return o; };
      saw(330, 0.15, [0, 1]);
      if (channels === 2) { // the two beside him play tunes of their own, sometimes the loudest thing in the mono sum
        const tune = (o, fs) => { for (let i = 0; i < 40; i++) o.frequency.setValueAtTime(fs[i % fs.length], ac.currentTime + i * 0.24); };
        tune(saw(233, 0.28, [0]), [233, 415, 208, 466]); tune(saw(415, 0.28, [1]), [277, 196, 494, 233]);
      }
      await window.__captureSong(dest.stream);
      await new Promise((r) => setTimeout(r, 800));
      const got = [];
      for (let k = 0; k < 40; k++) { await new Promise((r) => setTimeout(r, 60)); const rp = window.__state.ref.pitch; got.push(rp ? Math.round(rp.midi) : null); }
      document.getElementById('capture').click();
      await ac.close();
      return got;
    };
    return { stereo: await listen(2), mono: await listen(1) };
  });
  check('stereo mix: the singer in the middle (E4 = 64)', more.stereo.filter((m) => m === 64).length >= 36, more.stereo.join(','));
  check('one-channel sound works too', more.mono.filter((m) => m === 64).length >= 36, more.mono.join(','));

  // stopping must clear ref.recent so restarting does not emit stale pitches from the previous stream
  const stale = await p.evaluate(async () => {
    const afterStopLen = window.__state.ref.recent.length;
    const ac = new AudioContext(), dest = ac.createMediaStreamDestination();
    const g = ac.createGain(); g.gain.value = 0;
    const o = ac.createOscillator(); o.frequency.value = 330; o.connect(g).connect(dest); o.start();
    await window.__captureSong(dest.stream);
    await new Promise((r) => setTimeout(r, 80));
    const afterSilent = window.__state.ref.pitch;
    document.getElementById('capture').click();
    await ac.close();
    return { afterStopLen, afterSilent };
  });
  check('stopCapture clears ref.recent so restarting with silence emits no stale pitch', stale.afterStopLen === 0 && stale.afterSilent == null, JSON.stringify(stale));

  // cancelling during a pending ctx.resume() must stop the stream and leave capture off
  const race = await p.evaluate(async () => {
    const ctx = window.__state.ctx;
    const origResume = ctx.resume.bind(ctx);
    let release;
    const gate = new Promise((r) => { release = r; });
    Object.defineProperty(ctx, 'state', { configurable: true, get: () => 'suspended' });
    ctx.resume = () => gate;
    document.getElementById('ahead').checked = true;
    const ac = new AudioContext(), dest = ac.createMediaStreamDestination();
    const o = ac.createOscillator(); o.frequency.value = 330; o.connect(dest); o.start();
    const t1 = dest.stream.getAudioTracks()[0];
    const p1 = window.__captureSong(dest.stream);
    await new Promise((r) => setTimeout(r, 30));
    // concurrent second call with another stream must stop its track immediately and not take over
    const dest2 = ac.createMediaStreamDestination();
    const o2 = ac.createOscillator(); o2.frequency.value = 440; o2.connect(dest2); o2.start();
    const t2 = dest2.stream.getAudioTracks()[0];
    const p2 = window.__captureSong(dest2.stream);
    await Promise.race([p2, new Promise((r) => setTimeout(r, 150))]);
    const t2Ended = t2.readyState === 'ended';
    // track ends while p1 is still awaiting ctx.resume()
    t1.stop();
    release();
    await Promise.allSettled([p1, p2]);
    delete ctx.state;
    ctx.resume = origResume;
    document.getElementById('ahead').checked = false;
    const leftOn = window.__state.refTrack != null || window.__state.refTimer != null;
    const btn = document.getElementById('capture').textContent;
    if (window.__state.refTrack) document.getElementById('capture').click();
    await ac.close();
    return { t2Ended, leftOn, btn };
  });
  check('concurrent captureSong stops extra stream and ended track during await does not start capture', race.t2Ended && !race.leftOn && /Live song pitch/.test(race.btn), JSON.stringify(race));
}, { mic: 'sing.wav' });

