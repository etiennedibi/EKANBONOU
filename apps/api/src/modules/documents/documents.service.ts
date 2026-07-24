import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';
import {
  assurerPlace,
  cellule,
  champ,
  dateLongue,
  enLettres,
  entete,
  espace,
  fcfa,
  filet,
  nombreFr,
  nouveauDocument,
  nouvellePage,
  paragraphe,
  pied,
  texte,
  type Societe,
} from './pdf';

interface FicheActionnaire {
  id: string;
  numero: string;
  type_personne: string;
  nom: string;
  prenoms: string | null;
  raison_sociale: string | null;
  adresse: string | null;
  ville: string | null;
  statut: string;
  actions: number;
  valeur_fcfa: string;
  pourcentage_capital: string;
}

@Injectable()
export class DocumentsService {
  constructor(private readonly db: DatabaseService) {}

  private async societe(): Promise<Societe> {
    const s = await this.db.queryUn<Societe>(
      `select denomination, forme_juridique, siege_social, ville, rccm,
              capital_fcfa, nombre_actions, valeur_nominale_fcfa
         from societe limit 1`,
    );
    if (!s) throw new ErreurMetier('ERREUR_INTERNE', 500);
    return s;
  }

  private async fiche(id: string): Promise<FicheActionnaire> {
    const a = await this.db.queryUn<FicheActionnaire>(
      `select a.id, a.numero, a.type_personne, a.nom, a.prenoms, a.raison_sociale,
              a.adresse, a.ville, a.statut,
              coalesce(p.quantite, 0) as actions,
              coalesce(p.quantite, 0) * s.valeur_nominale_fcfa as valeur_fcfa,
              round(100.0 * coalesce(p.quantite, 0) / nullif(s.nombre_actions, 0), 4) as pourcentage_capital
         from actionnaires a
         cross join (select nombre_actions, valeur_nominale_fcfa from societe limit 1) s
         left join positions p on p.actionnaire_id = a.id
        where a.id = $1`,
      [id],
    );
    if (!a) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);
    return a;
  }

  private nomAffiche(a: FicheActionnaire): string {
    return a.raison_sociale ?? [a.nom, a.prenoms].filter(Boolean).join(' ');
  }

  /** Trace la délivrance : un document légal émis doit laisser une trace. */
  private async journaliser(
    par: UtilisateurConnecte,
    action: string,
    entiteId: string | null,
    donnees: Record<string, unknown>,
  ): Promise<void> {
    await this.db.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'documents', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }

  // ---------------------------------------------------------------- Attestation

  /**
   * Attestation d'actionnaire.
   * Atteste la qualité d'actionnaire à une date donnée. Document courant,
   * remis à la demande.
   */
  async attestation(actionnaireId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const [s, a] = await Promise.all([this.societe(), this.fiche(actionnaireId)]);

    if (a.actions <= 0) {
      throw new ErreurMetier(
        'AUCUNE_ACTION_DETENUE',
        409,
        'Cette personne ne détient aucune action : aucune attestation ne peut être délivrée.',
      );
    }

    const c = await nouveauDocument(`Attestation d'actionnaire - ${a.numero}`, s.denomination);
    await entete(c, s, "Attestation d'actionnaire");
    espace(c, 8);

    paragraphe(
      c,
      `Je soussigne, representant legal de la societe ${s.denomination}, atteste par la presente que :`,
    );
    espace(c, 10);

    texte(c, this.nomAffiche(a), { taille: 13, police: 'grasse', alignement: 'centre', interligne: 22 });
    if (a.adresse || a.ville) {
      texte(c, [a.adresse, a.ville].filter(Boolean).join(', '), {
        taille: 9.5,
        alignement: 'centre',
        interligne: 20,
      });
    }
    espace(c, 6);

    paragraphe(
      c,
      `est inscrit au registre des titres nominatifs de la societe sous le numero ${a.numero}, ` +
        `et detient a ce jour :`,
    );
    espace(c, 10);
    filet(c);

    champ(c, "Nombre d'actions detenues", `${nombreFr(a.actions)} action(s)`);
    champ(c, 'Soit en toutes lettres', enLettres(a.actions));
    champ(c, 'Valeur nominale unitaire', fcfa(s.valeur_nominale_fcfa));
    champ(c, 'Valeur nominale totale', fcfa(a.valeur_fcfa));
    champ(
      c,
      'Quote-part du capital social',
      `${Number(a.pourcentage_capital).toFixed(4).replace('.', ',')} %`,
    );
    champ(c, 'Categorie', 'Actions ordinaires, entierement liberees');

    filet(c);
    espace(c, 12);

    paragraphe(
      c,
      `Le capital social de ${s.denomination} s'eleve a ${fcfa(s.capital_fcfa)}, divise en ` +
        `${nombreFr(s.nombre_actions)} actions de ${fcfa(s.valeur_nominale_fcfa)} chacune, ` +
        `toutes de meme categorie et entierement liberees.`,
    );
    espace(c, 8);

    paragraphe(
      c,
      "La presente attestation est delivree pour servir et valoir ce que de droit. Elle rend " +
        "compte de la situation du registre a la date de son emission et ne prejuge d'aucun " +
        'mouvement ulterieur.',
    );

    espace(c, 30);
    texte(c, `Fait a ${s.ville}, le ${dateLongue()}`, { alignement: 'droite', taille: 10 });
    espace(c, 46);
    texte(c, 'Pour la societe', { alignement: 'droite', taille: 9.5, couleur: undefined });
    texte(c, 'Le Directeur General', { alignement: 'droite', taille: 9.5, police: 'grasse' });

    pied(c, `Attestation ${a.numero}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.attestation', a.id, {
      actionnaire: a.numero,
      actions: a.actions,
      empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
    });
    return octets;
  }

  // ---------------------------------------------------------------- Certificat

  /**
   * Certificat de detention d'actions.
   * Plus formel que l'attestation : il reprend l'historique complet des
   * mouvements, ce qui en fait la piece de reference en cas de contestation.
   */
  async certificat(actionnaireId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const [s, a] = await Promise.all([this.societe(), this.fiche(actionnaireId)]);

    const mouvements = await this.db.query<{
      numero: string;
      nature: string;
      sens: string;
      quantite: number;
      ancien_solde: number;
      nouveau_solde: number;
      date_effet: string;
      contrepartie_nom: string | null;
    }>(
      `select m.numero, m.nature, m.sens, m.quantite, m.ancien_solde, m.nouveau_solde,
              to_char(m.date_effet, 'DD/MM/YYYY') as date_effet,
              c.nom as contrepartie_nom
         from mouvements_titres m
         left join actionnaires c on c.id = m.contrepartie_id
        where m.actionnaire_id = $1
        order by m.date_effet asc, m.numero asc`,
      [actionnaireId],
    );

    const c = await nouveauDocument(`Certificat de detention - ${a.numero}`, s.denomination);
    await entete(c, s, "Certificat de detention d'actions");
    espace(c, 6);

    champ(c, 'Titulaire', this.nomAffiche(a));
    champ(c, 'Numero au registre', a.numero);
    champ(c, "Actions detenues", `${nombreFr(a.actions)} sur ${nombreFr(s.nombre_actions)}`);
    champ(c, 'Valeur nominale totale', fcfa(a.valeur_fcfa));
    champ(
      c,
      'Quote-part du capital',
      `${Number(a.pourcentage_capital).toFixed(4).replace('.', ',')} %`,
    );

    espace(c, 10);
    filet(c);
    texte(c, 'Historique des mouvements', { taille: 11, police: 'grasse', interligne: 20 });
    espace(c, 4);

    // En-tête du tableau
    const colonnes: [string, number][] = [
      ['Date', 56],
      ['Nature', 130],
      ['Mouvement', 245],
      ['Ancien', 330],
      ['Nouveau', 400],
      ['Reference', 470],
    ];
    const enTete = (): void => {
      const y = c.y;
      for (const [libelle, x] of colonnes) {
        cellule(c, libelle, x, y, { police: 'grasse', taille: 8 });
      }
      c.y -= 14;
      filet(c);
    };
    enTete();

    if (mouvements.length === 0) {
      texte(c, 'Aucun mouvement enregistre.', { taille: 9.5 });
    }

    for (const m of mouvements) {
      assurerPlace(c, 24);
      const y = c.y;
      const signe = m.sens === 'entree' ? '+' : '-';

      cellule(c, m.date_effet, 56, y);
      cellule(c, m.nature.replace('_', ' '), 130, y, { maxCar: 18 });
      cellule(
        c,
        `${signe}${nombreFr(m.quantite)}${m.contrepartie_nom ? ` (${m.contrepartie_nom})` : ''}`,
        245,
        y,
        { maxCar: 22 },
      );
      cellule(c, nombreFr(m.ancien_solde), 330, y);
      cellule(c, nombreFr(m.nouveau_solde), 400, y);
      cellule(c, m.numero, 470, y);

      c.y -= 15;
    }

    espace(c, 6);
    filet(c);
    espace(c, 6);

    paragraphe(
      c,
      "Les mentions ci-dessus sont extraites du registre des titres nominatifs tenu par la " +
        "societe. Ce registre est inscrit en ecriture definitive : aucune ligne ne peut y etre " +
        "modifiee ni supprimee, toute correction prenant la forme d'une contre-passation " +
        'elle-meme inscrite.',
      9.5,
    );

    espace(c, 24);
    texte(c, `Fait a ${s.ville}, le ${dateLongue()}`, { alignement: 'droite', taille: 10 });
    espace(c, 40);
    texte(c, 'Le Directeur General', { alignement: 'droite', taille: 9.5, police: 'grasse' });

    pied(c, `Certificat ${a.numero}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.certificat', a.id, {
      actionnaire: a.numero,
      actions: a.actions,
      mouvements: mouvements.length,
      empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
    });
    return octets;
  }

  // ---------------------------------------------------------------- Registre

  /**
   * Registre des actionnaires.
   * Document legal : la liste nominative complete, avec le controle du
   * bouclage du capital en pied de document.
   */
  async registre(par: UtilisateurConnecte): Promise<Buffer> {
    const s = await this.societe();

    const lignes = await this.db.query<{
      numero: string;
      nom: string;
      prenoms: string | null;
      raison_sociale: string | null;
      ville: string | null;
      statut: string;
      actions: number;
      pourcentage_capital: string;
    }>(
      `select numero, nom, prenoms, raison_sociale, statut, actions, pourcentage_capital,
              (select ville from actionnaires a where a.id = v.actionnaire_id) as ville
         from v_repartition_capital v
        order by actions desc, nom asc`,
    );

    const invariants = await this.db.queryUn<{
      actions_emises: number;
      actions_detenues: string;
      ecart: string;
      anomalies_ouvertes: string;
    }>('select * from v_controle_invariants');

    const c = await nouveauDocument('Registre des actionnaires', s.denomination);
    await entete(c, s, 'Registre des actionnaires');
    espace(c, 4);

    texte(c, `Arrete au ${dateLongue()}`, { taille: 9.5, alignement: 'centre', interligne: 20 });
    espace(c, 6);

    const colonnes: [string, number][] = [
      ['Numero', 56],
      ['Nom et prenoms', 130],
      ['Ville', 350],
      ['Actions', 440],
      ['%', 500],
    ];
    const enTete = (): void => {
      const y = c.y;
      for (const [libelle, x] of colonnes) {
        cellule(c, libelle, x, y, { police: 'grasse', taille: 8.5 });
      }
      c.y -= 14;
      filet(c);
    };
    enTete();

    for (const l of lignes) {
      if (c.y < 90) {
        nouvellePage(c);
        enTete();
      }
      const y = c.y;
      const nom = l.raison_sociale ?? [l.nom, l.prenoms].filter(Boolean).join(' ');

      cellule(c, l.numero, 56, y);
      cellule(c, nom, 130, y, { maxCar: 42 });
      cellule(c, l.ville ?? '', 350, y, { maxCar: 16 });
      cellule(c, nombreFr(l.actions), 440, y);
      cellule(c, Number(l.pourcentage_capital).toFixed(2).replace('.', ','), 500, y);

      c.y -= 13;
    }

    // Bouclage du capital
    if (c.y < 160) nouvellePage(c);
    espace(c, 8);
    filet(c);
    texte(c, 'Controle du capital', { taille: 11, police: 'grasse', interligne: 20 });

    champ(c, "Actionnaires inscrits", nombreFr(lignes.length));
    champ(c, 'Actions emises au capital', nombreFr(invariants?.actions_emises ?? 0));
    champ(c, 'Actions attribuees', nombreFr(invariants?.actions_detenues ?? 0));

    const ecart = Number(invariants?.ecart ?? 0);
    champ(c, 'Ecart', ecart === 0 ? 'Aucun - capital integralement reparti' : `${nombreFr(ecart)} action(s) non attribuee(s)`);

    if (ecart !== 0) {
      espace(c, 6);
      paragraphe(
        c,
        `Reserve : ${nombreFr(ecart)} action(s) sur ${nombreFr(invariants?.actions_emises ?? 0)} ` +
          "ne sont attribuees a aucun actionnaire. Le capital souscrit ne correspond donc pas au " +
          "capital statutaire. Le quorum des assemblees et le dividende par action se calculent " +
          'sur ces chiffres : cette situation doit etre regularisee.',
        9.5,
      );
    }

    const anomalies = Number(invariants?.anomalies_ouvertes ?? 0);
    if (anomalies > 0) {
      espace(c, 4);
      paragraphe(
        c,
        `${nombreFr(anomalies)} anomalie(s) demeurent ouvertes sur le registre repris.`,
        9.5,
      );
    }

    pied(c, 'Registre des actionnaires');

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.registre', null, {
      actionnaires: lignes.length,
      actionsAttribuees: invariants?.actions_detenues,
      empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
    });
    return octets;
  }
}
