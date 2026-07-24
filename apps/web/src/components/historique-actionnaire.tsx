'use client';

import { useEffect, useState } from 'react';
import { api, dateFr } from '@/lib/api';

interface Entree {
  id: number;
  action: string;
  donnees_avant: Record<string, unknown> | null;
  donnees_apres: Record<string, unknown> | null;
  created_at: string;
  auteur: string | null;
  role_utilisateur: string | null;
}

const LIBELLE_ACTION: Record<string, string> = {
  'actionnaire.creation': 'Création de la fiche',
  'actionnaire.modification': 'Modification',
  'actionnaire.changement_statut': 'Changement de statut',
  'document.attestation': 'Attestation délivrée',
  'document.certificat': 'Certificat délivré',
  'document.televersement': 'Pièce déposée',
  'document.consultation': 'Pièce consultée',
  'document.archivage': 'Pièce archivée',
};

const LIBELLE_CHAMP: Record<string, string> = {
  nom: 'Nom',
  prenoms: 'Prénoms',
  raison_sociale: 'Raison sociale',
  telephone: 'Téléphone',
  telephone_secondaire: 'Téléphone secondaire',
  email: 'Adresse électronique',
  adresse: 'Adresse',
  ville: 'Ville',
  antenne_regionale: 'Antenne régionale',
  banque: 'Banque',
  numero_compte: 'Numéro de compte',
  date_naissance: 'Date de naissance',
  lieu_naissance: 'Lieu de naissance',
  genre: 'Genre',
  statut: 'Statut',
  rccm: 'RCCM',
  representant_legal: 'Représentant légal',
};

const affiche = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v);
  return s.length > 10 && /^\d{4}-\d{2}-\d{2}T/.test(s) ? s.slice(0, 10) : s;
};

export function HistoriqueActionnaire({ actionnaireId }: { actionnaireId: string }) {
  const [entrees, setEntrees] = useState<Entree[]>([]);
  const [chargement, setChargement] = useState(true);
  const [ouvert, setOuvert] = useState(false);

  useEffect(() => {
    if (!ouvert) return;
    api<{ elements: Entree[] }>(`/actionnaires/${actionnaireId}/historique`)
      .then((r) => setEntrees(r.elements))
      .catch(() => setEntrees([]))
      .finally(() => setChargement(false));
  }, [actionnaireId, ouvert]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <button
        onClick={() => setOuvert((v) => !v)}
        className="flex w-full items-center justify-between text-left"
      >
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Historique des modifications</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Extrait du journal d’audit, qui est inaltérable.
          </p>
        </div>
        <span className="text-sm text-slate-500">{ouvert ? 'Masquer' : 'Afficher'}</span>
      </button>

      {ouvert &&
        (chargement ? (
          <p className="mt-3 text-sm text-slate-500">Chargement…</p>
        ) : entrees.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">Aucune trace enregistrée.</p>
        ) : (
          <ol className="mt-4 space-y-3 border-l border-slate-200 pl-4">
            {entrees.map((e) => {
              const avant = e.donnees_avant ?? {};
              const apres = e.donnees_apres ?? {};
              const motif = apres.motif as string | undefined;
              const champs = Object.keys(avant).filter((c) => c !== 'motif');

              return (
                <li key={e.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-ekan-500" />
                  <p className="text-sm font-medium text-slate-900">
                    {LIBELLE_ACTION[e.action] ?? e.action}
                  </p>
                  <p className="text-xs text-slate-500">
                    {dateFr(e.created_at)}
                    {e.auteur && ` · ${e.auteur}`}
                  </p>

                  {champs.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {champs.map((c) => (
                        <li key={c} className="text-sm text-slate-600">
                          <span className="text-slate-500">
                            {LIBELLE_CHAMP[c] ?? c}
                          </span>{' '}
                          : <span className="line-through decoration-slate-300">{affiche(avant[c])}</span>{' '}
                          → <span className="font-medium text-slate-900">{affiche(apres[c])}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {motif && (
                    <p className="mt-1 text-xs italic text-slate-500">Motif : {motif}</p>
                  )}
                </li>
              );
            })}
          </ol>
        ))}
    </section>
  );
}
