# Préparation de l’offre mensuelle — indépendants

État au 2 décembre 2026 : préparation locale, aucune activation de paiement ni mise en production. Offre validée par Xavier : une formule à 5 €/mois par personne, avec un mois d’essai donnant accès à toute l’application. À l’issue de l’essai, l’accès gratuit conserve la saisie des heures, l’historique complet, les totaux de base, le style Premium et les palettes Ivoire, Nuit graphite et Brume bleue. Les autres thèmes et styles restent visibles comme aperçu, mais ne peuvent pas être sélectionnés. La formule payante débloque le salaire et le taux horaire, les analyses détaillées des heures supplémentaires ainsi que toutes les palettes et tous les styles. Pendant l’essai, toutes les options sont sélectionnables. Les données saisies restent consultables et exportables même après la fin de l’essai ou de l’abonnement. Les clients suivis ne sont pas les titulaires de l’abonnement. Prestataire et modalités de facturation restent à choisir.

## Lot réalisé : premières protections

- Brouillons du formulaire séparés par compte authentifié, client et date. Les anciennes clés sans propriétaire restent présentes mais ne sont pas reprises automatiquement. Cette séparation évite les collisions applicatives ; elle ne chiffre pas le stockage du navigateur et ne protège pas contre une personne ayant accès au profil navigateur.
- PostgreSQL distant : certificat vérifié ; détection des hôtes locaux par nom exact et non recherche dans toute la chaîne de connexion. Les options TLS incompatibles sont refusées sans afficher les identifiants. Pour une autorité privée, configurer NODE_EXTRA_CA_CERTS au lancement de Node. Connexion réelle non testée.
- Le choix de PostgreSQL ne charge plus SQLite et n’initialise plus ses fichiers.
- Tests : séparation de deux comptes, anciens brouillons, TLS distant, faux localhost, options TLS interdites, sélection exclusive de l’adaptateur.

## Bloquants avant commercialisation

| Priorité | Travail | Preuve attendue |
| --- | --- | --- |
| Critique | Audit complet de l’isolation comptes/API/exports/paramètres et caches navigateur | Deux comptes de test ne peuvent jamais lire ou modifier les données de l’autre, même avec un identifiant forgé |
| Critique | Sauvegarde et restauration de la base de production | Restauration sur une base isolée et comparaison des comptes, clients et journées ; objectifs de perte et délai de reprise définis |
| Important | Recetter le pointage | L’état du timer est persisté côté serveur; vérifier reprise après fermeture, concurrence entre onglets/appareils, changements de date et fuseau sur les navigateurs et appareils retenus |
| Critique | Vérifier le TLS avec l’hébergement retenu | Connexion authentifiée avec certificat vérifié ; aucun contournement en cas d’échec |
| Réalisé localement | Protection contre les tentatives de connexion | Compteurs atomiques partagés par PostgreSQL, et hachés avant stockage; vérifier la migration v2 et les limites sur l’hébergement choisi |
| Dette technique | Validation responsive et parcours de bout en bout | Inscription, pointage, correction, export sur téléphone et ordinateur ; vérification visuelle Robot encore incomplète |

## Abonnement mensuel à construire

1. **Décidé** : une offre unique par personne à 5 €/mois, un mois d’essai complet, puis un accès gratuit de base avec les fonctions et limites décrites ci-dessus. Les palettes gratuites sont Ivoire, Nuit graphite et Brume bleue. Les données restent conservées, consultables et exportables. À préciser avant codage : déclenchement de l’essai, demande ou non d’un moyen de paiement au départ, définition des totaux de base et comportement de saisie après expiration.
2. Rattacher l’abonnement à l’identifiant stable du compte, jamais au nom d’un client suivi ni à un état du navigateur.
3. Enregistrer côté serveur : identifiants externes de client et d’abonnement, statut, fin de période et résiliation programmée. Stocker les événements reçus avec un identifiant unique.
4. N’activer l’accès payé qu’après notification de paiement vérifiée côté serveur. Une page de retour « succès » ne prouve pas le paiement. Tester doublons, événements en retard et événements hors ordre.
5. Prévoir les parcours essai, abonnement actif, impayé, résiliation et réactivation. Après expiration ou fin d’abonnement, appliquer l’accès gratuit défini ci-dessus sans supprimer les heures; conserver la lecture et l’export de tout l’historique. Définir le sort des nouvelles saisies et des fonctions Premium pour chaque statut.
6. Préparer une page Compte et abonnement : état réel, prochaine échéance, gestion et résiliation via le prestataire retenu. Aucun numéro de carte stocké dans l’application.
7. Tester en environnement de paiement de test avant toute activation réelle, avec autorisation précise du prestataire et de la destination réseau.

## Mise sur le marché

- Préparer présentation de l’offre, aide, contact support et démonstration sur données fictives.
- Faire valider les documents contractuels, la confidentialité et les règles de conservation adaptés à l’activité et au marché visés. Ce document ne constitue pas une validation juridique.
- Documenter supervision, procédure d’incident, mise à jour et retour arrière.
- Pilote avec quelques utilisateurs explicitement invités après levée des bloquants ; collecte de retours autorisée et limitée.

## Limites de cette préparation

L’application a été examinée de façon ciblée et un cluster PostgreSQL 17.12 temporaire a servi à la migration et à une restauration de données synthétiques. Aucune donnée métier réelle n’a été lue. L’audit exhaustif de toutes les routes, les mesures de charge, la configuration TLS de l’hébergement et la qualification de la base de production restent à faire. La présence de protections CSRF, de hachage des mots de passe et de filtres par utilisateur ne prouve pas à elle seule la sécurité de l’ensemble.
