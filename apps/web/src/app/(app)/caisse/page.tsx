'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, fcfa, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';
import { EntetePage, TuileStat, Pastille, Panneau, GrilleInfo, IconeUI } from '@/components/ui-kit';

interface Operation {
  id: string;
  numero: string;
  sens: 'entree' | 'sortie';
  categorie: string;
  montant_fcfa: string;
  date_operation: string;
  libelle: string;
  paiement_cotisation_id: string | null;
  contre_passation_de: string | null;
  saisi_par: string | null;
}

interface Caisse {
  operations: Operation[];
  totaux: {
    total_recettes_fcfa: string;
    total_depenses_fcfa: string;
    solde_fcfa: string;
    nb_operations: string;
  };
}

const FILTRES = [
  { valeur: '', libelle: 'Tout' },
  { valeur: 'entree', libelle: 'Recettes' },
  { valeur: 'sortie', libelle: 'Dépenses' },
] as const;

// La catégorie « cotisation » est exclue : elle passe par les reçus de membres.
const CATEGORIES = [
  { valeur: 'don', libelle: 'Don', sens: 'entree' },
  { valeur: 'subvention', libelle: 'Subvention', sens: 'entree' },
  { valeur: 'achat', libelle: 'Achat', sens: 'sortie' },
  { valeur: 'frais', libelle: 'Frais', sens: 'sortie' },
  { valeur: 'autre', libelle: 'Autre', sens: 'sortie' },
] as const;

const CAT_LIBELLE: Record<string, string> = {
  cotisation: 'Cotisation',
  don: 'Don',
  subvention: 'Subvention',
  achat: 'Achat',
  frais: 'Frais',
  autre: 'Autre',
};

export default function PageCaisse() {
  const { utilisateur } = useSession();
  const peutEcrire = utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'tresorier';

  const [caisse, setCaisse] = useState<Caisse | null>(null);
  const [chargement, setChargement] = useState(true);
  const [filtre, setFiltre] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);

  const [formOuvert, setFormOuvert] = useState(false);
  const [categorie, setCategorie] = useState<string>('achat');
  const [montant, setMontant] = useState('');
  const [dateOperation, setDateOperation] = useState(() => new Date().toISOString().slice(0, 10));
  const [libelle, setLibelle] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [apercu, setApercu] = useState<Operation | null>(null);

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const q = filtre ? `?sens=${filtre}` : '';
      setCaisse(await api<Caisse>(`/cotisations/caisse${q}`));
    } finally {
      setChargement(false);
    }
  }, [filtre]);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function enregistrer(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const sens = CATEGORIES.find((c) => c.valeur === categorie)?.sens ?? 'sortie';
      const r = await api<{ message: string }>('/cotisations/caisse', {
        method: 'POST',
        body: JSON.stringify({
          sens,
          categorie,
          montantFcfa: Number(montant),
          dateOperation,
          libelle: libelle.trim(),
        }),
      });
      setSucces(r.message);
      setMontant('');
      setLibelle('');
      setFormOuvert(false);
      await charger();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  const valide = Number(montant) > 0 && libelle.trim().length >= 3;

  return (
    <div className="space-y-5">
      <EntetePage
        titre="Caisse"
        fil={['Association', 'Caisse']}
        actions={
          peutEcrire && (
            <button
              onClick={() => setFormOuvert((v) => !v)}
              className="rounded-full bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700"
            >
              {formOuvert ? 'Fermer' : 'Nouvelle opération'}
            </button>
          )
        }
      />

      {succes && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{succes}</p>}
      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {caisse && (
        <div className="grid grid-cols-3 gap-4">
          <TuileStat titre="Recettes" valeur={fcfa(caisse.totaux.total_recettes_fcfa)} icone={IconeUI.argent} ton="emerald" />
          <TuileStat titre="Dépenses" valeur={fcfa(caisse.totaux.total_depenses_fcfa)} icone={IconeUI.argent} ton="red" />
          <TuileStat titre="Solde" valeur={fcfa(caisse.totaux.solde_fcfa)} icone={IconeUI.caisse} ton="ekan" />
        </div>
      )}

      {formOuvert && peutEcrire && (
        <form onSubmit={enregistrer} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Nature</span>
              <select
                value={categorie}
                onChange={(e) => setCategorie(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.valeur} value={c.valeur}>
                    {c.libelle} ({c.sens === 'entree' ? 'recette' : 'dépense'})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Montant (FCFA)</span>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={montant}
                onChange={(e) => setMontant(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Date</span>
              <input
                type="date"
                required
                value={dateOperation}
                onChange={(e) => setDateOperation(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Libellé</span>
            <input
              type="text"
              required
              value={libelle}
              onChange={(e) => setLibelle(e.target.value)}
              placeholder="Objet de l’opération…"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
            />
          </label>
          <button
            type="submit"
            disabled={envoi || !valide}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </form>
      )}

      <div className="flex items-center gap-1">
        {FILTRES.map((f) => (
          <button
            key={f.valeur}
            onClick={() => setFiltre(f.valeur)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              filtre === f.valeur ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {f.libelle}
          </button>
        ))}
        <button
          onClick={() =>
            void telechargerPdf(
              `/cotisations/caisse/export${filtre ? `?sens=${filtre}` : ''}`,
              'journal-caisse.csv',
            ).catch(() => setErreur('Export impossible.'))
          }
          className="ml-auto rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          Exporter (Excel)
        </button>
      </div>

      {chargement ? (
        <p className="text-sm text-slate-500">Chargement…</p>
      ) : !caisse || caisse.operations.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucune opération.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Libellé</th>
                <th className="px-4 py-3 font-medium">Nature</th>
                <th className="px-4 py-3 text-right font-medium">Montant</th>
                <th className="px-4 py-3 font-medium">Pièce</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {caisse.operations.map((o) => {
                const entree = o.sens === 'entree';
                return (
                  <tr key={o.id} onClick={() => setApercu(o)} className="cursor-pointer transition hover:bg-slate-50">
                    <td className="tabulaire px-4 py-3 text-slate-500">{dateFr(o.date_operation)}</td>
                    <td className="px-4 py-3 text-slate-700">
                      {o.libelle}
                      {o.contre_passation_de && (
                        <span className="ml-1 text-xs text-amber-600">(contre-passation)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{CAT_LIBELLE[o.categorie] ?? o.categorie}</td>
                    <td
                      className={`tabulaire px-4 py-3 text-right font-medium ${
                        entree ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {entree ? '+' : '−'}
                      {fcfa(o.montant_fcfa)}
                    </td>
                    <td className="tabulaire px-4 py-3 text-xs text-slate-400">{o.numero}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {apercu && (
        <Panneau
          titre="Opération de caisse"
          sousTitre={apercu.numero}
          onClose={() => setApercu(null)}
        >
          <Pastille ton={apercu.sens === 'entree' ? 'emerald' : 'red'}>
            {apercu.sens === 'entree' ? 'Recette' : 'Dépense'}
          </Pastille>
          <p className={`tabulaire mt-3 text-2xl font-bold ${apercu.sens === 'entree' ? 'text-emerald-600' : 'text-red-600'}`}>
            {apercu.sens === 'entree' ? '+' : '−'}
            {fcfa(apercu.montant_fcfa)}
          </p>

          <div className="mt-4">
            <GrilleInfo
              champs={[
                { libelle: 'Nature', valeur: CAT_LIBELLE[apercu.categorie] ?? apercu.categorie },
                { libelle: 'Date', valeur: dateFr(apercu.date_operation) },
                { libelle: 'Saisi par', valeur: apercu.saisi_par ?? '—' },
              ]}
            />
          </div>

          <div className="mt-4">
            <p className="text-xs text-slate-400">Libellé</p>
            <p className="mt-1 text-sm text-slate-700">{apercu.libelle}</p>
          </div>

          {apercu.contre_passation_de && (
            <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Cette opération contre-passe une écriture antérieure.
            </p>
          )}
        </Panneau>
      )}
    </div>
  );
}
