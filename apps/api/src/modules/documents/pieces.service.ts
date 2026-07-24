import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { DatabaseService } from '../../database/database.service';
import { StockageService } from './stockage.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

/** Types acceptés. Aucun exécutable, aucun format à macro. */
const MIME_AUTORISES: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/** Signatures binaires. Le type déclaré par le navigateur n'est jamais cru sur parole. */
const SIGNATURES: { mime: string; octets: number[]; decalage?: number }[] = [
  { mime: 'application/pdf', octets: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { mime: 'image/jpeg', octets: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', octets: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/webp', octets: [0x57, 0x45, 0x42, 0x50], decalage: 8 }, // "WEBP" à l'offset 8
];

export const TAILLE_MAX_OCTETS = 10 * 1024 * 1024;

@Injectable()
export class PiecesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly stockage: StockageService,
  ) {}

  /**
   * Détermine le type réel d'un fichier à partir de son contenu.
   * Un fichier annoncé « image/jpeg » qui commence par MZ est un exécutable :
   * seule la signature binaire fait foi.
   */
  private typeReel(contenu: Buffer): string | null {
    for (const s of SIGNATURES) {
      const d = s.decalage ?? 0;
      if (contenu.length < d + s.octets.length) continue;
      if (s.octets.every((o, i) => contenu[d + i] === o)) return s.mime;
    }
    return null;
  }

  async televerser(
    fichier: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    meta: { actionnaireId: string; typeDocument: string; dateDocument?: string | null },
    par: UtilisateurConnecte,
  ) {
    if (fichier.size > TAILLE_MAX_OCTETS) {
      throw new ErreurMetier(
        'FICHIER_TROP_VOLUMINEUX',
        413,
        `Taille maximale : ${TAILLE_MAX_OCTETS / 1024 / 1024} Mo.`,
      );
    }

    const mime = this.typeReel(fichier.buffer);
    if (!mime) {
      throw new ErreurMetier(
        'TYPE_FICHIER_REFUSE',
        415,
        'Formats acceptés : PDF, JPEG, PNG, WebP.',
      );
    }
    if (mime !== fichier.mimetype) {
      // Incohérence entre le type annoncé et le contenu réel : on retient le
      // contenu, et on le signale.
      throw new ErreurMetier(
        'TYPE_FICHIER_REFUSE',
        415,
        `Le contenu du fichier (${mime}) ne correspond pas au type annoncé (${fichier.mimetype}).`,
      );
    }

    const actionnaire = await this.db.queryUn<{ numero: string }>(
      'select numero from actionnaires where id = $1',
      [meta.actionnaireId],
    );
    if (!actionnaire) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

    const empreinte = createHash('sha256').update(fichier.buffer).digest('hex');

    // Détection de doublon : le même fichier déjà déposé pour cet actionnaire
    // n'est pas stocké deux fois.
    const existant = await this.db.queryUn<{ id: string; nom_fichier: string }>(
      `select id, nom_fichier from documents
        where actionnaire_id = $1 and hash_sha256 = $2 and statut = 'actif'`,
      [meta.actionnaireId, empreinte],
    );
    if (existant) {
      throw new ErreurMetier(
        'DOCUMENT_DEJA_DEPOSE',
        409,
        `Ce fichier est déjà déposé sous le nom « ${existant.nom_fichier} ».`,
      );
    }

    const objet = await this.stockage.deposer(fichier.buffer, {
      actionnaireId: meta.actionnaireId,
      typeDocument: meta.typeDocument,
      extension: MIME_AUTORISES[mime] ?? extname(fichier.originalname),
    });

    return this.db.transaction(async (client) => {
      const { rows } = await client.query(
        `insert into documents
           (type_document, actionnaire_id, nom_fichier, chemin_storage, type_mime,
            taille_octets, hash_sha256, date_document, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning id, nom_fichier, type_document, taille_octets, created_at`,
        [
          meta.typeDocument,
          meta.actionnaireId,
          fichier.originalname.slice(0, 200),
          objet.chemin,
          mime,
          fichier.size,
          empreinte,
          meta.dateDocument ?? null,
          par.id,
        ],
      );

      await client.query(
        `insert into journal_audit
           (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
         values ($1, $2, 'document.televersement', 'documents', $3, $4::jsonb)`,
        [
          par.id,
          par.role,
          rows[0]!.id,
          JSON.stringify({
            actionnaire: actionnaire.numero,
            type: meta.typeDocument,
            taille: fichier.size,
            empreinte: empreinte.slice(0, 16),
          }),
        ],
      );

      return rows[0];
    });
  }

  async lister(actionnaireId: string) {
    return this.db.query(
      `select d.id, d.type_document, d.nom_fichier, d.type_mime, d.taille_octets,
              d.date_document, d.created_at, d.statut,
              u.nom_complet as depose_par
         from documents d
         left join utilisateurs u on u.id = d.created_by
        where d.actionnaire_id = $1 and d.statut = 'actif'
        order by d.created_at desc`,
      [actionnaireId],
    );
  }

  /**
   * Renvoie le contenu déchiffré, et journalise l'accès.
   * Toute consultation d'une pièce d'identité laisse une trace nominative.
   */
  async telecharger(id: string, par: UtilisateurConnecte) {
    const d = await this.db.queryUn<{
      actionnaire_id: string;
      chemin_storage: string;
      nom_fichier: string;
      type_mime: string;
      hash_sha256: string;
    }>(
      `select actionnaire_id, chemin_storage, nom_fichier, type_mime, hash_sha256
         from documents where id = $1 and statut = 'actif'`,
      [id],
    );
    if (!d) throw new ErreurMetier('DOCUMENT_INTROUVABLE', 404);

    if (par.role === 'actionnaire' && par.actionnaireId !== d.actionnaire_id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const contenu = await this.stockage.recuperer(d.chemin_storage);

    // Contrôle d'intégrité : le fichier restitué doit être celui qui a été
    // déposé. Une empreinte différente signale une altération du stockage.
    const empreinte = createHash('sha256').update(contenu).digest('hex');
    if (empreinte !== d.hash_sha256) {
      throw new ErreurMetier(
        'DOCUMENT_CORROMPU',
        500,
        'L’empreinte du fichier restitué ne correspond pas à celle enregistrée.',
      );
    }

    await this.db.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, 'document.consultation', 'documents', $3, $4::jsonb)`,
      [par.id, par.role, id, JSON.stringify({ fichier: d.nom_fichier })],
    );

    return { contenu, nom: d.nom_fichier, mime: d.type_mime };
  }

  /**
   * Archive une pièce. Le fichier n'est pas supprimé du stockage : une pièce
   * justificative rattachée à un mouvement de registre doit rester produisible.
   */
  async archiver(id: string, par: UtilisateurConnecte) {
    const { rowCount } = await this.db
      .transaction(async (client) => {
        const r = await client.query(
          `update documents set statut = 'archive' where id = $1 and statut = 'actif'`,
          [id],
        );
        await client.query(
          `insert into journal_audit
             (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
           values ($1, $2, 'document.archivage', 'documents', $3, '{}'::jsonb)`,
          [par.id, par.role, id],
        );
        return r;
      })
      .then((r) => ({ rowCount: r.rowCount ?? 0 }));

    if (rowCount === 0) throw new ErreurMetier('DOCUMENT_INTROUVABLE', 404);
  }
}
