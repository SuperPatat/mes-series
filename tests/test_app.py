"""Tests de bout en bout : Chrome, TVmaze simulé dans la page, données inventées."""
import functools, http.server, io, json, pathlib, sys, threading, time, zipfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
slow = [False]
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if slow[0]: time.sleep(12)
        try: super().do_GET()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=ROOT))
srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://localhost:{srv.server_port}/'

MOCK = """
window.M = {delay: 0, fail: 0, bad: [], calls: [], shows: {}, updates: {}};
const D = 864e5, iso = d => new Date(Date.now() + d * D).toISOString();
const add = (id, name, eps, status = 'Running') => M.shows[id] = {show: {id, name, status, updated: 1, image: null}, eps: eps.map(([season, number, d, runtime = null]) => ({season, number, runtime, name: 'Ep <i>' + number, airstamp: d === null ? null : iso(d), airdate: ''}))};
add(1, 'Alpha', [[1,1,-90],[1,2,-80],[1,3,-70],[1,4,5]]);
add(2, 'Beta', [[1,1,-60],[1,2,-50],[1,3,-40]]);
add(3, 'Gamma', [[1,1,-900],[1,2,-890],[2,1,-30]]);
add(4, 'Delta', [[1,1,null],[1,2,null]], 'Ended');
add(5, 'Epsilon', [[1,1,-60],[1,2,-50]]);
add(6, 'Courte', [[1,1,-60,24],[1,2,-50,32]]);
add(7, 'Longue', [[1,1,-60,60],[1,2,-50,75]]);
add(8, 'Retour', [[1,1,-400,50],[1,2,-390,50],[2,1,-3,50]]);
add(9, 'Annonce', [[1,1,-90,45],[2,1,4,45]]);
const real = window.fetch, st = window.setTimeout;
window.setTimeout = (f, ms, ...a) => st(f, ms >= 500 && ms <= 6000 ? 1 : ms > 6000 && ms < 1e6 && ms !== 7000 ? 300 : ms, ...a);
window.fetch = async (u, o) => {
  u = String(u); if (!u.startsWith('https://api.tvmaze.com')) return real(u, o);
  M.calls.push(u); if (M.delay) await new Promise(r => st(r, M.delay));
  if (M.fail > 0) { M.fail--; throw new TypeError('Failed to fetch'); }
  const J = (b, s = 200) => new Response(JSON.stringify(b), {status: s}); let m;
  if (m = /thetvdb=(\\d+)/.exec(u)) { const id = m[1] % 100; return M.bad.includes(id) ? J({}, 500) : M.shows[id] ? J(M.shows[id].show) : J({}, 404); }
  if (m = /shows\\/(\\d+)\\/episodes/.exec(u)) return M.shows[m[1]] ? J(M.shows[m[1]].eps) : J({}, 404);
  if (/updates/.test(u)) return J(M.updates);
  if (m = /search.*q=(.*)/.exec(u)) return J(Object.values(M.shows).filter(x => x.show.name.toLowerCase().includes(decodeURIComponent(m[1]).toLowerCase())).map(x => ({show: x.show})));
  if (m = /shows\\/(\\d+)$/.exec(u)) return M.shows[m[1]] ? J(M.shows[m[1]].show) : J({}, 404);
};
"""
now = int(time.time() * 1000)
S = lambda tvdb, name, seen, last=now, **k: {'tvdb': str(tvdb), 'name': name, 'seen': seen, 'last': last, **k}
def bak(*shows): return {'name': 'b.json', 'mimeType': 'application/json', 'buffer': json.dumps({'app': 'mes-series', 'shows': shows}).encode()}
def tvtime(rows):
    h = 'key,s_id,s_no,ep_no,series_name,is_followed,is_archived,most_recent_ep_watched,season_number,episode_number'
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('tracking-prod-records-v2.csv', '\n'.join([h] + rows))
    return {'name': 'g.zip', 'mimeType': 'application/zip', 'buffer': b.getvalue()}

failures = []
def ok(name, cond):
    print('OK   ' if cond else 'ECHEC', name)
    if not cond: failures.append(name)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    errors = []
    def page(sw='block', csp=False, **k): # la CSP interdit eval, dont Playwright a besoin : coupée sauf pour les tests de sécurité
        c = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, locale='fr-FR', timezone_id='Europe/Paris', service_workers=sw, bypass_csp=not csp, **k)
        c.add_init_script(MOCK); g = c.new_page(); g.on('pageerror', lambda e: errors.append(str(e)))
        g.goto(URL); g.wait_for_selector('.empty'); return g
    def load(g, f, wait=True):
        g.set_input_files('#file', f); g.wait_for_function('shows.size > 0')
        if wait: g.wait_for_function('!pumping && [...shows.values()].every(s => s.eps || s.missing)'); g.wait_for_timeout(100)
    num = lambda g, n: g.locator('[data-show]', has_text=n).locator('.num').inner_text()
    seen = lambda g, n: g.evaluate("n => [...shows.values()].filter(s => s.name === n).map(s => s.seen.length)", n)
    sec = lambda g, n: g.evaluate("n => state([...shows.values()].find(s => s.name === n)).sec", n)
    toast = lambda g: g.inner_text('#toast span')

    g = page(); load(g, bak(S(1, 'Alpha', ['1-1']), S(2, 'Beta', ['1-1'], now - 9)))
    ok('prochain épisode', num(g, 'Alpha') == 'S1 E2')
    g.locator('[data-a=seen][aria-label*=Alpha]').tap(); g.wait_for_timeout(100); ok('vu', num(g, 'Alpha') == 'S1 E3')
    g.locator('#toast [data-a=undo]').tap(); g.wait_for_timeout(100); ok('annuler', num(g, 'Alpha') == 'S1 E2')
    g.wait_for_timeout(700)
    g.evaluate("(() => { const t = () => document.querySelectorAll('[data-a=seen]')[1].click(); t(); t(); })()"); g.wait_for_timeout(100)
    ok('double appui : une seule série cochée', seen(g, 'Alpha') == [1] and seen(g, 'Beta') == [2])
    g.locator('.go', has_text='Alpha').tap(); g.wait_for_timeout(100)
    ok('épisode futur bloqué', g.locator('[data-k="1-4"]').first.is_disabled())
    ok('titres échappés', g.locator('#dlg .txt i').count() == 0)
    g.locator('.upto[data-k="1-3"]').tap(); g.wait_for_timeout(100); ok("jusqu'ici", 'À jour' in g.inner_text('.now'))
    g.locator('#toast [data-a=undo]').tap(); g.wait_for_timeout(100); ok('annuler dans la fiche', 'S1 E2' in g.inner_text('.now'))
    n = g.evaluate("""async () => { const t = document.querySelector('.tick[data-k="1-2"]'), o = {bubbles: true};
      t.dispatchEvent(new PointerEvent('pointerdown', o)); renderDetail(); const kept = t.isConnected;
      t.dispatchEvent(new PointerEvent('pointerup', o)); t.click(); return kept; }""")
    ok('fiche : appui conservé pendant une mise à jour', n and seen(g, 'Alpha') == [2])

    g = page(); load(g, bak(S(1, 'Alpha', ['1-1'])))
    g.evaluate('db.close()'); g.locator('[data-a=seen]').tap(); g.wait_for_timeout(200); g.reload(); g.wait_for_selector('[data-show]')
    ok('connexion coupée : rouverte, rien de perdu', seen(g, 'Alpha') == [2])
    g.evaluate("(() => { window.keep = IDBFactory.prototype.open; IDBFactory.prototype.open = () => { throw Error('x'); }; db.close(); })()")
    g.locator('[data-a=seen]').tap(); g.wait_for_timeout(200); ok('échec signalé', g.locator('[role=alert]').count() == 1)
    g.set_input_files('#file', bak(S(2, 'Beta', ['1-1']))); g.wait_for_timeout(200); ok('import raté : pas de message de réussite', 'importé' not in toast(g))
    g.evaluate('(() => { IDBFactory.prototype.open = keep; })()'); g.evaluate('actions.retry()'); g.wait_for_timeout(300); g.reload(); g.wait_for_selector('[data-show]')
    ok('réessai : tout est enregistré', seen(g, 'Alpha') == [3] and seen(g, 'Beta') == [1])

    g = page(); g.evaluate('M.delay = 400'); load(g, bak(S(1, 'Alpha', ['1-1'])), False); g.wait_for_timeout(550)
    g.evaluate("actions.delete({dataset: {id: [...shows.keys()][0]}})"); g.wait_for_timeout(1200)
    ok('supprimée pendant le chargement : ne revient pas', g.evaluate('shows.size') == 0); g.reload(); g.wait_for_timeout(200); ok('ni après réouverture', g.evaluate('shows.size') == 0)

    g = page(); load(g, bak(S(3, 'Gamma', ['1-1', '1-2', '2023-1']), S(5, 'Epsilon', ['2022-7']), S(4, 'Delta', ['1-1'])))
    ok('numéro inconnu ignoré', num(g, 'Gamma') == 'S2 E1' and seen(g, 'Gamma') == [3])
    ok('aucun numéro connu : à vérifier', sec(g, 'Epsilon') == 'odd' and 'À vérifier' in g.inner_text('#main'))
    ok('sans date, série finie : à voir', num(g, 'Delta') == 'S1 E2')

    g = page(); w = lambda i, s, e, n: f'watch-episode-x,{i},{s},{e},{n},,,,,'
    u = lambda i, n, a='false': f'user-series-x,{i},,,{n},true,{a},map[ep_no:1 s_no:1 watch_date:{now*1000:.6e}],,'
    load(g, tvtime([w(1, 1, 1, 'Alpha'), w(101, 1, 2, 'Alpha'), u(1, 'Alpha'), w(202, 1, 1, 'Beta'), u(2, 'Beta'), w(9, 1, 1, 'Fantôme')]))
    ok('ZIP : épisodes de l’ancien numéro réunis', seen(g, 'Alpha') == [2] and seen(g, 'Beta') == [1] and num(g, 'Alpha') == 'S1 E3')
    ok('ZIP : série hors liste signalée', '1 série hors' in toast(g))

    g = page(); load(g, bak(S(1, 'Alpha', ['1-1']))); g.evaluate("setMeta('start', Date.now() - 40 * DAY).then(render)"); g.wait_for_timeout(100)
    g.locator('[data-a=later]').tap(); g.locator('[data-a=settings]').tap(); ok('plus tard : aucune fausse sauvegarde', 'Aucune sauvegarde' in g.inner_text('#dlg')); ok('rappel masqué', g.locator('[data-a=later]').count() == 0)

    g = page(); g.evaluate('M.fail = 1'); load(g, bak(S(1, 'Alpha', []), S(2, 'Beta', []))); ok('coupure brève : reprise seule', True)
    g = page(); g.evaluate('M.bad = [1]'); load(g, bak(S(1, 'Alpha', []), S(2, 'Beta', [], now - 9)), False); g.wait_for_timeout(600)
    ok('une série en erreur ne bloque pas les autres', g.evaluate("!![...shows.values()].find(s => s.name === 'Beta').eps"))

    g = page(); g.fill('#q', 'alpha'); g.locator('[data-a=add]').tap(); g.wait_for_timeout(300); g.locator('[data-a=close]').tap()
    load(g, bak(S(1, 'Alpha', ['1-1', '1-2']))); g.wait_for_timeout(1500); ok('ajout puis import : pas de doublon', seen(g, 'Alpha') == [2])
    g.evaluate('M.delay = 500'); g.fill('#q', 'beta'); g.locator('[data-a=add]').tap(); g.locator('[data-a=close]').tap(); g.locator('[data-a=settings]').tap(); g.wait_for_timeout(1300)
    ok('ajout lent : ne remplace pas les réglages', g.inner_text('#dlg h2 >> nth=0') == 'Réglages')

    g = page(); load(g, bak(S(77, 'Perdue', ['1-1']), S(1, 'Alpha', ['1-1']))); ok('non reconnue : à associer', sec(g, 'Perdue') == 'missing')
    g.locator('[data-a=link]').tap(); g.fill('#q', 'alpha'); g.locator('[data-a=add]').tap(); g.wait_for_timeout(300)
    ok('association vers une série existante', g.evaluate('shows.size') == 1)
    g.locator('#toast [data-a=undo]').tap(); g.wait_for_timeout(200); ok('association annulée', g.evaluate('shows.size') == 2 and seen(g, 'Alpha') == [1] and sec(g, 'Perdue') == 'missing')
    g.locator('[data-a=link]').tap(); g.fill('#q', ''); g.wait_for_timeout(100); ok('recherche vidée : retour à la liste', 'À voir' in g.inner_text('#main'))
    g.fill('#q', 'epsilon'); g.wait_for_selector('[data-a=add]'); g.fill('#q', '')
    g.evaluate("matchMedia = () => ({matches: false})"); g.locator('[data-a=settings]').tap()
    with g.expect_download() as d: g.locator('#dlg [data-a=backup]').tap()
    data = json.load(open(d.value.path())); h = page(); load(h, {'name': 'x.json', 'mimeType': 'application/json', 'buffer': json.dumps(data).encode()})
    ok('sauvegarde puis restauration', h.evaluate('shows.size') == 2 and seen(h, 'Alpha') == [1])
    h.evaluate("M.shows[1].eps.push({season: 1, number: 5, name: 'N', airstamp: new Date(Date.now() + 6 * DAY).toISOString(), airdate: ''}); M.updates = {1: 9}; meta.checked = 0; update()"); h.wait_for_timeout(500)
    ok('nouvel épisode récupéré', h.evaluate("[...shows.values()].find(s => s.name === 'Alpha').eps.length") == 5)

    DAY = 86400000
    g = page(); load(g, bak(S(6, 'Courte', ['1-1'], now), S(7, 'Longue', ['1-1'], now - 9), S(1, 'Alpha', ['1-1'], now - 99)))
    tap = lambda g, sel: (g.locator(sel).tap(), g.wait_for_timeout(100))
    ok('durée affichée', '32 min' in g.inner_text('.hero') and '1 h 15' in g.inner_text('.row[data-show=Longue]'))
    names = lambda g: g.evaluate("[...document.querySelectorAll('[data-show]')].map(e => e.dataset.show)")
    tap(g, '[data-m="30"]'); ok('30 min : 32 min convient, durée inconnue signalée', names(g) == ['Courte'] and '1 série sans durée connue' in g.inner_text('#main'))
    tap(g, '[data-m="0"]'); ok('tout', len(names(g)) == 3)
    tap(g, '.hero .go'); tap(g, '[data-a=pause]'); tap(g, '[data-a=close]'); ok('mise en pause', sec(g, 'Courte') == 'pause' and names(g) == ['Longue', 'Alpha'])
    g.reload(); g.wait_for_selector('[data-show]'); ok('pause conservée', sec(g, 'Courte') == 'pause')
    g.evaluate("showDetail([...shows.values()].find(s => s.name === 'Courte'))"); tap(g, '[data-a=pause]'); ok('reprise', sec(g, 'Courte') == 'todo')
    tap(g, '#toast [data-a=undo]'); ok('reprise annulée', sec(g, 'Courte') == 'pause')
    tap(g, '.tick[data-k="1-2"]'); ok('cocher un épisode lève la pause', not g.evaluate("[...shows.values()].find(s => s.name === 'Courte').paused"))
    g = page(); load(g, bak(S(6, 'Courte', ['1-1'], now - 500 * DAY, paused=True), S(7, 'Longue', ['1-1'], now, paused=True))); ok('pause restaurée depuis une sauvegarde', sec(g, 'Longue') == 'pause')

    g = page(); load(g, bak(S(8, 'Retour', ['1-1', '1-2'], now - 380 * DAY), S(9, 'Annonce', ['1-1'], now - 80 * DAY), S(3, 'Gamma', ['1-1', '1-2'], now)))
    new = lambda g, n: g.evaluate("n => state([...shows.values()].find(s => s.name === n)).fresh", n)
    ok('nouvelle saison sortie, et annoncée', new(g, 'Retour') and new(g, 'Annonce') and g.locator('#main .new').count() == 2)
    ok('saison suivante déjà sortie en regardant : pas nouvelle', new(g, 'Gamma') is False)
    g.evaluate("(() => { for (const s of shows.values()) { s.eps = s.eps.map(e => e.slice(0, 4)); dirtyShows.add(s.id); } M.calls.length = 0; return flush(); })()"); g.evaluate('pump()'); g.wait_for_timeout(400)
    ok('anciennes données : durées ajoutées à « À voir » seulement', g.evaluate("[...shows.values()].filter(s => s.eps[0].length === 5).map(s => s.name).sort().join()") == 'Gamma,Retour' and g.evaluate('M.calls.length') == 2)

    old = "(n => { for (const s of shows.values()) { s.eps = s.eps.map(e => e.slice(0, 4)); dirtyShows.add(s.id); } M.calls.length = 0; return flush(); })()"
    g = page(); load(g, bak(S(1, 'Alpha', ['1-1']))); g.evaluate(old); g.evaluate("delete M.shows[1]; pump()"); g.wait_for_timeout(300)
    ok('durées introuvables (404) : la série reste en place', sec(g, 'Alpha') == 'todo' and g.evaluate("M.calls.length") == 1)
    g = page(); load(g, bak(S(6, 'Courte', ['1-1']))); g.evaluate(old); g.evaluate("M.fail = 1; pump()"); g.wait_for_timeout(1200)
    ok('durées : reprise après une coupure', '32 min' in g.inner_text('.hero'))

    g = page(); load(g, bak(S(8, 'Retour', ['1-1', '1-2'], 0))); ok('dernier visionnage inconnu : pas de fausse nouvelle saison', new(g, 'Retour') is False)
    g = page(); load(g, bak(S(8, 'Retour', ['1-1', '1-2'], now - 380 * DAY), S(3, 'Gamma', [], 0)))
    for n in ('Retour', 'Gamma'):
        g.evaluate("n => showDetail([...shows.values()].find(s => s.name === n))", n); tap(g, '[data-a=pause]'); tap(g, '[data-a=pause]'); tap(g, '[data-a=close]')
    ok('pause puis reprise : étiquette gardée', new(g, 'Retour') and sec(g, 'Retour') == 'todo'); ok('pause puis reprise : toujours pas commencée', sec(g, 'Gamma') == 'fresh')
    g = page(); load(g, bak(S(3, 'Gamma', ['1-1'], now - 800 * DAY))); g.evaluate(old); ok('pause automatique', sec(g, 'Gamma') == 'pause')
    g.evaluate("showDetail([...shows.values()][0])"); tap(g, '[data-a=pause]'); g.wait_for_timeout(300)
    ok('reprise d’une pause automatique, durées récupérées', sec(g, 'Gamma') == 'todo' and g.evaluate("[...shows.values()][0].eps[0].length") == 5)

    g = page(); load(g, bak(S(6, 'Courte', ['1-1']), S(7, 'Longue', ['1-1'], now - 9))); tap(g, '[data-m="30"]')
    ok('filtre : le bouton garde le focus', g.evaluate("document.activeElement.dataset.m") == '30')
    tap(g, '[data-a=seen]'); ok('filtre sans résultat', 'ne tient dans ce temps' in g.inner_text('#main'))
    tap(g, '[data-m="0"]'); g.wait_for_timeout(700); tap(g, '[data-a=seen]'); tap(g, '[data-m="30"]') if g.locator('[data-m="30"]').count() else None
    ok('plus rien à voir : message juste', 'tu es à jour' in g.inner_text('#main'))
    g = page(); load(g, bak(S(6, 'Courte', ['1-1']))); g.set_input_files('#file', bak(S(6, 'Courte', ['1-1'], paused=True))); g.wait_for_timeout(500)
    ok('sauvegarde importée par-dessus : pause reprise', sec(g, 'Courte') == 'pause')
    g.set_input_files('#file', bak(S(6, 'Courte', ['1-1']))); g.wait_for_timeout(500); ok('ancienne sauvegarde : pause gardée', sec(g, 'Courte') == 'pause')

    X = '"><img src=x onerror="window.PWN=1"><b x="'
    trap = "x => { const m = M.shows[1]; m.show.name = m.show.status = x; m.show.image = {medium: x}; m.eps.forEach((e, i) => { e.name = x; if (i) e.number = x; }); }"
    g = page(); g.evaluate(trap, X)
    g.set_input_files('#file', bak({**S(1, X, ['1-1', X]), 'mz': X, 'alt': [X], 'last': X, 'paused': X}, S(1, 'Alpha', []))); g.wait_for_timeout(600)
    g.evaluate("[...shows.values()].forEach(s => { render(); showDetail(s); })"); g.wait_for_timeout(300); ok('données piégées : aucun script exécuté', g.evaluate("window.PWN !== 1"))

    g = page('allow', csp=True); blocked = []; g.on('console', lambda m: 'Content Security Policy' in m.text and blocked.append(m.text[:200]))
    g.evaluate("() => { M.shows[1].show.image = {medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg'}; }")
    g.route('https://static.tvmaze.com/**', lambda r: r.fulfill(content_type='image/png', body=(ROOT / 'icone-180.png').read_bytes()))
    g.set_input_files('#file', bak(S(1, 'Alpha', ['1-1']))); g.locator('.hero').wait_for(); g.wait_for_timeout(500)
    ok('sécurité active : affiche chargée', g.evaluate("() => document.querySelector('.hero img')?.naturalWidth") == 180)
    g.evaluate("() => { matchMedia = () => ({matches: false}); }"); g.locator('[data-a=settings]').tap()
    with g.expect_download() as d: g.locator('#dlg [data-a=backup]').tap()
    ok('sécurité active : sauvegarde possible', json.load(open(d.value.path()))['shows'][0]['name'] == 'Alpha')
    ok('sécurité active : rien d’utile bloqué ' + str(blocked or ''), not blocked)
    ok('script injecté bloqué', g.evaluate("""() => { const d = document.createElement('div'); d.innerHTML = '<img src=x onerror="window.PWN=1">'; document.body.append(d); return new Promise(r => setTimeout(r, 300)).then(() => window.PWN !== 1); }"""))
    ok('envoi vers un autre site bloqué', g.evaluate("() => fetch('http://127.0.0.1:' + location.port + '/README.md', {mode: 'no-cors'}).then(() => false, () => true)"))

    g = page('allow'); load(g, bak(S(1, 'Alpha', ['1-1']))); g.wait_for_function('navigator.serviceWorker.controller'); g.reload(); g.wait_for_selector('[data-show]'); g.wait_for_timeout(500)
    g.context.set_offline(True); g.reload(); g.wait_for_selector('[data-show]'); ok('hors connexion', True); g.context.set_offline(False)
    slow[0] = True; t = time.time(); g.reload(wait_until='commit'); g.wait_for_selector('[data-show]', timeout=11000); ok(f'réseau très lent : copie locale en {time.time() - t:.1f} s', time.time() - t < 9); slow[0] = False
    ok('aucune erreur JavaScript ' + str(errors[:3] or ''), not errors)
print('\nTout passe' if not failures else f'\n{len(failures)} échec(s)'); sys.exit(bool(failures))
