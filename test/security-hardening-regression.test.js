const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeImageData } = require("../settings");
const { readSourceUsers, migrateUsers } = require("../scripts/migrate-sqlite-to-postgres");
const { isRecoveryCodeUnexpired } = require("../services/recovery-code");

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 8 + data.length)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return chunk;
}
function tinyPng() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([pngSignature, pngChunk("IHDR", ihdr), pngChunk("IDAT", Buffer.from([1])), pngChunk("IEND", Buffer.alloc(0))]);
}
function tinyJpeg() {
  const sof = Buffer.from([0xff,0xc0,0x00,0x0b,0x08,0x00,0x01,0x00,0x01,0x01,0x01,0x11,0x00]);
  const scan = Buffer.from([0xff,0xda,0x00,0x08,0x01,0x01,0x00,0x00,0x3f,0x00,0x00]);
  return Buffer.concat([Buffer.from([0xff,0xd8]), sof, scan, Buffer.from([0xff,0xd9])]);
}
function tinyWebp() {
  const chunk = Buffer.alloc(10); chunk.write("VP8L", 0, 4, "ascii"); chunk.writeUInt32LE(2, 4); chunk[8] = 0x2f;
  const data = Buffer.concat([Buffer.from("WEBP", "ascii"), chunk]);
  const riff = Buffer.alloc(8); riff.write("RIFF", 0, 4, "ascii"); riff.writeUInt32LE(data.length, 4);
  return Buffer.concat([riff, data]);
}
function dataUrl(type, bytes) { return "data:image/" + type + ";base64," + bytes.toString("base64"); }

test("JSON bootstrap escaping blocks script-closing input and round-trips data", () => {
  const view = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "views", "index.ejs"), "utf8");
  assert.ok(view.includes(String.fromCharCode(92, 92) + "u003c"));
  const value = { profile: "</script><script>alert(1)</script> ' \" & < > é 🕒 <b>utilisateur</b>" };
  const serialized = JSON.stringify(value).replace(/</g, "\\u003c");
  const html = '<script id="x">' + serialized + '</script>';
  assert.equal(html.includes("</script><script>alert"), false);
  assert.deepEqual(JSON.parse(serialized), value);
});
test("profile image validation accepts structurally valid legacy PNG, JPEG and WebP", () => {
  for (const [type, bytes] of [["png", tinyPng()], ["jpeg", tinyJpeg()], ["webp", tinyWebp()]]) {
    const url = dataUrl(type, bytes);
    assert.equal(normalizeImageData(url), url);
  }
});

test("profile image validation rejects malformed, oversized, unsupported and injected data", () => {
  assert.equal(normalizeImageData(dataUrl("png", pngSignature)), "");
  assert.equal(normalizeImageData(dataUrl("jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]))), "");
  assert.equal(normalizeImageData(dataUrl("webp", Buffer.from("RIFF0000WEBP"))), "");
  const corruptPng = tinyPng(); corruptPng[41] ^= 1;
  assert.equal(normalizeImageData(dataUrl("png", corruptPng)), "");
  assert.equal(normalizeImageData("data:image/png;base64,%%%"), "");
  assert.equal(normalizeImageData(dataUrl("svg+xml", Buffer.from("<svg/onload=alert(1)>"))), "");
  assert.equal(normalizeImageData(dataUrl("png", Buffer.alloc(2 * 1024 * 1024 + 1, 1))), "");
  assert.equal(normalizeImageData('data:image/png;base64,AAAA" onerror="alert(1)'), "");
  assert.equal(normalizeImageData('data:image/png;base64,AAAA><img src=x onerror=alert(1)>'), "");
  assert.equal(normalizeImageData(""), "");
  assert.equal(normalizeImageData(null), "");
});

const userColumns = ["username", "password_salt", "password_hash", "recovery_code_salt", "recovery_code_hash", "created_at", "updated_at", "recovery_code_expires_at_ms"];
const sessionColumns = ["token", "username", "expires_at_ms", "created_at", "updated_at"];
function fakeSqlite(users, withExpiry = true) {
  return { prepare(sql) { return { all() {
    if (sql.includes("PRAGMA table_info(users)")) return userColumns.filter((name) => withExpiry || name !== "recovery_code_expires_at_ms").map((name) => ({ name }));
    if (sql.includes("PRAGMA table_info(sessions)")) return sessionColumns.map((name) => ({ name }));
    if (sql.includes("SELECT username")) return users;
    return [];
  } }; } };
}
function sampleUser(expiry) { return { username:"synthetic", password_salt:"s", password_hash:"h", recovery_code_salt:"rs", recovery_code_hash:"rh", recovery_code_expires_at_ms:expiry, created_at:null, updated_at:null }; }

test("SQLite recovery expiration is selected and preserved exactly on synthetic import", async () => {
  const expiresAt = Date.now() + 60_000;
  const expiredAt = Date.now() - 60_000;
  const sqlite = fakeSqlite([sampleUser(expiresAt), sampleUser(expiredAt)]);
  const users = readSourceUsers(sqlite);
  assert.equal(users[0].recovery_code_expires_at_ms, expiresAt);
  assert.equal(users[1].recovery_code_expires_at_ms, expiredAt);
  const calls = [];
  await migrateUsers(sqlite, { query: async (sql, params) => calls.push({ sql, params }) }, users);
  assert.match(calls[0].sql, /recovery_code_expires_at_ms/);
  assert.equal(calls[0].params[5], expiresAt);
  assert.equal(calls[1].params[5], expiredAt, "the importer must never extend an expired code");
});

test("legacy SQLite without expiration imports NULL, never a fabricated future value", () => {
  const users = readSourceUsers(fakeSqlite([sampleUser(null)], false));
  assert.equal(users[0].recovery_code_expires_at_ms, null);
});

test("recovery codes fail closed for expired, used-like, NULL and malformed expiration", () => {
  const now = Date.now();
  assert.equal(isRecoveryCodeUnexpired(now + 1000, now), true);
  assert.equal(isRecoveryCodeUnexpired(String(now + 1000), now), true);
  assert.equal(isRecoveryCodeUnexpired(now - 1, now), false);
  assert.equal(isRecoveryCodeUnexpired(now, now), false);
  assert.equal(isRecoveryCodeUnexpired(null, now), false);
  assert.equal(isRecoveryCodeUnexpired("not-a-date", now), false);
  assert.equal(isRecoveryCodeUnexpired("  " + (now + 1000), now), false);
  assert.equal(isRecoveryCodeUnexpired(String(now + 1000) + "x", now), false);
  assert.equal(isRecoveryCodeUnexpired(Number.MAX_SAFE_INTEGER + 1, now), false);
});

test("malformed expiration aborts import before inserting a user", async () => {
  const sqlite = fakeSqlite([sampleUser("2030-01-01")]);
  let inserted = false;
  await assert.rejects(migrateUsers(sqlite, { query: async () => { inserted = true; } }), /invalid recovery code expiration/);
  assert.equal(inserted, false);
});
