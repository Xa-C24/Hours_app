# Qualification PostgreSQL 17 isolée — Hours App

## Objectif

Qualifier les migrations, l’isolation multi-utilisateur, les transactions et la sauvegarde/restauration sur PostgreSQL 17 natif Windows, avec données synthétiques et sans accès à Neon/Render.

## Préconditions et périmètre

- Branche `security/phase1-saas-hardening`, HEAD `72239cda35422ca1378a6f359e7258430f3522ba`.
- Pas de Docker, Compose, conteneur, WSL ou VM.
- Utiliser uniquement les binaires PostgreSQL 17 natifs déjà installés. À défaut, suspendre les essais moteur et demander une autorisation spécifique avant tout téléchargement/installation.
- Toute instance future devra écouter uniquement `127.0.0.1:55432`, utiliser un répertoire de données et des comptes dédiés, et ne créer aucun service Windows.
- Données et identifiants synthétiques. Neutraliser les variables PostgreSQL/Neon héritées et vérifier la destination de chaque session SQL avant toute opération significative.
- Aucun accès à Neon/Render, aucune migration réelle, aucune modification des instances ou bases préexistantes.

## Séquence

1. Vérifier l’état Git, la référence de récupération, les versions/outils PostgreSQL, les services et le port ciblé.
2. Si PostgreSQL 17 natif existe et l’isolation est prouvée, créer un cluster temporaire non-service, qualifier le schéma/migrations/rôles/tenants/transactions/dump-restore puis arrêter le processus.
3. Si les binaires manquent, fournir le plan d’installation natif et attendre l’autorisation avant téléchargement ou installation.
4. Consigner chaque résultat, les limites PostgreSQL local vs Neon et l’état Git final.
