"use strict";

const lookup = "hours_app_premium_eur_monthly_500_v1";
const endpoint = "https://api.stripe.com/v1/prices";

async function ensureTestPrice(env, request = globalThis.fetch) {
  const key = env.HOURS_STRIPE_TEST_KEY || "";
  if (env.NODE_ENV === "production" || env.DATABASE_URL?.trim() ||
      env.HOURS_STRIPE_TEST !== "1" || !/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key)) {
    throw new Error("Configuration de test requise.");
  }
  const headers = { Authorization: "Bearer " + key };
  const options = { headers, redirect: "error", signal: AbortSignal.timeout(15000) };
  const response = await request(endpoint + "?lookup_keys[]=" + lookup, options);
  if (!response.ok) throw new Error("Lecture du tarif impossible.");
  const list = await response.json();
  if (!Array.isArray(list.data) || list.has_more !== false || list.data.length > 1) {
    throw new Error("Liste de tarifs ambigue.");
  }
  let price = list.data[0];
  if (list.data.length === 0) {
    const created = await request(endpoint, {
      ...options, method: "POST",
      headers: { ...headers, "Idempotency-Key": lookup },
      body: new URLSearchParams({
        lookup_key: lookup, "product_data[name]": "Hours App Premium",
        currency: "eur", unit_amount: "500", "recurring[interval]": "month",
      }),
    });
    if (!created.ok) throw new Error("Creation du tarif impossible.");
    price = await created.json();
  }
  if (!/^price_[A-Za-z0-9]+$/.test(price?.id) || price.lookup_key !== lookup ||
      price.active !== true || price.livemode !== false || price.currency !== "eur" ||
      price.unit_amount !== 500 || price.recurring?.interval !== "month" ||
      price.recurring.interval_count !== 1 || price.recurring.trial_period_days ||
      price.recurring.usage_type !== "licensed" || price.transform_quantity) {
    throw new Error("Tarif de test incompatible.");
  }
  return price.id;
}

module.exports = { ensureTestPrice };

if (require.main === module) {
  ensureTestPrice(process.env).then(id => console.log(id)).catch(() => {
    console.error("Echec Stripe test. Verifier la cle de test, ses droits et le tarif.");
    process.exitCode = 1;
  });
}
