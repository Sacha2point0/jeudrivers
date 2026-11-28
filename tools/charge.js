'use strict';

/*
 * Test de charge : plusieurs voitures jouent en même temps, comme le jour J.
 * Chaque robot ouvre le même flux temps réel qu'un téléphone et agit comme
 * un joueur (délai humain, quelques oublis). Les parties perdues sont relancées.
 * Rien n'est envoyé à l'appli du séminaire (salles par code, sans équipe).
 *
 *   node tools/charge.js [adresse] [voitures] [joueurs par voiture] [durée en s] [taux de réussite]
 *   node tools/charge.js https://jeudrivers.worklab.fr 13 10 180 0.92
 *
 * ATTENTION (28/11/2026) : lancé sur jeudrivers.worklab.fr depuis une seule adresse IP, ce test
 * a déclenché la protection anti-robots d'Hostinger (CDN hcdn : ~12 connexions longues par IP,
 * puis 403 et adresse bloquée sur tous les sites du compte). Ne pas le relancer sur Hostinger
 * sans l'avoir prévu ; en local, aucun problème.
 *
 * Mesures : temps de réponse des actions, délai entre deux mises à jour reçues
 * par un téléphone (le serveur en pousse au moins une par seconde en partie),
 * coupures du flux, erreurs.
 */
const COMMANDES = require('../content/commandes');

const ADRESSE = (process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
const VOITURES = Number(process.argv[3] || 10);
const PAR_VOITURE = Number(process.argv[4] || 10);
const DUREE = Number(process.argv[5] || 120) * 1000;
const TAUX = Number(process.argv[6] || 0.92);

const PAR_TEXTE = new Map();
for (const c of COMMANDES) {
  if (c.type === 'choix') for (const v of c.valeurs) PAR_TEXTE.set(v.consigne, { commande: c.id, valeur: v.id });
  else for (const t of c.consignes) PAR_TEXTE.set(t, { commande: c.id, valeur: null });
}

const stats = {
  actions: [], // temps de réponse (ms)
  erreurs: 0,
  messagesErreur: new Map(),
  ecarts: [], // délai entre deux mises à jour en partie (ms)
  coupures: 0,
  reussites: 0,
  accidents: 0,
  parties: 0,
  niveauMax: 0,
};
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));

function erreur(e) {
  stats.erreurs += 1;
  const m = String(e && e.message || e).slice(0, 80);
  stats.messagesErreur.set(m, (stats.messagesErreur.get(m) || 0) + 1);
}

async function post(chemin, corps) {
  const t0 = Date.now();
  const r = await fetch(ADRESSE + chemin, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    signal: AbortSignal.timeout(15000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erreur || `HTTP ${r.status}`);
  return { d, ms: Date.now() - t0 };
}

// Flux temps réel d'un robot ; se reconnecte comme EventSource.
async function ecouter(robot, voiture, fin) {
  while (Date.now() < fin) {
    try {
      const r = await fetch(`${ADRESSE}/api/salles/${voiture.code}/flux?joueur=${robot.joueur}`, {
        signal: AbortSignal.timeout(Math.max(1000, fin - Date.now())),
      });
      const lecteur = r.body.getReader();
      const dec = new TextDecoder();
      let tampon = '';
      for (;;) {
        const { value, done } = await lecteur.read();
        if (done) break;
        tampon += dec.decode(value, { stream: true });
        let i;
        while ((i = tampon.indexOf('\n\n')) >= 0) {
          const bloc = tampon.slice(0, i);
          tampon = tampon.slice(i + 2);
          const ligne = bloc.split('\n').find((l) => l.startsWith('data: '));
          if (!ligne) continue;
          const maintenant = Date.now();
          const vue = JSON.parse(ligne.slice(6));
          if (vue.phase === 'jeu' && robot.vue && robot.vue.phase === 'jeu' && robot.dernier) {
            stats.ecarts.push(maintenant - robot.dernier);
          }
          robot.dernier = maintenant;
          robot.vue = vue;
        }
      }
    } catch (e) {
      if (Date.now() < fin - 500) erreur(e);
    }
    if (Date.now() < fin - 500) {
      stats.coupures += 1;
      robot.dernier = null;
      await attendre(1500);
    }
  }
}

async function voiture(n, fin) {
  const robots = [];
  const { d: hote } = await post('/api/salles', { nom: `V${n} R1` });
  const v = { code: hote.code, robots };
  robots.push({ nom: 'R1', joueur: hote.joueur, traitees: new Set() });
  for (let i = 2; i <= PAR_VOITURE; i++) {
    const { d } = await post(`/api/salles/${v.code}/rejoindre`, { nom: `V${n} R${i}` });
    robots.push({ nom: `R${i}`, joueur: d.joueur, traitees: new Set() });
  }
  for (const r of robots) ecouter(r, v, fin);
  await attendre(1500);

  let derniereFin = 0;
  while (Date.now() < fin) {
    await attendre(100);
    const vue = robots[0].vue;
    if (!vue) continue;
    // Départ, puis relance après chaque fin de route.
    if (vue.phase !== 'jeu' && Date.now() - derniereFin > 4000) {
      derniereFin = Date.now();
      if (vue.phase === 'fin' && vue.partie) {
        stats.parties += 1;
        stats.niveauMax = Math.max(stats.niveauMax, vue.partie.niveau);
      }
      // Premier départ par l'hôte ; ensuite n'importe qui relance.
      const lanceur = vue.phase === 'attente' ? robots[0] : robots[Math.floor(Math.random() * robots.length)];
      post(`/api/salles/${v.code}/lancer`, { joueur: lanceur.joueur })
        .then(({ ms }) => stats.actions.push(ms)).catch(erreur);
      continue;
    }
    for (const r of robots) {
      const c = r.vue && r.vue.consigne;
      if (!c || r.traitees.has(c.num)) continue;
      r.traitees.add(c.num);
      const cible = PAR_TEXTE.get(c.texte);
      const prop = cible && robots.find((x) => x.vue && (x.vue.commandes || []).some((k) => k.id === cible.commande));
      if (!prop) continue;
      if (Math.random() > TAUX) { stats.accidents += 1; continue; }
      // Délai humain : on entend la consigne, on trouve la commande.
      const delai = Math.min(c.restant - 300, 800 + Math.random() * 2200);
      setTimeout(() => {
        post(`/api/salles/${v.code}/action`, { joueur: prop.joueur, ...cible })
          .then(({ ms }) => { stats.actions.push(ms); stats.reussites += 1; })
          .catch(erreur);
      }, Math.max(100, delai));
    }
  }
}

function centile(liste, p) {
  if (!liste.length) return 0;
  const l = liste.slice().sort((a, b) => a - b);
  return l[Math.min(l.length - 1, Math.floor((p / 100) * l.length))];
}

async function principal() {
  console.log(`${VOITURES} voitures × ${PAR_VOITURE} joueurs = ${VOITURES * PAR_VOITURE} téléphones simulés sur ${ADRESSE}, pendant ${DUREE / 1000} s.`);
  const fin = Date.now() + DUREE;
  const depart = Date.now();
  const suivi = setInterval(() => {
    const s = Math.round((Date.now() - depart) / 1000);
    console.log(`${s} s · actions ${stats.actions.length} (p95 ${centile(stats.actions, 95)} ms) · erreurs ${stats.erreurs} · coupures ${stats.coupures}`);
  }, 15000);
  // Les voitures arrivent en quelques secondes, comme dans la salle.
  const taches = [];
  for (let n = 1; n <= VOITURES; n++) {
    taches.push(voiture(n, fin).catch((e) => { erreur(e); console.log(`Voiture ${n} : ${e.message}`); }));
    await attendre(300);
  }
  await Promise.all(taches);
  clearInterval(suivi);
  await attendre(1500);

  console.log('\n--- Bilan ---');
  console.log(`Actions envoyées : ${stats.actions.length} · temps de réponse médian ${centile(stats.actions, 50)} ms, 95 % sous ${centile(stats.actions, 95)} ms, pire ${centile(stats.actions, 100)} ms`);
  console.log(`Mises à jour en partie : écart médian ${centile(stats.ecarts, 50)} ms, 99 % sous ${centile(stats.ecarts, 99)} ms, pire ${centile(stats.ecarts, 100)} ms`);
  console.log(`Consignes réussies ${stats.reussites}, oubliées volontairement ${stats.accidents}, fins de route ${stats.parties}, niveau max ${stats.niveauMax}`);
  console.log(`Coupures du flux : ${stats.coupures} · erreurs : ${stats.erreurs}`);
  for (const [m, n] of stats.messagesErreur) console.log(`  ${n} × ${m}`);
  process.exit(0);
}

principal().catch((e) => { console.error(e); process.exit(1); });
