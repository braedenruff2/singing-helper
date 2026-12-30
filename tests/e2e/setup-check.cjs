// "Check my setup": starts the mic if needed, shows the mic, its level, a held sung note, Spotify and the app, and
// copies a plain-text report (for Notes for the autopilot). The fake mic holds a note with vibrato (sustain-vibrato.wav).
// node tests/e2e/setup-check.cjs
const { test } = require('./lib.cjs');

test('setup-check', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await p.goto(url);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.click('#setup-btn');
  await p.waitForFunction(() => document.getElementById('setup').open && window.__state.node);
  check('opens and starts the mic', true);
  await p.waitForFunction(() => /held steadily/.test(document.getElementById('setup-body').textContent), null, { timeout: 15000 }).catch(() => {});
  const body = await p.textContent('#setup-body');
  check('mic is on', /Mic\s*on:/.test(body), body);
  check('level heard', /Level\s*-?\d+ dB peak/.test(body), body);
  check('a held note named', /Sung note\s*[A-G][#♯]?\d held steadily/.test(body), body);
  check('Spotify: not connected', /Spotify\s*not connected/.test(body), body);
  check('app: the web page', /App\s*web page/.test(body), body);
  await p.click('#setup-copy');
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  check('report copied as plain lines', /^Singing Helper setup check/.test(clip) && /\nMic: on/.test(clip) && /\nSung note: [A-G][#♯]?\d held steadily/.test(clip), clip);
  check('says it was copied', /Copied/.test(await p.textContent('#setup-copied')));
  // closing stops the meter; the mic stays on
  await p.click('#setup button:not([type=button])');
  await sleep(300);
  check('closing stops the checks, mic stays on', await p.evaluate(() => !document.getElementById('setup').open && !!window.__state.node));
  // the mic restarted while it's open: the level still moves (meter follows the new mic)
  await p.click('#setup-btn');
  await p.waitForFunction(() => document.getElementById('setup').open);
  await sleep(500);
  await p.evaluate(async () => {
    const st = window.__state;
    st.node.port.postMessage({ stop: 1 }); st.micSrc.disconnect(); st.node.disconnect(); st.node = null;
    st.micStream.getTracks().forEach((t) => t.stop());
    document.getElementById('start').disabled = false;
  });
  await p.evaluate(() => document.getElementById('start').click());
  await p.waitForFunction(() => window.__state.node);
  await sleep(800);
  const lvl = await p.evaluate(() => { const a = window.__state; return document.getElementById('setup-body').querySelector('div > div').style.width; });
  check('after a mic restart the meter still moves', lvl !== '0%', lvl);
  await p.click('#setup button:not([type=button])');
  await p.evaluate(() => { document.getElementById('setup-btn').click(); document.getElementById('setup-btn').click(); });
  await p.waitForFunction(() => document.getElementById('setup').open);
  check('double-clicking Check my setup opens cleanly without errors', true);
  await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
  await p.click('#setup-copy'); await p.click('#setup-copy');
  check('fallback Copy report clicked twice shows only one textarea', (await p.$$('#setup-report')).length === 1);
  await p.keyboard.press('s');
  await p.keyboard.press('y');
  check('shortcuts s and y are ignored while Check my setup is open', await p.evaluate(() => !document.body.classList.contains('stage') && !document.getElementById('summary').open));
  await p.click('#setup button:not([type=button])');
  await p.keyboard.press('s');
  check('shortcut s works again after closing Check my setup', await p.evaluate(() => document.body.classList.contains('stage')));
  await p.keyboard.press('s');
  // closing Check my setup while Measure TV / room waits for the mic must not start measuring on a closed dialog
  await p.click('#setup-btn');
  await p.waitForFunction(() => document.getElementById('setup').open);
  await p.evaluate(() => {
    const st = window.__state;
    st.node.port.postMessage({ stop: 1 }); st.micSrc.disconnect(); st.node.disconnect(); st.node = null;
    st.micStream.getTracks().forEach((t) => t.stop());
    document.getElementById('start').disabled = false;
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__origGUM = orig;
    navigator.mediaDevices.getUserMedia = (c) => new Promise((res, rej) => { window.__resGUM = () => orig(c).then(res, rej); });
    document.getElementById('setup-copied').textContent = '';
  });
  await p.click('#setup-room');
  await p.click('#setup button:not([type=button])');
  await p.evaluate(() => { window.__resGUM(); navigator.mediaDevices.getUserMedia = window.__origGUM; });
  await p.waitForFunction(() => !!window.__state.node);
  await sleep(200);
  check('closing Check my setup while Measure TV / room starts mic leaves it stopped', await p.evaluate(() => !document.getElementById('setup').open && document.getElementById('setup-copied').textContent === '' && !document.getElementById('setup-room').disabled));
  // during Measure TV / room, pitched audio (the TV's original singer) must not fill Sung note
  const q = await newPage({ viewport: { width: 1280, height: 800 } });
  await q.goto(url);
  await q.click('#start');
  await q.waitForFunction(() => !!window.__state.pitch, null, { timeout: 10000 });
  await q.evaluate(() => { document.getElementById('setup-btn').click(); document.getElementById('setup-room').click(); });
  await sleep(1500);
  const qBody = await q.textContent('#setup-body');
  check('Measure TV / room does not record TV pitch into Sung note', /measuring…/.test(qBody) && /Sung note\s*sing any note and hold it/.test(qBody), qBody);
  await q.close();
}, { mic: 'sustain-vibrato.wav' });
