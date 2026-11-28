# CLAUDE.md : En voiture !

Jeu de coordination multijoueur du séminaire « Le permis de manager » (Sogea-Satom, décembre 2026), projet de Sacha Lopez (WORKLAB). Compagnon de l'appli PHP principale (`Sacha2point0/driversmanagers`, clone local `~/Sites/driversmanagers`, site `satom.worklab.fr`).

## Place dans le séminaire
Première étape de l'après-midi, juste après la leçon de code (présentation) et avant les trois épreuves de l'appli PHP (examen du code, manuel du conducteur, épreuve de conduite). Décision de Sacha du 13/11/2026 : il remplace le rond-point. Depuis le 28/11/2026, c'est l'**épreuve 2 du parcours de l'appli** (tuile « En voiture ! », séquence `voiture_open`) et son score **compte au classement** : 1 point par niveau franchi au meilleur essai de l'équipe (niveau atteint − 1), 10 au plus, tant que la séquence est ouverte ; l'animateur peut corriger. Il est présenté dans la présentation des drivers et dans la fiche facilitateur (déroulé et questions de débrief), dossier Drive du séminaire.

## Principe
2 à 15 joueurs = l'équipage d'une voiture, chacun sur son téléphone. Chacun a des commandes (1 à 3 selon la taille de l'équipage) ; les consignes apparaissent sur le téléphone d'un **autre** joueur, qui doit les crier. Consigne non exécutée à temps = accident (on ne nomme personne). Trois vies (décision de Sacha le 16/11/2026, remplace la vie unique du 13/11) : chaque accident affiche l'écran rouge (corail) chez tous, puis la route reprend ; une jauge « État » (3 petites voitures) montre les accidents, et la voiture de la route s'abîme à chaque accident (pare-brise fissuré, avant enfoncé et fumée, arrière plié, pare-chocs qui traîne, voiture qui tangue : calques `.d1` à `.d3` dans `public/index.html`, répartis sur les accidents : 1er accident = niveaux 1 et 2, 2e = niveau 3). Le 3e accident arrête la route ; n'importe quel joueur peut relancer, la salle garde son record (`vies` dans `content/regles.js`). D'une partie à l'autre, chaque joueur garde ses commandes (`Salle.distribuer`) ; seules celles d'un joueur parti ou nécessaires à un nouveau venu sont redistribuées. Le niveau monte toutes les 3 réussites (15 niveaux) : la voiture accélère, le chrono se resserre (12 s, puis −10 % par niveau, 3,5 s au plus court), les consignes s'enchaînent plus vite et sont plus nombreuses en même temps (rythme renforcé le 13/11/2026 à la demande de Sacha).

## Choix techniques (validés avec Sacha le 13/11/2026)
- Node.js seul, **aucune dépendance npm**. Hébergé sur **Render** depuis le 28/11/2026 (`https://jeudrivers.onrender.com`, Web Service Starter, région Francfort, déploiement automatique à chaque push sur `main`, commande `node server.js`). Hostinger mutualisé (jeudrivers.worklab.fr) a été abandonné : son CDN limite chaque IP à ~12 connexions longues puis bloque l'IP, intenable avec 100 téléphones sur le même Wi-Fi. Test de charge sur Render (`tools/charge.js`, 13 voitures × 10, depuis une IP) : 0 erreur, actions en 39 ms (médiane).
- Temps réel : Server-Sent Events (`/api/salles/{code}/flux`) pour pousser l'état, POST pour les actions. Choisi plutôt que WebSocket pour passer sans souci derrière le proxy Hostinger et se reconnecter seul sur un réseau instable.
- Le serveur fait foi (chrono, réussites, accidents). État en mémoire, perdu au redémarrage.
- Cache : le CDN d'Hostinger fait garder JS et CSS 7 jours par les navigateurs ; le serveur réécrit donc les pages HTML (jamais en cache) pour appeler `style.css`, `widgets.js` et `app.js` avec `?v=<empreinte du contenu>` (`versionner` dans `server.js`). Tout nouveau fichier JS ou CSS chargé par une page doit être ajouté à `VERSIONS`.
- Session par onglet (`sessionStorage`) : plusieurs onglets = plusieurs joueurs pour tester.
- Français uniquement, charte WORKLAB (texte bleu #1226AA, corail #FF8672, vert d'eau #3BD4AE, Nunito).
- Contenus modifiables dans `content/` (commandes et consignes, réglages).
- Graphismes (13/11/2026) : commandes dessinées en SVG dans `public/widgets.js` (pas d'images, pas d'emoji), 3 couleurs de la charte au plus ; la voiture sur la route suit volant, clignotant, phares et warnings (`vue.voiture`). Démonstration : `/atelier.html`. Les éléments SVG se déplacent par l'attribut `transform` animé en JS (les transitions CSS sur SVG se sont montrées peu fiables).

## Étapes
1. **V1 (13/11/2026)** : salles par code à 4 chiffres, sans lien avec les équipes du séminaire, pour tester le jeu.
2. **Voitures d'équipe (28/11/2026)** : l'appli PHP (`/voiture`) redirige vers `/#jeton=…`, un laissez-passer (signature HMAC-SHA256 facultative : clé `PERMIS_SECRET` = `jeu.secret` de l'appli, des deux côtés ou nulle part ; Sacha y a renoncé le 28/11/2026, pas d'enjeu de triche) avec participant, prénom, équipe, nom d'équipe et adresse de l'appli, valable 12 h (`src/permis.js`). `POST /api/equipe/entrer` place le joueur dans la salle `E{id équipe}` (créée au premier arrivé ; un participant qui revient retrouve sa place). Dans une voiture d'équipe : n'importe quel membre démarre, un retardataire attend la partie suivante, un vrai bouton « Retour au Permis de manager » avec une flèche de demi-tour ramène à l'appli. Quand l'animateur ferme la séquence dans l'appli, on ne peut plus démarrer ni relancer (`GET {appli}/api/voiture/etat`, relu toutes les 10 s et à chaque départ ; appli injoignable = dernier état connu ; la partie en cours va à son terme mais son score n'est plus pris). À chaque fin de route, le jeu envoie `{t, score, niveau, distance, ts}` (signé par l'en-tête `X-Signature` si la clé existe) à `{appli}/api/voiture/score` ; l'appli garde le meilleur essai (409 si la séquence est fermée). Le mode salle par code reste disponible pour les tests.

## Tests
```bash
npm start                                         # http://localhost:3000
node tools/simulation.js http://localhost:3000 6 0.9 40   # robots
JETONS=jeton1,jeton2 node tools/simulation.js http://localhost:3000 2 1 20   # robots dans une voiture d'équipe
```
Test avec l'appli : `php -S localhost:8000 …` dans driversmanagers avec `jeu.url` = `http://localhost:3100` (et la même clé si on en met une), et `PORT=3100 npm start` ici.
