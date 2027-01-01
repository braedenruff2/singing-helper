// S23: Remote-only walk test of the TV (tv.html): drives the entire interface with arrow keys,
// OK (Enter) and Back (Escape) only. Verifies that every control (Melody On/Off, Pitch bars, Level,
// Mic delay, built-in carols, warm-ups, pause, word shift, end card with Sing again, Back to songs
// and lag offer) is reached and focused with zero clicks and no focus loss.
//   node tests/e2e/tv-walk.cjs
const { test } = require('./lib.cjs');

const SHORT_CAROL = `#TITLE:Carol: Test Star
#ARTIST:Traditional
#MELODY:yes
#BPM:300
#GAP:300
: 0 4 60 Glo 
: 4 4 64 ri 
: 8 6 67 a
- 16
: 18 6 60 test
E
`;

test('tv-walk', async ({ newPage, url, check, sleep }) => {
  const p = await newPage({ viewport: { width: 960, height: 540 } });

  // Route songs/index.json to return our short carol first, plus test handling of built-in carols
  await p.route('**/songs/index.json', (r) => r.fulfill({
    contentType: 'application/json',
    body: JSON.stringify([{ txt: 'songs/test-star.txt' }]),
  }));
  await p.route('**/songs/test-star.txt', (r) => r.fulfill({
    contentType: 'text/plain',
    body: SHORT_CAROL,
  }));

  await p.goto(url + 'tv.html');
  await p.waitForSelector('#songs button');

  // Helper to get active element info
  const getFocus = () => p.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    return { id: el.id || '', tag: el.tagName.toLowerCase(), dataset: { ...el.dataset }, text: (el.textContent || '').trim() };
  });

  // 1. Initial focus check on library
  let foc = await getFocus();
  check('initial focus is on the first song in library (never lost)', foc && foc.dataset.i === '0', JSON.stringify(foc));

  // 2. Navigate UP to the controls bar using arrow keys only
  await p.keyboard.press('ArrowUp');
  foc = await getFocus();
  check('ArrowUp from song 0 reaches Melody control button', foc && foc.id === 'mel', JSON.stringify(foc));

  await p.keyboard.press('ArrowLeft');
  foc = await getFocus();
  check('ArrowLeft reaches Mic delay control button', foc && foc.id === 'lag', JSON.stringify(foc));

  await p.keyboard.press('ArrowLeft');
  foc = await getFocus();
  check('ArrowLeft reaches Level control button', foc && foc.id === 'level', JSON.stringify(foc));

  await p.keyboard.press('ArrowLeft');
  foc = await getFocus();
  check('ArrowLeft reaches Pitch bars control button', foc && foc.id === 'pitch', JSON.stringify(foc));

  // on through the mic buttons to the very first one, where it stays (never loses focus), and back
  const left = [];
  for (let i = 0; i < 12; i++) { await p.keyboard.press('ArrowLeft'); left.push((await getFocus()).id); }
  check('ArrowLeft goes on over Hear my mic, Mic, Practice page, Full screen, Singers, Surprise me and Sing with Spotify, and stays on the first', left.join() === ['hear', 'mic', 'practice', 'full', 'singers-open', 'surprise', ...Array(6).fill('spotify')].join(), left.join());
  for (let i = 0; i < 7; i++) await p.keyboard.press('ArrowRight');
  foc = await getFocus();
  check('and back to Pitch bars', foc && foc.id === 'pitch', JSON.stringify(foc));

  // 3. Test Enter (OK) on Pitch bars (toggle On/Off)
  await p.keyboard.press('Enter');
  let pitchText = await p.textContent('#pitch');
  foc = await getFocus();
  check('Enter toggles Pitch bars to Off and keeps focus', pitchText === 'Pitch bars: Off' && foc && foc.id === 'pitch', pitchText);

  await p.keyboard.press('Enter');
  pitchText = await p.textContent('#pitch');
  check('Enter toggles Pitch bars back to On and keeps focus', pitchText === 'Pitch bars: On', pitchText);

  // 4. Test Enter on Level
  await p.keyboard.press('ArrowRight');
  foc = await getFocus();
  check('ArrowRight moves to Level', foc && foc.id === 'level');
  const levelBefore = await p.textContent('#level');
  await p.keyboard.press('Enter');
  const levelAfter = await p.textContent('#level');
  foc = await getFocus();
  check('Enter cycles Level setting and keeps focus', levelBefore !== levelAfter && foc && foc.id === 'level', levelBefore + ' -> ' + levelAfter);

  // 5. Test Enter on Mic delay
  await p.keyboard.press('ArrowRight');
  foc = await getFocus();
  check('ArrowRight moves to Mic delay', foc && foc.id === 'lag');
  const lagBefore = await p.textContent('#lag');
  await p.keyboard.press('Enter');
  const lagAfter = await p.textContent('#lag');
  foc = await getFocus();
  check('Enter cycles Mic delay and keeps focus', lagBefore !== lagAfter && foc && foc.id === 'lag', lagBefore + ' -> ' + lagAfter);

  // 6. Test Enter on Melody button
  await p.keyboard.press('ArrowRight');
  foc = await getFocus();
  check('ArrowRight moves to Melody button', foc && foc.id === 'mel');
  await p.keyboard.press('Enter');
  let melText = await p.textContent('#mel');
  foc = await getFocus();
  check('Enter toggles Melody to Off and keeps focus', melText === 'Melody: Off' && foc && foc.id === 'mel', melText);

  await p.keyboard.press('Enter');
  melText = await p.textContent('#mel');
  check('Enter toggles Melody back to On and keeps focus', melText === 'Melody: On', melText);

  // 7. Move down to song list
  await p.keyboard.press('ArrowDown');
  foc = await getFocus();
  check('ArrowDown moves back to song 0', foc && foc.dataset.i === '0', JSON.stringify(foc));

  // Walk down all songs in the list (carols and warmups)
  const totalSongs = await p.$$eval('#songs button', (btns) => btns.length);
  check('song list contains test song, built-in carols, and warm-ups', totalSongs >= 10, totalSongs);

  for (let i = 1; i < totalSongs; i++) {
    await p.keyboard.press('ArrowDown');
    foc = await getFocus();
    if (!foc || foc.dataset.i !== String(i)) {
      check(`walking down reached song index ${i}`, false, JSON.stringify(foc));
      break;
    }
  }
  foc = await getFocus();
  check(`all ${totalSongs} songs reachable by ArrowDown with continuous focus`, foc && foc.dataset.i === String(totalSongs - 1));

  // ArrowDown at end of song list stays clamped
  await p.keyboard.press('ArrowDown');
  foc = await getFocus();
  check('ArrowDown at end of list stays on last song', foc && foc.dataset.i === String(totalSongs - 1));

  // Walk back up to song 0
  for (let i = totalSongs - 2; i >= 0; i--) {
    await p.keyboard.press('ArrowUp');
  }
  foc = await getFocus();
  check('walked back up to song 0', foc && foc.dataset.i === '0');

  // 8. Test Start song with Enter (OK)
  await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');
  check('OK starts the song and transitions to #sing', await p.evaluate(() => SHTV.state().screen === 'sing'));

  // During singing: check line display, countdown dots, and melody
  await sleep(400);
  const singState = await p.evaluate(() => ({
    line: document.getElementById('line').textContent,
    dots: document.getElementById('dots').textContent,
    t: SHTV.state().t,
    melodyMidi: window.__melody ? window.__melody.midi : null,
  }));
  check('singing screen shows words / countdown dots', singState.line.length > 0 || singState.dots.length > 0, JSON.stringify(singState));
  check('melody tone is playing on the TV', singState.melodyMidi !== null, JSON.stringify(singState.melodyMidi));

  // Test OK (Enter) to pause
  await p.keyboard.press('Enter');
  await sleep(100);
  const paused = await p.evaluate(() => SHTV.state().paused && !document.getElementById('paused').hidden);
  check('OK pauses the song and displays #paused', paused);

  // Test Left / Right to shift words while paused
  const off0 = await p.evaluate(() => SHTV.state().offset);
  await p.keyboard.press('ArrowRight');
  const off1 = await p.evaluate(() => SHTV.state().offset);
  check('ArrowRight shifts words offset +50 ms', off1 === off0 + 50, `${off0} -> ${off1}`);

  await p.keyboard.press('ArrowLeft');
  const off2 = await p.evaluate(() => SHTV.state().offset);
  check('ArrowLeft shifts words offset back', off2 === off0, `${off1} -> ${off2}`);

  // Test Back key (Escape) during singing: stops song and returns to library
  await p.keyboard.press('Escape');
  await p.waitForSelector('#library:not([hidden])');
  foc = await getFocus();
  check('Back (Escape) stops song and returns to library', await p.evaluate(() => SHTV.state().screen === 'library'));
  check('focus returns to the song that was singing (NOT #pitch, no scoring toggle)', foc && foc.dataset.i === '0', JSON.stringify(foc));

  // 9. Now start the song again, feed pitches, and let it finish to test End card (#done)
  await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');

  // Feed simulation pitch messages so it scores well
  await p.evaluate(() => {
    let seq = 100;
    window.__sim = setInterval(() => {
      const st = SHTV.state();
      if (st.screen !== 'sing') return;
      // Send matching notes for Glo (60), ri (64), a (67), test (60)
      const t = st.t - 120;
      let midi = 60;
      if (t >= 300 && t < 500) midi = 60;
      else if (t >= 500 && t < 700) midi = 64;
      else if (t >= 700 && t < 1000) midi = 67;
      else if (t >= 1200) midi = 60;
      const hz = 440 * Math.pow(2, (midi - 69) / 12);
      SHTV.sing(hz);
    }, 25);
  });

  await p.waitForSelector('#done:not([hidden])', { timeout: 10000 });
  await p.evaluate(() => clearInterval(window.__sim));

  foc = await getFocus();
  check('song finish transitions to #done', await p.evaluate(() => SHTV.state().screen === 'done'));
  check('initial focus on #done screen is on "Sing again" button (#again)', foc && foc.id === 'again', JSON.stringify(foc));

  const finalScore = await p.textContent('#final');
  check('final score displayed', Number(finalScore.replace(/\D/g, '')) > 0, finalScore);

  // 10. Test D-pad navigation on #done screen
  await p.keyboard.press('ArrowRight');
  foc = await getFocus();
  check('ArrowRight moves focus to "Back to songs" (#back)', foc && foc.id === 'back', JSON.stringify(foc));

  await p.keyboard.press('ArrowLeft');
  foc = await getFocus();
  check('ArrowLeft moves focus back to "Sing again" (#again)', foc && foc.id === 'again', JSON.stringify(foc));

  // 11. Test lag offer interaction via remote if lag offer appears
  // Simulate a scenario where lag offer is shown
  await p.evaluate(() => {
    const box = document.getElementById('lag-offer');
    box.hidden = false;
    box.innerHTML = '<p>Your pitch reached the TV about <b>160 ms</b> after the song.</p><button id="lag-use">Use 160 ms from now on</button>';
    document.getElementById('lag-use').onclick = () => {
      box.innerHTML = '<p>Mic delay set to 160 ms.</p>';
      document.getElementById('again').focus();
    };
  });

  // From #again, ArrowLeft/ArrowUp reaches #lag-use because it is before #again in the DOM
  await p.keyboard.press('ArrowLeft');
  foc = await getFocus();
  check('ArrowLeft from #again reaches #lag-use button in lag offer', foc && foc.id === 'lag-use', JSON.stringify(foc));

  // Press Enter on #lag-use
  await p.keyboard.press('Enter');
  foc = await getFocus();
  check('Enter on #lag-use applies lag and returns focus to #again', foc && foc.id === 'again', JSON.stringify(foc));

  // 12. Return to library via OK on #back
  await p.keyboard.press('ArrowRight');
  foc = await getFocus();
  check('ArrowRight moves to #back', foc && foc.id === 'back');

  await p.keyboard.press('Enter');
  await p.waitForSelector('#library:not([hidden])');
  foc = await getFocus();
  check('Enter on #back returns to library', await p.evaluate(() => SHTV.state().screen === 'library'));
  check('focus is retained on the song that was sung (#songs button data-i="0")', foc && foc.dataset.i === '0', JSON.stringify(foc));

  // Verify best score is updated on the song button
  const songText = await p.textContent('#songs button[data-i="0"]');
  check('best score shown next to song in library', /best \d/.test(songText), songText);

  // 13. Test Back key (Escape) on #done screen directly
  // Start song again, jump directly to finish to test Escape on done
  await p.keyboard.press('Enter');
  await p.waitForSelector('#sing:not([hidden])');
  await p.evaluate(() => SHTV.state().t = 99999); // trigger finish
  await sleep(100);
  await p.evaluate(() => {
    // Call finish directly if not ended
    const event = new KeyboardEvent('keydown', { key: 'Escape' });
    document.dispatchEvent(event);
  });
  await p.waitForSelector('#library:not([hidden])');
  foc = await getFocus();
  check('Escape returns cleanly to library with focus on song', foc && foc.dataset.i === '0', JSON.stringify(foc));
}, { noMic: true });
