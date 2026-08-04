import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { PretsService } from './prets.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const uuid = z.string().uuid();
const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

// Consultation : profils internes. Le trésorier est central pour ce module.
const CONSULTATION = ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] as const;
// Saisie des demandes et des remboursements.
const GESTION = ['admin_systeme', 'tresorier', 'secretariat_general'] as const;
// Décision d'octroi (les responsables).
const DECISION = ['admin_systeme', 'pdg', 'tresorier'] as const;

const parametresSchema = z.object({
  plafondPretFcfa: z.number().int().nonnegative(),
  dureeMaxPretMois: z.number().int().positive(),
  tauxInteretPret: z.number().nonnegative().max(10),
  tauxPenaliteRetard: z.number().nonnegative().max(10),
  conditionsPret: z.string().trim().max(2000).nullish(),
});

const demandeSchema = z.object({
  actionnaireId: uuid,
  montantDemandeFcfa: z.number().int().positive(),
  objet: z.string().trim().max(500).nullish(),
});

const approbationSchema = z.object({
  montantAccordeFcfa: z.number().int().positive(),
  dureeMois: z.number().int().positive().max(120),
  tauxInteret: z.number().nonnegative().max(10).nullish(),
  tauxPenalite: z.number().nonnegative().max(10).nullish(),
});

const rejetSchema = z.object({ motif: z.string().trim().min(5, 'Le motif est obligatoire.').max(500) });
const decaissementSchema = z.object({ dateDecaissement: dateIso });

const remboursementSchema = z.object({
  pretId: uuid,
  montantFcfa: z.number().int().positive(),
  dateRemboursement: dateIso,
  mode: z.enum(['especes', 'mobile_money', 'virement', 'cheque', 'autre']).default('especes'),
  observation: z.string().trim().max(500).nullish(),
});
const annulationSchema = z.object({
  motif: z.string().trim().min(5, 'Le motif de l’annulation est obligatoire.').max(500),
});

@Controller('v1/prets')
export class PretsController {
  constructor(private readonly service: PretsService) {}

  private csv(res: Response, contenu: string, nom: string): void {
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nom}"`,
      'Cache-Control': 'no-store',
    });
    res.end(contenu);
  }

  // --- Paramètres ------------------------------------------------------------

  @Roles(...CONSULTATION)
  @Get('parametres')
  async parametres() {
    return reponse('Paramètres des prêts.', { parametres: await this.service.parametres() });
  }

  @Roles('admin_systeme', 'pdg', 'tresorier')
  @Post('parametres')
  async definirParametres(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const p = await this.service.definirParametres(parametresSchema.parse(body), u);
    return reponse('Paramètres enregistrés.', { parametres: p });
  }

  // --- Tableau de bord et listes ---------------------------------------------

  @Roles(...CONSULTATION)
  @Get('tableau-bord')
  async tableauBord() {
    return reponse('Tableau de bord des prêts.', (await this.service.tableauBord()) ?? {});
  }

  @Roles(...CONSULTATION)
  @Get('situations/export')
  async exporter(
    @Res() res: Response,
    @Query('filtre') filtre?: string,
    @Query('recherche') recherche?: string,
  ): Promise<void> {
    this.csv(res, await this.exporterCsv(filtre, recherche), 'prets.csv');
  }

  private async exporterCsv(filtre?: string, recherche?: string): Promise<string> {
    const lignes = (await this.service.situations(filtre, recherche?.trim() || undefined)) as unknown as Array<{
      numero: string;
      matricule: string;
      nom: string | null;
      prenoms: string | null;
      raison_sociale: string | null;
      montant_accorde_fcfa: string | null;
      montant_total_du_fcfa: string | null;
      total_rembourse_fcfa: string;
      solde_fcfa: string;
      etat: string;
    }>;
    const cell = (v: unknown) => {
      const t = v === null || v === undefined ? '' : String(v);
      return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const entetes = ['Numero', 'Matricule', 'Membre', 'Accorde', 'Total du', 'Rembourse', 'Solde', 'Etat'];
    const corps = lignes.map((l) => [
      l.numero,
      l.matricule,
      l.raison_sociale ?? [l.nom, l.prenoms].filter(Boolean).join(' '),
      l.montant_accorde_fcfa,
      l.montant_total_du_fcfa,
      l.total_rembourse_fcfa,
      l.solde_fcfa,
      l.etat,
    ]);
    return `﻿${[entetes, ...corps].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
  }

  @Roles(...CONSULTATION)
  @Get('situations')
  async situations(@Query('filtre') filtre?: string, @Query('recherche') recherche?: string) {
    const elements = await this.service.situations(filtre, recherche?.trim() || undefined);
    return reponse('Situations des prêts.', { elements, total: elements.length });
  }

  /** Détail d'un prêt. Un actionnaire ne voit que les siens. */
  @Get(':id')
  async detail(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const pret = await this.service.pretDetail(uuid.parse(id), u);
    return reponse('Détail du prêt.', { pret });
  }

  // --- Écriture --------------------------------------------------------------

  @Roles(...GESTION)
  @Post()
  async demander(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const p = await this.service.demander(demandeSchema.parse(body), u);
    return reponse(`Demande de prêt ${p?.numero} enregistrée.`, { pret: p });
  }

  @Roles(...DECISION)
  @Post(':id/approuver')
  async approuver(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const p = await this.service.approuver(uuid.parse(id), approbationSchema.parse(body), u);
    return reponse(`Prêt ${p?.numero} approuvé. À décaisser.`, { pret: p });
  }

  @Roles(...DECISION)
  @Post(':id/rejeter')
  async rejeter(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const { motif } = rejetSchema.parse(body);
    const p = await this.service.rejeter(uuid.parse(id), motif, u);
    return reponse(`Demande ${p?.numero} rejetée.`, { pret: p });
  }

  @Roles(...DECISION)
  @Post(':id/decaisser')
  async decaisser(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const { dateDecaissement } = decaissementSchema.parse(body);
    const r = await this.service.decaisser(uuid.parse(id), dateDecaissement, u);
    return reponse(`Prêt ${r.numero} décaissé. Échéancier généré.`, r);
  }

  @Roles(...GESTION)
  @Post('remboursements')
  async rembourser(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.rembourser(remboursementSchema.parse(body), u);
    return reponse(`Remboursement enregistré. Reçu ${r.numeroRecu}.`, r);
  }

  @Roles(...GESTION)
  @Post('remboursements/:id/annuler')
  async annuler(@Param('id') id: string, @Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const { motif } = annulationSchema.parse(body);
    const r = await this.service.annulerRemboursement(uuid.parse(id), motif, u);
    return reponse(`Remboursement ${r.numeroRecu} annulé.`, r);
  }
}
