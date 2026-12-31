"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const os = require("node:os");
const { createStripeTest, readStripeTestConfig } = require("../services/stripe-test");
const { createAccountAccess } = require("../services/account-access");

const config = { key: "sk_test_dummy", price: "price_premium", origin: "http://127.0.0.1:3101" };
const price = { id: config.price, livemode: false, active: true, type: "recurring", currency: "eur", unit_amount: 500,
  recurring: { interval: "month", interval_count: 1 } };
const customer = "cus_mock";
const portalConfiguration = { id:"bpc_test", livemode:false, active:true, features:{subscription_cancel:{enabled:true,mode:"at_period_end"},subscription_update:{enabled:false}} };
const portalSession = {id:"bps_mock",object:"billing_portal.session",configuration:portalConfiguration.id,livemode:false,customer,return_url:config.origin+"/",url:"https://billing.stripe.com/p/session?secret=test_mock"};

const session = { id: "cs_test_checkout", livemode: false, customer, mode: "subscription", status: "open",
  url: "https://checkout.stripe.com/c/pay/cs_test_checkout" };
const paid = { id: "sub_mock", livemode: false, customer, status: "active",
  latest_invoice: { status: "paid", livemode: false, customer },
  items: { has_more: false, data: [{ quantity: 1, price }] } };

function fixture(data = {}) {
  const calls = [];
  let binding = data.binding || { token: "fictional-install-account-token", customer: null };
  const enabled = createStripeTest({ config: {...config,...(data.portalEnabled ? {portalConfiguration:portalConfiguration.id}: {})},
    store: {
      get: (name) => name === "alice" ? binding : null,
      ensure: (name) => { assert.equal(name, "alice"); return binding; },
      bind: (name, token, id) => {
        assert.equal(name, "alice");
        assert.equal(token, binding.token);
        binding = { token, customer: id };
        return id;
      },
    },
    fetchApi: async (target, options) => {
      const url = new URL(target);
      assert.equal(url.origin, "https://api.stripe.com");
      const route = url.pathname;
      calls.push({ route, search: url.searchParams, options });
      if (route === "/v1/prices/price_premium") return Response.json(data.price ?? price);
      if (route === "/v1/customers") return Response.json({ id: customer, livemode: false });
      if (route === "/v1/subscriptions") {
        assert.equal(url.searchParams.get("customer"), customer);
        return data.online === false ? new Response("", { status: 503 }) :
          Response.json({ has_more: false, data: data.subscriptions || [] });
      }
      if (route === "/v1/billing_portal/configurations/"+portalConfiguration.id) return Response.json(data.portalConfig ?? portalConfiguration);
      if (route === "/v1/billing_portal/sessions") return Response.json(data.portalSession ?? portalSession);
      if (route === "/v1/checkout/sessions" && options.method === "GET") return Response.json({ data: data.sessions || [] });
      if (route === "/v1/checkout/sessions" && options.method === "POST") return Response.json(data.session ?? session);
      throw new Error("Unmocked Stripe request");
    },
  });
  return { ...enabled, calls };
}

test("Stripe pilot is opt-in and rejects production, PostgreSQL, shared DB and live keys", () => {
  const env = {
    HOURS_STRIPE_TEST: "1", DB_PATH: path.join(os.tmpdir(), "hours-stripe-test-recipe", "hours-stripe-test.db"),
    HOURS_STRIPE_TEST_KEY: "sk_test_dummy", HOURS_STRIPE_TEST_PRICE: "price_premium", PORT: "3101",
  };
  assert.deepEqual(readStripeTestConfig(env), config);
  assert.equal(readStripeTestConfig({ ...env, HOURS_STRIPE_TEST: "0" }), null);
  for (const bad of [{ NODE_ENV: "production" }, { DATABASE_URL: "postgres://example.invalid/db" },
    { DB_PATH: "data/hours.db" }, { HOURS_STRIPE_TEST_KEY: "sk_live_dummy" }, { PORT: "3101wrong" }]) {
    assert.throws(() => readStripeTestConfig({ ...env, ...bad }));
  }
});

test("sandbox portal accepts only configured customer, safe cancellation rules and Stripe redirect", async () => {
  const binding={token:"fictional-token",customer};
  const f=fixture({binding,portalEnabled:true});
  assert.equal(f.hasPortalCustomer("alice"),true);
  assert.equal(f.hasPortalCustomer("bob"),false);
  assert.equal(await f.portal("bob"),null);
  assert.equal(f.calls.length,0);
  assert.equal(await f.portal("alice"),portalSession.url);
  const post=f.calls.at(-1);
  assert.equal(post.route,"/v1/billing_portal/sessions");
  assert.equal(post.options.body.get("customer"),customer);
  assert.equal(post.options.body.get("configuration"),portalConfiguration.id);
  assert.equal(post.options.body.get("return_url"),config.origin+"/");
  assert.equal(await fixture({binding}).portal("alice"),null);
  for (const invalid of [{livemode:true},{active:false},{features:{subscription_cancel:{enabled:true,mode:"immediately"},subscription_update:{enabled:false}}}]) {
    const bad=fixture({binding,portalEnabled:true,portalConfig:{...portalConfiguration,...invalid}});
    await assert.rejects(()=>bad.portal("alice"),/not safe/);
    assert.equal(bad.calls.length,1);
  }
  for(const invalid of [{customer:"cus_other"},{livemode:true},{url:"https://evil.invalid/"},{return_url:"https://evil.invalid/"}]){
    await assert.rejects(()=>fixture({binding,portalEnabled:true,portalSession:{...portalSession,...invalid}}).portal("alice"),/Invalid Stripe test portal/);
  }
});

test("Checkout verifies EUR 5 monthly, sends no account identity and fixes both return URLs", async () => {
  const f = fixture();
  assert.equal(await f.checkout("alice"), session.url);
  const c = f.calls.find((c) => c.route === "/v1/customers");
  assert.match(c.options.headers["Idempotency-Key"], /^hours-test-customer-/);
  assert.deepEqual([...c.options.body.keys()], ["metadata[integration]"]);
  const checkout = f.calls.at(-1).options;
  assert.equal(checkout.body.get("mode"), "subscription");
  assert.equal(checkout.body.get("line_items[0][price]"), price.id);
  assert.equal(checkout.body.get("subscription_data[trial_period_days]"), null);
  assert.equal(checkout.body.get("success_url"), config.origin + "/billing/test/result");
  assert.equal(checkout.body.get("cancel_url"), config.origin + "/billing/test/cancel");
});

test("Purchase refuses incorrect prices before creating any customer or session", async () => {
  for (const invalid of [{ unit_amount: 550 }, { currency: "usd" }, { livemode: true },
    { recurring: { interval: "year", interval_count: 1 } }, { active: false }]) {
    const f = fixture({ price: { ...price, ...invalid } });
    await assert.rejects(() => f.checkout("alice"), /Invalid Stripe test price/);
    assert.equal(f.calls.length, 1);
  }
});

test("Checkout is reused during retries and blocked for a customer with a nonterminal subscription", async () => {
  const binding = { token: "token-a", customer };
  const open = fixture({ binding, sessions: [session] });
  assert.equal(await open.checkout("alice"), session.url);
  assert.equal(open.calls.some((c) => c.options.method === "POST"), false);
  for (const status of ["active", "incomplete", "past_due"]) {
    const f = fixture({ binding, subscriptions: [{ ...paid, status }] });
    assert.equal(await f.checkout("alice"), null);
    assert.equal(f.calls.some((c) => c.options.method === "POST"), false);
  }
});

test("API alone decides access for the bound account; canceled and unpaid lose Premium", async () => {
  const binding = { token: "token-a", customer };
  assert.equal(await fixture({ binding, subscriptions: [paid] }).hasPremium("alice"), true);
  assert.equal(await fixture({ binding, subscriptions: [paid] }).hasPremium("bob"), false);
  for (const item of [{ status: "canceled" }, { status: "trialing" }, { livemode: true },
    { customer: "cus_other" }, { latest_invoice: { ...paid.latest_invoice, status: "open" } }]) {
    assert.equal(await fixture({ binding, subscriptions: [{ ...paid, ...item }] }).hasPremium("alice"), false);
  }
  assert.equal(await fixture({ binding, online: false }).hasPremium("alice"), false);
});

test("renewal, failed collection, recovery and end-of-period cancellation", async () => {
  const renewal = { ...paid, latest_invoice: { ...paid.latest_invoice, id: "in_renewal" } };
  const data = { binding: { token: "token-a", customer }, subscriptions: [renewal] };
  const billing = fixture(data);
  assert.equal(await billing.hasPremium("alice"), true);
  for (const status of ["past_due", "unpaid", "incomplete", "paused"]) {
    data.subscriptions = [{ ...renewal, status }];
    assert.equal(await billing.hasPremium("alice"), false, status);
  }
  data.subscriptions = [{ ...renewal, cancel_at_period_end: true }];
  assert.equal(await billing.hasPremium("alice"), true);
  data.subscriptions = [{ ...renewal, status: "canceled" }];
  assert.equal(await billing.hasPremium("alice"), false);
});

test("Checkout rejects foreign, non-test and unexpected redirect responses", async () => {
  for (const invalid of [{ customer: "cus_someone" }, { livemode: true }, { url: "https://example.invalid/pay" }]) {
    const f = fixture({ session: { ...session, ...invalid } });
    await assert.rejects(() => f.checkout("alice"), /Invalid Stripe test checkout/);
  }
});

test("Complimentary admin never calls Stripe and regular users require a verified entitlement", async () => {
  const get = createAccountAccess({ restrictFreePlan: true, loadRole: (name) => name === "root" ? 2 : 1,
    hasPaidPremium: (name) => { assert.notEqual(name, "root"); return name === "paid"; } });
  assert.deepEqual(await get("root"), { role: "admin", premiumFeaturesAvailable: true });
  assert.deepEqual(await get("paid"), { role: "premium", premiumFeaturesAvailable: true });
  assert.deepEqual(await get("free"), { role: "user", premiumFeaturesAvailable: false });
});

test("real Hours App HTTP with fake Stripe: authenticated Checkout, paid owner only, cancellation revokes access", async () => {
  const fs = require("node:fs/promises");
  const temp = await fs.realpath(os.tmpdir());
  const fixture = await fs.mkdtemp(path.join(temp, "hours-stripe-test-"));
  const originalFetch = global.fetch;
  let stage = "unpaid", server, db, stripeCalls = 0;
  try {
    delete process.env.DATABASE_URL;
    Object.assign(process.env, {
      NODE_ENV: "test", PORT: "3101", HOURS_STRIPE_TEST: "1",
      HOURS_STRIPE_TEST_KEY: "sk_test_dummy", HOURS_STRIPE_TEST_PRICE: config.price, HOURS_STRIPE_TEST_PORTAL_CONFIGURATION:portalConfiguration.id,
      DB_PATH: path.join(fixture, "hours-stripe-test.db"), ACCOUNT_BACKUP_DIR: path.join(fixture, "backups"),
    });
    global.fetch = async (target, options) => {
      const url = new URL(target);
      assert.equal(url.origin, "https://api.stripe.com", "no external call is made");
      stripeCalls++;
      switch (url.pathname) {
        case "/v1/prices/price_premium": return Response.json(price);
        case "/v1/customers": return Response.json({ id: customer, livemode: false });
        case "/v1/subscriptions": return Response.json({ has_more: false, data:
          stage === "unpaid" ? [] : [{ ...paid, status: stage }] });
        case "/v1/billing_portal/configurations/"+portalConfiguration.id: return Response.json(portalConfiguration);
        case "/v1/billing_portal/sessions": {assert.equal(options.body.get("customer"),customer);return Response.json(portalSession);}
        case "/v1/checkout/sessions":
          return Response.json(options.method === "GET" ? { data: [] } : session);
        default: throw new Error("Unmocked Stripe request");
      }
    };
    db = require("../db");
    const a = "a".repeat(64), b = "b".repeat(64);
    for (const [username, token] of [["alice", a], ["bob", b]]) {
      db.createUser({ username, password_salt: "fixture", password_hash: "fixture", recovery_code_salt: null, recovery_code_hash: null });
      db.upsertSession({ token, username, expires_at_ms: Date.now() + 60000 });
    }
    const client = db.createClient("alice", { company_name: "Client fictif" });
    const cb = db.createClient("bob", { company_name: "Autre client fictif" });
    const { app } = require("../server");
    server = await new Promise((resolve, reject) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
      s.once("error", reject);
    });
    const base = "http://127.0.0.1:" + server.address().port;
    const get = (route, token) => originalFetch(base + route, {
      redirect: "manual", headers: token ? { cookie: "hours_session=" + token } : {},
    });
    const {createFreemiumPolicy,shiftPeriod} = require("../services/freemium-policy");
    const testMonth = shiftPeriod(createFreemiumPolicy({now:new Date()}).currentPeriod,-1);
    const exportRoute = (m) => "/export.csv?month="+testMonth+"&clientId=" + m.id;
    assert.equal((await get(exportRoute(client), a)).status, 403);
    const page = await get("/?month="+testMonth+"&clientId=" + client.id, a);
    const csrf = page.headers.getSetCookie().find((v) => v.startsWith("hours_csrf="))?.split(";")[0];
    const html = await page.text();
    assert.ok(csrf);
    assert.match(html, /action="\/billing\/test\/checkout"/);
    assert.match(html, /data-dashboard-action="entry"[^>]*>\s*<span[^>]*>[^<]*<\/span>\s*<strong>Saisir une journée<\/strong>/);
    const post = (body, route="/billing/test/checkout") => originalFetch(base + route, {
      method: "POST", redirect: "manual",
      headers: { cookie: "hours_session=" + a + "; " + csrf, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    });
    assert.equal((await post({})).status, 403);
    assert.equal(stripeCalls, 0);
    const result = await post({ _csrf: csrf.split("=")[1], username: "bob", price: "price_wrong" });
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), session.url);
    assert.match(await (await get("/billing/test/result?paid=1", a)).text(), /ne confirme pas/);
    stage = "active";
    assert.match(await (await get("/billing/test/result", a)).text(), /Premium actif/);
    async function checkDashboard(premium) {
      const response = await get("/?month="+testMonth+"&clientId=" + client.id, a);
      assert.equal(response.status, 200);
      const dashboard = await response.text();
      const start = dashboard.indexOf("<h3>Mes heures</h3>");
      const end = dashboard.indexOf("</section>", start);
      assert.ok(start >= 0 && end > start);
      const actions = dashboard.slice(start, end).matchAll(/data-dashboard-action="([^"]+)"/g);
      assert.deepEqual(Array.from(actions, match => match[1]), ["entry", "calendar", "history"]);
      assert.equal(!dashboard.includes("data-period-export-allowed hidden"), premium);
      assert.equal(dashboard.includes('action="/pay-period-salary"'), premium);
    }
    await checkDashboard(true);
    assert.equal((await post({},"/billing/test/portal")).status,403);
    const portal=await post({_csrf:csrf.split("=")[1],customer:"cus_other",return_url:"https://evil.invalid/"},"/billing/test/portal");
    assert.equal(portal.status,303);
    assert.equal(portal.headers.get("location"),portalSession.url);

    const csv = await get(exportRoute(client), a);
    assert.equal(csv.status, 200);
    await csv.arrayBuffer();
    assert.equal((await get(exportRoute(cb), b)).status, 403);
    stage = "canceled";
    await checkDashboard(false);
    assert.equal((await get(exportRoute(client), a)).status, 403);
  } finally {
    global.fetch = originalFetch;
    if (server) await new Promise((resolve) => server.close(resolve));
    if (db) await db.close();
    if (path.dirname(await fs.realpath(fixture)) === temp && path.basename(fixture).startsWith("hours-stripe-test-")) {
      await fs.rm(fixture, { recursive: true, force: true });
    }
  }
});
