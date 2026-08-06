'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';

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

const MOIS_COURT = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];

/**
 * Courbe d'aire en SVG pur (sans dépendance). `points` : une valeur par mois
 * (mois au format « AAAA-MM »). L'axe vertical s'adapte au maximum.
 */
export function Courbe({ points }: { points: { mois: string; valeur: number }[] }) {
  const W = 560;
  const H = 200;
  const padL = 6;
  const padR = 6;
  const padT = 14;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = points.length;
  const max = Math.max(1, ...points.map((p) => p.valeur));

  const x = (i: number) => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => padT + innerH - (v / max) * innerH;

  const coords = points.map((p, i) => [x(i), y(p.valeur)] as const);
  const ligne = coords.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const aire =
    n > 0
      ? `${ligne} L${x(n - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${x(0).toFixed(1)},${(padT + innerH).toFixed(1)} Z`
      : '';

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full text-ekan-500" preserveAspectRatio="none">
      <defs>
        <linearGradient id="grad-courbe" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Lignes de repère horizontales */}
      {[0, 0.5, 1].map((f) => (
        <line
          key={f}
          x1={padL}
          x2={W - padR}
          y1={padT + innerH * f}
          y2={padT + innerH * f}
          className="text-slate-100"
          stroke="currentColor"
          strokeWidth={1}
        />
      ))}
      {aire && <path d={aire} fill="url(#grad-courbe)" />}
      {aire && <path d={ligne} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />}
      {coords.map(([px, py], i) => (
        <circle key={i} cx={px} cy={py} r={3} fill="currentColor">
          <title>{points[i]!.valeur.toLocaleString('fr-FR')} FCFA</title>
        </circle>
      ))}
      {points.map((p, i) => (
        <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="fill-slate-400 text-[10px]">
          {MOIS_COURT[Number(p.mois.slice(5, 7)) - 1]}
        </text>
      ))}
    </svg>
  );
}

/**
 * Panneau latéral (slide-over) pour le détail d'un élément de liste quand
 * l'information est légère — évite d'ouvrir une page entière. Fond assombri,
 * fermeture au clic extérieur ou sur ✕, pied d'actions optionnel.
 */
export function Panneau({
  titre,
  sousTitre,
  onClose,
  children,
  pied,
}: {
  titre: string;
  sousTitre?: string;
  onClose: () => void;
  children: ReactNode;
  pied?: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-2xl">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-100 px-5">
          <button
            onClick={onClose}
            className="-ml-1 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="Fermer"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900">{titre}</h2>
            {sousTitre && <p className="tabulaire truncate text-xs text-slate-400">{sousTitre}</p>}
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
        {pied && <div className="shrink-0 border-t border-slate-100 bg-slate-50 p-4">{pied}</div>}
      </aside>
    </div>
  );
}

/** Grille de champs libellé / valeur, bordée, façon fiche récapitulative. */
export function GrilleInfo({ champs }: { champs: { libelle: string; valeur: ReactNode }[] }) {
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-slate-200 sm:grid-cols-3">
      {champs.map((c, i) => (
        <div key={i} className="border-b border-r border-slate-100 p-3 last:border-r-0">
          <p className="text-xs text-slate-400">{c.libelle}</p>
          <p className="mt-0.5 text-sm font-medium text-slate-900">{c.valeur}</p>
        </div>
      ))}
    </div>
  );
}

/** Pagination numérotée, page active en couleur primaire. */
export function Pagination({
  page,
  pages,
  onChange,
}: {
  page: number;
  pages: number;
  onChange: (p: number) => void;
}) {
  if (pages <= 1) return null;

  const set = new Set<number>(
    [1, pages, page, page - 1, page + 1].filter((p) => p >= 1 && p <= pages),
  );
  const nums: (number | '…')[] = [];
  let prev = 0;
  for (const p of Array.from(set).sort((a, b) => a - b)) {
    if (prev && p - prev > 1) nums.push('…');
    nums.push(p);
    prev = p;
  }

  const btn = 'flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-sm font-medium transition';
  return (
    <div className="flex items-center gap-1">
      <button
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        className={`${btn} text-slate-500 hover:bg-slate-100 disabled:opacity-40`}
      >
        ‹
      </button>
      {nums.map((p, i) =>
        p === '…' ? (
          <span key={`e${i}`} className="px-1 text-slate-400">
            …
          </span>
        ) : (
          <button
            key={p}
            onClick={() => onChange(p)}
            className={`${btn} ${p === page ? 'bg-ekan-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            {p}
          </button>
        ),
      )}
      <button
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
        className={`${btn} text-slate-500 hover:bg-slate-100 disabled:opacity-40`}
      >
        ›
      </button>
    </div>
  );
}

/** Menu contextuel « ⋮ » d'actions par ligne. */
export function MenuActions({
  items,
}: {
  items: { label: string; href?: string; onClick?: () => void; danger?: boolean }[];
}) {
  const [ouvert, setOuvert] = useState(false);
  const classe = (danger?: boolean) =>
    `block w-full px-4 py-2 text-left text-sm transition hover:bg-slate-50 ${
      danger ? 'text-red-600' : 'text-slate-700'
    }`;
  return (
    <div className="relative inline-block text-left">
      <button
        onClick={() => setOuvert((v) => !v)}
        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        aria-label="Actions"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
          <circle cx="12" cy="5" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="12" cy="19" r="1.6" />
        </svg>
      </button>
      {ouvert && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOuvert(false)} />
          <div className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl border border-slate-100 bg-white py-1 shadow-lg">
            {items.map((it, i) =>
              it.href ? (
                <Link key={i} href={it.href} className={classe(it.danger)} onClick={() => setOuvert(false)}>
                  {it.label}
                </Link>
              ) : (
                <button
                  key={i}
                  onClick={() => {
                    setOuvert(false);
                    it.onClick?.();
                  }}
                  className={classe(it.danger)}
                >
                  {it.label}
                </button>
              ),
            )}
          </div>
        </>
      )}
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
