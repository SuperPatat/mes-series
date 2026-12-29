# Mes séries

Appli web perso pour savoir à quel épisode on en est. Vanilla JS, sans étape de build : ce qui est dans `main` est en ligne sur GitHub Pages.

- `index.html` : page et styles. `app.js` : toute la logique. `sw.js` : fonctionnement hors connexion.
- Les données restent dans le navigateur (IndexedDB `mes-series`). Rien de personnel ne doit être ajouté à ce dépôt.
- Sauvegarde : fichier JSON `{app, date, shows: [{tvdb, alt, mz, name, seen: ["saison-épisode"], last, resumed, dropped, paused}]}`, à réimporter depuis les réglages.
- Tests : `python3 tests/test_app.py` (Playwright et Chrome, données inventées, TVmaze simulé).

Données des séries : [TVmaze](https://www.tvmaze.com), CC BY-SA. Police Archivo : licence SIL OFL (`archivo-LICENSE.txt`).
