const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ejs = require("ejs");
const premiumOffer = require("../services/premium-offer");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("login presents Premium without changing the existing login form", async () => {
  const html = await ejs.renderFile(path.join(root, "views/login.ejs"), {
    formData: { username: "" },
    success: "",
    error: "",
    csrfToken: "csrf-fixture", premiumOffer,
  });

  assert.match(html, /form action="\/login" method="post"/);
  assert.match(html, /role="tab" id="login-connexion-tab" aria-selected="true"/);
  assert.match(html, /role="tab" id="login-premium-tab" aria-selected="false"/);
  assert.match(html, /data-login-panel="premium" hidden>/);
  assert.match(html, /data-login-panel="login">/);
  assert.match(html, /name="_csrf" value="csrf-fixture"/);
  assert.match(html, /Créer mon compte gratuit/);
  assert.match(html, /href="\/register"/);
  assert.match(html, /5 €[\s\S]*?Accès gratuit sans carte/);
  assert.match(html, /data-premium-offer-open/);
  assert.match(html, /paiement[^<]*n.est pas encore activé/i);
});

test("registration explains Premium but keeps signup card-free and recovery view quiet", async () => {
  const viewPath = path.join(root, "views/register.ejs");
  const signupHtml = await ejs.renderFile(viewPath, {
    formData: { username: "new-user" },
    success: "",
    error: "",
    csrfToken: "csrf-fixture", premiumOffer,
    recoveryCode: "",
  });
  const recoveryHtml = await ejs.renderFile(viewPath, {
    formData: { username: "new-user" },
    success: "",
    error: "",
    csrfToken: "csrf-fixture", premiumOffer,
    recoveryCode: "recovery-code-fixture",
  });

  assert.match(signupHtml, /form action="\/register" method="post"/);
  assert.match(signupHtml, /name="_csrf" value="csrf-fixture"/);
  assert.match(signupHtml, /Accès gratuit sans carte/);
  assert.match(signupHtml, /Aucune carte bancaire n’est demandée/);
  assert.match(signupHtml, /data-premium-offer-open/);
  assert.doesNotMatch(signupHtml, /name="(?:card|paymentMethod|stripeToken)"/i);
  assert.match(recoveryHtml, /data-recovery-code/);
  assert.doesNotMatch(recoveryHtml, /premium-register-note/);
});

test("subscription navigation opens matching desktop and mobile panels", async () => {
  const view = read("views/index.ejs");
  const content = await ejs.renderFile(path.join(root, "views/partials/premium-subscription-content.ejs"), { premiumOffer });

  assert.match(view, /data-settings-target="subscription"/);
  assert.match(view, /data-settings-section="subscription" hidden/);
  assert.match(view, /section\.key === "subscription"/);
  assert.match(view, /data-settings-section="<%= section\.key %>"/);
  assert.match(content, /Hours App Premium/);
  assert.match(content, /aria-label="Gestion de l’abonnement"/);
  assert.doesNotMatch(content, /id="premiumManagementTitle"/);
  assert.match(content, /5 €[\s\S]*?par mois/);
  assert.match(content, /data-premium-offer-open/);
  assert.match(content, /Aperçu des futurs états/);
  assert.match(content, /Ces libellés sont des exemples d’interface, sans lien avec votre compte/);
  for (const futureState of ["Aucun abonnement", "Abonnement actif", "Abonnement expiré", "Abonnement résilié", "Paiement en attente", "Paiement échoué"]) {
    assert.ok(content.includes(futureState), `future state preview contains ${futureState}`);
  }
  assert.match(content, /disabled>Gérer le moyen de paiement/);
  assert.match(content, /disabled>Télécharger les factures/);
  assert.match(content, /disabled>Résilier/);
});

test("subscription information dialog is local UI only and never simulates payment", () => {
  const ui = read("public/premium-subscription-ui.js");
  const dialog = read("views/partials/premium-offer-dialog.ejs");

  assert.match(ui, /showModal/);
  assert.match(dialog, /Aucun abonnement ni prélèvement ne sera créé/);
  assert.doesNotMatch(ui, /fetch\(|XMLHttpRequest|stripe\.com|checkout\.sessions/i);
  assert.doesNotMatch(dialog, /method="post"|checkout\.stripe\.com/i);
});

test("the displayed offer uses one EUR monthly price and does not activate billing", () => {
  assert.equal(premiumOffer.priceCents, 500);
  assert.equal(premiumOffer.currency, "EUR");
  assert.equal(premiumOffer.interval, "month");
  assert.equal(premiumOffer.hasTrial, false);
  assert.equal(premiumOffer.monthlyPrice, "5 \u20ac");
  assert.equal(Object.isFrozen(premiumOffer), true);
  assert.match(read("server.js"), /app\.locals\.premiumOffer\s*=\s*require/);
});
