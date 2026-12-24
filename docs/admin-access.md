# Rôles Hours App

La colonne users.role accepte 1 (utilisateur, par défaut) et 2 (administrateur). Les comptes existants restent utilisateurs après migration ; aucun n’est promu automatiquement. Les formulaires, sessions, préférences et sauvegardes utilisateur ne peuvent pas attribuer ce rôle.

Le rôle 2 ouvre tout le Premium sans abonnement sur son propre compte. L’isolation des données est inchangée.

SQLite ajoute la colonne au démarrage. Sur PostgreSQL, sauvegarder et identifier la base cible avant d’exécuter la migration explicite v3 avec node scripts/migrate-postgres-schema.js. Ne pas déployer le nouveau code sur une base encore en v2. La migration ne promeut personne.

Pour promouvoir, un opérateur base de données vérifie le compte par id et nom exact. Dans une transaction, modifier uniquement ce compte, par exemple sous PostgreSQL avec une requête paramétrée :

    UPDATE users SET role = 2 WHERE id = $1 AND username = $2 AND role = 1 RETURNING id, username, role;

Valider uniquement si une ligne est retournée. Pour révoquer, remettre role = 1 avec les mêmes critères et role = 2 dans la condition. Le serveur lit le rôle à chaque requête : pas besoin de redémarrer.

Le contrôle commercial Gratuit/Premium reste en recette hors production avec HOURS_LOCAL_FREEMIUM=1. La migration v3 n’a pas été appliquée à Neon.
