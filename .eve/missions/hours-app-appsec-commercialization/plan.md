# Hours App — sécurisation applicative et préparation commerciale

## Objectif

Continuer les améliorations applicatives indépendantes de PostgreSQL/Neon. Préserver les modifications locales des lots précédents et la référence de récupération. Ne pas répéter les audits PostgreSQL déjà faits.

## Autorisations

- À la reprise du 2 décembre, Xavier demande de reprendre chaque point de préparation et de le traiter.
- Corrections applicatives locales, évolution additive de schéma, migrations et tests synthétiques autorisés; PostgreSQL temporaire isolé autorisé uniquement pour qualification locale et restauration.
- Aucune connexion à Neon/Render ou à une base hébergée; aucune donnée réelle, modification de production, publication ou déploiement.
- Les décisions commerciales/juridiques et l’accès à l’environnement cible restent hors d’inférence; les éléments dépendant de ces décisions sont préparés puis présentés clairement.

## Parcours

1. Reprendre l’état EVE, la branche et les modifications locales; préserver les lots antérieurs.
2. Qualifier localement PostgreSQL et la restauration de données synthétiques.
3. Traiter les protections d’authentification et leurs migrations, puis valider les parcours.
4. Réconcilier la logique d’heures, l’interface et la documentation de préparation.
5. Classer les étapes restantes qui exigent hébergement, identité juridique, règles commerciales ou données réelles; actualiser les preuves.
