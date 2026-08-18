'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { useSession } from '@/lib/session-context';

/**
 * Page d'accueil publique.
 * - Visiteur non connecté : présentation + « Se connecter » → choix de l'espace.
 * - Déjà connecté : aiguillage vers son espace.
 */
export default function PageAccueil() {
  const { utilisateur, chargement } = useSession();
  const router = useRouter();
  const [modal, setModal] = useState(false);

  useEffect(() => {
    if (chargement || !utilisateur) return;
    if (utilisateur.role === 'actionnaire' && utilisateur.actionnaireId)
      router.replace(`/actionnaires/${utilisateur.actionnaireId}`);
    else router.replace('/tableau-bord');
  }, [chargement, utilisateur, router]);

  if (chargement || utilisateur) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-slate-500">
        Chargement…
      </div>
    );
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-gradient-to-b from-white to-ekan-50 px-6 py-12 text-center">
      <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-ekan-100/60 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-ekan-100/50 blur-3xl" />

      <div className="relative w-full max-w-lg">
        <div className="flex flex-col items-center">
          <span className="flex h-24 w-24 items-center justify-center rounded-3xl bg-white shadow-xl ring-1 ring-slate-100">
            <Image src="/logo.jpeg" alt="EKANBONOU SA" width={80} height={80} className="rounded-2xl" priority />
          </span>

          <h1 className="mt-6 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            EKANBONOU&nbsp;SA
          </h1>
          <p className="mt-4 max-w-md text-slate-600">
            Plateforme de gestion du <strong>registre des actionnaires</strong> : titres nominatifs,
            assemblées générales, dividendes et documents légaux. Société Anonyme régie par
            l’AUSCGIE OHADA.
          </p>

          <button
            onClick={() => setModal(true)}
            className="mt-8 rounded-full bg-ekan-600 px-8 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-ekan-700 focus:ring-2 focus:ring-ekan-200 focus:ring-offset-2"
          >
            Se connecter
          </button>
        </div>

        <p className="mt-10 text-xs text-slate-400">
          Yamoussoukro, Côte d’Ivoire · Accès sécurisé et tracé
        </p>
      </div>

      {/* Popup : choix de l'espace */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setModal(false)} />
          <div className="relative w-full max-w-md rounded-3xl bg-white p-6 text-left shadow-2xl">
            <button
              onClick={() => setModal(false)}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label="Fermer"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>

            <h2 className="text-lg font-bold text-slate-900">Choisissez votre espace</h2>
            <p className="mt-1 text-sm text-slate-500">Sélectionnez votre profil pour continuer.</p>

            <div className="mt-5 space-y-3">
              <button
                onClick={() => router.push('/connexion?profil=actionnaire')}
                className="group flex w-full items-center gap-4 rounded-2xl border border-slate-200 p-4 text-left transition hover:border-ekan-300 hover:bg-ekan-50"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ekan-50 text-ekan-600 group-hover:bg-white">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8" r="3.4" />
                    <path d="M5 20a7 7 0 0 1 14 0" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-slate-900">Actionnaire</span>
                  <span className="block text-sm text-slate-500">Ma fiche, mes titres et mes documents</span>
                </span>
                <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-slate-300 transition group-hover:text-ekan-500" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>

              <button
                onClick={() => router.push('/connexion?profil=comex')}
                className="group flex w-full items-center gap-4 rounded-2xl border border-slate-200 p-4 text-left transition hover:border-ekan-300 hover:bg-ekan-50"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ekan-50 text-ekan-600 group-hover:bg-white">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 21h18M6 21V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16" />
                    <path d="M9 8h2M13 8h2M9 12h2M13 12h2M9 16h2M13 16h2" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-slate-900">Membre du COMEX</span>
                  <span className="block text-sm text-slate-500">Administration, gouvernance et back-office</span>
                </span>
                <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-slate-300 transition group-hover:text-ekan-500" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
