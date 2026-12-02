const crypto = require("crypto");

function hashRateLimitKey(key) {
  if (typeof key !== "string" || key.length === 0) return "";
  return crypto.createHash("sha256").update(key, "utf8").digest("hex");
}

module.exports = { hashRateLimitKey };
