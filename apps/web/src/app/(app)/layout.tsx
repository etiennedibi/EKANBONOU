'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useSession } from '@/lib/session-context';
import { LIBELLE_ROLE, type Role } from '@/lib/api';

const NAV: { href: string; libelle: string; roles: Role[] }[] = [
  {
    href: '/synthese',
    libelle: 'Synthèse',
    roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/tableau-bord',
    libelle: 'Tableau de bord',
    roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/actionnaires',
    libelle: 'Actionnaires',
    roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes', 'tresorier'],
  },
  {
    href: '/cotisations',
    libelle: 'Cotisations',
    roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/prets',
    libelle: 'Prêts',
    roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/solidarite',
    libelle: 'Solidarité',
    roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/caisse',
    libelle: 'Caisse',
    roles: ['admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/operations',
    libelle: 'Mouvements',
    roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/assemblees',
    libelle: 'Assemblées',
    roles: ['admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes'],
  },
  {
    href: '/dividendes',
    libelle: 'Dividendes',
    roles: ['admin_systeme', 'pdg', 'direction_financiere', 'commissaire_aux_comptes'],
  },
  {
    href: '/anomalies',
    libelle: 'Anomalies',
    roles: ['admin_systeme', 'secretariat_general', 'pdg', 'commissaire_aux_comptes'],
  },
];

export default function LayoutApplication({ children }: { children: React.ReactNode }) {
  const { utilisateur, chargement, deconnexion } = useSession();
  const router = useRouter();
  const chemin = usePathname();

  useEffect(() => {
    if (!chargement && !utilisateur) router.replace('/connexion');
  }, [chargement, utilisateur, router]);

  if (chargement || !utilisateur) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-slate-500">
        Chargement…
      </div>
    );
  }

  // Un actionnaire n'a pas accès aux écrans internes : son unique entrée est
  // son espace personnel, c'est-à-dire sa propre fiche.
  const liens =
    utilisateur.role === 'actionnaire' && utilisateur.actionnaireId
      ? [{ href: `/actionnaires/${utilisateur.actionnaireId}`, libelle: 'Mon espace' }]
      : NAV.filter((l) => l.roles.includes(utilisateur.role));

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Image src="/logo.jpeg" alt="" width={32} height={32} className="rounded-lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900">EKANBONOU SA</p>
            <p className="truncate text-xs text-slate-500">
              {utilisateur.nomComplet} · {LIBELLE_ROLE[utilisateur.role]}
            </p>
          </div>
          <button
            onClick={() => void deconnexion()}
            className="shrink-0 rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100"
          >
            Quitter
          </button>
        </div>

        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 pb-1">
          {liens.map((l) => {
            const actif = chemin.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  actif
                    ? 'bg-ekan-50 text-ekan-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {l.libelle}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
