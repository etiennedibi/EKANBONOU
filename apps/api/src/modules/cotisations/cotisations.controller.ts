import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CotisationsService } from './cotisations.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const uuid = z.string().uuid();
const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

// Consultation : profils internes. Le trésorier est central pour ce module.
const CONSULTATION = [
  'admin_systeme',
  'pdg',
  'tresorier',
  'secretariat_general',
  'commissaire_aux_comptes',
] as const;

// Écriture : trésorier et administrateur.
const ECRITURE = ['admin_systeme', 'tresorier'] as const;

const categorieSchema = z.object({
  code: z.string().trim().min(2).max(40),
  nom: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullish(),
});

const baremeSchema = z.object({
  montantMensuelFcfa: z.number().int().nonnegative(),
  applicableDu: dateIso,
});

const paiementSchema = z.object({
  actionnaireId: uuid,
  montantFcfa: z.number().int().positive(),
  datePaiement: dateIso,
  mode: z.enum(['especes', 'mobile_money', 'virement', 'cheque', 'autre']).default('especes'),
  observation: z.string().trim().max(500).nullish(),
});

const annulationSchema = z.object({
  motif: z.string().trim().min(5, 'Le motif de l’annulation est obligatoire.').max(500),
});

const operationCaisseSchema = z.object({
  sens: z.enum(['entree', 'sortie']),
  categorie: z.enum(['don', 'subvention', 'achat', 'frais', 'autre']),
  montantFcfa: z.number().int().positive(),
  dateOperation: dateIso,
  libelle: z.string().trim().min(3, 'Un libellé est requis.').max(200),
});

@Controller('v1/cotisations')
export class CotisationsController {
  constructor(private readonly service: CotisationsService) {}

  private csv(res: Response, contenu: string, nom: string): void {
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nom}"`,
      'Cache-Control': 'no-store',
    });
    res.end(contenu);
  }

  @Roles(...CONSULTATION)
  @Get('tableau-bord')
  async tableauBord() {
    return reponse('Tableau de bord des cotisations.', await this.service.tableauBord());
  }

  @Roles(...CONSULTATION)
  @Get('categories')
  async categories() {
    const elements = await this.service.categories();
    return reponse('Catégories de membres.', { elements, total: elements.length });
  }

  @Roles(...ECRITURE)
  @Post('categories')
  async creerCategorie(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const c = await this.service.creerCategorie(categorieSchema.parse(body), u);
    return reponse('Catégorie créée.', { categorie: c });
  }

  @Roles(...CONSULTATION)
  @Get('categories/:id/bareme')
  async bareme(@Param('id') id: string) {
    const elements = await this.service.bareme(uuid.parse(id));
    return reponse('Barème de la catégorie.', { elements, total: elements.length });
  }

  @Roles(...ECRITURE)
  @Post('categories/:id/bareme')
  async definirBareme(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const b = await this.service.definirBareme(uuid.parse(id), baremeSchema.parse(body), u);
    return reponse(
      `Montant fixé à ${b?.montant_mensuel_fcfa} FCFA/mois à partir du ${b?.applicable_du}.`,
      { bareme: b },
    );
  }

  /** État des cotisations en CSV (Excel), mêmes filtres que la liste. */
  @Roles(...CONSULTATION)
  @Get('situations/export')
  async exporterSituations(
    @Res() res: Response,
    @Query('filtre') filtre?: string,
    @Query('recherche') recherche?: string,
  ): Promise<void> {
    const csv = await this.service.situationsCsv(filtre, recherche?.trim() || undefined);
    this.csv(res, csv, 'etat-cotisations.csv');
  }

  /** Situations de cotisation, avec filtre (a_jour / en_retard / en_avance). */
  @Roles(...CONSULTATION)
  @Get('situations')
  async situations(@Query('filtre') filtre?: string, @Query('recherche') recherche?: string) {
    const elements = await this.service.situations(filtre, recherche?.trim() || undefined);
    return reponse('Situations de cotisation.', { elements, total: elements.length });
  }

  /** Situation d'un membre. Un actionnaire ne voit que la sienne. */
  @Get('membre/:actionnaireId')
  async membre(@Param('actionnaireId') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const s = await this.service.situationMembre(uuid.parse(id), u);
    return reponse('Situation de cotisation.', { situation: s });
  }

  /** Journal de caisse et solde. */
  @Roles(...CONSULTATION)
  @Get('caisse')
  async caisse(@Query('sens') sens?: string) {
    return reponse('Journal de caisse.', await this.service.caisse(sens));
  }

  /** Journal de caisse en CSV (Excel). */
  @Roles(...CONSULTATION)
  @Get('caisse/export')
  async exporterCaisse(@Res() res: Response, @Query('sens') sens?: string): Promise<void> {
    const csv = await this.service.caisseCsv(sens);
    this.csv(res, csv, 'journal-caisse.csv');
  }

  /** Opération de caisse manuelle (dépense, don…). */
  @Roles(...ECRITURE)
  @Post('caisse')
  async saisirCaisse(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const o = await this.service.enregistrerOperationCaisse(operationCaisseSchema.parse(body), u);
    return reponse(`Opération ${o?.numero} enregistrée.`, { operation: o });
  }

  @Roles(...ECRITURE)
  @Post('paiements')
  async payer(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.enregistrerPaiement(paiementSchema.parse(body), u);
    return reponse(`Paiement enregistré. Reçu ${r.numeroRecu}.`, r);
  }

  @Roles(...ECRITURE)
  @Post('paiements/:id/annuler')
  async annuler(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const { motif } = annulationSchema.parse(body);
    const r = await this.service.annulerPaiement(uuid.parse(id), motif, u);
    return reponse(`Paiement ${r.numeroRecu} annulé.`, r);
  }
}
