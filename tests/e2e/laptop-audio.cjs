// Song files without a chart in his folder (say bought karaoke tracks: no original singer in them): on the list by the file's
// name, sung with timed words from the .lrc beside it or looked up (LRCLIB, mocked), no score; and with no words, no internet,
// or a file the browser can't play.   node tests/e2e/laptop-audio.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { test, ROOT } = require('./lib.cjs');
const py = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
if (!py) { console.log('laptop-audio: skipped (no Python)'); process.exit(0); }
const wav = (seconds, rate = 8000) => {
  const n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
};
test('laptop-audio', async ({ newPage, check, sleep }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-audio-')), songs = path.join(dir, 'Singing Helper'), port = 22000 + (process.pid % 2000);
  fs.mkdirSync(songs);
  const put = (f, b) => fs.writeFileSync(path.join(songs, f), b);
  put('Aa Queen - One (Karaoke Version).wav', wav(12)); put('Ab own words.wav', wav(5)); put('Ab own words.lrc', '[00:00.50] from the file\n[00:03.00] beside it\n');
  put('Ac Turned - Artist.wav', wav(8)); put('Ad unknown.wav', wav(4)); put('Ae broken.mp3', 'not audio');
  const srv = spawn(py, [path.join(ROOT, 'tools', 'server.py'), '--port', String(port)], { env: { ...process.env, SH_SONGS_DIR: songs }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(url + 'api/songs'); break; } catch (_) { await sleep(100); } }
    const p = await newPage({ viewport: { width: 1366, height: 768 } });
    const asked = []; let down = false;
    await p.route('https://lrclib.net/**', (r) => {
      const q = new URL(r.request().url()).searchParams, a = q.get('artist_name'), n = q.get('track_name');
      asked.push(`${a}|${n}|${q.get('duration')}`);
      if (down) return r.abort();
      if ((a === 'Aa Queen' && n === 'One') || (a === 'Artist' && n === 'Ac Turned')) return r.fulfill({ json: { syncedLyrics: `[00:00.50] ${n} first line\n[00:04.00] and the second` } });
      return /search/.test(r.request().url()) ? r.fulfill({ json: [] }) : r.fulfill({ status: 404, json: {} });
    });
    await p.goto(url + 'tv.html'); await p.waitForSelector('#songs button');
    const list = await p.$$eval('#songs button', (e) => e.slice(0, 5).map((x) => x.querySelector('.t').textContent + '|' + x.querySelector('.a').textContent));
    check('listed by the names of the files', list.join() === 'One|Aa Queen,Ab own words|,Artist|Ac Turned,Ad unknown|,Ae broken|', list.join());
    const sing = async (i) => { await p.focus(`#songs button[data-i="${i}"]`); await p.keyboard.press('Enter'); await p.waitForSelector('#sing:not([hidden])'); };
    const has = (re, ms = 5000) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById('line').textContent), re, { timeout: ms }).then(() => true, () => false);
    const line = () => p.textContent('#line');
    await sing(0);
    check('looked up by artist, title and length', await has('One first line') && asked[0] === 'Aa Queen|One|12', asked[0] + ' / ' + await line());
    check('the song plays; big words, no empty bars', await p.evaluate(() => !document.getElementById('audio').paused) && !(await p.isVisible('#bars')) && !(await p.isVisible('#score')));
    await p.keyboard.press('Enter'); await sleep(200);
    check('Enter pauses', await p.evaluate(() => document.getElementById('audio').paused && SHTV.state().paused));
    await p.keyboard.press('Enter'); await p.keyboard.press('ArrowRight');
    check('… and carries on; the words can be moved', await p.evaluate(() => !SHTV.state().paused && SHTV.state().offset === 50));
    await p.keyboard.press('Escape'); const n = asked.length; await sing(0);
    check('sung again: the words are still known', await has('One first line') && asked.length === n);
    await p.keyboard.press('Escape'); await sing(1);
    check('a .lrc beside it: its words, nothing looked up', await has('from the file') && asked.length === n, await line());
    await p.waitForSelector('#done:not([hidden])', { timeout: 9000 });
    check('at the end: no made-up score', (await p.textContent('#final')) === '♪' && /no notes to score/.test(await p.textContent('#best')), await p.textContent('#best'));
    await p.click('#back'); await sing(2);
    check('a file named "Title - Artist" is found too', await has('Ac Turned first line'), await line());
    await p.keyboard.press('Escape'); await sing(3);
    check('no words anywhere: says so, the song still plays', await has('No timed words found') && await p.evaluate(() => !document.getElementById('audio').paused), await line());
    await p.keyboard.press('Escape'); down = true; await p.reload(); await p.waitForSelector('#songs button'); await sing(0);
    check('no internet: says that instead', await has('Couldn’t look up'), await line());
    await p.keyboard.press('Escape'); await sing(4);
    const said = await has('can’t play this file'); await sleep(2200);
    check('a file that won\'t play: says so, and stays there', said && await p.isVisible('#sing') && /can’t play/.test(await line()), await line());
    await p.keyboard.press('Escape'); await p.click('#songs button:has-text("Amazing Grace")'); await sleep(600);
    check('a song with notes after it: bars and score as before', await p.isVisible('#bars') && await p.isVisible('#score') && /Amazing/.test(await line()), await line());
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
}, { noMic: true, ignore: /ERR_FAILED|status of 404/ });
