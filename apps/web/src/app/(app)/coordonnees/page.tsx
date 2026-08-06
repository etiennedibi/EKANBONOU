'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, nombre, pourcentage, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Completude {
  global: {
    total: number;
    telephone: number;
    email: number;
    accord_courriel: number;
    adresse: number;
    coordonnees_bancaires: number;
    date_naissance: number;
    sans_contact: number;
    avec_compte: number;
  };
  parAntenne: { antenne: string; total: number; avec_telephone: number }[];
}

interface LigneRapport {
  ligne: number;
  numero: string;
  nom: string;
  statut: 'mis_a_jour' | 'inchange' | 'introuvable' | 'erreur';
  champsModifies: string[];
  erreurs: string[];
}
interface Rapport {
  simulation: boolean;
  lignesLues: number;
  misAJour: number;
  inchanges: number;
  introuvables: number;
  enErreur: number;
  details: LigneRapport[];
}

const STYLE_LIGNE: Record<string, string> = {
  mis_a_jour: 'text-emerald-700',
  inchange: 'text-slate-400',
  introuvable: 'text-amber-700',
  erreur: 'text-red-700',
};

function Barre({ libelle, n, total }: { libelle: string; n: number; total: number }) {
  const p = total > 0 ? (n / total) * 100 : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-slate-700">{libelle}</span>
        <span className="tabulaire text-slate-500">
          {nombre(n)} / {nombre(total)} · {p.toFixed(0)} %
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full ${p === 0 ? '' : p < 50 ? 'bg-amber-400' : 'bg-ekan-500'}`}
          style={{ width: `${p}%` }}
        />
      </div>
    </div>
  );
}

export default function PageCoordonnees() {
  const { utilisateur } = useSession();
  const peutImporter =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const [c, setC] = useState<Completude | null>(null);
  const [rapport, setRapport] = useState<Rapport | null>(null);
  const [fichier, setFichier] = useState<File | null>(null);
  const [enCours, setEnCours] = useState<'simulation' | 'import' | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const champFichier = useRef<HTMLInputElement>(null);

  const charger = useCallback(async () => {
    try {
      setC(await api<Completude>('/actionnaires/completude'));
    } catch {
      /* silencieux */
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function envoyer(simulation: boolean) {
    if (!fichier) return;
    setErreur(null);
    setEnCours(simulation ? 'simulation' : 'import');
    try {
      const fd = new FormData();
      fd.append('fichier', fichier);
      const res = await fetch(`/api/actionnaires/import-coordonnees?simulation=${simulation}`, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const corps = await res.json().catch(() => ({}));
      if (!res.ok) {
        const e = (corps as { error?: { message: string; details?: string } }).error;
        throw new Error(e?.details ?? e?.message ?? 'Import impossible.');
      }
      setRapport(corps.rapport);
      if (!simulation) {
        await charger();
        setFichier(null);
        if (champFichier.current) champFichier.current.value = '';
      }
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Import impossible.');
    } finally {
      setEnCours(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href="/actionnaires" className="text-sm text-slate-500 hover:underline">
          ← Actionnaires
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Coordonnées des actionnaires</h1>
        <p className="text-sm text-slate-500">
          Suivi de la complétude et import en masse. Sans coordonnées, aucune convocation ni aucun
          paiement de dividende n’est possible.
        </p>
      </div>

      {/* --- Tableau de bord de complétude ------------------------------- */}
      {c && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Complétude</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Barre libelle="Téléphone (identifiant de connexion)" n={c.global.telephone} total={c.global.total} />
            <Barre libelle="Adresse électronique" n={c.global.email} total={c.global.total} />
            <Barre libelle="Accord écrit pour le courriel" n={c.global.accord_courriel} total={c.global.total} />
            <Barre libelle="Adresse postale" n={c.global.adresse} total={c.global.total} />
            <Barre libelle="Coordonnées bancaires (dividendes)" n={c.global.coordonnees_bancaires} total={c.global.total} />
            <Barre libelle="Date de naissance" n={c.global.date_naissance} total={c.global.total} />
            <Barre libelle="Compte d’accès créé" n={c.global.avec_compte} total={c.global.total} />
          </div>

          {c.global.sans_contact > 0 && (
            <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <strong>{nombre(c.global.sans_contact)}</strong> actionnaire(s) sans aucune coordonnée
              — ni téléphone, ni courriel, ni adresse. Convocation possible uniquement par voie de
              presse.
            </p>
          )}

          {c.parAntenne.length > 1 && (
            <div className="mt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Par antenne régionale
              </h3>
              <ul className="mt-2 space-y-1 text-sm">
                {c.parAntenne.map((a) => (
                  <li key={a.antenne} className="flex justify-between">
                    <span className="text-slate-600">{a.antenne}</span>
                    <span className="tabulaire text-slate-500">
                      {nombre(a.avec_telephone)}/{nombre(a.total)} avec téléphone
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* --- Import en masse --------------------------------------------- */}
      {peutImporter && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Import en masse</h2>
          <ol className="mt-3 space-y-3 text-sm text-slate-600">
            <li>
              <span className="font-medium text-slate-700">1.</span> Téléchargez le modèle : il
              contient déjà le numéro et le nom de chaque actionnaire.
              <button
                onClick={() =>
                  void telechargerPdf('/actionnaires/modele-import', 'modele-coordonnees.csv')
                }
                className="ml-2 rounded-lg border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Télécharger le modèle (CSV)
              </button>
            </li>
            <li>
              <span className="font-medium text-slate-700">2.</span> Complétez les colonnes vides
              (téléphone, courriel, adresse, banque…). Ne modifiez pas la colonne « Numéro ».
            </li>
            <li>
              <span className="font-medium text-slate-700">3.</span> Déposez le fichier rempli,
              lancez une <strong>simulation</strong>, vérifiez le rapport, puis confirmez.
            </li>
          </ol>

          <div className="mt-4 flex flex-col gap-2 rounded-lg border border-dashed border-slate-300 p-3 sm:flex-row sm:items-center">
            <input
              ref={champFichier}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                setFichier(e.target.files?.[0] ?? null);
                setRapport(null);
              }}
              className="flex-1 text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-ekan-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-ekan-700 hover:file:bg-ekan-100"
            />
            <button
              onClick={() => void envoyer(true)}
              disabled={!fichier || enCours !== null}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
            >
              {enCours === 'simulation' ? 'Analyse…' : 'Simuler'}
            </button>
          </div>

          {erreur && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {erreur}
            </p>
          )}

          {rapport && (
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-slate-700">
                  {rapport.simulation ? 'Simulation :' : 'Import effectué :'}{' '}
                  <strong className="text-emerald-700">{nombre(rapport.misAJour)}</strong> à jour,{' '}
                  {nombre(rapport.inchanges)} inchangées,{' '}
                  <span className="text-amber-700">{nombre(rapport.introuvables)}</span> introuvables,{' '}
                  <span className="text-red-700">{nombre(rapport.enErreur)}</span> en erreur
                </p>
                {rapport.simulation && rapport.misAJour > 0 && (
                  <button
                    onClick={() => void envoyer(false)}
                    disabled={enCours !== null}
                    className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
                  >
                    {enCours === 'import'
                      ? 'Import…'
                      : `Confirmer l’import de ${nombre(rapport.misAJour)} fiche(s)`}
                  </button>
                )}
              </div>

              {/* On ne montre que les lignes à corriger : le reste est du bruit. */}
              {rapport.details.some((d) => d.statut === 'introuvable' || d.statut === 'erreur') && (
                <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="px-3 py-2 font-medium">Ligne</th>
                        <th className="px-3 py-2 font-medium">Numéro</th>
                        <th className="px-3 py-2 font-medium">Problème</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rapport.details
                        .filter((d) => d.statut === 'introuvable' || d.statut === 'erreur')
                        .slice(0, 100)
                        .map((d) => (
                          <tr key={d.ligne}>
                            <td className="tabulaire px-3 py-1.5 text-slate-500">{d.ligne}</td>
                            <td className="tabulaire px-3 py-1.5 text-slate-700">{d.numero}</td>
                            <td className={`px-3 py-1.5 ${STYLE_LIGNE[d.statut]}`}>
                              {d.erreurs.join(' ')}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
