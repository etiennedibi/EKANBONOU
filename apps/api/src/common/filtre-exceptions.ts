import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { CODES_ERREUR, ErreurMetier, traduireErreurPostgres } from './erreurs';

/**
 * Enveloppe unique des réponses d'erreur.
 *
 * Aucun message technique ne franchit cette frontière : le client reçoit un
 * code stable et un message français. Le détail va dans les journaux.
 */
@Catch()
export class FiltreExceptions implements ExceptionFilter {
  private readonly logger = new Logger('Erreur');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<{ method: string; url: string }>();

    let statut = 500;
    let code = 'ERREUR_INTERNE';
    let message: string = CODES_ERREUR.ERREUR_INTERNE;
    let details: unknown;

    const traduite = traduireErreurPostgres(exception);

    if (exception instanceof ErreurMetier) {
      statut = exception.statut;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (traduite) {
      statut = traduite.statut;
      code = traduite.code;
      message = traduite.message;
    } else if (exception instanceof ZodError) {
      statut = 422;
      code = 'DONNEES_INVALIDES';
      message = CODES_ERREUR.DONNEES_INVALIDES;
      details = exception.issues.map((i) => ({
        champ: i.path.join('.'),
        probleme: i.message,
      }));
    } else if (exception instanceof HttpException) {
      statut = exception.getStatus();
      code = statut === 404 ? 'RESSOURCE_INTROUVABLE' : 'ERREUR_INTERNE';
      message = statut === 404 ? 'Ressource introuvable.' : message;
    }

    if (statut >= 500) {
      this.logger.error(
        `${req.method} ${req.url} — ${exception instanceof Error ? exception.message : String(exception)}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(`${req.method} ${req.url} — ${code}`);
    }

    res.status(statut).json({
      status: 'error',
      generatedAt: new Date().toISOString(),
      message,
      error: { code, message, ...(details !== undefined ? { details } : {}) },
    });
  }
}
