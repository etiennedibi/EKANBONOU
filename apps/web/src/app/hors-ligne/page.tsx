export default function PageHorsLigne() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <h1 className="text-lg font-semibold text-slate-900">Vous êtes hors ligne</h1>
      <p className="mt-2 max-w-sm text-sm text-slate-500">
        Le registre des actionnaires n’est jamais conservé sur votre appareil : une connexion est
        nécessaire pour le consulter.
      </p>
      <p className="mt-1 max-w-sm text-xs text-slate-400">
        Cette règle protège des données personnelles et financières en cas de perte ou de partage
        de l’appareil.
      </p>
    </main>
  );
}
