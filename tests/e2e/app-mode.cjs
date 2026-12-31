// The phone app (android/) shows this same page with window.SHAndroid: tab-audio features hidden, app updates in the
// side panel (check, allow, install), no service worker, and the mic let go in the background.
// node tests/e2e/app-mode.cjs
const { test } = require('./lib.cjs');
test('app-mode', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 412, height: 915 } });
  await p.addInitScript(() => {
    const st = { version: '0.1.1', code: 1, ready: false, readyName: '', allowed: false, busy: false, checked: 0, error: '', from: '' };
    window.__calls = [];
    window.SHAndroid = {
      isApp: () => true,
      updateStatus: () => JSON.stringify(st),
      updateCheck: () => { window.__calls.push('check'); st.busy = true; setTimeout(() => { st.busy = false; st.ready = true; st.readyName = '0.1.2'; st.checked = Date.now(); window.SHUpdateState(); }, 50); },
      updateAllow: () => { window.__calls.push('allow'); st.allowed = true; setTimeout(() => window.SHUpdateState(), 10); },
      updateInstall: () => { window.__calls.push('install'); setTimeout(() => { st.error = 'install: cancelled'; window.SHUpdateState(); }, 40); },
    };
  });
  await p.goto(url);
  check('Live song pitch hidden (phones can\'t share app audio)', await p.isHidden('#capture') && await p.isHidden('#ahead') && await p.isHidden('#sync'));
  check('… and so is Make notes from this song', await p.isHidden('#rec-notes') && await p.isHidden('#rec-status'));
  check('exercises and charts still there', await p.isVisible('#exercise') && await p.isVisible('#usfile'));
  check('app updates in the side panel', /Version 0\.1\.1/.test(await p.textContent('#updates')) && /Allow updates/.test(await p.textContent('#updates')));
  await p.click('#upd-allow');
  await p.waitForFunction(() => !document.getElementById('upd-allow'));
  await p.click('#upd-check');
  await p.waitForSelector('#upd-install');
  check('a downloaded update offers "Update now"', /0\.1\.2 is downloaded/.test(await p.textContent('#updates')));
  await p.click('#upd-install');
  check('calls go to Android', (await p.evaluate(() => window.__calls.join())) === 'allow,check,install', await p.evaluate(() => window.__calls.join()));
  await p.waitForFunction(() => /install: cancelled/.test(document.getElementById('updates').textContent) && !document.getElementById('upd-install').disabled, null, { timeout: 3000 }).catch(() => {});
  check('failed install notifies the page, shows the error, and re-enables Update now', /install: cancelled/.test(await p.textContent('#updates')) && !(await p.isDisabled('#upd-install')), await p.textContent('#updates'));
  await sleep(300);
  check('no service worker in the app', (await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)) === 0);
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  check('mic let go in the background', (await p.evaluate(() => window.__state.node)) == null && /background/.test(await p.textContent('#lat')));
  check('audio sleeps in the background', (await p.evaluate(() => window.__state.ctx && window.__state.ctx.state)) === 'suspended', await p.evaluate(() => window.__state.ctx && window.__state.ctx.state));
  await p.click('#start'); // still hidden: as if he left the app while Android asked for the mic
  await sleep(2000);
  check('a mic opened while in the background (over 1.5 s) is let go', (await p.evaluate(() => window.__state.node)) == null && !(await p.evaluate(() => window.__state.micStream))
    && (await p.evaluate(() => window.__state.ctx.state)) === 'suspended');
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForFunction(() => window.__state.ctx.state === 'running');
  check('audio wakes when the app is back', true);
  await p.click('#start');
  await p.waitForFunction(() => window.__state.node);
  check('Start mic works again when back', true);
  // an Android permission dialog (e.g. Nearby devices) hides the page for a moment while the mic starts: it stays on
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForFunction(() => !window.__state.node);
  await p.click('#start');
  await sleep(500);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForFunction(() => window.__state.node, null, { timeout: 5000 }).catch(() => {});
  check('a page hidden under 1.5 s by a permission dialog keeps the mic on', !!(await p.evaluate(() => window.__state.node)));
  check('Spotify login hint in the app', /email and password/.test(await p.textContent('#sp-setup')));
  // just back from the Spotify login, Android may still answer "" for a moment: the panel asks again
  const u = await newPage({ viewport: { width: 412, height: 915 } });
  await u.addInitScript(() => {
    let n = 0;
    window.SHAndroid = { isApp: () => true, updateStatus: () => (++n <= 2 ? '' : JSON.stringify({ version: '0.1.9', code: 9, ready: false, allowed: true, busy: false, checked: 0, error: '' })), updateCheck() {}, updateAllow() {}, updateInstall() {} };
  });
  await u.goto(url);
  await u.waitForFunction(() => /Version 0\.1\.9/.test((document.getElementById('updates') || {}).textContent || ''), null, { timeout: 5000 });
  check('an empty first answer: the update panel fills in shortly after', true);
  // the mic refused for good: a button to the app's settings
  const r = await newPage({ viewport: { width: 412, height: 915 } });
  await r.addInitScript(() => {
    window.__calls = [];
    window.SHAndroid = { isApp: () => true, updateStatus: () => '{}', updateCheck() {}, updateAllow() {}, updateInstall() {}, openSettings: () => window.__calls.push('settings') };
    navigator.mediaDevices.getUserMedia = () => { const e = new Error('Permission denied'); e.name = 'NotAllowedError'; return Promise.reject(e); };
  });
  await r.goto(url);
  await r.click('#start');
  await r.waitForSelector('#mic-settings');
  await r.click('#mic-settings');
  check('mic refused: Open app settings goes to Android', (await r.evaluate(() => window.__calls.join())) === 'settings');
  // the PC page is unchanged
  const q = await newPage();
  await q.goto(url);
  check('PC page: Live song pitch and no update panel', await q.isVisible('#capture') && !(await q.$('#updates')));
  check('PC page: no app login hint', !(await q.$('#sp-app-hint')));
});
