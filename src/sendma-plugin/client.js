// MailVault plugin for Sendma – user interface. Sendma loads this module and calls activate(app).
// Shows the MailVault archive inside Sendma: folders in the sidebar, list, reading pane, search,
// reply/forward, put back into a mailbox, archive now, automatic archiving by age.

const VAULT_ICON = '<path d="M4 7h16v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7Z"/><path d="M3 4h18v3H3z"/><circle cx="12" cy="13.5" r="2.5"/><path d="M12 11v-1M12 17v-1"/>';
const RESTORE_ICON = '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>';

let app, ui, st;
let folders = null; // FolderNode of the root
let folderError = '';
let progressToast = null;
const OPEN_KEY = 'sendma.mv.open';
const openNodes = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'));

export function activate(a) {
  app = a;
  ui = a.ui;
  app.registerIcon('vault', VAULT_ICON);
  app.registerIcon('restore', RESTORE_ICON);
  app.addSidebar(renderSidebar);
  app.registerView({ render, navigate, destroy, onKey });
  app.addMessageActions(({ ids }) => [
    { label: 'In MailVault archivieren', icon: 'vault', action: () => archiveSendma(ids, false) },
    { label: 'In MailVault archivieren und vom Server löschen', icon: 'vault', danger: true, action: () => archiveSendma(ids, true) },
  ]);
  app.onEvent((type, data) => {
    if (type === 'changed') { loadFolders(); if (view && view.kind !== 'settings') reloadList(true); }
    if (type === 'progress') showProgress(data);
    if (type === 'done') doneToast(data);
    if (type === 'progressEnd') { progressToast?.close(); progressToast = null; }
  });
  loadFolders();
}

// ---------- Seitenleiste ----------
let sideEl = null;
async function loadFolders() {
  try { folders = await app.call('/folders'); folderError = ''; }
  catch (e) { folders = null; folderError = e.message; }
  if (sideEl) renderSidebar(sideEl);
}

function flatten(node, depth, out) {
  for (const c of node.children || []) {
    out.push({ node: c, depth });
    if (c.children?.length && openNodes.has(c.id)) flatten(c, depth + 1, out);
  }
  return out;
}

function total(n) { return (n.count || 0) + (n.children || []).reduce((s, c) => s + total(c), 0); }

function renderSidebar(el) {
  sideEl = el;
  const { esc, icon } = ui;
  const items = folders ? flatten(folders, 0, []).map(({ node, depth }) => {
    const kids = node.children?.length > 0;
    const n = total(node);
    return `<div class="folder-item mv-folder" data-nav="p:mailvault/folder/${node.id}" data-mvf="${node.id}" style="--depth:${depth}" data-tip-side="${esc(node.name)}">
      ${kids ? `<button class="mv-tog ${openNodes.has(node.id) ? 'open' : ''}" data-mvt="${node.id}" aria-label="Unterordner ein-/ausklappen">${icon('chevDown', 'icon-sm')}</button>` : '<span class="mv-tog-sp"></span>'}
      ${icon('folder')}<span>${esc(node.name)}</span>${n ? `<span class="nav-badge muted">${n > 99999 ? '99999+' : n}</span>` : ''}</div>`;
  }).join('') : `<div class="folder-item muted mv-note"><span>${esc(folderError || 'Wird geladen …')}</span></div>`;
  const html = `<div class="nav-sec" data-sec="p-mailvault">
    <button class="nav-sec-head" data-sec-head="p-mailvault"><span>MailVault-Archiv</span>${icon('chevDown', 'acc-chev icon-sm')}</button>
    <div class="nav-sec-body">
      <a href="#/p/mailvault/search" data-nav="p:mailvault/search" data-tip-side="Archiv durchsuchen" style="--c1:var(--c-archive-1);--c2:var(--c-archive-2)">${icon('search')}<span>Archiv durchsuchen</span></a>
      <div class="mv-tree">${items}</div>
      <a href="#/p/mailvault/settings" data-nav="p:mailvault/settings" data-tip-side="Archivierung einstellen" style="--c1:var(--c-archive-1);--c2:var(--c-archive-2)">${icon('vault')}<span>Archivierung</span></a>
    </div></div>`;
  if (el.dataset.html === html) return;
  const closed = JSON.parse(localStorage.getItem('sendma.closedSec') || '[]').includes('p-mailvault');
  el.innerHTML = html;
  el.dataset.html = html;
  if (closed) { el.querySelector('.nav-sec').classList.add('closed'); el.querySelector('.nav-sec-head').setAttribute('aria-expanded', 'false'); }
  app.highlight();
  if (!el.dataset.bound) {
    el.dataset.bound = '1';
    el.addEventListener('click', (e) => {
      const t = e.target.closest('[data-mvt]');
      if (t) {
        e.stopPropagation();
        const id = Number(t.dataset.mvt);
        if (openNodes.has(id)) openNodes.delete(id); else openNodes.add(id);
        localStorage.setItem(OPEN_KEY, JSON.stringify([...openNodes]));
        renderSidebar(el);
        return;
      }
      const f = e.target.closest('[data-mvf]');
      if (f) app.store.go(`#/p/mailvault/folder/${f.dataset.mvf}`);
    });
  }
}

function findNode(n, id) {
  if (!n) return null;
  if (n.id === id) return n;
  for (const c of n.children || []) { const r = findNode(c, id); if (r) return r; }
  return null;
}

// ---------- Ansichten ----------
let root = null;
let view = null; // { kind: 'folder'|'search'|'settings', folder, q, items, total, sel, checked, offset, loading }

function render(container, r) {
  root = container;
  navigate(r, true);
}

function destroy() { view = null; root = null; }

function navigate(r, fresh = false) {
  const kind = r.path[0] === 'folder' ? 'folder' : r.path[0] === 'settings' ? 'settings' : 'search';
  const folder = kind === 'folder' ? Number(r.path[1]) : null;
  const q = kind === 'search' ? (r.params.get('q') || '') : '';
  if (!fresh && view && view.kind === kind && view.folder === folder && view.q === q) return;
  if (kind === 'settings') { view = { kind }; drawSettings(); return; }
  const sameShell = !fresh && view && view.kind !== 'settings';
  view = { kind, folder, q, items: [], total: 0, sel: null, checked: new Set(), offset: 0, loading: false, req: 0 };
  if (!sameShell) drawShell();
  updateHead();
  reloadList(false);
}

function onKey(e) {
  if (!view || view.kind === 'settings') return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'j' || e.key === 'k') {
    e.preventDefault();
    const i = view.items.findIndex((m) => m.id === view.sel);
    const next = view.items[Math.max(0, Math.min(view.items.length - 1, i + (e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1)))];
    if (next) openMsg(next.id);
  }
  if (e.key === 'r' && view.sel) compose('reply', view.sel);
  if (e.key === 'a' && view.sel) compose('replyAll', view.sel);
  if (e.key === 'f' && view.sel) compose('forward', view.sel);
}

function drawShell() {
  const { icon, $ } = ui;
  const layout = app.store.S.settings.layout === 'bottom' ? 'bottom' : 'columns';
  root.innerHTML = `<div class="mailview mv-view l-${layout}">
    <section class="pane listpane">
      <div class="list-head">
        <div class="list-title"><h2 class="grad" id="mv-title"></h2><span class="cnt" id="mv-count"></span></div>
        <div class="list-tools">
          <label class="mv-search">${icon('search', 'icon-sm')}<input id="mv-q" type="search" placeholder="Im Archiv suchen …" autocomplete="off" spellcheck="false"></label>
          <span class="grow"></span>
          <button class="icon-btn sm" id="mv-selall" data-tip="Alle E-Mails der Liste auswählen">${icon('checkSquare')}</button>
        </div>
      </div>
      <div class="bulkbar" id="mv-bulk" hidden></div>
      <div class="msglist" id="mv-list" tabindex="0"></div>
    </section>
    <div class="splitter"></div>
    <section class="pane readpane" id="mv-reader"></section>
  </div>`;
  const lw = Number(localStorage.getItem('sendma.listW')) || 440;
  root.querySelector('.mailview').style.setProperty('--list-w', `${lw}px`);
  emptyReader();
  const list = $('#mv-list');
  list.addEventListener('click', (e) => {
    const it = e.target.closest('.mi[data-id]'); if (!it) return;
    const id = Number(it.dataset.id);
    if (e.target.closest('.message-actions')) { e.stopPropagation(); rowMenu(id, e.target.closest('.message-actions')); return; }
    if (e.target.closest('[data-check]') || e.ctrlKey || e.metaKey) { toggleCheck(id); return; }
    if (e.shiftKey && view.sel) { rangeCheck(view.sel, id); return; }
    openMsg(id);
  });
  list.addEventListener('contextmenu', (e) => {
    const it = e.target.closest('.mi[data-id]'); if (!it) return;
    e.preventDefault();
    rowMenu(Number(it.dataset.id), { x: e.clientX, y: e.clientY });
  });
  list.addEventListener('scroll', () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 300) loadMore(); });
  const qi = $('#mv-q');
  qi.value = view.q || '';
  qi.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = qi.value.trim();
      app.store.go(q ? `#/p/mailvault/search?q=${encodeURIComponent(q)}` : view.folder ? `#/p/mailvault/folder/${view.folder}` : '#/p/mailvault/search');
    }
    if (e.key === 'Escape') qi.blur();
    e.stopPropagation();
  });
  $('#mv-selall').onclick = () => {
    if (view.checked.size === view.items.length && view.items.length) view.checked.clear();
    else view.items.forEach((m) => view.checked.add(m.id));
    renderList();
  };
  $('#mv-bulk').addEventListener('click', (e) => {
    const b = e.target.closest('[data-b]'); if (!b) return;
    if (b.dataset.b === 'restore') restoreDialog([...view.checked]);
    if (b.dataset.b === 'clear') { view.checked.clear(); renderList(); }
  });
}

function updateHead() {
  const { $ } = ui;
  const t = $('#mv-title'); if (!t) return;
  if (view.kind === 'folder') t.textContent = findNode(folders, view.folder)?.name || 'Archiv';
  else t.textContent = view.q ? 'Suche im Archiv' : 'Archiv durchsuchen';
  const qi = $('#mv-q');
  if (qi && document.activeElement !== qi) qi.value = view.q || '';
  app.highlight();
}

async function reloadList(keep) {
  if (!view || view.kind === 'settings') return;
  const req = ++view.req;
  view.loading = true;
  const limit = keep ? Math.max(80, view.items.length) : 80;
  try {
    const r = await fetchItems(0, limit);
    if (!view || req !== view.req) return;
    view.items = r.items;
    view.total = r.total;
    view.offset = r.items.length;
    if (!keep) view.sel = null;
    renderList();
    if (!keep && view.items.length && view.kind === 'search' && view.q) openMsg(view.items[0].id);
  } catch (e) {
    if (!view || req !== view.req) return;
    showListError(e);
  } finally { if (view && req === view.req) view.loading = false; }
}

function fetchItems(offset, limit) {
  if (view.kind === 'folder') return app.call(`/messages?folder=${view.folder}&offset=${offset}&limit=${limit}`);
  if (!view.q) return Promise.resolve({ items: [], total: 0 });
  return app.call(`/search?q=${encodeURIComponent(view.q)}&offset=${offset}&limit=${limit}`);
}

async function loadMore() {
  if (!view || view.loading || view.items.length >= view.total) return;
  view.loading = true;
  const req = view.req;
  try {
    const r = await fetchItems(view.offset, 80);
    if (!view || req !== view.req) return;
    view.items.push(...r.items);
    view.offset += r.items.length;
    renderList();
  } catch { /* nächster Versuch beim Weiterblättern */ }
  finally { if (view && req === view.req) view.loading = false; }
}

function showListError(e) {
  const { $, esc, icon } = ui;
  const list = $('#mv-list'); if (!list) return;
  list.innerHTML = `<div class="empty"><div class="big">${icon('vault')}</div><h3>Archiv nicht verfügbar</h3><p>${esc(e.message)}</p></div>`;
}

function parseFrom(s) {
  const m = String(s || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  if (m) return { name: m[1].trim(), addr: m[2].trim() };
  return { name: '', addr: String(s || '').trim() };
}

function itemHtml(m, i) {
  const { esc, icon, avatar, fmtDate } = ui;
  const f = parseFrom(m.from);
  const who = f.name || f.addr || 'Unbekannt';
  const cls = `mi ${i % 2 ? 'alt' : ''} ${view.sel === m.id ? 'sel' : ''} ${view.checked.has(m.id) ? 'checked' : ''}`;
  const chip = view.kind === 'search' ? `<div class="meta-chips"><span class="chip">${icon('folder')}${esc(findNode(folders, m.folderId)?.name || '')}</span></div>` : '';
  return `<div class="${cls}" data-id="${m.id}" style="--i:${Math.min(i, 30)}"><div class="av-wrap" data-check>${avatar(f.name, f.addr)}<span class="chk">${icon('check', 'icon-sm')}</span></div>
    <div class="body"><div class="l1"><span class="from">${esc(who)}</span><span class="icons">${m.priority === 1 ? icon('alert', 'pr') : ''}${m.hasAttachments ? icon('paperclip') : ''}</span><time title="${esc(fmtDate(m.date, true))}">${esc(fmtDate(m.date))}</time></div>
      <div class="subj">${esc(m.subject || '(kein Betreff)')}</div>${chip}</div>
    <button class="icon-btn sm message-actions" aria-label="Aktionen" aria-haspopup="menu" data-tip="Weitere Aktionen">${icon('more')}</button></div>`;
}

function renderList() {
  const { $, esc, icon, fmtNum, dayGroup } = ui;
  const list = $('#mv-list'); if (!list || !view) return;
  $('#mv-count').textContent = view.kind === 'search' && !view.q ? '' : `${fmtNum(view.total)} ${view.kind === 'search' ? 'Treffer' : 'E-Mails'}`;
  if (!view.items.length) {
    list.innerHTML = view.kind === 'search' && !view.q
      ? `<div class="empty"><div class="big">${icon('search')}</div><h3>Im Archiv suchen</h3><p>Suchwort oben eingeben und Enter drücken. Gesucht wird in Betreff, Absender, Empfängern, Text und Anhängen.</p></div>`
      : `<div class="empty"><div class="big">${icon('vault')}</div><h3>${view.kind === 'search' ? 'Keine Treffer' : 'Hier ist nichts'}</h3><p>${view.kind === 'search' ? `Für „${esc(view.q)}“ wurde im Archiv nichts gefunden.` : 'Dieser Archivordner enthält keine E-Mails.'}</p></div>`;
    renderBulk();
    return;
  }
  const html = [];
  let last = '';
  view.items.forEach((m, i) => {
    if (view.kind === 'folder') { const g = dayGroup(m.date); if (g !== last) { html.push(`<div class="group-head">${esc(g)}</div>`); last = g; } }
    html.push(itemHtml(m, i));
  });
  if (view.items.length < view.total) html.push('<div class="list-more">Weitere werden geladen …</div>');
  list.innerHTML = html.join('');
  renderBulk();
}

function renderBulk() {
  const { $, icon } = ui;
  const bar = $('#mv-bulk'); if (!bar) return;
  const n = view.checked.size;
  bar.hidden = !n;
  if (n) bar.innerHTML = `<b>${n} ausgewählt</b><button class="btn sm" data-b="restore">${icon('restore')}Zurücklegen …</button><span class="grow"></span><button class="btn sm ghost" data-b="clear">Auswahl aufheben</button>`;
}

function toggleCheck(id) {
  if (view.checked.has(id)) view.checked.delete(id); else view.checked.add(id);
  renderList();
}

function rangeCheck(from, to) {
  const a = view.items.findIndex((m) => m.id === from), b = view.items.findIndex((m) => m.id === to);
  if (a < 0 || b < 0) return;
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) view.checked.add(view.items[i].id);
  renderList();
}

function selectedIds(id) { return view.checked.has(id) ? [...view.checked] : [id]; }

function rowMenu(id, at) {
  const ids = selectedIds(id);
  ui.menu([
    ids.length === 1 && { label: 'Öffnen', icon: 'mailOpen', action: () => openMsg(id) },
    ids.length === 1 && { label: 'Antworten', icon: 'reply', action: () => compose('reply', id) },
    ids.length === 1 && { label: 'Allen antworten', icon: 'replyAll', action: () => compose('replyAll', id) },
    ids.length === 1 && { label: 'Weiterleiten', icon: 'forward', action: () => compose('forward', id) },
    ids.length === 1 && '-',
    { label: ids.length === 1 ? 'Zurücklegen …' : `${ids.length} E-Mails zurücklegen …`, icon: 'restore', action: () => restoreDialog(ids) },
    ids.length === 1 && { label: 'Als Datei speichern (.eml)', icon: 'download', action: () => saveEml(id) },
  ], at);
}

// ---------- Lesebereich ----------
function emptyReader(text = 'Wähle eine E-Mail aus dem Archiv aus.') {
  const { $, esc, icon } = ui;
  const r = $('#mv-reader'); if (!r) return;
  r.innerHTML = `<div class="reader-empty"><div><div class="big mv-big">${icon('vault')}</div><h3>${esc(text)}</h3></div></div>`;
}

let readToken = 0;
async function openMsg(id) {
  const { $, $$, esc, icon, avatar, fmtDate, fmtSize } = ui;
  if (!view) return;
  view.sel = id;
  $$('#mv-list .mi').forEach((el) => el.classList.toggle('sel', Number(el.dataset.id) === id));
  $(`#mv-list .mi[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
  const r = $('#mv-reader'); if (!r) return;
  const token = ++readToken;
  r.innerHTML = `<div class="readpane-inner" style="display:flex;flex-direction:column;height:100%"><div class="reader-top"></div><div class="reader-scroll"><div class="skel" style="height:30px;width:60%;margin-bottom:16px"></div><div class="skel" style="height:280px"></div></div></div>`;
  let m;
  try { m = await app.call(`/messages/${id}`); }
  catch (e) { if (token === readToken) r.querySelector('.reader-scroll').innerHTML = `<div class="empty"><h3>Konnte nicht geladen werden</h3><p>${esc(e.message)}</p></div>`; return; }
  if (token !== readToken) return;
  const f = parseFrom(m.from);
  const atts = (m.attachments || []).filter((a) => !a.inline);
  const origin = m.origins?.[0];
  r.querySelector('.reader-top').innerHTML = `
    <button class="icon-btn" data-a="reply" data-tip="Antworten (R)">${icon('reply')}</button>
    <button class="icon-btn" data-a="replyAll" data-tip="Allen antworten (A)">${icon('replyAll')}</button>
    <button class="icon-btn" data-a="forward" data-tip="Weiterleiten (F)">${icon('forward')}</button><span class="sep"></span>
    <button class="btn sm" data-a="restore" data-tip="Wieder in ein Postfach legen">${icon('restore')}Zurücklegen …</button>
    <span style="flex:1"></span>
    <button class="icon-btn" data-a="save" data-tip="Als Datei speichern (.eml)">${icon('download')}</button>`;
  const sc = r.querySelector('.reader-scroll');
  sc.innerHTML = `<h1 class="reader-subject">${esc(m.subject || '(kein Betreff)')}</h1>
    <div class="reader-chips"><span class="chip acc" style="--acc:var(--accent-1)">${icon('vault')}${esc(m.folderPath || 'Archiv')}</span>
      ${origin ? `<span class="chip" data-tip="Ursprünglicher Ort auf dem Mailserver">${icon('folder')}${esc(origin.mailbox)} · ${esc(origin.account)}</span>` : ''}
      ${m.priority === 1 ? `<span class="chip" style="color:var(--bad)">${icon('alert')}Wichtig</span>` : ''}</div>
    <article class="msgcard" data-id="${m.id}">
      <div class="mc-head"><span class="person-av">${avatar(f.name, f.addr, 'lg')}</span>
        <div class="who"><b>${esc(f.name || f.addr || 'Unbekannt')}</b><span class="addr">${f.name ? esc(f.addr) : ''}</span>
          <div class="to" data-details>an ${esc(m.to || '—')}${m.cc ? `, Cc: ${esc(m.cc)}` : ''} ${icon('chevDown', 'icon-sm')}</div></div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px"><time title="${esc(fmtDate(m.date, true))}">${esc(fmtDate(m.date))}${atts.length ? ' ' + icon('paperclip', 'icon-sm') : ''}</time></div>
      </div>
      <dl class="mc-details" hidden>
        <dt>Von</dt><dd>${esc(m.from || '—')}</dd><dt>An</dt><dd>${esc(m.to || '—')}</dd>
        ${m.cc ? `<dt>Cc</dt><dd>${esc(m.cc)}</dd>` : ''}${m.bcc ? `<dt>Bcc</dt><dd>${esc(m.bcc)}</dd>` : ''}
        <dt>Datum</dt><dd>${esc(fmtDate(m.date, true))}</dd>
        <dt>Archivordner</dt><dd>${esc(m.folderPath || '—')}</dd>
        <dt>Archiviert am</dt><dd>${esc(fmtDate(m.archivedAt, true))}</dd>
        ${(m.origins || []).length ? `<dt>Herkunft</dt><dd>${m.origins.map((o) => `${esc(o.mailbox)} · ${esc(o.account)}${o.present ? '' : ' (dort nicht mehr vorhanden)'}`).join('<br>')}</dd>` : ''}
        <dt>Größe</dt><dd>${fmtSize(m.size)}</dd>
      </dl>
      ${m.html && m.hasRemoteContent ? `<div class="remote-bar">${icon('lock')}<span class="rb-text">Externe Bilder wurden blockiert, damit der Absender nicht sieht, dass die Mail geöffnet wurde.</span><span class="rb-acts"><button class="btn sm" data-a="loadimg">Bilder laden</button></span></div>` : ''}
      <div class="mc-body">${m.html ? '<iframe sandbox="allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" title="Inhalt der E-Mail"></iframe>' : `<div class="plain">${esc(m.text || '').replace(/\n/g, '<br>') || '<span class="muted">(kein Text)</span>'}</div>`}</div>
      ${atts.length ? `<div class="mc-atts">${atts.map((a) => `<div class="att" data-i="${a.index}" title="${esc(a.filename)}">
        <span class="thumb">${/^image\/(png|jpe?g|gif|webp|bmp)/i.test(a.contentType) ? `<img loading="lazy" src="${app.url(`/messages/${m.id}/attachments/${a.index}`)}" alt="">` : esc((a.filename.split('.').pop() || 'DATEI').slice(0, 4).toUpperCase())}</span>
        <span class="meta"><b>${esc(a.filename)}</b><span>${fmtSize(a.size)}</span></span>
        <button class="icon-btn sm" data-att="save" data-tip="In „Downloads“ speichern">${icon('download')}</button>
        <button class="icon-btn sm" data-att="open" data-tip="Mit Standardprogramm öffnen">${icon('external')}</button></div>`).join('')}</div>` : ''}
    </article>`;
  const card = sc.querySelector('.msgcard');
  if (m.html) app.mountMailFrame(card, m.html, false);
  r.onclick = async (e) => {
    const a = e.target.closest('[data-a]');
    const at = e.target.closest('[data-att]');
    if (e.target.closest('[data-details]')) { card.querySelector('.mc-details').hidden = !card.querySelector('.mc-details').hidden; return; }
    if (at) {
      const i = Number(at.closest('[data-i]').dataset.i);
      try {
        const res = await app.call(`/messages/${m.id}/attachments/${i}/${at.dataset.att}`, { body: {} });
        ui.toast(at.dataset.att === 'save' ? 'In „Downloads“ gespeichert' : 'Wird geöffnet', { type: 'ok', sub: res.path, ms: 3500 });
      } catch (err) { ui.errToast(err); }
      return;
    }
    if (!a) return;
    if (a.dataset.a === 'loadimg') { a.closest('.remote-bar').remove(); app.mountMailFrame(card, m.html, true); }
    if (['reply', 'replyAll', 'forward'].includes(a.dataset.a)) compose(a.dataset.a, m.id);
    if (a.dataset.a === 'restore') restoreDialog([m.id]);
    if (a.dataset.a === 'save') saveEml(m.id);
  };
}

async function compose(mode, id) {
  try {
    const message = await app.call(`/messages/${id}/compose${mode === 'forward' ? '?mode=forward' : ''}`);
    app.openCompose({ mode, message });
  } catch (e) { ui.errToast(e); }
}

async function saveEml(id) {
  try { const r = await app.call(`/messages/${id}/save`, { body: {} }); ui.toast('In „Downloads“ gespeichert', { type: 'ok', sub: r.path, ms: 3500 }); }
  catch (e) { ui.errToast(e); }
}

// ---------- Zurücklegen ----------
async function restoreDialog(ids) {
  const { esc, icon } = ui;
  const { S, folderName } = app.store;
  if (!S.accounts.length) { ui.toast('In Sendma ist noch kein E-Mail-Konto eingerichtet.', { type: 'err' }); return; }
  let info;
  try { info = await app.call('/restore/info', { body: { ids } }); } catch (e) { ui.errToast(e); return; }
  const known = info.filter((x) => x.original);
  const missing = info.length - known.length;
  const first = known[0]?.original;
  const sameOrig = known.length && known.every((x) => x.original.folderId === first.folderId);
  const origLabel = !known.length ? 'Für diese E-Mail ist kein ursprünglicher Ort bekannt.'
    : sameOrig ? `${first.mailbox} · ${first.account}` : `jeweils dorthin, woher die E-Mail stammt`;
  const accOpts = S.accounts.map((a) => `<option value="${a.id}">${esc(a.name || a.email)}</option>`).join('');
  const m = ui.modal(`<h2>${ids.length === 1 ? 'E-Mail zurücklegen' : `${ids.length} E-Mails zurücklegen`}</h2>
    <p class="sub">Die E-Mail${ids.length === 1 ? ' wird' : 's werden'} aus dem Archiv wieder in ein Postfach gelegt. Im Archiv ${ids.length === 1 ? 'bleibt sie' : 'bleiben sie'} erhalten.</p>
    <div class="form mv-restore" style="margin-top:14px">
      <label class="mv-opt"><input type="radio" name="mvt" value="original" ${known.length ? 'checked' : 'disabled'}><span><b>An den ursprünglichen Ort</b><small>${esc(origLabel)}</small></span></label>
      <label class="mv-opt"><input type="radio" name="mvt" value="folder" ${known.length ? '' : 'checked'}><span><b>In einen Ordner meiner Wahl</b></span></label>
      <div class="mv-pick"><select class="input" data-acc>${accOpts}</select><select class="input" data-fold></select></div>
      ${known.length && missing ? `<p class="muted small">${missing} der E-Mails haben keinen bekannten Ort. Sie kommen in den gewählten Ordner.</p>` : ''}
    </div>
    <div class="actions"><button class="btn" data-close>Abbrechen</button><button class="btn primary" data-ok>${icon('restore')}Zurücklegen</button></div>`);
  const accSel = m.el.querySelector('[data-acc]');
  const foldSel = m.el.querySelector('[data-fold]');
  const fillFolders = () => {
    const list = app.store.foldersOf(accSel.value).filter((f) => !f.noselect).sort((a, b) => (a.special === 'inbox' ? -1 : b.special === 'inbox' ? 1 : a.path.localeCompare(b.path, 'de')));
    foldSel.innerHTML = list.map((f) => `<option value="${f.id}">${esc(f.special ? folderName(f) : f.path)}</option>`).join('');
  };
  if (first) accSel.value = String(first.accountId);
  fillFolders();
  if (first) foldSel.value = String(first.folderId);
  accSel.onchange = fillFolders;
  m.el.querySelector('[data-ok]').onclick = async () => {
    const mode = m.el.querySelector('input[name="mvt"]:checked')?.value || 'folder';
    const folderId = Number(foldSel.value) || null;
    if ((mode === 'folder' || missing) && !folderId) { ui.toast('Bitte einen Ordner wählen', { type: 'err' }); return; }
    m.close();
    try {
      const r = await app.call('/restore', { body: { ids, mode, folderId } });
      if (r.failed.length) ui.toast(`${r.restored} zurückgelegt, ${r.failed.length} fehlgeschlagen`, { type: 'err', sub: r.failed[0].error, ms: 9000 });
      else ui.toast(r.restored === 1 ? 'E-Mail zurückgelegt' : `${r.restored} E-Mails zurückgelegt`, { type: 'ok', icon: 'restore' });
      if (view) { view.checked.clear(); renderList(); }
    } catch (e) { ui.errToast(e); }
  };
}

// ---------- Archivieren aus Sendma ----------
async function archiveSendma(ids, del) {
  if (del && !(await ui.confirmBox(ids.length === 1 ? 'Archivieren und vom Server löschen?' : `${ids.length} E-Mails archivieren und vom Server löschen?`,
    'Die E-Mails werden in MailVault archiviert und danach auf dem Mailserver gelöscht. Gelöscht wird nur, was nachweislich im Archiv liegt.', { ok: 'Archivieren und löschen', danger: true }))) return;
  try {
    await app.call('/archive', { body: { ids, delete: del } });
    progressToast?.close();
    progressToast = ui.toast(ids.length === 1 ? 'E-Mail wird in MailVault archiviert …' : `${ids.length} E-Mails werden in MailVault archiviert …`, { icon: 'vault', ms: 0 });
  } catch (e) { ui.errToast(e); }
}

function showProgress(d) {
  if (!d) return;
  const text = d.total > 1 ? `${d.label}: ${d.done} von ${d.total}` : `${d.label} …`;
  if (!progressToast || !progressToast.el.isConnected) progressToast = ui.toast(text, { icon: 'vault', ms: 0 });
  else progressToast.set(text);
}

function doneToast(d) {
  progressToast?.close();
  progressToast = null;
  ui.toast(d.label || 'MailVault', { type: d.failed ? 'err' : 'ok', icon: 'vault', sub: d.text || '', ms: d.failed ? 9000 : 4500 });
  if (view?.kind === 'settings') drawSettings();
}

// ---------- Einstellungen der Archivierung ----------
async function drawSettings() {
  const { esc, icon, fmtNum, fmtSize, fmtDate } = ui;
  if (!root) return;
  root.innerHTML = `<div class="scroll-page"><div class="page"><div class="page-head"><div><h1 class="grad">MailVault-Archiv</h1><p>Archivieren und Zurücklegen direkt aus Sendma</p></div></div><div id="mv-set"><div class="skel" style="height:120px"></div></div></div></div>`;
  let status, cfg;
  try { [status, cfg] = await Promise.all([app.call('/status'), app.call('/settings')]); }
  catch (e) { root.querySelector('#mv-set').innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
  if (!view || view.kind !== 'settings') return;
  const rule = (id) => cfg.settings.accounts[String(id)] || { enabled: false, olderThanDays: 365, deleteAfterDays: null };
  root.querySelector('#mv-set').innerHTML = `
    <div class="card"><h3>${icon('vault')}Archiv</h3>
      ${status.ready ? `<p>${fmtNum(status.messages)} E-Mails · ${fmtSize(status.bytes)}</p><p class="muted small">Ort: ${esc(status.dataDir || '')}</p>`
        : `<p class="err">${esc(status.error || '')}</p>`}
    </div>
    <div class="card"><h3>${icon('clock')}Automatisch archivieren<button class="btn sm" id="mv-run">${icon('refresh')}Jetzt ausführen</button></h3>
      <p class="muted small">Sendma prüft jede Stunde, ob E-Mails das eingestellte Alter erreicht haben, und legt sie in MailVault ab. Papierkorb, Spam und Entwürfe werden nicht archiviert. MailVault muss dafür nicht geöffnet sein.</p>
      ${cfg.accounts.length ? cfg.accounts.map((a) => { const r = rule(a.id); return `<div class="mv-rule" data-acc="${a.id}">
        <div class="set-row"><div class="lbl"><b>${esc(a.email)}</b><span>E-Mails dieses Kontos automatisch archivieren</span></div><label class="toggle"><input type="checkbox" data-k="enabled" ${r.enabled ? 'checked' : ''}><span></span></label></div>
        <div class="mv-rule-body" ${r.enabled ? '' : 'hidden'}>
          <label class="mv-line">Archivieren, wenn älter als <input class="input mv-num" type="number" min="1" max="36500" data-k="olderThanDays" value="${r.olderThanDays}"> Tage</label>
          <label class="mv-line"><input type="checkbox" data-k="delete" ${r.deleteAfterDays !== null ? 'checked' : ''}> Danach auf dem Mailserver löschen, wenn älter als <input class="input mv-num" type="number" min="1" max="36500" data-k="deleteAfterDays" value="${r.deleteAfterDays ?? Math.max(r.olderThanDays, 730)}"> Tage</label>
        </div></div>`; }).join('') : '<p class="muted">In Sendma ist noch kein E-Mail-Konto eingerichtet.</p>'}
      <p class="muted small">${status.running ? `Läuft gerade: ${esc(status.running.label)} (${status.running.done} von ${status.running.total})` : status.lastRun ? `Letzter Lauf: ${esc(fmtDate(status.lastRun, true))} – ${esc(status.lastResult || '')}` : 'Noch nicht gelaufen.'}</p>
    </div>
    <div class="note">${icon('lock', 'icon-sm')} Gelöscht wird nur, was nachweislich im Archiv liegt. E-Mails, die Sie aus dem Archiv zurückgelegt haben, löscht die automatische Archivierung nicht noch einmal.</div>`;
  const save = async () => {
    const accounts = {};
    for (const el of root.querySelectorAll('.mv-rule')) {
      const get = (k) => el.querySelector(`[data-k="${k}"]`);
      accounts[el.dataset.acc] = { enabled: get('enabled').checked, olderThanDays: Number(get('olderThanDays').value) || 365, deleteAfterDays: get('delete').checked ? Number(get('deleteAfterDays').value) || null : null };
      el.querySelector('.mv-rule-body').hidden = !get('enabled').checked;
    }
    try { await app.call('/settings', { method: 'PUT', body: { accounts } }); ui.toast('Gespeichert', { type: 'ok', ms: 1500 }); } catch (e) { ui.errToast(e); }
  };
  root.querySelectorAll('.mv-rule input').forEach((i) => i.addEventListener('change', save));
  root.querySelector('#mv-run').onclick = async () => {
    try { await app.call('/auto/run', { body: {} }); ui.toast('Automatische Archivierung gestartet', { icon: 'vault', ms: 2500 }); } catch (e) { ui.errToast(e); }
  };
}
