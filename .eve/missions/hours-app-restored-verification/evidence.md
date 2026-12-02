# Preuves

## 2026-11-27 — Préparation

- Skill `eve-orchestrateur` lu ; aucun suivi `.eve/missions` préexistant n’a été trouvé, ce suivi est nouvellement créé.
- `package.json` définit `test` comme `node --test` ; les dépendances sont présentes localement sauf `@capacitor/ios`.
- Recherche récursive : seul `.env.example` existe ; aucune variable d’environnement DB/Neon pertinente n’est définie dans le processus courant.
- `test/postgres-tenant-isolation.test.js` contient un cas Neon conditionné par `M01_TEST_DATABASE_URL`, `NEON_API_KEY`, `M01_NEON_PROJECT_ID` et `M01_NEON_BRANCH_ID`. La campagne neutralisera ces variables.
- `node --test` exécuté fichier par fichier, en processus séparés et avec chemins `DB_PATH` / `SQLITE_DB_PATH` temporaires uniques. `DATABASE_URL`, `M01_TEST_DATABASE_URL`, variables NEON et `PG*` ont été neutralisées.
- Résultat initial : 47 fichiers, 243 tests, 239 réussis, 3 échoués, 1 ignoré. Après corrections de fixtures : 47 fichiers, 243 tests, 242 réussis, 0 échoué, 1 ignoré. Aucune migration ni connexion PostgreSQL n’a eu lieu.
- Les tests HTTP locaux ont d’abord échoué dans le bac à sable avec `EACCES` sur `127.0.0.1`; relancés avec l’autorisation loopback, 36/36 ont réussi.

## Corrections des tests autorisées

1. `test/postgres-tenant-isolation.test.js` — assertions de schéma réalignées sur `schema.sql` et `scripts/migrate-postgres-schema.js`, où le DDL se trouve désormais; motifs tolérants à la casse et aux espaces SQL. Les assertions M01 de verrouillage, prévalidation, FK et validation transactionnelle sont conservées.
2. `test/timer-review-form.test.js` — injection de la vraie fonction `workEntryFingerprint` dans le contexte VM extrait de `renderIndex`.
3. `test/work-timer-storage.test.js` — résolution des imports relatifs du code évalué par VM à partir de la racine projet. Aucun comportement testé n’a été retiré.

## Preuve d’isolation et résultat final

- Chaque fichier a été lancé dans un processus `node --test` dédié. `DATABASE_URL`, les variables Neon/M01 et toutes les variables `PG*` ont été vidées. Les chemins SQLite ont été dirigés vers des fichiers temporaires distincts ; ces répertoires ont été supprimés après les runs.
- Inspection statique des tests/configuration : le seul accès réseau distant est le test Neon explicitement conditionnel et ignoré. Les tests HTTP activés utilisent l’application en mémoire et `127.0.0.1`; ils ont nécessité l’autorisation loopback après un refus `EACCES` du sandbox. Aucun serveur standalone n’a été lancé.
- Exécution ciblée après corrections : 3 suites, 10 cas, 9 passés, 0 échec, 1 ignoré.
- Suite complète finale : 47 suites, 243 cas, 242 passés, 0 échec, 1 ignoré.
- Le cas ignoré est l’intégration réelle du test `postgres-tenant-isolation`; il aurait besoin d’une base de test configurée. Aucun moteur PostgreSQL réel n’a été sollicité. Les migrations, transactions, retries et contrôles PostgreSQL exécutés ici sont simulés/mocks.
- Revue indépendante des trois diffs de tests : aucune assertion de sécurité affaiblie ou supprimée. `git -c core.whitespace=cr-at-eol diff --check` passe. La variante Git par défaut signale les fins de ligne CRLF sur plusieurs modifications/restaurations Windows.

## Revue statique sécurité / PostgreSQL

- Identité web issue de la session authentifiée (`server.js`); les accès métier PostgreSQL/SQLite filtrent par propriétaire, les routes de chronomètre contrôlent aussi le propriétaire, et l’API mobile s’appuie sur session ou bearer token haché. Exports et sauvegardes par compte sont filtrés. Aucun IDOR direct par `id`, `username` ou `client_id` n’a été trouvé dans les chemins audités. La base locale utilise des requêtes paramétrées.
- Limite structurante : RLS PostgreSQL absente; l’isolation repose sur le respect systématique des filtres applicatifs. Aucun accès à la production n’a été fait durant cette mission, donc aucun état actuel Neon n’est confirmé.
- `scripts/migrate-postgres-schema.js` applique les changements dans transaction avec advisory lock, journal de versions, prévalidation et rollback; pas de DROP/TRUNCATE observé. La version de schéma est encore une version unique `1`; readiness vérifie surtout le journal et le numéro, pas la présence de chaque objet attendu. Les objets non qualifiés dépendent du `search_path`.
- `/healthz` utilise une initialisation `SELECT 1` sans DDL. Les tests correspondants sont mockés, sans serveur PostgreSQL réel.
- Import SQLite : le schéma est installé avant la transaction d’import des données; un import échoué peut donc laisser un schéma et une marque de version, mais pas de lignes importées partiellement. Clé d’idempotence basée notamment sur l’identité/chemin source; réimporter un fichier au même chemin après modification peut être ignoré.
- Aucun chemin standard de suppression/fermeture de compte n’a été repéré. Les sessions web sont stockées en clair en base (contrairement aux tokens mobiles hachés); les limites de connexion sont dans une Map par processus et ne partagent pas l’état entre instances.

## Sauvegardes, qualification et risques

- Sauvegarde par compte existante : clients, saisies, salaires de période et réglages; elle n’inclut pas utilisateurs/authentification/sessions/timers. Elle peut contenir données personnelles et salaire. Stockage local configurable, pas de chiffrement applicatif ni rétention automatique identifiée; attention au système de fichiers éphémère d’un service Render sans disque persistant. Le déploiement réel n’a pas été inspecté.
- Plan recommandé : conserver cette exportation comme outil de récupération individuelle; ajouter un dump PostgreSQL quotidien `pg_dump -Fc` chiffré vers un stockage indépendant, avec clés séparées et accès restreint; retenir provisoirement 35 quotidiens et 12 mensuels; sauvegarder aussi les rôles/GRANT, versions de migration et configuration non secrète; vérifier checksum et effectuer une restauration trimestrielle dans un PostgreSQL isolé synthétique. Définir RPO/RTO puis les approuver. Neon PITR reste une couche complémentaire; durée réellement configurée au projet inconnue. Neon standard branches peuvent copier les données du parent, donc n’en créer aucune depuis la production pour test.
- Qualification locale suivante : PostgreSQL natif Windows dédié au test, port `127.0.0.1:55432`, répertoire de données dédié, base/identifiants synthétiques distincts; vérifier install vierge, rejeu, mise à niveau synthétique, contraintes M01, rôle migrateur vs rôle applicatif, health check sans DDL, rollback, concurrence, isolation de deux utilisateurs et restauration dump. Aucun PostgreSQL n’a été installé/créé dans cette mission.
- Bloqueurs de production : qualification par moteur réelle; exercice complet de sauvegarde/restauration; stratégie chiffrement/rétention et RPO/RTO adoptée; validation de l’absence de fuites avec vraie intégration isolée; décision documentée sur RLS et suppression de compte. Les audits sont statiques et locaux.
- Sources techniques officielles consultées : [fenêtre d’historique Neon](https://neon.com/docs/postgres/backup-restore/history-window), [branches Neon](https://neon.com/docs/introduction/branching), [branches Neon sans données](https://neon.com/docs/guides/branching-schema-only), [restauration Neon](https://neon.com/docs/postgres/backup-restore/branch-restore), [pg_dump PostgreSQL 17](https://www.postgresql.org/docs/17/app-pgdump.html), [pg_restore PostgreSQL 17](https://www.postgresql.org/docs/17/app-pgrestore.html). Les fenêtres Neon dépendent de l’offre configurée; elles n’ont pas été lues sur le projet Hours App.

## 2026-11-27 — Inventaire préalable PostgreSQL 17 natif

- Branche/HEAD attendus observés : `security/phase1-saas-hardening`, `72239cda35422ca1378a6f359e7258430f3522ba`. La référence locale `refs/recovery/hours-app-phase1-lot1-lot2-cf385d8` pointe toujours sur `cf385d818a96ac7de0e2a268050b23a3a205528`. Les modifications locales précédentes sont présentes; aucune commande de changement de branche ou d’index n’a été exécutée.
- OS observé : Windows NT 10.0.26200; compte courant sans élévation administrateur.
- `Get-Command` : PostgreSQL (`psql`, `pg_ctl`, `initdb`, `pg_dump`, `pg_restore`, `postgres`) absent du PATH. Dossiers PostgreSQL usuels et emplacements ciblés (Program Files, outils, Scoop, Chocolatey, AppData local), services Windows et clés d’installation PostgreSQL du registre : aucune installation trouvée.
- Port TCP `127.0.0.1:55432` : aucun listener au moment de la vérification.
- Docker et WSL sont présents dans le PATH système, mais sont interdits par l’utilisateur et n’ont pas été lancés. Aucun conteneur/VM/WSL n’a été utilisé. Aucune instance PostgreSQL existante ni ses données n’ont été interrogées.
- Les seuls noms de variables DB/Neon/PG présents dans le processus sont absents; `.env.example` est le seul fichier `.env*` de premier niveau trouvé. Aucun contenu de secret n’a été lu/affiché.
- Conclusion observée : PostgreSQL 17 natif n’est pas disponible dans les emplacements vérifiés; le port de test est libre. Une instance temporaire ne peut donc pas être démarrée actuellement.
- Source/version à utiliser après autorisation : le PostgreSQL Global Development Group annonce PostgreSQL **17.12**, le 12 novembre 2026 ([annonce officielle](https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-1425-and-19-rc-2-released-3442/)). La page Windows officielle propose un ZIP binaire sans installateur, hébergé par EDB, et indique que les builds 17 sont testés sur Windows Server 2019/2022 et attendus sur les versions desktop comparables ([téléchargements Windows](https://www.postgresql.org/download/windows/)). Le poste est un Windows desktop, non listé séparément comme plateforme testée par EDB.
- Une instance temporaire utilisateur peut être initialisée et contrôlée avec `initdb`/`pg_ctl` ([documentation pg_ctl 17](https://www.postgresql.org/docs/17/app-pg-ctl.html), [initdb 17](https://www.postgresql.org/docs/17/app-initdb.html)); le processus Postgres tourne sous le compte qui possède le cluster. La procédure proposée évite l’installateur, l’élévation, les services Windows, les variables globales, le PATH global, Docker et WSL.
- Aucune installation, aucun téléchargement, aucun changement système, aucune création de cluster/base/rôle, aucune requête SQL, aucun test et aucune modification applicative n’ont été effectués durant cette étape.
- Condition de reprise : attendre l’accord explicite avant téléchargement/extraction du ZIP. Après accord seulement, vérifier son empreinte/source, créer le cluster dédié sur `127.0.0.1:55432`, appliquer le garde-fou de connexion, puis suivre les étapes de qualification de la mission. Aucune suppression du cluster ne sera faite sans accord explicite.
- Revue indépendante lecture seule (agent `postgres_native_plan_review`) : confirme 17.12, la disponibilité du ZIP x64 via EDB depuis la page officielle, et l’utilisation de `pg_ctl` sans enregistrement de service. Caveat confirmé : exécution sans admin plausible mais non garantie (runtime Visual C++, ACL ou Defender peuvent l’empêcher); revérifier après autorisation. Sources recoupées : [page officielle de téléchargement EDB](https://www.enterprisedb.com/downloads/postgres-postgresql-downloads?page=1), [pg_ctl 17](https://www.postgresql.org/docs/17/app-pg-ctl.html), [initdb 17](https://www.postgresql.org/docs/17/app-initdb.html).

## Couverture obtenue

- Lot 1 : tests de sérialisation JSON/XSS, validation d’images, expiration des codes de récupération et parcours d’authentification réussis.
- Lot 2 : initialiseur avec retry, migrations simulées/rollback/health sans DDL, isolation SQLite, API web/mobile, transactions et concurrence simulées réussis.
- Les opérations PostgreSQL de migration et transaction ont été testées avec mocks ; aucune preuve d’intégration sur un véritable PostgreSQL n’est produite.
- Les tests n’ont pas modifié les fichiers du projet hors du suivi `.eve` créé pour cette mission.
