'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, dateFr, pourcentage, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Echeance {
  numero_echeance: number;
  date_echeance: string;
  principal_fcfa: string;
  interet_fcfa: string;
  montant_fcfa: string;
  paye_fcfa: string;
  restant_fcfa: string;
  penalite_fcfa: string;
  statut: 'paye' | 'partiel' | 'en_retard' | 'a_venir';
}
interface Remboursement {
  id: string;
  numero_recu: string;
  montant_fcfa: string;
  date_remboursement: string;
  mode: string;
  statut: 'actif' | 'annule';
  observation: string | null;
  annule_motif: string | null;
  saisi_par: string | null;
}
interface Pret {
  pret_id: string;
  numero: string;
  actionnaire_id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  statut: string;
  objet: string | null;
  montant_demande_fcfa: string;
  montant_accorde_fcfa: string | null;
  duree_mois: number | null;
  taux_interet: string | null;
  interet_total_fcfa: string | null;
  montant_total_du_fcfa: string | null;
  total_rembourse_fcfa: string;
  penalite_fcfa: string;
  solde_fcfa: string;
  date_demande: string;
  date_decaissement: string | null;
  etat: string;
  echeancier: Echeance[];
  remboursements: Remboursement[];
}

const MODE: Record<string, string> = {
  especes: 'Espèces', mobile_money: 'Mobile money', virement: 'Virement', cheque: 'Chèque', autre: 'Autre',
};
const ECH_STATUT: Record<Echeance['statut'], { l: string; c: string }> = {
  paye: { l: 'payée', c: 'text-emerald-600' },
  partiel: { l: 'partielle', c: 'text-amber-600' },
  en_retard: { l: 'en retard', c: 'text-red-600' },
  a_venir: { l: 'à venir', c: 'text-slate-500' },
};
const nom = (x: { nom: string | null; prenoms: string | null; raison_sociale: string | null }): string =>
  x.raison_sociale ?? [x.nom, x.prenoms].filter(Boolean).join(' ');

export default function PageDetailPret({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { utilisateur } = useSession();
  const role = utilisateur?.role;
  const peutGerer = role === 'admin_systeme' || role === 'tresorier' || role === 'secretariat_general';
  const peutDecider = role === 'admin_systeme' || role === 'pdg' || role === 'tresorier';

  const [p, setP] = useState<Pret | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  // Décision
  const [accorde, setAccorde] = useState('');
  const [duree, setDuree] = useState('');
  const [motifRejet, setMotifRejet] = useState('');
  const [dateDecaissement, setDateDecaissement] = useState(() => new Date().toISOString().slice(0, 10));

  // Remboursement
  const [montant, setMontant] = useState('');
  const [mode, setMode] = useState('especes');
  const [dateRb, setDateRb] = useState(() => new Date().toISOString().slice(0, 10));
  const [annulation, setAnnulation] = useState<Record<string, string>>({});

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const r = await api<{ pret: Pret }>(`/prets/${id}`);
      setP(r.pret);
      setAccorde((a) => a || r.pret.montant_demande_fcfa);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Chargement impossible.');
    } finally {
      setChargement(false);
    }
  }, [id]);
  useEffect(() => {
    void charger();
  }, [charger]);

  async function action(chemin: string, corps: unknown, msgErr: string) {
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await api<{ message: string }>(chemin, { method: 'POST', body: JSON.stringify(corps) });
      setSucces(r.message ?? 'Fait.');
      await charger();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : msgErr);
    } finally {
      setEnvoi(false);
    }
  }

  if (chargement) return <p className="text-sm text-slate-500">Chargement…</p>;
  if (!p) return <p className="text-sm text-red-700">{erreur ?? 'Prêt introuvable.'}</p>;

  const solde = Number(p.solde_fcfa);

  return (
    <div className="space-y-5">
      <Link href="/prets" className="text-sm text-ekan-700 hover:underline">
        ← Prêts
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="tabulaire text-2xl font-bold tracking-tight text-slate-900">{p.numero}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {nom(p)} · <span className="tabulaire">{p.matricule}</span>
            {p.objet && <> · {p.objet}</>}
          </p>
        </div>
        {(p.statut === 'decaisse') && (
          <button
            onClick={() => void telechargerPdf(`/documents/contrat-pret/${p.pret_id}`, `contrat-${p.numero}.pdf`).catch((e) => setErreur(e instanceof ErreurApi ? e.message : 'Contrat indisponible.'))}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Contrat PDF
          </button>
        )}
      </div>

      {succes && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{succes}</p>}
      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {/* Chiffres clés */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{p.montant_accorde_fcfa ? 'Accordé' : 'Demandé'}</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">
            {fcfa(p.montant_accorde_fcfa ?? p.montant_demande_fcfa)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Total dû</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">
            {p.montant_total_du_fcfa ? fcfa(p.montant_total_du_fcfa) : '—'}
          </p>
          {p.interet_total_fcfa && Number(p.interet_total_fcfa) > 0 && (
            <p className="text-xs text-slate-400">dont intérêt {fcfa(p.interet_total_fcfa)}</p>
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Remboursé</p>
          <p className="tabulaire mt-1 text-lg font-semibold text-slate-900">{fcfa(p.total_rembourse_fcfa)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Solde{Number(p.penalite_fcfa) > 0 ? ' (dont pénalité)' : ''}</p>
          <p className={`tabulaire mt-1 text-lg font-semibold ${solde > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
            {fcfa(p.solde_fcfa)}
          </p>
          {Number(p.penalite_fcfa) > 0 && <p className="text-xs text-red-400">pénalité {fcfa(p.penalite_fcfa)}</p>}
        </div>
      </div>

      {/* Décision : demande en attente */}
      {p.statut === 'demande' && peutDecider && (
        <div className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-sm font-medium text-amber-900">Demande à instruire</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Montant accordé (FCFA)</span>
              <input type="number" min={1} value={accorde} onChange={(e) => setAccorde(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Durée (mois)</span>
              <input type="number" min={1} value={duree} onChange={(e) => setDuree(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
            </label>
            <div className="flex items-end">
              <button
                disabled={envoi || !(Number(accorde) > 0) || !(Number(duree) > 0)}
                onClick={() => void action(`/prets/${id}/approuver`, { montantAccordeFcfa: Number(accorde), dureeMois: Number(duree) }, 'Approbation impossible.')}
                className="w-full rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
              >
                Approuver
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">Le taux et la pénalité sont repris du paramétrage courant et figés sur ce prêt.</p>
          <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 pt-3">
            <input type="text" value={motifRejet} onChange={(e) => setMotifRejet(e.target.value)}
              placeholder="Motif de rejet (5 caractères min.)…"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500" />
            <button
              disabled={envoi || motifRejet.trim().length < 5}
              onClick={() => void action(`/prets/${id}/rejeter`, { motif: motifRejet }, 'Rejet impossible.')}
              className="shrink-0 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-40"
            >
              Rejeter
            </button>
          </div>
        </div>
      )}

      {/* Décaissement : approuvé */}
      {p.statut === 'approuve' && peutDecider && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-sky-200 bg-sky-50 p-5">
          <div>
            <p className="text-sm font-medium text-sky-900">Prêt approuvé — {fcfa(p.montant_accorde_fcfa)} sur {nombre(p.duree_mois)} mois</p>
            <p className="mt-1 text-xs text-slate-500">Le décaissement génère l’échéancier (1re échéance un mois après) et la sortie de caisse.</p>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Date de décaissement</span>
            <input type="date" value={dateDecaissement} onChange={(e) => setDateDecaissement(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500" />
          </label>
          <button
            disabled={envoi}
            onClick={() => void action(`/prets/${id}/decaisser`, { dateDecaissement }, 'Décaissement impossible.')}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            Décaisser
          </button>
        </div>
      )}

      {p.statut === 'rejete' && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Demande rejetée.</p>
      )}

      {/* Encaissement d'un remboursement */}
      {p.statut === 'decaisse' && solde > 0 && peutGerer && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void action(`/prets/remboursements`, { pretId: id, montantFcfa: Number(montant), dateRemboursement: dateRb, mode }, 'Enregistrement impossible.').then(() => setMontant(''));
          }}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Remboursement (FCFA)</span>
            <input type="number" min={1} required value={montant} onChange={(e) => setMontant(e.target.value)}
              className="tabulaire mt-1 w-36 rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Mode</span>
            <select value={mode} onChange={(e) => setMode(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500">
              {Object.entries(MODE).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Date</span>
            <input type="date" required value={dateRb} onChange={(e) => setDateRb(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500" />
          </label>
          <button type="submit" disabled={envoi || !(Number(montant) > 0)}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50">
            Encaisser
          </button>
        </form>
      )}

      {/* Échéancier */}
      {p.echeancier.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-slate-900">
            Échéancier {p.taux_interet && Number(p.taux_interet) > 0 && <span className="font-normal text-slate-400">· intérêt {pourcentage(Number(p.taux_interet) * 100)}</span>}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">Échéance</th>
                  <th className="px-4 py-3 text-right font-medium">Principal</th>
                  <th className="px-4 py-3 text-right font-medium">Intérêt</th>
                  <th className="px-4 py-3 text-right font-medium">Montant</th>
                  <th className="px-4 py-3 text-right font-medium">Restant</th>
                  <th className="px-4 py-3 font-medium">État</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {p.echeancier.map((e) => {
                  const st = ECH_STATUT[e.statut];
                  return (
                    <tr key={e.numero_echeance} className="transition hover:bg-slate-50">
                      <td className="tabulaire px-4 py-2.5 text-slate-500">{e.numero_echeance}</td>
                      <td className="tabulaire px-4 py-2.5 text-slate-700">{dateFr(e.date_echeance)}</td>
                      <td className="tabulaire px-4 py-2.5 text-right text-slate-600">{fcfa(e.principal_fcfa)}</td>
                      <td className="tabulaire px-4 py-2.5 text-right text-slate-600">{fcfa(e.interet_fcfa)}</td>
                      <td className="tabulaire px-4 py-2.5 text-right font-medium text-slate-900">{fcfa(e.montant_fcfa)}</td>
                      <td className="tabulaire px-4 py-2.5 text-right text-slate-700">{fcfa(e.restant_fcfa)}</td>
                      <td className={`px-4 py-2.5 text-xs font-medium ${st.c}`}>
                        {st.l}
                        {Number(e.penalite_fcfa) > 0 && <span className="block text-red-400">+{fcfa(e.penalite_fcfa)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Remboursements */}
      {p.remboursements.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Remboursements</h2>
          <ul className="space-y-2">
            {p.remboursements.map((r) => {
              const annule = r.statut === 'annule';
              return (
                <li key={r.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`tabulaire text-sm font-semibold ${annule ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                      {fcfa(r.montant_fcfa)}
                    </span>
                    <span className="text-xs text-slate-500">{MODE[r.mode] ?? r.mode}</span>
                    {annule && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
                        annulé
                      </span>
                    )}
                    {!annule && (
                      <button
                        onClick={() => void telechargerPdf(`/documents/recu-remboursement/${r.id}`, `recu-${r.numero_recu}.pdf`).catch(() => {})}
                        className="ml-auto text-xs font-medium text-ekan-700 hover:underline"
                      >
                        Reçu PDF
                      </button>
                    )}
                    <span className={`tabulaire text-xs text-slate-400 ${annule ? 'ml-auto' : ''}`}>{r.numero_recu}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {dateFr(r.date_remboursement)}
                    {r.saisi_par && ` · saisi par ${r.saisi_par}`}
                  </p>
                  {annule && r.annule_motif && (
                    <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">Annulé : {r.annule_motif}</p>
                  )}
                  {!annule && peutGerer && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <input type="text" value={annulation[r.id] ?? ''} onChange={(ev) => setAnnulation((a) => ({ ...a, [r.id]: ev.target.value }))}
                        placeholder="Motif d’annulation (5 caractères min.)…"
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500" />
                      <button
                        disabled={(annulation[r.id] ?? '').trim().length < 5}
                        onClick={() => void action(`/prets/remboursements/${r.id}/annuler`, { motif: annulation[r.id] }, 'Annulation impossible.')}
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
        </div>
      )}
    </div>
  );
}
