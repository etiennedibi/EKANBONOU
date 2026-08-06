'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, nombre, dateFr, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Assemblee {
  id: string;
  numero: string;
  type_assemblee: 'ago' | 'age' | 'speciale';
  intitule: string;
  date_assemblee: string;
  lieu: string;
  rang_convocation: number;
  statut: string;
  quorum_requis_fraction: string;
  nb_inscrits: number;
  nb_convoques: number;
  nb_non_joignables: number;
  nb_presents: number;
  nb_resolutions: number;
}

interface Joignabilite {
  total: number;
  avec_courriel: number;
  accord_courriel: number;
  avec_adresse: number;
  non_joignables: number;
}

export const LIBELLE_TYPE: Record<string, string> = {
  ago: 'Assemblée générale ordinaire',
  age: 'Assemblée générale extraordinaire',
  speciale: 'Assemblée spéciale',
};

export const STYLE_STATUT: Record<string, string> = {
  projet: 'bg-slate-100 text-slate-600 ring-slate-200',
  convoquee: 'bg-sky-50 text-sky-700 ring-sky-200',
  ouverte: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  close: 'bg-slate-100 text-slate-600 ring-slate-200',
  sans_quorum: 'bg-amber-50 text-amber-700 ring-amber-200',
  annulee: 'bg-red-50 text-red-700 ring-red-200',
};

export const LIBELLE_STATUT: Record<string, string> = {
  projet: 'En préparation',
  convoquee: 'Convoquée',
  ouverte: 'Séance ouverte',
  close: 'Close',
  sans_quorum: 'Quorum non atteint',
  annulee: 'Annulée',
};

export default function PageAssemblees() {
  const { utilisateur } = useSession();
  const router = useRouter();
  const peutCreer =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const [elements, setElements] = useState<Assemblee[]>([]);
  const [joignabilite, setJoignabilite] = useState<Joignabilite | null>(null);
  const [chargement, setChargement] = useState(true);
  const [creation, setCreation] = useState(false);

  const [type, setType] = useState<'ago' | 'age' | 'speciale'>('ago');
  const [intitule, setIntitule] = useState('');
  const [exercice, setExercice] = useState(String(new Date().getFullYear()));
  const [date, setDate] = useState('');
  const [lieu, setLieu] = useState('Siège social, quartier 220 logements, Yamoussoukro');
  const [ordreDuJour, setOrdreDuJour] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const [a, j] = await Promise.all([
        api<{ elements: Assemblee[] }>('/assemblees'),
        api<{ joignabilite: Joignabilite }>('/assemblees/joignabilite'),
      ]);
      setElements(a.elements);
      setJoignabilite(j.joignabilite);
    } finally {
      setChargement(false);
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function creer(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await api<{ assemblee: { id: string } }>('/assemblees', {
        method: 'POST',
        body: JSON.stringify({
          typeAssemblee: type,
          intitule,
          exerciceConcerne: type === 'ago' ? Number(exercice) : null,
          dateAssemblee: new Date(date).toISOString(),
          lieu,
          ordreDuJour: ordreDuJour || null,
        }),
      });
      router.push(`/assemblees/${r.assemblee.id}`);
    } catch (err) {
      setErreur(
        err instanceof ErreurApi
          ? typeof err.details === 'string'
            ? `${err.message} ${err.details}`
            : err.message
          : 'Création impossible.',
      );
    } finally {
      setEnvoi(false);
    }
  }

  // Une convocation régulière suppose des coordonnées. Sans elles, seule la
  // voie de presse reste ouverte — l'information doit être visible d'emblée.
  const aveugle = joignabilite && joignabilite.non_joignables === joignabilite.total;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Assemblées générales</h1>
        {peutCreer && (
          <button
            onClick={() => setCreation((v) => !v)}
            className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
          >
            {creation ? 'Fermer' : 'Nouvelle assemblée'}
          </button>
        )}
      </div>

      {joignabilite && (
        <section
          className={`rounded-xl border p-4 ${
            aveugle ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'
          }`}
        >
          <h2 className={`text-sm font-semibold ${aveugle ? 'text-amber-900' : 'text-slate-900'}`}>
            Joignabilité des actionnaires
          </h2>
          <div className="mt-2 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {nombre(joignabilite.avec_courriel)}
              </p>
              <p className="text-xs text-slate-500">avec adresse électronique</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {nombre(joignabilite.accord_courriel)}
              </p>
              <p className="text-xs text-slate-500">accord écrit pour le courriel</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {nombre(joignabilite.avec_adresse)}
              </p>
              <p className="text-xs text-slate-500">avec adresse postale</p>
            </div>
            <div>
              <p
                className={`tabulaire text-lg font-semibold ${
                  joignabilite.non_joignables > 0 ? 'text-amber-800' : 'text-slate-900'
                }`}
              >
                {nombre(joignabilite.non_joignables)}
              </p>
              <p className="text-xs text-slate-500">sans aucune coordonnée</p>
            </div>
          </div>
          {aveugle && (
            <p className="mt-3 text-sm text-amber-800">
              Aucun actionnaire n’a de coordonnées : la convocation ne peut se faire que par avis
              dans un journal d’annonces légales. Les statuts exigent en outre un{' '}
              <strong>accord écrit préalable</strong> pour toute convocation par courriel
              (article 29.1).
            </p>
          )}
        </section>
      )}

      {creation && peutCreer && (
        <form onSubmit={creer} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex gap-2">
            {(['ago', 'age', 'speciale'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  type === t ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {type === 'ago'
              ? 'Quorum du quart des actions sur première convocation, aucun quorum sur deuxième. Majorité des voix exprimées.'
              : 'Quorum de la moitié sur première convocation, du quart ensuite. Majorité des deux tiers des voix exprimées.'}
          </p>

          <label className="block">
            <span className="text-sm font-medium text-slate-700">Intitulé</span>
            <input
              type="text"
              required
              minLength={3}
              value={intitule}
              onChange={(e) => setIntitule(e.target.value)}
              placeholder="Assemblée générale ordinaire annuelle — exercice 2026"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-3">
            {type === 'ago' && (
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Exercice concerné</span>
                <input
                  type="number"
                  required
                  min={2000}
                  max={2100}
                  value={exercice}
                  onChange={(e) => setExercice(e.target.value)}
                  className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
                />
              </label>
            )}
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Date et heure</span>
              <input
                type="datetime-local"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
              <span className="mt-1 block text-xs text-slate-400">
                15 jours au moins après la convocation.
              </span>
            </label>
            <label className="block sm:col-span-1">
              <span className="text-sm font-medium text-slate-700">Lieu</span>
              <input
                type="text"
                required
                value={lieu}
                onChange={(e) => setLieu(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-sm font-medium text-slate-700">Ordre du jour</span>
            <textarea
              rows={5}
              value={ordreDuJour}
              onChange={(e) => setOrdreDuJour(e.target.value)}
              placeholder={'1. Rapport de gestion du Conseil d’Administration\n2. Rapport du Commissaire aux comptes\n3. Approbation des états financiers'}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
            />
            <span className="mt-1 block text-xs text-slate-400">
              Une ligne par point. Il figurera sur l’avis de convocation.
            </span>
          </label>

          {erreur && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">
              {erreur}
            </p>
          )}

          <button
            type="submit"
            disabled={envoi}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? 'Création…' : 'Créer l’assemblée'}
          </button>
        </form>
      )}

      {chargement && <p className="text-sm text-slate-500">Chargement…</p>}

      <ul className="space-y-3">
        {elements.map((a) => (
          <li key={a.id}>
            <Link
              href={`/assemblees/${a.id}`}
              className="block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-ekan-200 hover:bg-ekan-50/30"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
                    STYLE_STATUT[a.statut] ?? STYLE_STATUT.projet
                  }`}
                >
                  {LIBELLE_STATUT[a.statut] ?? a.statut}
                </span>
                <span className="text-sm text-slate-500">
                  {LIBELLE_TYPE[a.type_assemblee]}
                  {a.rang_convocation > 1 && ` · ${a.rang_convocation}ᵉ convocation`}
                </span>
                <span className="tabulaire ml-auto text-xs text-slate-400">{a.numero}</span>
              </div>

              <p className="mt-2 font-medium text-slate-900">{a.intitule}</p>
              <p className="text-sm text-slate-500">
                {dateFr(a.date_assemblee)} · {a.lieu}
              </p>

              {a.statut !== 'projet' && (
                <div className="tabulaire mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
                  <span>{nombre(a.nb_inscrits)} inscrits</span>
                  <span>{nombre(a.nb_presents)} présents</span>
                  <span>{nombre(a.nb_resolutions)} résolution(s)</span>
                  {a.nb_non_joignables > 0 && (
                    <span className="text-amber-700">
                      {nombre(a.nb_non_joignables)} non joignables
                    </span>
                  )}
                </div>
              )}
            </Link>
          </li>
        ))}
      </ul>

      {!chargement && elements.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucune assemblée enregistrée.
        </p>
      )}
    </div>
  );
}
