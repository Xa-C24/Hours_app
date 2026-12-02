# Preuves — 2026-11-27

## État et périmètre

- Branche/HEAD observés : `security/phase1-saas-hardening`, `72239cda35422ca1378a6f359e7258430f3522ba`; référence `refs/recovery/hours-app-phase1-lot1-lot2-cf385d8` conservée.
- Le dépôt avait déjà les modifications locales des lots 1 et 2, tests corrigés, documentation et scripts restaurés. Elles ont été préservées.
- Variables `DATABASE_URL`, variables Neon/M01 et variables `PG*` neutralisées pendant les tests. Aucun fichier `.env` actif ni secret inspecté. Tests avec fixtures/mocks; seuls serveurs HTTP internes liés à `127.0.0.1`.
- Le premier run sandbox des tests HTTP a échoué avec `EACCES` sur loopback; relance autorisée `require_escalated` limitée aux tests `node --test` locaux et synthétiques a réussi.

## Protections constatées

- `server.js:118-155,223-255,332-357,1538-1547`: parser limité à 6 Mo; proxy de confiance configuré à 1 saut; cookies web HttpOnly/SameSite Lax/Secure en mode production; jeton CSRF double-submit et comparaison constant-time; sessions avec expiration serveur 12 h; invalidation et cookie effacé au logout.
- `server.js:265-295,1609-1640,1740-1833`: mots de passe et codes de récupération avec scrypt; messages login/reset génériques; code de récupération à haute entropie, expirant et rotatif. La réinitialisation révoque les sessions et tokens mobiles actifs via les deux adaptateurs (tests existants).
- `routes/api-v1.js:38-65,77-104`: Bearer mobile aléatoire, hash SHA-256 stocké, expiration 30 jours, révocation individuelle au logout. L’intégration de l’API existait déjà et ses tests restent passants.
- `services/server-reliability.js:1-54`, gestionnaire d’erreurs `server.js:2423+`: logs sans messages d’erreur bruts, secrets, noms d’utilisateur/IP/tokens; réponse HTTP 500 générique. Limitation d’essais login/register/reset présente mais sa Map est par processus et volatile.
- En-têtes X-Content-Type-Options, X-Frame-Options, Referrer-Policy et désactivation X-Powered-By existaient déjà mais étaient installés après `express.static`, si bien que les réponses statiques les contournaient. Aucun CSP ni HSTS explicite n’a été repéré dans le backend; les éventuels en-têtes proxy/hébergement ne sont pas vérifiés.

## Corrections exécutées

- `server.js`: déplacement du middleware headers avant les réponses statiques; ajout d’un middleware no-store après les fichiers statiques, donc limité aux pages/API dynamiques et préservant le cache des assets.
- `test/authentication-security.test.js`: tests HTTP vérifient les headers sur `manifest.json`, que l’asset garde sa politique de cache statique, et `Cache-Control: no-store` sur login et `/api/v1/health`.
- `DEPLOYMENT.md`: section PWA corrigée. Elle reflète les icônes PNG/SVG existantes, le cache des ressources statiques explicites et le fait que ni le HTTPS déployé ni le comportement navigateur ne sont prouvés par ces tests.
- Pas de changement d’authentification, schéma, DB, parcours, style graphique ou dépendances.

## Tests

Exécution finale isolée de 5 suites :

- `test/authentication-security.test.js`
- `test/server-reliability.test.js`
- `test/api-v1.test.js`
- `test/account-backup.test.js`
- `test/pwa-assets.test.js`

Résultat : **43 passés, 0 échoué, 0 ignoré**. Inclut login/récupération, révocation de session/token, logs sûrs, headers/cache, API mobile, export/backup synthétiques et assets PWA. La campagne complète précédente reste 242/243 réussis avec un test PostgreSQL ignoré; elle n’a pas été relancée, conformément à la demande de ne pas répéter les audits.

Après renforcement de l’assertion qui vérifie que `manifest.json` ne reçoit pas `no-store`, la suite authentification a été relancée seule : **12 passés, 0 échoué, 0 ignoré**.

Revue indépendante du diff middleware/test : confirme l’ordre des middlewares, le maintien du cache static et l’application de `no-store` aux routes dynamiques. Limite relevée : les erreurs du body-parser précèdent le middleware d’en-têtes, comportement préexistant; les réponses d’erreur restent génériques.

## Parcours utilisateurs

- Inscription, connexion, onboarding 6 étapes, gestion clients/horaires, timers, exports Excel/PDF/CSV, restauration de sauvegarde individuelle et logout sont présents dans le code.
- Récupération du compte par code présente. Changement de mot de passe depuis une session authentifiée absent. Logout web révoque la session courante; réinitialisation par code révoque les sessions et tokens mobiles existants.
- Onboarding permet une première journée, mais aucune étape dédiée de création du premier client n’a été repérée. À valider par revue UX avant toute modification du parcours.
- Suppression volontaire du compte absente; le seul effacement utilisateur repéré sert au rollback d’une inscription dont le provisioning échoue.
- Export actuel est un export métier/sauvegarde compte; son adéquation à une demande d’accès à toutes les données personnelles reste à définir.
- Support par `mailto:` existe; SLA, horaires et processus de traitement ne sont pas définis.
- PWA, manifest, service worker et client Capacitor présents; pas de synchro hors ligne des données, d’essai appareil réel ni preuve de publication mobile.
- `COMMERCIALISATION.md` (état daté du 24 septembre 2026) indique qu’aucun paiement n’est activé, qu’aucun prestataire n’est choisi et qu’aucun prix n’y est consigné. Le contexte utilisateur antérieur fixe toutefois une cible de 5 €/mois par utilisateur; le document interne devra être réconcilié. Pas d’intégration paiement/abonnement repérée dans le code examiné.
- Aucune politique de confidentialité, CGU ou mentions légales n’a été repérée dans les fichiers applicatifs/documents recherchés. Le centre d’aide est décrit comme une structure prête à recevoir des articles, sans base de connaissances opérationnelle identifiée.

## Priorités et décisions

### P0 — bloquant avant commercialisation

- Décider l’identité juridique, les rôles de traitement, finalités, données, durées, sous-traitants, tarifs/renouvellement et conditions de service; rédiger et faire valider mentions, confidentialité et CGU. Aucun texte juridique n’a été inventé.
- Confirmer une voie opérationnelle pour demandes d’accès/rectification/effacement, les délais, la rétention légale et le traitement des copies/sauvegardes. Décision juridique/métier; implémenter le canal après validation.
- Vérifier HTTPS sur le domaine réellement utilisé et déterminer la responsabilité de HSTS entre proxy et application. L’accès Render étant interdit ici, c’est non vérifié.

### P1 — nécessaire avant vente/usage SaaS durable

- Abonnement/facturation : `COMMERCIALISATION.md` décrit les décisions et parcours non réalisés; aucune intégration de paiement détectée. Avant facturation, choisir prestataire/règles produit, développer webhooks idempotents et états d’abonnement, puis tester en bac à sable. Modification significative avec stockage/éventuelle migration; aucune activation ou intégration sans validation.
- Hasher les jetons de sessions web stockés actuellement en clair : `server.js`, adaptateurs `db-sqlite.js`/`db-postgres.js`; nécessite transition compatible des sessions existantes et probablement changement/migration de stockage. Reporter au chantier DB suspendu; validation d’architecture.
- Limitation distribuée des tentatives : `server.js`; l’état actuel est local au processus. Nécessite un composant partagé/edge et une décision d’architecture; pas de solution magique sans dépendance/stockage.
- Changement de mot de passe authentifié et interface de gestion/révocation des sessions : `server.js`, `views/index.ejs`, adapters. Modifie l’authentification et nécessite validation avant réalisation.
- Suppression/fermeture de compte : `server.js`, adaptateurs, données associées et exports. Effet destructif multi-données et rétention des backups à décider; ne pas implémenter sans proposition validée.
- CSP : backend/templates JS. De nombreux scripts inline nécessitent nonce/hash/refactor; campagne de compatibilité requise et validation d’architecture.
- HSTS : middleware ou proxy TLS. À définir après preuve de terminaison HTTPS et proxy. Pas de changement Render autorisé.

### P2 — amélioration importante

- Clarifier l’action de création du premier client dans l’onboarding et tester premier usage mobile/clavier/lecteur d’écran; un nouvel écran/action nécessite validation produit.
- Définir support (adresse/service, délais, horaires, propriétaire des demandes) et périmètre d’export des données utilisateur.
- Réconcilier la note affichée dans `views/index.ejs:1120` (« mot de passe et 2FA demandent un backend dédié ») avec la récupération par code déjà opérationnelle; proposition de texte avant changement UI.
- Auditer accessibilité WCAG et tester l’installation/mise à jour PWA sur navigateurs/appareils supportés.

### P3 — évolution ultérieure

- Synchronisation/offline des données métier et publication Capacitor sur stores seulement si décidées dans la feuille produit.

## Références juridiques consultées

- CNIL, premières étapes RGPD et information au point de collecte : https://www.cnil.fr/fr/passer-laction/rgpd-les-premieres-etapes
- CNIL, modalités de demandes des droits : https://www.cnil.fr/fr/reglement-europeen-protection-donnees
- CNIL, contrat responsable/sous-traitant : https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre4

Ces sources servent à relever les sujets à instruire, pas à conclure à elles seules sur le statut juridique de Hours App.

## Reprise et réalisations — 2026-12-02

### Périmètre et état du poste

- Xavier a demandé de reprendre chaque point et de le traiter. Branche observée : `security/phase1-saas-hardening`; modifications préexistantes conservées.
- PostgreSQL 17.12 x64 récupéré depuis l’archive binaire indiquée par la page Windows PostgreSQL; SHA-256 comparé à la somme EDB publiée : `520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91`.
- Les clusters temporaires ont écouté uniquement sur `127.0.0.1:55432`, sans service Windows; chaque serveur a été arrêté. Les tests de données utilisent exclusivement des comptes synthétiques.

### PostgreSQL, migration et reprise

- Migration de schéma v2 appliquée et rejouée : `{"applied":true,"version":2}`, puis `{"applied":false,"version":2}`.
- Health check réel après v2 : `{ ok: true, engine: "postgres" }`.
- Test du comportement de limite avec 20 requêtes concurrentes sur une clé synthétique et une limite de 5 : exactement 5 autorisées; le hash de clé était stocké, pas l’identité brute.
- `pg_dump -F c` restauré par `pg_restore` dans `hours_app_restore`. Résultat source/restauration identique : `1|1|1|1|1|1|1|1|1|1` (compte, client, journée, salaire, réglages, timer, session, token mobile, limite, version de migration). Valeurs métier comparées : `Synthetic client|420|220000|3` des deux côtés.
- Cette recette prouve la procédure de sauvegarde/restauration sur le poste, pas le chiffrement, la durabilité, la politique PITR du fournisseur ou la reprise de la production.
- Le test d’isolement `postgres-tenant-isolation.test.js` reste strictement limité à Neon `App_Hours/Branch_Test` et a été laissé sans variables/identifiants; sa qualification distante n’a pas été exécutée.

### Sécurité et correction de régression

- `services/session-token.js`, `db-sqlite.js`, `db-postgres.js` : les nouveaux tokens de session Web sont persistés sous SHA-256; consultation, renouvellement et suppression continuent d’accepter les valeurs legacy en clair.
- `services/auth-rate-limit.js`, `db-sqlite.js`, `db-postgres.js`, `schema.sql`, `scripts/migrate-postgres-schema.js` : les clés de limitation sont hachées; mises à jour atomiques à fenêtre fixe, shared state PostgreSQL multi-instance, nettoyage périodique; schéma requis désormais v2. Le rôle d’application doit avoir les droits CRUD sur `auth_rate_limit_buckets`.
- `server.js`, `routes/api-v1.js` : les formulaires Web et l’API mobile attendent la décision asynchrone du stockage partagé; IP vérifiée avant création de nouvelles clés identité pour limiter la croissance inutile.
- `db-postgres.js` et `services/postgres-schema-version.js` : readiness attend la version de schéma centrale, sans DDL.
- Le test de rendu a trouvé deux valeurs utilisées mais non transmises au template (`weeklyOvertimeByStart`, `totalOvertimeMinutes`); elles sont maintenant incluses dans `res.render`. `test/account-backup.test.js` ciblé : 6/6.
- `test/calendar-weekly-totals.test.js` réaligné sur la règle demandée : 8 h lundi + 6 h mardi, objectif 7 h/jour, produit 0 h d’heures supplémentaires nettes.
- Tests ciblés auth/API/migration : 36/36. Suite complète avant les deux dernières corrections de page/texte : 248/250 réussis, 1 échec de rendu depuis corrigé et retesté, 1 test Neon ignoré par conception. Une campagne complète finale reste nécessaire.

### Décisions et limites ouvertes

- Pas de configuration de sauvegardes fournisseur, d’accès Render/Neon, de HTTPS/HSTS réel, d’alerting hébergé ou de pilote utilisateur.
- Restent à décider/valider : identité du responsable de traitement, finalités/durées, politique de confidentialité, CGU, mentions, suppression et rétention; prestataire de paiement, moyen de paiement requis ou non durant l’essai, début de l’essai, renouvellement/résiliation, règles d’impayé; domaine et hébergement retenus.
- Décision ultérieure le 2026-12-02 : Xavier confirme le prix de 5 €/mois/personne, l’essai d’un mois complet, puis un accès gratuit de base et Premium. Voir la section de décision produit ci-dessous.

## Vérifications finales locales — 2026-12-02

- Suite finale `npm test` : **250 tests, 249 réussis, 0 échec, 1 ignoré**. L’unique test ignoré est l’intégration Neon distante; ses variables d’accès étaient absentes. Aucun accès réseau/base hébergée n’a été utilisé.
- PostgreSQL local v17.12 : migration v2 appliquée et idempotente, health check vert; sauvegarde `pg_dump` puis restauration `pg_restore` vérifiées sur jeux synthétiques, avec rapprochement des nombres de lignes et valeurs métier. Les essais de concurrence du limiteur d’authentification ont autorisé exactement 5 requêtes sur 20 lorsque la limite était 5.
- Contrôle visuel ponctuel Chrome : page de connexion locale au format bureau affichée avec sélecteurs de thème/style, champs utilisateur et mot de passe, et défilement vertical. C’est une observation limitée à la connexion; aucune authentification, page connectée, recette tactile, responsive complète ou lecteur d’écran n’a été testé. La skill `computer-use` interdit l’automatisation d’un dialogue d’authentification, donc cette partie reste une recette manuelle.
- Serveur de test SQLite et clusters PostgreSQL temporaires arrêtés; les bases, dumps et répertoires temporaires créés pour ces essais ont été supprimés. Les binaires PostgreSQL vérifiés sont conservés dans le profil local pour les prochaines recettes. Aucun listener PostgreSQL local n’est resté actif.
- Résultat local : les changements de code et migrations peuvent être repris pour une préproduction après obtention des décisions et accès requis. **Cela ne qualifie pas le service hébergé pour la production.** Migration v2 et droits de rôle, backup/PITR durable et restaurations, TLS/HSTS, alertes, exercice multi-instance hébergé, authentification navigateur/mobile, paiement et obligations légales restent sans preuve opérationnelle.

## Décision de l’offre — 2026-12-02

- Xavier confirme une formule unique à **5 €/mois/personne** et **un mois d’essai donnant accès à toute l’application**.
- Après l’essai, le mode gratuit garde la saisie des heures, la consultation de tout l’historique, les totaux de base, le style Premium et les palettes Ivoire, Nuit graphite et Brume bleue. Les autres choix de thème/style restent visibles mais désactivés. Le Premium débloque salaire/taux horaire, analyses détaillées des heures supplémentaires et tous les thèmes/styles.
- Les heures restent consultables et exportables après expiration ou résiliation; aucun effacement automatique. Cette règle produit est inscrite dans `COMMERCIALISATION.md`; aucune facturation ou paywall n’est encore implémenté.
- Restent à décider avant l’implémentation du paiement : prestataire, demande éventuelle d’une carte à l’inscription, début exact de l’essai, thème(s) inclus gratuitement, contenu précis des totaux de base, saisie permise après l’essai, renouvellement, impayé et résiliation.
