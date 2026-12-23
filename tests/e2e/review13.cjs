// Review 13 (23 Dec): the phone side of karaoke on the TV. Each check fails on the code before the fix:
// - pitches queued during a stall of the page were all stamped with the moment the page caught up, and all but one
//   dropped by the 20 ms limit: now each keeps its audio-clock moment (placed on the page clock) and is spaced by it
// - the first "not singing" after a pitch waited up to 100 ms (the TV credited the last pitch into the silence)
// - the page took addresses ending in .0 / .255 that the app refuses to send to
// - Find TV stayed greyed out ("Looking for the TV…") when the app never answered
//   node tests/e2e/review13.cjs
const { test } = require('./lib.cjs');
test('review13', async ({ url, newPage, check }) => {
  const p = await newPage({ viewport: { width: 412, height: 915 } });
  await p.addInitScript(() => {
    window.__sent = []; window.__finds = 0;
    window.SHAndroid = {
      isApp: () => true,
      updateStatus: () => JSON.stringify({ version: '0.1.1', code: 1, allowed: true, checked: 0 }),
      updateCheck() {}, updateAllow() {}, updateInstall() {},
      tvSend: (ip, msg) => { window.__sent.push(JSON.parse(msg)); return true; },
      tvFind: () => { window.__finds++; }, // never answers (the page not known to the app yet)
    };
  });
  await p.goto(url);
  await p.waitForSelector('#tv-panel');
  const r = await p.evaluate(() => {
    const L = window.__tv.link, feed = window.__tv.feed, out = {};
    L.on = true; L.ip = '192.168.1.50';
    // silence straight after a pitch: sent at once; the next silence waits its 100 ms
    window.__sent = [];
    feed(220, 0.9, 1000, 10.000); feed(0, 0, 1005, 10.005); feed(0, 0, 1030, 10.030); feed(0, 0, 1110, 10.110);
    out.silence = window.__sent.map((m) => [m.hz, m.ms]);
    // a 200 ms stall: one pitch on time, then 75 queued pitches (2.67 ms of audio apart) handled within 4 ms
    window.__sent = []; L.clk = null; L.last = -1e9;
    feed(220, 0.9, 1800, 10.800);
    for (let i = 1; i <= 75; i++) feed(220 + i, 0.9, 2000 + i * 0.05, 10.8 + i * 0.00267);
    out.burst = window.__sent.map((m) => m.ms);
    // a new mic (new audio clock from 0): stamped now, not seconds in the past
    window.__sent = [];
    feed(0, 0, 9000, 0.5); feed(230, 0.9, 9020, 0.52);
    out.newClock = window.__sent.map((m) => m.ms);
    // the audio clock stalls 300 ms with the mic on (route switch): within ~0.1 s the stamps are back on time
    window.__sent = []; L.clk = null; L.last = -1e9;
    for (let i = 0; i < 100; i++) feed(220, 0.9, 20000 + i * 2.67, 30 + i * 0.00267); // on time
    for (let i = 0; i < 200; i++) feed(220, 0.9, 20567 + i * 2.67, 30.267 + i * 0.00267); // 300 ms behind from now on
    const last = window.__sent[window.__sent.length - 1];
    out.stall = { ms: last.ms, now: 20567 + 199 * 2.67 };
    return out;
  });
  const s = r.silence;
  check('pitch, then the first "not singing" 5 ms later goes at once', s.length >= 2 && s[0][0] === 220 && s[1][0] === 0 && s[1][1] === 1005, JSON.stringify(s));
  check('... further silence only every 100 ms', s.length === 3 && s[2][1] === 1110, JSON.stringify(s));
  const b = r.burst, spread = b[b.length - 1] - b[0];
  check('after a 200 ms stall the queued pitches still go out ~every 20 ms of singing', b.length >= 9 && b.length <= 12, b.length);
  check('... stamped when they were sung (spread over the 200 ms, not all at the catch-up moment)', spread >= 180 && b.every((x, i) => i === 0 || x - b[i - 1] >= 19.9), JSON.stringify(b));
  check('after a 300 ms audio-clock stall the stamps are back on time (not 300 ms early)', Math.abs(r.stall.now - r.stall.ms) < 30, JSON.stringify(r.stall));
  check('a new mic\'s audio clock: stamped at the present', r.newClock.length === 2 && r.newClock[0] === 9000 && r.newClock[1] === 9020, JSON.stringify(r.newClock));

  // an address the app would refuse (ends in .255 / .0) is refused on the page too, not "sending" into nothing
  await p.evaluate(() => { window.__tv.link.on = false; });
  for (const a of ['192.168.1.255', '10.0.0.0']) {
    await p.fill('#tv-ip', a); await p.dispatchEvent('#tv-ip', 'change');
    check(a + ' refused like the app does', /home-network/.test(await p.textContent('#tv-status')), await p.textContent('#tv-status'));
  }
  // Find TV with no answer: the button comes back with a message after 5 s
  await p.click('#tv-find');
  check('Find TV: looking, button greyed out', (await p.isDisabled('#tv-find')) && /Looking/.test(await p.textContent('#tv-status')));
  await p.waitForFunction(() => !document.getElementById('tv-find').disabled, null, { timeout: 7000 }).catch(() => {});
  check('... no answer: the button is back and says no TV answered', !(await p.isDisabled('#tv-find')) && /No TV answered/.test(await p.textContent('#tv-status')), await p.textContent('#tv-status'));
});
