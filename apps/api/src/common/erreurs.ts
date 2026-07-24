/**
 * Catalogue des erreurs métier.
 *
 * Règle : le message technique d'une exception ne sort JAMAIS de l'API.
 * Le client reçoit un code stable et un message en français résolu depuis ce
 * code — l'un pour le programme, l'autre pour l'utilisateur.
 */
export const CODES_ERREUR = {
  // Authentification
  IDENTIFIANTS_INVALIDES: 'Numéro de téléphone ou mot de passe incorrect.',
  COMPTE_VERROUILLE: 'Compte temporairement verrouillé après plusieurs tentatives infructueuses.',
  COMPTE_SUSPENDU: 'Ce compte est suspendu. Contactez l’administrateur.',
  JETON_INVALIDE: 'Session invalide ou expirée. Reconnectez-vous.',
  JETON_EXPIRE: 'Session expirée. Reconnectez-vous.',
  JETON_REUTILISE: 'Session révoquée pour raison de sécurité. Reconnectez-vous.',
  MOT_DE_PASSE_FAIBLE: 'Le mot de passe ne respecte pas la politique de sécurité.',
  CHANGEMENT_MDP_REQUIS: 'Vous devez changer votre mot de passe avant de continuer.',
  TELEPHONE_INVALIDE: 'Le numéro de téléphone est invalide.',

  // Autorisation
  NON_AUTHENTIFIE: 'Authentification requise.',
  ACCES_REFUSE: 'Vous n’avez pas les droits nécessaires pour cette opération.',

  // Métier
  ACTIONNAIRE_INTROUVABLE: 'Actionnaire introuvable.',
  AUCUNE_MODIFICATION: 'Aucun champ n’a été modifié.',
  TELEPHONE_DEJA_UTILISE: 'Ce numéro de téléphone est déjà rattaché à un autre actionnaire.',
  ACTIONNAIRE_DETIENT_ENCORE:
    'Cet actionnaire détient encore des actions : ses titres doivent d’abord être cédés.',
  ANOMALIE_INTROUVABLE: 'Anomalie introuvable.',
  ANOMALIE_DEJA_RESOLUE: 'Cette anomalie a déjà été résolue.',
  SOLDE_INSUFFISANT: 'L’actionnaire ne détient pas assez d’actions pour cette opération.',
  CAPITAL_DEPASSE: 'L’opération porterait le total détenu au-delà des actions émises.',
  REGISTRE_IMMUABLE: 'Le registre des titres ne peut être modifié. Utilisez une contre-passation.',
  QUANTITE_INVALIDE: 'La quantité d’actions doit être un entier strictement positif.',

  // Opérations sur titres
  OPERATION_INTROUVABLE: 'Opération introuvable.',
  OPERATION_DEJA_TRANCHEE: 'Cette opération a déjà été validée ou rejetée.',
  VALIDATION_PAR_SOUMETTEUR:
    'Vous avez saisi cette opération : sa validation revient à une autre personne.',
  CONTREPARTIE_REQUISE: 'Une cession ou un transfert exige un cédant.',

  // Documents
  AUCUNE_ACTION_DETENUE:
    'Cette personne ne détient aucune action : aucun document de détention ne peut être délivré.',
  DOCUMENT_INTROUVABLE: 'Document introuvable.',
  DOCUMENT_DEJA_DEPOSE: 'Ce fichier a déjà été déposé pour cet actionnaire.',
  DOCUMENT_CORROMPU:
    'Le fichier stocké est illisible ou a été altéré. L’incident a été enregistré.',
  FICHIER_TROP_VOLUMINEUX: 'Le fichier dépasse la taille maximale autorisée.',
  TYPE_FICHIER_REFUSE: 'Ce type de fichier n’est pas accepté.',
  FICHIER_ABSENT: 'Aucun fichier n’a été transmis.',
  STOCKAGE_INDISPONIBLE:
    'Le service de stockage des pièces n’est pas disponible. Contactez l’administrateur.',

  // Technique
  DONNEES_INVALIDES: 'Les données transmises sont invalides.',
  ERREUR_INTERNE: 'Une erreur interne est survenue. L’incident a été enregistré.',
} as const;

export type CodeErreur = keyof typeof CODES_ERREUR;

export class ErreurMetier extends Error {
  constructor(
    readonly code: CodeErreur,
    readonly statut: number = 400,
    readonly details?: unknown,
  ) {
    super(CODES_ERREUR[code]);
    this.name = 'ErreurMetier';
  }
}

/** Traduit une erreur Postgres levée par un trigger en erreur métier. */
export function traduireErreurPostgres(e: unknown): ErreurMetier | null {
  const msg = e instanceof Error ? e.message : String(e);

  if (msg.includes('append-only')) return new ErreurMetier('REGISTRE_IMMUABLE', 409);
  if (msg.includes('ne détient que')) return new ErreurMetier('SOLDE_INSUFFISANT', 409, msg);
  if (msg.includes('Invariant violé')) return new ErreurMetier('CAPITAL_DEPASSE', 409, msg);

  return null;
}
