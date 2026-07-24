'use client';

import { useEffect, useState } from 'react';
import { api, nombre, ErreurApi } from '@/lib/api';

interface Presence {
  actionnaire_id: string;
  actionnaire_numero: string;
  nom: string;
  prenoms: string | null;
  mode: string;
  voix: number;
  mandataire_nom: string | null;
  mandataire_nom_registre: string | null;
  procuration_reference: string | null;
}

interface Candidat {
  id: string;
  numero: string;
  nom: string;
  prenoms: string | null;
  actions: number;
}

const MODES = [
  { valeur: 'present', libelle: 'Présent' },
  { valeur: 'represente', libelle: 'Représenté' },
  { valeur: 'correspondance', libelle: 'Vote par correspondance' },
  { valeur: 'visioconference', libelle: 'Visioconférence' },
  { valeur: 'absent', libelle: 'Absent' },
];

const LIBELLE_MODE: Record<string, string> = Object.fromEntries(
  MODES.map((m) => [m.valeur, m.libelle]),
);

export function AssembleePresences({
  assembleeId,
  presences,
  modifiable,
  onChange,
}: {
  assembleeId: string;
  presences: Presence[];
  modifiable: boolean;
  onChange: () => void;
}) {
  const [q, setQ] = useState('');
  const [resultats, setResultats] = useState<Candidat[]>([]);
  const [choisi, setChoisi] = useState<Candidat | null>(null);
  const [mode, setMode] = useState('present');
  const [mandataire, setMandataire] = useState<Candidat | null>(null);
  const [qMandataire, setQMandataire] = useState('');
  const [resMandataire, setResMandataire] = useState<Candidat[]>([]);
  const [procuration, setProcuration] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return setResultats([]);
    const t = setTimeout(() => {
      api<{ elements: Candidat[] }>(`/actionnaires?recherche=${encodeURIComponent(q)}&taille=8`)
        .then((r) => setResultats(r.elements))
        .catch(() => setResultats([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (qMandataire.trim().length < 2) return setResMandataire([]);
    const t = setTimeout(() => {
      api<{ elements: Candidat[] }>(
        `/actionnaires?recherche=${encodeURIComponent(qMandataire)}&taille=8`,
      )
        .then((r) => setResMandataire(r.elements))
        .catch(() => setResMandataire([]));
    }, 300);
    return () => clearTimeout(t);
  }, [qMandataire]);

  async function emarger(e: React.FormEvent) {
    e.preventDefault();
    if (!choisi) return;
    setErreur(null);
    setEnvoi(true);
    try {
      await api(`/assemblees/${assembleeId}/presences`, {
        method: 'POST',
        body: JSON.stringify({
          actionnaireId: choisi.id,
          mode,
          mandataireId: mode === 'represente' ? mandataire?.id : null,
          procurationReference: mode === 'represente' ? procuration || null : null,
        }),
      });
      setChoisi(null);
      setQ('');
      setMandataire(null);
      setQMandataire('');
      setProcuration('');
      onChange();
    } catch (err) {
      setErreur(
        err instanceof ErreurApi
          ? typeof err.details === 'string'
            ? err.details
            : err.message
          : 'Émargement impossible.',
      );
    } finally {
      setEnvoi(false);
    }
  }

  const presents = presences.filter((p) => p.mode !== 'absent');
  const totalVoix = presents.reduce((s, p) => s + Number(p.voix), 0);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Feuille de présence</h2>
        <span className="tabulaire text-sm text-slate-500">
          {nombre(presents.length)} actionnaire(s) · {nombre(totalVoix)} voix
        </span>
      </div>

      {modifiable && (
        <form onSubmit={emarger} className="mt-3 space-y-3 rounded-lg border border-dashed border-slate-300 p-3">
          {choisi ? (
            <div className="flex items-center gap-2 rounded-lg bg-ekan-50 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-900">
                  {choisi.nom} {choisi.prenoms}
                </p>
                <p className="tabulaire text-xs text-slate-500">
                  {choisi.numero} · {nombre(choisi.actions)} action(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setChoisi(null);
                  setQ('');
                }}
                className="text-sm text-slate-500 hover:text-slate-900"
              >
                Changer
              </button>
            </div>
          ) : (
            <div>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Rechercher l’actionnaire à émarger…"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              />
              {resultats.length > 0 && (
                <ul className="mt-1 max-h-44 overflow-y-auto rounded-lg border border-slate-200">
                  {resultats.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setChoisi(c);
                          setResultats([]);
                        }}
                        className="w-full px-3 py-2 text-left text-sm transition hover:bg-slate-50"
                      >
                        {c.nom} {c.prenoms}
                        <span className="tabulaire block text-xs text-slate-500">
                          {c.numero} · {nombre(c.actions)} action(s)
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {MODES.map((m) => (
              <button
                key={m.valeur}
                type="button"
                onClick={() => setMode(m.valeur)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  mode === m.valeur ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {m.libelle}
              </button>
            ))}
          </div>

          {mode === 'represente' && (
            <div className="space-y-2">
              {mandataire ? (
                <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  <span className="flex-1">
                    Mandataire : <strong>{mandataire.nom} {mandataire.prenoms}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setMandataire(null)}
                    className="text-slate-500 hover:text-slate-900"
                  >
                    Changer
                  </button>
                </div>
              ) : (
                <div>
                  <input
                    type="search"
                    value={qMandataire}
                    onChange={(e) => setQMandataire(e.target.value)}
                    placeholder="Rechercher le mandataire…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
                  />
                  {resMandataire.length > 0 && (
                    <ul className="mt-1 max-h-36 overflow-y-auto rounded-lg border border-slate-200">
                      {resMandataire.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setMandataire(c);
                              setResMandataire([]);
                            }}
                            className="w-full px-3 py-1.5 text-left text-sm transition hover:bg-slate-50"
                          >
                            {c.nom} {c.prenoms}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1 text-xs text-slate-400">
                    Les statuts ne posent aucune limite au cumul de procurations (art. 29.3.2).
                  </p>
                </div>
              )}
              <input
                type="text"
                value={procuration}
                onChange={(e) => setProcuration(e.target.value)}
                placeholder="Référence du pouvoir (date, mention « Bon pour pouvoir »)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              />
            </div>
          )}

          {erreur && <p className="text-sm text-red-700">{erreur}</p>}

          <button
            type="submit"
            disabled={envoi || !choisi || (mode === 'represente' && !mandataire)}
            className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Émarger'}
          </button>
        </form>
      )}

      {presences.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Aucun émargement.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3 font-medium">Actionnaire</th>
                <th className="py-2 pr-3 font-medium">Qualité</th>
                <th className="py-2 text-right font-medium">Voix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {presences.map((p) => (
                <tr key={p.actionnaire_id} className={p.mode === 'absent' ? 'opacity-50' : ''}>
                  <td className="py-2 pr-3">
                    <p className="font-medium text-slate-900">
                      {p.nom} {p.prenoms}
                    </p>
                    <p className="tabulaire text-xs text-slate-400">{p.actionnaire_numero}</p>
                  </td>
                  <td className="py-2 pr-3 text-slate-600">
                    {LIBELLE_MODE[p.mode] ?? p.mode}
                    {p.mode === 'represente' && (
                      <span className="block text-xs text-slate-400">
                        par {p.mandataire_nom_registre ?? p.mandataire_nom}
                        {p.procuration_reference && ` · ${p.procuration_reference}`}
                      </span>
                    )}
                  </td>
                  <td className="tabulaire py-2 text-right font-medium text-slate-900">
                    {p.mode === 'absent' ? '—' : nombre(p.voix)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
