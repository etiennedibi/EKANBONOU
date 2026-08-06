'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useSession } from '@/lib/session-context';
import { LIBELLE_ROLE, type Role } from '@/lib/api';

type Icone = (props: { className?: string }) => React.ReactElement;

/** Icônes de navigation — trait fin, style cohérent avec les maquettes. */
const I: Record<string, Icone> = {
  synthese: (p) => (
    <svg {...svg} className={p.className}>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  ),
  tableau: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M3 13a9 9 0 0 1 18 0" />
      <path d="M12 13l4-3" />
    </svg>
  ),
  membres: (p) => (
    <svg {...svg} className={p.className}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
      <path d="M16 6.5a3 3 0 0 1 0 5.8M18 20a5 5 0 0 0-3-4.6" />
    </svg>
  ),
  cotisations: (p) => (
    <svg {...svg} className={p.className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v9M9.7 10h3a1.6 1.6 0 0 1 0 3.2h-2a1.6 1.6 0 0 0 0 3.2h3" />
    </svg>
  ),
  caisse: (p) => (
    <svg {...svg} className={p.className}>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M7 6V4h10v2" />
    </svg>
  ),
  prets: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M4 7h16v10H4z" />
      <path d="M4 10h16M8 14h4" />
    </svg>
  ),
  solidarite: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M12 20s-7-4.3-9-8.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 4.8C19 15.7 12 20 12 20Z" />
    </svg>
  ),
  mouvements: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M4 8h13l-3-3M20 16H7l3 3" />
    </svg>
  ),
  assemblees: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M3 21h18M5 21V9l7-5 7 5v12M9 21v-6h6v6" />
    </svg>
  ),
  dividendes: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M4 19V5M4 19h16M8 16l3-4 3 2 4-6" />
    </svg>
  ),
  anomalies: (p) => (
    <svg {...svg} className={p.className}>
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ),
};

const svg = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const NAV: { href: string; libelle: string; icone: Icone; roles: Role[] }[] = [
  { href: '/synthese', libelle: 'Synthèse', icone: I.synthese!, roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/tableau-bord', libelle: 'Tableau de bord', icone: I.tableau!, roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/actionnaires', libelle: 'Actionnaires', icone: I.membres!, roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes', 'tresorier'] },
  { href: '/cotisations', libelle: 'Cotisations', icone: I.cotisations!, roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/caisse', libelle: 'Caisse', icone: I.caisse!, roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/prets', libelle: 'Prêts', icone: I.prets!, roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/solidarite', libelle: 'Solidarité', icone: I.solidarite!, roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/operations', libelle: 'Mouvements', icone: I.mouvements!, roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/assemblees', libelle: 'Assemblées', icone: I.assemblees!, roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes'] },
  { href: '/dividendes', libelle: 'Dividendes', icone: I.dividendes!, roles: ['admin_systeme', 'pdg', 'direction_financiere', 'commissaire_aux_comptes'] },
  { href: '/anomalies', libelle: 'Anomalies', icone: I.anomalies!, roles: ['admin_systeme', 'secretariat_general', 'pdg', 'commissaire_aux_comptes'] },
];

function initiales(nom: string): string {
  return nom
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((m) => m[0]!.toUpperCase())
    .join('');
}

export default function LayoutApplication({ children }: { children: React.ReactNode }) {
  const { utilisateur, chargement, deconnexion } = useSession();
  const router = useRouter();
  const chemin = usePathname();
  const [menuOuvert, setMenuOuvert] = useState(false);

  useEffect(() => {
    if (!chargement && !utilisateur) router.replace('/connexion');
  }, [chargement, utilisateur, router]);

  // Ferme le tiroir mobile à chaque navigation.
  useEffect(() => {
    setMenuOuvert(false);
  }, [chemin]);

  if (chargement || !utilisateur) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-slate-500">
        Chargement…
      </div>
    );
  }

  const liens =
    utilisateur.role === 'actionnaire' && utilisateur.actionnaireId
      ? [{ href: `/actionnaires/${utilisateur.actionnaireId}`, libelle: 'Mon espace', icone: I.membres! }]
      : NAV.filter((l) => l.roles.includes(utilisateur.role));

  const navigation = (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
      {liens.map((l) => {
        const actif = chemin === l.href || chemin.startsWith(`${l.href}/`);
        const Icone = l.icone;
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
              actif ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Icone className={`h-5 w-5 shrink-0 ${actif ? 'text-ekan-600' : 'text-slate-400'}`} />
            {l.libelle}
          </Link>
        );
      })}
    </nav>
  );

  const profil = (
    <div className="border-t border-slate-100 p-3">
      <div className="flex items-center gap-3 rounded-xl px-2 py-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ekan-100 text-xs font-semibold text-ekan-700">
          {initiales(utilisateur.nomComplet)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900">{utilisateur.nomComplet}</p>
          <p className="truncate text-xs text-slate-500">{LIBELLE_ROLE[utilisateur.role]}</p>
        </div>
        <button
          onClick={() => void deconnexion()}
          title="Se déconnecter"
          className="shrink-0 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        >
          <svg {...svg} className="h-5 w-5">
            <path d="M15 12H4M8 8l-4 4 4 4M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" />
          </svg>
        </button>
      </div>
    </div>
  );

  const entete = (
    <div className="flex h-16 items-center gap-3 border-b border-slate-100 px-5">
      <Image src="/logo.jpeg" alt="" width={34} height={34} className="rounded-lg" />
      <span className="text-base font-bold tracking-tight text-slate-900">EKANBONOU&nbsp;SA</span>
    </div>
  );

  return (
    <div className="min-h-dvh bg-slate-50">
      {/* Barre latérale — fixe sur grand écran */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex">
        {entete}
        {navigation}
        {profil}
      </aside>

      {/* Tiroir mobile */}
      {menuOuvert && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMenuOuvert(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-white shadow-xl">
            {entete}
            {navigation}
            {profil}
          </aside>
        </div>
      )}

      {/* Colonne principale */}
      <div className="lg:pl-64">
        {/* Barre supérieure mobile */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white px-4 lg:hidden">
          <button
            onClick={() => setMenuOuvert(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
            title="Menu"
          >
            <svg {...svg} className="h-6 w-6">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <Image src="/logo.jpeg" alt="" width={28} height={28} className="rounded-md" />
          <span className="text-sm font-bold text-slate-900">EKANBONOU&nbsp;SA</span>
        </header>

        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
