import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { ALGORITHME, chiffrer, dechiffrer, ErreurChiffrement, lireCle } from './chiffrement';
import { ErreurMetier } from '../../common/erreurs';

/**
 * Stockage des pièces justificatives.
 *
 * Cloudflare R2, via l'API S3. Le fournisseur est interchangeable : R2, MinIO
 * auto-hébergé ou tout service compatible S3 se configurent par la seule
 * variable STORAGE_ENDPOINT.
 *
 * CHIFFREMENT AVANT ENVOI
 *   Les pièces d'identité et actes de cession sont chiffrés en AES-256-GCM par
 *   l'application, avant de quitter le serveur. L'hébergeur ne détient donc que
 *   des octets illisibles. Cela ne règle pas la question de la localisation des
 *   données — les octets sont bien hors de Côte d'Ivoire — mais retire à
 *   l'hébergeur, et à quiconque accéderait à son stockage, toute lisibilité.
 *
 *   Format d'un objet stocké :
 *     [ 12 octets IV | 16 octets tag d'authentification | contenu chiffré ]
 *
 *   La perte de STORAGE_ENCRYPTION_KEY rend TOUTES les pièces définitivement
 *   illisibles. Cette clé doit être sauvegardée hors du serveur.
 */


export interface ObjetStocke {
  chemin: string;
  tailleChiffree: number;
}

@Injectable()
export class StockageService implements OnModuleInit {
  private readonly logger = new Logger(StockageService.name);
  private client: S3Client | null = null;
  private bucket = '';
  private cle: Buffer | null = null;

  get estConfigure(): boolean {
    return this.client !== null && this.cle !== null;
  }

  async onModuleInit(): Promise<void> {
    const endpoint = process.env.STORAGE_ENDPOINT;
    const accessKeyId = process.env.STORAGE_ACCESS_KEY_ID;
    const secretAccessKey = process.env.STORAGE_SECRET_ACCESS_KEY;
    const bucket = process.env.STORAGE_BUCKET;
    const cleHex = process.env.STORAGE_ENCRYPTION_KEY;

    if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
      this.logger.warn(
        'Stockage non configuré : le téléversement de pièces est indisponible. ' +
          'Renseignez STORAGE_ENDPOINT, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY et STORAGE_BUCKET.',
      );
      return;
    }

    try {
      this.cle = lireCle(cleHex);
    } catch {
      this.logger.error(
        'STORAGE_ENCRYPTION_KEY absente ou invalide : 32 octets en hexadécimal sont attendus. ' +
          'Le stockage reste désactivé — aucune pièce ne sera envoyée en clair.',
      );
      return;
    }

    this.bucket = bucket;
    this.client = new S3Client({
      region: process.env.STORAGE_REGION ?? 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    });

    try {
      await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      this.logger.log(`Stockage connecté — bucket « ${bucket} », chiffrement ${ALGORITHME}.`);
    } catch (e) {
      this.logger.error(
        `Bucket « ${bucket} » injoignable : ${e instanceof Error ? e.message : String(e)}`,
      );
      this.client = null;
    }
  }

  private verifierDisponible(): void {
    if (!this.estConfigure) {
      throw new ErreurMetier(
        'STOCKAGE_INDISPONIBLE',
        503,
        'Le service de stockage des pièces n’est pas configuré.',
      );
    }
  }

  /** Dépose un fichier chiffré et renvoie son chemin dans le bucket. */
  async deposer(
    contenu: Buffer,
    opts: { actionnaireId: string; typeDocument: string; extension: string },
  ): Promise<ObjetStocke> {
    this.verifierDisponible();

    // Le chemin ne porte aucune donnée nominative : la liste des objets du
    // bucket ne doit rien révéler des personnes concernées.
    const chemin = `${opts.actionnaireId}/${opts.typeDocument}/${randomUUID()}${opts.extension}`;
    const charge = chiffrer(contenu, this.cle!);

    await this.client!.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: chemin,
        Body: charge,
        // Type volontairement opaque : le contenu réel est chiffré, et le
        // véritable type MIME est conservé en base.
        ContentType: 'application/octet-stream',
        Metadata: { chiffrement: ALGORITHME },
      }),
    );

    return { chemin, tailleChiffree: charge.length };
  }

  async recuperer(chemin: string): Promise<Buffer> {
    this.verifierDisponible();

    const res = await this.client!.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: chemin }),
    );
    if (!res.Body) throw new ErreurMetier('DOCUMENT_INTROUVABLE', 404);

    const octets = await res.Body.transformToByteArray();
    try {
      return dechiffrer(Buffer.from(octets), this.cle!);
    } catch (e) {
      if (e instanceof ErreurChiffrement) {
        this.logger.error(`Piece ${chemin} illisible : ${e.message}`);
        throw new ErreurMetier('DOCUMENT_CORROMPU', 500);
      }
      throw e;
    }
  }

  async supprimer(chemin: string): Promise<void> {
    this.verifierDisponible();
    await this.client!.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: chemin }));
  }
}
