import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { DocumentsService } from './documents.service';
import { ErreurMetier } from '../../common/erreurs';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';

const uuid = z.string().uuid();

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
  constructor(private readonly service: DocumentsService) {}

  private envoyer(res: Response, pdf: Buffer, nom: string): void {
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': `attachment; filename="${nom}"`,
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
}
