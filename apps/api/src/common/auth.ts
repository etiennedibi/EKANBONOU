import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ErreurMetier } from './erreurs';

/** Les six profils du cahier des charges. */
export const ROLES = [
  'admin_systeme',
  'pdg',
  'direction_financiere',
  'secretariat_general',
  'commissaire_aux_comptes',
  'tresorier',
  'actionnaire',
] as const;

export type Role = (typeof ROLES)[number];

/** Profils internes : MFA obligatoire, accès au back-office. */
export const ROLES_INTERNES: readonly Role[] = ROLES.filter((r) => r !== 'actionnaire');

/** Le trésorier reste rattaché à un profil interne pour l'authentification. */
export const LIBELLES_ROLE: Record<Role, string> = {
  admin_systeme: 'Administrateur système',
  pdg: 'Président-Directeur Général',
  direction_financiere: 'Direction Financière',
  secretariat_general: 'Secrétariat Général',
  commissaire_aux_comptes: 'Commissaire aux comptes',
  tresorier: 'Trésorier',
  actionnaire: 'Actionnaire',
};

/** Profils habilités à écrire sur le registre des titres. */
export const ROLES_ECRITURE_REGISTRE: readonly Role[] = ['admin_systeme', 'secretariat_general'];

export interface UtilisateurConnecte {
  id: string;
  telephone: string;
  nomComplet: string;
  role: Role;
  actionnaireId: string | null;
}

// --- Décorateurs -------------------------------------------------------------

export const PUBLIC_KEY = 'route_publique';
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export const ROLES_KEY = 'roles_requis';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const Utilisateur = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UtilisateurConnecte => {
    const req = ctx.switchToHttp().getRequest<Request & { utilisateur?: UtilisateurConnecte }>();
    if (!req.utilisateur) throw new ErreurMetier('NON_AUTHENTIFIE', 401);
    return req.utilisateur;
  },
);

// --- Garde d'authentification ------------------------------------------------

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const estPublique = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (estPublique) return true;

    const req = ctx.switchToHttp().getRequest<Request & { utilisateur?: UtilisateurConnecte }>();
    const entete = req.headers.authorization;
    if (!entete?.startsWith('Bearer ')) throw new ErreurMetier('NON_AUTHENTIFIE', 401);

    try {
      const charge = await this.jwt.verifyAsync<{
        sub: string;
        tel: string;
        nom: string;
        role: Role;
        act: string | null;
      }>(entete.slice(7));

      req.utilisateur = {
        id: charge.sub,
        telephone: charge.tel,
        nomComplet: charge.nom,
        role: charge.role,
        actionnaireId: charge.act,
      };
      return true;
    } catch (e) {
      const expire = e instanceof Error && e.name === 'TokenExpiredError';
      throw new ErreurMetier(expire ? 'JETON_EXPIRE' : 'JETON_INVALIDE', 401);
    }
  }
}

// --- Garde de rôle -----------------------------------------------------------

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const requis = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!requis?.length) return true;

    const req = ctx.switchToHttp().getRequest<Request & { utilisateur?: UtilisateurConnecte }>();
    if (!req.utilisateur) throw new ErreurMetier('NON_AUTHENTIFIE', 401);
    if (!requis.includes(req.utilisateur.role)) throw new ErreurMetier('ACCES_REFUSE', 403);

    return true;
  }
}
