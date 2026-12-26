// "Back up my progress" / "Restore a backup": on the PC the file downloads and a fresh browser gets it all back; in the
// phone app Android's file screen is asked (saveFile) and its answer shown. node tests/e2e/backup.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { test } = require('./lib.cjs');
test('backup', async ({ url, newPage, check, sleep, browser }) => {
  const p = await newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await p.goto(url);
  await p.evaluate(() => {
    localStorage.setItem('history', JSON.stringify([{ session: 1, run: 0, at: Date.now() - 864e5, song: 'Test song', pct: 0.8, notes: 20, bias: 3 }]));
    localStorage.setItem('range', '{"lo":45,"hi":69}'); localStorage.setItem('outDelay', '180');
  });
  await p.reload();
  await p.evaluate(() => localStorage.setItem('sp_refresh', 'SECRET')); // after loading: the page would try to log in with it
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#bk-save')]);
  const file = path.join(os.tmpdir(), 'sh-' + process.pid + '-' + dl.suggestedFilename()); await dl.saveAs(file);
  const text = fs.readFileSync(file, 'utf8');
  check('downloads a dated file without the Spotify login', /^singing-helper-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()) && !/SECRET/.test(text) && /Test song/.test(text), dl.suggestedFilename());
  check('says what is in it', /1 practice session, 0 saved charts, your range/.test(await p.textContent('#bk-status')), await p.textContent('#bk-status'));

  const ctx = await browser.newContext(); const q = await ctx.newPage(); await q.goto(url); // a new computer
  check('(empty before)', await q.evaluate(() => localStorage.getItem('history') == null));
  await Promise.all([q.waitForEvent('load'), q.setInputFiles('#bk-file', file)]);
  await q.waitForFunction(() => /restored/.test(document.getElementById('bk-status').textContent));
  check('restored after a reload, and it says so', /Backup from .* restored: 1 practice session.*1 session in Progress/.test(await q.textContent('#bk-status')), await q.textContent('#bk-status'));
  check('range and speaker lag are in use again', (await q.textContent('#outdelay-v')) === '180' && /A2|A₂/.test(await q.textContent('#range-status')), await q.textContent('#range-status'));
  await q.setInputFiles('#bk-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('hello') });
  await q.waitForFunction(() => /isn’t a Singing Helper backup/.test(document.getElementById('bk-status').textContent));
  check('another file is refused, nothing lost', await q.evaluate(() => JSON.parse(localStorage.getItem('history')).length === 1));
  await ctx.close(); fs.unlinkSync(file);

  const a = await newPage({ viewport: { width: 412, height: 840 } });
  await a.addInitScript(() => { window.SHAndroid = { isApp: () => true, updateStatus: () => '{"version":"0.1.9"}', updateCheck() {}, updateAllow() {}, updateInstall() {}, saveFile: (n, t) => { window.__saved = [n, t]; } }; });
  await a.goto(url); await a.click('#bk-save');
  const s = await a.evaluate(() => window.__saved);
  check('phone app: the file goes to Android with its name', s && /\.json$/.test(s[0]) && JSON.parse(s[1]).version === '0.1.9');
  await a.evaluate(() => window.SHFileSaved('ok'));
  check('phone app: saved', /^Saved singing-helper-backup/.test(await a.textContent('#bk-status')), await a.textContent('#bk-status'));
  await a.click('#bk-save'); await a.evaluate(() => window.SHFileSaved('error'));
  check('phone app: a failure is said', /Couldn’t save/.test(await a.textContent('#bk-status')));
  const k = await newPage({ viewport: { width: 412, height: 840 } });
  await k.addInitScript(() => { window.SHAndroid = { isApp: () => true, updateStatus: () => '{"version":"0.1.9"}', updateCheck() {}, updateAllow() {}, updateInstall() {}, saveFile() {}, saveResult: () => 'ok' }; });
  await k.goto(url);
  check('phone app restarted while saving: the page still says how it went', (await k.textContent('#bk-status')) === 'Saved your backup.', await k.textContent('#bk-status'));
  const o = await newPage({ viewport: { width: 412, height: 840 } });
  await o.addInitScript(() => { window.SHAndroid = { isApp: () => true, updateStatus: () => '{}', updateCheck() {}, updateAllow() {}, updateInstall() {} }; });
  await o.goto(url); await o.click('#bk-save');
  check('an older app without saveFile says to update', /update it first/.test(await o.textContent('#bk-status')));
});
