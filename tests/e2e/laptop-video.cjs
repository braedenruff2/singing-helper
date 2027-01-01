// Karaoke videos in his songs folder (31 Dec 2026): the picture fills the screen and nothing is looked up (the words are in it); with
// an .lrc beside it those words show over it; the next song is as before.   node tests/e2e/laptop-video.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { test, ROOT, FIXTURES } = require('./lib.cjs');
const py = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
if (!py) { console.log('laptop-video: skipped (no Python)'); process.exit(0); }
test('laptop-video', async ({ newPage, check, shot, sleep }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-video-')), songs = path.join(dir, 'Singing Helper'), port = 24000 + (process.pid % 2000);
  fs.mkdirSync(songs);
  const clip = path.join(FIXTURES, 'karaoke-video.webm'), put = (f) => fs.copyFileSync(clip, path.join(songs, f));
  put('Aa Queen - One (Karaoke).mp4'); put('Ab Two.webm'); fs.writeFileSync(path.join(songs, 'Ab Two.lrc'), '[00:00.30] over the picture\n[00:03.00] and on\n');
  const srv = spawn(py, [path.join(ROOT, 'tools', 'server.py'), '--port', String(port)], { env: { ...process.env, SH_SONGS_DIR: songs }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(url + 'api/songs'); break; } catch (_) { await sleep(100); } }
    const p = await newPage({ viewport: { width: 1366, height: 768 } });
    let asked = 0; await p.route('https://lrclib.net/**', (r) => { asked++; return r.fulfill({ json: [] }); });
    await p.goto(url + 'tv.html'); await p.waitForSelector('#songs button');
    check('listed by its name', (await p.textContent('#songs button')) === 'OneAa Queen', await p.textContent('#songs button'));
    await p.keyboard.press('Enter'); await p.waitForFunction(() => document.body.classList.contains('video') && document.getElementById('audio').currentTime > 0.3, null, { timeout: 5000 }).catch(() => {});
    const box = await p.evaluate(() => { const r = document.getElementById('audio').getBoundingClientRect(); return [r.width, r.height]; });
    check('the picture fills the screen', box[0] === 1366 && box[1] === 768, box.join('x'));
    check('nothing looked up, no words or bars over it', asked === 0 && !(await p.isVisible('#lyrics')) && !(await p.isVisible('#bars')) && !(await p.isVisible('#score')), asked);
    const bar = await p.evaluate(() => parseFloat(document.querySelector('#progress i').style.width));
    check('the progress bar goes with the video', bar > 2 && bar < 80, bar);
    await shot(p, 'laptop-video.png');
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter'); await sleep(200);
    check('no words to move; Enter pauses', !(await p.isVisible('#offs')) && await p.evaluate(() => document.getElementById('audio').paused) && await p.isVisible('#paused'));
    await p.keyboard.press('Enter'); await p.waitForSelector('#done:not([hidden])', { timeout: 9000 });
    check('at its end: the last screen', (await p.textContent('#final')) === '♪');
    await p.click('#back'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
    await p.waitForFunction(() => /over the picture/.test(document.getElementById('line').textContent), null, { timeout: 4000 }).catch(() => {});
    check('with an .lrc: its words over the picture, at the bottom', await p.isVisible('#lyrics') && await p.evaluate(() => document.getElementById('lyrics').getBoundingClientRect().top > innerHeight / 2 && document.getElementById('audio').getBoundingClientRect().width === innerWidth), await p.textContent('#line'));
    await shot(p, 'laptop-video-lrc.png');
    await p.keyboard.press('Escape'); await p.click('#songs button:has-text("Amazing Grace")'); await sleep(600);
    check('a song with notes after it: bars, no picture left', await p.isVisible('#bars') && !(await p.isVisible('#audio')));
    await p.keyboard.press('Escape');
    // a dropped pack: a chart's background video stays behind, a video beside a readme comes along
    const names = await p.evaluate(async () => {
      const put = []; const real = window.fetch; window.fetch = (u, o) => { if (o && o.method === 'PUT') { put.push(decodeURIComponent(String(u)).replace(/.*name=/, '')); return Promise.resolve(new Response('{}')); } return real(u, o); };
      const file = (n, t) => ({ isFile: true, name: n, file: (ok) => ok(new File([t], n)) });
      const folder = (n, kids) => ({ isDirectory: true, name: n, createReader: () => { let k = kids; return { readEntries: (ok) => { const now = k; k = []; ok(now); } }; } });
      const roots = [folder('Chart', [file('notes.txt', '\uFEFF#TITLE:X\n'), file('x.mp3', 'x'), file('x.mp4', 'x')]), folder('Bought', [file('read me.txt', 'thanks\n'), file('y.mp4', 'x')]), folder('Sound', [file('s.txt', '#TITLE:S\n#MP3:Z.mp4\n'), file('z.mp4', 'x'), file('bg.mp4', 'x')])];
      const ev = new Event('drop', { bubbles: true, cancelable: true }); ev.dataTransfer = { items: roots.map((r) => ({ webkitGetAsEntry: () => r })), files: [] };
      document.dispatchEvent(ev); await new Promise((r) => setTimeout(r, 800)); window.fetch = real; return put.join();
    });
    check('a dropped pack: only the video that is a song', names === 'notes.txt&folder=Chart,x.mp3&folder=Chart,read me.txt&folder=Bought,y.mp4&folder=Bought,s.txt&folder=Sound,z.mp4&folder=Sound', names);
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}, { noMic: true });
