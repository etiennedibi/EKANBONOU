'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, fcfa, dateFr, telechargerPdf } from '@/lib/api';
import { useSession } from '@/lib/session-context';

interface Paiement {
  id: string;
  numero_recu: string;
  montant_fcfa: string;
  date_paiement: string;
  statut: 'actif' | 'annule';
}

interface Situation {
  total_du_fcfa: string;
  total_paye_fcfa: string;
  solde_fcfa: string;
  etat: 'a_jour' | 'en_retard' | 'en_avance';
  paiements: Paiement[];
}

const ETAT_STYLE: Record<Situation['etat'], string> = {
  a_jour: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  en_retard: 'bg-red-50 text-red-700 ring-red-200',
  en_avance: 'bg-sky-50 text-sky-700 ring-sky-200',
};
const ETAT_LIBELLE: Record<Situation['etat'], string> = {
  a_jour: 'à jour',
  en_retard: 'en retard',
  en_avance: 'en avance',
};

/**
 * Situation de cotisation, affichée sur la fiche d'un membre.
 * L'API restreint déjà l'accès : un membre ne voit que la sienne.
 */
export function CotisationMembre({ actionnaireId }: { actionnaireId: string }) {
  const { utilisateur } = useSession();
  const [s, setS] = useState<Situation | null>(null);
  const [absente, setAbsente] = useState(false);

  useEffect(() => {
    api<{ situation: Situation }>(`/cotisations/membre/${actionnaireId}`)
      .then((r) => setS(r.situation))
      .catch(() => setAbsente(true));
  }, [actionnaireId]);

  if (absente || !s) return null;

  const solde = Number(s.solde_fcfa);
  const gereCotisations =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'tresorier';
  const paiementsActifs = s.paiements.filter((p) => p.statut === 'actif').slice(0, 3);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">Cotisation</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${ETAT_STYLE[s.etat]}`}>
          {ETAT_LIBELLE[s.etat]}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-3">
        <div>
          <p className="text-xs text-slate-500">Dû à ce jour</p>
          <p className="tabulaire mt-0.5 text-sm font-semibold text-slate-900">{fcfa(s.total_du_fcfa)}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Payé</p>
          <p className="tabulaire mt-0.5 text-sm font-semibold text-slate-900">{fcfa(s.total_paye_fcfa)}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">{solde < 0 ? 'Arriéré' : solde > 0 ? 'Avance' : 'Solde'}</p>
          <p
            className={`tabulaire mt-0.5 text-sm font-semibold ${
              solde < 0 ? 'text-red-600' : solde > 0 ? 'text-sky-600' : 'text-emerald-600'
            }`}
          >
            {fcfa(s.solde_fcfa)}
          </p>
        </div>
      </div>

      {paiementsActifs.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3">
          {paiementsActifs.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 text-xs text-slate-500">
              <span className="min-w-0 truncate">
                {dateFr(p.date_paiement)} · <span className="tabulaire">{p.numero_recu}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="tabulaire text-slate-700">{fcfa(p.montant_fcfa)}</span>
                <button
                  onClick={() =>
                    void telechargerPdf(`/documents/recu/${p.id}`, `recu-${p.numero_recu}.pdf`).catch(() => {})
                  }
                  className="font-medium text-ekan-700 hover:underline"
                >
                  Reçu
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {gereCotisations && (
        <Link
          href={`/cotisations/${actionnaireId}`}
          className="mt-3 inline-block text-sm font-medium text-ekan-700 hover:underline"
        >
          Gérer la cotisation →
        </Link>
      )}
    </section>
  );
}
