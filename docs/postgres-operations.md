# PostgreSQL : exploitation et continuité

## Migrations et démarrage

Le serveur applicatif ne crée ni ne modifie de tables. initializeDatabase() effectue uniquement une sonde SELECT 1; /healthz vérifie aussi la version de schéma appliquée, sans DDL.

Pour une nouvelle base ou une mise à niveau compatible M01, lancer explicitement npm run migrate:postgres:schema avec le rôle propriétaire/migrateur. Cette commande applique schema.sql, les extensions additives M01 et enregistre la version dans hours_schema_migrations, dans une transaction et sous verrou consultatif. Elle peut être rejouée. Elle ne supprime aucune table ni ligne.

npm run migrate:postgres est une opération distincte d’import SQLite vers PostgreSQL. Ne la lancer que dans une procédure autorisée avec les sources sauvegardées et le résultat contrôlé. Un ancien schéma sans colonnes propriétaire M01 ne peut pas être attribué automatiquement à un compte sans hypothèse risquée : la migration doit échouer et nécessiter un plan explicite de rattachement.

Procédure de nouvelle installation : créer la base; utiliser le rôle migrateur pour migrate:postgres:schema; configurer le rôle applicatif; configurer DATABASE_URL avec ce rôle; démarrer l’application; vérifier /healthz. Aucun DDL n’est déclenché par le démarrage ou par le health check.

## Rôles PostgreSQL

À exécuter par l’administrateur après adaptation du nom de base. Définir les secrets avec l’outil de gestion des rôles (psql \\password) ou le gestionnaire de secrets de l’hébergeur; ne pas les inscrire dans le dépôt.

    CREATE ROLE hours_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
    CREATE ROLE hours_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
    GRANT CONNECT ON DATABASE <database_name> TO hours_migrator, hours_app;
    GRANT USAGE, CREATE ON SCHEMA public TO hours_migrator;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO hours_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      users, sessions, mobile_auth_tokens, clients, work_entries,
      pay_period_salaries, settings, work_timers, auth_rate_limit_buckets
    TO hours_app;
    GRANT SELECT ON hours_schema_migrations TO hours_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hours_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE hours_migrator IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hours_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE hours_migrator IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO hours_app;

Les objets préexistants peuvent appartenir à un autre rôle; un administrateur doit vérifier leurs propriétaires et droits avant attribution. Le rôle d’application ne reçoit pas CREATE, ALTER, DROP, TRUNCATE ni le droit d’écrire dans le registre des migrations. Le rôle migrateur ne doit pas être utilisé dans DATABASE_URL de l’application.

## État des sauvegardes observé dans le code

La sauvegarde applicative actuelle est un export manuel par compte, stocké sous ACCOUNT_BACKUP_DIR (par défaut data/account-backups). Elle couvre clients, journées, salaires de période et réglages. Elle ne couvre pas les identifiants utilisateurs, sessions, jetons mobiles ni le chronomètre. Ce n’est pas une sauvegarde complète du service. Le répertoire est local au serveur, sans chiffrement ni rétention automatique définis par l’application. Sur un hébergement à disque éphémère tel que Render, ce répertoire ne constitue pas une sauvegarde durable; ce point n’a pas été vérifié sur l’environnement hébergé.

## Stratégie recommandée, à approuver avant mise en œuvre

1. Activer les sauvegardes automatiques/PITR de PostgreSQL managé si le fournisseur et le contrat le permettent; sinon planifier un export logique chiffré vers un stockage distinct. Aucun service payant n’est sélectionné ici.
2. Définir contractuellement un RPO et un RTO. Point de départ à valider : RPO 24 h pour les exports logiques, RPO inférieur à 15 min avec WAL/PITR; RTO 4 h pour une restauration complète.
3. Garder 35 sauvegardes quotidiennes et 12 mensuelles comme proposition, sous réserve des obligations de conservation et de suppression applicables. Chiffrer avant transfert, chiffrer au repos, séparer les clés du stockage, limiter l’accès au rôle opérateur et journaliser les restaurations.
4. Restaurer d’abord dans une base isolée non accessible aux utilisateurs. Vérifier la version de schéma, les contraintes M01, les clés étrangères multi-tenant, l’unicité des journées, les comptes synthétiques, le nombre de lignes par table et les contrôles d’intégrité applicatifs.
5. Réaliser des exercices trimestriels de restauration complète et de restauration d’un compte. Pour une restauration complète, restaurer la base puis appliquer les migrations manquantes; invalider les sessions/jetons potentiellement restaurés avant remise en service. Pour un compte, utiliser l’export de compte seulement après validation du propriétaire et de son empreinte.
6. Documenter le responsable, les accès d’urgence, les étapes de bascule, la communication d’incident et les critères de retour en production. Mesurer les durées réelles à chaque exercice.

## Qualification locale effectuée le 2 décembre 2026

Sur un cluster PostgreSQL 17.12 temporaire, lié uniquement à `127.0.0.1:55432`, la migration de schéma v2 a été appliquée. Une archive `pg_dump` au format custom a ensuite été restaurée dans une seconde base isolée. Les vérifications synthétiques ont comparé compte, client, journée, salaire, paramètres, timer, session, jeton mobile, compteur de limitation et version de schéma; les nombres et valeurs métier comparées étaient identiques. Le cluster a été arrêté après l’essai.

Cette preuve valide la procédure locale de dump/restauration sur données synthétiques. Le dump et les fichiers de cluster sont temporaires sur le poste; cela ne met en place ni sauvegarde chiffrée et durable, ni sauvegarde/PITR chez un fournisseur, ni exercice de restauration des données de production. Aucun accès au PostgreSQL hébergé n’a été effectué.
