"use strict";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const HISTORY_PERIODS = 3;

function shiftPeriod(month, offset) {
  if (!MONTH.test(month)) return "";
  const [year, part] = month.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, part - 1 + offset, 1));
  return shifted.toISOString().slice(0, 7);
}

function periodForDate(date) {
  if (typeof date !== "string" || !DATE.test(date)) return "";
  const parsed = new Date(date + "T00:00:00Z");
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return "";
  return shiftPeriod(date.slice(0, 7), Number(date.slice(8)) >= 15 ? 1 : 0);
}

function dateInParis(value) {
  if (value === undefined || value === null || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function createFreemiumPolicy({ premiumFeaturesAvailable, createdAt, now = new Date() }) {
  const premium = Boolean(premiumFeaturesAvailable);
  const currentPeriod = periodForDate(dateInParis(now));
  const earliestPeriod = premium ? null : shiftPeriod(currentPeriod, -(HISTORY_PERIODS - 1));
  const earliestDate = earliestPeriod ? shiftPeriod(earliestPeriod, -1) + "-15" : null;
  // Account-wide, immutable registration period, not the first export or first client.
  const firstExportPeriod = premium ? null : periodForDate(dateInParis(createdAt)) || null;
  const canView = month => MONTH.test(month) && (premium || month >= earliestPeriod);
  const canViewDate = date => canView(periodForDate(date));
  const canExport = (month, mode = "period") => premium ||
    (mode === "period" && month === firstExportPeriod && canView(month));
  return { premium, currentPeriod, earliestPeriod, earliestDate, firstExportPeriod, canView, canViewDate, canExport };
}

module.exports = { createFreemiumPolicy, periodForDate, shiftPeriod, dateInParis, HISTORY_PERIODS };
