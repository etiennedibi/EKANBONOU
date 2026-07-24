import { z } from 'zod';
import parsePhoneNumber from 'libphonenumber-js';

/**
 * Contrats de saisie d'une fiche actionnaire.
 *
 * Le téléphone est normalisé au format E.164 dès la validation : le registre
 * ne doit pas contenir à la fois « 0700000001 » et « +2250700000001 » pour la
 * même personne.
 */

const telephone = z
  .string()
  .trim()
  .min(8)
  .transform((v, ctx) => {
    const n = parsePhoneNumber(v, 'CI');
    if (!n?.isValid()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Numéro de téléphone invalide.' });
      return z.NEVER;
    }
    return n.number;
  });

const texteCourt = z.string().trim().min(1).max(200);
const texteLong = z.string().trim().min(1).max(500);
const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

const champsCommuns = {
  telephone: telephone.nullish(),
  telephoneSecondaire: telephone.nullish(),
  email: z.string().trim().email('Adresse électronique invalide.').max(200).nullish(),
  adresse: texteLong.nullish(),
  ville: texteCourt.nullish(),
  pays: z.string().length(2).toUpperCase().default('CI'),
  antenneRegionale: texteCourt.nullish(),
  banque: texteCourt.nullish(),
  numeroCompte: z.string().trim().max(50).nullish(),
};

/** Personne physique : nom obligatoire. */
const physique = z.object({
  typePersonne: z.literal('physique'),
  nom: texteCourt,
  prenoms: texteCourt.nullish(),
  dateNaissance: dateIso.nullish(),
  lieuNaissance: texteCourt.nullish(),
  nationalite: z.string().length(2).toUpperCase().nullish(),
  genre: z.enum(['M', 'F', 'autre']).nullish(),
  ...champsCommuns,
});

/** Personne morale : raison sociale et représentant légal. */
const morale = z.object({
  typePersonne: z.literal('morale'),
  raisonSociale: texteCourt,
  rccm: texteCourt.nullish(),
  representantLegal: texteCourt.nullish(),
  ...champsCommuns,
});

export const creationSchema = z.discriminatedUnion('typePersonne', [physique, morale]);
export type Creation = z.infer<typeof creationSchema>;

/**
 * Mise à jour : tous les champs facultatifs, le type de personne n'est pas
 * modifiable — une personne physique ne devient pas une société.
 */
export const modificationSchema = z
  .object({
    nom: texteCourt.optional(),
    prenoms: texteCourt.nullish(),
    dateNaissance: dateIso.nullish(),
    lieuNaissance: texteCourt.nullish(),
    nationalite: z.string().length(2).toUpperCase().nullish(),
    genre: z.enum(['M', 'F', 'autre']).nullish(),
    raisonSociale: texteCourt.optional(),
    rccm: texteCourt.nullish(),
    representantLegal: texteCourt.nullish(),
    telephone: telephone.nullish(),
    telephoneSecondaire: telephone.nullish(),
    email: z.string().trim().email('Adresse électronique invalide.').max(200).nullish(),
    adresse: texteLong.nullish(),
    ville: texteCourt.nullish(),
    pays: z.string().length(2).toUpperCase().optional(),
    antenneRegionale: texteCourt.nullish(),
    banque: texteCourt.nullish(),
    numeroCompte: z.string().trim().max(50).nullish(),
    motif: z
      .string()
      .trim()
      .min(5, 'Indiquez le motif de la modification (5 caractères minimum).')
      .max(500),
  })
  .refine((v) => Object.keys(v).length > 1, {
    message: 'Aucune modification transmise.',
  });

export type Modification = z.infer<typeof modificationSchema>;

export const changementStatutSchema = z.object({
  statut: z.enum(['actif', 'a_verifier', 'suspendu', 'decede', 'sorti', 'archive']),
  motif: z
    .string()
    .trim()
    .min(5, 'Le motif du changement de statut est obligatoire (5 caractères minimum).')
    .max(500),
  dateSortie: dateIso.nullish(),
});

/** Correspondance entre les champs de l'API et les colonnes de la base. */
export const COLONNES: Record<string, string> = {
  nom: 'nom',
  prenoms: 'prenoms',
  dateNaissance: 'date_naissance',
  lieuNaissance: 'lieu_naissance',
  nationalite: 'nationalite',
  genre: 'genre',
  raisonSociale: 'raison_sociale',
  rccm: 'rccm',
  representantLegal: 'representant_legal',
  telephone: 'telephone',
  telephoneSecondaire: 'telephone_secondaire',
  email: 'email',
  adresse: 'adresse',
  ville: 'ville',
  pays: 'pays',
  antenneRegionale: 'antenne_regionale',
  banque: 'banque',
  numeroCompte: 'numero_compte',
};
