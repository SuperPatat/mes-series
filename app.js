'use strict';
/* Mes séries : données dans IndexedDB, catalogue TVmaze.
   Une série = {id, tvdb, mz, name, img, status, upd, eps:[[saison,numéro,diffusion ms|0,titre]], seen:['s-n'], last, dropped, missing} */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const DAY = 864e5, YEAR = 365 * DAY;
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const plural = (n, w) => n + ' ' + w + (n > 1 ? 's' : '');

/* ---------- Stockage ---------- */
let db, shows = new Map(), meta = {};
const openDB = () => new Promise((ok, ko) => {
  const r = indexedDB.open('mes-series', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('shows', {keyPath: 'id'}); r.result.createObjectStore('meta'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
});
const tx = fn => new Promise((ok, ko) => {
  const t = db.transaction(['shows', 'meta'], 'readwrite');
  fn(t.objectStore('shows'), t.objectStore('meta'));
  t.oncomplete = ok; t.onerror = t.onabort = () => ko(t.error);
}).catch(() => toast('Enregistrement impossible : la mémoire du téléphone est peut-être pleine.'));
const all = (store, m) => new Promise((ok, ko) => { const r = db.transaction(store).objectStore(store)[m](); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const save = s => { shows.set(s.id, s); return tx(a => a.put(s)); };
const remove = s => { shows.delete(s.id); return tx(a => a.delete(s.id)); };
const setMeta = (k, v) => { meta[k] = v; return tx((a, b) => b.put(v, k)); };
const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- Où en est-on ? ---------- */
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];
const key = e => e[0] + '-' + e[1];
const parse = k => k.split('-').map(Number);
const aired = e => e[2] > 0 && e[2] <= Date.now();
const lastSeen = s => s.seen.map(parse).sort(cmp).pop();
const code = e => `S${e[0]} E${e[1]}`;

function state(s) {
  const top = lastSeen(s);
  if (s.missing) return {sec: 'missing', top};
  if (!s.eps) return {sec: s.dropped ? 'dropped' : 'pending', top};
  // Le prochain épisode est celui qui suit le plus avancé déjà vu : un trou ancien ne fait pas revenir en arrière.
  const after = s.eps.filter(e => !top || cmp(e, top) > 0);
  const next = after.find(aired), left = after.filter(aired).length;
  const coming = after.find(e => e[2] > Date.now());
  const when = Math.max(s.last || 0, next ? next[2] : 0);
  let sec;
  if (s.dropped) sec = 'dropped';
  else if (next) sec = !top && !s.last ? 'fresh' : when > Date.now() - YEAR ? 'todo' : 'pause';
  else sec = coming || s.status !== 'Ended' ? 'upto' : 'done';
  return {sec, top, next, left, coming, when};
}

/* ---------- Dates ---------- */
function day(ms) {
  const d = new Date(ms), a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(d); b.setHours(0, 0, 0, 0);
  const n = Math.round((b - a) / DAY);
  if (n === 0) return "aujourd'hui";
  if (n === 1) return 'demain';
  if (n > 1 && n < 7) return d.toLocaleDateString('fr-FR', {weekday: 'long'});
  return d.toLocaleDateString('fr-FR', {day: 'numeric', month: 'short', ...(d.getFullYear() !== a.getFullYear() && {year: 'numeric'})});
}

/* ---------- Affichage ---------- */
const letter = s => esc((s.name || '?')[0].toUpperCase());
const pic = (s, big) => { // la grande affiche se rabat sur la petite si elle manque
  const large = big && s.img ? s.img.replace('/medium_portrait/', '/original_untouched/') : s.img;
  return `<span class="pic">${letter(s)}${s.img ? `<img src="${esc(large)}" ${large !== s.img ? `data-small="${esc(s.img)}"` : ''} alt="" ${big ? '' : 'loading="lazy"'}>` : ''}</span>`;
};
function strip(s, st) { // un trait par épisode de la saison en cours
  const at = st.next || st.coming || st.top; if (!at || !s.eps) return '';
  const seen = new Set(s.seen), eps = s.eps.filter(e => e[0] === at[0]);
  return eps.length > 1 ? `<span class="strip" aria-hidden="true">${eps.map(e => `<i class="${e === st.next ? 'n' : seen.has(key(e)) ? 'v' : aired(e) ? '' : 'f'}"></i>`).join('')}</span>` : '';
}
const left = st => st.left > 1 ? plural(st.left, 'épisode') + ' à voir' : 'Un épisode à voir';
const seenBtn = (s, st, text = '') => `<button class="seen" data-a="seen" data-id="${s.id}" aria-label="Marquer ${code(st.next)} de ${esc(s.name)} comme vu">${CHECK}${text}</button>`;
const hero = (s, st) => `<div class="hero" data-show="${esc(s.name)}"><button class="go" data-a="open" data-id="${s.id}">${pic(s, true)}<span class="txt"><span class="name">${esc(s.name)}</span><span class="num">${code(st.next)}</span><span class="sub">${esc(st.next[3])}</span><span class="sub">${left(st)}</span></span></button>${strip(s, st)}${seenBtn(s, st, 'Épisode vu')}</div>`;
function row(s, st) {
  const open = `class="go" data-a="${st.sec === 'missing' ? 'link' : 'open'}" data-id="${s.id}"`;
  if (st.sec === 'todo') return `<div class="row" data-show="${esc(s.name)}"><button ${open}>${pic(s)}<span class="txt"><span class="name">${esc(s.name)}</span><span class="num">${code(st.next)}</span>${strip(s, st)}</span></button>${seenBtn(s, st)}</div>`;
  if (st.sec === 'upto' && st.coming) return `<div class="row date"><button ${open}><span class="when">${day(st.coming[2])}</span><span class="txt"><span class="name">${esc(s.name)}</span><span class="sub">${code(st.coming)}</span></span>${pic(s)}</button></div>`;
  const sub = st.sec === 'pause' ? 'Prochain : ' + code(st.next) : st.top ? 'Vu jusqu\'à ' + code(st.top) : 'Pas commencée';
  return `<div class="row small"><button ${open}>${pic(s)}<span class="txt"><span class="name">${esc(s.name)}</span><span class="sub">${sub}</span></span></button></div>`;
}
const tile = (s, st) => `<button class="tile" data-a="open" data-id="${s.id}">${pic(s)}<span class="name">${esc(s.name)}</span>${st.sec === 'pause' ? `<span class="sub">${code(st.next)}</span>` : ''}</button>`;
const unfolded = new Set();
const fold = (id, title, list, hint = '') => list.length ? `<details data-fold="${id}" ${unfolded.has(id) ? 'open' : ''}><summary><h2>${title}</h2><span class="count">${list.length}</span></summary>${hint && `<p class="sub">${hint}</p>`}${unfolded.has(id) ? `<div class="wall">${list.map(x => tile(...x)).join('')}</div>` : ''}</details>` : '';

let query = '', results = null, linking = null, touching = false, dirty = false;
function render() {
  if (touching) { dirty = true; return; }
  dirty = false;
  if (query || linking) return renderSearch();
  const g = {todo: [], upto: [], pause: [], fresh: [], done: [], dropped: [], missing: [], pending: []};
  for (const s of shows.values()) { const st = state(s); g[st.sec].push([s, st]); }
  const byName = (a, b) => a[0].name.localeCompare(b[0].name, 'fr');
  g.todo.sort((a, b) => b[1].when - a[1].when);
  g.pause.sort((a, b) => (b[0].last || 0) - (a[0].last || 0));
  g.upto.sort((a, b) => (a[1].coming?.[2] ?? 9e15) - (b[1].coming?.[2] ?? 9e15) || byName(a, b));
  for (const k of ['fresh', 'done', 'dropped', 'missing']) g[k].sort(byName);
  if (!shows.size) {
    $('#main').innerHTML = `<div class="empty"><h2>Reprends où tu en étais</h2><p>Importe le ZIP de TV Time pour retrouver tes séries et tes épisodes vus. Ou cherche une série au-dessus pour l'ajouter.</p><div class="btns"><button class="btn main" data-a="pick">Importer un fichier</button></div></div>`;
    return;
  }
  const soon = g.upto.filter(x => x[1].coming), idle = g.upto.filter(x => !x[1].coming);
  const total = shows.size, wait = [...shows.values()].filter(s => !s.eps && !s.missing).length;
  const old = Date.now() - (meta.backup || meta.start || Date.now()) > 30 * DAY;
  $('#main').innerHTML =
    (wait ? `<div class="note" role="status"><p>${offline ? 'Pas de connexion : la récupération des épisodes reprendra au retour du réseau.' : `Récupération des épisodes : ${total - wait} séries sur ${total}. Garde l'appli ouverte, elle reprendra là où elle en est si tu la fermes.`}</p><div class="bar"><i style="width:${(total - wait) / total * 100}%"></i></div></div>` : '') +
    (old ? `<div class="note"><p>Ta dernière sauvegarde a plus d'un mois.</p><div class="btns"><button class="btn main" data-a="backup">Sauvegarder</button><button class="btn" data-a="later">Plus tard</button></div></div>` : '') +
    `<section><h2>À voir</h2>${g.todo.map((x, i) => (i ? row : hero)(...x)).join('') || `<p class="sub">${wait ? 'Tes séries en cours arrivent.' : 'Rien en attente, tu es à jour.'}</p>`}</section>` +
    (g.missing.length ? `<section><h2>À associer</h2><p class="sub">TVmaze ne les a pas reconnues. Touche une série pour la retrouver.</p>${g.missing.map(x => row(...x)).join('')}</section>` : '') +
    (soon.length ? `<section><h2>Bientôt</h2>${soon.map(x => row(...x)).join('')}</section>` : '') +
    '<section>' + fold('idle', 'À jour', idle, 'Aucune date annoncée pour la suite.') + fold('pause', 'En pause', g.pause, 'Rien vu depuis un an. Coche un épisode pour reprendre.') + fold('fresh', 'Pas commencées', g.fresh) + fold('done', 'Terminées', g.done) + fold('dropped', 'Abandonnées', g.dropped) + '</section>' +
    '<footer>Données des séries : <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a>, licence CC BY-SA.</footer>';
}

function renderSearch() {
  const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const mine = linking ? [] : [...shows.values()].filter(s => plain(s.name).includes(plain(query))).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const have = new Set([...shows.values()].map(s => s.mz));
  const found = (results || []).filter(r => linking || !have.has(r.id));
  $('#main').innerHTML =
    (linking ? `<div class="note"><p>Choisis la bonne fiche pour <b>${esc(linking.name)}</b>. Tes épisodes vus seront repris.</p><div class="btns"><button class="btn" data-a="clear">Annuler</button><button class="btn" data-a="delete" data-id="${linking.id}">Retirer cette série</button></div></div>` : '') +
    (mine.length ? `<section><h2>Dans ta liste</h2>${mine.map(s => row(s, state(s))).join('')}</section>` : '') +
    `<section><h2>${linking ? 'Résultats' : 'À ajouter'}</h2>` +
    (results === null ? '<p class="sub">Recherche…</p>' : results === false ? '<p class="sub">Recherche impossible sans connexion. Vérifie ton réseau, puis réessaie.</p>'
      : found.map(r => `<div class="row small"><button class="go" data-a="add" data-mz="${+r.id}">${pic({name: r.name, img: r.image?.medium})}<span class="txt"><span class="name">${esc(r.name)}</span><span class="sub">${esc([(r.premiered || '').slice(0, 4), r.network?.name || r.webChannel?.name].filter(Boolean).join(', '))}</span></span></button></div>`).join('')
        || '<p class="sub">Aucune autre série trouvée. Essaie le titre original.</p>') + '</section>';
}

/* ---------- Fiche d'une série ---------- */
let current = null, openSeason = new Set();
function showDetail(s, fresh) {
  current = s.id; openSeason = new Set();
  const st = state(s), e = st.next || st.coming || st.top;
  if (e) openSeason.add(e[0]);
  renderDetail(fresh);
  if (!$('#dlg').open) $('#dlg').showModal();
  $('#dlg').scrollTop = 0;
}
function renderDetail() {
  const s = shows.get(current); if (!s) return;
  const st = state(s), seen = new Set(s.seen), seasons = new Map();
  for (const e of s.eps || []) seasons.set(e[0], [...(seasons.get(e[0]) || []), e]);
  const big = st.next || st.coming;
  const line = !s.eps ? 'Épisodes en cours de récupération.' : st.next ? left(st) : st.coming ? `À jour. Sortie : ${day(st.coming[2])}` : s.status === 'Ended' ? 'Série terminée, tout est vu.' : 'À jour, pas de date annoncée.';
  const y = $('#dlg').scrollTop;
  $('#sheet').innerHTML = `<div class="dh"><div class="wrap"><button class="icon" data-a="close" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h2>${esc(s.name)}</h2></div></div><div class="wrap db">
  <div class="now">${pic(s, true)}<div class="txt">${big ? `<span class="sub">${st.next ? 'Prochain épisode' : 'Prochaine sortie'}</span><span class="num">${code(big)}</span>` : ''}<p>${line}</p></div></div>${strip(s, st)}
  ${!s.seen.length && s.eps ? '<div class="note"><p>Déjà commencée ? Touche « Jusqu\'ici » sur le dernier épisode vu.</p></div>' : ''}` +
  [...seasons].map(([n, eps]) => {
    const v = eps.filter(e => seen.has(key(e))).length;
    return `<details data-season="${n}" ${openSeason.has(n) ? 'open' : ''}><summary><h2>Saison ${n}</h2><span class="count">${v} sur ${eps.length}</span></summary>${openSeason.has(n) ? eps.map(e => {
      const on = seen.has(key(e)), ok = aired(e) || on;
      return `<div class="ep${e === st.next ? ' next' : ''}"><button class="tick" data-a="tick" data-k="${key(e)}" aria-pressed="${on}" ${ok ? '' : 'disabled'}><span class="box">${CHECK}</span><span class="en">${e[1]}</span><span class="txt">${esc(e[3])}${ok ? '' : `<span class="sub">${e[2] ? day(e[2]) : 'date inconnue'}</span>`}</span></button>${ok && !on ? `<button class="upto" data-a="upto" data-k="${key(e)}">Jusqu'ici</button>` : ''}</div>`;
    }).join('') : ''}</details>`;
  }).join('') +
  `<div class="btns"><button class="btn" data-a="drop">${s.dropped ? 'Reprendre la série' : 'Abandonner la série'}</button><button class="btn" data-a="delete" data-id="${s.id}">Supprimer</button></div></div>`;
  $('#dlg').scrollTop = y;
}
function settings() {
  current = null;
  $('#sheet').innerHTML = `<div class="dh"><div class="wrap"><button class="icon" data-a="close" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h2>Réglages</h2></div></div><div class="wrap db">
  <section><h2>Sauvegarde</h2><p>${plural(shows.size, 'série')} dans ce téléphone. Garde une copie dans tes fichiers : c'est elle qui te permettra de tout retrouver si tu changes de téléphone ou supprimes l'appli.</p><p class="sub">${meta.backup ? 'Dernière sauvegarde : ' + day(meta.backup) : 'Aucune sauvegarde pour l\'instant'}</p><div class="btns"><button class="btn main" data-a="backup">Sauvegarder</button></div></section>
  <section><h2>Importer</h2><p>Le ZIP de TV Time ou une sauvegarde de cette appli. Ce que tu as déjà coché est conservé.</p><div class="btns"><button class="btn" data-a="pick">Choisir un fichier</button></div></section></div>`;
  $('#dlg').showModal();
}

/* ---------- Actions, toutes annulables ---------- */
let undo = null, timer;
function toast(text, back) {
  const t = $('#toast'); undo = back || null;
  t.firstElementChild.textContent = text; t.lastElementChild.hidden = !back;
  if (t.matches(':popover-open')) t.hidePopover();
  // Une fiche ouverte rend inerte tout ce qui est en dehors d'elle : le message doit être dedans.
  ($('#dlg').open ? $('#dlg') : document.body).append(t);
  t.showPopover();
  clearTimeout(timer); timer = setTimeout(() => t.matches(':popover-open') && t.hidePopover(), back ? 7000 : 5000);
}
const refresh = () => { render(); if (current && $('#dlg').open) renderDetail(); };
function change(s, fn, text) {
  const before = structuredClone(s);
  fn(s); save(s); refresh();
  toast(text, () => { save(Object.assign(shows.get(before.id) || before, {seen: before.seen, last: before.last, dropped: before.dropped})); refresh(); });
}
function mark(s, list, text) {
  change(s, x => { x.seen = [...new Set([...x.seen, ...list.map(key)])]; x.last = Date.now(); x.dropped = false; }, text);
}
const actions = {
  open: b => { const s = shows.get(b.dataset.id); showDetail(s); if (!s.eps) pump(); },
  seen: b => { const s = shows.get(b.dataset.id), n = state(s).next; if (n) mark(s, [n], `${s.name} : ${code(n)} vu`); },
  tick: b => {
    const s = shows.get(current), e = s.eps.find(x => key(x) === b.dataset.k);
    if (s.seen.includes(b.dataset.k)) change(s, x => { x.seen = x.seen.filter(k => k !== b.dataset.k); }, code(e) + ' décoché');
    else mark(s, [e], code(e) + ' vu');
  },
  upto: b => {
    const s = shows.get(current), e = parse(b.dataset.k);
    mark(s, s.eps.filter(x => cmp(x, e) <= 0 && aired(x)), 'Vu jusqu\'à ' + code(e));
  },
  drop: () => { const s = shows.get(current), d = !s.dropped; change(s, x => { x.dropped = d; if (!d) x.last = Date.now(); }, d ? 'Série abandonnée' : 'Série reprise'); },
  delete: b => {
    const s = shows.get(b.dataset.id); remove(s);
    if ($('#dlg').open) $('#dlg').close();
    linking = null; clearSearch();
    toast(s.name + ' supprimée', () => { save(s); render(); });
  },
  add: async b => {
    const r = results.find(x => x.id === +b.dataset.mz), target = linking;
    const same = [...shows.values()].find(s => s.mz === r.id && s !== target);
    let s = target || {id: newId(), name: r.name, seen: [], last: Date.now()};
    if (target && same) { same.seen = [...new Set([...same.seen, ...target.seen])]; same.last = Math.max(same.last || 0, target.last || 0); await remove(target); s = same; }
    else if (same) s = same;
    fill(s, r); s.missing = false; await save(s);
    start(); linking = null; clearSearch(); showDetail(s, true);
    try { if (!s.eps) { await loadEps(s); showDetail(s, true); render(); } } catch { offline = true; toast('Pas de connexion : les épisodes arriveront au retour du réseau.'); }
  },
  link: b => { linking = shows.get(b.dataset.id); $('#q').value = query = linking.name.replace(/\s*\(\d{4}\)$/, ''); results = null; scrollTo(0, 0); render(); search(); },
  clear: () => { linking = null; clearSearch(); },
  settings, close: () => $('#dlg').close(),
  undo: () => { const f = undo; undo = null; $('#toast').hidePopover(); f?.(); },
  pick: () => $('#file').click(),
  later: () => { setMeta('backup', Date.now() - 23 * DAY); render(); },
  backup
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) actions[b.dataset.a](b); });
document.addEventListener('click', e => { // sections repliées, remplies seulement à l'ouverture
  const sum = e.target.closest('summary'); if (!sum) return;
  e.preventDefault(); const d = sum.parentElement;
  const [set, k] = d.dataset.fold ? [unfolded, d.dataset.fold] : [openSeason, +d.dataset.season];
  set.has(k) ? set.delete(k) : set.add(k);
  d.dataset.fold ? render() : renderDetail();
});
document.addEventListener('error', e => { const i = e.target; if (i.tagName !== 'IMG') return; if (i.dataset.small) { i.src = i.dataset.small; delete i.dataset.small; } else i.remove(); }, true);
document.addEventListener('pointerdown', () => { touching = true; }, true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => setTimeout(() => { touching = false; if (dirty) render(); }, 60), true);
$('#dlg').addEventListener('close', () => {
  const t = $('#toast'), on = t.matches(':popover-open');
  if (t.parentElement !== document.body) { document.body.append(t); if (on) t.showPopover(); }
  current = null; render();
});

/* ---------- Recherche ---------- */
let typing;
function clearSearch() { query = ''; results = null; $('#q').value = ''; $('#clear').hidden = true; render(); }
$('#q').addEventListener('input', e => {
  query = e.target.value.trim(); $('#clear').hidden = !e.target.value; results = null; render();
  clearTimeout(typing); if (query) typing = setTimeout(search, 400);
});
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
async function search() {
  const q = query;
  let r; try { r = (await api('/search/shows?q=' + encodeURIComponent(q), true) || []).map(x => x.show); } catch { r = false; }
  if (q === query) { results = r; $('#clear').hidden = false; render(); }
}

/* ---------- TVmaze : 20 appels par 10 s au maximum ---------- */
let offline = false, slot = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(path, urgent) {
  for (let n = 0; ; n++) {
    const wait = Math.max(0, slot - Date.now());
    slot = Math.max(slot, Date.now()) + (path.startsWith('/lookup') ? 1100 : 550);
    if (!urgent) await sleep(wait);
    const r = await fetch('https://api.tvmaze.com' + path);
    if (r.status === 404) return null;
    if (r.ok) { offline = false; return r.json(); }
    if (n > 5) throw Error('TVmaze ' + r.status);
    await sleep(r.status === 429 ? 5000 : 2000 * (n + 1));
  }
}
function fill(s, r) { s.mz = r.id; s.img = r.image?.medium?.replace(/^http:/, 'https:') || ''; s.status = r.status; s.upd = r.updated; s.name ||= r.name; }
async function loadEps(s) {
  const list = await api(`/shows/${s.mz}/episodes`);
  if (!list) { s.missing = true; s.mz = null; await save(s); return; }
  s.eps = list.filter(e => e.season > 0 && e.number).map(e => [e.season, e.number, Date.parse(e.airstamp || e.airdate || '') || 0, e.name || '']).sort(cmp);
  s.stale = false;
  await save(s);
}
let pumping = false;
async function pump() { // complète les séries en attente, les plus récentes d'abord
  if (pumping) return; pumping = true;
  try {
    for (;;) {
      const s = [...shows.values()].filter(x => !x.missing && (!x.eps || x.stale)).sort((a, b) => (b.last || 0) - (a.last || 0))[0];
      if (!s) break;
      if (!s.mz || s.stale) {
        const r = s.mz ? await api('/shows/' + s.mz) : s.tvdb ? await api('/lookup/shows?thetvdb=' + encodeURIComponent(s.tvdb)) : null;
        if (!shows.has(s.id)) continue;
        if (!r) { s.missing = true; s.stale = false; await save(s); render(); continue; }
        fill(s, r);
      }
      await loadEps(s);
      if (!shows.has(s.id)) { await remove(s); continue; }
      refresh();
    }
  } catch { offline = true; }
  pumping = false; render();
}
async function update() { // au plus toutes les 6 h : ne recharge que les séries modifiées sur TVmaze
  await pump();
  const age = Date.now() - (meta.checked || 0);
  if (!shows.size || age < DAY / 4) return;
  try {
    const u = age < 27 * DAY ? await api('/updates/shows?since=' + (age < DAY * .9 ? 'day' : age < 6 * DAY ? 'week' : 'month')) : await api('/updates/shows');
    for (const s of shows.values()) if (s.mz && u?.[s.mz] > (s.upd || 0)) { s.stale = true; await save(s); }
    await setMeta('checked', Date.now()); await pump();
  } catch { offline = true; }
}
addEventListener('online', () => { offline = false; update(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); update(); } });

/* ---------- Import et sauvegarde ---------- */
async function unzip(buf, name) {
  const v = new DataView(buf), dec = new TextDecoder();
  let i = buf.byteLength - 22; while (i >= 0 && v.getUint32(i, true) !== 0x06054b50) i--;
  if (i < 0) throw Error('zip');
  let p = v.getUint32(i + 16, true);
  for (let n = v.getUint16(i + 10, true); n--;) {
    const nl = v.getUint16(p + 28, true), file = dec.decode(new Uint8Array(buf, p + 46, nl));
    if (file.split('/').pop() === name) {
      const size = v.getUint32(p + 20, true), o = v.getUint32(p + 42, true), start = o + 30 + v.getUint16(o + 26, true) + v.getUint16(o + 28, true);
      const data = new Blob([new Uint8Array(buf, start, size)]);
      return v.getUint16(p + 10, true) ? new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : data.text();
    }
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw Error('absent');
}
function csv(t) {
  const out = []; let r = [], c = '', q = false;
  for (let i = t.charCodeAt(0) === 0xfeff ? 1 : 0; i < t.length; i++) {
    const x = t[i];
    if (q) { if (x !== '"') c += x; else if (t[i + 1] === '"') { c += x; i++; } else q = false; }
    else if (x === '"') q = true;
    else if (x === ',') { r.push(c); c = ''; }
    else if (x === '\n') { r.push(c); out.push(r); r = []; c = ''; }
    else if (x !== '\r') c += x;
  }
  if (c || r.length) { r.push(c); out.push(r); }
  const h = out.shift(); return out.map(l => Object.fromEntries(h.map((k, i) => [k, l[i] ?? ''])));
}
function fromTVTime(text) {
  const rows = csv(text), eps = new Map(), names = new Map(), out = [];
  if (!rows.length || !('s_id' in rows[0])) throw Error('format');
  for (const r of rows) if (r.key.startsWith('watch-episode') && r.s_id) {
    if (!eps.has(r.s_id)) eps.set(r.s_id, new Set());
    names.set(r.s_id, r.series_name);
    const s = +(r.s_no || r.season_number), n = +(r.ep_no || r.episode_number);
    if (s > 0 && n > 0) eps.get(r.s_id).add(s + '-' + n);
  }
  const list = rows.filter(r => r.key.startsWith('user-series')), known = new Set(list.map(r => r.s_id));
  for (const r of list) {
    let id = r.s_id;
    // Certaines séries ont changé de numéro chez TV Time : on retrouve leurs épisodes par le titre.
    if (!eps.has(id)) id = [...names].find(([k, n]) => n === r.series_name && !known.has(k))?.[0] || id;
    const seen = [...(eps.get(id) || [])];
    if (r.is_followed !== 'true' && !seen.length) continue;
    const w = /watch_date:([\d.e+]+)/.exec(r.most_recent_ep_watched);
    out.push({id: newId(), tvdb: id, name: r.series_name, seen, last: seen.length && w ? Math.round(+w[1] / 1000) : 0, dropped: r.is_archived === 'true' || r.is_followed !== 'true'});
  }
  return out;
}
const start = () => { if (!meta.start) setMeta('start', Date.now()); navigator.storage?.persist?.(); };
async function merge(list) {
  const by = new Map(); for (const s of shows.values()) { if (s.tvdb) by.set('t' + s.tvdb, s); if (s.mz) by.set('m' + s.mz, s); }
  const put = [];
  for (const n of list) {
    const s = by.get('t' + n.tvdb) || by.get('m' + n.mz);
    if (s) { s.seen = [...new Set([...s.seen, ...n.seen])]; s.last = Math.max(s.last || 0, n.last || 0); put.push(s); }
    else { shows.set(n.id, n); put.push(n); }
  }
  await tx(a => put.forEach(s => a.put(s)));
}
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const buf = await f.arrayBuffer(), head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    let list;
    if (head[0] === 0x50 && head[1] === 0x4b) list = fromTVTime(await unzip(buf, 'tracking-prod-records-v2.csv'));
    else {
      const t = new TextDecoder().decode(buf);
      if (t.trimStart()[0] === '{') {
        const j = JSON.parse(t); if (j.app !== 'mes-series' || !Array.isArray(j.shows)) throw Error('format');
        list = j.shows.map(s => ({id: newId(), tvdb: s.tvdb, mz: s.mz, name: String(s.name), seen: (s.seen || []).filter(k => /^\d+-\d+$/.test(k)), last: +s.last || 0, dropped: !!s.dropped, stale: !!s.mz}));
      } else list = fromTVTime(t);
    }
    await merge(list); start();
    if ($('#dlg').open) $('#dlg').close();
    render(); scrollTo(0, 0);
    toast(`${plural(list.length, 'série')} et ${plural(list.reduce((n, s) => n + s.seen.length, 0), 'épisode')} importés`);
    pump();
  } catch { toast('Fichier non reconnu. Choisis le ZIP de TV Time ou une sauvegarde de cette appli.'); }
  e.target.value = '';
});
async function backup() {
  const data = JSON.stringify({app: 'mes-series', date: new Date().toISOString(), shows: [...shows.values()].map(({tvdb, mz, name, seen, last, dropped}) => ({tvdb, mz, name, seen, last, dropped}))});
  const d = new Date(), f = new File([data], `mes-series-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`, {type: 'application/json'});
  try {
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({files: [f]})) await navigator.share({files: [f]});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }
  } catch (e) { if (e.name !== 'AbortError') toast('Sauvegarde impossible, réessaie.'); return; }
  await setMeta('backup', Date.now()); render(); toast('Sauvegarde créée');
  if ($('#dlg').open && !current) { $('#dlg').close(); settings(); }
}

/* ---------- Démarrage ---------- */
(async () => {
  try {
    db = await openDB();
    for (const s of await all('shows', 'getAll')) shows.set(s.id, s);
    const [k, v] = await Promise.all([all('meta', 'getAllKeys'), all('meta', 'getAll')]);
    k.forEach((x, i) => { meta[x] = v[i]; });
  } catch { $('#main').innerHTML = '<div class="empty"><h2>Stockage indisponible</h2><p>Ouvre l\'appli hors navigation privée pour enregistrer tes séries.</p></div>'; return; }
  render(); update();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
