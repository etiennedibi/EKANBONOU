'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, nombre, pourcentage, dateFr, telechargerPdf, ErreurApi } from '@/lib/api';
import { useSession } from '@/lib/session-context';
import { AssembleePresences } from '@/components/assemblee-presences';
import { AssembleeScrutin } from '@/components/assemblee-scrutin';
import { LIBELLE_STATUT, LIBELLE_TYPE, STYLE_STATUT } from '../page';

interface Assemblee {
  id: string;
  numero: string;
  type_assemblee: 'ago' | 'age' | 'speciale';
  intitule: string;
  exercice_concerne: number | null;
  date_assemblee: string;
  lieu: string;
  ordre_du_jour: string | null;
  rang_convocation: number;
  date_arrete_registre: string;
  statut: string;
  president_nom: string | null;
  scrutateur_1_nom: string | null;
  scrutateur_2_nom: string | null;
  secretaire_nom: string | null;
  actions_ayant_droit: number | null;
  actions_representees: number | null;
  quorum_requis_fraction: string;
  quorum_atteint: boolean | null;
  nb_inscrits: number;
  nb_non_joignables: number;
  resolutions: Parameters<typeof AssembleeScrutin>[0]['resolution'][];
  presences: Parameters<typeof AssembleePresences>[0]['presences'];
}

export default function PageAssemblee({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { utilisateur } = useSession();
  const peutAgir =
    utilisateur?.role === 'admin_systeme' || utilisateur?.role === 'secretariat_general';

  const [ag, setAg] = useState<Assemblee | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [formResolution, setFormResolution] = useState(false);
  const [intitule, setIntitule] = useState('');
  const [texte, setTexte] = useState('');
  const [bureau, setBureau] = useState({
    presidentNom: '',
    scrutateur1Nom: '',
    scrutateur2Nom: '',
    secretaireNom: '',
  });
  const [formOuverture, setFormOuverture] = useState(false);

  const charger = useCallback(async () => {
    try {
      const r = await api<{ assemblee: Assemblee }>(`/assemblees/${id}`);
      setAg(r.assemblee);
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Assemblée introuvable.');
    }
  }, [id]);

  useEffect(() => {
    void charger();
  }, [charger]);

  async function agir(chemin: string, corps?: unknown, nom = chemin) {
    setErreur(null);
    setAction(nom);
    try {
      const r = await api<{ message: string }>(`/assemblees/${id}/${chemin}`, {
        method: 'POST',
        body: corps ? JSON.stringify(corps) : undefined,
      });
      setFormOuverture(false);
      await charger();
      return r;
    } catch (e) {
      setErreur(
        e instanceof ErreurApi
          ? typeof e.details === 'string'
            ? `${e.message} ${e.details}`
            : e.message
          : 'Opération impossible.',
      );
      return null;
    } finally {
      setAction(null);
    }
  }

  async function ajouterResolution(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    try {
      await api(`/assemblees/${id}/resolutions`, {
        method: 'POST',
        body: JSON.stringify({ intitule, texte: texte || null }),
      });
      setIntitule('');
      setTexte('');
      setFormResolution(false);
      await charger();
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Ajout impossible.');
    }
  }

  async function pdf(type: string, nom: string) {
    setErreur(null);
    try {
      await telechargerPdf(`/documents/${type}/${id}`, nom);
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Document indisponible.');
    }
  }

  if (erreur && !ag) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{erreur}</p>;
  if (!ag) return <p className="text-sm text-slate-500">Chargement…</p>;

  const ouverte = ag.statut === 'ouverte';
  const votants = ag.presences.filter((p) => p.mode !== 'absent');
  const fraction = Number(ag.quorum_requis_fraction);
  const ayantDroit = Number(ag.actions_ayant_droit ?? 0);
  const requises = Math.ceil(ayantDroit * fraction);
  const representees = votants.reduce((s, p) => s + Number(p.voix), 0);

  return (
    <div className="space-y-5">
      <div>
        <Link href="/assemblees" className="text-sm text-slate-500 hover:underline">
          ← Assemblées
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
              STYLE_STATUT[ag.statut] ?? STYLE_STATUT.projet
            }`}
          >
            {LIBELLE_STATUT[ag.statut] ?? ag.statut}
          </span>
          <span className="text-sm text-slate-500">
            {LIBELLE_TYPE[ag.type_assemblee]}
            {ag.rang_convocation > 1 && ` · ${ag.rang_convocation}ᵉ convocation`}
          </span>
          <span className="tabulaire ml-auto text-xs text-slate-400">{ag.numero}</span>
        </div>
        <h1 className="mt-1 text-lg font-semibold text-slate-900">{ag.intitule}</h1>
        <p className="text-sm text-slate-500">
          {dateFr(ag.date_assemblee)} · {ag.lieu}
        </p>
        <p className="mt-1 text-xs text-slate-400">
          Corps électoral arrêté au {dateFr(ag.date_arrete_registre)} — 3ᵉ jour ouvré précédant
          l’assemblée (statuts, art. 29.3.1).
        </p>
      </div>

      {erreur && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {erreur}
        </p>
      )}

      {/* --- Étapes ---------------------------------------------------------- */}
      {peutAgir && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Conduite de l’assemblée</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {ag.statut === 'projet' && (
              <button
                onClick={() => void agir('convoquer')}
                disabled={action !== null}
                className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
              >
                {action === 'convoquer' ? 'Convocation…' : 'Convoquer'}
              </button>
            )}
            {ag.statut === 'convoquee' && !formOuverture && (
              <button
                onClick={() => setFormOuverture(true)}
                className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
              >
                Ouvrir la séance
              </button>
            )}
            {ouverte && (
              <button
                onClick={() => void agir('clore')}
                disabled={action !== null}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {action === 'clore' ? 'Clôture…' : 'Clore l’assemblée'}
              </button>
            )}
          </div>

          {ag.statut === 'projet' && (
            <p className="mt-2 text-xs text-slate-500">
              La convocation scelle le corps électoral et ouvre une ligne de preuve par
              actionnaire. Les statuts imposent 15 jours au moins avant la séance.
            </p>
          )}

          {formOuverture && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void agir('ouvrir', bureau, 'ouvrir');
              }}
              className="mt-3 space-y-3 rounded-lg border border-dashed border-slate-300 p-3"
            >
              <p className="text-sm font-medium text-slate-700">
                Constitution du bureau (statuts, art. 29.5)
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['presidentNom', 'Président'],
                    ['secretaireNom', 'Secrétaire'],
                    ['scrutateur1Nom', 'Premier scrutateur'],
                    ['scrutateur2Nom', 'Second scrutateur'],
                  ] as const
                ).map(([cle, libelle]) => (
                  <label key={cle} className="block">
                    <span className="text-sm text-slate-600">{libelle}</span>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={bureau[cle]}
                      onChange={(e) => setBureau((b) => ({ ...b, [cle]: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-ekan-500"
                    />
                  </label>
                ))}
              </div>
              <p className="text-xs text-slate-500">
                Le quorum sera constaté sur la feuille de présence et figé :{' '}
                <strong className="tabulaire">
                  {nombre(representees)} voix émargées sur {nombre(requises)} requises
                </strong>
                .
              </p>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={action !== null}
                  className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
                >
                  {action === 'ouvrir' ? 'Ouverture…' : 'Constater le quorum et ouvrir'}
                </button>
                <button
                  type="button"
                  onClick={() => setFormOuverture(false)}
                  className="rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100"
                >
                  Annuler
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* --- Quorum ---------------------------------------------------------- */}
      {ag.statut !== 'projet' && (
        <section
          className={`rounded-xl border p-4 ${
            ag.quorum_atteint === false
              ? 'border-amber-300 bg-amber-50'
              : 'border-slate-200 bg-white'
          }`}
        >
          <h2 className="text-sm font-semibold text-slate-900">Quorum</h2>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {nombre(ayantDroit)}
              </p>
              <p className="text-xs text-slate-500">actions ayant droit de vote</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {nombre(ag.actions_representees ?? representees)}
              </p>
              <p className="text-xs text-slate-500">voix représentées</p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {fraction === 0 ? 'aucun' : nombre(requises)}
              </p>
              <p className="text-xs text-slate-500">
                requises ({(fraction * 100).toFixed(0)} %)
              </p>
            </div>
            <div>
              <p className="tabulaire text-lg font-semibold text-slate-900">
                {ayantDroit > 0
                  ? pourcentage(((ag.actions_representees ?? representees) / ayantDroit) * 100)
                  : '—'}
              </p>
              <p className="text-xs text-slate-500">du capital</p>
            </div>
          </div>
          {ag.quorum_atteint === false && (
            <p className="mt-3 text-sm text-amber-800">
              Quorum non atteint : l’assemblée n’a pu valablement délibérer. Elle doit être
              convoquée à nouveau.
              {ag.type_assemblee === 'ago' &&
                ' Sur deuxième convocation, aucun quorum ne sera requis (art. 30.1.1).'}
            </p>
          )}
          {ag.nb_non_joignables > 0 && (
            <p className="mt-2 text-xs text-amber-700">
              {nombre(ag.nb_non_joignables)} actionnaire(s) sans coordonnées : convocation par voie
              de presse obligatoire.
            </p>
          )}
        </section>
      )}

      {/* --- Ordre du jour --------------------------------------------------- */}
      {ag.ordre_du_jour && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Ordre du jour</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-700">
            {ag.ordre_du_jour
              .split('\n')
              .filter((l) => l.trim())
              .map((l, i) => (
                <li key={i}>{l.trim()}</li>
              ))}
          </ul>
        </section>
      )}

      {/* --- Feuille de présence --------------------------------------------- */}
      {ag.statut !== 'projet' && (
        <AssembleePresences
          assembleeId={id}
          presences={ag.presences}
          modifiable={peutAgir && ['convoquee', 'ouverte'].includes(ag.statut)}
          onChange={() => void charger()}
        />
      )}

      {/* --- Résolutions ----------------------------------------------------- */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Résolutions ({ag.resolutions.length})
          </h2>
          {peutAgir && ['projet', 'convoquee', 'ouverte'].includes(ag.statut) && (
            <button
              onClick={() => setFormResolution((v) => !v)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {formResolution ? 'Annuler' : 'Ajouter une résolution'}
            </button>
          )}
        </div>

        {formResolution && (
          <form
            onSubmit={ajouterResolution}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Intitulé</span>
              <input
                type="text"
                required
                minLength={3}
                value={intitule}
                onChange={(e) => setIntitule(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Texte de la résolution</span>
              <textarea
                rows={3}
                value={texte}
                onChange={(e) => setTexte(e.target.value)}
                placeholder="L’Assemblée Générale, après avoir entendu…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              />
            </label>
            <p className="text-xs text-slate-500">
              Majorité appliquée :{' '}
              {ag.type_assemblee === 'ago'
                ? 'majorité des voix exprimées'
                : 'deux tiers des voix exprimées'}
              , selon le type d’assemblée.
            </p>
            <button
              type="submit"
              className="rounded-lg bg-ekan-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-ekan-700"
            >
              Ajouter
            </button>
          </form>
        )}

        {ag.resolutions.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
            Aucune résolution.
          </p>
        ) : (
          <ul className="space-y-3">
            {ag.resolutions.map((r) => (
              <AssembleeScrutin
                key={r.id}
                resolution={r}
                votants={votants}
                ouvert={ouverte}
                onChange={() => void charger()}
              />
            ))}
          </ul>
        )}
      </section>

      {/* --- Documents ------------------------------------------------------- */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">Documents</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => void pdf('convocation', `convocation-${ag.numero}.pdf`)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Avis de convocation
          </button>
          <button
            onClick={() => void pdf('feuille-presence', `feuille-presence-${ag.numero}.pdf`)}
            disabled={ag.statut === 'projet'}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            Feuille de présence
          </button>
          <button
            onClick={() => void pdf('proces-verbal', `proces-verbal-${ag.numero}.pdf`)}
            disabled={!['ouverte', 'close', 'sans_quorum'].includes(ag.statut)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            Procès-verbal
          </button>
        </div>
        {ag.statut === 'close' && (
          <p className="mt-2 text-xs text-slate-500">
            Le procès-verbal doit être transcrit sur le registre spécial coté et paraphé, et signé
            par les membres du bureau (statuts, art. 29.6.5).
          </p>
        )}
      </section>
    </div>
  );
}
