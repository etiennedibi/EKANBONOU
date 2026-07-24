import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AssembleesService } from './assemblees.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const uuid = z.string().uuid();

const CONSULTATION = [
  'admin_systeme',
  'pdg',
  'direction_financiere',
  'secretariat_general',
  'commissaire_aux_comptes',
] as const;

const creationSchema = z
  .object({
    typeAssemblee: z.enum(['ago', 'age', 'speciale']),
    intitule: z.string().trim().min(3).max(300),
    exerciceConcerne: z.number().int().min(2000).max(2100).nullish(),
    dateAssemblee: z.string().datetime({ offset: true }),
    lieu: z.string().trim().min(3).max(300),
    ordreDuJour: z.string().trim().max(10_000).nullish(),
    rangConvocation: z.number().int().min(1).max(3).default(1),
    assembleePrecedenteId: uuid.nullish(),
  })
  .refine((v) => v.typeAssemblee !== 'ago' || v.exerciceConcerne != null, {
    message: 'L’exercice concerné est obligatoire pour une assemblée générale ordinaire.',
    path: ['exerciceConcerne'],
  })
  .refine((v) => v.rangConvocation === 1 || v.assembleePrecedenteId != null, {
    message: 'Une convocation de rang supérieur doit référencer l’assemblée précédente.',
    path: ['assembleePrecedenteId'],
  });

const bureauSchema = z.object({
  presidentNom: z.string().trim().min(3).max(200),
  scrutateur1Nom: z.string().trim().min(3).max(200),
  scrutateur2Nom: z.string().trim().min(3).max(200),
  secretaireNom: z.string().trim().min(3).max(200),
});

const resolutionSchema = z.object({
  intitule: z.string().trim().min(3).max(500),
  texte: z.string().trim().max(20_000).nullish(),
  typeMajorite: z.enum(['simple', 'deux_tiers', 'unanimite']).optional(),
});

const presenceSchema = z
  .object({
    actionnaireId: uuid,
    mode: z.enum(['present', 'represente', 'correspondance', 'visioconference', 'absent']),
    mandataireId: uuid.nullish(),
    mandataireNom: z.string().trim().min(3).max(200).nullish(),
    procurationReference: z.string().trim().max(200).nullish(),
  })
  .refine((v) => v.mode !== 'represente' || !!(v.mandataireId ?? v.mandataireNom), {
    message: 'Une représentation exige un mandataire désigné.',
    path: ['mandataireId'],
  });

const voteSchema = z.object({
  actionnaireId: uuid,
  sens: z.enum(['pour', 'contre', 'abstention']),
  voix: z.number().int().positive().optional(),
});

const preuveSchema = z
  .object({
    statut: z.enum(['a_envoyer', 'envoyee', 'remise', 'echec', 'non_joignable']),
    referencePreuve: z.string().trim().max(200).nullish(),
    motifEchec: z.string().trim().max(500).nullish(),
  })
  .refine((v) => v.statut !== 'echec' || !!v.motifEchec, {
    message: 'Un échec de notification exige un motif.',
    path: ['motifEchec'],
  });

@Controller('v1/assemblees')
export class AssembleesController {
  constructor(private readonly service: AssembleesService) {}

  @Roles(...CONSULTATION)
  @Get()
  async lister(@Query('statut') statut?: string) {
    const elements = await this.service.lister(statut);
    return reponse('Assemblées générales.', { elements, total: elements.length });
  }

  /**
   * Joignabilité des actionnaires.
   * Sans coordonnées, aucune convocation régulière n'est possible autrement
   * que par voie de presse : cet indicateur conditionne tout le module.
   */
  @Roles(...CONSULTATION)
  @Get('joignabilite')
  async joignabilite() {
    const j = await this.service.joignabilite();
    return reponse('Joignabilité des actionnaires.', { joignabilite: j });
  }

  @Roles(...CONSULTATION)
  @Get(':id')
  async parId(@Param('id') id: string) {
    const a = await this.service.parId(uuid.parse(id));
    return reponse('Assemblée générale.', { assemblee: a });
  }

  @Roles(...CONSULTATION)
  @Get(':id/convocations')
  async convocations(@Param('id') id: string) {
    const elements = await this.service.listerConvocations(uuid.parse(id));
    return reponse('Convocations.', { elements, total: elements.length });
  }

  // --- Écriture --------------------------------------------------------------

  @Roles('admin_systeme', 'secretariat_general')
  @Post()
  async creer(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const ag = await this.service.creer(creationSchema.parse(body), u);
    return reponse(
      `Assemblée ${ag.numero} créée. Corps électoral arrêté au ${ag.date_arrete_registre}, quorum requis ${(Number(ag.quorum_requis_fraction) * 100).toFixed(0)} %.`,
      { assemblee: ag },
    );
  }

  /** Scelle le corps électoral et ouvre les lignes de convocation. */
  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/convoquer')
  async convoquer(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.convoquer(uuid.parse(id), u);
    return reponse(
      r.nonJoignables > 0
        ? `${r.numero} convoquée : ${r.inscrits} inscrits, ${r.actionsAyantDroit} actions. ${r.nonJoignables} actionnaire(s) sans coordonnées — convocation par voie de presse obligatoire.`
        : `${r.numero} convoquée : ${r.inscrits} inscrits, ${r.actionsAyantDroit} actions.`,
      r,
    );
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/ouvrir')
  async ouvrir(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const r = await this.service.ouvrir(uuid.parse(id), bureauSchema.parse(body), u);
    return reponse(r.message, r);
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/clore')
  async clore(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.clore(uuid.parse(id), u);
    return reponse(`Assemblée ${r.numero} close.`, r);
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/resolutions')
  async ajouterResolution(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const r = await this.service.ajouterResolution(
      uuid.parse(id),
      resolutionSchema.parse(body),
      u,
    );
    return reponse(`Résolution ${r.numero_ordre} ajoutée.`, { resolution: r });
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/presences')
  async presence(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const p = await this.service.enregistrerPresence(
      uuid.parse(id),
      presenceSchema.parse(body),
      u,
    );
    return reponse('Feuille de présence mise à jour.', { presence: p });
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Patch('convocations/:convocationId')
  async attester(
    @Param('convocationId') convocationId: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const c = await this.service.attesterConvocation(
      uuid.parse(convocationId),
      preuveSchema.parse(body),
      u,
    );
    return reponse('Preuve de notification consignée.', { convocation: c });
  }
}

/** Scrutins. Séparé pour que les routes de vote ne soient pas noyées. */
@Controller('v1/resolutions')
export class ResolutionsController {
  constructor(private readonly service: AssembleesService) {}

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/votes')
  async voter(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const v = await this.service.voter(uuid.parse(id), voteSchema.parse(body), u);
    return reponse('Bulletin enregistré.', { vote: v });
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/clore')
  async clore(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.cloreResolution(uuid.parse(id), u);
    return reponse(r.message, r);
  }
}
