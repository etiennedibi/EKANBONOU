'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, fcfa, nombre, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Distribution {
  id: string;
  numero: string;
  exercice: number;
  statut: string;
  benefice_distribuable_fcfa: string;
  montant_distribue_fcfa: string;
  dividende_par_action_fcfa: string | null;
  nb_beneficiaires: number;
  nb_payes: number;
}

export const STYLE_STATUT: Record<string, string> = {
  projet: 'bg-slate-100 text-slate-600 ring-slate-200',
  calculee: 'bg-sky-50 text-sky-700 ring-sky-200',
  validee: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  payee: 'bg-ekan-50 text-ekan-700 ring-ekan-200',
  annulee: 'bg-red-50 text-red-700 ring-red-200',
};

export const LIBELLE_STATUT: Record<string, string> = {
  projet: 'En préparation',
  calculee: 'Calculée',
  validee: 'Validée',
  payee: 'Payée',
  annulee: 'Annulée',
};

export default function PageDividendes() {
  const { utilisateur } = useSession();
  const router = useRouter();
  const peutCreer =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'direction_financiere';

  const [elements, setElements] = useState<Distribution[]>([]);
  const [chargement, setChargement] = useState(true);
  const [creation, setCreation] = useState(false);

  const [v, setV] = useState({
    exercice: String(new Date().getFullYear() - 1),
    dateClotureExercice: `${new Date().getFullYear() - 1}-12-31`,
    beneficeNetFcfa: '',
    pertesAnterieuresFcfa: '',
    reportBeneficiaireFcfa: '',
    reserveLegaleExistanteFcfa: '',
    capitauxPropresFcfa: '',
    reservesNonDistribuablesFcfa: '',
  });
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const r = await api<{ elements: Distribution[] }>('/dividendes');
      setElements(r.elements);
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
      const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
      const r = await api<{ distribution: { id: string } }>('/dividendes', {
        method: 'POST',
        body: JSON.stringify({
          exercice: Number(v.exercice),
          dateClotureExercice: v.dateClotureExercice,
          beneficeNetFcfa: Number(v.beneficeNetFcfa),
          pertesAnterieuresFcfa: num(v.pertesAnterieuresFcfa),
          reportBeneficiaireFcfa: num(v.reportBeneficiaireFcfa),
          reserveLegaleExistanteFcfa: num(v.reserveLegaleExistanteFcfa),
          capitauxPropresFcfa: Number(v.capitauxPropresFcfa),
          reservesNonDistribuablesFcfa: num(v.reservesNonDistribuablesFcfa),
        }),
      });
      router.push(`/dividendes/${r.distribution.id}`);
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

  const champ = (cle: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setV((p) => ({ ...p, [cle]: e.target.value }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dividendes</h1>
        {peutCreer && (
          <button
            onClick={() => setCreation((x) => !x)}
            className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
          >
            {creation ? 'Fermer' : 'Nouvelle distribution'}
          </button>
        )}
      </div>

      <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
        Le dividende par action se calcule sur le capital réellement souscrit. Tant que les
        anomalies du registre ne sont pas résolues, la répartition porte sur 4 990 actions au lieu
        de 5 000.
      </p>

      {creation && peutCreer && (
        <form onSubmit={creer} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-700">Éléments comptables de l’exercice</p>
          <p className="text-xs text-slate-500">
            Saisis par la Direction Financière, à partir des états financiers approuvés. Montants en
            FCFA entiers.
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm text-slate-600">Exercice</span>
              <input
                type="number"
                required
                min={2000}
                max={2100}
                value={v.exercice}
                onChange={champ('exercice')}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Date de clôture</span>
              <input
                type="date"
                required
                value={v.dateClotureExercice}
                onChange={champ('dateClotureExercice')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Bénéfice net (FCFA)</span>
              <input
                type="number"
                required
                value={v.beneficeNetFcfa}
                onChange={champ('beneficeNetFcfa')}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Capitaux propres (FCFA)</span>
              <input
                type="number"
                required
                value={v.capitauxPropresFcfa}
                onChange={champ('capitauxPropresFcfa')}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Pertes antérieures (FCFA)</span>
              <input
                type="number"
                value={v.pertesAnterieuresFcfa}
                onChange={champ('pertesAnterieuresFcfa')}
                placeholder="0"
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Report bénéficiaire (FCFA)</span>
              <input
                type="number"
                value={v.reportBeneficiaireFcfa}
                onChange={champ('reportBeneficiaireFcfa')}
                placeholder="0"
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Réserve légale existante (FCFA)</span>
              <input
                type="number"
                value={v.reserveLegaleExistanteFcfa}
                onChange={champ('reserveLegaleExistanteFcfa')}
                placeholder="0"
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
              <span className="mt-1 block text-xs text-slate-400">
                Plafond légal : 10 000 000 FCFA (un cinquième du capital).
              </span>
            </label>
            <label className="block">
              <span className="text-sm text-slate-600">Réserves non distribuables (FCFA)</span>
              <input
                type="number"
                value={v.reservesNonDistribuablesFcfa}
                onChange={champ('reservesNonDistribuablesFcfa')}
                placeholder="0"
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
          </div>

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
            {envoi ? 'Création…' : 'Ouvrir la campagne'}
          </button>
        </form>
      )}

      {chargement && <p className="text-sm text-slate-500">Chargement…</p>}

      <ul className="space-y-3">
        {elements.map((d) => (
          <li key={d.id}>
            <Link
              href={`/dividendes/${d.id}`}
              className="block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-ekan-200 hover:bg-ekan-50/30"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
                    STYLE_STATUT[d.statut] ?? STYLE_STATUT.projet
                  }`}
                >
                  {LIBELLE_STATUT[d.statut] ?? d.statut}
                </span>
                <span className="text-sm text-slate-500">Exercice {d.exercice}</span>
                <span className="tabulaire ml-auto text-xs text-slate-400">{d.numero}</span>
              </div>

              <div className="tabulaire mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <span className="text-slate-700">
                  Distribué : <strong>{fcfa(d.montant_distribue_fcfa)}</strong>
                </span>
                {d.dividende_par_action_fcfa && (
                  <span className="text-slate-600">
                    {fcfa(d.dividende_par_action_fcfa)} par action
                  </span>
                )}
                {d.nb_beneficiaires > 0 && (
                  <span className="text-slate-500">
                    {nombre(d.nb_beneficiaires)} bénéficiaires
                    {d.nb_payes > 0 && ` · ${nombre(d.nb_payes)} payés`}
                  </span>
                )}
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {!chargement && elements.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucune distribution enregistrée.
        </p>
      )}
    </div>
  );
}
