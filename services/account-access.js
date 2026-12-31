"use strict";

const USER = 1;
const ADMIN = 2;
const PREMIUM = 3;

function createAccountAccess({ restrictFreePlan, loadRole, hasPaidPremium = async () => false }) {
  return async function getAccountAccess(username) {
    // Paid sandbox entitlements are temporary and do not rewrite stored roles.
    const storedRole = username ? await loadRole(username) : undefined;
    const isAdmin = storedRole === ADMIN;
    const isPremium = storedRole === PREMIUM || (!isAdmin && Boolean(username && await hasPaidPremium(username)));
    return {
      role: isAdmin ? "admin" : isPremium ? "premium" : "user",
      premiumFeaturesAvailable: isAdmin || isPremium || !restrictFreePlan
    };
  };
}

module.exports = { createAccountAccess, USER, ADMIN, PREMIUM };
