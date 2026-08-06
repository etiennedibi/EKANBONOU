'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, pourcentage, nomComplet } from '@/lib/api';
import { Carte, EnteteCarte, EntetePage, TuileStat, Donut, Courbe, IconeUI } from '@/components/ui-kit';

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

interface Synthese {
  membres: { total_membres: number; membres_a_jour: number; membres_en_retard: number };
  cotisations: { total_encaisse_fcfa: string; total_impaye_fcfa: string };
  caisse: { solde_fcfa: string };
  prets: {
    prets_en_cours: number;
    prets_en_retard: number;
    demandes: number;
    total_accorde_fcfa: string;
    total_a_recouvrer_fcfa: string;
    echeances_a_venir_30j: number;
  } | null;
  solidarite: {
    solde_fonds_fcfa: string;
    total_aides_fcfa: string;
    membres_en_retard: number;
    aides_en_attente: number;
    beneficiaires: number;
  } | null;
  alertes: { niveau: 'rouge' | 'ambre'; libelle: string; nombre: number }[];
}

interface Evolution {
  points: { mois: string; recettes_fcfa: string; depenses_fcfa: string }[];
}

function Ligne({ libelle, valeur, ton }: { libelle: string; valeur: string; ton?: 'rouge' | 'vert' }) {
  const c = ton === 'rouge' ? 'text-red-600' : ton === 'vert' ? 'text-emerald-600' : 'text-slate-900';
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-50 py-2.5 last:border-0">
      <span className="text-sm text-slate-500">{libelle}</span>
      <span className={`tabulaire text-sm font-semibold ${c}`}>{valeur}</span>
    </div>
  );
}

export default function PageTableauBord() {
  const [soc, setSoc] = useState<Societe | null>(null);
  const [asso, setAsso] = useState<Synthese | null>(null);
  const [evo, setEvo] = useState<Evolution['points'] | null>(null);
  const [pret, setPret] = useState(true); // en cours de chargement

  useEffect(() => {
    // Chaque source est indépendante : un rôle sans accès à l'une garde l'autre.
    const soc = api<Societe>('/tableau-bord').then(setSoc).catch(() => setSoc(null));
    const as = api<Synthese>('/association/synthese').then(setAsso).catch(() => setAsso(null));
    api<Evolution>('/association/evolution').then((r) => setEvo(r.points)).catch(() => setEvo(null));
    void Promise.allSettled([soc, as]).then(() => setPret(false));
  }, []);

  if (pret) return <p className="text-sm text-slate-500">Chargement…</p>;
  if (!soc && !asso) {
    return <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">Aucune donnée accessible pour votre profil.</p>;
  }

  const ecart = soc ? Number(soc.invariants.ecart) : 0;
  const anomalies = soc ? Number(soc.invariants.anomalies_ouvertes) : 0;

  return (
    <div>
      <EntetePage
        titre="Tableau de bord"
        fil={
          soc
            ? [soc.societe.forme_juridique, `${soc.societe.siege_social}, ${soc.societe.ville}`]
            : ['Association']
        }
      />

      {/* Alertes (association) */}
      {asso && asso.alertes.length > 0 && (
        <div className="mb-6 space-y-2">
          {asso.alertes.map((a, i) => (
            <div
              key={i}
              className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm ${
                a.niveau === 'rouge'
                  ? 'border-red-100 bg-red-50 text-red-800'
                  : 'border-amber-100 bg-amber-50 text-amber-800'
              }`}
            >
              <span
                className={`tabulaire flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-xs font-bold ${
                  a.niveau === 'rouge' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                }`}
              >
                {nombre(a.nombre)}
              </span>
              {a.libelle}
            </div>
          ))}
        </div>
      )}

      {/* Volet société */}
      {soc && (
        <>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Société</h2>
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
        </>
      )}

      {/* Volet association */}
      {asso && (
        <>
          <h2 className="mb-3 mt-6 text-sm font-semibold uppercase tracking-wide text-slate-400">Association</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <TuileStat titre="Membres" valeur={nombre(asso.membres.total_membres)} icone={IconeUI.membres} ton="ekan" />
            <TuileStat titre="À jour" valeur={nombre(asso.membres.membres_a_jour)} icone={IconeUI.check} ton="emerald" />
            <TuileStat titre="En retard" valeur={nombre(asso.membres.membres_en_retard)} icone={IconeUI.alerte} ton="red" />
            <TuileStat titre="Solde caisse" valeur={fcfa(asso.caisse.solde_fcfa)} icone={IconeUI.caisse} ton="sky" />
            {asso.solidarite && (
              <TuileStat titre="Fonds solidarité" valeur={fcfa(asso.solidarite.solde_fonds_fcfa)} icone={IconeUI.coeur} ton="violet" />
            )}
            {asso.prets && (
              <TuileStat titre="Prêts en cours" valeur={nombre(asso.prets.prets_en_cours)} icone={IconeUI.pret} ton="amber" />
            )}
          </div>
        </>
      )}

      {/* Courbe de trésorerie */}
      {evo && (
        <Carte className="mt-6 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Évolution de la trésorerie</h2>
            <span className="text-xs text-slate-400">6 derniers mois · recettes de caisse</span>
          </div>
          <div className="mt-4">
            <Courbe points={evo.map((p) => ({ mois: p.mois, valeur: Number(p.recettes_fcfa) }))} />
          </div>
        </Carte>
      )}

      {/* Régularisation (société) */}
      {soc && (ecart > 0 || anomalies > 0) && (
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

      {/* Détails association */}
      {asso && (
        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          <Carte>
            <EnteteCarte titre="Cotisations" lien="/cotisations" libelleLien="Ouvrir" />
            <div className="px-5 pb-4 pt-2">
              <Ligne libelle="Encaissées" valeur={fcfa(asso.cotisations.total_encaisse_fcfa)} ton="vert" />
              <Ligne libelle="Impayées (arriérés)" valeur={fcfa(asso.cotisations.total_impaye_fcfa)} ton="rouge" />
              <Ligne libelle="Membres à jour" valeur={nombre(asso.membres.membres_a_jour)} />
            </div>
          </Carte>

          {asso.prets && (
            <Carte>
              <EnteteCarte titre="Prêts" lien="/prets" libelleLien="Ouvrir" />
              <div className="px-5 pb-4 pt-2">
                <Ligne libelle="Total accordé" valeur={fcfa(asso.prets.total_accorde_fcfa)} />
                <Ligne libelle="À recouvrer" valeur={fcfa(asso.prets.total_a_recouvrer_fcfa)} ton="rouge" />
                <Ligne libelle="Demandes à instruire" valeur={nombre(asso.prets.demandes)} />
                <Ligne libelle="Échéances sous 30 j" valeur={nombre(asso.prets.echeances_a_venir_30j)} />
              </div>
            </Carte>
          )}

          {asso.solidarite && (
            <Carte>
              <EnteteCarte titre="Fonds de solidarité" lien="/solidarite" libelleLien="Ouvrir" />
              <div className="px-5 pb-4 pt-2">
                <Ligne libelle="Aides versées" valeur={fcfa(asso.solidarite.total_aides_fcfa)} />
                <Ligne libelle="Bénéficiaires" valeur={nombre(asso.solidarite.beneficiaires)} />
                <Ligne libelle="Aides à instruire" valeur={nombre(asso.solidarite.aides_en_attente)} />
                <Ligne libelle="Contributions en retard" valeur={nombre(asso.solidarite.membres_en_retard)} ton="rouge" />
              </div>
            </Carte>
          )}
        </div>
      )}

      {/* Concentration + top 10 (société) */}
      {soc && (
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
      )}

    </div>
  );
}
