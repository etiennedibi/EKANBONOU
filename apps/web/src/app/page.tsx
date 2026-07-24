'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/lib/session-context';

/** Aiguillage : espace personnel pour un actionnaire, back-office sinon. */
export default function PageAccueil() {
  const { utilisateur, chargement } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (chargement) return;
    if (!utilisateur) router.replace('/connexion');
    else if (utilisateur.role === 'actionnaire' && utilisateur.actionnaireId)
      router.replace(`/actionnaires/${utilisateur.actionnaireId}`);
    else router.replace('/tableau-bord');
  }, [chargement, utilisateur, router]);

  return (
    <div className="flex min-h-dvh items-center justify-center text-sm text-slate-500">
      Chargement…
    </div>
  );
}
