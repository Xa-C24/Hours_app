"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createAccountAccess } = require("../services/account-access");

test("stored numeric roles 2 and 3 allow Premium, only 2 is admin", async () => {
  let storedRole = 2;
  const access = createAccountAccess({ restrictFreePlan: true, loadRole: async user => user === "owner" ? storedRole : undefined });
  const normal = { role: "user", premiumFeaturesAvailable: false };
  assert.deepEqual(await access(""), normal);
  assert.deepEqual(await access("Owner"), normal);
  assert.deepEqual(await access("owner"), { role: "admin", premiumFeaturesAvailable: true });
  storedRole = 3;
  assert.deepEqual(await access("owner"), { role: "premium", premiumFeaturesAvailable: true });
  for (const role of [0, 1, null, "2", "3", 4, undefined]) {
    storedRole = role;
    assert.deepEqual(await access("owner"), normal);
  }
});
