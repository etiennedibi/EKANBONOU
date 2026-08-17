'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, pourcentage, nomComplet } from '@/lib/api';
import { Carte, EnteteCarte, EntetePage, TuileStat, Donut, IconeUI } from '@/components/ui-kit';

/**
 * Charge utile de l'endpoint société `/tableau-bord` (cf. TableauBordController).
 * Purement actionnarial : aucun volet association n'est plus consommé ici.
 */
interface Societe {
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

export default function PageTableauBord() {
  const [soc, setSoc] = useState<Societe | null>(null);
  const [pret, setPret] = useState(true); // en cours de chargement
  const [erreur, setErreur] = useState(false);

  useEffect(() => {
    api<Societe>('/tableau-bord')
      .then(setSoc)
      .catch(() => setErreur(true))
      .finally(() => setPret(false));
  }, []);

  if (pret) return <p className="text-sm text-slate-500">Chargement…</p>;
  if (erreur || !soc) {
    return (
      <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
        Aucune donnée accessible pour votre profil.
      </p>
    );
  }

  const ecart = Number(soc.invariants.ecart);
  const anomalies = Number(soc.invariants.anomalies_ouvertes);

  return (
    <div>
      <EntetePage
        titre="Tableau de bord"
        fil={[soc.societe.forme_juridique, `${soc.societe.siege_social}, ${soc.societe.ville}`]}
      />

      {/* Tuiles société : capital, actionnaires, actions attribuées, mouvements */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <TuileStat
          titre="Capital social"
          sousTitre={`${nombre(soc.societe.nombre_actions)} actions de ${fcfa(soc.societe.valeur_nominale_fcfa)}`}
          valeur={fcfa(soc.societe.capital_fcfa)}
          icone={IconeUI.argent}
          ton="ekan"
        />
        <TuileStat
          titre="Actionnaires"
          sousTitre={`${nombre(soc.invariants.actionnaires_a_verifier)} à vérifier`}
          valeur={nombre(soc.invariants.actionnaires_actifs)}
          icone={IconeUI.membres}
          ton="sky"
        />
        <TuileStat
          titre="Actions attribuées"
          sousTitre={ecart > 0 ? `${nombre(ecart)} non attribuée(s)` : 'Capital intégralement réparti'}
          valeur={`${nombre(soc.invariants.actions_detenues)} / ${nombre(soc.invariants.actions_emises)}`}
          icone={IconeUI.actions}
          ton={ecart > 0 ? 'amber' : 'emerald'}
        />
        <TuileStat
          titre="Mouvements"
          sousTitre="depuis la constitution"
          valeur={nombre(soc.invariants.mouvements_total)}
          icone={IconeUI.actions}
          ton="violet"
        />
      </div>

      {/* Bandeau de régularisation : actions non attribuées ou anomalies ouvertes */}
      {(ecart > 0 || anomalies > 0) && (
        <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-sm font-semibold text-amber-900">Le registre demande une régularisation</h2>
          <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-amber-800">
            {ecart > 0 && (
              <li>
                {nombre(ecart)} action(s) sur {nombre(soc.invariants.actions_emises)} ne sont attribuées à
                aucun actionnaire : le capital souscrit ne correspond pas au capital statutaire.
              </li>
            )}
            {anomalies > 0 && <li>{nombre(anomalies)} anomalie(s) ouverte(s) dans le registre repris.</li>}
          </ul>
          <Link
            href="/anomalies"
            className="mt-3 inline-block rounded-full bg-amber-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-800"
          >
            Traiter les anomalies
          </Link>
        </div>
      )}

      {/* Concentration du capital (donut) + dix premiers détenteurs */}
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Carte className="flex flex-col items-center p-5">
          <h2 className="self-start text-sm font-semibold text-slate-900">Concentration du capital</h2>
          <div className="mt-4">
            <Donut
              valeur={soc.concentration.top10Pourcentage}
              libelle={pourcentage(soc.concentration.top10Pourcentage)}
              sousLibelle="top 10"
            />
          </div>
          <div className="mt-5 w-full space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-slate-600">
                <span className="h-2.5 w-2.5 rounded-full bg-ekan-500" /> Dix premiers
              </span>
              <span className="tabulaire font-semibold text-slate-900">
                {pourcentage(soc.concentration.top10Pourcentage)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-slate-600">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-200" /> Autres actionnaires
              </span>
              <span className="tabulaire font-semibold text-slate-900">
                {pourcentage(100 - soc.concentration.top10Pourcentage)}
              </span>
            </div>
          </div>
        </Carte>

        <Carte className="lg:col-span-2">
          <EnteteCarte
            titre="Dix premiers détenteurs"
            extra={
              <span className="tabulaire text-xs font-medium text-slate-500">
                {pourcentage(soc.concentration.top10Pourcentage)} du capital
              </span>
            }
          />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Actionnaire</th>
                  <th className="px-5 py-2.5 text-right font-medium">Actions</th>
                  <th className="hidden px-5 py-2.5 text-right font-medium sm:table-cell">Valeur</th>
                  <th className="px-5 py-2.5 text-right font-medium">Part</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {soc.repartition.map((a) => (
                  <tr key={a.numero} className="transition hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900">{nomComplet(a)}</p>
                      <p className="tabulaire text-xs text-slate-400">{a.numero}</p>
                    </td>
                    <td className="tabulaire px-5 py-3 text-right text-slate-700">{nombre(a.actions)}</td>
                    <td className="tabulaire hidden px-5 py-3 text-right text-slate-600 sm:table-cell">
                      {fcfa(a.valeur_fcfa)}
                    </td>
                    <td className="tabulaire px-5 py-3 text-right font-medium text-slate-900">
                      {pourcentage(a.pourcentage_capital)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="h-2" />
        </Carte>
      </div>
    </div>
  );
}
