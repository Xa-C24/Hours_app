# Preuves

## Démarrage et périmètre

- 2026-12-02 : brief « Mission EVE — Hours App : interface commerciale et abonnement Premium » lu depuis la pièce jointe utilisateur.
- État Git initial vérifié : branche `security/phase1-saas-hardening`, HEAD `74452d02f88ab349fa86696a3c214f85ee8c6ecc`.
- Modifications antérieures de la récupération de compte et de l’adaptateur SQLite repérées et préservées.
- Recherche du dépôt : aucune référence Stripe dans le code applicatif, les dépendances, les routes ou la configuration; `COMMERCIALISATION.md` confirme qu’aucun paiement n’est activé.
- Cartographie lecture seule par agent : `views/login.ejs`, `views/register.ejs`, `views/index.ejs`, `public/theme.js`, `public/onboarding.js`, `public/liquid-luxury.css`, `public/sw.js`, `test/sw.test.js`.
- Navigation abonnement prévue via `_settingsSections` et `data-settings-target`, déjà pris en charge dans les surfaces bureau et mobile.
- Le service worker utilise une liste statique explicite; les nouveaux scripts publics éventuels doivent être ajoutés à cette liste et au test.

## Résultats

- La connexion présente l’offre sans remplacer son formulaire; l’inscription explique l’offre sans demander de carte, et la branche d’affichage du code de récupération n’affiche pas la promotion.
- Le menu de compte affiche « Mon abonnement ». La navigation vers la section est préparée pour les surfaces desktop et mobile et couverte par `test/premium-commercial-interface.test.js`.
- Capture visuelle grand écran : la page « Mon abonnement » est lisible avec le prix, le premier mois offert, les fonctions Premium, la gestion future désactivée et l’aperçu des états replié. Le modal s’ouvre et indique qu’aucun abonnement ni prélèvement ne sera créé.
- Capture visuelle petite largeur : en-tête responsive empilé et commandes du compte visibles. La page abonnement complète n’a pas été vérifiée à cette largeur.
- Le navigateur local s’est arrêté après que Computer Use n’a pas pu déterminer son URL pendant un rechargement. La vérification visuelle de l’état postérieur au dernier correctif de suppression d’un ID répété n’a donc pas été possible; test source ajouté pour verrouiller ce point.
- Les 26 tests ciblés passent après les changements d’interface; `node --check public/premium-subscription-ui.js` et `git diff --check` passent.
- Le balayage du code pour `stripe`, `checkout`, `billing portal` et `paymentintent` ne trouve aucun flux de paiement; les seules occurrences sont dans les assertions qui interdisent ces intégrations.
- Aucun commit, push, changement de branche, connexion Stripe, modification de base de données ou de droits d’accès n’a été effectué.
