import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { SolidariteService } from './solidarite.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const uuid = z.string().uuid();
const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');
const mode = z.enum(['especes', 'mobile_money', 'virement', 'cheque', 'autre']);

const CONSULTATION = ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] as const;
const GESTION = ['admin_systeme', 'tresorier', 'secretariat_general'] as const;
const ECRITURE = ['admin_systeme', 'tresorier'] as const;
const DECISION = ['admin_systeme', 'pdg', 'tresorier'] as const;

const baremeSchema = z.object({ montantMensuelFcfa: z.number().int().nonnegative(), applicableDu: dateIso });
const contributionSchema = z.object({
  actionnaireId: uuid,
  montantFcfa: z.number().int().positive(),
  dateContribution: dateIso,
  mode: mode.default('especes'),
  observation: z.string().trim().max(500).nullish(),
});
const annulationSchema = z.object({ motif: z.string().trim().min(5, 'Le motif est obligatoire.').max(500) });
const aideSchema = z.object({
  actionnaireId: uuid,
  typeEvenement: z.enum(['maladie', 'deces', 'sinistre', 'mariage', 'naissance', 'autre']),
  montantDemandeFcfa: z.number().int().nonnegative().nullish(),
  motif: z.string().trim().max(500).nullish(),
});
const approbationSchema = z.object({ montantAccordeFcfa: z.number().int().positive() });
const versementSchema = z.object({ mode: mode.default('especes'), dateVersement: dateIso });

@Controller('v1/solidarite')
export class SolidariteController {
  constructor(private readonly service: SolidariteService) {}

  private csv(res: Response, contenu: string, nom: string): void {
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nom}"`,
      'Cache-Control': 'no-store',
    });
    res.end(contenu);
  }

  private cell(v: unknown): string {
    const t = v === null || v === undefined ? '' : String(v);
    return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  }
  private assembler(entetes: string[], lignes: (string | number | null)[][]): string {
    return `﻿${[entetes, ...lignes].map((l) => l.map((c) => this.cell(c)).join(';')).join('\r\n')}\r\n`;
  }

  // --- Tableau de bord -------------------------------------------------------

  @Roles(...CONSULTATION)
  @Get('tableau-bord')
  async tableauBord() {
    return reponse('Tableau de bord du fonds de solidarité.', (await this.service.tableauBord()) ?? {});
  }

  // --- Barème ----------------------------------------------------------------

  @Roles(...CONSULTATION)
  @Get('bareme')
  async bareme() {
    const elements = await this.service.bareme();
    return reponse('Barème du fonds.', { elements, total: elements.length });
  }

  @Roles(...ECRITURE)
  @Post('bareme')
  async definirBareme(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const b = await this.service.definirBareme(baremeSchema.parse(body), u);
    const du = b?.applicable_du ? new Date(b.applicable_du).toISOString().slice(0, 10) : '';
    return reponse(`Contribution fixée à ${b?.montant_mensuel_fcfa} FCFA/mois à partir du ${du}.`, { bareme: b });
  }

  // --- Situations ------------------------------------------------------------

  @Roles(...CONSULTATION)
  @Get('situations/export')
  async exporterSituations(@Res() res: Response, @Query('filtre') filtre?: string, @Query('recherche') recherche?: string): Promise<void> {
    const lignes = (await this.service.situations(filtre, recherche?.trim() || undefined)) as unknown as Array<{
      matricule: string; nom: string | null; prenoms: string | null; raison_sociale: string | null;
      total_du_fcfa: string; total_verse_fcfa: string; solde_fcfa: string; etat: string;
    }>;
    const csv = this.assembler(
      ['Matricule', 'Membre', 'Du', 'Verse', 'Solde', 'Etat'],
      lignes.map((l) => [l.matricule, l.raison_sociale ?? [l.nom, l.prenoms].filter(Boolean).join(' '), l.total_du_fcfa, l.total_verse_fcfa, l.solde_fcfa, l.etat]),
    );
    this.csv(res, csv, 'contributions-solidarite.csv');
  }

  @Roles(...CONSULTATION)
  @Get('situations')
  async situations(@Query('filtre') filtre?: string, @Query('recherche') recherche?: string) {
    const elements = await this.service.situations(filtre, recherche?.trim() || undefined);
    return reponse('Situations de contribution.', { elements, total: elements.length });
  }

  @Get('membre/:actionnaireId')
  async membre(@Param('actionnaireId') id: string, @Utilisateur() u: UtilisateurConnecte) {
    return reponse('Situation de contribution.', { situation: await this.service.situationMembre(uuid.parse(id), u) });
  }

  // --- Contributions ---------------------------------------------------------

  @Roles(...ECRITURE)
  @Post('contributions')
  async contribuer(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.contribuer(contributionSchema.parse(body), u);
    return reponse(`Contribution enregistrée. Reçu ${r.numeroRecu}.`, r);
  }

  @Roles(...ECRITURE)
  @Post('contributions/:id/annuler')
  async annulerContribution(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const { motif } = annulationSchema.parse(body);
    const r = await this.service.annulerContribution(uuid.parse(id), motif, u);
    return reponse(`Contribution ${r.numeroRecu} annulée.`, r);
  }

  // --- Fonds -----------------------------------------------------------------

  @Roles(...CONSULTATION)
  @Get('fonds/export')
  async exporterFonds(@Res() res: Response, @Query('sens') sens?: string): Promise<void> {
    const { operations } = (await this.service.fonds(sens, 100000)) as unknown as {
      operations: Array<{ numero: string; date_operation: string; sens: string; categorie: string; libelle: string; montant_fcfa: string; saisi_par: string | null }>;
    };
    const csv = this.assembler(
      ['Numero', 'Date', 'Sens', 'Nature', 'Libelle', 'Montant', 'Saisi par'],
      operations.map((o) => [o.numero, new Date(o.date_operation).toISOString().slice(0, 10), o.sens === 'entree' ? 'Entree' : 'Sortie', o.categorie, o.libelle, o.montant_fcfa, o.saisi_par]),
    );
    this.csv(res, csv, 'journal-fonds.csv');
  }

  @Roles(...CONSULTATION)
  @Get('fonds')
  async fonds(@Query('sens') sens?: string) {
    return reponse('Journal du fonds.', await this.service.fonds(sens));
  }

  // --- Aides -----------------------------------------------------------------

  @Roles(...CONSULTATION)
  @Get('aides')
  async aides(@Query('filtre') filtre?: string, @Query('recherche') recherche?: string) {
    const elements = await this.service.aides(filtre, recherche?.trim() || undefined);
    return reponse('Aides du fonds.', { elements, total: elements.length });
  }

  @Get('aides/:id')
  async aideDetail(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    return reponse('Détail de l’aide.', { aide: await this.service.aideDetail(uuid.parse(id), u) });
  }

  @Roles(...GESTION)
  @Post('aides')
  async demanderAide(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const a = await this.service.demanderAide(aideSchema.parse(body), u);
    return reponse(`Demande d’aide ${a?.numero} enregistrée.`, { aide: a });
  }

  @Roles(...DECISION)
  @Post('aides/:id/approuver')
  async approuverAide(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const { montantAccordeFcfa } = approbationSchema.parse(body);
    const a = await this.service.approuverAide(uuid.parse(id), montantAccordeFcfa, u);
    return reponse(`Aide ${a?.numero} approuvée. À verser.`, { aide: a });
  }

  @Roles(...DECISION)
  @Post('aides/:id/rejeter')
  async rejeterAide(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const { motif } = annulationSchema.parse(body);
    const a = await this.service.rejeterAide(uuid.parse(id), motif, u);
    return reponse(`Demande ${a?.numero} rejetée.`, { aide: a });
  }

  @Roles(...ECRITURE)
  @Post('aides/:id/verser')
  async verserAide(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.verserAide(uuid.parse(id), versementSchema.parse(body), u);
    return reponse(`Aide ${r.numero} versée.`, r);
  }
}
