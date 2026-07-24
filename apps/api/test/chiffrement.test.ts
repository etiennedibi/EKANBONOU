/**
 * Chiffrement des pièces justificatives.
 *
 * Ce que ces tests protègent : une pièce d'identité d'actionnaire quitte le
 * serveur pour un hébergeur situé hors de Côte d'Ivoire. Si le chiffrement est
 * défaillant, le document est lisible par l'hébergeur, par un intermédiaire, ou
 * par quiconque accède au stockage. Ces tests n'ont pas besoin de base ni de
 * réseau : ils tournent partout.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  ErreurChiffrement,
  LONGUEUR_CLE,
  LONGUEUR_IV,
  LONGUEUR_TAG,
  chiffrer,
  dechiffrer,
  lireCle,
} from '../src/modules/documents/chiffrement';

const cle = randomBytes(LONGUEUR_CLE);
const autreCle = randomBytes(LONGUEUR_CLE);

describe('Lecture de la clé', () => {
  it('accepte une clé de 32 octets en hexadécimal', () => {
    assert.equal(lireCle(cle.toString('hex')).length, LONGUEUR_CLE);
  });

  it('refuse une clé absente', () => {
    assert.throws(() => lireCle(undefined), ErreurChiffrement);
  });

  it('refuse une clé trop courte', () => {
    assert.throws(() => lireCle(randomBytes(16).toString('hex')), ErreurChiffrement);
  });
});

describe('Aller-retour', () => {
  it('restitue exactement le contenu déposé', () => {
    const original = Buffer.from("Carte nationale d'identité — ALLANGBA Oka Dominique", 'utf8');
    assert.deepEqual(dechiffrer(chiffrer(original, cle), cle), original);
  });

  it('traite un fichier binaire volumineux', () => {
    const original = randomBytes(3 * 1024 * 1024);
    assert.deepEqual(dechiffrer(chiffrer(original, cle), cle), original);
  });

  it('traite un fichier vide', () => {
    const vide = Buffer.alloc(0);
    assert.deepEqual(dechiffrer(chiffrer(vide, cle), cle), vide);
  });
});

describe('Confidentialité', () => {
  it('ne laisse aucune trace lisible du contenu', () => {
    const secret = 'NUMERO-CNI-CI-0123456789';
    const objet = chiffrer(Buffer.from(`Piece d'identite ${secret}`, 'utf8'), cle);
    assert.ok(
      !objet.toString('latin1').includes(secret),
      'le contenu en clair ne doit pas apparaître dans l’objet stocké',
    );
  });

  it('produit deux objets différents pour un même fichier', () => {
    // L'IV est tiré au hasard à chaque dépôt : deux dépôts du même document ne
    // doivent pas être reconnaissables par simple comparaison des octets.
    const contenu = Buffer.from('acte de cession', 'utf8');
    assert.notDeepEqual(chiffrer(contenu, cle), chiffrer(contenu, cle));
  });

  it('porte un en-tête de la longueur attendue', () => {
    const contenu = Buffer.from('x'.repeat(100), 'utf8');
    assert.equal(chiffrer(contenu, cle).length, LONGUEUR_IV + LONGUEUR_TAG + 100);
  });
});

describe('Intégrité', () => {
  it('refuse de déchiffrer avec une autre clé', () => {
    const objet = chiffrer(Buffer.from('confidentiel', 'utf8'), cle);
    assert.throws(() => dechiffrer(objet, autreCle), ErreurChiffrement);
  });

  it('détecte une altération du contenu chiffré', () => {
    const objet = chiffrer(Buffer.from('montant : 5 880 000 FCFA', 'utf8'), cle);
    const altere = Buffer.from(objet);
    altere.writeUInt8(altere.readUInt8(altere.length - 1) ^ 0xff, altere.length - 1);
    assert.throws(() => dechiffrer(altere, cle), ErreurChiffrement);
  });

  it('détecte une altération du vecteur d’initialisation', () => {
    const objet = chiffrer(Buffer.from('contenu', 'utf8'), cle);
    const altere = Buffer.from(objet);
    altere.writeUInt8(altere.readUInt8(0) ^ 0xff, 0);
    assert.throws(() => dechiffrer(altere, cle), ErreurChiffrement);
  });

  it('détecte une altération du tag d’authentification', () => {
    const objet = chiffrer(Buffer.from('contenu', 'utf8'), cle);
    const altere = Buffer.from(objet);
    altere.writeUInt8(altere.readUInt8(LONGUEUR_IV) ^ 0xff, LONGUEUR_IV);
    assert.throws(() => dechiffrer(altere, cle), ErreurChiffrement);
  });

  it('refuse un objet tronqué', () => {
    assert.throws(() => dechiffrer(randomBytes(10), cle), ErreurChiffrement);
  });
});
