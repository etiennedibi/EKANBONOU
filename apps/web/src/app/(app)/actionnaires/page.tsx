'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, fcfa, nombre, pourcentage, nomComplet, telechargerPdf, ErreurApi } from '@/lib/api';
import { FormulaireActionnaire } from '@/components/formulaire-actionnaire';
import { useSession } from '@/lib/session-context';

interface Ligne {
  id: string;
  numero: string;
  nom: string;
  prenoms: string | null;
  raison_sociale: string | null;
  ville: string | null;
  statut: string;
  actions: number;
  valeur_fcfa: string;
  pourcentage_capital: string;
}

const LIBELLE_STATUT: Record<string, { texte: string; classe: string }> = {
  actif: { texte: 'Actif', classe: 'bg-emerald-50 text-emerald-700' },
  a_verifier: { texte: 'À vérifier', classe: 'bg-amber-50 text-amber-700' },
  suspendu: { texte: 'Suspendu', classe: 'bg-red-50 text-red-700' },
  decede: { texte: 'Décédé', classe: 'bg-slate-100 text-slate-600' },
  sorti: { texte: 'Sorti', classe: 'bg-slate-100 text-slate-600' },
};

export default function PageActionnaires() {
  const [recherche, setRecherche] = useState('');
  const [statut, setStatut] = useState('');
  const [page, setPage] = useState(1);
  const [donnees, setDonnees] = useState<{ elements: Ligne[]; pagination: { total: number; pages: number } } | null>(null);
  const [chargement, setChargement] = useState(true);
  const [exportEnCours, setExportEnCours] = useState(false);
  const [erreurExport, setErreurExport] = useState<string | null>(null);
  const [creation, setCreation] = useState(false);

  const { utilisateur } = useSession();
  const router = useRouter();
  const peutCreer =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const charger = useCallback(async () => {
    setChargement(true);
    const p = new URLSearchParams({ page: String(page), taille: '50' });
    if (recherche.trim()) p.set('recherche', recherche.trim());
    if (statut) p.set('statut', statut);
    try {
      setDonnees(await api(`/actionnaires?${p}`));
    } finally {
      setChargement(false);
    }
  }, [page, recherche, statut]);

  // Recherche différée : on n'interroge pas l'API à chaque frappe.
  useEffect(() => {
    const t = setTimeout(() => void charger(), 300);
    return () => clearTimeout(t);
  }, [charger]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Actionnaires</h1>
          {donnees && (
            <span className="tabulaire text-sm text-slate-500">
              {nombre(donnees.pagination.total)} inscrit(s)
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={async () => {
              setErreurExport(null);
              setExportEnCours(true);
              try {
                await telechargerPdf('/documents/registre', 'registre-actionnaires.pdf');
              } catch (e) {
                setErreurExport(e instanceof ErreurApi ? e.message : 'Export impossible.');
              } finally {
                setExportEnCours(false);
              }
            }}
            disabled={exportEnCours}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            {exportEnCours ? 'Génération…' : 'Registre (PDF)'}
          </button>
          {peutCreer && (
            <>
              <Link
                href="/coordonnees"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Coordonnées & import
              </Link>
              <button
                onClick={() => setCreation((v) => !v)}
                className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
              >
                {creation ? 'Fermer' : 'Nouvel actionnaire'}
              </button>
            </>
          )}
        </div>
      </div>

      {erreurExport && (
        <p className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700">{erreurExport}</p>
      )}

      {creation && peutCreer && (
        <FormulaireActionnaire
          onTermine={(id) => {
            setCreation(false);
            if (id) router.push(`/actionnaires/${id}`);
            else void charger();
          }}
          onAnnuler={() => setCreation(false)}
        />
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={recherche}
          onChange={(e) => {
            setRecherche(e.target.value);
            setPage(1);
          }}
          placeholder="Rechercher par nom, prénoms ou numéro…"
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
        />
        <select
          value={statut}
          onChange={(e) => {
            setStatut(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
        >
          <option value="">Tous les statuts</option>
          <option value="actif">Actifs</option>
          <option value="a_verifier">À vérifier</option>
          <option value="suspendu">Suspendus</option>
          <option value="sorti">Sortis</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2.5 font-medium">Actionnaire</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">Statut</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                <th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">Valeur</th>
                <th className="px-4 py-2.5 text-right font-medium">Part</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {donnees?.elements.map((a) => {
                const s = LIBELLE_STATUT[a.statut] ?? { texte: a.statut, classe: 'bg-slate-100 text-slate-600' };
                return (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <Link href={`/actionnaires/${a.id}`} className="font-medium text-ekan-700 hover:underline">
                        {nomComplet(a)}
                      </Link>
                      <p className="tabulaire text-xs text-slate-400">
                        {a.numero}
                        {a.ville ? ` · ${a.ville}` : ''}
                      </p>
                    </td>
                    <td className="hidden px-4 py-2.5 md:table-cell">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.classe}`}>
                        {s.texte}
                      </span>
                    </td>
                    <td className="tabulaire px-4 py-2.5 text-right text-slate-700">{nombre(a.actions)}</td>
                    <td className="tabulaire hidden px-4 py-2.5 text-right text-slate-600 sm:table-cell">
                      {fcfa(a.valeur_fcfa)}
                    </td>
                    <td className="tabulaire px-4 py-2.5 text-right font-medium text-slate-900">
                      {pourcentage(a.pourcentage_capital)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {chargement && <p className="px-4 py-3 text-sm text-slate-500">Chargement…</p>}
        {!chargement && donnees?.elements.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-slate-500">Aucun actionnaire ne correspond.</p>
        )}
      </div>

      {donnees && donnees.pagination.pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="rounded-lg border border-slate-300 px-3 py-1.5 transition hover:bg-slate-50 disabled:opacity-40"
          >
            Précédent
          </button>
          <span className="tabulaire text-slate-500">
            Page {page} sur {donnees.pagination.pages}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(donnees.pagination.pages, p + 1))}
            disabled={page >= donnees.pagination.pages}
            className="rounded-lg border border-slate-300 px-3 py-1.5 transition hover:bg-slate-50 disabled:opacity-40"
          >
            Suivant
          </button>
        </div>
      )}
    </div>
  );
}
