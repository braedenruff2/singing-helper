// "Back up my progress": everything this page keeps in the browser about his singing (practice history, range, key and
// timing per song, saved charts, calibration, settings) as one JSON file, and back. The Spotify login is never in it.
const EXACT = ['history', 'routine', 'range', 'mic', 'offset', 'outDelay', 'key_exercises', 'key_ex_adj', 'prefs', 'tv_ip', 'sp_client_id'];
const PREFIX = ['chart_', 'offset_', 'key_', 'part_'];
export const wanted = (k) => EXACT.includes(k) || (PREFIX.some((p) => k.startsWith(p)) && k.length < 200);
const MAX_HISTORY = 200;
const MAX_ROUTINES = 365;

function sessions(text) {
  try { const h = JSON.parse(text || '[]'); return Array.isArray(h) ? h.filter((r) => r && typeof r === 'object' && Number.isFinite(r.pct) && Number.isFinite(r.at)) : []; } catch (_) { return []; }
}
function routineRows(text) {
  try {
    const a = JSON.parse(text || '[]');
    return Array.isArray(a) ? a.filter((r) => r && typeof r === 'object' && typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && Number.isFinite(r.at) && Number.isFinite(r.pct) && r.pct >= 0 && r.pct <= 1)
      .map((r) => (r.totalNotes != null && !(Number.isFinite(r.totalNotes) && r.totalNotes >= 0) ? { ...r, totalNotes: 0 } : r)) : [];
  } catch (_) { return []; }
}
const count = (data) => ({ sessions: sessions(data.history).length, charts: Object.keys(data).filter((k) => k.startsWith('chart_')).length, range: 'range' in data });

export function makeBackup(store, version = '', now = new Date()) {
  const data = {};
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (wanted(k)) data[k] = store.getItem(k); }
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
  if (!o || o.app !== 'singing-helper' || !o.data || typeof o.data !== 'object') throw new Error('That file isn’t a Singing Helper backup.');
  if (o.format !== 1) throw new Error('That backup was made by a newer version. Update the app, then restore it.');
  const data = {};
  for (const [k, v] of Object.entries(o.data)) if (wanted(k) && typeof v === 'string') data[k] = v;
  if ('history' in data) data.history = JSON.stringify(sessions(data.history));
  if ('routine' in data) data.routine = JSON.stringify(routineRows(data.routine));
  return { data, at: Date.parse(o.at) || 0, counts: count(data) };
}

// Practice sessions are added to the ones here (never twice, the newest 200 kept); everything else in the file replaces
// what's here, and what the file doesn't have stays. All or nothing: a full storage puts everything back as it was.
export function restoreBackup(store, backup) {
  const data = { ...backup.data };
  if ('history' in data) {
    const seen = new Map();
    for (const r of [...sessions(data.history), ...sessions(store.getItem('history'))]) {
      const id = `${r.session}|${r.run ?? ''}|${r.song}`, old = seen.get(id); // a run saved again (Y twice) keeps its newest
      if (!old || r.at > old.at) seen.set(id, r);
    }
    data.history = JSON.stringify([...seen.values()].sort((a, b) => a.at - b.at).slice(-MAX_HISTORY));
  }
  if ('routine' in data) {
    const seen = new Map();
    for (const r of [...routineRows(data.routine), ...routineRows(store.getItem('routine'))]) {
      seen.set(`${r.day}|${r.at}`, r);
    }
    data.routine = JSON.stringify([...seen.values()].sort((a, b) => a.at - b.at).slice(-MAX_ROUTINES));
  }
  const before = Object.keys(data).map((k) => [k, store.getItem(k)]);
  try { for (const [k, v] of Object.entries(data)) store.setItem(k, v); } catch (_) {
    for (const [k] of before) store.removeItem(k); // make room first, then the old values fit again
    for (const [k, v] of before) if (v != null) store.setItem(k, v);
    throw new Error('Not enough room in this browser for the backup. Nothing was changed.');
  }
  return { ...backup.counts, total: sessions(data.history ?? store.getItem('history')).length };
}
