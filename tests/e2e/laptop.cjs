// Karaoke with a laptop plugged into the TV, as he uses it: the real local server (tools/server.py) and its songs folder,
// the practice page's button to the karaoke screen, a song added with "Add songs", the laptop's own mic (here a steady A3)
// scored through the whole chain, Hear my mic, the mic pulled out and put back, full screen, scores in the backup.
//   node tests/e2e/laptop.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { test, ROOT, OUT } = require('./lib.cjs');
const wav = (seconds, hz, amp, rate = 48000) => {
  const n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amp * (Math.sin((2 * Math.PI * hz * i) / rate) + 0.5 * Math.sin((4 * Math.PI * hz * i) / rate))), 44 + i * 2);
  return b;
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'a3.wav'), wav(10, 220, 9000)); // the singer
const py = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
if (!py) { console.log('laptop: skipped (no Python)'); process.exit(0); }
test('laptop', async ({ newPage, check, sleep, shot }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-laptop-')), songs = path.join(dir, 'Singing Helper'), port = 18000 + (process.pid % 2000);
  const srv = spawn(py, [path.join(ROOT, 'tools', 'server.py'), '--port', String(port)], { env: { ...process.env, SH_SONGS_DIR: songs }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(url + 'api/songs'); break; } catch (_) { await sleep(100); } }
    const p = await newPage({ viewport: { width: 1366, height: 768 } });
    await p.context().grantPermissions(['microphone'], { origin: url }); // allowed once before, as on his laptop
    await p.goto(url);
    await p.click('#karaoke-open'); await p.waitForURL('**/tv.html'); await p.waitForSelector('#songs button');
    const status = () => p.textContent('#status'), st = () => p.evaluate(() => SHTV.state());
    check('the practice page opens the karaoke screen', true);
    await p.waitForFunction(() => /hearing A3/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
    check('the laptop\'s mic comes on by itself once allowed, and shows the note it hears', /^Mic: .*hearing A3/.test(await status()), await status());
    check('it says where his songs are', (await p.textContent('#add')).includes(songs), await p.textContent('#add'));

    // his own song: a chart and its audio, picked together
    const chart = '#TITLE:Aa test\n#ARTIST:Me\n#MP3:My song [HQ] #1.wav\n#BPM:300\n#GAP:500\n' + Array.from({ length: 8 }, (_, i) => `: ${i * 12} 10 -3 la \n`).join('') + 'E\n';
    await p.setInputFiles('#files', [{ name: 'Aa test.txt', mimeType: 'text/plain', buffer: Buffer.from(chart) }, { name: 'My song [HQ] #1.wav', mimeType: 'audio/wav', buffer: wav(7, 440, 3000, 16000) }, { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') }]);
    await p.waitForFunction(() => /Aa test/.test(document.getElementById('songs').textContent) && /^Added/.test(document.getElementById('add').textContent), null, { timeout: 8000 });
    check('Add songs: in the list and in his folder; another kind of file is refused in words', fs.readdirSync(songs).sort().join() === 'Aa test.txt,My song [HQ] #1.wav' && /Added 2 files\. Not added: notes\.pdf: only UltraStar/.test(await p.textContent('#add')), await p.textContent('#add'));
    check('a song is still selected, for the keyboard', await p.evaluate(() => !!document.activeElement.closest('#songs')));
    await shot(p, 'laptop-list.png');

    // sung with the real mic, from the first key to the score
    await p.focus('#songs button[data-i="0"]'); await p.keyboard.press('Enter'); await p.waitForSelector('#sing:not([hidden])');
    await sleep(2500);
    check('his audio plays from the folder, his voice is on the bars', await p.evaluate(() => !document.getElementById('audio').paused && document.getElementById('audio').currentTime > 1) && (await st()).points > 500, JSON.stringify(await st()));
    await shot(p, 'laptop-sing.png');
    await p.waitForSelector('#done:not([hidden])', { timeout: 12000 });
    const pts = +(await p.textContent('#final')).replace(/\D/g, '');
    check('every note sung right: a high score', pts >= 9000, pts);
    await p.click('#back');

    // hearing himself
    const heard = () => p.evaluate(async () => {
      const m = SHTV.mic.monitor; if (!m) return null;
      const a = SHTV.mic.ctx.createAnalyser(); a.fftSize = 2048; m.limit.connect(a); await new Promise((r) => setTimeout(r, 400));
      const b = new Float32Array(2048); let k = 0; for (let i = 0; i < 10; i++) { a.getFloatTimeDomainData(b); for (const x of b) k = Math.max(k, Math.abs(x)); await new Promise((r) => setTimeout(r, 20)); }
      m.limit.disconnect(a); return k;
    });
    check('Hear my mic is off at first', (await heard()) === null && /Off/.test(await p.textContent('#hear')));
    await p.click('#hear'); const v1 = await heard(); await p.click('#hear'); await p.click('#hear'); const v3 = await heard();
    check('on: his voice comes out, louder with each press, never over the limit', v1 > 0.005 && v3 > v1 * 1.5 && v3 <= 0.5, `${v1} -> ${v3}`);
    check('it says how late the laptop plays it', /your voice \d+ ms late, plus the TV/.test(await status()), await status());
    await p.click('#hear'); await p.click('#hear'); await p.click('#hear');
    check('round again to Off', (await heard()) === null && await p.evaluate(() => SHTV.mic.on));

    // the receiver pulled out, and put back
    await p.click('#hear');
    await p.evaluate(() => SHTV.mic.track.dispatchEvent(new Event('ended')));
    check('mic pulled out: the status says so, nothing left playing', /^Mic unplugged/.test(await status()) && (await heard()) === null, await status());
    await p.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')));
    await p.waitForFunction(() => SHTV.mic.on, null, { timeout: 4000 }).catch(() => {});
    check('put back: on again by itself, and heard again', await p.evaluate(() => SHTV.mic.on && !!SHTV.mic.monitor), await status());
    // a saved mic that isn't there: the default one, said so
    await p.evaluate(() => localStorage.setItem('mic', JSON.stringify({ id: 'gone', label: 'WOW receiver' })));
    await p.reload(); await p.waitForFunction(() => SHTV.mic.on, null, { timeout: 6000 }).catch(() => {});
    check('the chosen mic isn\'t plugged in: uses the default and says so', /^WOW receiver isn’t connected, using /.test(await status()), await status());
    check('Hear my mic is remembered', /20%/.test(await p.textContent('#hear')) && await p.evaluate(() => !!SHTV.mic.monitor));
    await p.click('#mic'); await p.waitForFunction(() => SHTV.mic.on && !SHTV.mic.missing, null, { timeout: 4000 }).catch(() => {});
    check('the Mic button picks the next mic, kept for both pages', await p.evaluate(() => JSON.parse(localStorage.getItem('mic')).id !== 'gone' && SHTV.mic.on), await status());

    // full screen, with Escape still meaning Back
    await p.waitForSelector('#songs button'); await p.click('#full'); await sleep(300);
    check('the button: full screen', await p.evaluate(() => !!document.fullscreenElement && /Leave/.test(document.getElementById('full').textContent)));
    await p.click('#full'); await sleep(300);
    check('again leaves it', await p.evaluate(() => !document.fullscreenElement));
    for (const vp of [{ width: 1366, height: 768 }, { width: 1280, height: 632 }, { width: 1920, height: 1080 }]) {
      await p.setViewportSize(vp); await sleep(120);
      const o = await p.evaluate(() => { const r = [...document.querySelectorAll('#lib-top *, #lib-more button, #controls button, #find, #add, #help')].filter((e) => e.offsetParent && (e.getBoundingClientRect().right > innerWidth || e.getBoundingClientRect().bottom > innerHeight)).map((e) => e.id); return { r, songs: document.getElementById('songs').clientHeight }; });
      check(`the list fits ${vp.width}x${vp.height}, with room for songs`, !o.r.length && o.songs > 150, JSON.stringify(o));
    }
    // back on the practice page: his karaoke score is in "Back up my progress"
    await p.click('#practice'); await p.waitForFunction(() => window.__state);
    const kept = await p.evaluate(async () => (await import('./backup.js')).makeBackup(localStorage).text);
    check('his best score is in the practice page\'s backup', JSON.parse(kept).data['tv_best_songs/Aa%20test.txt'] === String(pts), Object.keys(JSON.parse(kept).data).join());
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}, { mic: '../../out/a3.wav', ignore: /status of 400/ }); // 400: the refused .pdf
