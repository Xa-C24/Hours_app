function isRecoveryCodeUnexpired(expiration, now = Date.now()) {
  if (expiration === null || expiration === undefined || expiration === "") return false;
  if (typeof expiration === "string" && !/^(0|[1-9]\d*)$/.test(expiration)) return false;
  if (typeof expiration !== "number" && typeof expiration !== "string") return false;
  const value = Number(expiration);
  return Number.isSafeInteger(value) && value > now;
}

module.exports = { isRecoveryCodeUnexpired };
