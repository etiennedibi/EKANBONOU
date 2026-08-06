'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, fcfa, nombre, dateFr, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Operation {
  id: string;
  numero: string;
  type_operation: string;
  statut: 'soumise' | 'validee' | 'rejetee' | 'annulee';
  quantite: number;
  prix_unitaire_fcfa: string | null;
  montant_total_fcfa: string | null;
  date_effet: string;
  reference_document: string | null;
  motif_rejet: string | null;
  soumis_at: string;
  actionnaire_numero: string;
  actionnaire_nom: string;
  actionnaire_prenoms: string | null;
  actionnaire_actions: number;
  contrepartie_numero: string | null;
  contrepartie_nom: string | null;
  contrepartie_prenoms: string | null;
  contrepartie_actions: number;
  soumis_par_nom: string;
  valide_par_nom: string | null;
  mouvement_numero: string | null;
}

interface Candidat {
  id: string;
  numero: string;
  nom: string;
  prenoms: string | null;
  actions: number;
}

const TYPES = [
  { valeur: 'cession', libelle: 'Cession', cedant: true },
  { valeur: 'transfert', libelle: 'Transfert', cedant: true },
  { valeur: 'donation', libelle: 'Donation', cedant: true },
  { valeur: 'succession', libelle: 'Succession', cedant: true },
  { valeur: 'souscription', libelle: 'Souscription (émission)', cedant: false },
  { valeur: 'annulation', libelle: 'Annulation (réduction de capital)', cedant: false },
] as const;

const STYLE_STATUT: Record<string, string> = {
  soumise: 'bg-amber-50 text-amber-700 ring-amber-200',
  validee: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rejetee: 'bg-red-50 text-red-700 ring-red-200',
  annulee: 'bg-slate-100 text-slate-600 ring-slate-200',
};

/** Sélecteur d'actionnaire avec recherche différée. */
function ChoixActionnaire({
  libelle,
  valeur,
  onChange,
  aide,
}: {
  libelle: string;
  valeur: Candidat | null;
  onChange: (c: Candidat | null) => void;
  aide?: string;
}) {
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
      <div>
        <span className="text-sm font-medium text-slate-700">{libelle}</span>
        <div className="mt-1 flex items-center gap-2 rounded-lg border border-ekan-200 bg-ekan-50 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900">
              {valeur.nom} {valeur.prenoms}
            </p>
            <p className="tabulaire text-xs text-slate-500">
              {valeur.numero} · {nombre(valeur.actions)} action(s)
            </p>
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
      </div>
    );
  }

  return (
    <div>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">{libelle}</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Nom, prénoms ou numéro…"
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
        />
      </label>
      {aide && <p className="mt-1 text-xs text-slate-400">{aide}</p>}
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
                <span className="text-sm text-slate-900">
                  {c.nom} {c.prenoms}
                </span>
                <span className="tabulaire block text-xs text-slate-500">
                  {c.numero} · {nombre(c.actions)} action(s)
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PageOperations() {
  const { utilisateur } = useSession();
  const peutSaisir =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';
  const peutDecider =
    peutSaisir ||
    utilisateur?.role === 'pdg' ||
    utilisateur?.role === 'direction_financiere';

  const [operations, setOperations] = useState<Operation[]>([]);
  const [chargement, setChargement] = useState(true);
  const [formulaireOuvert, setFormulaireOuvert] = useState(false);

  const [type, setType] = useState<string>('cession');
  const [beneficiaire, setBeneficiaire] = useState<Candidat | null>(null);
  const [cedant, setCedant] = useState<Candidat | null>(null);
  const [quantite, setQuantite] = useState('');
  const [prix, setPrix] = useState('');
  const [dateEffet, setDateEffet] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [motifRejet, setMotifRejet] = useState<Record<string, string>>({});

  const typeInfo = TYPES.find((t) => t.valeur === type);
  const cedantRequis = typeInfo?.cedant ?? false;

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const r = await api<{ elements: Operation[] }>('/operations');
      setOperations(r.elements);
    } finally {
      setChargement(false);
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  function reinitialiser() {
    setBeneficiaire(null);
    setCedant(null);
    setQuantite('');
    setPrix('');
    setReference('');
    setErreur(null);
  }

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await api('/operations', {
        method: 'POST',
        body: JSON.stringify({
          typeOperation: type,
          actionnaireId: beneficiaire!.id,
          contrepartieId: cedantRequis ? cedant!.id : null,
          quantite: Number(quantite),
          prixUnitaireFcfa: prix ? Number(prix) : null,
          dateOperation: dateEffet,
          dateEffet,
          referenceDocument: reference || null,
        }),
      });
      reinitialiser();
      setFormulaireOuvert(false);
      await charger();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Soumission impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  async function decider(id: string, action: 'valider' | 'rejeter') {
    setErreur(null);
    try {
      await api(`/operations/${id}/${action}`, {
        method: 'POST',
        body: action === 'rejeter' ? JSON.stringify({ motif: motifRejet[id] ?? '' }) : undefined,
      });
      setMotifRejet((m) => ({ ...m, [id]: '' }));
      await charger();
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Opération impossible.');
    }
  }

  const soldeSuffisant =
    !cedantRequis || !cedant || !quantite || Number(quantite) <= cedant.actions;

  const formulaireValide =
    !!beneficiaire &&
    (!cedantRequis || !!cedant) &&
    Number(quantite) > 0 &&
    Number.isInteger(Number(quantite)) &&
    soldeSuffisant;

  const enAttente = operations.filter((o) => o.statut === 'soumise');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Mouvements de titres</h1>
          <p className="mt-1 text-sm text-slate-500">
            Toute écriture au registre est saisie par une personne, puis validée par une autre.
          </p>
        </div>
        {peutSaisir && (
          <button
            onClick={() => setFormulaireOuvert((v) => !v)}
            className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700"
          >
            {formulaireOuvert ? 'Fermer' : 'Nouvelle opération'}
          </button>
        )}
      </div>

      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {formulaireOuvert && peutSaisir && (
        <form onSubmit={soumettre} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Nature de l’opération</span>
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setCedant(null);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
            >
              {TYPES.map((t) => (
                <option key={t.valeur} value={t.valeur}>
                  {t.libelle}
                </option>
              ))}
            </select>
          </label>

          {cedantRequis && (
            <ChoixActionnaire
              libelle="Cédant"
              valeur={cedant}
              onChange={setCedant}
              aide="Actionnaire dont les titres sortent."
            />
          )}

          <ChoixActionnaire
            libelle={cedantRequis ? 'Bénéficiaire' : 'Actionnaire concerné'}
            valeur={beneficiaire}
            onChange={setBeneficiaire}
          />

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Nombre d’actions</span>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={quantite}
                onChange={(e) => setQuantite(e.target.value)}
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
              {!soldeSuffisant && cedant && (
                <span className="mt-1 block text-xs text-red-600">
                  Le cédant ne détient que {nombre(cedant.actions)} action(s).
                </span>
              )}
            </label>

            <label className="block">
              <span className="text-sm font-medium text-slate-700">Prix unitaire (FCFA)</span>
              <input
                type="number"
                min={0}
                step={1}
                value={prix}
                onChange={(e) => setPrix(e.target.value)}
                placeholder="facultatif"
                className="tabulaire mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
            </label>

            <label className="block">
              <span className="text-sm font-medium text-slate-700">Date d’effet</span>
              <input
                type="date"
                required
                value={dateEffet}
                onChange={(e) => setDateEffet(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
            </label>
          </div>

          {quantite && prix && Number(quantite) > 0 && (
            <p className="tabulaire rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
              Montant total : <strong>{fcfa(Number(quantite) * Number(prix))}</strong>
            </p>
          )}

          <label className="block">
            <span className="text-sm font-medium text-slate-700">Pièce justificative</span>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Référence de l’acte de cession, du PV…"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
            />
          </label>

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={envoi || !formulaireValide}
              className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
            >
              {envoi ? 'Soumission…' : 'Soumettre pour validation'}
            </button>
            <p className="text-xs text-slate-500">
              Vous ne pourrez pas valider votre propre saisie.
            </p>
          </div>
        </form>
      )}

      {enAttente.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <strong>{nombre(enAttente.length)} opération(s) en attente</strong> de validation.
        </p>
      )}

      {chargement && <p className="text-sm text-slate-500">Chargement…</p>}

      <ul className="space-y-3">
        {operations.map((o) => {
          const decidable = o.statut === 'soumise' && peutDecider;
          return (
            <li key={o.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ${
                    STYLE_STATUT[o.statut] ?? STYLE_STATUT.annulee
                  }`}
                >
                  {o.statut}
                </span>
                <span className="text-sm font-medium capitalize text-slate-900">
                  {o.type_operation.replace('_', ' ')}
                </span>
                <span className="tabulaire ml-auto text-xs text-slate-400">{o.numero}</span>
              </div>

              <p className="mt-2 text-sm text-slate-700">
                <strong className="tabulaire">{nombre(o.quantite)}</strong> action(s)
                {o.contrepartie_nom && (
                  <>
                    {' '}
                    de <strong>{o.contrepartie_nom} {o.contrepartie_prenoms}</strong>
                  </>
                )}{' '}
                vers <strong>{o.actionnaire_nom} {o.actionnaire_prenoms}</strong>
                {o.montant_total_fcfa && Number(o.montant_total_fcfa) > 0 && (
                  <> — {fcfa(o.montant_total_fcfa)}</>
                )}
              </p>

              <p className="mt-1 text-xs text-slate-500">
                Effet au {dateFr(o.date_effet)} · saisie par {o.soumis_par_nom}
                {o.valide_par_nom && ` · tranchée par ${o.valide_par_nom}`}
                {o.mouvement_numero && ` · mouvement ${o.mouvement_numero}`}
              </p>

              {o.reference_document && (
                <p className="mt-1 text-xs text-slate-500">Pièce : {o.reference_document}</p>
              )}

              {o.motif_rejet && (
                <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                  Rejetée : {o.motif_rejet}
                </p>
              )}

              {decidable && (
                <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => void decider(o.id, 'valider')}
                      className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
                    >
                      Valider et inscrire au registre
                    </button>
                    <button
                      onClick={() => void decider(o.id, 'rejeter')}
                      disabled={(motifRejet[o.id] ?? '').trim().length < 10}
                      className="rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-40"
                    >
                      Rejeter
                    </button>
                  </div>
                  <input
                    type="text"
                    value={motifRejet[o.id] ?? ''}
                    onChange={(e) => setMotifRejet((m) => ({ ...m, [o.id]: e.target.value }))}
                    placeholder="Motif du rejet (10 caractères minimum)…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500"
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!chargement && operations.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucune opération enregistrée.
        </p>
      )}
    </div>
  );
}
