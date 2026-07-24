'use client';

import { useState } from 'react';
import { api, ErreurApi } from '@/lib/api';

export interface ValeursActionnaire {
  type_personne?: string;
  nom?: string | null;
  prenoms?: string | null;
  raison_sociale?: string | null;
  rccm?: string | null;
  representant_legal?: string | null;
  date_naissance?: string | null;
  lieu_naissance?: string | null;
  genre?: string | null;
  telephone?: string | null;
  telephone_secondaire?: string | null;
  email?: string | null;
  adresse?: string | null;
  ville?: string | null;
  antenne_regionale?: string | null;
  banque?: string | null;
  numero_compte?: string | null;
}

const jour = (d: string | null | undefined): string => (d ? String(d).slice(0, 10) : '');

function Champ({
  libelle,
  valeur,
  onChange,
  type = 'text',
  aide,
  requis,
}: {
  libelle: string;
  valeur: string;
  onChange: (v: string) => void;
  type?: string;
  aide?: string;
  requis?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">
        {libelle}
        {requis && <span className="text-red-600"> *</span>}
      </span>
      <input
        type={type}
        required={requis}
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
      />
      {aide && <span className="mt-1 block text-xs text-slate-400">{aide}</span>}
    </label>
  );
}

export function FormulaireActionnaire({
  actionnaireId,
  valeurs,
  onTermine,
  onAnnuler,
}: {
  actionnaireId?: string;
  valeurs?: ValeursActionnaire;
  onTermine: (id?: string) => void;
  onAnnuler: () => void;
}) {
  const edition = Boolean(actionnaireId);

  const [type, setType] = useState(valeurs?.type_personne ?? 'physique');
  const [v, setV] = useState({
    nom: valeurs?.nom ?? '',
    prenoms: valeurs?.prenoms ?? '',
    raisonSociale: valeurs?.raison_sociale ?? '',
    rccm: valeurs?.rccm ?? '',
    representantLegal: valeurs?.representant_legal ?? '',
    dateNaissance: jour(valeurs?.date_naissance),
    lieuNaissance: valeurs?.lieu_naissance ?? '',
    genre: valeurs?.genre ?? '',
    telephone: valeurs?.telephone ?? '',
    telephoneSecondaire: valeurs?.telephone_secondaire ?? '',
    email: valeurs?.email ?? '',
    adresse: valeurs?.adresse ?? '',
    ville: valeurs?.ville ?? '',
    antenneRegionale: valeurs?.antenne_regionale ?? '',
    banque: valeurs?.banque ?? '',
    numeroCompte: valeurs?.numero_compte ?? '',
  });
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [details, setDetails] = useState<{ champ: string; probleme: string }[]>([]);
  const [envoi, setEnvoi] = useState(false);

  const maj = (k: keyof typeof v) => (val: string) => setV((p) => ({ ...p, [k]: val }));

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setDetails([]);
    setEnvoi(true);

    // Les champs vides sont envoyés à null : « effacer une valeur » et
    // « ne pas y toucher » ne doivent pas se confondre côté API.
    const corps: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      const pertinent =
        type === 'physique'
          ? !['raisonSociale', 'rccm', 'representantLegal'].includes(k)
          : !['nom', 'prenoms', 'dateNaissance', 'lieuNaissance', 'genre'].includes(k);
      if (pertinent) corps[k] = val.trim() === '' ? null : val.trim();
    }

    try {
      if (edition) {
        corps.motif = motif;
        await api(`/actionnaires/${actionnaireId}`, {
          method: 'PATCH',
          body: JSON.stringify(corps),
        });
        onTermine();
      } else {
        corps.typePersonne = type;
        const r = await api<{ actionnaire: { id: string } }>('/actionnaires', {
          method: 'POST',
          body: JSON.stringify(corps),
        });
        onTermine(r.actionnaire.id);
      }
    } catch (err) {
      if (err instanceof ErreurApi) {
        setErreur(
          typeof err.details === 'string' ? `${err.message} ${err.details}` : err.message,
        );
        if (Array.isArray(err.details)) {
          setDetails(err.details as { champ: string; probleme: string }[]);
        }
      } else {
        setErreur('Enregistrement impossible.');
      }
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <form onSubmit={soumettre} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold text-slate-900">
        {edition ? 'Modifier la fiche' : 'Nouvel actionnaire'}
      </h2>

      {!edition && (
        <div className="flex gap-2">
          {(['physique', 'morale'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium capitalize transition ${
                type === t ? 'bg-ekan-50 text-ekan-700' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Personne {t}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {type === 'physique' ? (
          <>
            <Champ libelle="Nom" valeur={v.nom} onChange={maj('nom')} requis />
            <Champ libelle="Prénoms" valeur={v.prenoms} onChange={maj('prenoms')} />
            <Champ
              libelle="Date de naissance"
              type="date"
              valeur={v.dateNaissance}
              onChange={maj('dateNaissance')}
            />
            <Champ
              libelle="Lieu de naissance"
              valeur={v.lieuNaissance}
              onChange={maj('lieuNaissance')}
            />
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Genre</span>
              <select
                value={v.genre}
                onChange={(e) => maj('genre')(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500"
              >
                <option value="">Non précisé</option>
                <option value="M">Masculin</option>
                <option value="F">Féminin</option>
                <option value="autre">Autre</option>
              </select>
            </label>
          </>
        ) : (
          <>
            <Champ
              libelle="Raison sociale"
              valeur={v.raisonSociale}
              onChange={maj('raisonSociale')}
              requis
            />
            <Champ libelle="RCCM" valeur={v.rccm} onChange={maj('rccm')} />
            <Champ
              libelle="Représentant légal"
              valeur={v.representantLegal}
              onChange={maj('representantLegal')}
            />
          </>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Champ
          libelle="Téléphone"
          type="tel"
          valeur={v.telephone}
          onChange={maj('telephone')}
          aide="Format ivoirien (07…) ou international (+225…)."
        />
        <Champ
          libelle="Téléphone secondaire"
          type="tel"
          valeur={v.telephoneSecondaire}
          onChange={maj('telephoneSecondaire')}
        />
        <Champ
          libelle="Adresse électronique"
          type="email"
          valeur={v.email}
          onChange={maj('email')}
          aide="Sert aux convocations d’assemblée générale."
        />
        <Champ libelle="Ville" valeur={v.ville} onChange={maj('ville')} />
        <Champ libelle="Adresse" valeur={v.adresse} onChange={maj('adresse')} />
        <Champ
          libelle="Antenne régionale"
          valeur={v.antenneRegionale}
          onChange={maj('antenneRegionale')}
        />
        <Champ libelle="Banque" valeur={v.banque} onChange={maj('banque')} />
        <Champ
          libelle="Numéro de compte"
          valeur={v.numeroCompte}
          onChange={maj('numeroCompte')}
          aide="Pour le paiement des dividendes."
        />
      </div>

      {edition && (
        <label className="block">
          <span className="text-sm font-medium text-slate-700">
            Motif de la modification<span className="text-red-600"> *</span>
          </span>
          <input
            type="text"
            required
            minLength={5}
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            placeholder="Ex. : déménagement déclaré par courrier du 20/07/2026"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-ekan-500 focus:ring-2 focus:ring-ekan-100"
          />
          <span className="mt-1 block text-xs text-slate-400">
            Consigné au journal d’audit avec les valeurs avant et après.
          </span>
        </label>
      )}

      {erreur && (
        <div role="alert" className="rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <p>{erreur}</p>
          {details.length > 0 && (
            <ul className="mt-1 list-inside list-disc">
              {details.map((d, i) => (
                <li key={i}>
                  {d.champ} : {d.probleme}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={envoi}
          className="rounded-lg bg-ekan-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-ekan-700 disabled:opacity-50"
        >
          {envoi ? 'Enregistrement…' : edition ? 'Enregistrer' : 'Créer la fiche'}
        </button>
        <button
          type="button"
          onClick={onAnnuler}
          className="rounded-lg px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-100"
        >
          Annuler
        </button>
      </div>

      {!edition && (
        <p className="text-xs text-slate-500">
          La fiche naît sans aucune action : l’entrée au capital s’enregistre ensuite par un
          mouvement de titres, soumis à validation.
        </p>
      )}
    </form>
  );
}
