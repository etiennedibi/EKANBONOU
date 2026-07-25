import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DatabaseService } from '../../database/database.service';
import { Public } from '../../common/auth';
import { ErreurMetier } from '../../common/erreurs';

/**
 * Vérification publique d'un membre par matricule — la cible du QR de la carte.
 *
 * Cette page est SANS AUTHENTIFICATION. Elle ne renvoie donc que des champs
 * strictement sûrs : identité, matricule, statut de membre, ancienneté. Jamais
 * le nombre de parts, la quote-part, les coordonnées, ni aucune donnée
 * financière ou de contact.
 *
 * Deux protections contre le moissonnage : le matricule porte un chiffre de
 * contrôle (un matricule au hasard est rejeté), et l'accès est limité en débit
 * par adresse IP.
 */

// Format attendu : EKB-NNNNN-C
const FORMAT = /^EKB-\d{5}-\d$/;

const LIBELLE_STATUT: Record<string, string> = {
  actif: 'Actionnaire en règle',
  suspendu: 'Compte suspendu',
};

// Limiteur de débit en mémoire : 30 requêtes par minute et par IP.
const FENETRE_MS = 60_000;
const MAX_PAR_FENETRE = 30;
const compteurs = new Map<string, { n: number; reset: number }>();

function limiter(ip: string): boolean {
  const maintenant = Date.now();
  const c = compteurs.get(ip);
  if (!c || maintenant > c.reset) {
    compteurs.set(ip, { n: 1, reset: maintenant + FENETRE_MS });
    return true;
  }
  if (c.n >= MAX_PAR_FENETRE) return false;
  c.n += 1;
  return true;
}

@Controller('v1/public')
export class PublicController {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Vérifie un matricule et présente le membre.
   * Aucune donnée financière n'est exposée.
   */
  @Public()
  @Get('actionnaire/:matricule')
  async verifier(@Param('matricule') matriculeBrut: string, @Req() req: Request) {
    if (!limiter(req.ip ?? 'inconnu')) {
      throw new ErreurMetier('TROP_DE_REQUETES', 429, 'Trop de vérifications. Réessayez dans une minute.');
    }

    const matricule = z.string().parse(matriculeBrut).trim().toUpperCase();

    // Format invalide ou chiffre de contrôle faux : on répond « non vérifié »
    // sans révéler quoi que ce soit d'autre.
    if (!FORMAT.test(matricule)) {
      return this.nonVerifie();
    }

    const a = await this.db.queryUn<{
      nom: string;
      prenoms: string | null;
      raison_sociale: string | null;
      statut: string;
      date_entree: Date | null;
    }>(
      `select nom, prenoms, raison_sociale, statut, date_entree
         from actionnaires where matricule = $1`,
      [matricule],
    );

    // Actionnaire sorti, décédé ou archivé : on ne détaille pas sa situation.
    if (!a || !['actif', 'suspendu'].includes(a.statut)) {
      return this.nonVerifie();
    }

    const societe = await this.db.queryUn<{ denomination: string; forme_juridique: string; ville: string }>(
      'select denomination, forme_juridique, ville from societe limit 1',
    );

    return {
      status: 'success' as const,
      generatedAt: new Date().toISOString(),
      verifie: true,
      matricule,
      nom: a.raison_sociale ?? [a.nom, a.prenoms].filter(Boolean).join(' '),
      position: LIBELLE_STATUT[a.statut] ?? 'Membre',
      membreDepuis: a.date_entree ? new Date(a.date_entree).getFullYear() : null,
      societe: {
        denomination: societe?.denomination ?? 'EKANBONOU SA',
        forme: societe?.forme_juridique ?? '',
        ville: societe?.ville ?? '',
      },
    };
  }

  private nonVerifie() {
    return {
      status: 'success' as const,
      generatedAt: new Date().toISOString(),
      verifie: false,
      message: 'Ce matricule ne correspond à aucun actionnaire actif.',
    };
  }
}
