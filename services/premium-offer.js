"use strict";
// Presentation contract only: no purchase, trial activation, or access control.
const priceCents = 500;
const currency = "EUR";
const monthlyPrice = new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 2, minimumFractionDigits: 0 })
  .format(priceCents / 100).replace(/[\u00a0\u202f]/g, " ");
module.exports = Object.freeze({ priceCents, currency, interval: "month", monthlyPrice,
  freeLabel: "Accès gratuit sans carte", hasTrial: false });
