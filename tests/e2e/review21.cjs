// review21 (concurrency & error-path guards):
// 1. updateGuide: unchecking #guide (or pausing/hiding/calibrating) while audioCtx() is still loading must not start the guide tone.
// 2. jumpTo/checkLoop: stopping Loop line while sp.nowPlaying() is in flight must not call sp.seek() backwards; a stale loop error must not clear a newer loop.
// 3. startExercise: an HTTP 404/500 response reports the HTTP status instead of "Not a valid UltraStar file".
// node tests/e2e/review21.cjs
const { test, fakeSpotifyLogin, trackJson } = require('./lib.cjs');

test('review21', async ({ url, newPage, check, sleep }) => {
  // 1. updateGuide race: uncheck #guide while audioCtx() (addModule) is pending
  {
    const p = await newPage({ viewport: { width: 1280, height: 800 } });
    await p.addInitScript(() => {
      window.__osc = 0;
      const origOsc = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function () { window.__osc++; return origOsc.call(this); };
      const origAdd = AudioWorklet.prototype.addModule;
      window.__addPending = false;
      window.__releaseAdd = null;
      AudioWorklet.prototype.addModule = function (...args) {
        if (!window.__addPending) {
          window.__addPending = true;
          return new Promise((res, rej) => { window.__releaseAdd = () => origAdd.apply(this, args).then(res, rej); });
        }
        return origAdd.apply(this, args);
      };
    });
    await p.goto(url);
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    const chart = '#TITLE:GuideTest\n#ARTIST:T\n#BPM:300\n#GAP:0\n: 0 200 0 la\nE\n';
    await p.setInputFiles('#usfile', { name: 'g.txt', mimeType: 'text/plain', buffer: Buffer.from(chart) });
    await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'GuideTest');
    await p.check('#guide');
    await p.click('#clock');
    await p.waitForFunction(() => window.__addPending && window.__releaseAdd, null, { timeout: 3000 });
    // User turns off guide tone before audioCtx() finishes loading
    await p.uncheck('#guide');
    await p.evaluate(() => window.__releaseAdd());
    await sleep(200);
    const osc = await p.evaluate(() => window.__osc);
    check('updateGuide: unchecking guide during audioCtx() start does not play a tone', osc === 0, 'osc=' + osc);
    await p.close();
  }

  // 2. checkLoop / jumpTo race: stopping Loop line while sp.nowPlaying() is pending cancels the seek
  {
    const p = await newPage({ viewport: { width: 1280, height: 800 } });
    let seeks = 0;
    let holdNowPlaying = false;
    let releaseNp = null;
    let heldCount = 0;
    let progressMs = 3500;
    await p.route('https://api.spotify.com/v1/me/player/currently-playing', async (r) => {
      if (holdNowPlaying) {
        heldCount++;
        await new Promise((res) => { releaseNp = res; });
        holdNowPlaying = false;
      }
      await r.fulfill({ json: trackJson('trkL', 'Loop Song', progressMs) });
    });
    await p.route('https://api.spotify.com/v1/me/player/seek**', async (r) => {
      seeks++;
      await r.fulfill({ status: 204, body: '' });
    });
    await p.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
    await p.goto(url);
    await fakeSpotifyLogin(p);
    await p.reload();
    await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkL');
    const chart = '#TITLE:Loop\n#ARTIST:T\n#BPM:300\n#GAP:0\n: 0 40 0 la\n- 45\n: 50 40 2 lo\nE\n';
    await p.setInputFiles('#usfile', { name: 'l.txt', mimeType: 'text/plain', buffer: Buffer.from(chart) });
    await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'Loop');
    await p.evaluate(() => {
      const tr = window.__state.track;
      tr.isPlaying = false;
      tr.progressMs = 1000; // inside line 1 (0..2000 ms)
      tr.at = performance.now();
    });
    await sleep(150);
    await p.click('#loop');
    const looped = await p.evaluate(() => !!window.__state.loop);
    // Hold the next currently-playing request made by jumpTo(), and put song past lp.end + 500
    holdNowPlaying = true;
    progressMs = 4000;
    await p.evaluate(() => {
      const tr = window.__state.track;
      tr.isPlaying = true;
      tr.progressMs = 4000;
      tr.at = performance.now();
    });
    await p.waitForFunction(() => window.__state.loop && window.__state.loop.busy, null, { timeout: 3000 });
    // Stop loop while jumpTo's sp.nowPlaying() is still in flight
    await p.click('#loop');
    const stopped = await p.evaluate(() => !window.__state.loop);
    if (releaseNp) releaseNp();
    await sleep(250);
    check('checkLoop: stopping loop during nowPlaying() prevents stale seek', looped && stopped && heldCount >= 1 && seeks === 0, JSON.stringify({ looped, stopped, heldCount, seeks }));
    await p.close();
  }

  // 2b. checkLoop: a 403 error from a stopped/replaced loop does not clear or alert on the new loop
  {
    const p = await newPage({ viewport: { width: 1280, height: 800 } });
    let holdSeek = true, releaseSeek = null, seekHits = 0;
    await p.route('https://api.spotify.com/v1/me/player/currently-playing', (r) => r.fulfill({ json: trackJson('trkL2', 'Loop Song 2', 1000) }));
    await p.route('https://api.spotify.com/v1/me/player/seek**', async (r) => {
      seekHits++;
      if (holdSeek) {
        holdSeek = false;
        await new Promise((res) => { releaseSeek = res; });
      }
      await r.fulfill({ status: 403, json: { error: { message: 'forbidden' } } });
    });
    await p.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, json: {} }));
    await p.goto(url);
    await fakeSpotifyLogin(p);
    await p.reload();
    await p.waitForFunction(() => window.__state.track && window.__state.track.id === 'trkL2');
    const chart = '#TITLE:Loop2\n#ARTIST:T\n#BPM:300\n#GAP:0\n: 0 40 0 la\n- 45\n: 50 40 2 lo\nE\n';
    await p.setInputFiles('#usfile', { name: 'l2.txt', mimeType: 'text/plain', buffer: Buffer.from(chart) });
    await p.waitForFunction(() => window.__state.chart && window.__state.chart.title === 'Loop2');
    await p.evaluate(() => { const tr = window.__state.track; tr.isPlaying = false; tr.progressMs = 1000; tr.at = performance.now(); });
    await sleep(150);
    await p.click('#loop');
    await p.evaluate(() => { const tr = window.__state.track; tr.isPlaying = true; tr.progressMs = 4000; tr.at = performance.now(); });
    await p.waitForFunction(() => !!window.__state.loop && window.__state.loop.busy, null, { timeout: 3000 });
    for (let i = 0; i < 100 && !releaseSeek; i++) await sleep(20);
    // Replace loop 1 with loop 2 while seek 403 is in flight
    await p.evaluate(() => { window.__lp1 = window.__state.loop; });
    await p.click('#loop');
    await p.evaluate(() => { const tr = window.__state.track; tr.isPlaying = false; tr.progressMs = 1000; tr.at = performance.now(); });
    await sleep(150);
    await p.click('#loop');
    const sameNew = await p.evaluate(() => { window.__lp2 = window.__state.loop; return !!window.__lp2 && window.__lp2 !== window.__lp1; });
    if (releaseSeek) releaseSeek();
    await sleep(250);
    const kept = await p.evaluate(() => window.__state.loop === window.__lp2 && document.getElementById('loop').textContent === 'Stop loop');
    check('checkLoop: stale loop 403 does not clear newer loop', sameNew && seekHits >= 1 && kept, JSON.stringify({ sameNew, seekHits, kept }));
    await p.close();
  }

  // 3. startExercise: HTTP 404 reports HTTP status instead of "Not a valid UltraStar file"
  {
    const p = await newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await p.route('**/examples/warmup-scale.txt', (r) => r.fulfill({ status: 404, contentType: 'text/html', body: '<html>Not found</html>' }));
    await p.goto(url);
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    await p.selectOption('#exercise', 'examples/warmup-scale.txt');
    await p.waitForFunction(() => /Could not load/.test(document.getElementById('us-status').textContent), null, { timeout: 3000 });
    const msg = await p.textContent('#us-status');
    check('startExercise: HTTP 404 reports HTTP status clearly', /HTTP 404/.test(msg) && !/Not a valid UltraStar/.test(msg), msg);
    await p.close();
  }
}, { ignore: /status of 403/ });
