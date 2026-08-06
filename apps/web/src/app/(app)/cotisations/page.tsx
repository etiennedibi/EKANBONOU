'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';
import { EntetePage, TuileStat, Pastille, Panneau, GrilleInfo, IconeUI } from '@/components/ui-kit';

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
}

interface Categorie {
  id: string;
  code: string;
  nom: string;
  nb_membres: number;
  montant_mensuel_fcfa: string | null;
}

interface TableauBord {
  membres: { total_membres: number; membres_actifs: number; membres_en_retard: number; membres_a_jour: number };
  cotisations: { total_du_fcfa: string; total_encaisse_fcfa: string; total_impaye_fcfa: string };
  caisse: { solde_fcfa: string };
}

interface Candidat {
  id: string;
  numero: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
}

const FILTRES = [
  { valeur: '', libelle: 'Tous' },
  { valeur: 'en_retard', libelle: 'En retard' },
  { valeur: 'a_jour', libelle: 'À jour' },
  { valeur: 'en_avance', libelle: 'En avance' },
] as const;

const MODES = [
  { valeur: 'especes', libelle: 'Espèces' },
  { valeur: 'mobile_money', libelle: 'Mobile money' },
  { valeur: 'virement', libelle: 'Virement' },
  { valeur: 'cheque', libelle: 'Chèque' },
  { valeur: 'autre', libelle: 'Autre' },
] as const;

const ETAT_TON: Record<Situation['etat'], 'emerald' | 'red' | 'sky'> = {
  a_jour: 'emerald',
  en_retard: 'red',
  en_avance: 'sky',
};
const ETAT_LIBELLE: Record<Situation['etat'], string> = {
  a_jour: 'à jour',
  en_retard: 'en retard',
  en_avance: 'en avance',
};

const nom = (x: {
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
}): string => x.raison_sociale ?? [x.nom, x.prenoms].filter(Boolean).join(' ');

/** Recherche de membre différée, pour le formulaire de paiement. */
function ChoixMembre({ valeur, onChange }: { valeur: Candidat | null; onChange: (c: Candidat | null) => void }) {
  const [q, setQ] = useState('');
  const [resultats, setResultats] = useState<Candidat[]>([]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResultats([]);
      return;
    }
    const t = setTimeout(() => {
      api<{ elements: Candidat[] }>(`/actionnaires?recherche=${encodeURIComponent(q)}&taille=8`)
        .then((r) => setResultats(r.elements))
        .catch(() => setResultats([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  if (valeur) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-ekan-200 bg-ekan-50 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-slate-900">{nom(valeur)}</p>
          <p className="tabulaire text-xs text-slate-500">{valeur.matricule}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setQ('');
          }}
          className="shrink-0 text-sm text-slate-500 hover:text-slate-900"
        >
          Changer
        </button>
      </div>
    );
  }

  return (
    <div>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Membre : nom, matricule ou numéro…"
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
      />
      {resultats.length > 0 && (
        <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          {resultats.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(c);
                  setResultats([]);
                }}
                className="w-full px-3 py-2 text-left transition hover:bg-slate-50"
              >
                <span className="text-sm text-slate-900">{nom(c)}</span>
                <span className="tabulaire block text-xs text-slate-500">{c.matricule}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface DetailMembre {
  actionnaire_id: string;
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
  paiements: { id: string; numero_recu: string; montant_fcfa: string; date_paiement: string; statut: 'actif' | 'annule' }[];
}

export default function PageCotisations() {
  const { utilisateur } = useSession();
  const peutEcrire = utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'tresorier';

  const [tb, setTb] = useState<TableauBord | null>(null);
  const [categorie, setCategorie] = useState<Categorie | null>(null);
  const [situations, setSituations] = useState<Situation[]>([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);

  const [filtre, setFiltre] = useState('');
  const [recherche, setRecherche] = useState('');

  const [formPaiement, setFormPaiement] = useState(false);
  const [formBareme, setFormBareme] = useState(false);

  // Paiement
  const [membre, setMembre] = useState<Candidat | null>(null);
  const [montant, setMontant] = useState('');
  const [mode, setMode] = useState('especes');
  const [datePaiement, setDatePaiement] = useState(() => new Date().toISOString().slice(0, 10));
  const [observation, setObservation] = useState('');

  // Barème
  const [nouveauMontant, setNouveauMontant] = useState('');
  const [applicableDu, setApplicableDu] = useState(() => new Date().toISOString().slice(0, 8) + '01');

  const [envoi, setEnvoi] = useState(false);

  // Aperçu latéral d'un membre
  const [apercu, setApercu] = useState<DetailMembre | null>(null);
  const [montantRapide, setMontantRapide] = useState('');

  async function ouvrirApercu(actionnaireId: string) {
    setMontantRapide('');
    try {
      const r = await api<{ situation: DetailMembre }>(`/cotisations/membre/${actionnaireId}`);
      setApercu(r.situation);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Chargement impossible.');
    }
  }

  async function encaisserRapide() {
    if (!apercu || !(Number(montantRapide) > 0)) return;
    setEnvoi(true);
    setErreur(null);
    setSucces(null);
    try {
      const r = await api<{ numeroRecu: string }>('/cotisations/paiements', {
        method: 'POST',
        body: JSON.stringify({
          actionnaireId: apercu.actionnaire_id,
          montantFcfa: Number(montantRapide),
          datePaiement: new Date().toISOString().slice(0, 10),
          mode: 'especes',
        }),
      });
      setSucces(`Paiement enregistré. Reçu ${r.numeroRecu}.`);
      setApercu(null);
      await Promise.all([chargerEntete(), chargerSituations()]);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  const chargerEntete = useCallback(async () => {
    const [b, c] = await Promise.all([
      api<TableauBord>('/cotisations/tableau-bord'),
      api<{ elements: Categorie[] }>('/cotisations/categories'),
    ]);
    setTb(b);
    setCategorie(c.elements.find((x) => x.code === 'ordinaire') ?? c.elements[0] ?? null);
  }, []);

  const chargerSituations = useCallback(async () => {
    setChargement(true);
    try {
      const p = new URLSearchParams();
      if (filtre) p.set('filtre', filtre);
      if (recherche.trim()) p.set('recherche', recherche.trim());
      const r = await api<{ elements: Situation[] }>(`/cotisations/situations?${p.toString()}`);
      setSituations(r.elements);
    } finally {
      setChargement(false);
    }
  }, [filtre, recherche]);

  useEffect(() => {
    void chargerEntete();
  }, [chargerEntete]);

  useEffect(() => {
    const t = setTimeout(() => void chargerSituations(), recherche ? 300 : 0);
    return () => clearTimeout(t);
  }, [chargerSituations, recherche]);

  async function enregistrerPaiement(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await api<{ numeroRecu: string }>('/cotisations/paiements', {
        method: 'POST',
        body: JSON.stringify({
          actionnaireId: membre!.id,
          montantFcfa: Number(montant),
          datePaiement,
          mode,
          observation: observation.trim() || null,
        }),
      });
      setSucces(`Paiement enregistré. Reçu ${r.numeroRecu} — ${nom(membre!)}.`);
      setMembre(null);
      setMontant('');
      setObservation('');
      setFormPaiement(false);
      await Promise.all([chargerEntete(), chargerSituations()]);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  async function definirBareme(e: React.FormEvent) {
    e.preventDefault();
    if (!categorie) return;
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await api<{ message: string }>(`/cotisations/categories/${categorie.id}/bareme`, {
        method: 'POST',
        body: JSON.stringify({ montantMensuelFcfa: Number(nouveauMontant), applicableDu }),
      });
      setSucces(r.message);
      setNouveauMontant('');
      setFormBareme(false);
      await Promise.all([chargerEntete(), chargerSituations()]);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  const paiementValide = !!membre && Number(montant) > 0 && Number.isInteger(Number(montant));
  const baremeConfigure = useMemo(
    () => categorie?.montant_mensuel_fcfa != null && Number(categorie.montant_mensuel_fcfa) > 0,
    [categorie],
  );

  return (
    <div className="space-y-5">
      <EntetePage
        titre="Cotisations"
        fil={['Association', 'Cotisations']}
        actions={
          peutEcrire && (
            <>
              <button
                onClick={() => {
                  setFormPaiement((v) => !v);
                  setFormBareme(false);
                }}
                className="rounded-full bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700"
              >
                {formPaiement ? 'Fermer' : 'Enregistrer un paiement'}
              </button>
              <button
                onClick={() => {
                  setFormBareme((v) => !v);
                  setFormPaiement(false);
                }}
                className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Montant mensuel
              </button>
            </>
          )
        }
      />

      {succes && (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{succes}</p>
      )}
      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {peutEcrire && !baremeConfigure && !formBareme && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Le montant mensuel n’est pas encore paramétré. Tant qu’il n’est pas fixé, aucun arriéré
          n’est calculé. Cliquez sur <strong>« Montant mensuel »</strong> pour le définir.
        </p>
      )}

      {/* Tableau de bord */}
      {tb && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <TuileStat titre="Membres" valeur={nombre(tb.membres.total_membres)} icone={IconeUI.membres} ton="ekan" />
          <TuileStat titre="À jour" valeur={nombre(tb.membres.membres_a_jour)} icone={IconeUI.check} ton="emerald" />
          <TuileStat titre="En retard" valeur={nombre(tb.membres.membres_en_retard)} icone={IconeUI.alerte} ton="red" />
          <TuileStat titre="Encaissé" valeur={fcfa(tb.cotisations.total_encaisse_fcfa)} icone={IconeUI.argent} ton="sky" />
          <TuileStat titre="Arriérés" valeur={fcfa(tb.cotisations.total_impaye_fcfa)} icone={IconeUI.alerte} ton="red" />
          <TuileStat titre="Solde caisse" valeur={fcfa(tb.caisse.solde_fcfa)} icone={IconeUI.caisse} ton="violet" />
        </div>
      )}

      {/* Formulaire paiement */}
      {formPaiement && peutEcrire && (
        <form onSubmit={enregistrerPaiement} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <span className="text-sm font-medium text-slate-700">Membre</span>
            <div className="mt-1">
              <ChoixMembre valeur={membre} onChange={setMembre} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Montant reçu (FCFA)</span>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={montant}
                onChange={(e) => setMontant(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Mode</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              >
                {MODES.map((m) => (
                  <option key={m.valeur} value={m.valeur}>
                    {m.libelle}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Date</span>
              <input
                type="date"
                required
                value={datePaiement}
                onChange={(e) => setDatePaiement(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Observation</span>
            <input
              type="text"
              value={observation}
              onChange={(e) => setObservation(e.target.value)}
              placeholder="facultatif"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
            />
          </label>
          <button
            type="submit"
            disabled={envoi || !paiementValide}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Enregistrer et délivrer le reçu'}
          </button>
        </form>
      )}

      {/* Formulaire barème */}
      {formBareme && peutEcrire && categorie && (
        <form onSubmit={definirBareme} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">
            Catégorie <strong>{categorie.nom}</strong> — montant actuel :{' '}
            <strong className="tabulaire">
              {categorie.montant_mensuel_fcfa ? fcfa(categorie.montant_mensuel_fcfa) : 'non paramétré'}
            </strong>
            . Le barème est historisé : les mois passés gardent le montant qui était en vigueur.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Nouveau montant mensuel (FCFA)</span>
              <input
                type="number"
                min={0}
                step={1}
                required
                value={nouveauMontant}
                onChange={(e) => setNouveauMontant(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Applicable à partir du</span>
              <input
                type="date"
                required
                value={applicableDu}
                onChange={(e) => setApplicableDu(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={envoi || !(Number(nouveauMontant) >= 0)}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Fixer le montant'}
          </button>
        </form>
      )}

      {/* Filtres + recherche */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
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
        </div>
        <button
          onClick={() => {
            const p = new URLSearchParams();
            if (filtre) p.set('filtre', filtre);
            if (recherche.trim()) p.set('recherche', recherche.trim());
            void telechargerPdf(`/cotisations/situations/export?${p.toString()}`, 'etat-cotisations.csv').catch(
              () => setErreur('Export impossible.'),
            );
          }}
          className="ml-auto shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          Exporter (Excel)
        </button>
        <input
          type="search"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher un membre…"
          className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
        />
      </div>

      {/* Liste des situations */}
      {chargement ? (
        <p className="text-sm text-slate-500">Chargement…</p>
      ) : situations.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucun membre pour ce filtre.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Membre</th>
                <th className="px-4 py-3 font-medium">Matricule</th>
                <th className="px-4 py-3 text-right font-medium">Dû</th>
                <th className="px-4 py-3 text-right font-medium">Payé</th>
                <th className="px-4 py-3 text-right font-medium">Solde</th>
                <th className="px-4 py-3 font-medium">État</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {situations.map((s) => {
                const solde = Number(s.solde_fcfa);
                return (
                  <tr
                    key={s.actionnaire_id}
                    onClick={() => void ouvrirApercu(s.actionnaire_id)}
                    className="cursor-pointer transition hover:bg-slate-50"
                  >
                    <td className="px-4 py-3">
                      <span className="font-medium text-ekan-700">{nom(s)}</span>
                    </td>
                    <td className="tabulaire px-4 py-3 text-slate-500">{s.matricule}</td>
                    <td className="tabulaire px-4 py-3 text-right text-slate-700">{fcfa(s.total_du_fcfa)}</td>
                    <td className="tabulaire px-4 py-3 text-right text-slate-700">{fcfa(s.total_paye_fcfa)}</td>
                    <td
                      className={`tabulaire px-4 py-3 text-right font-medium ${
                        solde < 0 ? 'text-red-600' : solde > 0 ? 'text-sky-600' : 'text-slate-700'
                      }`}
                    >
                      {fcfa(s.solde_fcfa)}
                    </td>
                    <td className="px-4 py-3">
                      <Pastille ton={ETAT_TON[s.etat]}>{ETAT_LIBELLE[s.etat]}</Pastille>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {apercu && (
        <Panneau
          titre={nom(apercu)}
          sousTitre={apercu.matricule}
          onClose={() => setApercu(null)}
          pied={
            peutEcrire ? (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  value={montantRapide}
                  onChange={(e) => setMontantRapide(e.target.value)}
                  placeholder="Montant reçu (FCFA)"
                  className="tabulaire min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
                />
                <button
                  disabled={envoi || !(Number(montantRapide) > 0)}
                  onClick={() => void encaisserRapide()}
                  className="shrink-0 rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
                >
                  Encaisser
                </button>
              </div>
            ) : undefined
          }
        >
          <Pastille ton={ETAT_TON[apercu.etat]}>{ETAT_LIBELLE[apercu.etat]}</Pastille>

          <div className="mt-4">
            <GrilleInfo
              champs={[
                { libelle: 'Dû à ce jour', valeur: fcfa(apercu.total_du_fcfa) },
                { libelle: 'Payé', valeur: fcfa(apercu.total_paye_fcfa) },
                {
                  libelle: Number(apercu.solde_fcfa) < 0 ? 'Arriéré' : Number(apercu.solde_fcfa) > 0 ? 'Avance' : 'Solde',
                  valeur: (
                    <span className={Number(apercu.solde_fcfa) < 0 ? 'text-red-600' : Number(apercu.solde_fcfa) > 0 ? 'text-sky-600' : 'text-emerald-600'}>
                      {fcfa(apercu.solde_fcfa)}
                    </span>
                  ),
                },
              ]}
            />
          </div>

          <div className="mt-5">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Derniers paiements</p>
            {apercu.paiements.filter((p) => p.statut === 'actif').length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-3 py-3 text-sm text-slate-500">Aucun paiement enregistré.</p>
            ) : (
              <ul className="space-y-1">
                {apercu.paiements
                  .filter((p) => p.statut === 'actif')
                  .slice(0, 6)
                  .map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 border-b border-slate-50 py-2 text-sm last:border-0">
                      <span className="min-w-0 truncate text-slate-500">
                        {dateFr(p.date_paiement)} · <span className="tabulaire">{p.numero_recu}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className="tabulaire font-medium text-slate-800">{fcfa(p.montant_fcfa)}</span>
                        <button
                          onClick={() =>
                            void telechargerPdf(`/documents/recu/${p.id}`, `recu-${p.numero_recu}.pdf`).catch(() => {})
                          }
                          className="text-xs font-medium text-ekan-700 hover:underline"
                        >
                          Reçu
                        </button>
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </div>

          <Link
            href={`/cotisations/${apercu.actionnaire_id}`}
            className="mt-5 inline-block text-sm font-medium text-ekan-700 hover:underline"
          >
            Fiche complète (historique, annulation) →
          </Link>
        </Panneau>
      )}
    </div>
  );
}
