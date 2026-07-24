import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { OperationsService } from './operations.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const uuid = z.string().uuid();
const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

const saisieSchema = z
  .object({
    typeOperation: z.enum([
      'souscription',
      'cession',
      'transfert',
      'donation',
      'succession',
      'annulation',
      'contre_passation',
    ]),
    actionnaireId: uuid,
    contrepartieId: uuid.nullish(),
    quantite: z.number().int().positive(),
    prixUnitaireFcfa: z.number().int().nonnegative().nullish(),
    dateOperation: dateIso,
    dateEffet: dateIso,
    referenceDocument: z.string().trim().max(200).nullish(),
    observation: z.string().trim().max(2000).nullish(),
    mouvementSourceId: uuid.nullish(),
  })
  .refine(
    (v) =>
      !['cession', 'transfert', 'donation', 'succession'].includes(v.typeOperation) ||
      !!v.contrepartieId,
    { message: 'Une cession, un transfert, une donation ou une succession exige un cédant.', path: ['contrepartieId'] },
  )
  .refine((v) => v.dateEffet >= v.dateOperation, {
    message: 'La date d’effet ne peut précéder la date de l’opération.',
    path: ['dateEffet'],
  });

const rejetSchema = z.object({
  motif: z.string().trim().min(10, 'Le motif du rejet doit être explicite (10 caractères minimum).').max(2000),
});

/**
 * Écriture au registre des titres.
 *
 * Toute écriture passe par une opération soumise puis validée par une autre
 * personne. L'API ne permet aucun accès direct à `mouvements_titres`.
 */
@Controller('v1/operations')
export class OperationsController {
  constructor(private readonly service: OperationsService) {}

  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes')
  @Get()
  async lister(@Query() query: unknown) {
    const f = z
      .object({
        statut: z.enum(['soumise', 'validee', 'rejetee', 'annulee']).optional(),
        actionnaireId: uuid.optional(),
      })
      .parse(query);
    const elements = await this.service.lister(f);
    return reponse('Opérations sur titres.', { elements, total: elements.length });
  }

  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes')
  @Get('en-attente')
  async enAttente() {
    const elements = await this.service.enAttente();
    return reponse('Opérations en attente de validation.', { elements, total: elements.length });
  }

  /** Saisie : Secrétariat Général et administrateur. */
  @Roles('admin_systeme', 'secretariat_general')
  @Post()
  async soumettre(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const op = await this.service.soumettre(saisieSchema.parse(body), u);
    return reponse(
      `Opération ${op.numero} soumise. Elle doit être validée par une autre personne.`,
      { operation: op },
    );
  }

  /**
   * Validation : Secrétariat Général, Direction Financière, PDG, administrateur.
   * Le service refuse que le soumetteur valide sa propre saisie.
   */
  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general')
  @Post(':id/valider')
  async valider(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.valider(uuid.parse(id), u);
    return reponse(
      `Opération ${r.numero} validée. Mouvement ${r.mouvement} inscrit au registre.`,
      r,
    );
  }

  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general')
  @Post(':id/rejeter')
  async rejeter(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const { motif } = rejetSchema.parse(body);
    const r = await this.service.rejeter(uuid.parse(id), motif, u);
    return reponse(`Opération ${r.numero} rejetée.`, r);
  }
}
