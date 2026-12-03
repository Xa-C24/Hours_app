# Hours App — interface Premium et abonnement

## Objectif

Préparer l’interface commerciale et la navigation de l’offre Hours App Premium avant toute intégration Stripe. Préserver les parcours d’authentification, les comptes existants et toutes les fonctions actuellement accessibles.

## Périmètre autorisé

- Présenter l’offre validée : 5 €/mois et premier mois d’essai offert.
- Ajouter la découverte de l’offre à la connexion et à l’inscription.
- Ajouter « Mon abonnement » au menu et à la navigation paramètres desktop/mobile.
- Préparer visuellement les futurs états et commandes d’abonnement, clairement marqués comme aperçus ou indisponibles.
- Améliorer styles, accessibilité, responsive, PWA et tests concernés.

## Garde-fous

- Aucun paiement, abonnement ou date d’essai réelle ou fictive.
- Aucun endpoint Stripe, SDK Stripe, stockage de moyen de paiement, paywall ou changement de droits.
- Aucun changement de base de données, Neon, Render, publication Git ou déploiement.
- Aucun changement du fonctionnement de connexion, inscription ou onboarding.
- Les modifications locales préexistantes, notamment authentification et récupération du code, restent préservées.

## Décisions de conception

- Conserver les pages et composants existants, les tokens de thème, Liquid Luxury et la navigation des réglages.
- Les CTA d’essai ouvrent l’inscription existante; les CTA « S’abonner » affichent un message explicite indiquant que l’essai et le paiement ne sont pas activés.
- Les états futurs et les fonctions de facturation sont des aperçus, jamais un statut présenté comme réel.
- Aucun nouvel écran public dans le cache PWA; ne mettre en cache que les scripts/styles publics nécessaires.

## Étapes

1. Cartographier les vues, le menu, la navigation desktop/mobile, Liquid Luxury, le service worker et les tests.
2. Construire les composants de présentation et la section « Mon abonnement ».
3. Valider les tests ciblés, les parcours sans authentification modifiée, les thèmes, les tailles d’écran et PWA.
4. Consigner les preuves, limites et décisions restant nécessaires avant Stripe.

## Validation finale

Présenter les captures desktop/mobile si l’environnement le permet. Attendre la validation visuelle avant toute intégration technique de Stripe.
