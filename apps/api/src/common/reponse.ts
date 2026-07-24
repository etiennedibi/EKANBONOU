/**
 * Enveloppe unique des réponses en succès, symétrique de celle des erreurs
 * produite par FiltreExceptions. Le message est toujours en français.
 */
export function reponse<T extends object>(
  message: string,
  donnees?: T,
): { status: 'success'; generatedAt: string; message: string } & T {
  return {
    status: 'success',
    generatedAt: new Date().toISOString(),
    message,
    ...(donnees ?? ({} as T)),
  };
}

/** Enveloppe paginée. */
export function reponsePaginee<T>(
  message: string,
  elements: T[],
  pagination: { page: number; taille: number; total: number },
) {
  return {
    status: 'success' as const,
    generatedAt: new Date().toISOString(),
    message,
    elements,
    pagination: {
      ...pagination,
      pages: Math.max(1, Math.ceil(pagination.total / pagination.taille)),
    },
  };
}
