// "Back up my progress": everything this page keeps in the browser about his singing (practice history, range, key and
// timing per song, saved charts, karaoke best scores, calibration, settings) as one JSON file, and back. The Spotify login is never in it.
import { readDays, addDays } from './practice.js';
import { okKaraoke } from './karaoke.js';
const EXACT = ['history', 'daily', 'range', 'mic', 'offset', 'outDelay', 'key_exercises', 'key_ex_adj', 'prefs', 'sp_client_id'];
const PREFIX = ['chart_', 'offset_', 'key_', 'part_'];
export const wanted = (k) => EXACT.includes(k) || (PREFIX.some((p) => k.startsWith(p)) && k.length < 200);
const MAX_HISTORY = 200;

function sessions(text) {
  try { const h = JSON.parse(text || '[]'); return Array.isArray(h) ? h.filter((r) => r && typeof r === 'object' && Number.isFinite(r.pct) && Number.isFinite(r.at)) : []; } catch (_) { return []; }
}
const count = (data) => ({ sessions: sessions(data.history).length, charts: Object.keys(data).filter((k) => k.startsWith('chart_')).length, range: 'range' in data });

export function makeBackup(store, version = '', now = new Date()) {
  const data = {};
  for (let i = 0; i < store.length; i++) { const k = store.key(i); const v = store.getItem(k); if (wanted(k) || okKaraoke(k, v)) data[k] = v; }
  return { text: JSON.stringify({ app: 'singing-helper', format: 1, at: now.toISOString(), version, data }, null, 1), counts: count(data) };
}
export function backupName(now = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `singing-helper-backup-${now.getFullYear()}-${z(now.getMonth() + 1)}-${z(now.getDate())}.json`;
}

// The file's own entries only (anything unknown is left out), or an Error he can read.
export function readBackup(text) {
  let o;
  try { o = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (_) { throw new Error('That file isn’t a Singing Helper backup (it can’t be read).'); }
  if (!o || o.app !== 'singing-helper' || !o.data || typeof o.data !== 'object' || Array.isArray(o.data)) throw new Error('That file isn’t a Singing Helper backup.');
  if (o.format !== 1) throw new Error('That backup was made by a newer version. Update the app, then restore it.');
  const data = {};
  for (const [k, v] of Object.entries(o.data)) if (typeof v === 'string' && (wanted(k) || okKaraoke(k, v))) data[k] = v;
  if ('history' in data) data.history = JSON.stringify(sessions(data.history));
  if ('daily' in data) data.daily = JSON.stringify(readDays(data.daily));
  return { data, at: Date.parse(o.at) || 0, counts: count(data) };
}

// Practice sessions and days are added to the ones here (never twice, the newest 200 / 400 kept); everything else in the file replaces
// what's here, and what the file doesn't have stays. All or nothing: a full storage puts everything back as it was.
export function restoreBackup(store, backup) {
  const data = { ...backup.data };
  if ('history' in data) {
    const seen = new Map();
    for (const r of [...sessions(data.history), ...sessions(store.getItem('history'))]) {
      const id = r.session != null ? `${r.session}|${r.run ?? ''}|${r.song}` : `at:${r.at}|${r.song}`, old = seen.get(id); // a run saved again (Y twice) keeps its newest
      if (!old || r.at > old.at) seen.set(id, r);
    }
    data.history = JSON.stringify([...seen.values()].sort((a, b) => a.at - b.at).slice(-MAX_HISTORY));
  }
  if ('daily' in data) data.daily = JSON.stringify(addDays(readDays(store.getItem('daily')), readDays(data.daily))); // practice days too
  for (const k of Object.keys(data)) if (k.startsWith('tv_best_') && okKaraoke(k, store.getItem(k)) && +store.getItem(k) >= +data[k]) delete data[k]; // a best score only goes up
  const before = Object.keys(data).map((k) => [k, store.getItem(k)]);
  try { for (const [k, v] of Object.entries(data)) store.setItem(k, v); } catch (_) {
    for (const [k] of before) store.removeItem(k); // make room first, then the old values fit again
    for (const [k, v] of before) if (v != null) store.setItem(k, v);
    throw new Error('Not enough room in this browser for the backup. Nothing was changed.');
  }
  return { ...backup.counts, total: sessions(data.history ?? store.getItem('history')).length };
}
