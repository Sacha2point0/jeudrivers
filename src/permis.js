'use strict';

/*
 * Lien avec l'appli « Le permis de manager » (PHP, dépôt driversmanagers).
 *
 * L'appli remet à chaque participant un laissez-passer signé (HMAC-SHA256 avec
 * la clé partagée PERMIS_SECRET) : prénom, équipe, adresse de l'appli. Le jeu le
 * vérifie et place le participant dans la voiture de son équipe.
 * À la fin de chaque partie d'équipe, le jeu renvoie le score à l'appli, signé
 * avec la même clé ; l'appli garde le meilleur essai.
 */
const crypto = require('crypto');

const SECRET = process.env.PERMIS_SECRET || '';
// Facultatif : adresse de l'appli imposée (sinon celle indiquée dans le laissez-passer).
const URL_APPLI = (process.env.PERMIS_URL || '').replace(/\/+$/, '');

function actif() {
  return SECRET.length > 0;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Renvoie le contenu du laissez-passer, ou lève une erreur lisible.
function verifierJeton(jeton) {
  if (!actif()) throw new Error('Le jeu n’est pas relié à l’application du séminaire.');
  const [charge, signature] = String(jeton || '').split('.');
  if (!charge || !signature) throw new Error('Laissez-passer illisible : repasse par l’application du séminaire.');
  const attendue = b64url(crypto.createHmac('sha256', SECRET).update(charge).digest());
  const a = Buffer.from(signature);
  const b = Buffer.from(attendue);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Laissez-passer refusé : repasse par l’application du séminaire.');
  }
  let d;
  try {
    d = JSON.parse(Buffer.from(charge.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    throw new Error('Laissez-passer illisible : repasse par l’application du séminaire.');
  }
  if (!d || !d.t || !d.p || Date.now() / 1000 > Number(d.exp || 0)) {
    throw new Error('Laissez-passer expiré : repasse par l’application du séminaire.');
  }
  return {
    participant: String(d.p),
    prenom: String(d.n || 'Joueur').replace(/\s+/g, ' ').trim().slice(0, 20) || 'Joueur',
    equipe: Number(d.t),
    nomEquipe: String(d.e || 'Mon équipe').slice(0, 40),
    appli: URL_APPLI || String(d.a || '').replace(/\/+$/, ''),
  };
}

// Envoie le résultat d'une partie terminée. Les erreurs sont journalisées, jamais bloquantes.
async function envoyerScore(appli, equipe, partie) {
  if (!actif() || !appli) return;
  const corps = JSON.stringify({
    t: equipe,
    score: partie.score,
    niveau: partie.niveau,
    distance: Math.round(partie.distance),
    ts: Math.floor(Date.now() / 1000),
  });
  const signature = crypto.createHmac('sha256', SECRET).update(corps).digest('hex');
  for (let essai = 1; essai <= 3; essai++) {
    try {
      const res = await fetch(appli + '/api/voiture/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
        body: corps,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok || res.status === 409) {
        if (res.status === 409) console.log(`Score de l'équipe ${equipe} non pris en compte : séquence fermée.`);
        return;
      }
      console.error(`Envoi du score de l'équipe ${equipe} : réponse ${res.status}`);
      if (res.status < 500) return;
    } catch (err) {
      console.error(`Envoi du score de l'équipe ${equipe} (essai ${essai}) : ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * essai));
  }
}

module.exports = { actif, verifierJeton, envoyerScore };
