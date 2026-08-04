'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, nombre, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Situation {
  pret_id: string;
  numero: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  objet: string | null;
  montant_demande_fcfa: string;
  montant_accorde_fcfa: string | null;
  montant_total_du_fcfa: string | null;
  total_rembourse_fcfa: string;
  solde_fcfa: string;
  echeances_en_retard: number;
  prochaine_echeance: string | null;
  date_demande: string;
  etat: string;
}

interface TableauBord {
  prets_en_cours: number;
  prets_en_retard: number;
  demandes: number;
  total_accorde_fcfa: string;
  total_a_recouvrer_fcfa: string;
  echeances_a_venir_30j: number;
}

interface Parametres {
  plafond_pret_fcfa: string;
  duree_max_pret_mois: number;
  taux_interet_pret: string;
  taux_penalite_retard: string;
  conditions_pret: string | null;
}

interface Candidat {
  id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
}

const FILTRES = [
  { valeur: '', libelle: 'Tous' },
  { valeur: 'demande', libelle: 'Demandes' },
  { valeur: 'en_cours', libelle: 'En cours' },
  { valeur: 'en_retard', libelle: 'En retard' },
  { valeur: 'solde', libelle: 'Remboursés' },
] as const;

const ETAT = {
  demande: { l: 'demande', c: 'bg-amber-50 text-amber-700 ring-amber-200' },
  approuve: { l: 'approuvé', c: 'bg-sky-50 text-sky-700 ring-sky-200' },
  en_cours: { l: 'en cours', c: 'bg-ekan-50 text-ekan-700 ring-ekan-200' },
  en_retard: { l: 'en retard', c: 'bg-red-50 text-red-700 ring-red-200' },
  solde: { l: 'remboursé', c: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  rejete: { l: 'rejeté', c: 'bg-slate-100 text-slate-600 ring-slate-200' },
  annule: { l: 'annulé', c: 'bg-slate-100 text-slate-600 ring-slate-200' },
} as Record<string, { l: string; c: string }>;

const nom = (x: { nom: string | null; prenoms: string | null; raison_sociale: string | null }): string =>
  x.raison_sociale ?? [x.nom, x.prenoms].filter(Boolean).join(' ');

function Carte({ titre, valeur, ton }: { titre: string; valeur: string; ton?: 'rouge' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs text-slate-500">{titre}</p>
      <p className={`tabulaire mt-1 text-lg font-semibold ${ton === 'rouge' ? 'text-red-600' : 'text-slate-900'}`}>
        {valeur}
      </p>
    </div>
  );
}

function ChoixMembre({ onChange }: { onChange: (c: Candidat | null) => void }) {
  const [q, setQ] = useState('');
  const [resultats, setResultats] = useState<Candidat[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setResultats([]);
    const t = setTimeout(() => {
      api<{ elements: Candidat[] }>(`/actionnaires?recherche=${encodeURIComponent(q)}&taille=8`)
        .then((r) => setResultats(r.elements))
        .catch(() => setResultats([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Membre : nom, matricule…"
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
                  setQ(nom(c));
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

export default function PagePrets() {
  const { utilisateur } = useSession();
  const role = utilisateur?.role;
  const peutGerer = role === 'admin_systeme' || role === 'tresorier' || role === 'secretariat_general';
  const peutDecider = role === 'admin_systeme' || role === 'pdg' || role === 'tresorier';

  const [tb, setTb] = useState<TableauBord | null>(null);
  const [params, setParams] = useState<Parametres | null>(null);
  const [situations, setSituations] = useState<Situation[]>([]);
  const [chargement, setChargement] = useState(true);
  const [filtre, setFiltre] = useState('');
  const [recherche, setRecherche] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);

  const [formDemande, setFormDemande] = useState(false);
  const [membre, setMembre] = useState<Candidat | null>(null);
  const [montant, setMontant] = useState('');
  const [objet, setObjet] = useState('');

  const [formParam, setFormParam] = useState(false);
  const [pf, setPf] = useState({ plafond: '', duree: '', taux: '', penalite: '', conditions: '' });
  const [envoi, setEnvoi] = useState(false);

  const chargerEntete = useCallback(async () => {
    const [b, p] = await Promise.all([
      api<TableauBord>('/prets/tableau-bord'),
      api<{ parametres: Parametres }>('/prets/parametres'),
    ]);
    setTb(b);
    setParams(p.parametres);
    setPf({
      plafond: p.parametres.plafond_pret_fcfa,
      duree: String(p.parametres.duree_max_pret_mois),
      taux: String(Number(p.parametres.taux_interet_pret) * 100),
      penalite: String(Number(p.parametres.taux_penalite_retard) * 100),
      conditions: p.parametres.conditions_pret ?? '',
    });
  }, []);

  const chargerListe = useCallback(async () => {
    setChargement(true);
    try {
      const p = new URLSearchParams();
      if (filtre) p.set('filtre', filtre);
      if (recherche.trim()) p.set('recherche', recherche.trim());
      const r = await api<{ elements: Situation[] }>(`/prets/situations?${p.toString()}`);
      setSituations(r.elements);
    } finally {
      setChargement(false);
    }
  }, [filtre, recherche]);

  useEffect(() => {
    void chargerEntete();
  }, [chargerEntete]);
  useEffect(() => {
    const t = setTimeout(() => void chargerListe(), recherche ? 300 : 0);
    return () => clearTimeout(t);
  }, [chargerListe, recherche]);

  async function soumettreDemande(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await api<{ message: string }>('/prets', {
        method: 'POST',
        body: JSON.stringify({ actionnaireId: membre!.id, montantDemandeFcfa: Number(montant), objet: objet.trim() || null }),
      });
      setSucces(r.message);
      setMembre(null);
      setMontant('');
      setObjet('');
      setFormDemande(false);
      await Promise.all([chargerEntete(), chargerListe()]);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  async function enregistrerParams(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      await api('/prets/parametres', {
        method: 'POST',
        body: JSON.stringify({
          plafondPretFcfa: Number(pf.plafond) || 0,
          dureeMaxPretMois: Number(pf.duree) || 12,
          tauxInteretPret: (Number(pf.taux) || 0) / 100,
          tauxPenaliteRetard: (Number(pf.penalite) || 0) / 100,
          conditionsPret: pf.conditions.trim() || null,
        }),
      });
      setSucces('Paramètres enregistrés.');
      setFormParam(false);
      await chargerEntete();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Prêts</h1>
          <p className="mt-1 text-sm text-slate-500">Demandes, octrois et remboursements des prêts aux membres.</p>
        </div>
        <div className="flex gap-2">
          {peutGerer && (
            <button
              onClick={() => {
                setFormDemande((v) => !v);
                setFormParam(false);
              }}
              className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700"
            >
              {formDemande ? 'Fermer' : 'Nouvelle demande'}
            </button>
          )}
          {peutDecider && (
            <button
              onClick={() => {
                setFormParam((v) => !v);
                setFormDemande(false);
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Paramètres
            </button>
          )}
        </div>
      </div>

      {succes && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{succes}</p>}
      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {peutDecider && params && Number(params.plafond_pret_fcfa) === 0 && !formParam && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Aucun plafond de prêt n’est fixé. Cliquez sur <strong>« Paramètres »</strong> pour définir plafond,
          taux d’intérêt et pénalités.
        </p>
      )}

      {tb && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Carte titre="Demandes" valeur={nombre(tb.demandes)} />
          <Carte titre="En cours" valeur={nombre(tb.prets_en_cours)} />
          <Carte titre="En retard" valeur={nombre(tb.prets_en_retard)} ton="rouge" />
          <Carte titre="Total accordé" valeur={fcfa(tb.total_accorde_fcfa)} />
          <Carte titre="À recouvrer" valeur={fcfa(tb.total_a_recouvrer_fcfa)} />
          <Carte titre="Échéances 30 j" valeur={nombre(tb.echeances_a_venir_30j)} />
        </div>
      )}

      {formDemande && peutGerer && (
        <form onSubmit={soumettreDemande} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <span className="text-sm font-medium text-slate-700">Membre</span>
            <div className="mt-1">
              {membre ? (
                <div className="flex items-center gap-2 rounded-lg border border-ekan-200 bg-ekan-50 px-3 py-2">
                  <span className="flex-1 text-sm font-medium text-slate-900">{nom(membre)}</span>
                  <button type="button" onClick={() => setMembre(null)} className="text-sm text-slate-500 hover:text-slate-900">
                    Changer
                  </button>
                </div>
              ) : (
                <ChoixMembre onChange={setMembre} />
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Montant demandé (FCFA)</span>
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
              <span className="text-sm font-medium text-slate-700">Objet</span>
              <input
                type="text"
                value={objet}
                onChange={(e) => setObjet(e.target.value)}
                placeholder="Motif de la demande"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={envoi || !membre || !(Number(montant) > 0)}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Enregistrer la demande'}
          </button>
        </form>
      )}

      {formParam && peutDecider && (
        <form onSubmit={enregistrerParams} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-700">Paramètres des prêts</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Plafond (FCFA)</span>
              <input type="number" min={0} value={pf.plafond} onChange={(e) => setPf({ ...pf, plafond: e.target.value })}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Durée max (mois)</span>
              <input type="number" min={1} value={pf.duree} onChange={(e) => setPf({ ...pf, duree: e.target.value })}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Taux d’intérêt (%)</span>
              <input type="number" min={0} step="0.01" value={pf.taux} onChange={(e) => setPf({ ...pf, taux: e.target.value })}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Pénalité retard (%/mois)</span>
              <input type="number" min={0} step="0.01" value={pf.penalite} onChange={(e) => setPf({ ...pf, penalite: e.target.value })}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" />
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Conditions d’accès</span>
            <textarea value={pf.conditions} onChange={(e) => setPf({ ...pf, conditions: e.target.value })} rows={2}
              placeholder="Conditions d’éligibilité au prêt…"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500" />
          </label>
          <p className="text-xs text-slate-500">
            Le taux d’intérêt est forfaitaire sur le capital (intérêt = capital × taux). La pénalité s’applique
            au montant échu impayé, par mois de retard. Ces valeurs sont figées sur chaque prêt à son accord.
          </p>
          <button type="submit" disabled={envoi}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50">
            {envoi ? 'Enregistrement…' : 'Enregistrer les paramètres'}
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {FILTRES.map((f) => (
            <button key={f.valeur} onClick={() => setFiltre(f.valeur)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                filtre === f.valeur ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'
              }`}>
              {f.libelle}
            </button>
          ))}
        </div>
        <button
          onClick={() => {
            const p = new URLSearchParams();
            if (filtre) p.set('filtre', filtre);
            if (recherche.trim()) p.set('recherche', recherche.trim());
            void telechargerPdf(`/prets/situations/export?${p.toString()}`, 'prets.csv').catch(() =>
              setErreur('Export impossible.'),
            );
          }}
          className="ml-auto shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          Exporter (Excel)
        </button>
        <input type="search" value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher…"
          className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100" />
      </div>

      {chargement ? (
        <p className="text-sm text-slate-500">Chargement…</p>
      ) : situations.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucun prêt pour ce filtre.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Prêt</th>
                <th className="px-4 py-3 font-medium">Membre</th>
                <th className="px-4 py-3 text-right font-medium">Accordé</th>
                <th className="px-4 py-3 text-right font-medium">Solde</th>
                <th className="px-4 py-3 font-medium">Prochaine éch.</th>
                <th className="px-4 py-3 font-medium">État</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {situations.map((s) => {
                const e = ETAT[s.etat] ?? { l: s.etat, c: 'bg-slate-100 text-slate-600 ring-slate-200' };
                return (
                  <tr key={s.pret_id} className="transition hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link href={`/prets/${s.pret_id}`} className="tabulaire font-medium text-ekan-700 hover:underline">
                        {s.numero}
                      </Link>
                      {s.objet && <p className="text-xs text-slate-400">{s.objet}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-slate-900">{nom(s)}</span>
                      <span className="tabulaire block text-xs text-slate-500">{s.matricule}</span>
                    </td>
                    <td className="tabulaire px-4 py-3 text-right text-slate-700">
                      {s.montant_accorde_fcfa ? fcfa(s.montant_accorde_fcfa) : fcfa(s.montant_demande_fcfa)}
                    </td>
                    <td className="tabulaire px-4 py-3 text-right font-medium text-slate-900">
                      {s.etat === 'decaisse' || s.etat === 'en_cours' || s.etat === 'en_retard' || s.etat === 'solde'
                        ? fcfa(s.solde_fcfa)
                        : '—'}
                    </td>
                    <td className="tabulaire px-4 py-3 text-slate-500">
                      {s.prochaine_echeance ? dateFr(s.prochaine_echeance) : '—'}
                      {s.echeances_en_retard > 0 && (
                        <span className="ml-1 text-xs text-red-600">({s.echeances_en_retard} en retard)</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${e.c}`}>{e.l}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
