import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Chiffrement des pièces justificatives.
 *
 * AES-256-GCM : chiffrement authentifié. Le tag garantit qu'un objet altéré
 * chez l'hébergeur est détecté au déchiffrement plutôt que restitué corrompu.
 *
 * Format d'un objet :
 *   [ 12 octets IV | 16 octets tag | contenu chiffré ]
 *
 * L'IV est tiré au hasard à chaque dépôt : deux fichiers identiques produisent
 * deux objets différents, ce qui empêche de reconnaître un contenu connu par
 * simple comparaison des octets stockés.
 */

export const ALGORITHME = 'aes-256-gcm';
export const LONGUEUR_IV = 12;
export const LONGUEUR_TAG = 16;
export const LONGUEUR_CLE = 32;

export class ErreurChiffrement extends Error {}

/** Lit la clé depuis sa forme hexadécimale et vérifie sa longueur. */
export function lireCle(hex: string | undefined): Buffer {
  if (!hex) throw new ErreurChiffrement('Clé de chiffrement absente.');
  const cle = Buffer.from(hex, 'hex');
  if (cle.length !== LONGUEUR_CLE) {
    throw new ErreurChiffrement(
      `Clé de chiffrement invalide : ${LONGUEUR_CLE} octets attendus en hexadécimal, ${cle.length} reçus.`,
    );
  }
  return cle;
}

export function chiffrer(contenu: Buffer, cle: Buffer): Buffer {
  const iv = randomBytes(LONGUEUR_IV);
  const cipher = createCipheriv(ALGORITHME, cle, iv);
  const chiffre = Buffer.concat([cipher.update(contenu), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), chiffre]);
}

export function dechiffrer(objet: Buffer, cle: Buffer): Buffer {
  if (objet.length < LONGUEUR_IV + LONGUEUR_TAG) {
    throw new ErreurChiffrement('Objet tronqué : en-tête de chiffrement incomplet.');
  }

  const iv = objet.subarray(0, LONGUEUR_IV);
  const tag = objet.subarray(LONGUEUR_IV, LONGUEUR_IV + LONGUEUR_TAG);
  const decipher = createDecipheriv(ALGORITHME, cle, iv);
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([
      decipher.update(objet.subarray(LONGUEUR_IV + LONGUEUR_TAG)),
      decipher.final(),
    ]);
  } catch {
    // Le tag ne concorde pas : contenu altéré, ou clé différente de celle
    // ayant servi au dépôt. Dans les deux cas, ne rien restituer.
    throw new ErreurChiffrement(
      'Déchiffrement impossible : contenu altéré ou clé de chiffrement différente.',
    );
  }
}
