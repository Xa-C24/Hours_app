# État

- Mission commencée le 2026-11-27, avec reprise du suivi `.eve/missions/hours-app-restored-verification/`.
- Branche confirmée : `security/phase1-saas-hardening`; HEAD : `72239cda35422ca1378a6f359e7258430f3522ba`; référence de récupération conservée sur `cf385d818a96ac7de0e2a268050b23a3a205528`.
- Aucun accès Neon/Render ou à une base hébergée; toutes les lignes et comptes PostgreSQL créés sont synthétiques sur clusters locaux temporaires. Aucun déploiement.
- PostgreSQL 17.12 local qualifié : migration v2 appliquée puis rejouée, health check vert, sessions hachées et compatibles legacy, limite de tentatives atomique sous concurrence; cluster arrêté après chaque essai.
- Dump/restauration v2 vérifiés sur une seconde base isolée. Comptes, clients, journée, salaire, paramètres, timer, sessions, tokens mobiles, buckets et version de migration ont été comparés; valeurs métier identiques.
- Implémentation locale en cours : hachage des nouvelles sessions web avec compatibilité des lignes legacy; limites d’authentification partagées/atomiques en PostgreSQL et SQLite; migration v2; health check lié à la version requise; correction de l’exposition des valeurs d’heures hebdomadaires au template.
- Offre SaaS confirmée le 2026-12-02 : 5 €/mois/personne, un mois d’essai complet, puis accès gratuit de base (saisie d’heures, historique complet, totaux de base, style Premium et palettes Ivoire, Nuit graphite, Brume bleue). Les autres options de thème/style restent visibles mais désactivées; toutes sont sélectionnables durant l’essai. Premium ajoute salaire/taux horaire, analyses détaillées des heures supplémentaires et tous les thèmes/styles. Historique consultable et exportable même après expiration. Prestataire et détails de facturation/essai restent à choisir.
- Documentation corrigée sur les limites du pointage, la sauvegarde, le schéma v2, les actions de sécurité, les étapes d’hébergement et l’offre confirmée.
- Suite complète finale : 250 tests, 249 réussis, 0 échec, 1 ignoré (qualification Neon réservée à une branche distante, non exécutée ici). Le test de rendu corrigé passe également dans cette suite.
- Contrôle visuel local limité à la page de connexion synthétique sur Chrome de bureau : formulaire et choix de thème/style visibles, défilement vertical. Aucun compte saisi; parcours connecté et appareil mobile restent à vérifier avec un opérateur humain.
- Le serveur HTTP SQLite temporaire a été arrêté après le contrôle visuel. Les clusters PostgreSQL, dumps, bases de recette et répertoires temporaires créés pour cette mission ont été retirés; aucun listener PostgreSQL local restant n’a été observé.
- Aucun commit ni effet externe.
- Prochaine étape : résoudre les décisions produit/juridiques avec Xavier puis obtenir les accès et preuves d’hébergement/préproduction nécessaires avant de déclarer la mise en production prête.
