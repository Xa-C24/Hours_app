# Statuts de compte Hours App

| Rôle en base | Statut | Accès |
| --- | --- | --- |
| 1 (défaut) | Gratuit | Saisie, trois périodes d'historique, rapports PDF/Excel/CSV de la période d'inscription, trois thèmes. |
| 2 | Administrateur | Premium inclus sans abonnement ; seul ce rôle est administrateur. |
| 3 | Premium | Toutes les fonctionnalités Premium, sans droits administrateur. |

Les inscriptions créent toujours un compte 1. Les formulaires, sessions, préférences et sauvegardes ne peuvent pas attribuer les rôles. L'isolation des données reste inchangée pour tous les comptes, y compris les administrateurs.

SQLite met à niveau automatiquement la contrainte, en conservant les comptes et leurs sessions. PostgreSQL nécessite la migration explicite v4 (`npm run migrate:postgres:schema`) sur la base de recette identifiée et sauvegardée. La migration ne promeut personne et ne change aucun rôle existant.

Un opérateur autorisé peut attribuer le statut Premium en recette, en vérifiant d'abord l'identifiant et le nom exact, dans une transaction PostgreSQL paramétrée :

    UPDATE users SET role = 3 WHERE id = $1 AND username = $2 AND role = 1 RETURNING id, username, role;

Pour attribuer le rôle administrateur, utiliser 2 au lieu de 3. Pour révoquer, remettre role = 1 avec les mêmes critères et le rôle actuel dans la condition. Vérifier qu'une seule ligne est retournée. Le serveur lit le statut à chaque requête.

Les restrictions sont activées en recette avec `HOURS_LOCAL_FREEMIUM=1` (hors production). Un abonnement Stripe de test vérifié peut aussi donner l'accès Premium temporairement, sans modifier la colonne role. Aucun paiement réel ni activation automatique du rôle 3 en production n'est mis en place. Ne pas attribuer le rôle 3 à partir d'une simple redirection Checkout.
