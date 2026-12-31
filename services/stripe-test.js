"use strict";

const path = require("node:path");
const crypto = require("node:crypto");

function readStripeTestConfig(env) {
  if (env.HOURS_STRIPE_TEST !== "1") return null;
  if (env.NODE_ENV === "production" || env.DATABASE_URL?.trim()) {
    throw new Error("Stripe test requires an isolated local SQLite instance.");
  }
  const database = env.DB_PATH || "";
  const port = Number(env.PORT || "3000");
  if (!path.isAbsolute(database) || path.basename(database) !== "hours-stripe-test.db" ||
      !/^hours-stripe-test-[a-zA-Z0-9._-]+$/.test(path.basename(path.dirname(database))) ||
      !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Stripe test requires an explicit dedicated database and local port.");
  }
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(env.HOURS_STRIPE_TEST_KEY || "") ||
      !/^price_[A-Za-z0-9]+$/.test(env.HOURS_STRIPE_TEST_PRICE || "")) {
    throw new Error("Stripe test requires a test key and a test Price ID.");
  }
  const portalConfiguration = env.HOURS_STRIPE_TEST_PORTAL_CONFIGURATION;
  if (portalConfiguration && !/^bpc_[A-Za-z0-9]+$/.test(portalConfiguration)) {
    throw new Error("Stripe test requires a valid optional portal configuration ID.");
  }
  return { key: env.HOURS_STRIPE_TEST_KEY, price: env.HOURS_STRIPE_TEST_PRICE, origin: "http://127.0.0.1:" + port,
    ...(portalConfiguration ? { portalConfiguration } : {}) };
}

function createStripeTest({ config, store, fetchApi = globalThis.fetch }) {
  const validPrice = (price) => price?.id === config.price && price.livemode === false &&
    price.unit_amount === 500 && price.currency === "eur" && price.type === "recurring" &&
    price.recurring?.interval === "month" && price.recurring?.interval_count === 1;
  async function request(resource, { data, idempotencyKey } = {}) {
    const headers = { Authorization: "Bearer " + config.key };
    if (data) headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const response = await fetchApi("https://api.stripe.com/v1/" + resource, {
      method: data ? "POST" : "GET",
      headers, body: data ? new URLSearchParams(data) : undefined,
      redirect: "error", signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) throw new Error("Stripe test temporarily unavailable.");
    return response.json();
  }
  const stripeId = (id, prefix) => typeof id === "string" && new RegExp("^" + prefix + "_[A-Za-z0-9_]+$").test(id);
  async function subscriptions(customer) {
    if (!stripeId(customer, "cus")) throw new Error("Invalid Stripe test customer.");
    const query = new URLSearchParams({ customer, status: "all", limit: "100", "expand[]": "data.latest_invoice" });
    const list = await request("subscriptions?" + query);
    if (!Array.isArray(list.data) || list.has_more !== false ||
        list.data.some((s) => s.livemode !== false || s.customer !== customer)) {
      throw new Error("Unexpected Stripe test subscription list.");
    }
    return list.data;
  }
  const entitled = (s, customer) => s.status === "active" && s.latest_invoice?.status === "paid" &&
    s.latest_invoice.livemode === false && s.latest_invoice.customer === customer &&
    s.items?.has_more === false && s.items.data?.length === 1 &&
    s.items.data[0]?.quantity === 1 && validPrice(s.items.data[0].price);

  async function hasPremium(username) {
    const customer = username && store.get(username)?.customer;
    if (!customer) return false;
    try {
      return (await subscriptions(customer)).some((s) => entitled(s, customer));
    } catch {
      return false;
    }
  }

  function checkoutUrl(session, customer) {
    if (!stripeId(session?.id, "cs_test") || session.livemode !== false ||
        session.customer !== customer || session.mode !== "subscription" ||
        session.status !== "open" || typeof session.url !== "string") {
      throw new Error("Invalid Stripe test checkout session.");
    }
    const url = new URL(session.url);
    if (url.origin !== "https://checkout.stripe.com" || url.username || url.password) {
      throw new Error("Invalid Stripe test checkout URL.");
    }
    return url.href;
  }

  async function checkout(username) {
    const price = await request("prices/" + config.price);
    if (!validPrice(price) || price.active !== true) throw new Error("Invalid Stripe test price.");
    const binding = store.ensure(username);
    let customer = binding.customer;
    if (!customer) {
      const entry = await request("customers", {
        data: { "metadata[integration]": "hours-app-local-test" },
        idempotencyKey: "hours-test-customer-" + binding.token,
      });
      if (entry.livemode !== false || !stripeId(entry.id, "cus")) throw new Error("Invalid Stripe test customer.");
      customer = store.bind(username, binding.token, entry.id);
      if (customer !== entry.id) throw new Error("Unexpected Stripe test customer binding.");
    }
    const list = await subscriptions(customer);
    // Fail closed on unpaid/incomplete subscriptions rather than open a second Checkout.
    if (list.some((s) => !["canceled", "incomplete_expired"].includes(s.status))) return null;
    const q = new URLSearchParams({ customer, limit: "1" });
    const sessions = await request("checkout/sessions?" + q);
    if (!Array.isArray(sessions.data)) throw new Error("Unexpected Stripe test checkout list.");
    const last = sessions.data[0];
    if (last && (!stripeId(last.id, "cs_test") || last.livemode !== false || last.customer !== customer)) {
      throw new Error("Foreign Stripe test checkout session.");
    }
    if (last?.status === "open") return checkoutUrl(last, customer);
    if (last && !["expired", "complete"].includes(last.status)) throw new Error("Unexpected Stripe test checkout status.");
    // A just-completed session can be visible before its subscription is listed.
    if (last?.status === "complete" && (!last.subscription ||
        !list.some((s) => s.id === last.subscription))) return null;
    const key = crypto.createHash("sha256").update(binding.token + ":" + (last?.id || "first")).digest("hex");
    return checkoutUrl(await request("checkout/sessions", {
      idempotencyKey: "hours-test-checkout-" + key,
      data: {
        customer, mode: "subscription", "line_items[0][price]": config.price, "line_items[0][quantity]": "1",
        "payment_method_types[0]": "card",
        success_url: config.origin + "/billing/test/result",
        cancel_url: config.origin + "/billing/test/cancel",
      },
    }), customer);
  }
  // Self-service cancellation in an isolated Stripe sandbox only. Never accept a customer or redirect from the browser.
  async function portal(username) {
    const customer = username && store.get(username)?.customer;
    if (!customer || !config.portalConfiguration) return null;
    if (!stripeId(customer, "cus")) throw new Error("Invalid Stripe test customer.");
    const configuration = await request("billing_portal/configurations/" + config.portalConfiguration);
    if (configuration?.id !== config.portalConfiguration || configuration.livemode !== false || configuration.active !== true ||
        configuration.features?.subscription_cancel?.enabled !== true ||
        configuration.features.subscription_cancel.mode !== "at_period_end" ||
        configuration.features.subscription_update?.enabled !== false) {
      throw new Error("Stripe test portal configuration is not safe for cancellation.");
    }
    const return_url = config.origin + "/";
    const result = await request("billing_portal/sessions", {
      data: { customer, configuration: config.portalConfiguration, return_url, locale: "fr" },
    });
    if (!stripeId(result?.id, "bps") || result.object !== "billing_portal.session" ||
        result.livemode !== false || result.customer !== customer || result.configuration !== config.portalConfiguration ||
        result.return_url !== return_url || typeof result.url !== "string") {
      throw new Error("Invalid Stripe test portal session.");
    }
    const url = new URL(result.url);
    if (url.origin !== "https://billing.stripe.com" || url.username || url.password) throw new Error("Invalid Stripe test portal URL.");
    return url.href;
  }
  return { checkout, hasPremium, portal, hasPortalCustomer: username => Boolean(config.portalConfiguration && username && store.get(username)?.customer) };
}

module.exports = { createStripeTest, readStripeTestConfig };
