// What's new on the TV (news.js + tv.html/tv.js): fresh installs see nothing; upgraded TVs see it once,
// focused for the D-pad remote, dismissible with OK or Back, and never re-shown after dismissal.
const { test } = require('./lib.cjs');

test('tv-news', async ({ newPage, url, check }) => {
  // 1. Fresh install: hidden, initial focus on first song
  const p1 = await newPage({ viewport: { width: 1280, height: 720 } });
  await p1.goto(url + 'tv.html');
  await p1.waitForSelector('#songs button');
  check('fresh TV hides #news', await p1.$eval('#news', (el) => el.hidden));
  check('fresh TV focuses first song', await p1.evaluate(() => document.activeElement && document.activeElement.dataset.i === '0'));
  await p1.close();

  // 2. Upgraded TV (has tv_lag, no tv_news): shown, focused on Got it, dismissed by Enter
  const p2 = await newPage({ viewport: { width: 1280, height: 720 } });
  await p2.addInitScript(() => { localStorage.setItem('tv_lag', '160'); });
  await p2.goto(url + 'tv.html');
  await p2.waitForSelector('#songs button');
  await p2.waitForSelector('#news:not([hidden])');
  check('upgraded TV shows #news items', (await p2.locator('#news-list li').count()) >= 3);
  check('focus starts on #news-ok', await p2.evaluate(() => document.activeElement && document.activeElement.id === 'news-ok'));
  check('no sideways overflow with #news open at 1280x720', await p2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await p2.keyboard.press('Enter');
  check('Enter dismisses #news and moves focus to song 0', await p2.evaluate(() => document.getElementById('news').hidden && document.activeElement && document.activeElement.dataset.i === '0'));
  await p2.reload();
  await p2.waitForSelector('#songs button');
  check('reload keeps #news hidden after dismissal', await p2.$eval('#news', (el) => el.hidden));
  await p2.close();

  // 3. Back (Escape / SHTV.back) dismisses #news without leaving the app
  const p3 = await newPage({ viewport: { width: 1280, height: 720 } });
  await p3.addInitScript(() => { localStorage.setItem('tv_best_x.txt', '8000'); });
  await p3.goto(url + 'tv.html');
  await p3.waitForSelector('#songs button');
  await p3.waitForSelector('#news:not([hidden])');
  const handled = await p3.evaluate(() => window.SHTV.back());
  check('SHTV.back() handles closing #news and restores song focus', handled && await p3.evaluate(() => document.getElementById('news').hidden && document.activeElement && document.activeElement.dataset.i === '0'));
  await p3.close();

  // 4. Older tv_news value shows only newer entries
  const p4 = await newPage({ viewport: { width: 1280, height: 720 } });
  await p4.addInitScript(() => { localStorage.setItem('tv_news', '2026-12-28'); });
  await p4.goto(url + 'tv.html');
  await p4.waitForSelector('#news:not([hidden])');
  check('older tv_news shows only newer items', (await p4.locator('#news-list li').count()) === 1);
  await p4.close();
});
