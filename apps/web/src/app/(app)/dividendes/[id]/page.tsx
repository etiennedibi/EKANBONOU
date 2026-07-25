'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';
import { LIBELLE_STATUT, STYLE_STATUT } from '../page';

interface Ligne {
  id: string;
  actionnaire_numero: string;
  nom: string;
  prenoms: string | null;
  raison_sociale: string | null;
  banque: string | null;
  numero_compte: string | null;
  actions: number;
  montant_brut_fcfa: string;
  retenue_source_fcfa: string;
  montant_net_fcfa: string;
  statut: string;
  reference_paiement: string | null;
}

interface Distribution {
  id: string;
  numero: string;
  exercice: number;
  statut: string;
  benefice_net_fcfa: string;
  pertes_anterieures_fcfa: string;
  report_beneficiaire_fcfa: string;
  reserve_legale_existante_fcfa: string;
  dotation_reserve_legale_fcfa: string;
  reserves_facultatives_fcfa: string;
  report_a_nouveau_fcfa: string;
  benefice_distribuable_fcfa: string;
  montant_distribue_fcfa: string;
  capitaux_propres_fcfa: string;
  reserves_non_distribuables_fcfa: string;
  taux_retenue_source: string;
  date_arrete_registre: string | null;
  actions_reparties: number | null;
  dividende_par_action_fcfa: string | null;
  montant_reparti_fcfa: string | null;
  reliquat_fcfa: string | null;
  assemblee_numero: string | null;
  resolution_numero: number | null;
  resolution_adoptee: boolean | null;
  soumis_par_nom: string | null;
  valide_par_nom: string | null;
  motif_rejet: string | null;
  total_brut_fcfa: string;
  total_net_fcfa: string;
  total_retenue_fcfa: string;
  nb_payes: number;
  lignes: Ligne[];
}

interface AssembleeOption {
  id: string;
  numero: string;
  resolutions: { id: string; numero_ordre: number; intitule: string; adoptee: boolean | null }[];
}

export default function PageDistribution({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { utilisateur } = useSession();
  const role = utilisateur?.role;
  const peutSaisir = role === 'admin_systeme' || role === 'direction_financiere';
  const peutValider = peutSaisir || role === 'pdg';

  const [d, setD] = useState<Distribution | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [calcul, setCalcul] = useState(false);
  const [assemblees, setAssemblees] = useState<AssembleeOption[]>([]);
  const [c, setC] = useState({
    montantDistribueFcfa: '',
    reservesFacultativesFcfa: '',
    tauxRetenueSource: '0',
    dateArreteRegistre: '',
    resolutionId: '',
  });

  const charger = useCallback(async () => {
    try {
      const r = await api<{ distribution: Distribution }>(`/dividendes/${id}`);
      setD(r.distribution);
      setC((p) => ({
        ...p,
        montantDistribueFcfa: r.distribution.montant_distribue_fcfa || '',
        dateArreteRegistre:
          r.distribution.date_arrete_registre?.slice(0, 10) ??
          `${r.distribution.exercice}-12-31`,
      }));
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Introuvable.');
    }
  }, [id]);

  useEffect(() => {
    void charger();
  }, [charger]);

  // Charge les assemblées pour rattacher la résolution d'affectation.
  useEffect(() => {
    if (!calcul) return;
    api<{ elements: { id: string; numero: string; statut: string }[] }>('/assemblees')
      .then(async (r) => {
        const closes = r.elements.filter((a) => ['ouverte', 'close'].includes(a.statut));
        const details = await Promise.all(
          closes.map((a) =>
            api<{ assemblee: AssembleeOption }>(`/assemblees/${a.id}`).then((x) => x.assemblee),
          ),
        );
        setAssemblees(details);
      })
      .catch(() => setAssemblees([]));
  }, [calcul]);

  async function calculer(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setAction('calculer');
    try {
      await api(`/dividendes/${id}/calculer`, {
        method: 'POST',
        body: JSON.stringify({
          montantDistribueFcfa: Number(c.montantDistribueFcfa),
          reservesFacultativesFcfa: c.reservesFacultativesFcfa
            ? Number(c.reservesFacultativesFcfa)
            : undefined,
          tauxRetenueSource: Number(c.tauxRetenueSource) / 100,
          dateArreteRegistre: c.dateArreteRegistre,
          resolutionId: c.resolutionId || null,
        }),
      });
      setCalcul(false);
      await charger();
    } catch (err) {
      setErreur(
        err instanceof ErreurApi
          ? typeof err.details === 'string'
            ? `${err.message} ${err.details}`
            : err.message
          : 'Calcul impossible.',
      );
    } finally {
      setAction(null);
    }
  }

  async function agir(chemin: string, nom: string) {
    setErreur(null);
    setAction(nom);
    try {
      await api(`/dividendes/${id}/${chemin}`, { method: 'POST' });
      await charger();
    } catch (e) {
      setErreur(
        e instanceof ErreurApi
          ? typeof e.details === 'string'
            ? `${e.message} ${e.details}`
            : e.message
          : 'Opération impossible.',
      );
    } finally {
      setAction(null);
    }
  }

  if (erreur && !d) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{erreur}</p>;
  if (!d) return <p className="text-sm text-slate-500">Chargement…</p>;

  const taux = Number(d.taux_retenue_source);

  return (
    <div className="space-y-5">
      <div>
        <Link href="/dividendes" className="text-sm text-slate-500 hover:underline">
          ← Dividendes
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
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
        <h1 className="mt-1 text-lg font-semibold text-slate-900">
          Distribution de dividendes — exercice {d.exercice}
        </h1>
      </div>

      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {d.motif_rejet && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Renvoyée en préparation : {d.motif_rejet}
        </p>
      )}

      {/* --- Affectation du résultat (art. 35.2) --------------------------- */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">Affectation du résultat</h2>
        <dl className="mt-3 space-y-1.5 text-sm">
          {[
            ['Bénéfice net', d.benefice_net_fcfa],
            ['Pertes antérieures', `− ${fcfa(d.pertes_anterieures_fcfa)}`],
            ['Report bénéficiaire', `+ ${fcfa(d.report_beneficiaire_fcfa)}`],
            ['Dotation à la réserve légale (suggérée)', `− ${fcfa(d.dotation_reserve_legale_fcfa)}`],
          ].map(([l, v]) => (
            <div key={l} className="flex justify-between">
              <dt className="text-slate-500">{l}</dt>
              <dd className="tabulaire text-slate-900">
                {typeof v === 'string' && v.startsWith('−') === false && v.startsWith('+') === false
                  ? fcfa(v)
                  : v}
              </dd>
            </div>
          ))}
          <div className="flex justify-between border-t border-slate-100 pt-1.5 font-medium">
            <dt className="text-slate-700">Bénéfice distribuable</dt>
            <dd className="tabulaire text-slate-900">{fcfa(d.benefice_distribuable_fcfa)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-slate-400">
          Réserve légale plafonnée au cinquième du capital, soit 10 000 000 FCFA (statuts,
          art. 35.2). L’assemblée reste souveraine sur les prélèvements.
        </p>
      </section>

      {/* --- Répartition --------------------------------------------------- */}
      {d.dividende_par_action_fcfa && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Répartition</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {fcfa(d.montant_distribue_fcfa)}
              </p>
              <p className="text-xs text-slate-500">montant voté</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {fcfa(d.dividende_par_action_fcfa)}
              </p>
              <p className="text-xs text-slate-500">par action</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {nombre(d.actions_reparties)}
              </p>
              <p className="text-xs text-slate-500">actions réparties</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {fcfa(d.reliquat_fcfa)}
              </p>
              <p className="text-xs text-slate-500">reliquat reporté</p>
            </div>
          </div>
          <p className="tabulaire mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
            {fcfa(d.montant_reparti_fcfa)} répartis + {fcfa(d.reliquat_fcfa)} reportés ={' '}
            <strong>{fcfa(d.montant_distribue_fcfa)}</strong> — bouclage exact au franc.
          </p>
          {taux > 0 && (
            <p className="mt-2 text-xs text-slate-500">
              Retenue à la source de {(taux * 100).toFixed(2).replace('.', ',')} % :{' '}
              {fcfa(d.total_retenue_fcfa)} au total, net versé {fcfa(d.total_net_fcfa)}.
            </p>
          )}
          {d.assemblee_numero && (
            <p className="mt-1 text-xs text-slate-500">
              Adossée à la résolution {d.resolution_numero} de l’assemblée {d.assemblee_numero}
              {d.resolution_adoptee === false && ' (non adoptée — la validation sera refusée)'}.
            </p>
          )}
        </section>
      )}

      {/* --- Conduite ------------------------------------------------------ */}
      {peutValider && d.statut !== 'payee' && d.statut !== 'annulee' && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Conduite</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {peutSaisir && (d.statut === 'projet' || d.statut === 'calculee') && (
              <button
                onClick={() => setCalcul((x) => !x)}
                className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
              >
                {calcul ? 'Fermer' : d.statut === 'projet' ? 'Calculer la répartition' : 'Recalculer'}
              </button>
            )}
            {d.statut === 'calculee' && (
              <>
                <button
                  onClick={() => void agir('valider', 'valider')}
                  disabled={action !== null}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {action === 'valider' ? 'Validation…' : 'Valider'}
                </button>
              </>
            )}
          </div>
          {d.statut === 'calculee' && (
            <p className="mt-2 text-xs text-slate-500">
              La validation exige une résolution d’AGO adoptée. Celui qui a saisi les éléments
              comptables ne peut pas valider : la séparation des pouvoirs est vérifiée.
            </p>
          )}

          {calcul && (
            <form onSubmit={calculer} className="mt-3 space-y-3 rounded-lg border border-dashed border-slate-300 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-sm text-slate-600">Montant à distribuer (FCFA)</span>
                  <input
                    type="number"
                    required
                    max={Number(d.benefice_distribuable_fcfa)}
                    value={c.montantDistribueFcfa}
                    onChange={(e) => setC((p) => ({ ...p, montantDistribueFcfa: e.target.value }))}
                    className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
                  />
                  <span className="mt-1 block text-xs text-slate-400">
                    Au plus {fcfa(d.benefice_distribuable_fcfa)}.
                  </span>
                </label>
                <label className="block">
                  <span className="text-sm text-slate-600">Retenue à la source (%)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={c.tauxRetenueSource}
                    onChange={(e) => setC((p) => ({ ...p, tauxRetenueSource: e.target.value }))}
                    className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
                  />
                  <span className="mt-1 block text-xs text-slate-400">
                    À confirmer avec le conseil fiscal.
                  </span>
                </label>
                <label className="block">
                  <span className="text-sm text-slate-600">Date d’arrêté du registre</span>
                  <input
                    type="date"
                    required
                    value={c.dateArreteRegistre}
                    onChange={(e) => setC((p) => ({ ...p, dateArreteRegistre: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
                  />
                </label>
                <label className="block">
                  <span className="text-sm text-slate-600">Résolution d’affectation</span>
                  <select
                    value={c.resolutionId}
                    onChange={(e) => setC((p) => ({ ...p, resolutionId: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
                  >
                    <option value="">À rattacher…</option>
                    {assemblees.flatMap((a) =>
                      a.resolutions.map((res) => (
                        <option key={res.id} value={res.id}>
                          {a.numero} · R{res.numero_ordre}
                          {res.adoptee ? ' (adoptée)' : ' (non adoptée)'}
                        </option>
                      )),
                    )}
                  </select>
                  <span className="mt-1 block text-xs text-slate-400">
                    Obligatoire pour valider. Sans elle, la distribution serait un dividende fictif.
                  </span>
                </label>
              </div>
              <button
                type="submit"
                disabled={action !== null}
                className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
              >
                {action === 'calculer' ? 'Calcul…' : 'Calculer la répartition'}
              </button>
            </form>
          )}
        </section>
      )}

      {/* --- Bénéficiaires ------------------------------------------------- */}
      {d.lignes.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Bénéficiaires ({nombre(d.lignes.length)})
            </h2>
            <button
              onClick={() => void telechargerPdf(`/dividendes/${id}/export`, `dividendes-${d.numero}.csv`)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Export comptable (CSV)
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2 font-medium">Actionnaire</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                  <th className="px-4 py-2 text-right font-medium">Brut</th>
                  {taux > 0 && <th className="px-4 py-2 text-right font-medium">Net</th>}
                  <th className="px-4 py-2 font-medium">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {d.lignes.slice(0, 100).map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2">
                      <p className="text-slate-900">
                        {l.raison_sociale ?? `${l.nom} ${l.prenoms ?? ''}`}
                      </p>
                      <p className="tabulaire text-xs text-slate-400">{l.actionnaire_numero}</p>
                    </td>
                    <td className="tabulaire px-4 py-2 text-right text-slate-600">
                      {nombre(l.actions)}
                    </td>
                    <td className="tabulaire px-4 py-2 text-right text-slate-900">
                      {fcfa(l.montant_brut_fcfa)}
                    </td>
                    {taux > 0 && (
                      <td className="tabulaire px-4 py-2 text-right text-slate-600">
                        {fcfa(l.montant_net_fcfa)}
                      </td>
                    )}
                    <td className="px-4 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          l.statut === 'paye'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {l.statut === 'paye' ? 'Payé' : 'À payer'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.lignes.length > 100 && (
            <p className="border-t border-slate-100 px-4 py-2 text-center text-xs text-slate-400">
              100 premières lignes affichées sur {nombre(d.lignes.length)}. L’export CSV contient
              tout.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
