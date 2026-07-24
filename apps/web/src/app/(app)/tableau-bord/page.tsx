'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, pourcentage, nomComplet } from '@/lib/api';

interface TableauBord {
  societe: {
    denomination: string;
    forme_juridique: string;
    siege_social: string;
    ville: string;
    capital_fcfa: string;
    nombre_actions: number;
    valeur_nominale_fcfa: string;
  };
  invariants: {
    actions_emises: number;
    actions_detenues: string;
    ecart: string;
    actionnaires_actifs: string;
    actionnaires_a_verifier: string;
    mouvements_total: string;
    anomalies_ouvertes: string;
  };
  concentration: { top10Actions: number; top10Pourcentage: number };
  repartition: {
    numero: string;
    nom: string;
    prenoms: string | null;
    raison_sociale: string | null;
    actions: number;
    valeur_fcfa: string;
    pourcentage_capital: string;
  }[];
}

function Tuile({
  titre,
  valeur,
  detail,
  alerte,
}: {
  titre: string;
  valeur: string;
  detail?: string;
  alerte?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        alerte ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'
      }`}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{titre}</p>
      <p className={`tabulaire mt-1.5 text-2xl font-semibold ${alerte ? 'text-amber-900' : 'text-slate-900'}`}>
        {valeur}
      </p>
      {detail && (
        <p className={`mt-1 text-xs ${alerte ? 'text-amber-700' : 'text-slate-500'}`}>{detail}</p>
      )}
    </div>
  );
}

export default function PageTableauBord() {
  const [d, setD] = useState<TableauBord | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    api<TableauBord>('/tableau-bord')
      .then(setD)
      .catch((e: Error) => setErreur(e.message));
  }, []);

  if (erreur) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{erreur}</p>;
  if (!d) return <p className="text-sm text-slate-500">Chargement…</p>;

  const ecart = Number(d.invariants.ecart);
  const anomalies = Number(d.invariants.anomalies_ouvertes);

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-lg font-semibold text-slate-900">{d.societe.denomination}</h1>
        <p className="text-sm text-slate-500">
          {d.societe.forme_juridique} · {d.societe.siege_social}, {d.societe.ville}
        </p>
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tuile titre="Capital social" valeur={fcfa(d.societe.capital_fcfa)} detail={`${nombre(d.societe.nombre_actions)} actions de ${fcfa(d.societe.valeur_nominale_fcfa)}`} />
        <Tuile titre="Actionnaires" valeur={nombre(d.invariants.actionnaires_actifs)} detail={`${nombre(d.invariants.actionnaires_a_verifier)} à vérifier`} />
        <Tuile
          titre="Actions attribuées"
          valeur={`${nombre(d.invariants.actions_detenues)} / ${nombre(d.invariants.actions_emises)}`}
          detail={ecart > 0 ? `${nombre(ecart)} action(s) non attribuée(s)` : 'Capital intégralement réparti'}
          alerte={ecart > 0}
        />
        <Tuile titre="Mouvements" valeur={nombre(d.invariants.mouvements_total)} detail="depuis la constitution" />
      </section>

      {(ecart > 0 || anomalies > 0) && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-900">Le registre demande une régularisation</h2>
          <ul className="mt-2 space-y-1 text-sm text-amber-800">
            {ecart > 0 && (
              <li>
                {nombre(ecart)} action(s) sur {nombre(d.invariants.actions_emises)} ne sont
                attribuées à aucun actionnaire : le capital souscrit ne correspond pas au capital
                statutaire.
              </li>
            )}
            {anomalies > 0 && (
              <li>
                {nombre(anomalies)} anomalie(s) ouverte(s) dans le registre repris.
              </li>
            )}
          </ul>
          <p className="mt-2 text-xs text-amber-700">
            Le quorum des assemblées et le dividende par action se calculent sur ces chiffres :
            à régulariser avant toute AG ou distribution.
          </p>
          <Link
            href="/anomalies"
            className="mt-3 inline-block rounded-lg bg-amber-900 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-amber-800"
          >
            Traiter les anomalies
          </Link>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-baseline justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Dix premiers détenteurs</h2>
          <span className="tabulaire text-sm text-slate-500">
            {pourcentage(d.concentration.top10Pourcentage)} du capital
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2 font-medium">Actionnaire</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
                <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Valeur</th>
                <th className="px-4 py-2 text-right font-medium">Part</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.repartition.map((a) => (
                <tr key={a.numero} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-slate-900">{nomComplet(a)}</p>
                    <p className="tabulaire text-xs text-slate-400">{a.numero}</p>
                  </td>
                  <td className="tabulaire px-4 py-2.5 text-right text-slate-700">{nombre(a.actions)}</td>
                  <td className="tabulaire hidden px-4 py-2.5 text-right text-slate-600 sm:table-cell">
                    {fcfa(a.valeur_fcfa)}
                  </td>
                  <td className="tabulaire px-4 py-2.5 text-right font-medium text-slate-900">
                    {pourcentage(a.pourcentage_capital)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
