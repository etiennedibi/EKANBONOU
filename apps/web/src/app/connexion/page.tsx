'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { useSession } from '@/lib/session-context';
import { ErreurApi, accueilSelonRole } from '@/lib/api';

export default function PageConnexion() {
  const { utilisateur, chargement, connexion } = useSession();
  const router = useRouter();

  const [telephone, setTelephone] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    if (!chargement && utilisateur) router.replace(accueilSelonRole(utilisateur));
  }, [chargement, utilisateur, router]);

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
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-ekan-700 to-ekan-900 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <Image
            src="/logo.jpeg"
            alt="EKANBONOU SA"
            width={80}
            height={80}
            className="rounded-2xl shadow-lg"
            priority
          />
          <h1 className="mt-4 text-xl font-semibold text-white">EKANBONOU SA</h1>
          <p className="mt-1 text-sm text-ekan-100">Registre des actionnaires</p>
        </div>

        <form
          onSubmit={soumettre}
          className="rounded-2xl bg-white p-6 shadow-xl"
          noValidate
        >
          <h2 className="text-base font-semibold text-slate-900">Connexion</h2>
          <p className="mt-1 text-sm text-slate-500">
            Identifiez-vous avec votre numéro de téléphone.
          </p>

          <label className="mt-5 block">
            <span className="text-sm font-medium text-slate-700">Numéro de téléphone</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="username"
              required
              value={telephone}
              onChange={(e) => setTelephone(e.target.value)}
              placeholder="07 00 00 00 01"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-slate-900 outline-none transition focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
            />
            <span className="mt-1 block text-xs text-slate-400">
              Format ivoirien ou international (+225…).
            </span>
          </label>

          <label className="mt-4 block">
            <span className="text-sm font-medium text-slate-700">Mot de passe</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={motDePasse}
              onChange={(e) => setMotDePasse(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-slate-900 outline-none transition focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
            />
          </label>

          {erreur && (
            <p
              role="alert"
              className="mt-4 rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700"
            >
              {erreur}
            </p>
          )}

          <button
            type="submit"
            disabled={envoi}
            className="mt-5 w-full rounded-lg bg-ekan-600 px-4 py-2.5 font-medium text-white transition hover:bg-ekan-700 focus:ring-2 focus:ring-ekan-200 disabled:opacity-60"
          >
            {envoi ? 'Connexion…' : 'Se connecter'}
          </button>

          <p className="mt-4 text-center text-xs text-slate-400">
            Mot de passe oublié ? Contactez le Secrétariat Général.
          </p>
        </form>
      </div>
    </main>
  );
}
