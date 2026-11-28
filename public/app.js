'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const CLE = 'enVoiture';

  // La session est gardée par onglet : on peut tester à plusieurs onglets sur un même ordinateur.
  let session = lireSession();
  let source = null;
  let vue = null;
  let signatureCommandes = '';
  let numConsigne = null;
  let echeance = 0;
  let dureeConsigne = 1;
  let dernierEvenement = null;
  let enAccident = false;

  function lireSession() {
    try { return JSON.parse(sessionStorage.getItem(CLE)) || null; } catch { return null; }
  }
  function ecrireSession(s) {
    session = s;
    try {
      if (s) sessionStorage.setItem(CLE, JSON.stringify(s));
      else sessionStorage.removeItem(CLE);
    } catch { /* stockage indisponible : la session reste en mémoire */ }
  }

  async function appel(chemin, corps) {
    const res = await fetch(chemin, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corps || {}),
    });
    const donnees = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(donnees.erreur || 'Le serveur ne répond pas.');
    return donnees;
  }

  function afficher(ecran) {
    for (const id of ['accueil', 'attente', 'jeu', 'fin']) $('ecran-' + id).hidden = id !== ecran;
  }

  // ---------- Accueil ----------

  const codeDansAdresse = (location.pathname.match(/^\/(\d{4})$/) || [])[1]
    || new URLSearchParams(location.search).get('code');
  if (codeDansAdresse) $('code').value = codeDansAdresse;
  try { $('nom').value = localStorage.getItem(CLE + '.nom') || ''; } catch { /* rien */ }

  $('form-accueil').addEventListener('submit', async (e) => {
    e.preventDefault();
    const action = e.submitter ? e.submitter.dataset.action : 'rejoindre';
    const nom = $('nom').value.trim();
    const code = $('code').value.trim();
    $('erreur-accueil').textContent = '';
    if (!nom) { $('erreur-accueil').textContent = 'Indique ton prénom.'; return; }
    if (action === 'rejoindre' && !/^\d{4}$/.test(code)) {
      $('erreur-accueil').textContent = 'Saisis le code à 4 chiffres, ou crée une nouvelle partie.';
      return;
    }
    try { localStorage.setItem(CLE + '.nom', nom); } catch { /* rien */ }
    try {
      const r = action === 'creer'
        ? await appel('/api/salles', { nom })
        : await appel(`/api/salles/${code}/rejoindre`, { nom });
      ecrireSession({ code: r.code, joueur: r.joueur });
      history.replaceState(null, '', '/' + r.code);
      connecter();
    } catch (err) {
      $('erreur-accueil').textContent = err.message;
    }
  });

  // ---------- Entrée par l'application du séminaire ----------
  // L'appli « Le permis de manager » ouvre le jeu avec un laissez-passer signé
  // (#jeton=…) : le joueur arrive directement dans la voiture de son équipe.

  async function entrerAvecJeton(jeton) {
    history.replaceState(null, '', '/');
    afficher('attente');
    $('attente-surtitre').textContent = 'Connexion à la voiture de ton équipe…';
    $('attente-code').textContent = '';
    try {
      const r = await appel('/api/equipe/entrer', { jeton });
      ecrireSession({ code: r.code, joueur: r.joueur });
      history.replaceState(null, '', '/' + r.code);
      connecter();
    } catch (err) {
      quitterLocalement(err.message);
    }
  }

  // ---------- Connexion temps réel ----------

  function connecter() {
    if (source) source.close();
    if (!session) { afficher('accueil'); return; }
    source = new EventSource(`/api/salles/${session.code}/flux?joueur=${encodeURIComponent(session.joueur)}`);
    source.onmessage = (e) => rendre(JSON.parse(e.data));
    source.addEventListener('erreur', () => quitterLocalement());
    source.onerror = () => {
      // EventSource se reconnecte tout seul ; si la salle a disparu, le serveur renvoie 404.
      if (source.readyState === EventSource.CLOSED) setTimeout(verifierSalle, 1500);
    };
  }

  async function verifierSalle() {
    if (!session) return;
    const res = await fetch(`/api/salles/${session.code}/flux?joueur=x`, { method: 'HEAD' }).catch(() => null);
    if (res && res.status === 404) quitterLocalement('Cette partie n’existe plus.');
    else connecter();
  }

  function quitterLocalement(message) {
    if (source) source.close();
    source = null;
    ecrireSession(null);
    vue = null;
    signatureCommandes = '';
    history.replaceState(null, '', '/');
    afficher('accueil');
    $('erreur-accueil').textContent = typeof message === 'string' ? message : '';
  }

  async function quitter() {
    const retour = vue && vue.equipe && vue.equipe.retour;
    if (session) await appel(`/api/salles/${session.code}/quitter`, { joueur: session.joueur }).catch(() => {});
    quitterLocalement();
    if (retour) location.href = retour; // voiture d'équipe : retour à « Mon espace »
  }
  $('bouton-quitter').addEventListener('click', quitter);
  $('bouton-quitter-fin').addEventListener('click', quitter);

  async function lancer(erreurId) {
    $(erreurId).textContent = '';
    try { await appel(`/api/salles/${session.code}/lancer`, { joueur: session.joueur }); }
    catch (err) { $(erreurId).textContent = err.message; }
  }
  $('bouton-lancer').addEventListener('click', () => lancer('erreur-attente'));
  $('bouton-rejouer').addEventListener('click', () => lancer('erreur-fin'));

  // ---------- Rendu ----------

  // Flèche de retour (demi-tour vers la gauche), dans le bouton qui ramène à l'appli du séminaire.
  const ICONE_RETOUR = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M8 4 L3 9 L8 14" fill="none" stroke="#1226AA" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.5 9 H14 A5.5 5.5 0 0 1 14 20 H9" fill="none" stroke="#1226AA" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function rendre(v) {
    vue = v;
    const equipe = !!v.equipe;
    // Voiture d'équipe : vrai bouton pour revenir à l'appli du séminaire.
    for (const id of ['bouton-quitter', 'bouton-quitter-fin']) {
      const libelle = equipe ? 'retour' : 'quitter';
      if ($(id).dataset.libelle === libelle) continue;
      $(id).dataset.libelle = libelle;
      $(id).className = equipe ? 'bouton bouton-retour' : 'lien';
      if (equipe) $(id).innerHTML = ICONE_RETOUR + '<span>Retour au Permis de manager</span>';
      else $(id).textContent = 'Quitter la partie';
    }
    traiterEvenements(v.evenements);
    // Retardataire dans la voiture d'une équipe : il attend la fin de la partie en cours.
    if (v.phase === 'jeu' && v.partie && !v.partie.joue) rendreAttente(v, true);
    else if (v.phase === 'attente') rendreAttente(v);
    else if (v.phase === 'jeu') rendreJeu(v);
    else rendreFin(v);
  }

  function rendreAttente(v, partieEnCours = false) {
    afficher('attente');
    signatureCommandes = '';
    const equipe = !!v.equipe;
    $('attente-surtitre').textContent = equipe ? 'La voiture de l’équipe' : 'Code de la partie';
    $('attente-code').textContent = equipe ? v.equipe.nom : v.code;
    $('attente-code').classList.toggle('nom-equipe', equipe);
    if (equipe) $('attente-aide').textContent = 'Tes coéquipiers montent à bord depuis l’application du séminaire.';
    else $('attente-adresse').textContent = location.host;
    const presents = v.joueurs.filter((j) => j.enLigne).length;
    $('attente-compte').textContent = `${v.joueurs.length} / ${v.regles.max}`;
    $('attente-joueurs').replaceChildren(...v.joueurs.map((j) => {
      const li = document.createElement('li');
      li.textContent = j.nom + (j.hote && !equipe ? ' · hôte' : '') + (j.moi ? ' (toi)' : '');
      if (j.moi) li.classList.add('moi');
      if (!j.enLigne) li.classList.add('absent');
      return li;
    }));
    // Voiture d'équipe : n'importe quel membre peut démarrer.
    const peutLancer = (equipe || v.moi.hote) && !partieEnCours && !v.ferme;
    $('bouton-lancer').hidden = !peutLancer;
    $('bouton-lancer').disabled = presents < v.regles.min;
    if (v.ferme) {
      $('attente-message').textContent = 'L’animateur a clôturé En voiture ! Retourne au Permis de manager pour la suite.';
    } else if (partieEnCours) {
      $('attente-message').textContent = 'Une partie est en cours : tu monteras dans la voiture à la prochaine.';
    } else {
      $('attente-message').textContent = peutLancer
        ? (presents < v.regles.min ? `Il faut au moins ${v.regles.min} joueurs pour partir.` : 'Tout le monde est là ? Démarrez quand vous êtes prêts.')
        : 'L’hôte va démarrer la voiture…';
    }
  }

  function rendreJeu(v) {
    afficher('jeu');
    const p = v.partie;
    // Avec une seule vie, on affiche le record de la salle à la place de l'état de la voiture.
    const uneVie = p.viesMax <= 1;
    $('jeu-vies').hidden = uneVie;
    $('jeu-record').hidden = !uneVie;
    $('jeu-record-score').textContent = v.record ? v.record.score : '–';
    if (!uneVie && $('jeu-vies').dataset.accidents !== String(p.accidents)) {
      $('jeu-vies').dataset.accidents = p.accidents;
      const jauge = etatVoiture(p.accidents, p.viesMax);
      $('jeu-vies').innerHTML = '<span class="etat-libelle">État</span>' + jauge;
      $('voile-etat').innerHTML = jauge;
      $('jeu-vies').setAttribute('aria-label', `État de la voiture : ${p.accidents} accident${p.accidents > 1 ? 's' : ''} sur ${p.viesMax}`);
    }
    rendreVoiture(v.voiture || {}, p.accidents);
    $('jeu-score').textContent = p.score;
    $('jeu-vitesse').textContent = p.vitesse;
    $('jeu-distance').textContent = formaterDistance(p.distance);
    const route = $('route');
    route.style.setProperty('--duree', (24 / p.vitesse).toFixed(2) + 's');
    route.classList.toggle('arret', p.accident > 0);

    // Accident en cours
    const accident = p.accident > 0;
    $('voile-accident').hidden = !accident;
    if (accident) {
      $('voile-texte').textContent = p.messageAccident;
      const restants = p.viesMax - p.accidents;
      $('voile-compte').textContent = p.perdu
        ? `${p.accidents}e accident : la voiture est hors d’usage.`
        : `Accident ${p.accidents} sur ${p.viesMax} · encore ${restants} avant l’arrêt`;
      $('voile-suite').textContent = p.perdu ? 'La route s’arrête ici.' : 'La voiture est abîmée, mais on repart dans un instant…';
    }
    if (accident && !enAccident) {
      vibrer([200, 80, 200]);
      const ecran = $('ecran-jeu');
      ecran.classList.remove('secousse'); void ecran.offsetWidth; ecran.classList.add('secousse');
    }
    enAccident = accident;

    // Consigne
    const c = v.consigne;
    const bloc = $('consigne');
    if (c) {
      if (c.num !== numConsigne) {
        numConsigne = c.num;
        $('consigne-texte').textContent = c.texte;
        bloc.classList.remove('vide', 'nouvelle'); void bloc.offsetWidth; bloc.classList.add('nouvelle');
        vibrer(60);
      }
      echeance = performance.now() + c.restant;
      dureeConsigne = c.duree;
    } else if (numConsigne !== null || !bloc.classList.contains('vide')) {
      numConsigne = null;
      bloc.classList.add('vide');
      $('consigne-texte').textContent = p.joue ? 'Regarde la route…' : 'Tu regardes cette partie depuis le bord de la route.';
    }

    rendreCommandes(v.commandes);
  }

  let widgets = {};

  function rendreCommandes(commandes) {
    const zone = $('commandes');
    const signature = commandes.map((c) => c.id).join(',');
    if (signature !== signatureCommandes) {
      signatureCommandes = signature;
      widgets = {};
      zone.dataset.n = commandes.length;
      zone.replaceChildren(...commandes.map((c) => {
        const bloc = document.createElement('div');
        bloc.className = 'commande';
        bloc.dataset.commande = c.id;
        const titre = document.createElement('p');
        titre.className = 'commande-nom';
        titre.textContent = c.nom;
        const w = Widgets.creer(c, (valeur) => agir(c.id, valeur));
        widgets[c.id] = w;
        bloc.append(titre, w.el);
        return bloc;
      }));
    }
    for (const c of commandes) if (c.type === 'choix' && widgets[c.id]) widgets[c.id].maj(c.valeur);
  }

  // La voiture sur la route suit le volant, le clignotant, les phares et les warnings.
  const DECALAGE_VOLANT = { gauche_toute: [-30, -16], gauche: [-14, -7], droit: [0, 0], droite: [14, 7], droite_toute: [30, 16] };
  function rendreVoiture(etat, accidents = 0) {
    const voiture = $('voiture');
    // À chaque accident, la voiture s'abîme un peu plus (3 niveaux de dégâts dessinés dans
    // index.html, répartis sur les accidents qui laissent la route continuer).
    const max = vue && vue.partie ? vue.partie.viesMax : 3;
    const niveau = accidents ? Math.min(3, Math.ceil((accidents * 3) / Math.max(1, max - 1))) : 0;
    for (let i = 1; i <= 3; i++) voiture.classList.toggle('degat-' + i, niveau >= i);
    const [x, a] = DECALAGE_VOLANT[etat.volant] || [0, 0];
    voiture.style.transform = `translateX(${x}px) rotate(${a}deg)`;
    voiture.classList.toggle('cligno-gauche', etat.clignotant === 'gauche' || etat.warnings === 'on');
    voiture.classList.toggle('cligno-droite', etat.clignotant === 'droite' || etat.warnings === 'on');
    voiture.classList.toggle('codes', etat.phares === 'codes');
    voiture.classList.toggle('pleins', etat.phares === 'pleins');
  }

  // Jauge d'état : une petite voiture par vie, cabossée une fois l'accident passé.
  function etatVoiture(accidents, max) {
    return Array.from({ length: max }, (_, i) => MINI_VOITURE(i < accidents)).join('');
  }
  const MINI_VOITURE = (casse) => casse
    ? '<svg class="mini casse" viewBox="0 0 18 26" width="16" height="23" aria-hidden="true"><g transform="rotate(14 9 13)"><rect x="2" y="2" width="14" height="22" rx="5" fill="#FFE7E2" stroke="#1226AA" stroke-width="1.6"/><path d="M5 6 L9 11 L7 15 L11 20" fill="none" stroke="#FF8672" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>'
    : '<svg class="mini" viewBox="0 0 18 26" width="16" height="23" aria-hidden="true"><rect x="2" y="2" width="14" height="22" rx="5" fill="#3BD4AE" stroke="#1226AA" stroke-width="1.6"/><rect x="4.5" y="7" width="9" height="5" rx="1.5" fill="#1226AA"/></svg>';

  const COEUR = (plein) => `<svg viewBox="0 0 24 22" width="24" height="22" aria-hidden="true"><path d="M12 21 C5 15 1 11.5 1 7 A5.5 5.5 0 0 1 12 4.5 A5.5 5.5 0 0 1 23 7 C23 11.5 19 15 12 21 Z" fill="${plein ? '#FF8672' : '#E8EBF8'}" stroke="#1226AA" stroke-width="1.6"/></svg>`;

  function agir(commande, valeur) {
    vibrer(15);
    appel(`/api/salles/${session.code}/action`, { joueur: session.joueur, commande, valeur })
      .catch((err) => toast(err.message, 'niveau'));
  }

  function rendreFin(v) {
    afficher('fin');
    signatureCommandes = '';
    numConsigne = null;
    enAccident = false;
    $('jeu-vies').dataset.accidents = '';
    const p = v.partie;
    if (p) {
      $('fin-score').textContent = `${p.score} pts`;
      $('fin-distance').textContent = p.distance;
      $('fin-reussites').textContent = p.reussites;
      $('fin-niveau').textContent = p.niveau;
      $('fin-duree').textContent = formaterDuree(p.duree);
    }
    $('fin-cause').textContent = p && p.cause ? `Accident : ${p.cause}` : '';
    const record = p && p.record && v.essais > 1;
    $('fin-record').hidden = !(p && v.record);
    $('fin-record').textContent = record
      ? 'Nouveau record de l’équipage !'
      : (v.record ? `Record de l’équipage : ${v.record.score} pts · essai n° ${v.essais}` : '');
    $('fin-record').classList.toggle('nouveau', !!record);
    $('bouton-rejouer').hidden = !!v.ferme;
    $('fin-message').textContent = v.ferme
      ? 'L’animateur a clôturé En voiture ! Retournez au Permis de manager pour la suite.'
      : 'N’importe qui peut relancer : dites-vous quand vous êtes prêts.';
  }

  // ---------- Événements, chrono, utilitaires ----------

  function traiterEvenements(evenements) {
    if (!evenements.length) return;
    const dernier = evenements[evenements.length - 1].num;
    // Au premier affichage, on ne rejoue pas l'historique.
    if (dernierEvenement === null) { dernierEvenement = dernier; return; }
    for (const e of evenements) {
      if (e.num <= dernierEvenement) continue;
      if (e.type === 'reussite') {
        toast(e.texte);
        const bloc = $('consigne');
        bloc.classList.remove('bravo'); void bloc.offsetWidth; bloc.classList.add('bravo');
      }
      else if (e.type === 'niveau' || e.type === 'depart') toast(e.texte, 'niveau');
    }
    dernierEvenement = dernier;
  }

  function animerChrono() {
    const barre = $('chrono-barre');
    if (numConsigne !== null && vue && vue.phase === 'jeu') {
      const reste = Math.max(0, echeance - performance.now());
      const part = Math.min(1, reste / dureeConsigne);
      barre.style.width = (part * 100).toFixed(1) + '%';
      barre.classList.toggle('urgent', part < 0.33);
    }
    requestAnimationFrame(animerChrono);
  }
  requestAnimationFrame(animerChrono);

  function toast(texte, classe) {
    const t = document.createElement('div');
    t.className = 'toast' + (classe ? ' ' + classe : '');
    t.textContent = texte;
    $('toasts').append(t);
    setTimeout(() => t.remove(), 2300);
  }

  function vibrer(motif) {
    if (navigator.vibrate) { try { navigator.vibrate(motif); } catch { /* rien */ } }
  }

  function formaterDistance(m) {
    return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(2).replace('.', ',')} km`;
  }

  function formaterDuree(s) {
    const min = Math.floor(s / 60);
    return min ? `${min} min ${String(s % 60).padStart(2, '0')}` : `${s} s`;
  }

  const jetonAdresse = () => (location.hash.match(/^#jeton=([\w.-]+)$/) || [])[1];
  // Laissez-passer reçu alors que la page du jeu était déjà ouverte : simple changement d'ancre.
  window.addEventListener('hashchange', () => {
    const j = jetonAdresse();
    if (j) entrerAvecJeton(j);
  });
  const jeton = jetonAdresse();
  if (jeton) entrerAvecJeton(jeton);
  else connecter();
})();
