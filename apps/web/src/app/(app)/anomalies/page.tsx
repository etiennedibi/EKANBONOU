'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, nombre, dateFr, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Anomalie {
  id: number;
  type_anomalie: string;
  gravite: 'bloquant' | 'avertissement' | 'information';
  description: string;
  valeur_attendue: string | null;
  valeur_trouvee: string | null;
  ligne_source: number | null;
  resolue: boolean;
  resolution: string | null;
  resolue_at: string | null;
  actionnaire_id: string | null;
  actionnaire_numero: string | null;
  nom: string | null;
  prenoms: string | null;
  actions: number;
}

const LIBELLE_TYPE: Record<string, string> = {
  montant_incoherent: 'Montant incohérent',
  actions_manquantes: 'Actions non renseignées',
  doublon_identite: 'Doublon d’identité',
  format_invalide: 'Format invalide',
  donnee_manquante: 'Donnée manquante',
  autre: 'Autre',
};

const STYLE_GRAVITE: Record<string, string> = {
  bloquant: 'bg-red-50 text-red-700 ring-red-200',
  avertissement: 'bg-amber-50 text-amber-700 ring-amber-200',
  information: 'bg-slate-100 text-slate-600 ring-slate-200',
};

export default function PageAnomalies() {
  const { utilisateur } = useSession();
  const peutResoudre =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const [filtre, setFiltre] = useState<'ouvertes' | 'resolues' | 'toutes'>('ouvertes');
  const [elements, setElements] = useState<Anomalie[]>([]);
  const [chargement, setChargement] = useState(true);
  const [ouverte, setOuverte] = useState<number | null>(null);
  const [resolution, setResolution] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    setChargement(true);
    const p = new URLSearchParams();
    if (filtre === 'ouvertes') p.set('resolue', 'false');
    if (filtre === 'resolues') p.set('resolue', 'true');
    try {
      const r = await api<{ elements: Anomalie[] }>(`/anomalies?${p}`);
      setElements(r.elements);
    } finally {
      setChargement(false);
    }
  }, [filtre]);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function resoudre(id: number) {
    setErreur(null);
    setEnvoi(true);
    try {
      await api(`/anomalies/${id}/resoudre`, {
        method: 'POST',
        body: JSON.stringify({ resolution }),
      });
      setOuverte(null);
      setResolution('');
      await charger();
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Enregistrement impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  const bloquantes = elements.filter((a) => !a.resolue && a.gravite === 'bloquant').length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Anomalies du registre</h1>
        <p className="mt-1 text-sm text-slate-500">
          Relevées lors de la reprise du registre initial. Aucune donnée n’a été corrigée
          automatiquement : chaque anomalie doit être tranchée explicitement.
        </p>
      </div>

      {bloquantes > 0 && (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
          <strong>{nombre(bloquantes)} anomalie(s) bloquante(s)</strong> — elles empêchent le
          registre de boucler avec le capital statutaire.
        </p>
      )}

      <div className="flex gap-1">
        {(['ouvertes', 'resolues', 'toutes'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFiltre(f)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium capitalize transition ${
              filtre === f ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {chargement && <p className="text-sm text-slate-500">Chargement…</p>}

      <ul className="space-y-3">
        {elements.map((a) => (
          <li
            key={a.id}
            className={`rounded-xl border bg-white p-4 ${
              a.resolue ? 'border-slate-200 opacity-75' : 'border-slate-200'
            }`}
          >
            <div className="flex flex-wrap items-start gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
                  STYLE_GRAVITE[a.gravite] ?? STYLE_GRAVITE.information
                }`}
              >
                {LIBELLE_TYPE[a.type_anomalie] ?? a.type_anomalie}
              </span>
              {a.resolue && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                  Résolue le {dateFr(a.resolue_at)}
                </span>
              )}
              {a.ligne_source && (
                <span className="tabulaire ml-auto text-xs text-slate-400">
                  ligne #{a.ligne_source}
                </span>
              )}
            </div>

            {a.actionnaire_id && (
              <p className="mt-2 text-sm">
                <Link
                  href={`/actionnaires/${a.actionnaire_id}`}
                  className="font-medium text-ekan-700 hover:underline"
                >
                  {[a.nom, a.prenoms].filter(Boolean).join(' ')}
                </Link>
                <span className="tabulaire text-slate-400">
                  {' '}
                  · {a.actionnaire_numero} · {nombre(a.actions)} action(s)
                </span>
              </p>
            )}

            <p className="mt-2 text-sm text-slate-700">{a.description}</p>

            {(a.valeur_attendue || a.valeur_trouvee) && (
              <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div>
                  <dt className="inline text-slate-500">Attendu : </dt>
                  <dd className="tabulaire inline font-medium text-slate-900">
                    {a.valeur_attendue ?? '—'}
                  </dd>
                </div>
                <div>
                  <dt className="inline text-slate-500">Trouvé : </dt>
                  <dd className="tabulaire inline font-medium text-red-700">
                    {a.valeur_trouvee ?? '—'}
                  </dd>
                </div>
              </dl>
            )}

            {a.resolue ? (
              a.resolution && (
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  <span className="font-medium">Décision : </span>
                  {a.resolution}
                </p>
              )
            ) : peutResoudre ? (
              ouverte === a.id ? (
                <div className="mt-3 space-y-2">
                  <textarea
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    rows={3}
                    placeholder="Décision prise et sa justification (consignée au journal d’audit)…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
                  />
                  {erreur && <p className="text-sm text-red-700">{erreur}</p>}
                  <div className="flex gap-2">
                    <button
                      onClick={() => void resoudre(a.id)}
                      disabled={envoi || resolution.trim().length < 10}
                      className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
                    >
                      {envoi ? 'Enregistrement…' : 'Enregistrer la décision'}
                    </button>
                    <button
                      onClick={() => {
                        setOuverte(null);
                        setResolution('');
                        setErreur(null);
                      }}
                      className="rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setOuverte(a.id);
                    setResolution('');
                    setErreur(null);
                  }}
                  className="mt-3 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  Trancher
                </button>
              )
            ) : null}
          </li>
        ))}
      </ul>

      {!chargement && elements.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
          Aucune anomalie {filtre === 'ouvertes' ? 'ouverte' : ''}.
        </p>
      )}
    </div>
  );
}
