'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  connexion as apiConnexion,
  deconnexion as apiDeconnexion,
  restaurerSession,
  type Utilisateur,
} from './api';

interface Contexte {
  utilisateur: Utilisateur | null;
  chargement: boolean;
  connexion: (telephone: string, motDePasse: string) => Promise<Utilisateur>;
  deconnexion: () => Promise<void>;
  majUtilisateur: (u: Partial<Utilisateur>) => void;
}

const SessionContext = createContext<Contexte | null>(null);

export function FournisseurSession({ children }: { children: ReactNode }) {
  const [utilisateur, setUtilisateur] = useState<Utilisateur | null>(null);
  const [chargement, setChargement] = useState(true);
  const router = useRouter();

  useEffect(() => {
    restaurerSession()
      .then(setUtilisateur)
      .finally(() => setChargement(false));
  }, []);

  const connexion = useCallback(async (telephone: string, motDePasse: string) => {
    const u = await apiConnexion(telephone, motDePasse);
    setUtilisateur(u);
    return u;
  }, []);

  const deconnexion = useCallback(async () => {
    await apiDeconnexion();
    setUtilisateur(null);
    router.push('/connexion');
  }, [router]);

  const majUtilisateur = useCallback((patch: Partial<Utilisateur>) => {
    setUtilisateur((u) => (u ? { ...u, ...patch } : u));
  }, []);

  return (
    <SessionContext.Provider
      value={{ utilisateur, chargement, connexion, deconnexion, majUtilisateur }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Contexte {
  const c = useContext(SessionContext);
  if (!c) throw new Error('useSession doit être utilisé dans un FournisseurSession.');
  return c;
}
