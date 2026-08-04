import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { DocumentsService } from './documents.service';
import { PiecesService, TAILLE_MAX_OCTETS } from './pieces.service';
import { AssembleePdfService } from './assemblee-pdf.service';
import { CarteService } from './carte.service';
import { RecuService } from './recu.service';
import { PretsPdfService } from './prets-pdf.service';
import { reponse } from '../../common/reponse';
import { ErreurMetier } from '../../common/erreurs';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';

const uuid = z.string().uuid();

const TYPES_PIECE = [
  'piece_identite',
  'acte_cession',
  'proces_verbal',
  'statuts',
  'rapport_annuel',
  'autre',
] as const;

const televersementSchema = z.object({
  actionnaireId: uuid,
  typeDocument: z.enum(TYPES_PIECE),
  dateDocument: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
});

/**
 * Documents légaux.
 *
 * Aucun n'est servi par une URL publique ni par une URL signée : chaque
 * téléchargement passe par cette route authentifiée et laisse une trace au
 * journal d'audit. Une URL signée est rejouable jusqu'à expiration et ne peut
 * pas être révoquée.
 */
@Controller('v1/documents')
export class DocumentsController {
  constructor(
    private readonly service: DocumentsService,
    private readonly pieces: PiecesService,
    private readonly assembleePdf: AssembleePdfService,
    private readonly carteService: CarteService,
    private readonly recuService: RecuService,
    private readonly pretsPdf: PretsPdfService,
  ) {}

  private envoyer(res: Response, pdf: Buffer, nom: string, mime = 'application/pdf'): void {
    res.set({
      'Content-Type': mime,
      'Content-Length': String(pdf.length),
      'Content-Disposition': `attachment; filename="${nom.replace(/["\r\n]/g, '')}"`,
      // Un document nominatif ne doit être conservé ni par le navigateur, ni
      // par un intermédiaire.
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
    });
    res.end(pdf);
  }

  /**
   * Attestation d'actionnaire.
   * Un actionnaire peut obtenir la sienne ; les profils internes celle de
   * n'importe quel inscrit.
   */
  @Get('attestation/:actionnaireId')
  async attestation(
    @Param('actionnaireId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const actionnaireId = uuid.parse(id);
    if (u.role === 'actionnaire' && u.actionnaireId !== actionnaireId) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }
    const pdf = await this.service.attestation(actionnaireId, u);
    this.envoyer(res, pdf, `attestation-actionnaire.pdf`);
  }

  /** Certificat de détention, avec l'historique complet des mouvements. */
  @Get('certificat/:actionnaireId')
  async certificat(
    @Param('actionnaireId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const actionnaireId = uuid.parse(id);
    if (u.role === 'actionnaire' && u.actionnaireId !== actionnaireId) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }
    const pdf = await this.service.certificat(actionnaireId, u);
    this.envoyer(res, pdf, `certificat-detention.pdf`);
  }

  /**
   * Registre des actionnaires : liste nominative complète.
   * Réservé aux profils internes — c'est un export de masse de données
   * personnelles, tracé au journal d'audit.
   */
  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes')
  @Get('registre')
  async registre(@Utilisateur() u: UtilisateurConnecte, @Res() res: Response): Promise<void> {
    const pdf = await this.service.registre(u);
    this.envoyer(res, pdf, 'registre-actionnaires.pdf');
  }

  /**
   * Carte d'actionnaire (recto-verso, format carte bancaire).
   * Un actionnaire peut obtenir la sienne ; les profils internes celle de
   * n'importe quel inscrit.
   */
  @Get('carte/:actionnaireId')
  async carte(
    @Param('actionnaireId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const actionnaireId = uuid.parse(id);
    if (u.role === 'actionnaire' && u.actionnaireId !== actionnaireId) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }
    const pdf = await this.carteService.carte(actionnaireId, u);
    this.envoyer(res, pdf, 'carte-actionnaire.pdf');
  }

  /**
   * Reçu de paiement de cotisation.
   * Un membre peut obtenir ses propres reçus ; les profils internes ceux de
   * n'importe quel membre. Le cloisonnement est vérifié dans le service.
   */
  @Get('recu/:paiementId')
  async recu(
    @Param('paiementId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.recuService.recu(uuid.parse(id), u);
    this.envoyer(res, pdf, 'recu-cotisation.pdf');
  }

  /** Contrat de prêt (décaissé). Un membre n'obtient que les siens. */
  @Get('contrat-pret/:pretId')
  async contratPret(
    @Param('pretId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.pretsPdf.contrat(uuid.parse(id), u);
    this.envoyer(res, pdf, 'contrat-pret.pdf');
  }

  /** Reçu de remboursement de prêt. Un membre n'obtient que les siens. */
  @Get('recu-remboursement/:remboursementId')
  async recuRemboursement(
    @Param('remboursementId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.pretsPdf.recuRemboursement(uuid.parse(id), u);
    this.envoyer(res, pdf, 'recu-remboursement.pdf');
  }

  // --- Documents d'assemblée -------------------------------------------------

  /**
   * Avis de convocation, portant les mentions de l'article 29.1 des statuts.
   * Sert à l'insertion au journal d'annonces légales comme à l'envoi individuel.
   */
  @Roles('admin_systeme', 'pdg', 'secretariat_general', 'commissaire_aux_comptes')
  @Get('convocation/:assembleeId')
  async avisConvocation(
    @Param('assembleeId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.assembleePdf.avisConvocation(uuid.parse(id), u);
    this.envoyer(res, pdf, 'avis-convocation.pdf');
  }

  /** Feuille de présence, au format exigé par l'article 29.5.6. */
  @Roles('admin_systeme', 'pdg', 'secretariat_general', 'commissaire_aux_comptes')
  @Get('feuille-presence/:assembleeId')
  async feuillePresence(
    @Param('assembleeId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.assembleePdf.feuillePresence(uuid.parse(id), u);
    this.envoyer(res, pdf, 'feuille-presence.pdf');
  }

  /** Procès-verbal des délibérations, destiné au registre spécial (art. 29.6.5). */
  @Roles('admin_systeme', 'pdg', 'secretariat_general', 'commissaire_aux_comptes')
  @Get('proces-verbal/:assembleeId')
  async procesVerbal(
    @Param('assembleeId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.assembleePdf.procesVerbal(uuid.parse(id), u);
    this.envoyer(res, pdf, 'proces-verbal.pdf');
  }

  // --- Pièces justificatives -------------------------------------------------

  /**
   * Téléversement d'une pièce.
   * Le fichier est chiffré avant d'être envoyé chez l'hébergeur : celui-ci ne
   * détient que des octets illisibles.
   */
  @Roles('admin_systeme', 'secretariat_general')
  @Post('pieces')
  @UseInterceptors(FileInterceptor('fichier', { limits: { fileSize: TAILLE_MAX_OCTETS } }))
  async televerser(
    @UploadedFile() fichier: Express.Multer.File | undefined,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    if (!fichier) throw new ErreurMetier('FICHIER_ABSENT', 400);
    const meta = televersementSchema.parse(body);
    const doc = await this.pieces.televerser(fichier, meta, u);
    return reponse('Pièce déposée et chiffrée.', { document: doc });
  }

  /** Liste des pièces d'un actionnaire. */
  @Get('pieces/:actionnaireId')
  async listerPieces(
    @Param('actionnaireId') id: string,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const actionnaireId = uuid.parse(id);
    if (u.role === 'actionnaire' && u.actionnaireId !== actionnaireId) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }
    const elements = await this.pieces.lister(actionnaireId);
    return reponse('Pièces justificatives.', { elements, total: elements.length });
  }

  /** Consultation d'une pièce. Chaque accès est journalisé nominativement. */
  @Get('piece/:id')
  async telechargerPiece(
    @Param('id') id: string,
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
  ): Promise<void> {
    const p = await this.pieces.telecharger(uuid.parse(id), u);
    this.envoyer(res, p.contenu, p.nom, p.mime);
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Delete('piece/:id')
  async archiverPiece(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    await this.pieces.archiver(uuid.parse(id), u);
    return reponse('Pièce archivée. Le fichier reste conservé pour valeur probante.');
  }
}
