'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { useSession } from '@/lib/session-context';
import { ErreurApi, accueilSelonRole } from '@/lib/api';

/** Les trois piliers de la plateforme, présentés sur le panneau d'accueil. */
const PILIERS = [
  {
    titre: 'Registre des actionnaires',
    detail: 'Titres nominatifs, mouvements et documents légaux',
    icone: (
      <path d="M4 4h11l5 5v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm10 1v5h5" />
    ),
  },
  {
    titre: 'Assemblées & dividendes',
    detail: 'Convocations, votes, procès-verbaux et distributions',
    icone: (
      <>
        <path d="M3 21h18M5 21V9l7-5 7 5v12" />
        <path d="M9 21v-6h6v6" />
      </>
    ),
  },
  {
    titre: 'Documents & conformité',
    detail: 'Attestations, certificats et registre légal',
    icone: (
      <path d="M4 4h11l5 5v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm10 1v5h5" />
    ),
  },
];

export default function PageConnexion() {
  const { utilisateur, chargement, connexion } = useSession();
  const router = useRouter();

  const [telephone, setTelephone] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [profil, setProfil] = useState<string | null>(null);

  useEffect(() => {
    if (!chargement && utilisateur) router.replace(accueilSelonRole(utilisateur));
  }, [chargement, utilisateur, router]);

  // Profil choisi sur la page d'accueil (actionnaire / comex) : oriente le titre.
  useEffect(() => {
    setProfil(new URLSearchParams(window.location.search).get('profil'));
  }, []);

  const contexte =
    profil === 'comex'
      ? { titre: 'Espace COMEX', sous: 'Administration, gouvernance et back-office.' }
      : profil === 'actionnaire'
        ? { titre: 'Espace actionnaire', sous: 'Consultez votre fiche, vos titres et vos documents.' }
        : { titre: 'Connexion', sous: 'Identifiez-vous avec votre numéro de téléphone pour accéder à votre espace.' };

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      const u = await connexion(telephone, motDePasse);
      router.replace(u.doitChangerMotDePasse ? '/mot-de-passe' : accueilSelonRole(u));
    } catch (err) {
      setErreur(
        err instanceof ErreurApi ? err.message : 'Connexion impossible. Réessayez dans un instant.',
      );
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      {/* Panneau de marque — masqué sur mobile */}
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-ekan-700 to-ekan-900 lg:flex lg:flex-col lg:justify-between lg:p-12">
        {/* Cercles décoratifs */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/5" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-white/5" />

        <div className="relative flex items-center gap-3">
          <Image src="/logo.jpeg" alt="" width={44} height={44} className="rounded-xl" priority />
          <span className="text-lg font-semibold text-white">EKANBONOU&nbsp;SA</span>
        </div>

        <div className="relative max-w-md">
          <h2 className="text-3xl font-bold leading-tight text-white xl:text-4xl">
            Le registre de vos actionnaires, géré en un seul endroit.
          </h2>
          <p className="mt-4 text-ekan-100">
            Un espace unique et sécurisé pour les titres nominatifs, les assemblées générales, les
            dividendes et les documents légaux.
          </p>

          <ul className="mt-8 space-y-3">
            {PILIERS.map((p) => (
              <li
                key={p.titre}
                className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3 backdrop-blur-sm"
              >
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-5 w-5 text-white"
                  >
                    {p.icone}
                  </svg>
                </span>
                <span>
                  <span className="block text-sm font-semibold text-white">{p.titre}</span>
                  <span className="block text-xs text-ekan-100">{p.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-ekan-100/80">
          Société Anonyme régie par l’AUSCGIE OHADA · Yamoussoukro, Côte d’Ivoire
        </p>
      </aside>

      {/* Panneau de connexion */}
      <section className="flex items-center justify-center bg-white px-6 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          {/* Logo mobile (le panneau de marque est masqué) */}
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <Image src="/logo.jpeg" alt="" width={40} height={40} className="rounded-xl" priority />
            <span className="text-base font-semibold text-slate-900">EKANBONOU&nbsp;SA</span>
          </div>

          <a href="/" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 transition hover:text-slate-800">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 6l-6 6 6 6" />
            </svg>
            Accueil
          </a>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">{contexte.titre}</h1>
          <p className="mt-2 text-slate-500">{contexte.sous}</p>

          <form onSubmit={soumettre} className="mt-8 space-y-5" noValidate>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Numéro de téléphone</span>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="username"
                required
                value={telephone}
                onChange={(e) => setTelephone(e.target.value)}
                placeholder="07 00 00 00 01"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-slate-900 outline-none transition focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
              <span className="mt-1 block text-xs text-slate-400">
                Format ivoirien ou international (+225…).
              </span>
            </label>

            <label className="block">
              <span className="text-sm font-medium text-slate-700">Mot de passe</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={motDePasse}
                onChange={(e) => setMotDePasse(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-slate-900 outline-none transition focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
              />
            </label>

            {erreur && (
              <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
                {erreur}
              </p>
            )}

            <button
              type="submit"
              disabled={envoi}
              className="w-full rounded-full bg-ekan-600 px-4 py-3.5 font-semibold text-white shadow-sm transition hover:bg-ekan-700 focus:ring-2 focus:ring-ekan-200 focus:ring-offset-2 disabled:opacity-60"
            >
              {envoi ? 'Connexion…' : 'Se connecter'}
            </button>
          </form>

          <div className="mt-8 rounded-2xl bg-slate-50 p-5">
            <p className="text-sm font-medium text-slate-700">Besoin d’aide ?</p>
            <p className="mt-1 text-sm text-slate-500">
              Mot de passe oublié ou premier accès : contactez le Secrétariat Général, qui
              réinitialisera votre compte.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
