"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createAccountAccess } = require("../services/account-access");

test("only persisted numeric role 2 gives Premium in free-plan mode", async () => {
  let storedRole = 2;
  const access = createAccountAccess({ restrictFreePlan: true, loadRole: async user => user === "owner" ? storedRole : undefined });
  const normal = { role: "user", premiumFeaturesAvailable: false };
  assert.deepEqual(await access(""), normal);
  assert.deepEqual(await access("Owner"), normal);
  assert.deepEqual(await access("owner"), { role: "admin", premiumFeaturesAvailable: true });
  for (const role of [1, null, "2", 3, undefined]) {
    storedRole = role;
    assert.deepEqual(await access("owner"), normal);
  }
});
