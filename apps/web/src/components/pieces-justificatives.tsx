'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Piece {
  id: string;
  type_document: string;
  nom_fichier: string;
  type_mime: string;
  taille_octets: string;
  date_document: string | null;
  created_at: string;
  depose_par: string | null;
}

const TYPES = [
  { valeur: 'piece_identite', libelle: "Pièce d'identité" },
  { valeur: 'acte_cession', libelle: 'Acte de cession' },
  { valeur: 'proces_verbal', libelle: 'Procès-verbal' },
  { valeur: 'statuts', libelle: 'Statuts' },
  { valeur: 'rapport_annuel', libelle: 'Rapport annuel' },
  { valeur: 'autre', libelle: 'Autre' },
];

const TAILLE_MAX = 10 * 1024 * 1024;

const poids = (o: string | number): string => {
  const n = Number(o);
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
};

export function PiecesJustificatives({ actionnaireId }: { actionnaireId: string }) {
  const { utilisateur } = useSession();
  const peutDeposer =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const [pieces, setPieces] = useState<Piece[]>([]);
  const [chargement, setChargement] = useState(true);
  const [type, setType] = useState('piece_identite');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const champFichier = useRef<HTMLInputElement>(null);

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const r = await api<{ elements: Piece[] }>(`/documents/pieces/${actionnaireId}`);
      setPieces(r.elements);
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : null);
    } finally {
      setChargement(false);
    }
  }, [actionnaireId]);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function deposer(fichier: File) {
    setErreur(null);

    // Contrôle côté client pour éviter un aller-retour inutile. L'API refait
    // la vérification, y compris sur la signature binaire du fichier.
    if (fichier.size > TAILLE_MAX) {
      setErreur('Le fichier dépasse 10 Mo.');
      return;
    }

    setEnvoi(true);
    try {
      const fd = new FormData();
      fd.append('actionnaireId', actionnaireId);
      fd.append('typeDocument', type);
      fd.append('fichier', fichier);

      // FormData impose son propre Content-Type avec la frontière : ne pas le
      // fixer soi-même.
      const res = await fetch(`/api/documents/pieces`, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const corps = await res.json().catch(() => ({}));
      if (!res.ok) {
        const e = (corps as { error?: { message: string; details?: string } }).error;
        throw new Error(e?.details ?? e?.message ?? 'Dépôt impossible.');
      }
      if (champFichier.current) champFichier.current.value = '';
      await charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Dépôt impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  async function consulter(p: Piece) {
    setErreur(null);
    try {
      await telechargerPdf(`/documents/piece/${p.id}`, p.nom_fichier);
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Document indisponible.');
    }
  }

  async function archiver(p: Piece) {
    setErreur(null);
    try {
      await api(`/documents/piece/${p.id}`, { method: 'DELETE' });
      await charger();
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Archivage impossible.');
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Pièces justificatives</h2>
      <p className="mt-1 text-xs text-slate-500">
        Les fichiers sont chiffrés avant stockage. Chaque consultation est consignée au journal
        d’audit.
      </p>

      {erreur && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {peutDeposer && (
        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-dashed border-slate-300 p-3 sm:flex-row sm:items-center">
          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500"
          >
            {TYPES.map((t) => (
              <option key={t.valeur} value={t.valeur}>
                {t.libelle}
              </option>
            ))}
          </select>
          <input
            ref={champFichier}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            disabled={envoi}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void deposer(f);
            }}
            className="flex-1 text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-ekan-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-ekan-700 hover:file:bg-ekan-100"
          />
          {envoi && <span className="text-sm text-slate-500">Chiffrement et envoi…</span>}
        </div>
      )}

      {chargement ? (
        <p className="mt-3 text-sm text-slate-500">Chargement…</p>
      ) : pieces.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Aucune pièce déposée.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {pieces.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-900">{p.nom_fichier}</p>
                <p className="text-xs text-slate-500">
                  {TYPES.find((t) => t.valeur === p.type_document)?.libelle ?? p.type_document} ·{' '}
                  {poids(p.taille_octets)} · déposé le {dateFr(p.created_at)}
                  {p.depose_par && ` par ${p.depose_par}`}
                </p>
              </div>
              <button
                onClick={() => void consulter(p)}
                className="shrink-0 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Consulter
              </button>
              {peutDeposer && (
                <button
                  onClick={() => void archiver(p)}
                  className="shrink-0 rounded-lg px-2.5 py-1 text-xs text-slate-500 transition hover:bg-slate-100"
                >
                  Archiver
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
