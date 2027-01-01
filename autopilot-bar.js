// "Note for autopilot" bar: one shared file, the same in every app. The master copy is in Projects\autopilot-inbox.
//   <script src="autopilot-bar.js" data-app="singing-helper"></script>      (data-screen="..." names the page, optional)
// Notes are kept on this device and sent to the autopilot inbox on the home lab PC when it can be reached. The inbox's
// address and code are typed in by him (the "link code") and kept in this browser only: never put them in a repo.
// It sets --autopilot-bar (its height) on <html>, so a page can leave room; add class "no-autopilot-bar" to <body> to hide it.
(() => {
  'use strict';
  const me = document.currentScript || document.querySelector('script[src*="autopilot-bar.js"]'), APP = (me && me.dataset.app) || 'other', SCREEN = (me && me.dataset.screen) || '';
  const KEY = 'autopilot.notes.' + APP, LINK = 'autopilot.link', DRAFT = 'autopilot.draft.' + APP, MAX = 4000;
  const get = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch (_) { return false; } };
  function load() {
    let s = null; try { s = JSON.parse(get(KEY)); } catch (_) { /* damaged: start again */ }
    s = s && typeof s === 'object' ? s : {};
    return { notes: Array.isArray(s.notes) ? s.notes.filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string') : [], deleted: Array.isArray(s.deleted) ? s.deleted : [], did: Array.isArray(s.did) ? s.did : [], seen: s.seen && typeof s.seen === 'object' ? s.seen : {} };
  }
  const save = (s) => put(KEY, JSON.stringify(s));
  function parseLink(t) {
    try { const u = new URL(String(t).trim()); const code = u.hash.slice(1); const here = ['localhost', '127.0.0.1'].includes(u.hostname); return (u.protocol === 'https:' || (here && u.protocol === 'http:')) && /^[\w-]{20,}$/.test(code) ? { url: u.origin, code } : null; } catch (_) { return null; }
  }
  const link = () => parseLink(get(LINK));
  const unseen = (s) => s.notes.filter((n) => n.reply && s.seen[n.id] !== n.readAt).length;

  const host = document.createElement('div'); host.id = 'autopilot-bar';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host { all: initial; } * { box-sizing: border-box; font: 14px/1.45 system-ui, -apple-system, Segoe UI, sans-serif; } [hidden] { display: none !important; }
    #bar { position: fixed; z-index: 900; left: 0; right: 0; bottom: 0; height: 34px; background: #171a21; border: 0; border-top: 1px solid #2f3645; color: #c3cad8; cursor: pointer; width: 100%; }
    #bar:hover { color: #fff; } b { font-weight: 650; } button:focus-visible, textarea:focus-visible, input:focus-visible { outline: 2px solid #5eead4; outline-offset: -2px; }
    #count { background: #5eead4; color: #062b26; border-radius: 9px; padding: 1px 8px; margin-left: 6px; font-size: 12px; font-weight: 650; }
    dialog { background: #171a21; color: #e8eaf0; border: 1px solid #2f3645; border-radius: 12px; width: min(540px, calc(100% - 24px)); max-height: 86vh; overflow: auto; padding: 16px; } dialog::backdrop { background: rgba(0,0,0,.55); }
    h2 { font-size: 17px; font-weight: 650; margin: 0; } h3 { font-size: 14px; font-weight: 650; margin: 18px 0 6px; } p { margin: 6px 0; } .dim { color: #9aa3b5; font-size: 13px; }
    textarea, input { width: 100%; background: #0b0d11; color: #e8eaf0; border: 1px solid #3a4253; border-radius: 8px; padding: 8px 10px; font-size: 16px; } textarea { min-height: 84px; resize: vertical; margin-top: 10px; }
    dialog button { background: #252b38; color: #e8eaf0; border: 1px solid #3a4253; border-radius: 8px; padding: 7px 12px; cursor: pointer; } button.go { background: #5eead4; color: #062b26; border-color: transparent; font-weight: 650; }
    dialog button.link { background: none; border: 0; padding: 4px 8px 4px 0; color: #9aa3b5; text-decoration: underline; font-size: 13px; } .row { display: flex; gap: 8px; align-items: center; margin-top: 8px; } .row > :first-child { flex: 1; } .row > button:first-child { flex: none; }
    .note { border-top: 1px solid #2f3645; padding: 8px 0; } .note p { white-space: pre-wrap; overflow-wrap: anywhere; } .reply { border-left: 3px solid #5eead4; padding-left: 9px; } ul { margin: 4px 0; padding-left: 20px; } li { margin: 4px 0; }
  </style>
  <button id="bar" type="button">💡 Note for autopilot<span id="count" hidden></span></button>
  <dialog aria-labelledby="h"><div class="row" style="margin-top:0"><h2 id="h">Note for autopilot</h2><button id="close" type="button">Close</button></div>
    <textarea id="text" maxlength="${MAX}" aria-label="Your note" placeholder="An idea, a bug, something to change…"></textarea>
    <div class="row"><button class="go" id="save" type="button">Save note</button><button id="cancel" type="button" hidden>Cancel edit</button></div>
    <p class="dim" id="state" role="status"></p>
    <div id="setup"><p class="dim">To send notes from this device, paste the link code from your home lab PC once:</p><div class="row"><input id="code" type="password" autocomplete="off" aria-label="Link code" placeholder="Link code"><button id="connect" type="button">Connect</button></div></div>
    <div id="list"></div><div id="did"></div><button class="link" id="forget" type="button">Disconnect this device</button></dialog>`;
  const $ = (id) => root.getElementById(id), dlg = root.querySelector('dialog');
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const day = (t) => (isNaN(Date.parse(t)) ? '' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  let editing = null, busy = false, again = false, trouble = '';

  function badge() { const n = unseen(load()), c = $('count'); c.hidden = !n; c.textContent = n + (n === 1 ? ' reply' : ' replies'); }
  function render() {
    const s = load(), on = !!link(), waiting = s.notes.filter((n) => !n.sent).length;
    $('setup').hidden = on; $('forget').hidden = !on;
    $('state').textContent = trouble || (!on ? (waiting ? `${waiting} saved on this device, not sent yet.` : '') : waiting ? `${waiting} saved here. They’ll be sent when your home lab PC can be reached.` : s.notes.length ? 'All sent. Autopilot reads them at the start of its next run.' : '');
    $('save').textContent = editing ? 'Save change' : 'Save note'; $('cancel').hidden = !editing;
    const list = $('list'); list.replaceChildren();
    if (s.notes.length) list.append(el('h3', 'Your notes'));
    for (const n of [...s.notes].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 50)) {
      const d = el('div', null, 'note');
      d.append(el('p', n.text), el('p', [day(n.at), n.screen, !n.sent ? 'not sent yet' : n.readAt ? `read by autopilot ${day(n.readAt)}` : 'waiting for autopilot'].filter(Boolean).join(' · '), 'dim'));
      if (n.reply) d.append(el('p', n.reply, 'reply'));
      const e = el('button', 'Edit', 'link'), x = el('button', 'Delete', 'link'); e.type = x.type = 'button';
      e.onclick = () => { editing = n.id; $('text').value = n.text; render(); $('text').focus(); };
      x.onclick = () => { const t = load(); t.notes = t.notes.filter((o) => o.id !== n.id); t.deleted = [...t.deleted, n.id].slice(-500); delete t.seen[n.id]; save(t); if (editing === n.id) { editing = null; $('text').value = ''; } render(); badge(); sync(); };
      d.append(e, x); list.append(d);
    }
    const did = $('did'); did.replaceChildren();
    if (on) {
      did.append(el('h3', 'What autopilot did last'));
      if (!s.did.length) did.append(el('p', 'Nothing listed for this app yet.', 'dim'));
      for (const w of s.did) { did.append(el('p', String(w.when || ''), 'dim')); const ul = el('ul'); for (const i of (Array.isArray(w.items) ? w.items : []).slice(0, 12)) ul.append(el('li', String(i).replace(/[`*]{1,2}([^`*]+)[`*]{1,2}/g, '$1'))); did.append(ul); }
    }
  }
  async function sync() {
    const l = link(); if (!l) return;
    if (busy) { again = true; return; }
    busy = true; const sent = load(), ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(l.url + '/v1/sync', { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + l.code, 'Content-Type': 'application/json' }, body: JSON.stringify({ app: APP, notes: sent.notes.filter((n) => !n.sent).map(({ id, text, screen, at, editedAt }) => ({ id, text, screen, at, editedAt })), deleted: sent.deleted }) });
      if (r.status === 401) { trouble = 'Your home lab PC didn’t accept this link code. Disconnect, then paste the current one.'; return; }
      if (!r.ok) throw new Error('status ' + r.status);
      const a = await r.json(), now = load(), gone = new Set([...(a.deleted || []), ...now.deleted]), there = new Map((a.notes || []).map((n) => [n.id, n]));
      // what he wrote or changed while this was on its way stays as it is here, and goes with the next one
      const keep = now.notes.filter((n) => !n.sent && !gone.has(n.id) && !(there.has(n.id) && there.get(n.id).text === n.text));
      const kept = new Set(keep.map((n) => n.id));
      now.notes = [...keep, ...[...there.values()].filter((n) => !kept.has(n.id) && !gone.has(n.id)).map((n) => ({ ...n, sent: true }))];
      now.deleted = now.deleted.filter((id) => !(a.deleted || []).includes(id) && there.has(id));
      now.did = Array.isArray(a.did) ? a.did : []; trouble = ''; save(now);
    } catch (_) { trouble = ''; } finally {
      clearTimeout(timer); busy = false; badge(); if (dlg.open) { seen(); render(); }
      if (again) { again = false; sync(); }
    }
  }
  function seen() { const s = load(); let c = false; for (const n of s.notes) if (n.reply && s.seen[n.id] !== n.readAt) { s.seen[n.id] = n.readAt; c = true; } if (c) save(s); badge(); }
  $('bar').onclick = () => { if (!editing) $('text').value = get(DRAFT) || ''; seen(); render(); dlg.showModal(); $('text').focus(); sync(); };
  $('close').onclick = () => dlg.close();
  $('text').oninput = () => { if (!editing) put(DRAFT, $('text').value || null); };
  $('cancel').onclick = () => { editing = null; $('text').value = get(DRAFT) || ''; render(); };
  $('save').onclick = () => {
    const text = $('text').value.trim(); if (!text) { $('text').focus(); return; }
    const s = load(), now = new Date().toISOString(), old = editing && s.notes.find((n) => n.id === editing);
    if (old) { if (old.text !== text) Object.assign(old, { text, editedAt: now, sent: false, readAt: null, reply: '' }); }
    else s.notes.push({ id: 'n' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), text, screen: SCREEN || (location.hash.length < 40 && !/[=&]/.test(location.hash) ? location.hash.slice(1) : ''), at: now, editedAt: null, sent: false });
    if (!save(s)) { $('state').textContent = 'This browser’s storage is full, so the note wasn’t saved. Copy it before you close this.'; return; }
    if (!old) put(DRAFT, null);
    editing = null; $('text').value = get(DRAFT) || ''; render(); sync();
  };
  $('connect').onclick = () => { const t = $('code').value; if (!parseLink(t)) { $('state').textContent = 'That isn’t a link code. Copy the whole line, from https:// to the end.'; return; } put(LINK, t.trim()); $('code').value = ''; render(); $('state').textContent = 'Connecting…'; sync(); };
  $('forget').onclick = () => { put(LINK, null); trouble = ''; render(); };
  // typing here must not press the page's own keyboard shortcuts
  for (const t of ['keydown', 'keyup', 'keypress']) dlg.addEventListener(t, (e) => e.stopPropagation());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  const fit = () => { const off = document.body.classList.contains('no-autopilot-bar'); host.style.display = off ? 'none' : ''; document.documentElement.style.setProperty('--autopilot-bar', off ? '0px' : '34px'); };
  function start() { document.body.append(host); fit(); new MutationObserver(fit).observe(document.body, { attributes: true, attributeFilter: ['class'] }); badge(); sync(); addEventListener('online', sync); document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); }); setInterval(() => { if (!document.hidden) sync(); }, 300000); }
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
