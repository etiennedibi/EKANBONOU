import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthService } from './auth.service';
import { Public, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const connexionSchema = z.object({
  telephone: z.string().min(8),
  motDePasse: z.string().min(1),
});

const rafraichirSchema = z.object({ refreshToken: z.string().min(20) });

const changerMdpSchema = z.object({
  ancienMotDePasse: z.string().min(1),
  nouveauMotDePasse: z.string().min(12),
});

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private contexte(req: Request) {
    return { ip: req.ip, userAgent: req.headers['user-agent'] };
  }

  @Public()
  @Post('connexion')
  async connexion(@Body() body: unknown, @Req() req: Request) {
    const { telephone, motDePasse } = connexionSchema.parse(body);
    const jetons = await this.auth.connexion(telephone, motDePasse, this.contexte(req));
    return reponse('Connexion réussie.', jetons);
  }

  @Public()
  @Post('rafraichir')
  async rafraichir(@Body() body: unknown, @Req() req: Request) {
    const { refreshToken } = rafraichirSchema.parse(body);
    const jetons = await this.auth.rafraichir(refreshToken, this.contexte(req));
    return reponse('Session renouvelée.', jetons);
  }

  @Public()
  @Post('deconnexion')
  async deconnexion(@Body() body: unknown) {
    const { refreshToken } = rafraichirSchema.parse(body);
    await this.auth.deconnexion(refreshToken);
    return reponse('Déconnexion effectuée.');
  }

  @Get('moi')
  moi(@Utilisateur() u: UtilisateurConnecte) {
    return reponse('Profil courant.', { utilisateur: u });
  }

  @Post('changer-mot-de-passe')
  async changerMotDePasse(@Utilisateur() u: UtilisateurConnecte, @Body() body: unknown) {
    const { ancienMotDePasse, nouveauMotDePasse } = changerMdpSchema.parse(body);
    await this.auth.changerMotDePasse(u.id, ancienMotDePasse, nouveauMotDePasse);
    return reponse('Mot de passe modifié. Toutes vos sessions ont été fermées.');
  }
}
