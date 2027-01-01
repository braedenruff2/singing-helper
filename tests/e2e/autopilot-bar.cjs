// "Note for autopilot" bar: room for it on every screen size, hidden in Stage view, notes kept offline and sent once linked,
// replies, edit, delete, typing doesn't press the page's shortcuts, nothing of it in a backup.   node tests/e2e/autopilot-bar.cjs
const { test } = require('./lib.cjs');
const CODE = 'test-code-test-code-1234', BOX = 'http://127.0.0.1:9', LINK = `${BOX}/#${CODE}`;
test('autopilot-bar', async ({ url, newPage, check, shot, sleep }) => {
  for (const [name, width, height, shown] of [['PC', 1280, 800, true], ['phone upright', 360, 700, true], ['phone on its side', 740, 330, false]]) {
    const p = await newPage({ viewport: { width, height } });
    await p.goto(url); await sleep(300);
    const at = () => p.evaluate(() => { const b = document.getElementById('autopilot-bar').shadowRoot.getElementById('bar').getBoundingClientRect(), l = document.querySelector('.lyrics').getBoundingClientRect(); return { on: b.height > 0, top: b.top, bottom: b.bottom, lyr: l.bottom, h: innerHeight, wide: document.documentElement.scrollWidth > innerWidth }; });
    let a = await at();
    check(`${name}: ${shown ? 'the bar is at the bottom, under the words' : 'no bar, the words keep the room'}`, a.on === shown && !a.wide && a.lyr <= (shown ? a.top : a.h) + 1 && (!shown || Math.abs(a.bottom - a.h) < 1), JSON.stringify(a));
    await p.evaluate(() => scrollTo(0, 1e6)); await sleep(100);
    check(`${name}: the end of the settings isn't under it`, await p.evaluate(() => { const b = document.getElementById('autopilot-bar').shadowRoot.getElementById('bar').getBoundingClientRect(); return document.getElementById('bk-status').getBoundingClientRect().bottom <= (b.height ? b.top : innerHeight) + 1; }));
    await p.evaluate(() => scrollTo(0, 0)); await p.click('#stage'); await sleep(200);
    a = await at(); check(`${name}: hidden in Stage view, which fills the window`, !a.on && a.lyr > a.h - 6 && a.lyr <= a.h + 1, JSON.stringify(a));
    await p.click('#stage'); await sleep(200); check(`${name}: back afterwards`, (await at()).on === shown);
    await p.close();
  }
  const p = await newPage({ viewport: { width: 412, height: 840 } });
  const box = { up: true, notes: [], gone: [], code: CODE, asked: 0 };
  await p.route(BOX + '/**', async (r) => {
    const head = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: head });
    box.asked++;
    if (!box.up) return r.abort();
    if (r.request().headers().authorization !== 'Bearer ' + box.code) return r.fulfill({ status: 401, headers: head, body: '{}' });
    const b = r.request().postDataJSON();
    for (const n of b.notes) { box.notes = box.notes.filter((o) => o.id !== n.id); box.notes.push({ ...n, app: b.app, readAt: null, reply: '' }); }
    for (const id of b.deleted) { box.notes = box.notes.filter((n) => n.id !== id); box.gone.push(id); }
    return r.fulfill({ status: 200, headers: head, contentType: 'application/json', body: JSON.stringify({ notes: box.notes, deleted: box.gone, did: [{ when: '31 Dec', items: ['<b>Karaoke</b> got faster', 'Second'] }] }) });
  });
  await p.goto(url);
  const ui = p.locator('#autopilot-bar'), state = () => ui.locator('#state').textContent();
  await ui.locator('#bar').click();
  await ui.locator('#text').fill(''); await ui.locator('#text').pressSequentially('sly add M');
  check('typing doesn’t press the page’s shortcuts', await p.evaluate(() => !document.body.classList.contains('stage') && !document.getElementById('summary').open && document.getElementById('drone').textContent === 'Drone' && !window.__state.node));
  await p.reload(); await ui.locator('#bar').click();
  check('an unsaved note is still there after a reload', await ui.locator('#text').inputValue() === 'sly add M');
  await ui.locator('#save').click();
  check('not linked: kept, and it says so', /1 saved on this device, not sent/.test(await state()) && box.asked === 0, await state());
  await ui.locator('#code').fill('https://example.com/'); await ui.locator('#connect').click();
  check('a wrong paste is explained', /isn’t a link code/.test(await state()));
  box.code = 'other'; await ui.locator('#code').fill(LINK); await ui.locator('#connect').click(); await sleep(400);
  check('a refused code is explained', /didn’t accept/.test(await state()), await state());
  box.code = CODE; await p.reload(); await sleep(400);
  check('linked: the waiting note is sent', box.notes.length === 1 && box.notes[0].text === 'sly add M' && box.notes[0].app === 'singing-helper');
  await ui.locator('#bar').click(); await sleep(300);
  check('what autopilot did last, as plain text', await ui.locator('#did li').first().textContent() === '<b>Karaoke</b> got faster');
  await shot(p, 'autopilot-bar.png');
  box.up = false; await ui.locator('#text').fill('while it is off'); await ui.locator('#save').click(); await sleep(300);
  check('the PC off: kept and said', /1 saved here/.test(await state()), await state());
  await ui.locator('#close').click(); box.up = true; box.notes[0].reply = 'Done: it is louder now.'; box.notes[0].readAt = '2026-12-31T12:00:00.000Z';
  await p.reload(); await sleep(500);
  check('sent later, once; a reply shows on the bar', box.notes.length === 2 && await ui.locator('#count').textContent() === '1 reply', box.notes.length);
  await ui.locator('#bar').click(); await sleep(300);
  check('the reply is there, and then seen', await ui.locator('.reply').textContent() === 'Done: it is louder now.' && await ui.locator('#count').isHidden());
  await ui.locator('.note', { hasText: 'while it is off' }).getByText('Edit').click(); await ui.locator('#text').fill('changed'); await ui.locator('#save').click(); await sleep(300);
  check('an edit is sent under the same note', box.notes.length === 2 && box.notes.some((n) => n.text === 'changed'));
  await ui.locator('.note', { hasText: 'changed' }).getByText('Delete').click(); await sleep(300);
  check('a deleted one goes there too, and stays gone', box.notes.length === 1 && await ui.locator('.note').count() === 1);
  const backup = await p.evaluate(async () => (await import('./backup.js')).makeBackup(localStorage).text);
  check('a backup has neither the code nor the notes', !backup.includes(CODE) && !backup.includes('sly add'));
  await p.keyboard.press('Escape'); check('Escape closes it', await ui.locator('dialog').evaluate((d) => !d.open));
}, { ignore: /Failed to load resource|ERR_FAILED|401/ });
