'use client';

import { useEffect, useState } from 'react';
import { api, fcfa, nombre } from '@/lib/api';
import { Carte, EnteteCarte, EntetePage, TuileStat, Courbe, IconeUI } from '@/components/ui-kit';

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

function Ligne({ libelle, valeur, ton }: { libelle: string; valeur: string; ton?: 'rouge' | 'vert' }) {
  const c = ton === 'rouge' ? 'text-red-600' : ton === 'vert' ? 'text-emerald-600' : 'text-slate-900';
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-50 py-2.5 last:border-0">
      <span className="text-sm text-slate-500">{libelle}</span>
      <span className={`tabulaire text-sm font-semibold ${c}`}>{valeur}</span>
    </div>
  );
}

interface Evolution {
  points: { mois: string; recettes_fcfa: string; depenses_fcfa: string }[];
}

export default function PageSynthese() {
  const [s, setS] = useState<Synthese | null>(null);
  const [evo, setEvo] = useState<Evolution['points'] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    api<Synthese>('/association/synthese')
      .then(setS)
      .catch((e: Error) => setErreur(e.message));
    api<Evolution>('/association/evolution')
      .then((r) => setEvo(r.points))
      .catch(() => setEvo(null));
  }, []);

  if (erreur) return <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{erreur}</p>;
  if (!s) return <p className="text-sm text-slate-500">Chargement…</p>;

  return (
    <div>
      <EntetePage titre="Synthèse de l’association" fil={['Association', 'Synthèse']} />

      {/* Alertes */}
      {s.alertes.length > 0 && (
        <div className="mb-6 space-y-2">
          {s.alertes.map((a, i) => (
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

      {/* Tuiles clés */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <TuileStat titre="Membres" valeur={nombre(s.membres.total_membres)} icone={IconeUI.membres} ton="ekan" />
        <TuileStat titre="À jour" valeur={nombre(s.membres.membres_a_jour)} icone={IconeUI.check} ton="emerald" />
        <TuileStat titre="En retard" valeur={nombre(s.membres.membres_en_retard)} icone={IconeUI.alerte} ton="red" />
        <TuileStat titre="Solde caisse" valeur={fcfa(s.caisse.solde_fcfa)} icone={IconeUI.caisse} ton="sky" />
        {s.solidarite && (
          <TuileStat titre="Fonds solidarité" valeur={fcfa(s.solidarite.solde_fonds_fcfa)} icone={IconeUI.coeur} ton="violet" />
        )}
        {s.prets && (
          <TuileStat titre="Prêts en cours" valeur={nombre(s.prets.prets_en_cours)} icone={IconeUI.pret} ton="amber" />
        )}
      </div>

      {/* Évolution de la trésorerie */}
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

      {/* Détails par domaine */}
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Carte>
          <EnteteCarte titre="Cotisations" lien="/cotisations" libelleLien="Ouvrir" />
          <div className="px-5 pb-4 pt-2">
            <Ligne libelle="Encaissées" valeur={fcfa(s.cotisations.total_encaisse_fcfa)} ton="vert" />
            <Ligne libelle="Impayées (arriérés)" valeur={fcfa(s.cotisations.total_impaye_fcfa)} ton="rouge" />
            <Ligne libelle="Membres à jour" valeur={nombre(s.membres.membres_a_jour)} />
          </div>
        </Carte>

        {s.prets && (
          <Carte>
            <EnteteCarte titre="Prêts" lien="/prets" libelleLien="Ouvrir" />
            <div className="px-5 pb-4 pt-2">
              <Ligne libelle="Total accordé" valeur={fcfa(s.prets.total_accorde_fcfa)} />
              <Ligne libelle="À recouvrer" valeur={fcfa(s.prets.total_a_recouvrer_fcfa)} ton="rouge" />
              <Ligne libelle="Demandes à instruire" valeur={nombre(s.prets.demandes)} />
              <Ligne libelle="Échéances sous 30 j" valeur={nombre(s.prets.echeances_a_venir_30j)} />
            </div>
          </Carte>
        )}

        {s.solidarite && (
          <Carte>
            <EnteteCarte titre="Fonds de solidarité" lien="/solidarite" libelleLien="Ouvrir" />
            <div className="px-5 pb-4 pt-2">
              <Ligne libelle="Aides versées" valeur={fcfa(s.solidarite.total_aides_fcfa)} />
              <Ligne libelle="Bénéficiaires" valeur={nombre(s.solidarite.beneficiaires)} />
              <Ligne libelle="Aides à instruire" valeur={nombre(s.solidarite.aides_en_attente)} />
              <Ligne libelle="Contributions en retard" valeur={nombre(s.solidarite.membres_en_retard)} ton="rouge" />
            </div>
          </Carte>
        )}
      </div>
    </div>
  );
}
