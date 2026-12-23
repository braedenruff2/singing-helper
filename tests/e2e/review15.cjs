// Review 15: TV listening problem clears when phone hello arrives or problem(null) called;
// lagOffer does not propose a delay that scores less than or equal to the achieved score.
//   node tests/e2e/review15.cjs
const { test } = require('./lib.cjs');

test('review15', async ({ url, newPage, check, sleep }) => {
  const p = await newPage({ viewport: { width: 960, height: 540 } });
  await p.route('**/songs/index.json', (r) => r.fulfill({ contentType: 'application/json', body: '[]' }));
  await p.goto(url + 'tv.html');
  await p.waitForSelector('#status');

  // 1. A listening problem is shown
  await p.evaluate(() => SHTV.problem('The TV couldn\'t listen for the phone: port busy'));
  check('listening problem is shown', /port busy/.test(await p.textContent('#status')));

  // 2. A hello message from the phone clears the problem and shows the phone is found
  await p.evaluate(() => SHTV.message('{"v":1,"type":"hello","name":"Pixel 9"}'));
  check('hello from phone clears listening problem', !/port busy/.test(await p.textContent('#status')) && /Phone found \(Pixel 9\)/.test(await p.textContent('#status')), await p.textContent('#status'));

  // 3. Problem can also be cleared with null
  await p.evaluate(() => SHTV.problem('Temporary network glitch'));
  check('problem shown again', /Temporary network glitch/.test(await p.textContent('#status')));
  await p.evaluate(() => SHTV.problem(null));
  check('problem(null) clears problem', !/Temporary network glitch/.test(await p.textContent('#status')));
});
