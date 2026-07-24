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
  entete,
  espace,
  filet,
  nombreFr,
  nouveauDocument,
  nouvellePage,
  paragraphe,
  pied,
  texte,
  type Societe,
} from './pdf';

interface Assemblee {
  id: string;
  numero: string;
  type_assemblee: 'ago' | 'age' | 'speciale';
  intitule: string;
  exercice_concerne: number | null;
  date_assemblee: Date;
  lieu: string;
  ordre_du_jour: string | null;
  rang_convocation: number;
  date_arrete_registre: Date;
  statut: string;
  president_nom: string | null;
  scrutateur_1_nom: string | null;
  scrutateur_2_nom: string | null;
  secretaire_nom: string | null;
  actions_ayant_droit: number | null;
  actions_representees: number | null;
  quorum_requis_fraction: string;
  quorum_atteint: boolean | null;
  convoquee_at: Date | null;
  ouverte_at: Date | null;
  close_at: Date | null;
}

const LIBELLE_TYPE: Record<string, string> = {
  ago: 'Assemblee Generale Ordinaire',
  age: 'Assemblee Generale Extraordinaire',
  speciale: 'Assemblee Speciale',
};

const RANG = ['', 'premiere', 'deuxieme', 'troisieme'];

const LIBELLE_MODE: Record<string, string> = {
  present: 'Present',
  represente: 'Represente',
  correspondance: 'Vote par correspondance',
  visioconference: 'Visioconference',
  absent: 'Absent',
};

const heure = (d: Date): string =>
  new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Africa/Abidjan',
  }).format(new Date(d));

@Injectable()
export class AssembleePdfService {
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

  private async assemblee(id: string): Promise<Assemblee> {
    const a = await this.db.queryUn<Assemblee>('select * from assemblees where id = $1', [id]);
    if (!a) throw new ErreurMetier('ASSEMBLEE_INTROUVABLE', 404);
    return a;
  }

  private async journaliser(
    par: UtilisateurConnecte,
    action: string,
    entiteId: string,
    donnees: Record<string, unknown>,
  ): Promise<void> {
    await this.db.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'assemblees', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }

  // ---------------------------------------------------------- Avis de convocation

  /**
   * Avis de convocation.
   *
   * Les mentions sont celles qu'impose l'article 29.1 des statuts :
   * dénomination, sigle, forme, capital, siège, RCCM, ordre du jour, jour,
   * heure et lieu, nature de l'assemblée. Une mention manquante fragilise la
   * convocation, donc la délibération.
   *
   * Ce document sert aussi bien à l'insertion dans un journal d'annonces
   * légales qu'à l'envoi individuel — le seul canal ouvert aujourd'hui, faute
   * de coordonnées.
   */
  async avisConvocation(assembleeId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const [s, ag] = await Promise.all([this.societe(), this.assemblee(assembleeId)]);

    const c = await nouveauDocument(`Avis de convocation - ${ag.numero}`, s.denomination);
    await entete(c, s, 'Avis de convocation');
    espace(c, 6);

    paragraphe(
      c,
      `Mesdames et Messieurs les actionnaires de la societe ${s.denomination} sont convoques ` +
        `en ${LIBELLE_TYPE[ag.type_assemblee]}, sur ${RANG[ag.rang_convocation]} convocation.`,
    );
    espace(c, 10);
    filet(c);

    champ(c, 'Nature de l assemblee', LIBELLE_TYPE[ag.type_assemblee] ?? ag.type_assemblee);
    champ(c, 'Date et heure', heure(ag.date_assemblee));
    champ(c, 'Lieu', ag.lieu);
    if (ag.exercice_concerne) champ(c, 'Exercice concerne', String(ag.exercice_concerne));
    champ(c, 'Convocation', `${RANG[ag.rang_convocation]} convocation`);

    filet(c);
    espace(c, 10);

    texte(c, 'Ordre du jour', { taille: 11, police: 'grasse', interligne: 20 });
    if (ag.ordre_du_jour) {
      for (const ligne of ag.ordre_du_jour.split('\n').filter((l) => l.trim())) {
        paragraphe(c, ligne.trim(), 10);
      }
    } else {
      texte(c, 'Ordre du jour non arrete.', { taille: 10 });
    }

    espace(c, 12);
    filet(c);
    texte(c, 'Conditions d admission et de participation', {
      taille: 11,
      police: 'grasse',
      interligne: 20,
    });

    paragraphe(
      c,
      `Le droit d assister a l assemblee est subordonne a l inscription des actions au nom de ` +
        `l actionnaire dans les registres de titres nominatifs tenus par la societe au troisieme ` +
        `jour ouvre precedant l assemblee a zero heure, soit le ` +
        `${dateLongue(new Date(ag.date_arrete_registre))} (statuts, article 29.3.1).`,
      9.5,
    );
    espace(c, 4);
    paragraphe(
      c,
      'Tout actionnaire peut se faire representer par un mandataire de son choix. Un meme ' +
        'mandataire peut representer plusieurs actionnaires. Le mandat doit comporter les nom, ' +
        'prenoms et domicile du mandant, le nombre de ses actions et de ses droits de vote, la ' +
        'nature de l assemblee, la date du mandat et sa signature precedee de la mention ' +
        '« Bon pour pouvoir » (statuts, article 29.3.2).',
      9.5,
    );
    espace(c, 4);
    paragraphe(
      c,
      'Tout actionnaire peut voter par correspondance, sous reserve d informer le Conseil ' +
        'd Administration de son absence trois jours au moins avant l assemblee. Le formulaire ' +
        'doit parvenir a la societe vingt-quatre heures au moins avant la reunion ' +
        '(statuts, article 29.3.3).',
      9.5,
    );

    if (ag.type_assemblee === 'ago' && ag.rang_convocation === 1) {
      espace(c, 8);
      paragraphe(
        c,
        'A defaut de reunir le quart des actions ayant droit de vote, l assemblee sera ' +
          'convoquee une seconde fois et deliberera alors sans condition de quorum ' +
          '(statuts, article 30.1.1).',
        9.5,
      );
    }

    espace(c, 8);
    paragraphe(
      c,
      'Les documents prevus par la loi et les statuts sont tenus a la disposition des ' +
        'actionnaires au siege social dans les quinze jours precedant l assemblee ' +
        '(statuts, article 29.7).',
      9.5,
    );

    espace(c, 24);
    texte(c, `Fait a ${s.ville}, le ${dateLongue()}`, { alignement: 'droite', taille: 10 });
    espace(c, 36);
    texte(c, 'Le Conseil d Administration', { alignement: 'droite', taille: 9.5, police: 'grasse' });

    pied(c, `Convocation ${ag.numero}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.avis_convocation', ag.id, { numero: ag.numero });
    return octets;
  }

  // ------------------------------------------------------- Feuille de présence

  /**
   * Feuille de présence.
   *
   * L'article 29.5.6 des statuts en fixe le contenu : identité et domicile de
   * chaque actionnaire présent ou représenté, identité des mandataires,
   * identité des participants à distance et des votants par correspondance,
   * nombre d'actions et nombre de voix. Elle est émargée, les procurations y
   * sont annexées, et les scrutateurs la certifient.
   */
  async feuillePresence(assembleeId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const [s, ag] = await Promise.all([this.societe(), this.assemblee(assembleeId)]);

    const lignes = await this.db.query<{
      mode: string;
      actions: number;
      voix: number;
      numero: string;
      nom: string;
      prenoms: string | null;
      raison_sociale: string | null;
      adresse: string | null;
      ville: string | null;
      mandataire_nom: string | null;
      mandataire_registre: string | null;
      mandataire_adresse: string | null;
      procuration_reference: string | null;
    }>(
      `select p.mode, p.actions, p.voix, p.procuration_reference,
              a.numero, a.nom, a.prenoms, a.raison_sociale, a.adresse, a.ville,
              p.mandataire_nom,
              m.nom as mandataire_registre,
              m.adresse as mandataire_adresse
         from presences p
         join actionnaires a on a.id = p.actionnaire_id
         left join actionnaires m on m.id = p.mandataire_id
        where p.assemblee_id = $1 and p.mode <> 'absent'
        order by a.nom, a.prenoms`,
      [assembleeId],
    );

    const c = await nouveauDocument(`Feuille de presence - ${ag.numero}`, s.denomination);
    await entete(c, s, 'Feuille de presence');
    espace(c, 4);

    texte(c, `${LIBELLE_TYPE[ag.type_assemblee]} du ${heure(ag.date_assemblee)}`, {
      taille: 10,
      alignement: 'centre',
      interligne: 16,
    });
    texte(c, `${ag.lieu} — ${RANG[ag.rang_convocation]} convocation`, {
      taille: 9.5,
      alignement: 'centre',
      interligne: 20,
    });
    espace(c, 4);

    const colonnes: [string, number][] = [
      ['Numero', 56],
      ['Actionnaire', 128],
      ['Domicile', 268],
      ['Qualite', 358],
      ['Actions', 452],
      ['Voix', 505],
    ];
    const enTete = (): void => {
      const y = c.y;
      for (const [l, x] of colonnes) cellule(c, l, x, y, { police: 'grasse', taille: 8 });
      c.y -= 13;
      filet(c);
    };
    enTete();

    let totalActions = 0;
    let totalVoix = 0;

    for (const l of lignes) {
      if (c.y < 130) {
        nouvellePage(c);
        enTete();
      }
      const y = c.y;
      const nom = l.raison_sociale ?? [l.nom, l.prenoms].filter(Boolean).join(' ');
      const domicile = [l.adresse, l.ville].filter(Boolean).join(', ') || '—';
      const qualite =
        l.mode === 'represente'
          ? `Rep. par ${(l.mandataire_registre ?? l.mandataire_nom ?? '').slice(0, 16)}`
          : (LIBELLE_MODE[l.mode] ?? l.mode);

      cellule(c, l.numero, 56, y);
      cellule(c, nom, 128, y, { maxCar: 28 });
      cellule(c, domicile, 268, y, { maxCar: 18 });
      cellule(c, qualite, 358, y, { maxCar: 20 });
      cellule(c, nombreFr(l.actions), 452, y);
      cellule(c, nombreFr(l.voix), 505, y);

      totalActions += Number(l.actions);
      totalVoix += Number(l.voix);
      c.y -= 12.5;
    }

    espace(c, 6);
    filet(c);

    const y = c.y;
    cellule(c, `TOTAL — ${nombreFr(lignes.length)} actionnaire(s)`, 56, y, { police: 'grasse', taille: 9 });
    cellule(c, nombreFr(totalActions), 452, y, { police: 'grasse', taille: 9 });
    cellule(c, nombreFr(totalVoix), 505, y, { police: 'grasse', taille: 9 });
    c.y -= 20;

    filet(c);
    espace(c, 6);

    // Ventilation par qualité, exigée par l'article 29.5.6
    const parMode = new Map<string, { n: number; voix: number }>();
    for (const l of lignes) {
      const e = parMode.get(l.mode) ?? { n: 0, voix: 0 };
      e.n += 1;
      e.voix += Number(l.voix);
      parMode.set(l.mode, e);
    }
    texte(c, 'Ventilation', { taille: 10, police: 'grasse', interligne: 18 });
    for (const [mode, e] of parMode) {
      champ(c, LIBELLE_MODE[mode] ?? mode, `${nombreFr(e.n)} actionnaire(s) — ${nombreFr(e.voix)} voix`);
    }

    if (ag.actions_ayant_droit) {
      champ(c, 'Actions ayant droit de vote', nombreFr(ag.actions_ayant_droit));
      const pct = (totalVoix / Number(ag.actions_ayant_droit)) * 100;
      champ(c, 'Part representee', `${pct.toFixed(2).replace('.', ',')} %`);
    }

    espace(c, 10);
    paragraphe(
      c,
      'Les procurations sont annexees a la presente feuille. Les actionnaires ayant vote par ' +
        'correspondance ou participe par visioconference sont reputes presents pour le calcul du ' +
        'quorum et de la majorite (statuts, article 29.3.4).',
      9,
    );

    espace(c, 26);
    texte(c, 'Certifiee sincere et veritable par les scrutateurs', { taille: 9.5, police: 'grasse' });
    espace(c, 30);

    const yS = c.y;
    cellule(c, ag.scrutateur_1_nom ?? 'Premier scrutateur', 56, yS, { taille: 9 });
    cellule(c, ag.scrutateur_2_nom ?? 'Second scrutateur', 300, yS, { taille: 9 });
    c.y -= 14;
    cellule(c, '(signature)', 56, c.y, { taille: 8 });
    cellule(c, '(signature)', 300, c.y, { taille: 8 });

    pied(c, `Feuille de presence ${ag.numero}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.feuille_presence', ag.id, {
      numero: ag.numero,
      presents: lignes.length,
      voix: totalVoix,
    });
    return octets;
  }

  // ------------------------------------------------------------ Procès-verbal

  /**
   * Procès-verbal des délibérations.
   *
   * L'article 29.6.5 impose une transcription sur registre spécial coté et
   * paraphé, signée par les membres du bureau. Ce document en est le support :
   * il constate la convocation, le quorum, et le résultat de chaque scrutin.
   */
  async procesVerbal(assembleeId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const [s, ag] = await Promise.all([this.societe(), this.assemblee(assembleeId)]);

    if (!['ouverte', 'close', 'sans_quorum'].includes(ag.statut)) {
      throw new ErreurMetier(
        'ASSEMBLEE_NON_OUVERTE',
        409,
        'Le proces-verbal ne peut etre etabli qu une fois la seance ouverte.',
      );
    }

    const resolutions = await this.db.query<{
      numero_ordre: number;
      intitule: string;
      texte: string | null;
      type_majorite: string;
      voix_pour: number | null;
      voix_contre: number | null;
      voix_abstention: number | null;
      voix_exprimees: number | null;
      adoptee: boolean | null;
      cloture_at: Date | null;
    }>('select * from resolutions where assemblee_id = $1 order by numero_ordre', [assembleeId]);

    const { rows: stats } = await this.db
      .query<{ n: string; voix: string }>(
        `select count(*)::text as n, coalesce(sum(voix), 0)::text as voix
           from presences where assemblee_id = $1 and mode <> 'absent'`,
        [assembleeId],
      )
      .then((r) => ({ rows: r }));

    const c = await nouveauDocument(`Proces-verbal - ${ag.numero}`, s.denomination);
    await entete(c, s, 'Proces-verbal');
    espace(c, 4);

    texte(c, LIBELLE_TYPE[ag.type_assemblee] ?? ag.type_assemblee, {
      taille: 11,
      police: 'grasse',
      alignement: 'centre',
      interligne: 18,
    });
    texte(c, `du ${heure(ag.date_assemblee)}`, {
      taille: 10,
      alignement: 'centre',
      interligne: 22,
    });

    paragraphe(
      c,
      `L an ${new Date(ag.date_assemblee).getFullYear()}, le ${dateLongue(new Date(ag.date_assemblee))}, ` +
        `les actionnaires de la societe ${s.denomination}, ${s.forme_juridique}, au capital de ` +
        `${nombreFr(s.capital_fcfa)} FCFA, dont le siege social est situe ${s.siege_social}, ` +
        `${s.ville}${s.rccm ? `, immatriculee au RCCM sous le numero ${s.rccm}` : ''}, se sont ` +
        `reunis en ${LIBELLE_TYPE[ag.type_assemblee]} a ${ag.lieu}, sur ` +
        `${RANG[ag.rang_convocation]} convocation.`,
    );

    espace(c, 10);
    filet(c);
    texte(c, 'Constitution du bureau', { taille: 11, police: 'grasse', interligne: 18 });
    champ(c, 'President', ag.president_nom ?? '—');
    champ(c, 'Premier scrutateur', ag.scrutateur_1_nom ?? '—');
    champ(c, 'Second scrutateur', ag.scrutateur_2_nom ?? '—');
    champ(c, 'Secretaire', ag.secretaire_nom ?? '—');

    espace(c, 6);
    filet(c);
    texte(c, 'Constatation du quorum', { taille: 11, police: 'grasse', interligne: 18 });

    const ayantDroit = Number(ag.actions_ayant_droit ?? 0);
    const representees = Number(ag.actions_representees ?? 0);
    const fraction = Number(ag.quorum_requis_fraction);
    const requises = Math.ceil(ayantDroit * fraction);

    champ(c, 'Corps electoral arrete au', dateLongue(new Date(ag.date_arrete_registre)));
    champ(c, 'Actions ayant droit de vote', nombreFr(ayantDroit));
    champ(c, 'Actionnaires presents ou representes', nombreFr(stats[0]?.n ?? 0));
    champ(c, 'Voix presentes ou representees', nombreFr(representees));
    champ(
      c,
      'Quorum statutaire',
      fraction === 0
        ? 'Aucun quorum requis (deuxieme convocation)'
        : `${(fraction * 100).toFixed(0)} % — soit ${nombreFr(requises)} voix`,
    );
    champ(c, 'Quorum', ag.quorum_atteint ? 'ATTEINT' : 'NON ATTEINT');

    if (!ag.quorum_atteint) {
      espace(c, 8);
      paragraphe(
        c,
        'Le quorum statutaire n etant pas atteint, l assemblee n a pu valablement deliberer. ' +
          'Elle sera convoquee a nouveau conformement aux statuts.',
      );
      espace(c, 20);
    } else {
      espace(c, 8);
      paragraphe(
        c,
        'Le quorum etant atteint, l assemblee est declaree regulierement constituee et peut ' +
          'valablement deliberer sur les questions portees a son ordre du jour.',
      );

      espace(c, 12);
      filet(c);
      texte(c, 'Deliberations', { taille: 11, police: 'grasse', interligne: 20 });

      for (const r of resolutions) {
        assurerPlace(c, 120);
        espace(c, 4);
        texte(c, `Resolution n° ${r.numero_ordre}`, { taille: 10, police: 'grasse', interligne: 16 });
        paragraphe(c, r.intitule, 10);
        if (r.texte) paragraphe(c, r.texte, 9.5);

        // Une résolution dont le scrutin n'est pas clos ne peut pas figurer au
        // procès-verbal avec un résultat : le dire explicitement vaut mieux
        // qu'afficher des zéros trompeurs.
        if (!r.cloture_at) {
          texte(c, 'Scrutin non clos a la date d etablissement du present proces-verbal.', {
            taille: 9.5,
            police: 'italique',
          });
          espace(c, 4);
          filet(c);
          continue;
        }

        const pour = Number(r.voix_pour ?? 0);
        const contre = Number(r.voix_contre ?? 0);
        const abst = Number(r.voix_abstention ?? 0);
        const expr = Number(r.voix_exprimees ?? 0);

        espace(c, 2);
        const y = c.y;
        cellule(c, `Pour : ${nombreFr(pour)}`, 70, y, { taille: 9 });
        cellule(c, `Contre : ${nombreFr(contre)}`, 190, y, { taille: 9 });
        cellule(c, `Abstention : ${nombreFr(abst)}`, 310, y, { taille: 9 });
        c.y -= 14;

        const exigee =
          r.type_majorite === 'unanimite'
            ? 'unanimite des membres presents ou representes'
            : r.type_majorite === 'deux_tiers'
              ? 'deux tiers des voix exprimees'
              : 'majorite des voix exprimees';

        paragraphe(
          c,
          `Voix exprimees : ${nombreFr(expr)} (les abstentions et bulletins blancs ne sont pas ` +
            `pris en compte). Majorite exigee : ${exigee}.`,
          9,
        );

        texte(c, r.adoptee ? 'Cette resolution est ADOPTEE.' : 'Cette resolution est REJETEE.', {
          taille: 10,
          police: 'grasse',
          interligne: 18,
        });
        espace(c, 4);
        filet(c);
      }
    }

    assurerPlace(c, 160);
    espace(c, 10);
    paragraphe(
      c,
      "L ordre du jour etant epuise et personne ne demandant plus la parole, la seance est levee.",
    );
    espace(c, 6);
    paragraphe(
      c,
      'De tout ce que dessus, il a ete dresse le present proces-verbal qui, apres lecture, a ete ' +
        'signe par les membres du bureau.',
    );

    espace(c, 34);
    const ySig = c.y;
    cellule(c, 'Le President', 56, ySig, { police: 'grasse', taille: 9 });
    cellule(c, 'Le Secretaire', 320, ySig, { police: 'grasse', taille: 9 });
    c.y -= 12;
    cellule(c, ag.president_nom ?? '', 56, c.y, { taille: 8.5 });
    cellule(c, ag.secretaire_nom ?? '', 320, c.y, { taille: 8.5 });

    c.y -= 44;
    const ySc = c.y;
    cellule(c, 'Premier scrutateur', 56, ySc, { police: 'grasse', taille: 9 });
    cellule(c, 'Second scrutateur', 320, ySc, { police: 'grasse', taille: 9 });
    c.y -= 12;
    cellule(c, ag.scrutateur_1_nom ?? '', 56, c.y, { taille: 8.5 });
    cellule(c, ag.scrutateur_2_nom ?? '', 320, c.y, { taille: 8.5 });

    pied(c, `Proces-verbal ${ag.numero}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.proces_verbal', ag.id, {
      numero: ag.numero,
      resolutions: resolutions.length,
      adoptees: resolutions.filter((r) => r.adoptee).length,
      empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
    });
    return octets;
  }
}
