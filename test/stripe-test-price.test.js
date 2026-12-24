const test = require("node:test");
const assert = require("node:assert/strict");
const { ensureTestPrice } = require("../scripts/stripe-test-price");
const env = { HOURS_STRIPE_TEST: "1", HOURS_STRIPE_TEST_KEY: "sk_test_dummy" };

test("test price setup refuses live keys and shared environments before networking", async () => {
  let calls = 0;
  for (const override of [{ HOURS_STRIPE_TEST_KEY: "sk_live_dummy" }, { NODE_ENV: "production" }, { DATABASE_URL: "shared" }]) {
    await assert.rejects(ensureTestPrice({ ...env, ...override }, () => calls++), /Configuration/);
  }
  assert.equal(calls, 0);
});

test("test setup creates one EUR 5 monthly price, reuses it and rejects drift", async () => {
  let price;
  let creations = 0;
  const request = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, "https://api.stripe.com");
    if (options.method !== "POST") {
      if (price) assert.equal(url.searchParams.get("lookup_keys[]"), price.lookup_key);
      return Response.json({ data: price ? [price] : [], has_more: false });
    }
    creations++;
    const input = Object.fromEntries(options.body);
    assert.equal(input.unit_amount, "500");
    assert.equal(input.currency, "eur");
    assert.equal(input["recurring[interval]"], "month");
    assert.equal(options.headers["Idempotency-Key"], input.lookup_key);
    price = { id: "price_mock", lookup_key: input.lookup_key, active: true, livemode: false,
      currency: "eur", unit_amount: 500, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };
    return Response.json(price);
  };
  assert.equal(await ensureTestPrice(env, request), "price_mock");
  assert.equal(await ensureTestPrice(env, request), "price_mock");
  price.unit_amount = 600;
  await assert.rejects(ensureTestPrice(env, request), /incompatible/);
  assert.equal(creations, 1);
});
