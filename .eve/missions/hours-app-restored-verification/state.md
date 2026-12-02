# État

- Mission reprise le 2026-11-27.
- Campagne précédente : 47 fichiers, 243 tests, 242 réussis, 0 échoué, 1 ignoré. Les trois corrections de fixtures ont été revues indépendamment.
- Inventaire PostgreSQL : Windows 11 (build 26200), session sans droits administrateur. Aucun `psql`, `pg_ctl`, `initdb`, `pg_dump`, `pg_restore` ou `postgres` dans le PATH ni dans les emplacements usuels; aucune installation/services PostgreSQL détectés dans les vérifications ciblées. Aucun enregistrement d’installation PostgreSQL dans les clés usuelles du registre. Port `127.0.0.1:55432` non utilisé.
- Docker et WSL sont installés, mais interdits par la mission et non utilisés. Aucun conteneur, VM, WSL, base existante ou processus PostgreSQL n’a été lancé/inspecté.
- Aucun cluster ne peut être créé sans installer ou télécharger les binaires : ces opérations sont suspendues jusqu’à autorisation spécifique.
- Procédure proposée : paquet ZIP binaire PostgreSQL 17.12 x64 téléchargé depuis la page Windows du projet PostgreSQL (fichier servi par EDB), extraction dans `%LOCALAPPDATA%\HoursApp\PostgreSQL\17.12`; données temporaires dédiées sous `%TEMP%\hours-app-pg17-<session>`; lancement avec `pg_ctl` en processus utilisateur, `listen_addresses=127.0.0.1`, port `55432`, sans enregistrement de service, PATH ou variables globales. L’extraction et le processus sans élévation sont plausibles mais devront être confirmés sur ce poste (runtime Windows/ACL/Defender). Arrêt par `pg_ctl stop`; les fichiers de cluster resteraient conservés jusqu’à autorisation de suppression.
- Prochaine action requise : obtenir l’autorisation explicite de télécharger/installer ce ZIP dans le dossier indiqué. La qualification moteur, les tests et la restauration n’ont pas encore eu lieu.
- Hours App n’est pas qualifiée pour la production; ce statut ne change pas suite à l’inventaire.
- Le chantier PostgreSQL est maintenant suspendu à la demande de Xavier. Ne pas reprendre l’installation/qualification tant qu’il ne la demande pas.
- Suivi applicatif indépendant en cours : `.eve/missions/hours-app-appsec-commercialization/`.
