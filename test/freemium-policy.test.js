"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {createFreemiumPolicy, periodForDate, shiftPeriod} = require("../services/freemium-policy");

test("first payroll period is attached to signup and does not change on month, client or renewal", () => {
  const signup="2026-12-31T12:00:00Z";
  const first=createFreemiumPolicy({createdAt:signup, now:new Date("2026-12-31T12:00:00Z")});
  assert.equal(first.currentPeriod,"2027-01");
  assert.equal(first.firstExportPeriod,"2027-01");
  assert.equal(first.earliestPeriod,"2026-11");
  assert.equal(first.earliestDate,"2026-10-15");
  assert.equal(first.canExport("2027-01"),true);
  assert.equal(first.canExport("2027-02"),false);
  assert.equal(first.canExport("2027-01","history"),false);
  assert.equal(first.canView("2026-10"),false);
  assert.equal(first.canViewDate("2026-10-14"),false);
  assert.equal(first.canViewDate("2026-10-15"),true);
  assert.equal(first.canView("2026-11"),true);
  const later=createFreemiumPolicy({createdAt:signup, now:new Date("2027-02-01T12:00:00Z")});
  assert.equal(later.firstExportPeriod,first.firstExportPeriod);
  assert.equal(later.canExport("2027-01"),true);
  assert.equal(later.canExport("2027-02"),false);
  const expired=createFreemiumPolicy({createdAt:signup, now:new Date("2027-04-01T12:00:00Z")});
  assert.equal(expired.canExport("2027-01"),false);
  assert.equal(expired.canView("2027-01"),false);
  const premium=createFreemiumPolicy({premiumFeaturesAvailable:true,createdAt:signup,now:new Date("2027-04-01T12:00:00Z")});
  assert.equal(premium.canExport("2027-01","history"),true);
  assert.equal(premium.canView("2027-01"),true);
});
test("14/15, New Year, leap days and Paris midnight do not reset eligibility", () => {
  assert.equal(periodForDate("2026-12-14"),"2026-12");
  assert.equal(periodForDate("2026-12-15"),"2027-01");
  assert.equal(periodForDate("2028-02-29"),"2028-03");
  assert.equal(periodForDate("2027-02-29"),"");
  assert.equal(shiftPeriod("2027-01",-2),"2026-11");
  const p=createFreemiumPolicy({createdAt:"2026-12-14T23:10:00Z",now:new Date("2026-12-14T23:10:00Z")});
  assert.equal(p.firstExportPeriod,"2027-01");
  for (const createdAt of [null,undefined,"","invalid"]) {
    assert.equal(createFreemiumPolicy({createdAt,now:new Date("2026-12-14T23:10:00Z")}).canExport("2027-01"),false);
  }
});
