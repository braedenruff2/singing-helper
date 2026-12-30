// S16 "What's new": a bar after an update, once; never on a first visit or over a song; its buttons work; fits a phone.
// node tests/e2e/news.cjs
const { test } = require('./lib.cjs');
test('news', async ({ url, newPage, check, shot, sleep }) => {
  const barHidden = (p) => p.evaluate(() => document.getElementById('news-bar').hidden);
  for (const [name, width, height] of [['PC', 1280, 800], ['phone upright', 360, 700], ['phone on its side', 740, 330]]) {
    const p = await newPage({ viewport: { width, height } });
    await p.goto(url);
    check(`${name}: a first visit has no news`, await barHidden(p));
    await p.evaluate(() => { localStorage.clear(); localStorage.setItem('prefs', '{}'); }); // the November version, used
    await p.reload();
    check(`${name}: after the update the bar shows, on the screen`, await p.evaluate(() => { const r = document.getElementById('news-bar').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; }));
    // a wider font or a larger text size on the phone: the words wrap, both buttons stay on the screen
    check(`${name}: the bar fits with larger text too`, await p.evaluate(() => {
      const bar = document.getElementById('news-bar'); bar.style.zoom = 1.4;
      const ok = [bar, ...bar.children].every((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 0.5; }) && document.documentElement.scrollWidth <= innerWidth;
      bar.style.zoom = ''; return ok;
    }));
    if (process.env.SHOTS) await shot(p, `news-bar-${width}.png`);
    await p.selectOption('#exercise', 'examples/sustain.txt'); await p.waitForFunction(() => window.__state.chart); await sleep(400);
    check(`${name}: it makes way for an exercise`, await barHidden(p));
    await p.selectOption('#exercise', ''); await sleep(400);
    check(`${name}: and comes back after it`, !(await barHidden(p)));
    await p.click('#news-open');
    const n = await p.$$eval('#news-body li', (l) => l.length);
    check(`${name}: the list opens`, n >= 4 && await p.evaluate(() => document.getElementById('news').open), n);
    if (process.env.SHOTS) await shot(p, `news-${width}.png`);
    check(`${name}: Close can be reached`, await p.evaluate(() => { const b = document.querySelector('#news form > button'); b.scrollIntoView(); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= -1; }));
    await p.click('#news-body li:first-child button');
    await p.waitForFunction(() => /^1 of 6/.test(document.getElementById('daily-bar').textContent) && window.__state.exerciseMode);
    check(`${name}: “Start it” starts Today’s practice, the list is closed`, await p.evaluate(() => !document.getElementById('news').open && document.querySelector('section.stage').getBoundingClientRect().top >= -1));
    await p.reload(); await sleep(400);
    check(`${name}: seen once, it doesn’t come back`, await barHidden(p));
    await p.click('#news-again');
    check(`${name}: still there in the settings`, (await p.$$eval('#news-body li', (l) => l.length)) >= n);
    await p.close();
  }
}, { mic: 'sing.wav' });
