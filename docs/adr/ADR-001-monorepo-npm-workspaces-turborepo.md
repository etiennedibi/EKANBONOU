# ADR-001 — Monorepo npm workspaces + Turborepo

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : six workspaces, build dual ESM/CJS imposé) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Remplace | — |

## Contexte

Le projet livre deux applications déployées séparément (`apps/web` Next.js 15 sur Vercel, `apps/api` NestJS en conteneur) qui partagent des règles juridiques et financières : calcul de quorum et de majorité AUSCGIE, répartition d'un dividende avec résidu d'arrondi, normalisation E.164 béninoise, matrice de permissions, catalogue de codes d'erreur. Ces règles ne peuvent pas exister en double : une divergence entre le pourcentage affiché au front et celui calculé au back sur un scrutin est un contentieux.

Contraintes matérielles du poste : Node 24.16, npm 11.13, Git 2.54, Docker 29.5. **pnpm et yarn ne sont pas installés**, et l'environnement de travail est Windows 11 / PowerShell.

Le corpus de référence du développeur (`upjunoo-backend`) est un **mono-package** géré par pnpm 10.34.1 via corepack. Le squelette de `ekanbonou-sa` prévoit `apps/` + `packages/`. Cette divergence doit être tranchée explicitement plutôt que subie.

## Décision

**Monorepo géré par npm workspaces, orchestré par Turborepo.**

- Racine `private: true`, `"workspaces": ["apps/*", "packages/*"]`.
- `package-lock.json` committé ; installation CI et Docker en `npm ci` (équivalent strict de `--frozen-lockfile`).
- `turbo.json` définit le graphe : `build`, `lint`, `typecheck`, `test`, `test:e2e`, avec `dependsOn: ["^build"]` sur `build` et cache local activé (le cache distant n'est pas mis en place en Sprint 1).
- Six workspaces, conformes à la carte de propriété de `CLAUDE.md` §3 : `apps/web`, `apps/api`, `packages/domain` (pur, sans dépendance runtime à NestJS, `pg` ou `@supabase/*`), `packages/shared` (utilitaires non métier), `packages/ui` (design system + Storybook), `packages/authz` (matrice de droits **générée** depuis le SQL, cf. ADR-006 §3).
- `tsconfig.base.json` à la racine, étendu par chaque workspace, avec `paths` vers `@ekanbonou/domain`, `@ekanbonou/shared`, `@ekanbonou/ui` et `@ekanbonou/authz`.

### Interopérabilité ESM / CommonJS — contrainte bloquante, tranchée avant le premier commit

`01-architecture.md` §6.3 prévoit ESM sur `packages/*` et `apps/web`, et CommonJS sur `apps/api` (décorateurs NestJS, `reflect-metadata`). **Cette combinaison est non fonctionnelle telle quelle** : un `apps/api` en CommonJS ne peut pas `require()` un `packages/domain` publié en ESM pur (`"type": "module"`). Elle casserait précisément la raison d'être du monorepo — le domaine juridique consommé par les deux applications. Le point était signalé comme hypothèse à valider, mais **l'incompatibilité elle-même n'était pas signalée** et aucun build dual n'était prescrit.

Contrainte ajoutée, à respecter dès le premier commit :

> **`packages/domain`, `packages/shared` et `packages/authz` publient un build dual**, avec un champ `exports` portant explicitement les conditions `import` et `require` :
>
> ```json
> "exports": {
>   ".": {
>     "types": "./dist/index.d.ts",
>     "import": "./dist/index.mjs",
>     "require": "./dist/index.cjs"
>   }
> }
> ```
>
> Double sortie produite par `tsup` (ou double invocation `tsc`), avec `types` déclaré **en premier** dans chaque condition. Test CI : un fichier `.cjs` fait `require('@ekanbonou/domain')` et un fichier `.mjs` fait `import` du même paquet ; les deux doivent réussir.

Alternative équivalente, admise si l'équipe préfère un seul format : **`apps/api` passe en ESM**. NestJS 11 le supporte ; le coût réel est l'écosystème de plugins, plus stable en CJS. Ce qui n'est **pas** admis, c'est de laisser coexister ESM pur côté packages et CJS côté API sans build dual.

Le point **A8** de l'annexe A de `01-architecture.md` porte cet arbitrage, avec échéance « premier commit », et il est figé ici une fois tranché. `packages/ui` est consommé par le seul `apps/web` : il reste ESM pur.
- `engine-strict=true` et `.nvmrc` figé sur `24.16.0`.
- `save-exact=true` : **toutes** les dépendances sont épinglées à une version exacte. Le corpus de référence épingle une trentaine de dépendances à `"latest"` ; ce réflexe n'est pas reproduit.
- Le respect des frontières de couches (`packages/domain` ne dépend de rien d'applicatif) est vérifié en CI par `dependency-cruiser`.

## Conséquences

**Positives**
- Aucun outil à installer : npm workspaces est natif de npm 11. Zéro friction sur un poste Windows sans corepack activé.
- Le domaine juridique est écrit une fois, testé une fois, consommé par les deux applications. Le typage TypeScript garantit qu'un changement de signature casse la compilation du consommateur.
- Turborepo réduit le temps de CI (cache par tâche et par hash de contenu) et permet `turbo run test --filter=@ekanbonou/domain`.
- Le graphe de tâches rend explicite l'ordre `domain → shared → api/web`, ce qu'un `npm run` racine ne fait pas.

**Négatives assumées**
- Divergence avec les habitudes du développeur (pnpm, mono-package). Coût d'apprentissage réel : `turbo.json` et le filtrage. Mitigation : un seul fichier de configuration, documenté dans `CLAUDE.md`.
- npm workspaces hoiste agressivement : un workspace peut importer une dépendance qu'il n'a pas déclarée et ne le découvrir qu'en production. Mitigation : `dependency-cruiser` avec règle `no-undeclared-dependencies` en CI bloquante.
- `package-lock.json` est volumineux et générateur de conflits de merge. Mitigation : `.gitattributes` avec `package-lock.json merge=ours` puis régénération, procédure documentée.
- Le passage ultérieur à pnpm resterait possible mais imposerait de régénérer le lockfile et de revoir le hoisting.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **pnpm workspaces** | Non installé sur le poste, contraire à la contrainte d'outillage explicite. Nécessiterait `corepack enable` et une dépendance supplémentaire au premier jour. |
| **Nx** | Puissant, mais impose ses générateurs, son graphe de projet et une courbe d'apprentissage disproportionnée pour 2 applications et 4 packages. Le coût dépasserait le bénéfice avant longtemps. |
| **ESM pur côté `packages/*` + CommonJS côté `apps/api`, sans build dual** | Techniquement non fonctionnel : `require()` d'un paquet `"type": "module"` échoue. Casserait la raison d'être du monorepo. Résolu par build dual ou par passage d'`apps/api` en ESM. |
| **Mono-package aplati** (habitude du développeur) | Obligerait à dupliquer les types et les règles du domaine entre `web` et `api`, ou à publier un paquet npm privé. C'est précisément le défaut à éviter sur un projet où le domaine porte des règles juridiques. |
| **Deux dépôts séparés + paquet npm privé** | Ajoute un cycle de publication et un registre privé à opérer, pour un bénéfice nul à cette taille d'équipe. Rend impossible un changement atomique front + back + migration dans une seule PR. |
| **npm workspaces seul, sans Turborepo** | Fonctionnel mais sans cache ni graphe : chaque CI relance tout, et l'ordre de build doit être écrit à la main dans des scripts `pre*`. Turborepo coûte un fichier. |
