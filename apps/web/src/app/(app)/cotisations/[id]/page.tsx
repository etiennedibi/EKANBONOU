'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Paiement {
  id: string;
  numero_recu: string;
  montant_fcfa: string;
  date_paiement: string;
  mode: string;
  statut: 'actif' | 'annule';
  observation: string | null;
  annule_motif: string | null;
  saisi_par: string | null;
}

interface Situation {
  actionnaire_id: string;
  numero: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  categorie: string | null;
  total_du_fcfa: string;
  total_paye_fcfa: string;
  solde_fcfa: string;
  montant_mensuel_fcfa: string | null;
  etat: 'a_jour' | 'en_retard' | 'en_avance';
  paiements: Paiement[];
}

const MODE_LIBELLE: Record<string, string> = {
  especes: 'Espèces',
  mobile_money: 'Mobile money',
  virement: 'Virement',
  cheque: 'Chèque',
  autre: 'Autre',
};

const nom = (x: { nom: string | null; prenoms: string | null; raison_sociale: string | null }): string =>
  x.raison_sociale ?? [x.nom, x.prenoms].filter(Boolean).join(' ');

export default function PageMembreCotisation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { utilisateur } = useSession();
  const peutEcrire = utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'tresorier';

  const [s, setS] = useState<Situation | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);

  const [montant, setMontant] = useState('');
  const [mode, setMode] = useState('especes');
  const [datePaiement, setDatePaiement] = useState(() => new Date().toISOString().slice(0, 10));
  const [envoi, setEnvoi] = useState(false);
  const [annulation, setAnnulation] = useState<Record<string, string>>({});

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const r = await api<{ situation: Situation }>(`/cotisations/membre/${id}`);
      setS(r.situation);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Chargement impossible.');
    } finally {
      setChargement(false);
    }
  }, [id]);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function payer(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await api<{ numeroRecu: string }>('/cotisations/paiements', {
        method: 'POST',
        body: JSON.stringify({ actionnaireId: id, montantFcfa: Number(montant), datePaiement, mode }),
      });
      setSucces(`Paiement enregistré. Reçu ${r.numeroRecu}.`);
      setMontant('');
      await charger();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  async function annuler(paiementId: string) {
    setErreur(null);
    setSucces(null);
    try {
      await api(`/cotisations/paiements/${paiementId}/annuler`, {
        method: 'POST',
        body: JSON.stringify({ motif: annulation[paiementId] ?? '' }),
      });
      setAnnulation((a) => ({ ...a, [paiementId]: '' }));
      await charger();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Annulation impossible.');
    }
  }

  if (chargement) return <p className="text-sm text-slate-500">Chargement…</p>;
  if (!s) return <p className="text-sm text-red-700">{erreur ?? 'Membre introuvable.'}</p>;

  const solde = Number(s.solde_fcfa);

  return (
    <div className="space-y-5">
      <Link href="/cotisations" className="text-sm text-ekan-700 hover:underline">
        ← Cotisations
      </Link>

      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{nom(s)}</h1>
        <p className="tabulaire mt-1 text-sm text-slate-500">
          {s.matricule} · {s.categorie ?? '—'}
        </p>
      </div>

      {succes && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{succes}</p>}
      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Dû à ce jour</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">{fcfa(s.total_du_fcfa)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Payé</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">{fcfa(s.total_paye_fcfa)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{solde < 0 ? 'Arriéré' : solde > 0 ? 'Avance' : 'Solde'}</p>
          <p
            className={`tabulaire mt-1 text-lg font-semibold ${
              solde < 0 ? 'text-red-600' : solde > 0 ? 'text-sky-600' : 'text-emerald-600'
            }`}
          >
            {fcfa(s.solde_fcfa)}
          </p>
        </div>
      </div>

      {peutEcrire && (
        <form onSubmit={payer} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Montant (FCFA)</span>
            <input
              type="number"
              min={1}
              step={1}
              required
              value={montant}
              onChange={(e) => setMontant(e.target.value)}
              className="tabulaire mt-1 w-32 rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Mode</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
            >
              {Object.entries(MODE_LIBELLE).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Date</span>
            <input
              type="date"
              required
              value={datePaiement}
              onChange={(e) => setDatePaiement(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
            />
          </label>
          <button
            type="submit"
            disabled={envoi || !(Number(montant) > 0)}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? '…' : 'Encaisser'}
          </button>
        </form>
      )}

      <div>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Paiements</h2>
        {s.paiements.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
            Aucun paiement enregistré.
          </p>
        ) : (
          <ul className="space-y-2">
            {s.paiements.map((p) => {
              const annule = p.statut === 'annule';
              return (
                <li key={p.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`tabulaire text-sm font-semibold ${annule ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                      {fcfa(p.montant_fcfa)}
                    </span>
                    <span className="text-xs text-slate-500">{MODE_LIBELLE[p.mode] ?? p.mode}</span>
                    {annule && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
                        annulé
                      </span>
                    )}
                    <button
                      onClick={() =>
                        void telechargerPdf(`/documents/recu/${p.id}`, `recu-${p.numero_recu}.pdf`).catch((err) =>
                          setErreur(err instanceof ErreurApi ? err.message : 'Reçu indisponible.'),
                        )
                      }
                      className="ml-auto text-xs font-medium text-ekan-700 hover:underline"
                    >
                      Reçu PDF
                    </button>
                    <span className="tabulaire text-xs text-slate-400">{p.numero_recu}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {dateFr(p.date_paiement)}
                    {p.saisi_par && ` · saisi par ${p.saisi_par}`}
                  </p>
                  {p.observation && <p className="mt-1 text-xs text-slate-500">{p.observation}</p>}
                  {annule && p.annule_motif && (
                    <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      Annulé : {p.annule_motif}
                    </p>
                  )}
                  {!annule && peutEcrire && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <input
                        type="text"
                        value={annulation[p.id] ?? ''}
                        onChange={(e) => setAnnulation((a) => ({ ...a, [p.id]: e.target.value }))}
                        placeholder="Motif d’annulation (5 caractères min.)…"
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500"
                      />
                      <button
                        onClick={() => void annuler(p.id)}
                        disabled={(annulation[p.id] ?? '').trim().length < 5}
                        className="shrink-0 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-40"
                      >
                        Annuler
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
