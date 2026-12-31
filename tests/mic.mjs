// mic.js: the moment each pitch was sung (audio clock -> page clock), and how many of them go on to the score.
//   node tests/mic.mjs
import { SungClock, Pace, micIndex } from '../mic.js';
let fails = 0;
const check = (l, ok, d) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}${d !== undefined ? '  (' + JSON.stringify(d) + ')' : ''}`); if (!ok) fails++; };
const run = (clock, pace, list) => { const out = []; for (const [hz, now, at] of list) { const t = clock.place(now, at); if (pace.take(hz, t)) out.push([hz, t]); } return out; };
{
  const s = run(new SungClock(), new Pace(), [[220, 1000, 10], [0, 1005, 10.005], [0, 1030, 10.03], [0, 1110, 10.11]]);
  check('a pitch, then the first silence 5 ms later at once; further silence every 100 ms', s.length === 3 && s[1][0] === 0 && s[1][1] === 1005 && s[2][1] === 1110, s);
}
{ // a 200 ms stall of the page: one pitch on time, then 75 queued ones (2.67 ms of audio apart) handled within 4 ms
  const c = new SungClock(), p = new Pace();
  const b = run(c, p, [[220, 1800, 10.8], ...Array.from({ length: 75 }, (_, i) => [221 + i, 2000 + (i + 1) * 0.05, 10.8 + (i + 1) * 0.00267])]).map((x) => x[1]);
  check('after a stall the queued pitches keep the moments they were sung, ~20 ms apart', b.length >= 9 && b.length <= 12 && b[b.length - 1] - b[0] >= 180 && b.every((x, i) => !i || x - b[i - 1] >= 19.9), b.map(Math.round));
  const n = run(c, p, [[0, 9000, 0.5], [230, 9020, 0.52]]);
  check('a new mic (its clock starts again): stamped now', n.length === 2 && n[0][1] === 9000 && n[1][1] === 9020, n);
}
{ // the audio clock stands still for 300 ms (an output switch): within ~0.1 s the stamps are back on time
  const c = new SungClock(); let t = 0;
  for (let i = 0; i < 100; i++) c.place(20000 + i * 2.67, 30 + i * 0.00267);
  for (let i = 0; i < 200; i++) t = c.place(20567 + i * 2.67, 30.267 + i * 0.00267);
  check('after an audio-clock stall the stamps are back on time', Math.abs(20567 + 199 * 2.67 - t) < 30, t);
}
{ // which mic in the list is the one in use
  const all = [{ deviceId: 'a', groupId: 'g1', label: 'Microphone (Realtek)' }, { deviceId: 'b', groupId: 'g2', label: 'WOW receiver' }, { deviceId: 'c', groupId: 'g3', label: 'WOW receiver' }];
  check('two receivers with one name: told apart by id', micIndex(all, { deviceId: 'c', groupId: 'g3', label: 'WOW receiver' }) === 2);
  check('opened as the default: found by its group', micIndex(all, { deviceId: 'default', groupId: 'g1', label: 'Default - Microphone (Realtek)' }) === 0);
  check('one card with two inputs: the one named', micIndex([{ deviceId: 'x', groupId: 'g1', label: 'Line In (Realtek)' }, ...all], { deviceId: 'default', groupId: 'g1', label: 'Default - Microphone (Realtek)' }) === 1);
  check('no id: by name; unknown: not there', micIndex(all, { label: 'WOW receiver' }) === 1 && micIndex(all, { deviceId: 'z', label: 'Other' }) === -1 && micIndex(all) === -1);
}
check('no audio time given: now', new SungClock().place(5, undefined) === 5);
console.log(fails ? `mic: ${fails} FAILED` : 'mic: passed');
process.exitCode = fails ? 1 : 0;
