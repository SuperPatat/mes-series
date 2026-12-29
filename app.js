'use strict';
/* Mes séries : données dans IndexedDB, catalogue TVmaze.
   Une série = {id, tvdb, mz, name, img, status, upd, eps:[[saison,numéro,diffusion ms|0,titre,durée min|0]], seen:['s-n'], last (dernier vu), resumed (reprise), dropped, paused, missing, stale, alt:[autres numéros TheTVDB]} */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const DAY = 864e5, YEAR = 365 * DAY;
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const plural = (n, w) => n + ' ' + w + (n > 1 ? 's' : '');

/* ---------- Stockage ---------- */
let db = null, fatal = false, failed = false, shows = new Map(), meta = {};
const openDB = () => new Promise((ok, ko) => {
  const r = indexedDB.open('mes-series', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('shows', {keyPath: 'id'}); r.result.createObjectStore('meta'); };
  r.onsuccess = () => { r.result.onclose = () => { db = null; }; ok(r.result); }; r.onerror = () => ko(r.error);
});
async function write(fn) { // iOS peut couper la connexion en arrière-plan : on la rouvre et on réessaie
  for (let n = 0; ; n++) try {
    db ||= await openDB();
    return await new Promise((ok, ko) => {
      const t = db.transaction(['shows', 'meta'], 'readwrite');
      t.oncomplete = () => ok(); t.onerror = t.onabort = () => ko(t.error);
      fn(t.objectStore('shows'), t.objectStore('meta'));
    });
  } catch (e) { try { db?.close(); } catch {} db = null; if (n) throw e; }
}
// Ce qui n'a pas pu être écrit reste dans ces listes et repart au prochain essai.
const dirtyShows = new Set(), dirtyMeta = new Set();
async function flush() {
  const ids = [...dirtyShows], keys = [...dirtyMeta]; dirtyShows.clear(); dirtyMeta.clear();
  if (!ids.length && !keys.length) return true;
  try {
    await write((a, b) => { ids.forEach(i => shows.has(i) ? a.put(shows.get(i)) : a.delete(i)); keys.forEach(k => b.put(meta[k], k)); });
    if (failed) { failed = false; render(); }
    return true;
  } catch { ids.forEach(i => dirtyShows.add(i)); keys.forEach(k => dirtyMeta.add(k)); failed = true; render(); return false; }
}
const all = (store, m) => new Promise((ok, ko) => { const r = db.transaction(store).objectStore(store)[m](); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const save = s => { shows.set(s.id, s); dirtyShows.add(s.id); return flush(); };
const remove = s => { shows.delete(s.id); dirtyShows.add(s.id); return flush(); };
const setMeta = (k, v) => { meta[k] = v; dirtyMeta.add(k); return flush(); };
const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- Où en est-on ? ---------- */
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];
const key = e => e[0] + '-' + e[1];
const parse = k => k.split('-').map(Number);
const past = e => e[2] > 0 && e[2] <= Date.now();
// Sans date chez TVmaze, un épisode est considéré comme sorti si la série est finie ou si un suivant est sorti.
const aired = (e, s) => e[2] ? past(e) : s.status === 'Ended' || s.eps.some(x => cmp(x, e) > 0 && past(x));
function lastSeen(s) { // un numéro que TVmaze ne connaît pas ne doit pas masquer les épisodes suivants
  const known = s.eps?.length && new Set(s.eps.map(key));
  return (known ? s.seen.filter(k => known.has(k)) : s.seen).map(parse).sort(cmp).pop();
}
const code = e => `S${e[0]} E${e[1]}`;

function state(s) {
  const top = lastSeen(s);
  if (s.missing) return {sec: 'missing', top};
  if (!s.eps) return {sec: s.dropped ? 'dropped' : 'pending', top};
  if (!top && s.seen.length && s.eps.length && !s.dropped) return {sec: 'odd', top: s.seen.map(parse).sort(cmp).pop()};
  // Le prochain épisode est celui qui suit le plus avancé déjà vu : un trou ancien ne fait pas revenir en arrière.
  const after = s.eps.filter(e => !top || cmp(e, top) > 0);
  const next = after.find(e => aired(e, s)), left = after.filter(e => aired(e, s)).length;
  const coming = after.find(e => e[2] > Date.now());
  const when = Math.max(s.last || 0, s.resumed || 0, next ? next[2] : 0);
  let sec;
  if (s.dropped) sec = 'dropped';
  else if (next && s.paused) sec = 'pause';
  else if (next) sec = !top && !s.last ? 'fresh' : when > Date.now() - YEAR ? 'todo' : 'pause';
  else sec = coming || s.status !== 'Ended' ? 'upto' : 'done';
  const up = next || coming;
  // Nouvelle saison : la suite commence une saison sortie après le dernier épisode regardé.
  const fresh = !!(up && top && up[0] > top[0] && up[2] > (s.last || Date.now()) && !s.eps.some(e => e[0] === up[0] && e[1] < up[1]));
  return {sec, top, next, left, coming, when, fresh};
}
// Séries enregistrées avant l'ajout des durées : à recharger seulement si elles sont dans « À voir ».
const noTime = s => !!s.eps?.length && s.eps[0].length < 5 && state(s).sec === 'todo';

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
  return eps.length > 1 ? `<span class="strip" aria-hidden="true">${eps.map(e => `<i class="${e === st.next ? 'n' : seen.has(key(e)) ? 'v' : aired(e, s) ? '' : 'f'}"></i>`).join('')}</span>` : '';
}
const time = e => !e?.[4] ? '' : e[4] < 60 ? e[4] + ' min' : Math.floor(e[4] / 60) + ' h' + (e[4] % 60 ? ' ' + String(e[4] % 60).padStart(2, '0') : '');
const isNew = st => st.fresh ? '<span class="new">Nouvelle saison</span>' : '';
const left = st => st.left > 1 ? plural(st.left, 'épisode') + ' à voir' : 'Un épisode à voir';
const seenBtn = (s, st, text = '') => `<button class="seen" data-a="seen" data-id="${s.id}" aria-label="Marquer ${code(st.next)} de ${esc(s.name)} comme vu">${CHECK}${text}</button>`;
const hero = (s, st) => `<div class="hero" data-show="${esc(s.name)}"><button class="go" data-a="open" data-id="${s.id}">${pic(s, true)}<span class="txt">${isNew(st)}<span class="name">${esc(s.name)}</span><span class="num">${code(st.next)}</span><span class="sub">${esc(st.next[3])}</span>${time(st.next) && `<span class="sub">${time(st.next)}</span>`}<span class="sub">${left(st)}</span></span></button>${strip(s, st)}${seenBtn(s, st, 'Épisode vu')}</div>`;
function row(s, st) {
  const open = `class="go" data-a="${st.sec === 'missing' ? 'link' : 'open'}" data-id="${s.id}"`;
  if (st.sec === 'todo') return `<div class="row" data-show="${esc(s.name)}"><button ${open}>${pic(s)}<span class="txt">${isNew(st)}<span class="name">${esc(s.name)}</span><span class="line"><span class="num">${code(st.next)}</span><span class="sub">${time(st.next)}</span></span>${strip(s, st)}</span></button>${seenBtn(s, st)}</div>`;
  if (st.sec === 'upto' && st.coming) return `<div class="row date"><button ${open}><span class="when">${day(st.coming[2])}</span><span class="txt">${isNew(st)}<span class="name">${esc(s.name)}</span><span class="sub">${code(st.coming)}</span></span>${pic(s)}</button></div>`;
  const sub = st.sec === 'pause' ? 'Prochain : ' + code(st.next) : st.top ? 'Vu jusqu\'à ' + code(st.top) : 'Pas commencée';
  return `<div class="row small"><button ${open}>${pic(s)}<span class="txt"><span class="name">${esc(s.name)}</span><span class="sub">${sub}</span></span></button></div>`;
}
const tile = (s, st) => `<button class="tile" data-a="open" data-id="${s.id}">${pic(s)}<span class="name">${esc(s.name)}</span>${st.sec === 'pause' ? `<span class="sub">${code(st.next)}</span>` : ''}</button>`;
const unfolded = new Set();
const fold = (id, title, list, hint = '') => list.length ? `<details data-fold="${id}" ${unfolded.has(id) ? 'open' : ''}><summary><h2>${title}</h2><span class="count">${list.length}</span></summary>${hint && `<p class="sub">${hint}</p>`}${unfolded.has(id) ? `<div class="wall">${list.map(x => tile(...x)).join('')}</div>` : ''}</details>` : '';

const LIMITS = [[0, 'Tout'], [30, '30 min'], [45, '45 min'], [60, '1 h']];
let limit = 0, query = '', results = null, linking = null, touching = false, dirty = false;
function render() {
  if (touching) { dirty = true; return; }
  dirty = false;
  if (fatal) { $('#main').innerHTML = '<div class="empty"><h2>Stockage indisponible</h2><p>Tes séries ne peuvent pas être lues pour le moment. Ferme l\'appli puis rouvre-la, hors navigation privée.</p><div class="btns"><button class="btn main" data-a="reload">Réessayer</button></div></div>'; return; }
  if (query || linking) return renderSearch();
  const g = {todo: [], upto: [], pause: [], fresh: [], done: [], dropped: [], missing: [], odd: [], pending: []};
  for (const s of shows.values()) { const st = state(s); g[st.sec].push([s, st]); }
  const byName = (a, b) => a[0].name.localeCompare(b[0].name, 'fr');
  g.todo.sort((a, b) => b[1].when - a[1].when);
  g.pause.sort((a, b) => (b[0].last || 0) - (a[0].last || 0));
  g.upto.sort((a, b) => (a[1].coming?.[2] ?? 9e15) - (b[1].coming?.[2] ?? 9e15) || byName(a, b));
  for (const k of ['fresh', 'done', 'dropped', 'missing', 'odd']) g[k].sort(byName);
  if (!shows.size) {
    $('#main').innerHTML = `<div class="empty"><h2>Reprends où tu en étais</h2><p>Importe le ZIP de TV Time pour retrouver tes séries et tes épisodes vus. Ou cherche une série au-dessus pour l'ajouter.</p>${navigator.standalone === false ? '<p>Ajoute d\'abord l\'appli à l\'écran d\'accueil et ouvre-la depuis son icône : ce que tu importes dans Safari n\'y sera pas.</p>' : ''}<div class="btns"><button class="btn main" data-a="pick">Importer un fichier</button></div></div>`;
    return;
  }
  // Tolérance de 10 % : un épisode de 32 minutes convient à qui a une demi-heure.
  const fits = g.todo.filter(x => !limit || (x[1].next[4] && x[1].next[4] <= limit * 1.1));
  const unknown = limit ? g.todo.filter(x => !x[1].next[4]).length : 0;
  const chips = limit || (g.todo.length > 1 && g.todo.some(x => x[1].next[4])) ? `<div class="chips" role="group" aria-label="Temps disponible"><span>J'ai</span>${LIMITS.map(([m, l]) => `<button data-a="limit" data-m="${m}" aria-pressed="${m === limit}">${l}</button>`).join('')}</div>` : '';
  const soon = g.upto.filter(x => x[1].coming), idle = g.upto.filter(x => !x[1].coming);
  const total = shows.size, wait = [...shows.values()].filter(s => !s.eps && !s.missing).length;
  const old = Date.now() - (meta.backup || meta.start || Date.now()) > 30 * DAY && Date.now() > (meta.snooze || 0);
  $('#main').innerHTML =
    (failed ? '<div class="note" role="alert"><p>Tes derniers changements ne sont pas enregistrés dans le téléphone. Réessaie, ou fais une sauvegarde avant de fermer l\'appli.</p><div class="btns"><button class="btn main" data-a="retry">Réessayer</button><button class="btn" data-a="backup">Sauvegarder</button></div></div>' : '') +
    (wait ? `<div class="note" role="status"><p>${offline ? 'Connexion interrompue : nouvel essai dans quelques secondes.' : `Récupération des épisodes : ${total - wait} séries sur ${total}. Garde l'appli ouverte, elle reprendra là où elle en est si tu la fermes.`}</p><div class="bar"><i style="width:${(total - wait) / total * 100}%"></i></div></div>` : '') +
    (old ? `<div class="note"><p>${meta.backup ? 'Ta dernière sauvegarde a plus d\'un mois.' : 'Tu n\'as pas encore fait de sauvegarde.'}</p><div class="btns"><button class="btn main" data-a="backup">Sauvegarder</button><button class="btn" data-a="later">Plus tard</button></div></div>` : '') +
    `<section><h2>À voir</h2>${chips}${fits.map((x, i) => (i ? row : hero)(...x)).join('') || `<p class="sub">${g.todo.length ? (unknown < g.todo.length ? 'Aucun épisode ne tient dans ce temps.' : '') : wait ? 'Tes séries en cours arrivent.' : 'Rien en attente, tu es à jour.'}</p>`}${unknown && g.todo.some(x => noTime(x[0])) ? '<p class="sub">Durées en cours de récupération.</p>' : unknown ? `<p class="sub">${plural(unknown, 'série')} sans durée connue, non affichée${unknown > 1 ? 's' : ''}.</p>` : ''}</section>` +
    (g.missing.length ? `<section><h2>À associer</h2><p class="sub">TVmaze ne les a pas reconnues. Touche une série pour la retrouver.</p>${g.missing.map(x => row(...x)).join('')}</section>` : '') +
    (g.odd.length ? `<section><h2>À vérifier</h2><p class="sub">TVmaze numérote ces séries autrement. Ouvre-les et touche « Jusqu'ici » sur le dernier épisode vu.</p>${g.odd.map(x => row(...x)).join('')}</section>` : '') +
    (soon.length ? `<section><h2>Bientôt</h2>${soon.map(x => row(...x)).join('')}</section>` : '') +
    '<section>' + fold('idle', 'À jour', idle, 'Aucune date annoncée pour la suite.') + fold('pause', 'En pause', g.pause, 'Mises en pause, ou rien vu depuis un an. Ouvre une série pour la reprendre.') + fold('fresh', 'Pas commencées', g.fresh) + fold('done', 'Terminées', g.done) + fold('dropped', 'Abandonnées', g.dropped) + '</section>' +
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
    (results === null ? '<p class="sub">Recherche…</p>' : results === false ? '<p class="sub">Recherche impossible sans connexion. Vérifie ton réseau.</p><div class="btns"><button class="btn" data-a="again">Réessayer</button></div>'
      : found.map(r => `<div class="row small"><button class="go" data-a="add" data-mz="${+r.id}">${pic({name: r.name, img: r.image?.medium})}<span class="txt"><span class="name">${esc(r.name)}</span><span class="sub">${esc([(r.premiered || '').slice(0, 4), r.network?.name || r.webChannel?.name].filter(Boolean).join(', '))}</span></span></button></div>`).join('')
        || '<p class="sub">Aucune autre série trouvée. Essaie le titre original.</p>') + '</section>';
}

/* ---------- Fiche d'une série ---------- */
let dirtyDetail = false, current = null, openSeason = new Set();
function showDetail(s, fresh) {
  current = s.id; openSeason = new Set();
  const st = state(s), e = st.next || st.coming || st.top;
  if (e) openSeason.add(e[0]);
  renderDetail(fresh);
  if (!$('#dlg').open) $('#dlg').showModal();
  $('#dlg').scrollTop = 0;
}
function renderDetail() {
  if (touching) { dirtyDetail = true; return; }
  dirtyDetail = false;
  const s = shows.get(current); if (!s) return;
  const st = state(s), seen = new Set(s.seen), seasons = new Map();
  for (const e of s.eps || []) seasons.set(e[0], [...(seasons.get(e[0]) || []), e]);
  const big = st.next || st.coming;
  const line = !s.eps ? 'Épisodes en cours de récupération.' : st.next ? left(st) : st.coming ? `À jour. Sortie : ${day(st.coming[2])}` : st.sec === 'odd' ? 'Numérotation différente chez TVmaze.' : s.status === 'Ended' ? (s.eps.every(e => seen.has(key(e))) ? 'Série terminée, tout est vu.' : 'Série terminée.') : 'À jour, pas de date annoncée.';
  const y = $('#dlg').scrollTop;
  $('#sheet').innerHTML = `<div class="dh"><div class="wrap"><button class="icon" data-a="close" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h2>${esc(s.name)}</h2></div></div><div class="wrap db">
  <div class="now">${pic(s, true)}<div class="txt">${big ? `<span class="sub">${st.next ? 'Prochain épisode' : 'Prochaine sortie'}</span><span class="num">${code(big)}</span>` : ''}${isNew(st)}${time(big) && `<span class="sub">${time(big)}</span>`}<p>${line}</p></div></div>${strip(s, st)}
  ${st.next && !s.dropped ? `<div class="btns"><button class="btn" data-a="pause">${st.sec === 'pause' ? 'Reprendre' : 'Mettre en pause'}</button></div>` : ''}
  ${s.eps && (!s.seen.length || st.sec === 'odd') ? '<div class="note"><p>Déjà commencée ? Touche « Jusqu\'ici » sur le dernier épisode vu.</p></div>' : ''}` +
  [...seasons].map(([n, eps]) => {
    const v = eps.filter(e => seen.has(key(e))).length;
    return `<details data-season="${n}" ${openSeason.has(n) ? 'open' : ''}><summary><h2>Saison ${n}</h2><span class="count">${v} sur ${eps.length}</span></summary>${openSeason.has(n) ? eps.map(e => {
      const on = seen.has(key(e)), ok = aired(e, s) || on;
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
  if (noTime(s)) pump(); // elle vient d'entrer dans « À voir » sans ses durées
  toast(text, () => { const now = shows.get(before.id); if (!now) return; save(Object.assign(now, {seen: before.seen, last: before.last, dropped: before.dropped, paused: before.paused, resumed: before.resumed})); refresh(); });
}
function mark(s, list, text) {
  change(s, x => { x.seen = [...new Set([...x.seen, ...list.map(key)])]; x.last = Date.now(); x.dropped = x.paused = false; }, text);
}
let lastTap = {};
const actions = {
  reload: () => location.reload(),
  retry: async () => { if (await flush()) toast('Changements enregistrés'); },
  open: b => { const s = shows.get(b.dataset.id); showDetail(s); if (!s.eps) pump(); },
  seen: b => {
    // La liste se réordonne après un « vu » : un double appui ne doit pas cocher la série qui a pris la place.
    if (Date.now() - lastTap.at < 600 && lastTap.id !== b.dataset.id) return;
    lastTap = {at: Date.now(), id: b.dataset.id};
    const s = shows.get(b.dataset.id), n = state(s).next; if (n) mark(s, [n], `${s.name} : ${code(n)} vu`); },
  tick: b => {
    const s = shows.get(current), e = s.eps.find(x => key(x) === b.dataset.k);
    if (s.seen.includes(b.dataset.k)) change(s, x => { x.seen = x.seen.filter(k => k !== b.dataset.k); }, code(e) + ' décoché');
    else mark(s, [e], code(e) + ' vu');
  },
  upto: b => {
    const s = shows.get(current), e = parse(b.dataset.k);
    mark(s, s.eps.filter(x => cmp(x, e) <= 0 && aired(x, s)), 'Vu jusqu\'à ' + code(e));
  },
  limit: b => { limit = +b.dataset.m; render(); $(`[data-m="${limit}"]`)?.focus({preventScroll: true}); },
  pause: () => {
    const s = shows.get(current), on = state(s).sec !== 'pause';
    change(s, x => { x.paused = on; if (!on) x.resumed = Date.now(); }, on ? 'Série en pause' : 'Série reprise');
  },
  drop: () => { const s = shows.get(current), d = !s.dropped; change(s, x => { x.dropped = d; if (!d) { x.resumed = Date.now(); x.paused = false; } }, d ? 'Série abandonnée' : 'Série reprise'); },
  delete: b => {
    const s = shows.get(b.dataset.id); remove(s);
    if ($('#dlg').open) $('#dlg').close();
    linking = null; clearSearch();
    toast(s.name + ' supprimée', () => { save(s); render(); });
  },
  add: async b => {
    const r = results.find(x => x.id === +b.dataset.mz), target = linking;
    const same = [...shows.values()].find(s => s.mz === r.id && s !== target);
    const before = target && [target, same].filter(Boolean).map(x => structuredClone(x));
    let s = target || same || {id: newId(), name: r.name, seen: [], last: Date.now()};
    if (target && same) { absorb(same, target); s = same; }
    else { if (s.mz !== r.id) s.eps = null; fill(s, r); s.missing = false; }
    save(s); start(); linking = null; clearSearch(); showDetail(s);
    if (target) toast(target.name + ' associée', () => { before.forEach(x => { shows.set(x.id, x); dirtyShows.add(x.id); }); flush(); if ($('#dlg').open) $('#dlg').close(); render(); });
    if (s.eps) return;
    try { await loadEps(s); } catch { pump(); return; }
    if (current === s.id && $('#dlg').open) showDetail(s); // sinon il est passé à autre chose
    render();
  },
  link: b => { linking = shows.get(b.dataset.id); $('#q').value = query = linking.name.replace(/\s*\(\d{4}\)$/, ''); results = null; scrollTo(0, 0); render(); search(); },
  clear: () => { linking = null; clearSearch(); },
  again: () => { results = null; render(); search(); },
  settings, close: () => $('#dlg').close(),
  undo: () => { const f = undo; undo = null; $('#toast').hidePopover(); f?.(); },
  pick: () => $('#file').click(),
  later: () => { setMeta('snooze', Date.now() + 7 * DAY); render(); },
  backup
};
document.addEventListener('click', () => { touching = false; }, true);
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
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => setTimeout(() => { touching = false; if (dirty) render(); if (dirtyDetail && $('#dlg').open) renderDetail(); }, 60), true);
$('#dlg').addEventListener('close', () => {
  const t = $('#toast'), on = t.matches(':popover-open');
  if (t.parentElement !== document.body) { document.body.append(t); if (on) t.showPopover(); }
  current = null; render();
});

/* ---------- Recherche ---------- */
let typing;
function clearSearch() { query = ''; results = null; $('#q').value = ''; $('#clear').hidden = true; render(); }
$('#q').addEventListener('input', e => {
  query = e.target.value.trim(); if (!query) linking = null; $('#clear').hidden = !e.target.value; results = null; render();
  clearTimeout(typing); if (query) typing = setTimeout(search, 400);
});
$('#q').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.target.blur(); if (query && !results) { results = null; render(); search(); } });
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
    if (n > (r.status === 429 ? 8 : 2)) throw Error('TVmaze ' + r.status);
    await sleep(r.status === 429 ? 5000 : 2000 * (n + 1));
  }
}
function fill(s, r) { s.mz = +r.id; s.img = r.image?.medium?.replace(/^http:/, 'https:') || ''; s.status = r.status; s.upd = r.updated; s.name ||= r.name; }
const ids = s => [s.tvdb, ...(s.alt || [])].filter(Boolean);
function absorb(into, from) { // deux fiches pour la même série : on réunit tout dans la première
  into.seen = [...new Set([...into.seen, ...from.seen])];
  into.last = Math.max(into.last || 0, from.last || 0);
  into.resumed = Math.max(into.resumed || 0, from.resumed || 0);
  into.dropped = !!(into.dropped && from.dropped); into.paused = !!(into.paused && from.paused);
  const other = [...new Set([...ids(into), ...ids(from)])]; into.tvdb = other.shift(); into.alt = other;
  shows.delete(from.id); dirtyShows.add(from.id).add(into.id);
  if (current === from.id) current = into.id;
}
const twin = s => s.mz && [...shows.values()].find(x => x !== s && x.mz === s.mz);
async function loadEps(s) {
  const mz = s.mz, list = await api(`/shows/${mz}/episodes`);
  if (shows.get(s.id) !== s || s.mz !== mz) return; // supprimée ou réassociée entre-temps
  // Une série qui marche déjà ne doit pas être perdue parce qu'on cherchait seulement ses durées.
  if (!list && s.eps && !s.stale) { s.eps = s.eps.map(e => e.length < 5 ? [...e, 0] : e); await save(s); return; }
  if (!list) { s.missing = true; s.mz = null; s.stale = false; await save(s); return; }
  s.eps = list.filter(e => +e.season > 0 && +e.number > 0).map(e => [+e.season, +e.number, Date.parse(e.airstamp || e.airdate || '') || 0, e.name || '', +e.runtime || 0]).sort(cmp);
  s.stale = false;
  await save(s);
}
let pumping = false, again; const skip = new Map();
async function pump() { // complète les séries en attente, les plus récentes d'abord
  if (pumping) return; pumping = true; clearTimeout(again);
  let lost = false;
  while (!lost) {
    const s = [...shows.values()].filter(x => !x.missing && (!x.eps || x.stale || noTime(x)) && !(skip.get(x.id) > Date.now())).sort((a, b) => (b.last || 0) - (a.last || 0))[0];
    if (!s) break;
    try {
      if (!s.mz || s.stale) {
        let r = null;
        if (s.mz) r = await api('/shows/' + s.mz);
        else for (const id of ids(s)) if (r = await api('/lookup/shows?thetvdb=' + encodeURIComponent(id))) break;
        if (shows.get(s.id) !== s) continue;
        if (!r) { s.missing = true; s.stale = false; await save(s); render(); continue; }
        fill(s, r);
        const t = twin(s); if (t) { absorb(t, s); await flush(); refresh(); continue; }
      }
      await loadEps(s);
    } catch (e) {
      if (e instanceof TypeError) lost = offline = true; // réseau coupé
      else skip.set(s.id, Date.now() + 10 * 6e4); // cette série pose problème : on passe aux suivantes
    }
    render(); if (current === s.id && $('#dlg').open) renderDetail();
  }
  pumping = false; render();
  if (lost || skip.size) again = setTimeout(() => { if (!document.hidden) pump(); }, lost ? 15e3 : 10 * 6e4);
}
async function update() { // au plus toutes les 6 h : ne recharge que les séries modifiées sur TVmaze
  await pump();
  const age = Date.now() - (meta.checked || 0);
  if (!shows.size || age < DAY / 4) return;
  try {
    const u = age < 27 * DAY ? await api('/updates/shows?since=' + (age < DAY * .9 ? 'day' : age < 6 * DAY ? 'week' : 'month')) : await api('/updates/shows');
    for (const s of shows.values()) if (s.mz && u?.[s.mz] > (s.upd || 0)) { s.stale = true; dirtyShows.add(s.id); }
    if (await setMeta('checked', Date.now())) await pump();
  } catch { offline = true; }
}
addEventListener('online', () => { offline = false; update(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !fatal) { flush(); render(); update(); } });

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
  const list = rows.filter(r => r.key.startsWith('user-series')), known = new Set(list.map(r => r.s_id)), used = new Set(known);
  for (const r of list) {
    let id = r.s_id; const alt = [];
    // Certaines séries ont changé de numéro chez TV Time : on réunit leurs épisodes par le titre.
    const seen = new Set(eps.get(id) || []);
    for (const [k, n] of names) if (k !== id && n === r.series_name && !known.has(k)) { eps.get(k).forEach(x => seen.add(x)); alt.push(k); used.add(k); }
    if (!eps.has(id) && alt.length) alt.push(id), id = alt.shift();
    if (r.is_followed !== 'true' && !seen.size) continue;
    const w = /watch_date:([\d.e+]+)/.exec(r.most_recent_ep_watched);
    out.push({id: newId(), tvdb: id, alt, name: r.series_name, seen: [...seen], last: seen.size && w ? Math.round(+w[1] / 1000) : 0, dropped: r.is_archived === 'true' || r.is_followed !== 'true'});
  }
  out.ignored = [...names.keys()].filter(k => !used.has(k)).length; // épisodes de séries absentes de la liste TV Time
  return out;
}
const start = () => { if (!meta.start) setMeta('start', Date.now()); navigator.storage?.persist?.(); };
async function merge(list) {
  const by = new Map(), keys = s => [...ids(s).map(i => 't' + i), ...(s.mz ? ['m' + s.mz] : []), ...(!s.mz && !ids(s).length ? ['n' + s.name] : [])];
  const index = s => keys(s).forEach(k => by.set(k, s));
  shows.forEach(index);
  for (const n of list) {
    const s = keys(n).map(k => by.get(k)).find(Boolean);
    if (s) {
      if (n.paused !== undefined && (n.last || 0) >= (s.last || 0)) s.paused = n.paused;
      s.resumed = Math.max(s.resumed || 0, n.resumed || 0);
      s.seen = [...new Set([...s.seen, ...n.seen])]; s.last = Math.max(s.last || 0, n.last || 0);
      if (s.missing && n.mz) { s.mz = n.mz; s.missing = false; s.stale = true; }
    } else shows.set(n.id, n);
    index(s || n); dirtyShows.add((s || n).id);
  }
  return flush();
}
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f || fatal) return;
  try {
    const buf = await f.arrayBuffer(), head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    let list;
    if (head[0] === 0x50 && head[1] === 0x4b) list = fromTVTime(await unzip(buf, 'tracking-prod-records-v2.csv'));
    else {
      const t = new TextDecoder().decode(buf);
      if (t.trimStart()[0] === '{') {
        const j = JSON.parse(t); if (j.app !== 'mes-series' || !Array.isArray(j.shows)) throw Error('format');
        list = j.shows.map(s => ({id: newId(), tvdb: s.tvdb, alt: Array.isArray(s.alt) ? s.alt.map(String) : [], mz: +s.mz || undefined, name: String(s.name), seen: (s.seen || []).filter(k => /^\d+-\d+$/.test(k)), last: +s.last || 0, dropped: !!s.dropped, paused: s.paused === undefined ? undefined : !!s.paused, resumed: +s.resumed || 0, stale: !!+s.mz}));
      } else list = fromTVTime(t);
    }
    const ok = await merge(list); if (ok) start();
    if ($('#dlg').open) $('#dlg').close();
    render(); scrollTo(0, 0);
    if (ok) toast(`${plural(list.length, 'série')} et ${plural(list.reduce((n, s) => n + s.seen.length, 0), 'épisode')} importés` + (list.ignored ? `. ${plural(list.ignored, 'série')} hors de ta liste TV Time laissées de côté.` : ''));
    pump();
  } catch { toast('Fichier non reconnu. Choisis le ZIP de TV Time ou une sauvegarde de cette appli.'); }
  e.target.value = '';
});
async function backup() {
  if (fatal || !shows.size) return toast('Aucune série à sauvegarder.');
  const data = JSON.stringify({app: 'mes-series', date: new Date().toISOString(), shows: [...shows.values()].map(({tvdb, alt, mz, name, seen, last, resumed, dropped, paused}) => ({tvdb, alt, mz, name, seen, last, resumed, dropped, paused}))});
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
  } catch { fatal = true; render(); return; }
  for (const s of [...shows.values()]) { const o = shows.has(s.id) && twin(s); if (o) absorb(s, o); }
  flush();
  render(); update();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
