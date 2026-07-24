'use client';

import { useState } from 'react';
import { api, nombre, pourcentage, ErreurApi } from '@/lib/api';

interface Resolution {
  id: string;
  numero_ordre: number;
  intitule: string;
  texte: string | null;
  type_majorite: string;
  voix_pour: number | null;
  voix_contre: number | null;
  voix_abstention: number | null;
  voix_exprimees: number | null;
  adoptee: boolean | null;
  cloture_at: string | null;
}

interface Votant {
  actionnaire_id: string;
  actionnaire_numero: string;
  nom: string;
  prenoms: string | null;
  mode: string;
  voix: number;
}

const LIBELLE_MAJORITE: Record<string, string> = {
  simple: 'Majorité des voix exprimées',
  deux_tiers: 'Deux tiers des voix exprimées',
  unanimite: 'Unanimité des membres présents ou représentés',
};

const SENS = [
  { valeur: 'pour', libelle: 'Pour', classe: 'bg-emerald-600 hover:bg-emerald-700' },
  { valeur: 'contre', libelle: 'Contre', classe: 'bg-red-600 hover:bg-red-700' },
  { valeur: 'abstention', libelle: 'Abstention', classe: 'bg-slate-500 hover:bg-slate-600' },
] as const;

export function AssembleeScrutin({
  resolution,
  votants,
  ouvert,
  onChange,
}: {
  resolution: Resolution;
  votants: Votant[];
  ouvert: boolean;
  onChange: () => void;
}) {
  const [deplie, setDeplie] = useState(false);
  const [votes, setVotes] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState<string | null>(null);
  const [cloture, setCloture] = useState(false);

  const close = Boolean(resolution.cloture_at);

  async function voter(actionnaireId: string, sens: string) {
    setErreur(null);
    setEnCours(actionnaireId);
    try {
      await api(`/resolutions/${resolution.id}/votes`, {
        method: 'POST',
        body: JSON.stringify({ actionnaireId, sens }),
      });
      setVotes((v) => ({ ...v, [actionnaireId]: sens }));
    } catch (e) {
      setErreur(
        e instanceof ErreurApi
          ? typeof e.details === 'string'
            ? e.details
            : e.message
          : 'Bulletin refusé.',
      );
    } finally {
      setEnCours(null);
    }
  }

  async function clore() {
    setErreur(null);
    setCloture(true);
    try {
      await api(`/resolutions/${resolution.id}/clore`, { method: 'POST' });
      onChange();
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Clôture impossible.');
    } finally {
      setCloture(false);
    }
  }

  const exprimees = Number(resolution.voix_exprimees ?? 0);
  const pour = Number(resolution.voix_pour ?? 0);
  const nbVotes = Object.keys(votes).length;

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start gap-2">
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          Résolution {resolution.numero_ordre}
        </span>
        {close && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
              resolution.adoptee
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : 'bg-red-50 text-red-700 ring-red-200'
            }`}
          >
            {resolution.adoptee ? 'Adoptée' : 'Rejetée'}
          </span>
        )}
        <span className="ml-auto text-xs text-slate-400">
          {LIBELLE_MAJORITE[resolution.type_majorite] ?? resolution.type_majorite}
        </span>
      </div>

      <p className="mt-2 font-medium text-slate-900">{resolution.intitule}</p>
      {resolution.texte && <p className="mt-1 text-sm text-slate-600">{resolution.texte}</p>}

      {close ? (
        <div className="mt-3 space-y-2">
          <div className="flex h-2 overflow-hidden rounded-full bg-slate-100">
            {exprimees > 0 && (
              <>
                <div
                  className="bg-emerald-500"
                  style={{ width: `${(pour / exprimees) * 100}%` }}
                />
                <div
                  className="bg-red-500"
                  style={{ width: `${(Number(resolution.voix_contre ?? 0) / exprimees) * 100}%` }}
                />
              </>
            )}
          </div>
          <div className="tabulaire flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span className="text-emerald-700">Pour {nombre(pour)}</span>
            <span className="text-red-700">Contre {nombre(resolution.voix_contre ?? 0)}</span>
            <span className="text-slate-500">
              Abstention {nombre(resolution.voix_abstention ?? 0)}
            </span>
            <span className="ml-auto text-slate-900">
              {nombre(exprimees)} voix exprimées
              {exprimees > 0 && ` · ${pourcentage((pour / exprimees) * 100)} pour`}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Les abstentions et bulletins blancs sont exclus des voix exprimées.
          </p>
        </div>
      ) : ouvert ? (
        <div className="mt-3">
          <button
            onClick={() => setDeplie((v) => !v)}
            className="text-sm font-medium text-ekan-700 hover:underline"
          >
            {deplie ? 'Masquer le scrutin' : `Ouvrir le scrutin (${votants.length} votants)`}
          </button>

          {deplie && (
            <div className="mt-3 space-y-2">
              {erreur && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erreur}</p>
              )}

              <ul className="divide-y divide-slate-100">
                {votants.map((v) => (
                  <li key={v.actionnaire_id} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-900">
                        {v.nom} {v.prenoms}
                      </p>
                      <p className="tabulaire text-xs text-slate-400">
                        {v.actionnaire_numero} · {nombre(v.voix)} voix
                      </p>
                    </div>
                    <div className="flex gap-1">
                      {SENS.map((s) => (
                        <button
                          key={s.valeur}
                          onClick={() => void voter(v.actionnaire_id, s.valeur)}
                          disabled={enCours === v.actionnaire_id}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                            votes[v.actionnaire_id] === s.valeur
                              ? `${s.classe} text-white`
                              : 'border border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {s.libelle}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex items-center gap-3 pt-2">
                <button
                  onClick={() => void clore()}
                  disabled={cloture || nbVotes === 0}
                  className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
                >
                  {cloture ? 'Clôture…' : 'Clore le scrutin'}
                </button>
                <p className="text-xs text-slate-500">
                  {nbVotes} bulletin(s) saisi(s). La clôture est définitive.
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-400">
          Le scrutin s’ouvrira une fois la séance déclarée ouverte.
        </p>
      )}
    </li>
  );
}
