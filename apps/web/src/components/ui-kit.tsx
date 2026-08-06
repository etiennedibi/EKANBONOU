'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * Briques d'interface communes, alignées sur les maquettes : tuiles de
 * statistiques à pastille d'icône, cartes blanches arrondies, en-tête de page
 * avec fil d'Ariane. Réutilisées d'un écran à l'autre pour une identité unique.
 */

type Ton = 'ekan' | 'sky' | 'amber' | 'red' | 'emerald' | 'violet';

const TONS: Record<Ton, { chip: string; valeur: string }> = {
  ekan: { chip: 'bg-ekan-50 text-ekan-600', valeur: 'text-slate-900' },
  sky: { chip: 'bg-sky-50 text-sky-600', valeur: 'text-slate-900' },
  amber: { chip: 'bg-amber-50 text-amber-600', valeur: 'text-slate-900' },
  red: { chip: 'bg-red-50 text-red-600', valeur: 'text-slate-900' },
  emerald: { chip: 'bg-emerald-50 text-emerald-600', valeur: 'text-slate-900' },
  violet: { chip: 'bg-violet-50 text-violet-600', valeur: 'text-slate-900' },
};

/** Carte blanche arrondie à ombre douce — conteneur de base. */
export function Carte({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl border border-slate-100 bg-white shadow-sm ${className}`}>
      {children}
    </div>
  );
}

/** En-tête de section d'une carte : titre + lien « voir tout » optionnel. */
export function EnteteCarte({
  titre,
  lien,
  libelleLien = 'Voir le détail',
  extra,
}: {
  titre: string;
  lien?: string;
  libelleLien?: string;
  extra?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-5 pt-5">
      <h2 className="text-sm font-semibold text-slate-900">{titre}</h2>
      {extra}
      {lien && (
        <Link href={lien} className="text-xs font-medium text-ekan-700 hover:underline">
          {libelleLien}
        </Link>
      )}
    </div>
  );
}

/** Tuile de statistique : titre, sous-titre, pastille d'icône, grand chiffre. */
export function TuileStat({
  titre,
  sousTitre,
  valeur,
  icone,
  ton = 'ekan',
}: {
  titre: string;
  sousTitre?: string;
  valeur: string;
  icone: ReactNode;
  ton?: Ton;
}) {
  const t = TONS[ton];
  return (
    <Carte className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-700">{titre}</p>
          {sousTitre && <p className="truncate text-xs text-slate-400">{sousTitre}</p>}
        </div>
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${t.chip}`}>
          {icone}
        </span>
      </div>
      <p className={`tabulaire mt-3 text-2xl font-bold ${t.valeur}`}>{valeur}</p>
    </Carte>
  );
}

/** En-tête de page : titre, fil d'Ariane et actions à droite. */
export function EntetePage({
  titre,
  fil,
  actions,
}: {
  titre: string;
  fil?: string[];
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{titre}</h1>
        {fil && fil.length > 0 && (
          <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-400">
            {fil.map((f, i) => (
              <span key={i} className={i === fil.length - 1 ? 'font-medium text-slate-600' : ''}>
                {i > 0 && <span className="mr-1.5 text-slate-300">›</span>}
                {f}
              </span>
            ))}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Pastille de statut : point coloré + libellé, façon maquettes. */
type TonPastille = 'emerald' | 'amber' | 'red' | 'sky' | 'slate' | 'ekan' | 'violet';

const PASTILLES: Record<TonPastille, { bg: string; texte: string; point: string }> = {
  emerald: { bg: 'bg-emerald-50', texte: 'text-emerald-700', point: 'bg-emerald-500' },
  amber: { bg: 'bg-amber-50', texte: 'text-amber-700', point: 'bg-amber-500' },
  red: { bg: 'bg-red-50', texte: 'text-red-700', point: 'bg-red-500' },
  sky: { bg: 'bg-sky-50', texte: 'text-sky-700', point: 'bg-sky-500' },
  slate: { bg: 'bg-slate-100', texte: 'text-slate-600', point: 'bg-slate-400' },
  ekan: { bg: 'bg-ekan-50', texte: 'text-ekan-700', point: 'bg-ekan-500' },
  violet: { bg: 'bg-violet-50', texte: 'text-violet-700', point: 'bg-violet-500' },
};

export function Pastille({ ton, children }: { ton: TonPastille; children: ReactNode }) {
  const p = PASTILLES[ton];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${p.bg} ${p.texte}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${p.point}`} />
      {children}
    </span>
  );
}

/**
 * Anneau de progression (donut) en SVG pur, sans dépendance externe.
 * `valeur` est un pourcentage 0–100. Affiche un libellé au centre.
 */
export function Donut({
  valeur,
  libelle,
  sousLibelle,
  taille = 168,
}: {
  valeur: number;
  libelle: string;
  sousLibelle?: string;
  taille?: number;
}) {
  const r = (taille - 20) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, valeur));
  const rempli = (pct / 100) * c;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: taille, height: taille }}>
      <svg width={taille} height={taille} className="-rotate-90">
        <circle cx={taille / 2} cy={taille / 2} r={r} fill="none" stroke="currentColor" strokeWidth={12} className="text-slate-100" />
        <circle
          cx={taille / 2}
          cy={taille / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={12}
          strokeLinecap="round"
          strokeDasharray={`${rempli} ${c - rempli}`}
          className="text-ekan-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="tabulaire text-2xl font-bold text-slate-900">{libelle}</span>
        {sousLibelle && <span className="mt-0.5 text-xs text-slate-400">{sousLibelle}</span>}
      </div>
    </div>
  );
}

/** Icônes fines pour les tuiles (24×24, stroke currentColor). */
export const IconeUI = {
  membres: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 6.5a3 3 0 0 1 0 5.8M18 20a5 5 0 0 0-3-4.6" />
    </svg>
  ),
  argent: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v9M9.7 10h3a1.6 1.6 0 0 1 0 3.2h-2a1.6 1.6 0 0 0 0 3.2h3" />
    </svg>
  ),
  caisse: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.3" />
    </svg>
  ),
  alerte: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ),
  pret: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <rect x="3" y="7" width="18" height="10" rx="2" />
      <path d="M3 10h18M8 14h4" />
    </svg>
  ),
  coeur: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d="M12 20s-7-4.3-9-8.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 4.8C19 15.7 12 20 12 20Z" />
    </svg>
  ),
  actions: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d="M4 19V5M4 19h16M8 15l3-4 3 2 4-6" />
    </svg>
  ),
  check: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  ),
};
