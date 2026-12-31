# Recette Hours App du 31/12/2026

Périmètre : branche dev, point de départ 34092a1. Toutes les opérations de recette ont utilisé des comptes fictifs, des bases SQLite jetables et un cluster PostgreSQL 16.2 local, sur des ports distincts du serveur de développement. Aucun accès en écriture à Neon ou Render, aucune modification de main.

## Résultats

- Suite Node : 309 réussites, 0 échec, 1 test de connexion réelle à Neon Branch_Test volontairement ignoré (310 au total). Couverture de lignes mesurée sur la candidate avant le dernier ajustement de packaging : 71,10 % ; branches 72,63 % ; fonctions 74,25 %.
- Navigateur : 79 contrôles réussi sur Edge, 79 sur Chrome, 0 échec et 0 exception JavaScript. Les 5 styles ont été parcourus à 320, 390, 768, 1024, 1440 et 1920 px. Inscription et connexion, œil de mot de passe, rôles 1/2/3, droits sur l'historique, exports PDF/XLSX/CSV (signature et contenu), saisie réelle, réglages, CSRF, jetons API mobile, chronomètre et navigation mobile.
- PostgreSQL local réel : installation v4 neuve et migration v3 → v4, rejouabilité, maintien des rôles et sessions, conservation des clients, contraintes de rôles 1/2/3, rejet des écritures inter-comptes, lecture via l'adaptateur PostgreSQL.
- Mode production local : installation npm ci --omit=dev, démarrage avec NODE_ENV=production et PostgreSQL local, health HTTP 200, authentification, cookie Secure/HttpOnly, cockpit et génération PDF confirmés.
- Audit npm initial : 11 alertes sur les dépendances de production, dont 3 critiques. Après mises à jour compatibles et overrides circonscrits à ExcelJS (unzipper 0.12.5 et uuid 11.1.1), audit complet et production à 0 vulnérabilité connue à la date du contrôle. ExcelJS conservé en 4.4.0, pas de --force.

## Corrections

1. Calendrier API mobile : utiliser l'objectif quotidien du compte au lieu du défaut de 7 heures. Un test HTTP compare les minutes cibles et les heures supplémentaires web/API.
2. Inscription : lien de continuation cliquable, retrait du ripple superflu, code de récupération pouvant s'afficher sur plusieurs lignes.
3. Dépendances et déploiement : version majeure Node 24, dépendances corrigées, ressources services/routes et scripts de migration incluses dans le Dockerfile. Le build Render natif a été reproduit ; le Dockerfile n'a pas été construit faute de Docker.
4. Versions de cache actualisées.

## Conditions avant publication commerciale

- Vérifier le branchement de Render sur Node 24 et qualifier Neon Branch_Test avec le schéma v4, puis sauvegarder et migrer explicitement la base de production au moment autorisé. Le test Neon réel reste à effectuer ; la validation PostgreSQL locale n'est pas une validation de Neon ni de la charge réseau.
- Les restrictions commerciales sont volontairement activées en recette seulement avec HOURS_LOCAL_FREEMIUM=1. En mode production, elles restent désactivées tant que la logique d'abonnement réelle n'est pas prête. Le rôle 3 existe mais n'est pas attribué automatiquement par un paiement réel.
- Confirmer l'offre : les trois palettes gratuites sont contrôlées côté serveur, mais les styles visuels (Premium, Robot, Rétro Gaming, Moyen Âge, Liquid Luxury) sont aujourd'hui sélectionnables indépendamment.
- Qualification iPhone/Safari réel et build natif Capacitor à faire si publication mobile native ; les essais Chromium responsive ne remplacent pas ces contrôles.
- Aucun merge main ou déploiement automatique n'a été lancé pendant la recette.

## Rejouer

- npm ci ; npm test -- --experimental-test-coverage ; npm audit
- Pour une recette web hors production : définir un DB_PATH jetable, ne pas définir DATABASE_URL, activer HOURS_LOCAL_FREEMIUM=1.
- Pour la qualification PostgreSQL : créer exclusivement une base de recette isolée et exécuter npm run migrate:postgres:schema avant le démarrage. Contrôler /healthz et les rôles.
- Documentation sur la sélection Node Render : https://render.com/docs/node-version
