// The first karaoke evening on the laptop, with what can go wrong: whole song folders dropped on the page, the browser
// asking for the mic while the first song starts, no mic or a mic that hears nothing during a song, the Mic button
// starting from the default mic.   node tests/e2e/laptop-first.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { test, ROOT } = require('./lib.cjs');
const py = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
if (!py) { console.log('laptop-first: skipped (no Python)'); process.exit(0); }
// a computer whose mics, permission and answers the test decides
const mics = () => {
  const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md);
  window.__mics = [{ deviceId: 'in', groupId: 'g1', label: 'Microphone (Realtek)' }, { deviceId: 'usb', groupId: 'g2', label: 'WOW receiver' }];
  window.__perm = sessionStorage.getItem('perm') || 'granted'; window.__ask = null;
  navigator.permissions.query = async () => ({ state: window.__perm });
  md.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'default', groupId: 'g1', label: 'Default - Microphone (Realtek)' }, ...window.__mics.map((m) => ({ kind: 'audioinput', ...m }))];
  md.getUserMedia = async (c) => {
    if (window.__perm === 'prompt') await new Promise((ok, no) => { window.__ask = { ok, no: () => no(new DOMException('no', 'NotAllowedError')) }; });
    const id = c.audio.deviceId ? c.audio.deviceId.exact : 'default', s = await gum({ audio: true }), t = s.getAudioTracks()[0];
    const ctx = new AudioContext(), d = ctx.createMediaStreamDestination(); t.stop(); // silence
    const q = d.stream.getAudioTracks()[0], m = window.__mics.find((x) => x.deviceId === id);
    Object.defineProperty(q, 'label', { value: m ? m.label : 'Default - Microphone (Realtek)' });
    q.getSettings = () => ({ deviceId: id, groupId: m ? m.groupId : 'g1' });
    return d.stream;
  };
};
test('laptop-first', async ({ newPage, check, sleep, shot }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-first-')), songs = path.join(dir, 'Singing Helper'), port = 20000 + (process.pid % 2000);
  const srv = spawn(py, [path.join(ROOT, 'tools', 'server.py'), '--port', String(port)], { env: { ...process.env, SH_SONGS_DIR: songs }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(url + 'api/songs'); break; } catch (_) { await sleep(100); } }
    const p = await newPage({ viewport: { width: 1366, height: 768 } });
    await p.addInitScript(mics);
    await p.goto(url + 'tv.html'); await p.waitForFunction(() => window.SHTV && SHTV.mic.on && !document.getElementById('add-songs').hidden);
    const status = () => p.textContent('#status'), st = () => p.evaluate(() => SHTV.state()), note = () => p.$eval('#mic-note', (e) => (e.hidden ? '' : e.textContent));
    // the Mic button from the default mic: one press is the other mic, not the same one under its own name
    await p.waitForFunction(() => SHTV.mic.label === 'Microphone (Realtek)', null, { timeout: 3000 }).catch(() => {});
    check('the default mic is called by its own name', /^Mic: Microphone \(Realtek\)/.test(await status()), await status());
    await p.click('#mic'); await p.waitForFunction(() => SHTV.mic.on && SHTV.mic.label === 'WOW receiver', null, { timeout: 3000 }).catch(() => {});
    check('one press of Mic: the other mic', /^Mic: WOW receiver/.test(await status()), await status());

    // two downloaded songs, a folder each, both with a "notes.txt"; covers and videos stay behind
    await p.evaluate(() => {
      const file = (name, text) => ({ isFile: true, name, file: (ok) => ok(new File([text], name)) });
      const folder = (name, kids) => ({ isDirectory: true, name, createReader: () => { const left = kids.slice(); return { readEntries: (ok) => ok(left.splice(0, 2)) }; } });
      const chart = (t) => '#TITLE:' + t + '\n#MP3:audio.ogg\n#BPM:300\n#GAP:0\n: 0 100 0 la\n: 104 2000 0 la\nE\n';
      const pack = folder('Pack', ['Aa one', 'Ab two'].map((t) => folder(t, [file('cover.jpg', 'x'), file('notes.txt', chart(t)), file('audio.ogg', 'x'), file('video.mp4', 'x')])));
      const e = new Event('drop', { cancelable: true, bubbles: true });
      Object.defineProperty(e, 'dataTransfer', { value: { items: [{ webkitGetAsEntry: () => pack }], files: [] } });
      document.dispatchEvent(e);
    });
    await p.waitForFunction(() => /^Added/.test(document.getElementById('add').textContent), null, { timeout: 8000 }).catch(() => {});
    const list = await p.$$eval('#songs .t', (e) => e.map((x) => x.textContent));
    check('a folder dropped on the page: both songs, each with its audio', list.slice(0, 2).join() === 'Aa one,Ab two' && ['Aa one', 'Ab two'].every((t) => fs.readdirSync(path.join(songs, 'Pack', t)).sort().join() === 'audio.ogg,notes.txt'), list.slice(0, 3).join() + ' | ' + await p.textContent('#add'));
    check('… and nothing complained about', (await p.textContent('#add')) === 'Added 4 files. ', await p.textContent('#add'));

    // singing into a mic that hears nothing (switched off): said on the singing screen, gone with the first note
    await p.click('#songs button[data-i="0"]'); await p.waitForSelector('#sing:not([hidden])');
    await sleep(6000);
    check('a mic that hears nothing: not blamed too soon', (await note()) === '', await note());
    await p.waitForFunction(() => !document.getElementById('mic-note').hidden, null, { timeout: 9000 }).catch(() => {});
    check('… then it says so while he sings', /^Nothing heard from WOW receiver/.test(await note()), await note());
    await shot(p, 'laptop-nothing-heard.png');
    await p.evaluate(() => SHTV.sing(261.6)); await sleep(100);
    check('… until the first note is heard', (await note()) === '', await note());
    await p.evaluate(() => SHTV.mic.track.dispatchEvent(new Event('ended')));
    check('mic pulled out during a song: said there too', /^No score, mic: unplugged/.test(await note()), await note());
    await p.keyboard.press('Escape');

    // the very first song: the browser asks for the mic; the song waits
    await p.evaluate(() => sessionStorage.setItem('perm', 'prompt')); await p.reload(); await p.waitForSelector('#songs button');
    const first = () => p.click('#songs button[data-i="0"]').then(() => p.waitForFunction(() => window.__ask));
    await first(); await sleep(900);
    check('the browser asks for the mic: the song waits', (await st()).paused && (await st()).t < 100 && /Allow the microphone/.test(await p.textContent('#paused-why')), JSON.stringify(await st()));
    await p.evaluate(() => { window.__perm = 'granted'; window.__ask.ok(); });
    await p.waitForFunction(() => !SHTV.state().paused, null, { timeout: 3000 }).catch(() => {}); await sleep(400);
    check('… allowed: it starts, from the beginning', !(await st()).paused && (await st()).t < 1500 && await p.evaluate(() => SHTV.mic.on), JSON.stringify(await st()));
    await p.keyboard.press('Enter');
    check('… a pause later says Paused', /^Paused/.test(await p.textContent('#paused-why')) && (await st()).paused);
    await p.reload(); await p.waitForSelector('#songs button'); await first(); await p.keyboard.press('Enter'); await sleep(300);
    check('… Enter: sings without waiting', !(await st()).paused);
    await p.evaluate(() => window.__ask.no()); await sleep(200);
    check('… refused after that: the song goes on, and it says why there is no score', !(await st()).paused && /^No score, mic: not allowed/.test(await note()), await note());
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});
