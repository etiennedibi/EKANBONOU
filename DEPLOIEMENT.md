# Déploiement sur Render (démo)

Deux services web gratuits (API + front) ; la base reste sur **Supabase**.

## 1. Préparation (à faire une fois)

1. **Régénérer les secrets** qui ont pu transiter en clair, avant toute mise en ligne :
   - Supabase → Settings → Database → **réinitialiser le mot de passe** (→ `SUPABASE_DB_PASSWORD`).
   - Supabase → API → **régénérer la clé `service_role`** (si utilisée ailleurs).
   - Cloudflare R2 → **régénérer le jeton** (`STORAGE_*`).
2. La base Supabase est **déjà migrée** (472 actionnaires, comptes de test). Rien à réimporter.

## 2. Déploiement Blueprint

1. Render → **New** → **Blueprint** → connecter le dépôt GitHub `etiennedibi/EKANBONOU`.
2. Render lit `render.yaml` et crée **ekanbonou-api** et **ekanbonou-web**.
3. Renseigner les variables « secret » demandées (voir `.env.example`) :
   - Sur **ekanbonou-api** : `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `CARTE_URL_BASE`,
     et si besoin les `STORAGE_*` (upload de documents). `JWT_SECRET` est généré automatiquement.
   - Laisser **API_URL** vide au premier passage.
4. Lancer le déploiement de l'**API** d'abord. Une fois en ligne, copier son URL
   (ex. `https://ekanbonou-api.onrender.com`).
5. Sur **ekanbonou-web**, définir `API_URL = https://ekanbonou-api.onrender.com/v1`,
   puis (re)déployer le front.
6. Régler `CARTE_URL_BASE` (sur l'API) sur l'URL publique du front
   (ex. `https://ekanbonou-web.onrender.com`) et redéployer l'API.

## 3. Vérification

- API : `https://ekanbonou-api.onrender.com/v1/sante` doit répondre.
- Front : ouvrir `https://ekanbonou-web.onrender.com/connexion` et se connecter.

## Piège du plan gratuit : démarrage à froid

Les services gratuits **s'endorment après 15 min** d'inactivité ; le premier appel
ensuite prend ~50 s. Pour une présentation fluide :

- **Réveiller les deux services 1 à 2 min avant** (ouvrir le front, se connecter).
- Ou mettre un **ping** gratuit (ex. cron-job.org) toutes les 10 min sur
  `.../v1/sante` et sur le front, le temps de la présentation.

## Note

Aucune donnée de secret ne doit être committée : `.env` est ignoré par git, et
toutes les valeurs sensibles vivent dans les variables d'environnement Render.
