// Several singers taking turns on the karaoke screen (31 Dec 2026): names, whose turn it is, each score to its singer, tonight's order.
//   node tests/e2e/tv-singers.cjs
const { test } = require('./lib.cjs');
const chart = (t) => `#TITLE:${t}\n#ARTIST:X\n#BPM:300\n#GAP:200\n: 0 16 60 La \nE\n`; // one note, 0.8 s: over after 2.5 s

test('tv-singers', async ({ newPage, url, check, shot, sleep }) => {
  const p = await newPage({ viewport: { width: 1366, height: 768 } });
  await p.route('**/songs/index.json', (r) => r.fulfill({ json: [{ txt: 'songs/0.txt' }, { txt: 'songs/1.txt' }] }));
  await p.route('**/songs/*.txt', (r) => r.fulfill({ contentType: 'text/plain', body: chart('Song ' + /(\d)\.txt/.exec(r.request().url())[1]) }));
  await p.goto(url + 'tv.html'); await p.waitForSelector('#songs button');
  const h1 = () => p.textContent('h1'), t = (id) => p.textContent(id), focus = () => p.evaluate(() => document.activeElement.id || document.activeElement.textContent);
  // sings a song to its end; hits: how much of it is right
  const sing = async (hz, key = 'Enter') => {
    await p.keyboard.press(key); await p.waitForSelector('#sing:not([hidden])');
    const now = await t('#now');
    if (hz) await p.evaluate((f) => { const id = setInterval(() => { if (SHTV.state().screen !== 'sing') { clearInterval(id); return; } SHTV.sing(SHTV.state().t < 600 || f > 0 ? Math.abs(f) : 0); }, 10); }, hz);
    await p.waitForSelector('#done:not([hidden])', { timeout: 6000 }); return now;
  };
  check('no names: nothing about turns', await h1() === 'Karaoke' && !(await p.isVisible('#skip')) && await t('#singers-open') === 'Singers');
  await sing(261.6);
  check('… nor after a song', !(await p.isVisible('#tonight')) && await t('#done-title') === 'Song 0' && await t('#best') === 'Your best for this song', await t('#best'));
  await p.keyboard.press('Escape');

  await p.click('#singers-open');
  check('the name box is ready to type in', await focus() === 'who');
  await p.keyboard.type('Fay'); await p.keyboard.press('Enter'); await p.keyboard.type('<b>Bo</b>'); await p.keyboard.press('Enter'); await p.keyboard.type('fay'); await p.keyboard.press('Enter');
  check('F in a name is a letter; a name twice is refused; shown as typed', await p.$$eval('#who-list button', (e) => e.map((x) => x.textContent).join()) === 'Fay ✕,<b>Bo</b> ✕' && /already/.test(await t('#who-note')) && !(await p.evaluate(() => !!document.fullscreenElement)), await t('#who-list'));
  await p.keyboard.type('Cy'); await p.keyboard.press('Enter'); await shot(p, 'tv-singers.png');
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter');
  check('Enter on a name takes it off', await t('#who-list') === 'Fay ✕Cy ✕' && await focus() === 'Cy ✕', await t('#who-list'));
  await p.keyboard.type('Flo');
  check('typing with a name\'s button focused: a new name, F is no full screen', await p.inputValue('#who') === 'Flo' && !(await p.evaluate(() => !!document.fullscreenElement)), await p.inputValue('#who'));
  await p.click('#who-done'); await p.click('#singers-open');
  check('Back to songs adds the name still in the box', await t('#who-list') === 'Fay ✕Cy ✕Flo ✕', await t('#who-list'));
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp');
  check('the arrows get back to the box', await focus() === 'who', await focus());
  await p.click('#who-list button:has-text("Flo")'); await p.keyboard.press('Backspace');
  check('Backspace doesn\'t leave the screen', await p.isVisible('#singers') && await t('#who-list') === 'Fay ✕Cy ✕');
  await p.keyboard.press('Escape');
  check('back on the list: whose turn it is', await p.isVisible('#library') && await h1() === 'Karaoke: Fay’s turn' && await t('#skip') === 'Next singer (Cy)', await h1());
  await p.focus('#songs button');
  const now1 = await sing(-261.6);
  check('her name on the song and its score, and who is next', now1 === 'Fay: Song 0 · X' && await t('#done-title') === 'Fay: Song 0' && await t('#tonight') === 'Next: Cy', now1 + ' / ' + await t('#tonight'));
  await p.keyboard.press('Escape');
  check('the turn has gone on', await h1() === 'Karaoke: Cy’s turn', await h1());
  await p.keyboard.press('Enter'); await sleep(300); await p.keyboard.press('Escape');
  check('a song stopped half way doesn\'t use up the turn', await h1() === 'Karaoke: Cy’s turn', await h1());
  await sing(261.6);
  const cy = await t('#final');
  check('tonight\'s order, best first', new RegExp('^So far: 1\\. Cy ' + cy + ' · 2\\. Fay [\\d,]+Next: Fay$').test(await t('#tonight')), await t('#tonight')); await shot(p, 'tv-singers-done.png');
  check('Enter goes on to the next singer\'s song', await focus() === 'back');
  await p.focus('#again'); const again = await sing(0);
  check('Sing again: the same singer, and her worse score doesn\'t count', /^Cy: /.test(again) && (await t('#tonight')).startsWith('So far: 1. Cy ' + cy) && /Next: Fay$/.test(await t('#tonight')), again + ' / ' + await t('#tonight'));
  await p.keyboard.press('Escape'); await p.click('#skip');
  check('Next singer skips one', await h1() === 'Karaoke: Cy’s turn', await h1());
  await p.reload(); await p.waitForSelector('#songs button');
  check('kept after a reload', await h1() === 'Karaoke: Cy’s turn', await h1());
  await p.click('#pitch'); await p.focus('#songs button'); await sing(0);
  check('pitch bars off: no score, the turn goes on all the same', await t('#final') === '♪' && /Next: Fay$/.test(await t('#tonight')), await t('#tonight'));
  await p.keyboard.press('Escape'); await p.click('#singers-open'); await p.click('#who-list button'); await p.click('#who-list button'); await p.click('#who-done');
  check('no names left: as before', await h1() === 'Karaoke' && !(await p.isVisible('#skip')), await h1());
  await p.evaluate(() => { localStorage.setItem('tv_singers', '{"a":1}'); localStorage.setItem('tv_turn', '[4]'); localStorage.setItem('tv_tonight', '7'); });
  await p.reload(); await p.waitForSelector('#songs button');
  check('damaged saved names do no harm', await h1() === 'Karaoke');
}, { noMic: true });
