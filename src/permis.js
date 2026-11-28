'use strict';

/*
 * Lien avec l'appli « Le permis de manager » (PHP, dépôt driversmanagers).
 *
 * L'appli remet à chaque participant un laissez-passer : prénom, équipe, adresse
 * de l'appli. Le jeu place le participant dans la voiture de son équipe.
 * À la fin de chaque partie d'équipe, le jeu renvoie le score à l'appli ; l'appli
 * garde le meilleur essai.
 *
 * Clé partagée facultative (PERMIS_SECRET = jeu.secret de l'appli) : Sacha y a
 * renoncé le 28/11/2026 (pas d'enjeu de triche). Renseignée des deux côtés, elle
 * fait signer et vérifier laissez-passer et scores (HMAC-SHA256).
 */
const crypto = require('crypto');

const SECRET = process.env.PERMIS_SECRET || '';
// Facultatif : adresse de l'appli imposée (sinon celle indiquée dans le laissez-passer).
const URL_APPLI = (process.env.PERMIS_URL || '').replace(/\/+$/, '');

function signe() {
  return SECRET.length > 0;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Renvoie le contenu du laissez-passer, ou lève une erreur lisible.
function verifierJeton(jeton) {
  const [charge, signature] = String(jeton || '').split('.');
  if (!charge) throw new Error('Laissez-passer illisible : repasse par l’application du séminaire.');
  if (signe()) {
    const attendue = b64url(crypto.createHmac('sha256', SECRET).update(charge).digest());
    const a = Buffer.from(signature || '');
    const b = Buffer.from(attendue);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('Laissez-passer refusé : repasse par l’application du séminaire.');
    }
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
  if (!appli) return;
  const corps = JSON.stringify({
    t: equipe,
    score: partie.score,
    niveau: partie.niveau,
    distance: Math.round(partie.distance),
    ts: Math.floor(Date.now() / 1000),
  });
  const entetes = { 'Content-Type': 'application/json' };
  if (signe()) entetes['X-Signature'] = crypto.createHmac('sha256', SECRET).update(corps).digest('hex');
  for (let essai = 1; essai <= 3; essai++) {
    try {
      const res = await fetch(appli + '/api/voiture/score', {
        method: 'POST',
        headers: entetes,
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

// La séquence « En voiture ! » est-elle ouverte dans l'appli ? true, false, ou null si l'appli ne répond pas.
async function sequenceOuverte(appli) {
  if (!appli) return null;
  try {
    const res = await fetch(appli + '/api/voiture/etat', { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const d = await res.json();
    return typeof d.ouvert === 'boolean' ? d.ouvert : null;
  } catch {
    return null;
  }
}

module.exports = { signe, verifierJeton, envoyerScore, sequenceOuverte };
