import { Injectable } from '@nestjs/common';
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';
import { chargerConfig } from '../../config';

/**
 * Carte d'actionnaire — traitement « institution » (vert Ekanbonou et laiton).
 *
 * Composée avec pdf-lib, comme les autres documents. La carte est dessinée au
 * format CR80 (85,6 × 54 mm), recto et verso, centrée sur une page A4 avec des
 * repères de découpe — imprimable au bureau, à découper et plastifier, ou à
 * confier à un fabricant de cartes.
 *
 * Le QR encode l'URL de l'espace personnel : la carte ne fige aucun chiffre qui
 * vieillit, elle renvoie à la fiche en ligne, toujours à jour.
 */

const MM = 2.834645; // 1 mm en points PDF
const CARTE_L = 85.6 * MM;
const CARTE_H = 54 * MM;

const VERT_FOND = rgb(0.024, 0.188, 0.122); // #06301f
const VERT_HAUT = rgb(0.039, 0.325, 0.227); // #0a533a
const BRASS = rgb(0.765, 0.604, 0.271); // #c39a45
const BRASS_CLAIR = rgb(0.902, 0.804, 0.514); // #e6cd83
const IVOIRE = rgb(0.953, 0.937, 0.894); // #f3efe4
const IVOIRE_DOUX = rgb(0.78, 0.79, 0.76);

interface Fiche {
  numero: string;
  matricule: string;
  nom: string;
  prenoms: string | null;
  raison_sociale: string | null;
  date_entree: Date | null;
}

@Injectable()
export class CarteService {
  private readonly config = chargerConfig();
  private logo: Buffer | null | undefined;

  constructor(private readonly db: DatabaseService) {}

  private lireLogo(): Buffer | null {
    if (this.logo !== undefined) return this.logo;
    try {
      this.logo = readFileSync(join(__dirname, '..', '..', '..', 'assets', 'logo.jpeg'));
    } catch {
      this.logo = null;
    }
    return this.logo;
  }

  private assainir(t: string): string {
    return t
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/[^ -~ -ÿ]/g, '');
  }

  async carte(actionnaireId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const a = await this.db.queryUn<Fiche>(
      `select numero, matricule, nom, prenoms, raison_sociale, date_entree
         from actionnaires where id = $1`,
      [actionnaireId],
    );
    if (!a) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

    const nom = a.raison_sociale ?? [a.nom, a.prenoms].filter(Boolean).join(' ');
    const annee = a.date_entree ? new Date(a.date_entree).getFullYear() : new Date().getFullYear();
    const urlFiche = `${this.config.CARTE_URL_BASE}/a/${a.matricule}`;

    // QR de l'URL, en PNG, correction d'erreur moyenne (résiste à l'usure).
    const qrPng = await QRCode.toBuffer(urlFiche, {
      errorCorrectionLevel: 'M',
      margin: 0,
      width: 240,
      color: { dark: '#06301f', light: '#ffffff' },
    });

    const doc = await PDFDocument.create();
    doc.setTitle(`Carte d'actionnaire ${a.matricule}`);
    doc.setAuthor('EKANBONOU SA');
    doc.setSubject(`Actionnaire ${a.numero}`);

    const normale = await doc.embedFont(StandardFonts.Helvetica);
    const grasse = await doc.embedFont(StandardFonts.HelveticaBold);
    const mono = await doc.embedFont(StandardFonts.CourierBold);
    const qr = await doc.embedPng(qrPng);
    const logoImg = this.lireLogo() ? await doc.embedJpg(this.lireLogo()!) : null;

    // A4 portrait, recto et verso empilés et centrés.
    const A4: [number, number] = [595.28, 841.89];
    const page = doc.addPage(A4);
    const x = (A4[0] - CARTE_L) / 2;
    const yRecto = A4[1] - 150 - CARTE_H;
    const yVerso = yRecto - CARTE_H - 70;

    this.reperes(page, x, yRecto);
    this.reperes(page, x, yVerso);

    page.drawText('Carte d’actionnaire — EKANBONOU SA', {
      x,
      y: A4[1] - 90,
      size: 15,
      font: grasse,
      color: rgb(0.05, 0.32, 0.22),
    });
    page.drawText(`${nom}  ·  ${a.matricule}`, {
      x,
      y: A4[1] - 110,
      size: 10,
      font: normale,
      color: rgb(0.4, 0.44, 0.42),
    });

    this.recto(page, x, yRecto, { grasse, normale, mono }, { nom, matricule: a.matricule, annee }, qr, logoImg);
    this.verso(page, x, yVerso, { grasse, normale, mono }, a.matricule);

    this.legende(page, x, yVerso - 24, normale);

    await this.db.query(
      `insert into journal_audit (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, 'document.carte', 'actionnaires', $3, $4::jsonb)`,
      [par.id, par.role, actionnaireId, JSON.stringify({ matricule: a.matricule })],
    );

    return Buffer.from(await doc.save());
  }

  // --- Recto -----------------------------------------------------------------

  private recto(
    page: PDFPage,
    ox: number,
    oy: number,
    f: { grasse: PDFFont; normale: PDFFont; mono: PDFFont },
    d: { nom: string; matricule: string; annee: number },
    qr: PDFImage,
    logo: PDFImage | null,
  ): void {
    // Fond dégradé approché (deux bandes) + halo.
    page.drawRectangle({ x: ox, y: oy, width: CARTE_L, height: CARTE_H, color: VERT_FOND });
    page.drawRectangle({ x: ox, y: oy + CARTE_H * 0.5, width: CARTE_L, height: CARTE_H * 0.5, color: VERT_HAUT, opacity: 0.55 });
    this.guilloche(page, ox, oy);

    // Cadre laiton
    page.drawRectangle({
      x: ox + 8,
      y: oy + 8,
      width: CARTE_L - 16,
      height: CARTE_H - 16,
      borderColor: BRASS_CLAIR,
      borderWidth: 0.8,
      opacity: 0,
      borderOpacity: 0.55,
    });

    const pad = 18;
    let y = oy + CARTE_H - pad - 24;

    // En-tête : logo + nom société
    if (logo) {
      page.drawImage(logo, { x: ox + pad, y, width: 26, height: 26 });
    } else {
      page.drawRectangle({ x: ox + pad, y, width: 26, height: 26, color: BRASS });
      page.drawText('E', { x: ox + pad + 7, y: y + 6, size: 16, font: f.grasse, color: VERT_FOND });
    }
    page.drawText('EKANBONOU SA', { x: ox + pad + 34, y: y + 14, size: 12, font: f.grasse, color: IVOIRE });
    page.drawText('Societe Anonyme  ·  Capital 50 000 000 FCFA', {
      x: ox + pad + 34,
      y: y + 3,
      size: 6.5,
      font: f.normale,
      color: rgb(0.8, 0.85, 0.82),
    });

    // Type
    page.drawText('C A R T E   D ’ A C T I O N N A I R E', {
      x: ox + pad,
      y: oy + CARTE_H * 0.44,
      size: 7,
      font: f.grasse,
      color: BRASS_CLAIR,
    });

    // Nom du titulaire
    page.drawText(this.assainir(d.nom).slice(0, 34), {
      x: ox + pad,
      y: oy + CARTE_H * 0.44 - 18,
      size: 13,
      font: f.grasse,
      color: IVOIRE,
    });

    // Matricule + depuis
    page.drawText('MATRICULE', { x: ox + pad, y: oy + pad + 20, size: 6, font: f.normale, color: rgb(0.75, 0.8, 0.77) });
    page.drawText(d.matricule, { x: ox + pad, y: oy + pad + 6, size: 14, font: f.mono, color: rgb(1, 1, 1) });
    page.drawText(`Actionnaire depuis ${d.annee}`, {
      x: ox + pad,
      y: oy + pad - 6,
      size: 6.5,
      font: f.normale,
      color: rgb(0.78, 0.83, 0.8),
    });

    // QR (fond blanc + image)
    const qrTaille = 52;
    const qx = ox + CARTE_L - pad - qrTaille;
    const qy = oy + pad - 4;
    page.drawRectangle({ x: qx - 4, y: qy - 4, width: qrTaille + 8, height: qrTaille + 8, color: rgb(1, 1, 1) });
    page.drawImage(qr, { x: qx, y: qy, width: qrTaille, height: qrTaille });

    // Filigrane SPECIMEN retiré des cartes réelles — ici volontairement absent.
  }

  // --- Verso -----------------------------------------------------------------

  private verso(page: PDFPage, ox: number, oy: number, f: { grasse: PDFFont; normale: PDFFont; mono: PDFFont }, matricule: string): void {
    page.drawRectangle({ x: ox, y: oy, width: CARTE_L, height: CARTE_H, color: VERT_FOND });
    this.guilloche(page, ox, oy);

    // Bande sombre (type piste)
    page.drawRectangle({ x: ox, y: oy + CARTE_H - 44, width: CARTE_L, height: 26, color: rgb(0, 0, 0), opacity: 0.5 });

    page.drawRectangle({
      x: ox + 8,
      y: oy + 8,
      width: CARTE_L - 16,
      height: CARTE_H - 16,
      borderColor: BRASS_CLAIR,
      borderWidth: 0.8,
      opacity: 0,
      borderOpacity: 0.4,
    });

    const pad = 18;
    let y = oy + CARTE_H - 62;
    const ligne = (t: string, taille = 6.8, font = f.normale, couleur = rgb(0.85, 0.89, 0.86)) => {
      page.drawText(this.assainir(t), { x: ox + pad, y, size: taille, font, color: couleur });
      y -= taille + 4;
    };

    ligne('Carte nominative et incessible.', 8, f.grasse, BRASS_CLAIR);
    y -= 2;
    ligne('Elle atteste la qualite d’actionnaire a sa date d’emission. Le nombre');
    ligne('d’actions detenues n’y figure pas : il evolue et se consulte sur l’espace');
    ligne('personnel ou aupres du Secretariat General.');
    y -= 3;
    ligne('En cas de perte, prevenir le Secretariat General.');
    ligne('RCCM Yamoussoukro · Siege : quartier 220 logements, Yamoussoukro.');

    // Bas : matricule + signature
    page.drawText(matricule, { x: ox + pad, y: oy + pad, size: 8, font: f.mono, color: BRASS_CLAIR });
    page.drawLine({
      start: { x: ox + CARTE_L - pad - 96, y: oy + pad + 10 },
      end: { x: ox + CARTE_L - pad, y: oy + pad + 10 },
      thickness: 0.5,
      color: rgb(0.6, 0.65, 0.62),
    });
    page.drawText('Le Directeur General', {
      x: ox + CARTE_L - pad - 78,
      y: oy + pad,
      size: 6.5,
      font: f.normale,
      color: IVOIRE_DOUX,
    });
  }

  // --- Décor -----------------------------------------------------------------

  /** Guilloché discret : hachures fines en laiton très transparent. */
  private guilloche(page: PDFPage, ox: number, oy: number): void {
    const n = 26;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      page.drawLine({
        start: { x: ox, y: oy + t * CARTE_H },
        end: { x: ox + CARTE_L, y: oy + ((t + 0.35) % 1) * CARTE_H },
        thickness: 0.3,
        color: BRASS,
        opacity: 0.06,
      });
    }
  }

  /** Repères de découpe aux quatre coins d'une carte. */
  private reperes(page: PDFPage, ox: number, oy: number): void {
    const l = 8;
    const c = rgb(0.6, 0.63, 0.61);
    const coins: [number, number][] = [
      [ox, oy],
      [ox + CARTE_L, oy],
      [ox, oy + CARTE_H],
      [ox + CARTE_L, oy + CARTE_H],
    ];
    for (const [cx, cy] of coins) {
      const sx = cx === ox ? -1 : 1;
      const sy = cy === oy ? -1 : 1;
      page.drawLine({ start: { x: cx, y: cy }, end: { x: cx + sx * l, y: cy }, thickness: 0.4, color: c });
      page.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy + sy * l }, thickness: 0.4, color: c });
    }
  }

  private legende(page: PDFPage, x: number, y: number, font: PDFFont): void {
    page.drawText(
      'Format carte bancaire (85,6 x 54 mm). Le QR renvoie a l’espace personnel de l’actionnaire.',
      { x, y, size: 8, font, color: rgb(0.45, 0.49, 0.47) },
    );
  }
}
