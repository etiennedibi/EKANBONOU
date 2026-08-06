'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, fcfa, nombre, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';
import { EntetePage, TuileStat, Pastille, Panneau, GrilleInfo, IconeUI } from '@/components/ui-kit';

interface Situation {
  actionnaire_id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  total_du_fcfa: string;
  total_verse_fcfa: string;
  solde_fcfa: string;
  etat: 'a_jour' | 'en_retard' | 'en_avance';
}
interface Aide {
  id: string;
  numero: string;
  type_evenement: string;
  montant_demande_fcfa: string | null;
  montant_accorde_fcfa: string | null;
  motif: string | null;
  motif_rejet: string | null;
  statut: 'demande' | 'approuve' | 'rejete' | 'verse' | 'annule';
  date_demande: string;
  date_versement: string | null;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
}
interface Operation {
  id: string;
  numero: string;
  sens: 'entree' | 'sortie';
  categorie: string;
  montant_fcfa: string;
  date_operation: string;
  libelle: string;
}
interface TableauBord {
  solde_fonds_fcfa: string;
  total_contributions_fcfa: string;
  total_aides_fcfa: string;
  membres_en_retard: number;
  aides_en_attente: number;
  beneficiaires: number;
}
interface Candidat {
  id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
}

const TYPES = [
  { v: 'maladie', l: 'Maladie' },
  { v: 'deces', l: 'Décès' },
  { v: 'sinistre', l: 'Sinistre' },
  { v: 'mariage', l: 'Mariage' },
  { v: 'naissance', l: 'Naissance' },
  { v: 'autre', l: 'Autre' },
] as const;
const TYPE_L: Record<string, string> = Object.fromEntries(TYPES.map((t) => [t.v, t.l]));
const AIDE_ETAT: Record<string, { l: string; t: 'amber' | 'sky' | 'emerald' | 'slate' }> = {
  demande: { l: 'à instruire', t: 'amber' },
  approuve: { l: 'à verser', t: 'sky' },
  verse: { l: 'versée', t: 'emerald' },
  rejete: { l: 'rejetée', t: 'slate' },
  annule: { l: 'annulée', t: 'slate' },
};
const nom = (x: { nom: string | null; prenoms: string | null; raison_sociale: string | null }): string =>
  x.raison_sociale ?? [x.nom, x.prenoms].filter(Boolean).join(' ');

function ChoixMembre({ valeur, onChange }: { valeur: Candidat | null; onChange: (c: Candidat | null) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Candidat[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setRes([]);
    const t = setTimeout(() => {
      api<{ elements: Candidat[] }>(`/actionnaires?recherche=${encodeURIComponent(q)}&taille=8`).then((r) => setRes(r.elements)).catch(() => setRes([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  if (valeur)
    return (
      <div className="flex items-center gap-2 rounded-lg border border-ekan-200 bg-ekan-50 px-3 py-2">
        <span className="flex-1 text-sm font-medium text-slate-900">{nom(valeur)}</span>
        <button type="button" onClick={() => { onChange(null); setQ(''); }} className="text-sm text-slate-500 hover:text-slate-900">Changer</button>
      </div>
    );
  return (
    <div>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Membre : nom, matricule…"
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100" />
      {res.length > 0 && (
        <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          {res.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => { onChange(c); setRes([]); }} className="w-full px-3 py-2 text-left transition hover:bg-slate-50">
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

export default function PageSolidarite() {
  const { utilisateur } = useSession();
  const role = utilisateur?.role;
  const peutEcrire = role === 'admin_systeme' || role === 'tresorier';
  const peutGererAide = peutEcrire || role === 'secretariat_general';
  const peutDeciderAide = role === 'admin_systeme' || role === 'pdg' || role === 'tresorier';

  const [onglet, setOnglet] = useState<'contributions' | 'aides' | 'fonds'>('contributions');
  const [tb, setTb] = useState<TableauBord | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const chargerTb = useCallback(async () => setTb(await api<TableauBord>('/solidarite/tableau-bord')), []);
  useEffect(() => { void chargerTb(); }, [chargerTb]);

  async function act(chemin: string, corps: unknown, apres: () => Promise<void>) {
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await api<{ message: string }>(chemin, { method: 'POST', body: JSON.stringify(corps) });
      setSucces(r.message ?? 'Fait.');
      await Promise.all([chargerTb(), apres()]);
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Opération impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="space-y-5">
      <EntetePage titre="Fonds de solidarité" fil={['Association', 'Solidarité']} />

      {succes && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{succes}</p>}
      {erreur && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{erreur}</p>}

      {tb && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <TuileStat titre="Solde du fonds" valeur={fcfa(tb.solde_fonds_fcfa)} icone={IconeUI.coeur} ton="ekan" />
          <TuileStat titre="Contributions" valeur={fcfa(tb.total_contributions_fcfa)} icone={IconeUI.argent} ton="sky" />
          <TuileStat titre="Aides versées" valeur={fcfa(tb.total_aides_fcfa)} icone={IconeUI.argent} ton="violet" />
          <TuileStat titre="En retard" valeur={nombre(tb.membres_en_retard)} icone={IconeUI.alerte} ton="red" />
          <TuileStat titre="Aides en attente" valeur={nombre(tb.aides_en_attente)} icone={IconeUI.coeur} ton="amber" />
          <TuileStat titre="Bénéficiaires" valeur={nombre(tb.beneficiaires)} icone={IconeUI.membres} ton="emerald" />
        </div>
      )}

      <div className="flex gap-1 border-b border-slate-200">
        {(['contributions', 'aides', 'fonds'] as const).map((o) => (
          <button key={o} onClick={() => setOnglet(o)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition ${
              onglet === o ? 'border-ekan-600 text-ekan-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}>
            {o === 'contributions' ? 'Contributions' : o === 'aides' ? 'Aides' : 'Journal du fonds'}
          </button>
        ))}
      </div>

      {onglet === 'contributions' && (
        <Contributions peutEcrire={peutEcrire} act={act} envoi={envoi} setErreur={setErreur} />
      )}
      {onglet === 'aides' && (
        <Aides
          peutGerer={peutGererAide}
          peutDecider={peutDeciderAide}
          peutVerser={peutEcrire}
          act={act}
          envoi={envoi}
        />
      )}
      {onglet === 'fonds' && <Fonds setErreur={setErreur} />}
    </div>
  );
}

// -------------------------------------------------------------- Contributions
function Contributions({
  peutEcrire, act, envoi, setErreur,
}: {
  peutEcrire: boolean;
  act: (c: string, b: unknown, apres: () => Promise<void>) => Promise<void>;
  envoi: boolean;
  setErreur: (m: string | null) => void;
}) {
  const [situations, setSituations] = useState<Situation[]>([]);
  const [filtre, setFiltre] = useState('');
  const [recherche, setRecherche] = useState('');
  const [bareme, setBareme] = useState<string | null>(null);
  const [formC, setFormC] = useState(false);
  const [formB, setFormB] = useState(false);
  const [membre, setMembre] = useState<Candidat | null>(null);
  const [montant, setMontant] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [nvMontant, setNvMontant] = useState('');
  const [applicableDu, setApplicableDu] = useState(() => new Date().toISOString().slice(0, 8) + '01');

  const chargerBareme = useCallback(async () => {
    const r = await api<{ elements: { montant_mensuel_fcfa: string }[] }>('/solidarite/bareme');
    setBareme(r.elements[0]?.montant_mensuel_fcfa ?? null);
  }, []);
  const charger = useCallback(async () => {
    const p = new URLSearchParams();
    if (filtre) p.set('filtre', filtre);
    if (recherche.trim()) p.set('recherche', recherche.trim());
    const r = await api<{ elements: Situation[] }>(`/solidarite/situations?${p.toString()}`);
    setSituations(r.elements);
  }, [filtre, recherche]);
  useEffect(() => { void chargerBareme(); }, [chargerBareme]);
  useEffect(() => { const t = setTimeout(() => void charger(), recherche ? 300 : 0); return () => clearTimeout(t); }, [charger, recherche]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">
          Contribution mensuelle : <strong>{bareme ? fcfa(bareme) : 'non paramétrée'}</strong>
        </p>
        {peutEcrire && (
          <div className="flex gap-2">
            <button onClick={() => { setFormC((v) => !v); setFormB(false); }}
              className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700">
              {formC ? 'Fermer' : 'Enregistrer une contribution'}
            </button>
            <button onClick={() => { setFormB((v) => !v); setFormC(false); }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50">
              Montant mensuel
            </button>
          </div>
        )}
      </div>

      {formC && peutEcrire && (
        <form onSubmit={(e) => { e.preventDefault(); void act('/solidarite/contributions', { actionnaireId: membre!.id, montantFcfa: Number(montant), dateContribution: date }, async () => { setMembre(null); setMontant(''); setFormC(false); await charger(); }); }}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div><span className="text-sm font-medium text-slate-700">Membre</span><div className="mt-1"><ChoixMembre valeur={membre} onChange={setMembre} /></div></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className="text-sm font-medium text-slate-700">Montant (FCFA)</span>
              <input type="number" min={1} required value={montant} onChange={(e) => setMontant(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" /></label>
            <label className="block"><span className="text-sm font-medium text-slate-700">Date</span>
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" /></label>
          </div>
          <button type="submit" disabled={envoi || !membre || !(Number(montant) > 0)}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50">Enregistrer</button>
        </form>
      )}

      {formB && peutEcrire && (
        <form onSubmit={(e) => { e.preventDefault(); void act('/solidarite/bareme', { montantMensuelFcfa: Number(nvMontant) || 0, applicableDu }, async () => { setFormB(false); setNvMontant(''); await chargerBareme(); await charger(); }); }}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className="text-sm font-medium text-slate-700">Montant mensuel (FCFA)</span>
              <input type="number" min={0} required value={nvMontant} onChange={(e) => setNvMontant(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" /></label>
            <label className="block"><span className="text-sm font-medium text-slate-700">Applicable à partir du</span>
              <input type="date" required value={applicableDu} onChange={(e) => setApplicableDu(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" /></label>
          </div>
          <button type="submit" disabled={envoi} className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50">Fixer le montant</button>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {[{ v: '', l: 'Tous' }, { v: 'en_retard', l: 'En retard' }, { v: 'a_jour', l: 'À jour' }, { v: 'en_avance', l: 'En avance' }].map((f) => (
            <button key={f.v} onClick={() => setFiltre(f.v)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${filtre === f.v ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'}`}>{f.l}</button>
          ))}
        </div>
        <button onClick={() => { const p = new URLSearchParams(); if (filtre) p.set('filtre', filtre); if (recherche.trim()) p.set('recherche', recherche.trim()); void telechargerPdf(`/solidarite/situations/export?${p.toString()}`, 'contributions-solidarite.csv').catch(() => setErreur('Export impossible.')); }}
          className="ml-auto rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50">Exporter (Excel)</button>
        <input type="search" value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher…"
          className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100" />
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3 font-medium">Membre</th><th className="px-4 py-3 text-right font-medium">Dû</th><th className="px-4 py-3 text-right font-medium">Versé</th><th className="px-4 py-3 text-right font-medium">Solde</th><th className="px-4 py-3 font-medium">État</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {situations.map((s) => {
              const solde = Number(s.solde_fcfa);
              const et = s.etat === 'en_retard' ? { l: 'en retard', t: 'red' as const } : s.etat === 'en_avance' ? { l: 'en avance', t: 'sky' as const } : { l: 'à jour', t: 'emerald' as const };
              return (
                <tr key={s.actionnaire_id} className="transition hover:bg-slate-50">
                  <td className="px-4 py-3"><span className="text-slate-900">{nom(s)}</span><span className="tabulaire block text-xs text-slate-500">{s.matricule}</span></td>
                  <td className="tabulaire px-4 py-3 text-right text-slate-700">{fcfa(s.total_du_fcfa)}</td>
                  <td className="tabulaire px-4 py-3 text-right text-slate-700">{fcfa(s.total_verse_fcfa)}</td>
                  <td className={`tabulaire px-4 py-3 text-right font-medium ${solde < 0 ? 'text-red-600' : solde > 0 ? 'text-sky-600' : 'text-slate-700'}`}>{fcfa(s.solde_fcfa)}</td>
                  <td className="px-4 py-3"><Pastille ton={et.t}>{et.l}</Pastille></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {situations.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">Aucun membre pour ce filtre.</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------- Aides
function Aides({
  peutGerer, peutDecider, peutVerser, act, envoi,
}: {
  peutGerer: boolean;
  peutDecider: boolean;
  peutVerser: boolean;
  act: (c: string, b: unknown, apres: () => Promise<void>) => Promise<void>;
  envoi: boolean;
}) {
  const [aides, setAides] = useState<Aide[]>([]);
  const [filtre, setFiltre] = useState('');
  const [form, setForm] = useState(false);
  const [membre, setMembre] = useState<Candidat | null>(null);
  const [type, setType] = useState('maladie');
  const [montantD, setMontantD] = useState('');
  const [motif, setMotif] = useState('');
  const [apercu, setApercu] = useState<Aide | null>(null);
  const [mAcc, setMAcc] = useState('');
  const [mRej, setMRej] = useState('');

  const charger = useCallback(async () => {
    const p = filtre ? `?filtre=${filtre}` : '';
    setAides((await api<{ elements: Aide[] }>(`/solidarite/aides${p}`)).elements);
  }, [filtre]);
  useEffect(() => { void charger(); }, [charger]);

  const ouvrir = (a: Aide) => {
    setApercu(a);
    setMAcc(a.montant_demande_fcfa ?? '');
    setMRej('');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {[{ v: '', l: 'Toutes' }, { v: 'demande', l: 'À instruire' }, { v: 'approuve', l: 'À verser' }, { v: 'verse', l: 'Versées' }, { v: 'rejete', l: 'Rejetées' }].map((f) => (
            <button key={f.v} onClick={() => setFiltre(f.v)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${filtre === f.v ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'}`}>{f.l}</button>
          ))}
        </div>
        {peutGerer && (
          <button onClick={() => setForm((v) => !v)} className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700">
            {form ? 'Fermer' : 'Nouvelle demande'}
          </button>
        )}
      </div>

      {form && peutGerer && (
        <form onSubmit={(e) => { e.preventDefault(); void act('/solidarite/aides', { actionnaireId: membre!.id, typeEvenement: type, montantDemandeFcfa: montantD ? Number(montantD) : null, motif: motif.trim() || null }, async () => { setMembre(null); setMontantD(''); setMotif(''); setForm(false); await charger(); }); }}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div><span className="text-sm font-medium text-slate-700">Membre</span><div className="mt-1"><ChoixMembre valeur={membre} onChange={setMembre} /></div></div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block"><span className="text-sm font-medium text-slate-700">Événement</span>
              <select value={type} onChange={(e) => setType(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500">
                {TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select></label>
            <label className="block"><span className="text-sm font-medium text-slate-700">Montant demandé (FCFA)</span>
              <input type="number" min={0} value={montantD} onChange={(e) => setMontantD(e.target.value)} placeholder="facultatif"
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500" /></label>
            <label className="block"><span className="text-sm font-medium text-slate-700">Motif</span>
              <input type="text" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="facultatif"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500" /></label>
          </div>
          <button type="submit" disabled={envoi || !membre} className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50">Enregistrer la demande</button>
        </form>
      )}

      <ul className="space-y-2">
        {aides.map((a) => {
          const e = AIDE_ETAT[a.statut] ?? { l: a.statut, t: 'slate' as const };
          return (
            <li key={a.id}>
              <button
                onClick={() => ouvrir(a)}
                className="w-full rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-ekan-200 hover:bg-slate-50"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Pastille ton={e.t}>{e.l}</Pastille>
                  <span className="text-sm font-medium text-slate-900">{TYPE_L[a.type_evenement] ?? a.type_evenement}</span>
                  <span className="text-sm text-slate-600">· {nom(a)}</span>
                  <span className="tabulaire text-xs text-slate-400">{a.matricule}</span>
                  <span className="tabulaire ml-auto text-xs text-slate-400">{a.numero}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Demandée le {dateFr(a.date_demande)}
                  {a.montant_demande_fcfa && ` · demandé ${fcfa(a.montant_demande_fcfa)}`}
                  {a.montant_accorde_fcfa && ` · accordé ${fcfa(a.montant_accorde_fcfa)}`}
                  {a.date_versement && ` · versée le ${dateFr(a.date_versement)}`}
                </p>
              </button>
            </li>
          );
        })}
      </ul>
      {aides.length === 0 && <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">Aucune aide pour ce filtre.</p>}

      {apercu && (
        <Panneau
          titre={`Aide — ${TYPE_L[apercu.type_evenement] ?? apercu.type_evenement}`}
          sousTitre={apercu.numero}
          onClose={() => setApercu(null)}
          pied={
            apercu.statut === 'demande' && peutDecider ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={1}
                    value={mAcc}
                    onChange={(e) => setMAcc(e.target.value)}
                    placeholder="Montant accordé"
                    className="tabulaire min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
                  />
                  <button
                    disabled={envoi || !(Number(mAcc) > 0)}
                    onClick={() =>
                      void act(`/solidarite/aides/${apercu.id}/approuver`, { montantAccordeFcfa: Number(mAcc) }, async () => {
                        setApercu(null);
                        await charger();
                      })
                    }
                    className="shrink-0 rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
                  >
                    Approuver
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={mRej}
                    onChange={(e) => setMRej(e.target.value)}
                    placeholder="Motif de rejet (5 car. min.)…"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
                  />
                  <button
                    disabled={mRej.trim().length < 5}
                    onClick={() =>
                      void act(`/solidarite/aides/${apercu.id}/rejeter`, { motif: mRej }, async () => {
                        setApercu(null);
                        await charger();
                      })
                    }
                    className="shrink-0 rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-40"
                  >
                    Rejeter
                  </button>
                </div>
              </div>
            ) : apercu.statut === 'approuve' && peutVerser ? (
              <button
                disabled={envoi}
                onClick={() =>
                  void act(
                    `/solidarite/aides/${apercu.id}/verser`,
                    { mode: 'especes', dateVersement: new Date().toISOString().slice(0, 10) },
                    async () => {
                      setApercu(null);
                      await charger();
                    },
                  )
                }
                className="w-full rounded-lg bg-ekan-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
              >
                Verser {apercu.montant_accorde_fcfa ? fcfa(apercu.montant_accorde_fcfa) : ''} depuis le fonds
              </button>
            ) : undefined
          }
        >
          <Pastille ton={(AIDE_ETAT[apercu.statut] ?? { t: 'slate' as const }).t}>
            {(AIDE_ETAT[apercu.statut] ?? { l: apercu.statut }).l}
          </Pastille>
          <p className="mt-3 text-lg font-semibold text-slate-900">{nom(apercu)}</p>
          <p className="tabulaire text-xs text-slate-400">{apercu.matricule}</p>

          <div className="mt-4">
            <GrilleInfo
              champs={[
                { libelle: 'Événement', valeur: TYPE_L[apercu.type_evenement] ?? apercu.type_evenement },
                { libelle: 'Montant demandé', valeur: apercu.montant_demande_fcfa ? fcfa(apercu.montant_demande_fcfa) : '—' },
                { libelle: 'Montant accordé', valeur: apercu.montant_accorde_fcfa ? fcfa(apercu.montant_accorde_fcfa) : '—' },
                { libelle: 'Demandée le', valeur: dateFr(apercu.date_demande) },
                { libelle: 'Versée le', valeur: apercu.date_versement ? dateFr(apercu.date_versement) : '—' },
              ]}
            />
          </div>

          {apercu.motif && (
            <div className="mt-4">
              <p className="text-xs text-slate-400">Motif de la demande</p>
              <p className="mt-1 text-sm text-slate-700">{apercu.motif}</p>
            </div>
          )}
          {apercu.motif_rejet && (
            <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Rejetée : {apercu.motif_rejet}
            </p>
          )}
        </Panneau>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------- Fonds
function Fonds({ setErreur }: { setErreur: (m: string | null) => void }) {
  const [ops, setOps] = useState<Operation[]>([]);
  const [sens, setSens] = useState('');
  useEffect(() => {
    const p = sens ? `?sens=${sens}` : '';
    api<{ operations: Operation[] }>(`/solidarite/fonds${p}`).then((r) => setOps(r.operations)).catch(() => setOps([]));
  }, [sens]);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1">
        {[{ v: '', l: 'Tout' }, { v: 'entree', l: 'Entrées' }, { v: 'sortie', l: 'Sorties' }].map((f) => (
          <button key={f.v} onClick={() => setSens(f.v)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${sens === f.v ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'}`}>{f.l}</button>
        ))}
        <button onClick={() => void telechargerPdf(`/solidarite/fonds/export${sens ? `?sens=${sens}` : ''}`, 'journal-fonds.csv').catch(() => setErreur('Export impossible.'))}
          className="ml-auto rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50">Exporter (Excel)</button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3 font-medium">Date</th><th className="px-4 py-3 font-medium">Libellé</th><th className="px-4 py-3 font-medium">Nature</th><th className="px-4 py-3 text-right font-medium">Montant</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {ops.map((o) => {
              const entree = o.sens === 'entree';
              return (
                <tr key={o.id} className="transition hover:bg-slate-50">
                  <td className="tabulaire px-4 py-3 text-slate-500">{dateFr(o.date_operation)}</td>
                  <td className="px-4 py-3 text-slate-700">{o.libelle}</td>
                  <td className="px-4 py-3 text-slate-500 capitalize">{o.categorie}</td>
                  <td className={`tabulaire px-4 py-3 text-right font-medium ${entree ? 'text-emerald-600' : 'text-red-600'}`}>{entree ? '+' : '−'}{fcfa(o.montant_fcfa)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {ops.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">Aucune opération.</p>}
      </div>
    </div>
  );
}
