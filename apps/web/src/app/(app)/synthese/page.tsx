'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * La synthèse a été fusionnée dans le tableau de bord unifié.
 * Cette route ne subsiste que pour rediriger les anciens liens.
 */
export default function PageSyntheseRedirige() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/tableau-bord');
  }, [router]);
  return <p className="text-sm text-slate-500">Redirection vers le tableau de bord…</p>;
}
