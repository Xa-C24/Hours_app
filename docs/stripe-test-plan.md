# Abonnement Hours App : recette en environnement de test uniquement

- Offre annoncée : 5 € par mois après un premier mois offert. Aujourd’hui, la page renseigne sur une offre ; elle ne crée ni essai, ni paiement, ni restriction d’accès.
- Le mode local HOURS_LOCAL_FREEMIUM=1 vérifie le mode Gratuit, sans encaissement. La production reste inchangée tant que Stripe ne fournit pas un droit Premium vérifié.
- Utiliser un produit et un prix de test exclusivement ; séparer les clés de test de leur équivalent live. Ne pas relier le checkout à Render en production. L’identité du compte et le prix doivent être déterminés par le serveur, pas le navigateur.
- Contrôler en environnement de test : paiement accepté et refusé, résiliation immédiate et à échéance, reconnexion et factures. Utiliser une horloge de test pour simuler une échéance sans attendre un mois.
- Webhooks : vérifier la signature sur le corps brut avant traitement ; rejouer les doublons et traiter les événements hors ordre. Un retour navigateur ne prouve pas un paiement. Un compte ne doit jamais pouvoir consulter l’abonnement ou la facture d’un autre.

Sources Stripe : [Essais](https://docs.stripe.com/billing/subscriptions/trials), [Horloges de test](https://docs.stripe.com/billing/testing/test-clocks), [Webhooks](https://docs.stripe.com/webhooks).
