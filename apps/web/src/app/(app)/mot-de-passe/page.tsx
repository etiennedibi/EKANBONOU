'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { changerMotDePasse, ErreurApi, accueilSelonRole } from '@/lib/api';
import { useSession } from '@/lib/session-context';

/** Force du mot de passe : 12 caractères et 3 familles sur 4, comme l'API. */
function evaluer(mdp: string): { familles: number; longueurOk: boolean; valide: boolean } {
  const familles = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(mdp)).length;
  const longueurOk = mdp.length >= 12;
  return { familles, longueurOk, valide: longueurOk && familles >= 3 };
}

export default function PageMotDePasse() {
  const router = useRouter();
  const { utilisateur, majUtilisateur } = useSession();

  const [ancien, setAncien] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const force = evaluer(nouveau);
  const identiques = nouveau.length > 0 && nouveau === confirmation;

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await changerMotDePasse(ancien, nouveau);
      majUtilisateur({ doitChangerMotDePasse: false });
      router.replace(utilisateur ? accueilSelonRole(utilisateur) : '/');
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Modification impossible.');
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Changer votre mot de passe</h1>
      <p className="mt-1 text-sm text-slate-500">
        Toutes vos sessions ouvertes seront fermées après la modification.
      </p>

      <form onSubmit={soumettre} className="mt-5 rounded-xl border border-slate-200 bg-white p-5">
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Mot de passe actuel</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={ancien}
            onChange={(e) => setAncien(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
          />
        </label>

        <label className="mt-4 block">
          <span className="text-sm font-medium text-slate-700">Nouveau mot de passe</span>
          <input
            type="password"
            autoComplete="new-password"
            required
            value={nouveau}
            onChange={(e) => setNouveau(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
          />
        </label>

        <ul className="mt-2 space-y-0.5 text-xs">
          <li className={force.longueurOk ? 'text-emerald-700' : 'text-slate-500'}>
            {force.longueurOk ? '✓' : '·'} 12 caractères minimum
          </li>
          <li className={force.familles >= 3 ? 'text-emerald-700' : 'text-slate-500'}>
            {force.familles >= 3 ? '✓' : '·'} au moins 3 familles parmi minuscules, majuscules,
            chiffres et caractères spéciaux ({force.familles}/4)
          </li>
        </ul>

        <label className="mt-4 block">
          <span className="text-sm font-medium text-slate-700">Confirmer le nouveau mot de passe</span>
          <input
            type="password"
            autoComplete="new-password"
            required
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
          />
          {confirmation.length > 0 && !identiques && (
            <span className="mt-1 block text-xs text-red-600">
              Les deux saisies ne correspondent pas.
            </span>
          )}
        </label>

        {erreur && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">
            {erreur}
          </p>
        )}

        <button
          type="submit"
          disabled={envoi || !force.valide || !identiques}
          className="mt-5 w-full rounded-lg bg-ekan-600 px-4 py-2.5 font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
        >
          {envoi ? 'Modification…' : 'Modifier le mot de passe'}
        </button>
      </form>
    </div>
  );
}
