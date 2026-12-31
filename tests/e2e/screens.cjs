// S15: the real screens at real sizes. While an exercise runs, the note, the notes roll, both lyric lines and the
// buttons are all on the screen (phone upright and on its side, small laptop), nothing scrolls sideways, starting an
// exercise from the settings below goes back up to the notes, and messages next to Start mic show in full.
// The TV page at a Fire TV's size: nothing off the screen in the list, while singing, paused or at the end.
//   node tests/e2e/screens.cjs
const { test } = require('./lib.cjs');
const offScreen = (p, sels) => p.evaluate((ss) => ss.filter((s) => {
  const el = document.querySelector(s); if (!el) return true;
  const r = el.getBoundingClientRect();
  return !(r.width > 0 && r.height > 0 && r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1);
}), sels);
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
test('screens', async ({ url, newPage, check, shot, sleep }) => {
  const app = () => { window.SHAndroid = { isApp: () => true, updateStatus: () => JSON.stringify({ version: '0.1.1', code: 1, ready: false, allowed: true, busy: false, checked: 0, error: '' }), updateCheck() {}, updateAllow() {}, updateInstall() {} }; };
  const STAGE = ['#note', '#needle', '#hz', '#roll', '#lyr-cur', '#lyr-next', '#loop', '#summary-btn', '#stage'];
  for (const [name, width, height, phone] of [['phone upright', 412, 840, true], ['small phone', 360, 700, true], ['phone on its side', 915, 380, true], ['small phone on its side', 740, 330, true], ['laptop', 1280, 680, false]]) {
    const p = await newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
    if (phone) await p.addInitScript(app);
    await p.goto(url);
    check(`${name}: no sideways scroll`, (await sideways(p)) <= 0, await sideways(p));
    await p.click('#start'); await p.waitForFunction(() => window.__state.node);
    await p.evaluate(() => document.getElementById('exercise').scrollIntoView({ block: 'center' }));
    await p.selectOption('#exercise', 'examples/carol-silent-night.txt');
    await p.waitForFunction(() => document.getElementById('lyr-cur').textContent && document.getElementById('lyr-next').textContent, null, { timeout: 8000 });
    // two columns (wide): the stage stays put while the settings scroll, only the header may be scrolled away
    let off = await offScreen(p, width > 860 ? STAGE.filter((x) => x !== '#stage') : STAGE);
    check(`${name}: an exercise picked from the settings shows note, roll, both lyric lines and buttons`, !off.length, off.join(' '));
    const roll = await p.evaluate(() => document.querySelector('.rollbox').clientHeight);
    check(`${name}: the notes roll keeps a useful height`, roll >= Math.min(130, height * 0.33), roll);
    check(`${name}: still no sideways scroll`, (await sideways(p)) <= 0, await sideways(p));
    await p.click('#stage'); await sleep(200);
    off = await offScreen(p, STAGE);
    check(`${name}: stage view too`, !off.length, off.join(' '));
    check(`${name}: stage button reports aria-pressed=true`, (await p.getAttribute('#stage', 'aria-pressed')) === 'true');
    if (process.env.SHOTS) await shot(p, `screens-${width}.png`);
    await p.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 's', repeat: true })));
    await sleep(50);
    check(`${name}: held S repeat does not toggle stage view`, await p.evaluate(() => document.body.classList.contains('stage')));
    await p.keyboard.press('Escape'); await sleep(100);
    check(`${name}: Escape exits stage view and resets aria-pressed`, await p.evaluate(() => !document.body.classList.contains('stage') && document.getElementById('stage').getAttribute('aria-pressed') === 'false'));
    await p.click('#summary-btn'); await p.waitForFunction(() => document.getElementById('summary').open);
    check(`${name}: the summary's Close can be reached`, await p.evaluate(() => { const b = document.querySelector('#summary button'); b.scrollIntoView(); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= -1; }));
    await p.close();
  }
  // an error next to Start mic is never cut off (only the mic's name and numbers are), and #setup wraps cleanly at 360px with larger text
  const e = await newPage({ viewport: { width: 412, height: 840 } });
  await e.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('the headset went away while the app was opening it, plug it in again and press Start mic')); });
  await e.goto(url); await e.click('#start');
  await e.waitForFunction(() => /Mic error/.test(document.getElementById('lat').textContent));
  check('a mic error shows in full on a phone', await e.evaluate(() => { const l = document.getElementById('lat'); return l.scrollWidth <= l.clientWidth + 1 && getComputedStyle(l).whiteSpace === 'normal' && l.getBoundingClientRect().right <= innerWidth; }));
  await e.setViewportSize({ width: 360, height: 700 });
  await e.click('#setup-btn');
  await e.waitForFunction(() => document.getElementById('setup').open);
  const setupWrap = await e.evaluate(() => {
    const d = document.getElementById('setup');
    d.style.zoom = '1.3';
    const ok = d.scrollWidth <= d.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth;
    const info = `${d.scrollWidth}/${d.clientWidth}`;
    d.style.zoom = '';
    return { ok, info };
  });
  check('setup modal wraps without horizontal overflow at 360px zoom 1.3', setupWrap.ok, setupWrap.info);
  await e.close();

  const tv = await newPage({ viewport: { width: 960, height: 540 } }); // a small laptop screen, or a TV at 200% scaling
  await tv.addInitScript(() => {
    const f = window.fetch; window.fetch = (u, o) => (/api\/songs$/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify({ folder: 'C:\\Users\\Someone\\Music\\Singing Helper' }))) : f(u, o)); // as started with the .bat
  });
  await tv.goto(url + 'tv.html'); await tv.waitForSelector('#songs button');
  let off = await offScreen(tv, ['h1', '#status', '#pitch', '#level', '#lag', '#mel', '#mic', '#hear', '#full', '#add-songs', '#songs button', '#add', '#help']);
  check('TV list (with the songs folder): title, status, buttons, first song, add and help on the screen', !off.length, off.join(' '));
  const tvZoomOff = await tv.evaluate(() => {
    document.body.style.zoom = '1.2';
    const bad = ['#add', '#help'].filter((s) => { const r = document.querySelector(s).getBoundingClientRect(); return !(r.height > 0 && r.bottom <= innerHeight + 1 && r.top >= -1); });
    document.body.style.zoom = '';
    return bad;
  });
  check('TV list: add and help stay on screen at zoom 1.2', !tvZoomOff.length, tvZoomOff.join(' '));
  await tv.keyboard.press('Enter'); await sleep(1500);
  off = await offScreen(tv, ['#now', '#score', '#bars', '#line', '#next', '#progress']);
  check('TV singing: bars, both lines and the score on the screen', !off.length, off.join(' '));
  await tv.keyboard.press('ArrowRight'); await sleep(150);
  const h = await tv.evaluate(() => { const o = document.getElementById('offs'); return o.getBoundingClientRect().height / parseFloat(getComputedStyle(o).fontSize); });
  check('TV: the "words later" note fits on one line, on the screen', h < 2.3 && !(await offScreen(tv, ['#offs'])).length, h.toFixed(1));
  await tv.keyboard.press('Enter'); await sleep(150);
  check('TV paused: the message fits', !(await offScreen(tv, ['#paused p'])).length);
}, { mic: 'sing.wav' });
