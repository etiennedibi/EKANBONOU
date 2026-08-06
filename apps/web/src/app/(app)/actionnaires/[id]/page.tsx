'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, pourcentage, dateFr, nomComplet, telechargerPdf, ErreurApi } from '@/lib/api';
import { PiecesJustificatives } from '@/components/pieces-justificatives';
import { CotisationMembre } from '@/components/cotisation-membre';
import { HistoriqueActionnaire } from '@/components/historique-actionnaire';
import { FormulaireActionnaire } from '@/components/formulaire-actionnaire';
import { useSession } from '@/lib/session-context';

interface Mouvement {
  id: string;
  numero: string;
  nature: string;
  sens: 'entree' | 'sortie';
  quantite: number;
  ancien_solde: number;
  nouveau_solde: number;
  prix_unitaire_fcfa: string | null;
  montant_total_fcfa: string | null;
  date_effet: string;
  observation: string | null;
  contrepartie_nom: string | null;
  contrepartie_numero: string | null;
}

interface Fiche {
  id: string;
  numero: string;
  matricule: string;
  type_personne: string;
  nom: string;
  prenoms: string | null;
  raison_sociale: string | null;
  telephone: string | null;
  email: string | null;
  adresse: string | null;
  ville: string | null;
  antenne_regionale: string | null;
  statut: string;
  reference_source: string | null;
  source_import: string | null;
  actions: number;
  valeur_fcfa: string;
  pourcentage_capital: string;
  mouvements: Mouvement[];
  anomalies: {
    id: number;
    type_anomalie: string;
    gravite: string;
    description: string;
    resolue: boolean;
  }[];
}

const LIBELLE_NATURE: Record<string, string> = {
  souscription: 'Souscription',
  cession: 'Cession',
  transfert: 'Transfert',
  donation: 'Donation',
  succession: 'Succession',
  annulation: 'Annulation',
  contre_passation: 'Contre-passation',
};

function Champ({ libelle, valeur }: { libelle: string; valeur: string | null | undefined }) {
  return (
    <div className="border-b border-slate-100 px-4 py-2.5 last:border-0">
      <dt className="text-xs text-slate-500">{libelle}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{valeur || '—'}</dd>
    </div>
  );
}

export default function PageFicheActionnaire({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { utilisateur } = useSession();
  const peutModifier =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const [f, setF] = useState<Fiche | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState<string | null>(null);
  const [edition, setEdition] = useState(false);
  const [rechargement, setRechargement] = useState(0);

  useEffect(() => {
    api<{ actionnaire: Fiche }>(`/actionnaires/${id}`)
      .then((r) => setF(r.actionnaire))
      .catch((e: Error) => setErreur(e.message));
  }, [id, rechargement]);

  async function telecharger(type: 'attestation' | 'certificat' | 'carte') {
    setErreur(null);
    setEnCours(type);
    try {
      await telechargerPdf(
        `/documents/${type}/${id}`,
        `${type}-${f?.matricule ?? f?.numero ?? id}.pdf`,
      );
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Document indisponible.');
    } finally {
      setEnCours(null);
    }
  }

  if (erreur) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{erreur}</p>;
  if (!f) return <p className="text-sm text-slate-500">Chargement…</p>;

  const anomaliesOuvertes = f.anomalies.filter((a) => !a.resolue);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href="/actionnaires" className="text-sm text-slate-500 hover:underline">
            ← Actionnaires
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{nomComplet(f)}</h1>
          <p className="tabulaire text-sm text-slate-500">
            {f.numero}
            {f.matricule ? ` · matricule ${f.matricule}` : ''}
            {f.reference_source ? ` · registre initial ${f.reference_source}` : ''}
          </p>
        </div>
        {peutModifier && !edition && (
          <button
            onClick={() => setEdition(true)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Modifier la fiche
          </button>
        )}
      </div>

      {edition && (
        <FormulaireActionnaire
          actionnaireId={f.id}
          valeurs={f}
          onTermine={() => {
            setEdition(false);
            setRechargement((n) => n + 1);
          }}
          onAnnuler={() => setEdition(false)}
        />
      )}

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-slate-500">Actions</p>
          <p className="tabulaire mt-1 text-2xl font-semibold text-slate-900">{nombre(f.actions)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-slate-500">Valeur</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">{fcfa(f.valeur_fcfa)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-slate-500">Part du capital</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">
            {pourcentage(f.pourcentage_capital)}
          </p>
        </div>
      </div>

      {anomaliesOuvertes.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-900">
            {anomaliesOuvertes.length} anomalie(s) ouverte(s) sur cette fiche
          </h2>
          <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-amber-800">
            {anomaliesOuvertes.map((a) => (
              <li key={a.id}>{a.description}</li>
            ))}
          </ul>
          <Link
            href="/anomalies"
            className="mt-3 inline-block text-sm font-medium text-amber-900 underline"
          >
            Traiter les anomalies
          </Link>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">Documents</h2>
        <p className="mt-1 text-xs text-slate-500">
          Chaque délivrance est consignée au journal d’audit.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => void telecharger('attestation')}
            disabled={enCours !== null || f.actions <= 0}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            {enCours === 'attestation' ? 'Génération…' : 'Attestation d’actionnaire'}
          </button>
          <button
            onClick={() => void telecharger('certificat')}
            disabled={enCours !== null}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            {enCours === 'certificat' ? 'Génération…' : 'Certificat de détention'}
          </button>
          <button
            onClick={() => void telecharger('carte')}
            disabled={enCours !== null}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            {enCours === 'carte' ? 'Génération…' : 'Carte de membre'}
          </button>
        </div>
        {f.actions <= 0 && (
          <p className="mt-2 text-xs text-slate-400">
            Aucune action détenue : l’attestation ne peut être délivrée.
          </p>
        )}
      </section>

      <CotisationMembre actionnaireId={f.id} />

      <PiecesJustificatives actionnaireId={f.id} />

      {utilisateur?.role !== 'actionnaire' && <HistoriqueActionnaire actionnaireId={f.id} />}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900">
          Identité et coordonnées
        </h2>
        <dl className="sm:grid sm:grid-cols-2">
          <Champ libelle="Nom" valeur={f.nom} />
          <Champ libelle="Prénoms" valeur={f.prenoms} />
          <Champ libelle="Téléphone" valeur={f.telephone} />
          <Champ libelle="Adresse électronique" valeur={f.email} />
          <Champ libelle="Adresse" valeur={f.adresse} />
          <Champ libelle="Ville" valeur={f.ville} />
          <Champ libelle="Antenne régionale" valeur={f.antenne_regionale} />
          <Champ libelle="Statut" valeur={f.statut} />
        </dl>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-baseline justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Mouvements de titres</h2>
          <span className="text-xs text-slate-500">Registre des Titres nominatifs</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2 font-medium">Nature</th>
                <th className="px-4 py-2 text-right font-medium">Quantité</th>
                <th className="px-4 py-2 text-right font-medium">Ancien solde</th>
                <th className="px-4 py-2 text-right font-medium">Nouveau solde</th>
                <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Montant</th>
                <th className="px-4 py-2 font-medium">Date d’effet</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {f.mouvements.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-slate-900">
                      {LIBELLE_NATURE[m.nature] ?? m.nature}
                    </p>
                    <p className="tabulaire text-xs text-slate-400">{m.numero}</p>
                    {m.contrepartie_nom && (
                      <p className="text-xs text-slate-500">avec {m.contrepartie_nom}</p>
                    )}
                  </td>
                  <td
                    className={`tabulaire px-4 py-2.5 text-right font-medium ${
                      m.sens === 'entree' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {m.sens === 'entree' ? '+' : '−'}
                    {nombre(m.quantite)}
                  </td>
                  <td className="tabulaire px-4 py-2.5 text-right text-slate-500">
                    {nombre(m.ancien_solde)}
                  </td>
                  <td className="tabulaire px-4 py-2.5 text-right text-slate-900">
                    {nombre(m.nouveau_solde)}
                  </td>
                  <td className="tabulaire hidden px-4 py-2.5 text-right text-slate-600 sm:table-cell">
                    {m.montant_total_fcfa ? fcfa(m.montant_total_fcfa) : '—'}
                  </td>
                  <td className="tabulaire px-4 py-2.5 text-slate-600">{dateFr(m.date_effet)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {f.mouvements.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-slate-500">
            Aucun mouvement enregistré.
          </p>
        )}
      </section>
    </div>
  );
}
