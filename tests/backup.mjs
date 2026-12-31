// backup.js: what goes into the file, what is refused, and how a restore merges. node tests/backup.mjs
import { makeBackup, backupName, readBackup, restoreBackup, wanted } from '../backup.js';
let fails = 0;
const check = (l, ok, d) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}${ok || d === undefined ? '' : '  (' + d + ')'}`); if (!ok) fails++; };
class Store { // localStorage with a size limit
  constructor(o = {}, max = Infinity) { this.m = new Map(Object.entries(o)); this.max = max; }
  get length() { return this.m.size; } key(i) { return [...this.m.keys()][i]; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { let n = String(v).length; for (const [a, b] of this.m) if (a !== k) n += b.length; if (n > this.max) throw new Error('QuotaExceededError'); this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); } dump() { return JSON.stringify([...this.m].sort()); }
}
const run = (session, r, at, song = 'A', pct = 0.5) => ({ session, run: r, at, song, pct, notes: 9, bias: 0 });
const old = new Store({ history: JSON.stringify([run(1, 0, 100), run(1, 1, 200)]), range: '{"lo":45,"hi":69}', chart_abc: '#TITLE:x', key_abc: '-3', offset_abc: '120', part_abc: '2', prefs: '{"fold":false}', outDelay: '180',
  sp_refresh: 'SECRET1', sp_access: 'SECRET2', sp_verifier: 'SECRET3', sp_expires: '9', sp_client_id: 'cid', 'tv_best_songs/a.txt': '8123', 'tv_offs_songs/a.txt': '-150', tv_level: '"hard"', tv_best_bad: '"9"', tv_lag: '-5', tv_ip: '192.168.1.50', other: 'z' });
const b = makeBackup(old, '0.1.9', new Date(2026, 11, 26, 9));
check('the Spotify login is never in the file', !/SECRET|sp_expires/.test(b.text) && /cid/.test(b.text));
check('only this page\'s own entries', !/tv_best_bad|tv_lag|tv_ip|"other"/.test(b.text) && !wanted('sp_refresh') && wanted('chart_1'));
check('counts', b.counts.sessions === 2 && b.counts.charts === 1 && b.counts.range === true, JSON.stringify(b.counts));
check('file name', backupName(new Date(2026, 0, 5)) === 'singing-helper-backup-2026-01-05.json', backupName(new Date(2026, 0, 5)));

const fresh = new Store(); const r = restoreBackup(fresh, readBackup(b.text));
check('a new phone gets everything back', ['history', 'range', 'chart_abc', 'key_abc', 'offset_abc', 'part_abc', 'prefs', 'outDelay', 'sp_client_id', 'tv_best_songs/a.txt', 'tv_offs_songs/a.txt', 'tv_level'].every((k) => fresh.getItem(k) === old.getItem(k)) && r.total === 2);
check('restoring twice adds nothing', (restoreBackup(fresh, readBackup(b.text)), JSON.parse(fresh.getItem('history')).length === 2));

const other = new Store({ history: JSON.stringify([run(1, 1, 250, 'A', 0.9), run(7, 0, 150)]), chart_new: '#TITLE:n', key_abc: '5', 'tv_best_songs/a.txt': '9000', tv_best_b: '10' });
restoreBackup(other, readBackup(b.text));
const h = JSON.parse(other.getItem('history'));
check('sessions from both, by date, the newest save of the same run', h.map((x) => x.at).join() === '100,150,250' && h[2].pct === 0.9, JSON.stringify(h));
check('what the file lacks stays, what it has wins', other.getItem('chart_new') === '#TITLE:n' && other.getItem('key_abc') === '-3');
check('karaoke: a better score here stays, other songs keep theirs', other.getItem('tv_best_songs/a.txt') === '9000' && other.getItem('tv_best_b') === '10' && other.getItem('tv_level') === '"hard"');
const many = new Store({ history: JSON.stringify(Array.from({ length: 200 }, (_, i) => run(50, i, 1000 + i))) });
restoreBackup(many, readBackup(b.text));
check('the newest 200 sessions are kept', (() => { const x = JSON.parse(many.getItem('history')); return x.length === 200 && x[0].at === 1000; })());

const big = new Store({ chart_z: 'z'.repeat(300), key_abc: '1' }, 340), was = big.dump();
let msg = ''; try { restoreBackup(big, readBackup(b.text)); } catch (e) { msg = e.message; }
check('no room: nothing changed, and it says so', /Nothing was changed/.test(msg) && big.dump() === was, msg);

const refused = (t) => { try { readBackup(t); return ''; } catch (e) { return e.message; } };
check('other files refused in plain words', /isn’t a Singing Helper backup/.test(refused('#TITLE:x')) && /isn’t/.test(refused('{"a":1}')) && /isn’t/.test(refused('null')) && /isn’t/.test(refused('[]'))
  && /isn’t/.test(refused('{"app":"singing-helper","format":1,"data":[]}')));
check('a newer format asks for an update', /newer version/.test(refused('{"app":"singing-helper","format":2,"data":{}}')));
const odd = readBackup('\uFEFF' + JSON.stringify({ app: 'singing-helper', format: 1, data: { history: '[1,null,{"pct":"x"},{"pct":0.5,"at":5,"song":"s"}]', sp_refresh: 'stolen', key_a: 3, evil: 'x', tv_best_a: '10001', tv_best_b: '-1', tv_best_c: '1.5', tv_offs_a: '99999', tv_level: '"constructor"', tv_pitch: '1', tv_constructor: 'true', tv_melody: '{bad' } }));
check('damaged or foreign entries are dropped', JSON.stringify(odd.data) === JSON.stringify({ history: '[{"pct":0.5,"at":5,"song":"s"}]' }), JSON.stringify(odd.data));
const legStore = new Store({ history: JSON.stringify([{ at: 1000, song: 'Legacy', pct: 0.6, notes: 8 }]) });
const legFile = JSON.stringify({ app: 'singing-helper', format: 1, data: { history: JSON.stringify([{ at: 2000, song: 'Legacy', pct: 0.8, notes: 8 }]) } });
restoreBackup(legStore, readBackup(legFile));
restoreBackup(legStore, readBackup(legFile));
const legH = JSON.parse(legStore.getItem('history'));
check('legacy history entries without session keep distinct dates and stay idempotent', legH.length === 2 && legH.map((x) => x.at).join() === '1000,2000', JSON.stringify(legH));
console.log(fails ? `backup: ${fails} FAILED` : 'backup: passed'); process.exitCode = fails ? 1 : 0;
