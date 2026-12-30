// "Back up this TV" (S25): the TV app's own web server (TvServer.java, run on the JVM) with its real page in a phone-size
// browser, and the TV page (tv.html) behind it. Save a backup, wipe the TV (as a reinstall does), restore: the charts,
// best scores, timing and settings are back. Also the server's guards: the code, the lock-out, names, sizes.
//   node tests/e2e/tv-backup.cjs     (skipped without javac)
const { test, ROOT } = require('./lib.cjs');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
if (spawnSync('javac', ['-version'], { stdio: 'ignore' }).status !== 0) { console.log('tv-backup: skipped (no javac)'); process.exit(0); }
const BASE = 'http://127.0.0.1:47322/', CODE = '0427';
const chart = (title, word) => `#TITLE:${title}\n#ARTIST:Me\n#MP3:${title}.mp3\n#BPM:300\n#GAP:500\n: 0 8 0 ${word}\n: 12 8 2 la\nE\n`;

test('tv-backup', async ({ url, newPage, check, sleep }) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shtv-')), cls = path.join(tmp, 'cls'), songs = path.join(tmp, 'songs');
  fs.mkdirSync(cls); fs.mkdirSync(songs);
  const J = (f) => path.join(ROOT, f);
  const c = spawnSync('javac', ['-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-d', cls, J('android/src/app/singinghelper/Assets.java'),
    J('android-tv/src/app/singinghelper/TvFiles.java'), J('android-tv/src/app/singinghelper/TvServer.java'), J('tests/java/TvServerMain.java')], { encoding: 'utf8' });
  if (!check('the TV app\'s server compiles without Android', c.status === 0, c.status ? c.stderr : '')) return;
  const latin = Buffer.from(chart('Café', 'été'), 'latin1'); // an old chart, not UTF-8
  fs.writeFileSync(path.join(songs, 'Café (live).txt'), latin);
  fs.writeFileSync(path.join(songs, 'Two.txt'), chart('Two', 'do'));
  fs.writeFileSync(path.join(songs, 'Two.mp3'), 'not really audio');
  fs.writeFileSync(path.join(songs, 'Huge.txt'), 'x'.repeat(1024 * 1024 + 1)); // not a chart at all: mustn't stop the backup

  // the TV: tv.html with the app's bridge; what the server wants to run in it is run in it
  const tv = await newPage({ viewport: { width: 960, height: 540 } });
  const srv = spawn('java', ['-Dfile.encoding=UTF-8', '-cp', cls, 'app.singinghelper.TvServerMain', songs, CODE], { env: { ...process.env, LC_ALL: 'C.UTF-8' } }); // file names with accents, as on Android
  let ready, out = ''; const up = new Promise((r) => { ready = r; });
  srv.stderr.on('data', (d) => { if (!/Picked up/.test(d)) console.log('server: ' + d); });
  srv.stdout.setEncoding('utf8');
  srv.stdout.on('data', (d) => {
    out += d; let i;
    while ((i = out.indexOf('\n')) >= 0) { const l = out.slice(0, i); out = out.slice(i + 1); if (l === 'READY') ready(true); else if (l.startsWith('JS ')) tv.evaluate(l.slice(3)).catch(() => {}); }
  });
  srv.on('exit', () => ready(false));
  try {
    if (!check('the server starts', await up)) return;
    await tv.exposeFunction('__keep', (j) => { srv.stdin.write('KEEP ' + j + '\n'); });
    await tv.addInitScript(() => { window.SHTVAndroid = { info: () => JSON.stringify({ ip: '127.0.0.1', port: 47321, upload: 'http://127.0.0.1:47322/', code: '0427', name: 'TV' }), keep: (j) => { window.__keep(j); } }; });
    await tv.route('**/songs/**', (r) => {
      const n = decodeURIComponent(new URL(r.request().url()).pathname).replace(/^.*\/songs\//, '');
      if (n === 'index.json') return r.fulfill({ contentType: 'application/json', body: JSON.stringify(fs.readdirSync(songs).filter((f) => f.endsWith('.txt')).sort().map((f) => ({ txt: 'songs/' + encodeURIComponent(f) }))) });
      const f = path.join(songs, n);
      return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: 'text/plain' }) : r.fulfill({ status: 404, body: '' });
    });
    await tv.goto(url + 'tv.html'); await tv.waitForSelector('#songs button');
    const cafe = 'songs/' + encodeURIComponent('Café (live).txt');
    await tv.evaluate((k) => { localStorage.setItem('tv_best_' + k, '8421'); localStorage.setItem('tv_best_songs/Two.txt', '5000'); localStorage.setItem('tv_offs_' + k, '-150'); }, cafe);
    await tv.click('#level'); // Normal -> Hard; any change hands the lot to the app
    const level = await tv.textContent('#level');

    // ---- the guards
    const get = async (p, o) => { const r = await fetch(BASE + p, o); return { s: r.status, t: await r.text() }; };
    check('no code: nothing is given out', (await get('progress')).s === 403 && (await get('chart?name=Two.txt')).s === 403 && (await get('files')).s === 403);
    const q = `code=${CODE}`;
    const bad = ['..%2Fsecret.txt', 'Two.mp3', 'cls%2FTwo.txt', '.part-1', 'none.txt', ''];
    fs.writeFileSync(path.join(tmp, 'secret.txt'), 'secret');
    const got = await Promise.all(bad.map((n) => get(`chart?name=${n}&${q}`)));
    check('only charts in the songs folder can be read', got.every((r) => r.s === 404 && !/secret/.test(r.t)), got.map((r) => r.s).join());
    check('a backup that is far too big is refused', (await get('progress?' + q, { method: 'PUT', body: 'x'.repeat(1024 * 1024 + 1) })).s === 400);
    const http = require('http');
    const foreign = await new Promise((res) => http.get(BASE + 'progress?' + q, { headers: { Host: 'evil.example:47322' } }, (r) => { r.resume(); res(r.statusCode); }));
    check('a request under another name (DNS rebinding) is refused', foreign === 403, foreign);

    // ---- save, in a phone's browser
    const p = await newPage({ viewport: { width: 412, height: 840 } });
    await p.goto(BASE);
    await p.click('#save'); await p.waitForSelector('#blog li');
    check('saving without the code: says to type it', /Type the code/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    await p.fill('#code', CODE);
    await p.waitForFunction(() => /Two/.test(document.getElementById('list').textContent));
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#save')]);
    const file = path.join(tmp, dl.suggestedFilename()); await dl.saveAs(file);
    check('one file, named by the day', /^singing-helper-tv-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
    check('... and the page says what is in it', /2 best scores, 2 charts/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    const o = JSON.parse(fs.readFileSync(file, 'utf8'));
    check('... and which file could not go in, without losing the rest', /Not in the backup: Huge\.txt \(too big for a chart\)/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    check('scores, timing and settings in it', o.progress['best_' + cafe] === 8421 && o.progress['offs_' + cafe] === -150 && o.progress.level === 'hard', JSON.stringify(o.progress));
    check('charts byte for byte, the audio only by name', Buffer.from(o.charts['Café (live).txt'], 'base64').equals(latin) && o.files.includes('Two.mp3') && !o.charts['Two.mp3']);
    check('the page fits a phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // ---- a new TV: no songs, no scores, except one song already sung better there
    for (const f of fs.readdirSync(songs)) fs.rmSync(path.join(songs, f));
    await tv.evaluate(() => { localStorage.clear(); localStorage.setItem('tv_best_songs/Two.txt', '6100'); });
    await tv.reload(); await tv.waitForSelector('#songs button');
    check('the new TV has none of his songs', !/Café|Two/.test(await tv.textContent('#songs')));
    await p.setInputFiles('#bfile', file);
    await p.waitForFunction(() => /Restored|not/.test(document.getElementById('blog').textContent), null, { timeout: 15000 });
    check('restored, and the page says so', /Restored 2 best scores and 2 charts\./.test(await p.textContent('#blog')), await p.textContent('#blog'));
    check('... and which audio to send again', /send these again.*: Two\.mp3$/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    await tv.waitForFunction(() => /Café/.test(document.getElementById('songs').textContent) && /Two/.test(document.getElementById('songs').textContent));
    await sleep(200);
    const row = (t) => tv.evaluate((x) => [...document.querySelectorAll('#songs button')].find((b) => b.querySelector('.t').textContent === x).textContent, t);
    check('the TV\'s list shows the songs with their best scores', /8,421/.test(await row('Café')), await row('Café'));
    check('... a better score made on the new TV stays', /6,100/.test(await row('Two')), await row('Two'));
    check('... and the settings, without a restart', (await tv.textContent('#level')) === level && /Hard/.test(level), await tv.textContent('#level'));
    check('the chart is the same file', fs.readFileSync(path.join(songs, 'Café (live).txt')).equals(latin));

    // ---- in the middle of a song: scores arrive, nothing changes under the singer
    await tv.evaluate(() => { [...document.querySelectorAll('#songs button')].find((b) => /Amazing/.test(b.textContent)).click(); });
    await fetch(BASE + 'progress?' + q, { method: 'PUT', body: JSON.stringify({ pitch: false, 'best_songs/Two.txt': 7000 }) });
    await tv.waitForFunction(() => localStorage.getItem('tv_best_songs/Two.txt') === '7000');
    check('a restore during a song leaves the song alone', await tv.evaluate(() => { const s = SHTV.state(); return s.screen === 'sing' && s.pitchOn && !s.paused; }));
    await tv.evaluate(() => { SHTV.back(); if (SHTV.state().screen === 'sing') SHTV.back(); });
    check('... and its settings count once back at the list', /Off/.test(await tv.textContent('#pitch')), `${await tv.evaluate(() => SHTV.state().screen)}, ${await tv.textContent('#pitch')}`);

    // ---- the wrong file
    const wrong = async (name, body, re) => { await p.setInputFiles('#bfile', { name, mimeType: 'application/json', buffer: Buffer.from(body) }); await p.waitForFunction(() => !document.getElementById('load').disabled && document.querySelector('#blog li')); const t = await p.textContent('#blog'); check(`${name}: refused in plain words`, re.test(t), t); };
    await wrong('phone.json', '{"app":"singing-helper","format":1,"data":{}}', /phone or PC app/);
    await wrong('photo.json', 'ÿØÿà', /not a backup/);
    await wrong('newer.json', '{"app":"singing-helper-tv","format":2,"progress":{}}', /newer version/);
    await wrong('array-progress.json', '{"app":"singing-helper-tv","format":1,"progress":[]}', /not a backup/);

    // ---- overwriting an existing chart replaces it cleanly
    const twoV2 = chart('Two', 're');
    const up2 = await get(`upload?name=Two.txt&${q}`, { method: 'PUT', body: twoV2 });
    check('re-uploading an existing chart replaces it cleanly', up2.s === 200 && fs.readFileSync(path.join(songs, 'Two.txt'), 'utf8') === twoV2, up2.t);

    // ---- empty send and wrong 4-digit code feedback in the upload page
    await p.evaluate(() => { document.getElementById('log').innerHTML = ''; });
    await p.click('#send');
    await p.waitForSelector('#log li');
    check('sending with no files picked says so', /Pick a chart or audio file/.test(await p.textContent('#log')), await p.textContent('#log'));
    const badScore = JSON.stringify({ app: 'singing-helper-tv', format: 1, progress: { 'best_songs/Two.txt': 7100, best_bad: -5, best_huge: 99999 }, charts: {}, files: [] });
    await p.setInputFiles('#bfile', { name: 'odd-score.json', mimeType: 'application/json', buffer: Buffer.from(badScore) });
    await p.waitForFunction(() => !document.getElementById('load').disabled && /Restored|not take/.test(document.getElementById('blog').textContent), null, { timeout: 10000 });
    check('restore ignores invalid best_ entries without false failure', /Restored 1 best score/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    const badContainers = JSON.stringify({ app: 'singing-helper-tv', format: 1, progress: { 'best_songs/Two.txt': 7200 }, charts: ['bad'], files: { a: 'Two.mp3' } });
    await p.setInputFiles('#bfile', { name: 'odd-containers.json', mimeType: 'application/json', buffer: Buffer.from(badContainers) });
    await p.waitForFunction(() => !document.getElementById('load').disabled && /Restored|not take|filter/.test(document.getElementById('blog').textContent), null, { timeout: 10000 });
    check('restore ignores non-object charts and non-array files cleanly', /Restored 1 best score and 0 charts\./.test(await p.textContent('#blog')), await p.textContent('#blog'));
    // restore must ignore non-.txt chart keys (e.g. rogue .mp3) and non-string chart payloads
    const badCharts = JSON.stringify({ app: 'singing-helper-tv', format: 1, progress: { 'best_songs/Two.txt': 7300 }, charts: { 'rogue.mp3': Buffer.from('x').toString('base64'), 'Bad.txt': 123 }, files: [] });
    await p.setInputFiles('#bfile', { name: 'bad-charts.json', mimeType: 'application/json', buffer: Buffer.from(badCharts) });
    await p.waitForFunction(() => !document.getElementById('load').disabled && /Restored 1 best score/.test(document.getElementById('blog').textContent), null, { timeout: 10000 });
    check('restore ignores non-.txt keys and non-string chart values', !fs.existsSync(path.join(songs, 'rogue.mp3')) && !fs.existsSync(path.join(songs, 'Bad.txt')) && /0 charts/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    // corrupt localStorage values must not crash tv.html or produce NaN timing/scores
    await tv.evaluate(() => {
      localStorage.setItem('tv_level', '""');
      localStorage.setItem('tv_lag', '"oops"');
      localStorage.setItem('tv_pitch', '"no"');
      localStorage.setItem('tv_melody', '"no"');
      localStorage.setItem('tv_best_songs/Two.txt', '"bad"');
      localStorage.setItem('tv_offs_songs/Two.txt', '"bad"');
    });
    const tvErr = [];
    const onErr = (e) => tvErr.push(e.message);
    tv.on('pageerror', onErr);
    await tv.reload(); await tv.waitForSelector('#songs button');
    tv.off('pageerror', onErr);
    const uiState = await tv.evaluate(() => ({
      level: document.getElementById('level').textContent,
      lag: document.getElementById('lag').textContent,
      pitch: document.getElementById('pitch').textContent,
      mel: document.getElementById('mel').textContent,
      twoBest: ([...document.querySelectorAll('#songs button')].find((b) => b.querySelector('.t').textContent === 'Two') || { textContent: '' }).textContent,
    }));
    check('corrupt localStorage does not crash tv.html and falls back safely',
      tvErr.length === 0 && uiState.level === 'Level: Normal' && uiState.lag === 'Mic delay: 120 ms' && uiState.pitch === 'Pitch bars: On' && uiState.mel === 'Melody: On' && !/best/.test(uiState.twoBest),
      JSON.stringify({ tvErr, uiState }));
    await tv.evaluate(() => {
      const btn = [...document.querySelectorAll('#songs button')].find((b) => b.querySelector('.t').textContent === 'Two');
      btn.click();
    });
    const badOff = await tv.evaluate(() => window.SHTV.state().offset);
    check('corrupt stored song offset falls back to 0', badOff === 0, String(badOff));
    await tv.evaluate(() => { SHTV.back(); });
    // upload page: #send disables while uploading and catches network errors cleanly
    await p.evaluate(() => { document.getElementById('log').innerHTML = ''; });
    await p.route('**/list?*', (r) => r.abort('failed'));
    await p.setInputFiles('#files', { name: 'One.txt', mimeType: 'text/plain', buffer: Buffer.from(chart('One', 'la')) });
    await p.click('#send');
    await p.waitForSelector('#log li', { timeout: 5000 }).catch(() => {});
    const sendLog = await p.textContent('#log');
    const sendEnabled = await p.evaluate(() => !document.getElementById('send').disabled);
    check('upload page reports network error on send and re-enables button', /failed|network|reach|fetch/i.test(sendLog) && sendEnabled, JSON.stringify({ sendLog, sendEnabled }));
    await p.unroute('**/list?*');
    let releaseUpload; const holdUpload = new Promise((r) => { releaseUpload = r; });
    let uploadHits = 0;
    await p.route('**/upload?*', async (r) => { uploadHits++; await holdUpload; r.continue(); });
    await p.evaluate(() => { document.getElementById('log').innerHTML = ''; });
    const click1 = p.click('#send');
    await p.waitForFunction(() => document.getElementById('send').disabled, null, { timeout: 1500 }).catch(() => {});
    const disabledDuring = await p.evaluate(() => document.getElementById('send').disabled);
    await p.evaluate(() => document.getElementById('send').click());
    releaseUpload();
    await click1;
    await p.waitForFunction(() => !document.getElementById('send').disabled && /Sent One\.txt/.test(document.getElementById('log').textContent), null, { timeout: 5000 }).catch(() => {});
    check('upload page disables Send while uploading (no duplicate PUT)', disabledDuring && uploadHits === 1, JSON.stringify({ disabledDuring, uploadHits }));
    await p.unroute('**/upload?*');
    // transient 503 from GET /progress during restore polling must retry instead of aborting
    let poll503Sent = false;
    await p.route('**/progress?*', async (r) => {
      if (r.request().method() === 'GET' && !poll503Sent) { poll503Sent = true; return r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"still starting"}' }); }
      return r.continue();
    });
    const retryJson = JSON.stringify({ app: 'singing-helper-tv', format: 1, progress: { 'best_songs/Two.txt': 7400 }, charts: {}, files: [] });
    await p.setInputFiles('#bfile', { name: 'retry503.json', mimeType: 'application/json', buffer: Buffer.from(retryJson) });
    await p.waitForFunction(() => !document.getElementById('load').disabled && /Restored|still starting|not take/.test(document.getElementById('blog').textContent), null, { timeout: 10000 });
    check('restore retries transient 503 while polling progress', poll503Sent && /Restored 1 best score/.test(await p.textContent('#blog')), await p.textContent('#blog'));
    await p.unroute('**/progress?*');
    await p.fill('#code', '1111');
    await p.waitForFunction(() => /Wrong code/.test(document.getElementById('list').textContent), null, { timeout: 5000 }).catch(() => {});
    check('wrong 4-digit code shows an error in the list', /Wrong code/.test(await p.textContent('#list')), await p.textContent('#list'));
    // wrong code resets on the right one (so the lockout test below starts from 0)
    await get('files?' + q);

    // ---- wrong codes lock the server for a while, the backup too
    for (let i = 0; i < 5; i++) await get('files?code=9999');
    const locked = await get('progress?' + q);
    check('after 5 wrong codes even the right one waits', locked.s === 429, locked.t);
  } finally {
    srv.kill(); fs.rmSync(tmp, { recursive: true, force: true });
  }
}, { ignore: /status of (400|403|429|503)|net::ERR_FAILED/ });
