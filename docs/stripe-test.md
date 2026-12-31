# Hours App : recette Stripe en mode test

## Perimetre

Stripe est desactive par defaut. Le pilote refuse la production, toute DATABASE_URL
et les cles live. Il utilise un nouveau fichier SQLite de recette et ecoute uniquement
sur 127.0.0.1. Ne pas importer de compte ni de sauvegarde reelle dans cette copie.

Dans le Dashboard Stripe, choisir un environnement de test, puis creer un tarif
recurrent de 5,00 EUR par mois, sans essai. Recuperer son identifiant price_.
Ne jamais coller la cle secrete dans le chat, le depot ou un fichier de configuration.

Depuis PowerShell, dans la copie de recette (le dossier est neuf a chaque phase de recette) :

```powershell
$env:PORT = '3101'
$env:NODE_ENV = 'development'
$env:HOURS_STRIPE_TEST = '1'
$env:DB_PATH = Join-Path (Join-Path $env:TEMP ('hours-stripe-test-' + [guid]::NewGuid())) 'hours-stripe-test.db'
$env:HOURS_STRIPE_TEST_PRICE = Read-Host 'Identifiant price_ du tarif Stripe test'
$secret = Read-Host 'Cle secrete Stripe TEST' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try { $env:HOURS_STRIPE_TEST_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secret.Dispose() }
try { node server.js }
finally { Remove-Item Env:HOURS_STRIPE_TEST_KEY, Env:HOURS_STRIPE_TEST_PRICE, Env:HOURS_STRIPE_TEST -ErrorAction SilentlyContinue }
```

Si DATABASE_URL est chargee, ouvrir un shell distinct sans cette variable ; ne pas
modifier une configuration Render ou Neon. Pour garder les comptes entre deux
lancements d'une meme recette, reutiliser seulement son chemin SQLite de test.

## Verification fonctionnelle

1. Ouvrir http://127.0.0.1:3101 et creer deux comptes fictifs (A et B). Tester que
   les exports de leur première période sont autorisés et les autres sont refusés. Aucun identifiant personnel n'est
   envoye a Stripe par l'application ; utiliser aussi un email fictif dans Checkout.
2. Sur A : menu utilisateur > Mon abonnement > Tester l'abonnement. Verifier le
   tarif affiche, annuler, puis revenir : A reste Gratuit. Refaire et payer avec
   un numero de carte de test documente par Stripe (jamais une carte reelle).
3. Revenir a l'application. A a acces aux exports illimités ; B reste Gratuit. Une URL de
   retour ouverte manuellement ne donne aucun droit. Recharger et redemarrer
   avec la meme base de test : A conserve son acces si Stripe confirme le statut.
4. Programmer la résiliation de A dans le portail test décrit ci-dessous, puis simuler son échéance dans Stripe. A retrouve ses limites au prochain contrôle. Verifier qu'un compte fictif
   passe a role=2 accede a Premium sans Checkout.
5. Tester une carte refusee et deux clics sur le bouton : aucun droit sans paiement,
   et la session ouverte est reutilisee. Aucun vrai produit/client/paiement.

## Limites du pilote

Le droit est relu aupres de l'API Stripe par le serveur (abonnement actif, une unite
du bon tarif et derniere facture payee, sur le client lie au compte). En cas
d'indisponibilite, les utilisateurs normaux restent sur Gratuit ; les admins ne
dependent pas de Stripe. Le retour navigateur ne declenche aucun octroi de droits.
Les webhooks et la persistance PostgreSQL de facturation restent hors périmètre ; le portail facultatif ci-dessous fonctionne uniquement en sandbox. Ce pilote ne doit pas être déployé. Le prix affiche en France doit
encore etre qualifie avec les parametres fiscaux avant mise en production.

- https://docs.stripe.com/testing
- https://docs.stripe.com/api/checkout/sessions/create
- https://docs.stripe.com/api/subscriptions/list


### Résiliation autonome (recette uniquement)
Dans le sandbox Stripe, configurer le [portail client](https://docs.stripe.com/customer-management/configure-portal) avec la résiliation en fin de période, sans changement de formule. Renseigner localement `HOURS_STRIPE_TEST_PORTAL_CONFIGURATION=bpc_…` avant le démarrage (ne pas versionner la configuration privée). Le serveur vérifie la configuration Stripe de test, son activation, la résiliation en fin de période et l'interdiction de changer de tarif ; il crée une session uniquement pour le client Stripe lié au compte authentifié. La route est protégée par session et CSRF. Aucun changement de portail réel n'est réalisé par ce code.

Vérifier après un Checkout fictif : ouvrir « Gérer ou résilier mon abonnement de test », programmer la résiliation, revenir à Hours App et vérifier que Premium reste accessible jusqu'à l'échéance ; après échéance / annulation effective, les limites Gratuit s'appliquent sans supprimer les heures. Il reste à effectuer cette recette dans un véritable sandbox Stripe avant toute mise en service réelle.
