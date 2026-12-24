# Qualification avant ouverture publique

Cette checklist distingue une version de production déjà déployée d’une ouverture à de nouveaux clients. Un contrôle local ou un HTTP 200 ne valide pas à lui seul la recette. Ne saisir que des données fictives en préproduction. Ne jamais copier d’URL de connexion ni de données réelles dans les preuves.

| Contrôle | Critère de passage et preuve à relever |
| --- | --- |
| Version reproductible | Noter le SHA, la version de Node et le résultat de `npm ci --omit=dev` sur Render, puis vérifier que le déploiement sert ce SHA. Le fichier render.yaml n'actualise pas à lui seul un service Render configuré manuellement. |
| Application et Neon | Depuis la préproduction, obtenir `GET /healthz` en 200 avec le schéma requis ; confirmer que le rôle applicatif ne peut pas modifier le schéma. Appliquer les migrations séparément avec le rôle prévu. |
| Parcours courant | Créer deux comptes fictifs, saisir des heures, reprendre le chrono après reconnexion, vérifier les exports, la déconnexion et l'absence de données de l'autre compte. Refaire le parcours sur mobile et après mise à jour du service worker. |
| Continuité | Examiner la politique de sauvegarde Neon, restaurer sur une branche isolée et chronométrer. Conserver la procédure de retour à la version précédente et vérifier sa compatibilité avec le schéma avant déploiement. |
| Supervision et incidents | Identifier le destinataire des alertes, tester une alerte sur un incident préproduction et relever l'heure, le diagnostic et la remise en service. Distinguer réveil du service Render et panne durable. |
| Offre payante | Ne pas ouvrir les paiements tant que le parcours en mode test, les événements reçus en double, l'échec et la résiliation n'ont pas été vérifiés. Confirmer l'accès aux données après expiration. Un écran d'abonnement ne prouve pas un paiement. |

**Décision :** noter séparément le GO de la version déjà hébergée, le GO d'ouverture publique et le GO de facturation. Une preuve absente reste à vérifier. Aucune action sur le service ou sur les comptes de production ne fait partie de cette recette locale.
## Recette Neon de préproduction

1. Dans Neon, identifier la branche de recette isolée et vide du projet `App_Hours`. Ne pas prendre une branche contenant ou héritant de données professionnelles. Les écritures de recette ne doivent être possibles que sur cette branche. Ne pas réutiliser la configuration Render de production.
2. Préparer les quatre variables du [test M01](tenant-isolation-migration.md#isolated-integration-test) dans un processus de recette, via le gestionnaire de secrets. Exécuter `node --test test/postgres-tenant-isolation.test.js`. Les preuves attendues sont le succès du test réel Neon (pas « ignoré »), la preuve projet/branche/endpoint, et la confirmation de l'absence de données applicatives existantes.
3. Démarrer Hours App depuis le SHA à valider sur cette base de recette vérifiée, avec la configuration de préproduction et un répertoire dédié pour les sauvegardes. Vérifier `/healthz`, puis créer deux comptes fictifs en session séparée. Ajouter à chacun un client et une journée de même date mais avec des commentaires différents. Vérifier que chacun voit ses données, qu'un accès croisé est refusé et que la déconnexion du premier ne coupe pas la session du second.
4. Exporter le CSV et une sauvegarde JSON depuis le premier compte. Vérifier que le jour exporté est exact, que les marques du second sont absentes et que celui-ci ne peut ni ouvrir ni restaurer le fichier du premier. Supprimer uniquement la journée fictive du premier, restaurer sa sauvegarde via l'aperçu et vérifier la date, le contenu et l'absence de mutation chez le second.
5. Pour la restauration du service, produire un dump **de recette** et le restaurer vers une seconde base de recette vide et distincte. Noter la durée et comparer le schéma et les enregistrements fictifs, sans copier leurs jetons ni les identifiants de connexion dans le suivi. L'exercice local ne valide ni le plan de restauration du fournisseur ni un éventuel point de reprise de production.

Attention : un ancien JSON généré depuis PostgreSQL dans un fuseau à l'est d'UTC peut déjà contenir des dates décalées. Le correctif n'identifie pas ces fichiers et ne doit pas tenter de les corriger automatiquement ; réexporter depuis la base ou comparer les jours avant de restaurer un ancien fichier.

### Preuves de la répétition locale du 11 décembre 2026

- Base : PostgreSQL 17.12 écoutant uniquement sur loopback, schéma v2, deux comptes fictifs, application HTTP locale, processus Node en fuseau Europe/Paris. Santé : 200. Cookies distincts, stockage des sessions haché et déconnexion indépendante.
- Avant correction : journée du 2 octobre exportée au 1er ; restauration refusée en HTTP 500, transaction annulée par le contrôle final. Après correction : date du 2 octobre identique en lecture, à l'export JSON et à la restauration ; contenu rétabli, second compte intact, accès croisés et rejeu du jeton de restauration refusés.
- Export CSV limité au bon compte. Dump de 27 510 octets restauré dans une seconde base : même version de schéma, mêmes comptes, clients et marqueurs des journées, même nombre de sessions. Cluster arrêté et jeux synthétiques temporaires nettoyés.
- Tests : 263 réussis, 0 échec, 1 ignoré (Neon Branch_Test), dont trois nouveaux contrôles en Europe/Paris, UTC et America/New_York.
- Verdict : GO local pour ces parcours. Recette Neon distante non exécutée, faute de paramètres vérifiés pour Branch_Test. Aucun accès à la production, aucun déploiement.
