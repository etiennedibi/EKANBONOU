'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre } from '@/lib/api';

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

function Bloc({
  titre,
  href,
  children,
}: {
  titre: string;
  href: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-slate-900">{titre}</h2>
        <Link href={href} className="text-xs font-medium text-ekan-700 hover:underline">
          Ouvrir →
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{children}</div>
    </section>
  );
}

function Stat({ libelle, valeur, ton }: { libelle: string; valeur: string; ton?: 'rouge' | 'vert' }) {
  const c = ton === 'rouge' ? 'text-red-600' : ton === 'vert' ? 'text-emerald-600' : 'text-slate-900';
  return (
    <div>
      <p className="text-xs text-slate-500">{libelle}</p>
      <p className={`tabulaire mt-0.5 text-base font-semibold ${c}`}>{valeur}</p>
    </div>
  );
}

export default function PageSynthese() {
  const [s, setS] = useState<Synthese | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    api<Synthese>('/association/synthese')
      .then(setS)
      .catch((e: Error) => setErreur(e.message));
  }, []);

  if (erreur) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{erreur}</p>;
  if (!s) return <p className="text-sm text-slate-500">Chargement…</p>;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Synthèse de l’association</h1>
        <p className="mt-1 text-sm text-slate-500">Vue d’ensemble des cotisations, de la caisse, des prêts et du fonds de solidarité.</p>
      </div>

      {/* Alertes */}
      {s.alertes.length > 0 && (
        <div className="space-y-2">
          {s.alertes.map((a, i) => (
            <p
              key={i}
              className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm ${
                a.niveau === 'rouge' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-800'
              }`}
            >
              <span className="tabulaire font-semibold">{nombre(a.nombre)}</span>
              {a.libelle}
            </p>
          ))}
        </div>
      )}

      <Bloc titre="Membres et cotisations" href="/cotisations">
        <Stat libelle="Membres" valeur={nombre(s.membres.total_membres)} />
        <Stat libelle="À jour" valeur={nombre(s.membres.membres_a_jour)} ton="vert" />
        <Stat libelle="En retard" valeur={nombre(s.membres.membres_en_retard)} ton="rouge" />
        <Stat libelle="Cotisations encaissées" valeur={fcfa(s.cotisations.total_encaisse_fcfa)} />
        <Stat libelle="Cotisations impayées" valeur={fcfa(s.cotisations.total_impaye_fcfa)} ton="rouge" />
        <Stat libelle="Solde de la caisse" valeur={fcfa(s.caisse.solde_fcfa)} />
      </Bloc>

      {s.prets && (
        <Bloc titre="Prêts" href="/prets">
          <Stat libelle="En cours" valeur={nombre(s.prets.prets_en_cours)} />
          <Stat libelle="En retard" valeur={nombre(s.prets.prets_en_retard)} ton="rouge" />
          <Stat libelle="Demandes à instruire" valeur={nombre(s.prets.demandes)} />
          <Stat libelle="Total accordé" valeur={fcfa(s.prets.total_accorde_fcfa)} />
          <Stat libelle="À recouvrer" valeur={fcfa(s.prets.total_a_recouvrer_fcfa)} />
          <Stat libelle="Échéances sous 30 j" valeur={nombre(s.prets.echeances_a_venir_30j)} />
        </Bloc>
      )}

      {s.solidarite && (
        <Bloc titre="Fonds de solidarité" href="/solidarite">
          <Stat libelle="Solde du fonds" valeur={fcfa(s.solidarite.solde_fonds_fcfa)} ton="vert" />
          <Stat libelle="Aides versées" valeur={fcfa(s.solidarite.total_aides_fcfa)} />
          <Stat libelle="Bénéficiaires" valeur={nombre(s.solidarite.beneficiaires)} />
          <Stat libelle="Contributions en retard" valeur={nombre(s.solidarite.membres_en_retard)} ton="rouge" />
          <Stat libelle="Aides à instruire" valeur={nombre(s.solidarite.aides_en_attente)} />
        </Bloc>
      )}
    </div>
  );
}
