const crypto = require("crypto");

function hashSessionToken(token) {
  if (typeof token !== "string" || token.length === 0) return "";
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function sessionTokenLookupValues(token) {
  if (typeof token !== "string" || token.length === 0) return [""];
  return [hashSessionToken(token), token];
}

module.exports = { hashSessionToken, sessionTokenLookupValues };
