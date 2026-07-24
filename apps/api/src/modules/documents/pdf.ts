import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Fabrique de documents PDF.
 *
 * pdf-lib et non un rendu par navigateur : Chromium sans interface consomme
 * 50 à 150 Mo par document et met plus d'une heure pour dix mille attestations,
 * là où une composition directe tient en quelques minutes. Ces documents sont
 * du texte tabulé, pas des pages web.
 *
 * Encodage : les polices standard utilisent WinAnsi, qui couvre le français.
 * L'apostrophe typographique (’) n'en fait pas partie de façon fiable : le
 * texte des documents utilise l'apostrophe droite.
 */

const VERT = rgb(0.05, 0.42, 0.29);
const NOIR = rgb(0.1, 0.11, 0.13);
const GRIS = rgb(0.42, 0.45, 0.5);
const GRIS_CLAIR = rgb(0.88, 0.89, 0.91);

const MARGE = 56;
const A4: [number, number] = [595.28, 841.89];

export interface Societe {
  denomination: string;
  forme_juridique: string;
  siege_social: string;
  ville: string;
  rccm: string | null;
  capital_fcfa: string;
  nombre_actions: number;
  valeur_nominale_fcfa: string;
}

let logoCache: Buffer | null | undefined;

function logo(): Buffer | null {
  if (logoCache !== undefined) return logoCache;
  try {
    // __dirname pointe dans dist/ après compilation : les actifs sont à la
    // racine du paquet, deux niveaux au-dessus.
    logoCache = readFileSync(join(__dirname, '..', '..', '..', 'assets', 'logo.jpeg'));
  } catch {
    logoCache = null;
  }
  return logoCache;
}

/**
 * Formatage des nombres.
 *
 * Intl.NumberFormat('fr-FR') sépare les milliers par une espace fine
 * insécable (U+202F), absente du jeu WinAnsi : elle fait échouer le rendu.
 * Elle est remplacée par une espace ordinaire dès la production du texte.
 */
export const nombreFr = (n: number | string): string =>
  new Intl.NumberFormat('fr-FR')
    .format(Number(n))
    .replace(/[\u202F\u00A0\u2007\u2009]/g, ' ');

export const fcfa = (n: number | string): string => `${nombreFr(n)} FCFA`;

export const dateLongue = (d: Date = new Date()): string =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Africa/Abidjan' }).format(d);

/** Convertit un entier en toutes lettres, en français. */
export function enLettres(n: number): string {
  if (n === 0) return 'zéro';
  const u = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
    'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
  const d = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

  const sousCent = (x: number): string => {
    if (x < 20) return u[x]!;
    const diz = Math.floor(x / 10);
    const uni = x % 10;
    if (diz === 7 || diz === 9) {
      const base = d[diz]!;
      const reste = u[10 + uni]!;
      return `${base}-${reste}`;
    }
    if (uni === 0) return d[diz]! + (diz === 8 ? 's' : '');
    if (uni === 1 && diz !== 8) return `${d[diz]!} et un`;
    return `${d[diz]!}-${u[uni]!}`;
  };

  const sousMille = (x: number): string => {
    if (x < 100) return sousCent(x);
    const cent = Math.floor(x / 100);
    const reste = x % 100;
    const prefixe = cent === 1 ? 'cent' : `${u[cent]!} cent${reste === 0 ? 's' : ''}`;
    return reste === 0 ? prefixe : `${prefixe} ${sousCent(reste)}`;
  };

  const parties: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const milliers = Math.floor((n % 1_000_000) / 1000);
  const reste = n % 1000;

  if (millions > 0) parties.push(`${millions === 1 ? 'un million' : `${sousMille(millions)} millions`}`);
  if (milliers > 0) parties.push(milliers === 1 ? 'mille' : `${sousMille(milliers)} mille`);
  if (reste > 0) parties.push(sousMille(reste));

  return parties.join(' ');
}

export interface Contexte {
  doc: PDFDocument;
  page: PDFPage;
  normale: PDFFont;
  grasse: PDFFont;
  italique: PDFFont;
  y: number;
}

export async function nouveauDocument(titre: string, auteur: string): Promise<Contexte> {
  const doc = await PDFDocument.create();
  doc.setTitle(titre);
  doc.setAuthor(auteur);
  doc.setCreator('Logiciel de gestion des actionnaires — EKANBONOU SA');
  doc.setProducer('EKANBONOU SA');
  doc.setCreationDate(new Date());

  return {
    doc,
    page: doc.addPage(A4),
    normale: await doc.embedFont(StandardFonts.Helvetica),
    grasse: await doc.embedFont(StandardFonts.HelveticaBold),
    italique: await doc.embedFont(StandardFonts.HelveticaOblique),
    y: A4[1] - MARGE,
  };
}

/** Remplace les caractères absents de WinAnsi, qui feraient échouer le rendu. */
function assainir(t: string): string {
  return (
    t
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\u2026/g, '...')
      .replace(/[\u00A0\u202F\u2007\u2009\u200A]/g, ' ')
      // Filet de securite : tout caractere hors du jeu WinAnsi ferait echouer
      // le rendu du document entier. Mieux vaut le perdre que perdre la piece.
      .replace(/[^\u0020-\u007E\u00A0-\u00FF]/g, '')
  );}

/**
 * Cellule de tableau. Toute écriture directe doit passer par ici : un nom
 * d'actionnaire contenant une apostrophe typographique ferait échouer le rendu
 * du document entier.
 */
export function cellule(
  c: Contexte,
  contenu: string,
  x: number,
  y: number,
  opts: { taille?: number; police?: 'normale' | 'grasse'; maxCar?: number } = {},
): void {
  let t = assainir(contenu);
  if (opts.maxCar && t.length > opts.maxCar) t = `${t.slice(0, opts.maxCar - 1)}.`;
  c.page.drawText(t, {
    x,
    y,
    size: opts.taille ?? 8,
    font: c[opts.police ?? 'normale'],
    color: NOIR,
  });
}

export function texte(
  c: Contexte,
  contenu: string,
  opts: {
    taille?: number;
    police?: 'normale' | 'grasse' | 'italique';
    couleur?: ReturnType<typeof rgb>;
    x?: number;
    alignement?: 'gauche' | 'centre' | 'droite';
    interligne?: number;
  } = {},
): void {
  const taille = opts.taille ?? 10.5;
  const police = c[opts.police ?? 'normale'];
  const t = assainir(contenu);

  let x = opts.x ?? MARGE;
  if (opts.alignement === 'centre') {
    x = (A4[0] - police.widthOfTextAtSize(t, taille)) / 2;
  } else if (opts.alignement === 'droite') {
    x = A4[0] - MARGE - police.widthOfTextAtSize(t, taille);
  }

  c.page.drawText(t, { x, y: c.y, size: taille, font: police, color: opts.couleur ?? NOIR });
  c.y -= opts.interligne ?? taille + 6;
}

/** Écrit un paragraphe en repliant les lignes à la largeur utile. */
export function paragraphe(c: Contexte, contenu: string, taille = 10.5): void {
  const largeur = A4[0] - 2 * MARGE;
  const mots = assainir(contenu).split(' ');
  let ligne = '';

  for (const mot of mots) {
    const essai = ligne ? `${ligne} ${mot}` : mot;
    if (c.normale.widthOfTextAtSize(essai, taille) > largeur) {
      texte(c, ligne, { taille, interligne: taille + 5 });
      ligne = mot;
    } else {
      ligne = essai;
    }
  }
  if (ligne) texte(c, ligne, { taille, interligne: taille + 5 });
}

export function espace(c: Contexte, hauteur = 12): void {
  c.y -= hauteur;
}

export function filet(c: Contexte, couleur = GRIS_CLAIR): void {
  c.page.drawLine({
    start: { x: MARGE, y: c.y },
    end: { x: A4[0] - MARGE, y: c.y },
    thickness: 0.75,
    color: couleur,
  });
  c.y -= 14;
}

/** Ligne d'un tableau libellé / valeur. */
export function champ(c: Contexte, libelle: string, valeur: string): void {
  const yLigne = c.y;
  c.page.drawText(assainir(libelle), {
    x: MARGE,
    y: yLigne,
    size: 10,
    font: c.normale,
    color: GRIS,
  });
  const v = assainir(valeur);
  c.page.drawText(v, {
    x: A4[0] - MARGE - c.grasse.widthOfTextAtSize(v, 10),
    y: yLigne,
    size: 10,
    font: c.grasse,
    color: NOIR,
  });
  c.y -= 20;
}

/** En-tête : logo, mentions légales de la société, titre du document. */
export async function entete(c: Contexte, s: Societe, titre: string): Promise<void> {
  const img = logo();
  if (img) {
    try {
      const jpg = await c.doc.embedJpg(img);
      const h = 46;
      const w = (jpg.width / jpg.height) * h;
      c.page.drawImage(jpg, { x: MARGE, y: c.y - h + 12, width: w, height: h });
    } catch {
      // Logo illisible : le document reste valide sans lui.
    }
  }

  const xTexte = A4[0] - MARGE;
  const lignes = [
    { t: s.denomination, police: c.grasse, taille: 13, couleur: VERT },
    { t: s.forme_juridique, police: c.normale, taille: 8, couleur: GRIS },
    { t: `Au capital de ${fcfa(s.capital_fcfa)}`, police: c.normale, taille: 8, couleur: GRIS },
    { t: `Siege social : ${s.siege_social}, ${s.ville}`, police: c.normale, taille: 8, couleur: GRIS },
    ...(s.rccm ? [{ t: `RCCM : ${s.rccm}`, police: c.normale, taille: 8, couleur: GRIS }] : []),
  ];

  let y = c.y;
  for (const l of lignes) {
    const t = assainir(l.t);
    c.page.drawText(t, {
      x: xTexte - l.police.widthOfTextAtSize(t, l.taille),
      y,
      size: l.taille,
      font: l.police,
      color: l.couleur,
    });
    y -= l.taille + 3;
  }

  c.y = Math.min(y, c.y - 58) - 24;
  filet(c, VERT);
  espace(c, 10);

  texte(c, titre.toUpperCase(), {
    taille: 15,
    police: 'grasse',
    alignement: 'centre',
    couleur: VERT,
    interligne: 26,
  });
}

/** Pied de page : mentions de traçabilité, sur chaque page. */
export function pied(c: Contexte, reference: string): void {
  const pages = c.doc.getPages();
  const total = pages.length;

  pages.forEach((p, i) => {
    const mention = assainir(
      `${reference} - Document genere le ${dateLongue()} - Page ${i + 1}/${total}`,
    );
    p.drawLine({
      start: { x: MARGE, y: 56 },
      end: { x: A4[0] - MARGE, y: 56 },
      thickness: 0.5,
      color: GRIS_CLAIR,
    });
    p.drawText(mention, {
      x: (A4[0] - c.normale.widthOfTextAtSize(mention, 7.5)) / 2,
      y: 42,
      size: 7.5,
      font: c.normale,
      color: GRIS,
    });
  });
}

/** Ajoute une page et réinitialise le curseur vertical. */
export function nouvellePage(c: Contexte): void {
  c.page = c.doc.addPage(A4);
  c.y = A4[1] - MARGE;
}

/** Vérifie qu'il reste de la place, sinon passe à la page suivante. */
export function assurerPlace(c: Contexte, hauteur: number): void {
  if (c.y - hauteur < 80) nouvellePage(c);
}

export { MARGE, A4, VERT, NOIR, GRIS, GRIS_CLAIR };
