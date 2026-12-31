const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

test("active authentication views preserve their POST endpoints, field names and CSRF tokens", () => {
  const login = read("views/login.ejs");
  const register = read("views/register.ejs");
  const recovery = read("views/forgot-password.ejs");
  assert.match(login, /action="\/login" method="post"/);
  assert.match(login, /name: "username"/);
  assert.match(login, /name: "password"/);
  assert.match(register, /action="\/register" method="post"/);
  assert.match(register, /name: "username"/);
  assert.match(register, /name: "password"/);
  assert.doesNotMatch(register, /name="email"/i, "email must not become mandatory before M03-B");
  assert.match(recovery, /action="\/forgot-password" method="post"/);
  for (const name of ["username", "recoveryCode", "newPassword", "confirmPassword"]) {
    assert.match(recovery, new RegExp(`name: "${name}"`));
  }
  for (const view of [login, register, recovery]) {
    assert.match(view, /name="_csrf" value="<%= csrfToken %>"/);
    assert.match(view, /data-auth-form/);
  }
});

test("shared appearance partial exposes the five styles and all eleven palettes", () => {
  const appearance = read("views/partials/auth-appearance.ejs");
  const themeBlock = appearance.split("const authThemes = ")[1].split(";")[0];
  const themeValues = [...themeBlock.matchAll(/\["([a-z-]+)",\s*"[^"]+"\]/g)].map((match) => match[1]);
  const styleBlock = appearance.split("const authStyles = ")[1].split(";")[0];
  const styleValues = [...styleBlock.matchAll(/\["([a-z-]+)",\s*"[^"]+"\]/g)].map((match) => match[1]);
  assert.equal(new Set(themeValues).size, 11);
  assert.ok(themeValues.includes("robot"));
  assert.deepEqual(styleValues, ["premium", "liquid-luxury", "robot", "retro", "medieval"]);
});

test("prototype screen is isolated, clearly marked, and cannot submit or send requests", () => {
  const prototype = read("views/prototypes/auth-flows.ejs");
  assert.match(prototype, /Prototype statique/);
  assert.match(prototype, /aucun courriel envoyé/i);
  assert.doesNotMatch(prototype, /<form\b|fetch\s*\(|XMLHttpRequest|action="\/(?:login|register|forgot-password)/i);
  assert.equal((prototype.match(/<button type="button" disabled>/g) || []).length, 5);
  assert.equal((prototype.match(/<section class="login-card login-card-premium auth-prototype-card"/g) || []).length, 5);
  for (const label of ["Vérification de l’adresse e-mail", "Renvoi du lien de vérification", "Mot de passe oublié", "Nouveau mot de passe", "Changement d’adresse e-mail"]) {
    assert.ok(prototype.includes(label));
  }
  for (const view of ["views/login.ejs", "views/register.ejs", "views/forgot-password.ejs"]) {
    assert.doesNotMatch(read(view), /auth-flows\.ejs|prototypeResendEmail|prototypeResetEmail/);
  }
});

test("shared messages, fields, and submit controls provide accessible state hooks", () => {
  const feedback = read("views/partials/auth-feedback.ejs");
  const field = read("views/partials/auth-field.ejs");
  const submit = read("views/partials/auth-submit.ejs");
  const script = read("public/auth-ui.js");
  assert.match(feedback, /role="<%= kind === 'success' \? 'status' : 'alert' %>"/);
  assert.match(field, /aria-describedby/);
  assert.match(field, /data-password-toggle/);
  assert.match(submit, /data-loading-label/);
  assert.match(script, /aria-busy/);
  assert.match(script, /button\.disabled = true/);
});

test("auth styles cover narrow screens, keyboard focus and reduced motion", () => {
  const css = read("public/auth-ui.css");
  assert.match(css, /@media \(max-width: 360px\)/);
  assert.match(css, /@media \(max-width: 700px\)/);
  assert.match(css, /@media \(max-height: 520px\) and \(orientation: landscape\)/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("new shared auth assets are included in a fresh service-worker cache", () => {
  const sw = read("public/sw.js");
  assert.match(sw, /hours-static-v50/);
  assert.match(sw, /"\/auth-ui\.css"/);
  assert.match(sw, /"\/auth-ui\.js"/);
});

test("password fields use one consistent inline eye and suppress Edge's native duplicate", () => {
  const css = read("public/auth-ui.css");
  assert.match(css, /input::-ms-reveal\s*\{\s*display: none !important;/);
  assert.match(css, /button\[data-password-toggle\]\s*\{\s*position: absolute;[\s\S]*?display: inline-flex !important;/);
  assert.match(css, /padding-inline-end: 3\.25rem !important;/);
  assert.match(read("views/partials/auth-field.ejs"), /data-password-slash/);
  const script = read("public/auth-ui.js");
  assert.match(script, /toggle\.dataset\.passwordVisible = String\(visible\)/);
  for (const view of ["login","register","forgot-password"]) {
    assert.match(read("views/" + view + ".ejs"), /auth-ui\.css\?v=m03-f1-8/);
    assert.match(read("views/" + view + ".ejs"), /auth-ui\.js\?v=password-eye-2/);
  }
});

test("Rétro Gaming keeps its stored key and has a dedicated compact auth type scale", () => {
  assert.match(read("views/partials/auth-appearance.ejs"), /\["retro", "Rétro Gaming"\]/);
  const index = read("views/index.ejs");
  assert.equal((index.match(/<option value="retro">Rétro Gaming<\/option>/g)||[]).length,4);
  const css = read("public/auth-ui.css");
  assert.match(css, /:root\[data-style="retro"\] body\.auth-premium-page \.login-tabs \.login-tab \{\s*font-size: 0\.74rem;/);
  assert.match(css, /:root\[data-style="retro"\] body\.auth-premium-page \.auth-feedback \{\s*font-size: 0\.68rem;/);
});

test("auth navigation links remain directly clickable and the recovery code can wrap", () => {
  const links = read("views/partials/auth-navigation.ejs");
  assert.doesNotMatch(links, /data-ripple/);
  const css = read("public/auth-ui.css");
  assert.match(css, /\.auth-navigation-item a \{\s*display: inline-block;/);
  assert.match(css, /\.recovery-code-value \{\s*white-space: normal;\s*overflow-wrap: anywhere;/);
});
