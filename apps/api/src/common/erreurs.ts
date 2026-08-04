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
  FICHIER_VIDE: 'Le fichier ne contient aucune ligne de données.',
  COLONNE_NUMERO_ABSENTE: 'La colonne « Numéro » est obligatoire pour le rapprochement.',
  TELEPHONE_DEJA_UTILISE: 'Ce numéro de téléphone est déjà rattaché à un autre actionnaire.',
  ACTIONNAIRE_DETIENT_ENCORE:
    'Cet actionnaire détient encore des actions : ses titres doivent d’abord être cédés.',

  // Cotisations
  MONTANT_INVALIDE: 'Le montant doit être un entier positif en FCFA.',
  PAIEMENT_INTROUVABLE: 'Paiement introuvable.',
  PAIEMENT_DEJA_ANNULE: 'Ce paiement a déjà été annulé.',
  CATEGORIE_RESERVEE:
    'La catégorie « cotisation » est réservée aux paiements de membres, saisis via un reçu.',

  // Prêts
  PRET_INTROUVABLE: 'Prêt introuvable.',
  PRET_ETAT_INVALIDE: 'Cette action n’est pas possible dans l’état actuel du prêt.',
  PLAFOND_DEPASSE: 'Le montant accordé dépasse le plafond de prêt autorisé.',
  DUREE_INVALIDE: 'La durée de remboursement dépasse la durée maximale autorisée.',
  REMBOURSEMENT_INTROUVABLE: 'Remboursement introuvable.',
  REMBOURSEMENT_DEJA_ANNULE: 'Ce remboursement a déjà été annulé.',
  REMBOURSEMENT_EXCESSIF: 'Le remboursement dépasse le solde restant dû du prêt.',

  // Fonds de solidarité
  CONTRIBUTION_INTROUVABLE: 'Contribution introuvable.',
  CONTRIBUTION_DEJA_ANNULEE: 'Cette contribution a déjà été annulée.',
  AIDE_INTROUVABLE: 'Demande d’aide introuvable.',
  AIDE_ETAT_INVALIDE: 'Cette action n’est pas possible dans l’état actuel de la demande d’aide.',
  FONDS_INSUFFISANT: 'Le solde du fonds de solidarité est insuffisant pour verser cette aide.',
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

  // Assemblées générales
  ASSEMBLEE_INTROUVABLE: 'Assemblée introuvable.',
  ASSEMBLEE_DEJA_CONVOQUEE: 'Cette assemblée a déjà été convoquée.',
  ASSEMBLEE_NON_CONVOQUEE: 'Cette assemblée n’a pas encore été convoquée.',
  ASSEMBLEE_NON_OUVERTE: 'La séance n’est pas ouverte.',
  ASSEMBLEE_CLOSE: 'Cette assemblée est close.',
  DELAI_CONVOCATION_INSUFFISANT:
    'Le délai de convocation prévu par les statuts n’est pas respecté.',
  CORPS_ELECTORAL_VIDE: 'Aucun actionnaire ne détenait d’actions à la date d’arrêté du registre.',
  HORS_CORPS_ELECTORAL:
    'Cet actionnaire ne figure pas au corps électoral arrêté pour cette assemblée.',
  RESOLUTION_INTROUVABLE: 'Résolution introuvable.',
  RESOLUTIONS_EN_COURS: 'Des scrutins ne sont pas clos.',
  SCRUTIN_DEJA_CLOS: 'Ce scrutin est déjà clos.',
  CONVOCATION_INTROUVABLE: 'Convocation introuvable.',
  CONVOCATION_DEJA_EMISE: 'Une convocation a déjà été émise pour cet actionnaire.',
  ACTIONNAIRE_ABSENT:
    'Cet actionnaire n’est ni présent, ni représenté, ni votant par correspondance : il ne peut pas voter.',
  VOIX_INSUFFISANTES: 'Le nombre de voix dépasse celui détenu par l’actionnaire.',
  DEJA_VOTE: 'Cet actionnaire a déjà voté sur cette résolution.',

  // Dividendes
  DISTRIBUTION_INTROUVABLE: 'Campagne de distribution introuvable.',
  DIVIDENDE_INTROUVABLE: 'Ligne de dividende introuvable.',
  DISTRIBUTION_FIGEE: 'Cette campagne ne peut plus être recalculée.',
  DISTRIBUTION_NON_CALCULEE: 'La répartition n’a pas encore été calculée.',
  DISTRIBUTION_NON_VALIDEE: 'La distribution n’est pas validée.',
  MONTANT_SUPERIEUR_DISTRIBUABLE: 'Le montant dépasse le bénéfice distribuable.',
  MONTANT_TROP_FAIBLE: 'Le montant ne permet pas d’attribuer au moins un franc par action.',
  AUCUN_BENEFICIAIRE: 'Aucun actionnaire ne détenait d’actions à la date d’arrêté.',
  RESOLUTION_REQUISE:
    'Une distribution doit s’adosser à une résolution d’assemblée générale adoptée.',
  RESOLUTION_NON_ADOPTEE: 'La résolution rattachée n’a pas été adoptée.',
  DISTRIBUTION_FICTIVE:
    'Distribution interdite : les capitaux propres tomberaient sous le seuil légal.',
  DISTRIBUTION_EXERCICE_EXISTE: 'Une campagne existe déjà pour cet exercice.',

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
  TROP_DE_REQUETES: 'Trop de requêtes. Réessayez dans un instant.',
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

/**
 * Traduit une erreur levée par la base en erreur métier.
 *
 * Les règles de fond sont portées par des triggers et des contraintes : sans
 * cette traduction, un refus légitime remonterait en « erreur interne » et
 * l'utilisateur ne saurait pas ce qu'on lui reproche.
 */
export function traduireErreurPostgres(e: unknown): ErreurMetier | null {
  const msg = e instanceof Error ? e.message : String(e);

  // Registre des titres
  if (msg.includes('append-only')) return new ErreurMetier('REGISTRE_IMMUABLE', 409);
  if (msg.includes('ne détient que')) return new ErreurMetier('SOLDE_INSUFFISANT', 409, msg);
  if (msg.includes('Invariant violé')) return new ErreurMetier('CAPITAL_DEPASSE', 409, msg);

  // Assemblées générales
  if (msg.includes('Scrutin clos')) return new ErreurMetier('SCRUTIN_DEJA_CLOS', 409, msg);
  if (msg.includes("n'est pas ouverte")) return new ErreurMetier('ASSEMBLEE_NON_OUVERTE', 409, msg);
  if (msg.includes('ne figure pas au corps électoral')) {
    return new ErreurMetier('HORS_CORPS_ELECTORAL', 422, msg);
  }
  if (msg.includes('ni présent, ni représenté')) {
    return new ErreurMetier('ACTIONNAIRE_ABSENT', 422, msg);
  }
  if (msg.includes('supérieures aux voix détenues')) {
    return new ErreurMetier('VOIX_INSUFFISANTES', 422, msg);
  }
  if (msg.includes('statut « ') && msg.includes('définitif')) {
    return new ErreurMetier('OPERATION_DEJA_TRANCHEE', 409, msg);
  }

  // Contraintes d'unicité les plus fréquentes
  if (msg.includes('votes_resolution_id_actionnaire_id_key')) {
    return new ErreurMetier('DEJA_VOTE', 409);
  }
  if (msg.includes('convocations_assemblee_id_actionnaire_id_key')) {
    return new ErreurMetier('CONVOCATION_DEJA_EMISE', 409);
  }

  // Dividendes
  if (msg.includes('Bouclage rompu')) return new ErreurMetier('ERREUR_INTERNE', 500, msg);
  if (msg.includes('Distribution interdite')) {
    return new ErreurMetier('DISTRIBUTION_FICTIVE', 422, msg);
  }
  if (msg.includes('Campagne validée')) return new ErreurMetier('DISTRIBUTION_FIGEE', 409, msg);
  if (msg.includes('distributions_exercice_key')) {
    return new ErreurMetier('DISTRIBUTION_EXERCICE_EXISTE', 409);
  }

  return null;
}
