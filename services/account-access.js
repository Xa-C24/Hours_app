"use strict";

const USER = 1;
const ADMIN = 2;

function createAccountAccess({ restrictFreePlan, loadRole, hasPaidPremium = async () => false }) {
  return async function getAccountAccess(username) {
    // The only authority is the stored numeric role for the authenticated account.
    const storedRole = username ? await loadRole(username) : undefined;
    const isAdmin = storedRole === ADMIN;
    return { role: isAdmin ? "admin" : "user", premiumFeaturesAvailable: isAdmin || !restrictFreePlan || Boolean(username && await hasPaidPremium(username)) };
  };
}

module.exports = { createAccountAccess, USER, ADMIN };
