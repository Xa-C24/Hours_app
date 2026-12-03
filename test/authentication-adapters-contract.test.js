const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const Database = require("better-sqlite3");
const { hashSessionToken } = require("../services/session-token");

const sqlitePath = path.resolve(__dirname, "..", "db-sqlite.js");
const postgresPath = path.resolve(__dirname, "..", "db-postgres.js");

const changedCredentials = {
  username: "synthetic-user",
  password_salt: "next-password-salt",
  password_hash: "next-password-hash",
  recovery_code_salt: "next-recovery-salt",
  recovery_code_hash: "next-recovery-hash",
  recovery_code_expires_at_ms: Date.now() + 30 * 24 * 60 * 60 * 1000,
  previous_recovery_code_salt: "old-recovery-salt",
  previous_recovery_code_hash: "old-recovery-hash",
  previous_recovery_code_expires_at_ms: null,
};

test("SQLite stores only hashed web-session tokens and keeps legacy sessions usable", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hours-session-sqlite-"));
  const previousDbPath = process.env.DB_PATH;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousModule = require.cache[sqlitePath];
  process.env.DB_PATH = path.join(root, "auth.sqlite");
  delete process.env.DATABASE_URL;
  delete require.cache[sqlitePath];
  const db = require(sqlitePath);
  const sessionDb = new Database(process.env.DB_PATH);
  try {
    sessionDb.prepare("INSERT INTO users (username, password_salt, password_hash, created_at, updated_at) VALUES (?, ?, ?, datetime('now'), datetime('now'))").run("session-owner", "salt", "hash");
    const rawToken = "synthetic-session-secret";
    const expiresAt = Date.now() + 60_000;
    db.upsertSession({ token: rawToken, username: "session-owner", expires_at_ms: expiresAt });

    const stored = sessionDb.prepare("SELECT token, username FROM sessions WHERE username = ?").get("session-owner");
    assert.equal(stored.token, hashSessionToken(rawToken));
    assert.notEqual(stored.token, rawToken);
    assert.deepEqual(db.getSessionByToken(rawToken), { token: rawToken, username: "session-owner", expires_at_ms: expiresAt });
    assert.equal(db.touchSession(rawToken, expiresAt + 1), true);
    db.deleteSession(rawToken);
    assert.equal(db.getSessionByToken(rawToken), null);

    const legacyToken = "legacy-session-token";
    sessionDb.prepare("INSERT INTO sessions (token, username, expires_at_ms, created_at, updated_at) VALUES (?, ?, ?, datetime('now'), datetime('now'))").run(legacyToken, "session-owner", expiresAt);
    assert.equal(db.getSessionByToken(legacyToken).token, legacyToken);
    assert.equal(db.touchSession(legacyToken, expiresAt + 2), true);
    db.deleteSession(legacyToken);
    assert.equal(db.getSessionByToken(legacyToken), null);
  } finally {
    sessionDb.close();
    db.close();
    delete require.cache[sqlitePath];
    if (previousModule) require.cache[sqlitePath] = previousModule;
    if (previousDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previousDbPath;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite supplies a UUID when an existing auth schema guards the user_id column", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hours-user-id-sqlite-"));
  const dbPath = path.join(root, "auth.sqlite");
  const previousDbPath = process.env.DB_PATH;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousModule = require.cache[sqlitePath];
  const seedDb = new Database(dbPath);
  seedDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      recovery_code_salt TEXT,
      recovery_code_hash TEXT,
      recovery_code_expires_at_ms INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      user_id TEXT
    );
    CREATE TRIGGER users_user_id_insert_guard
    BEFORE INSERT ON users
    WHEN NEW.user_id IS NULL OR length(NEW.user_id) != 36
    BEGIN
      SELECT RAISE(ABORT, 'users.user_id must be a UUID');
    END;
  `);
  seedDb.close();

  process.env.DB_PATH = dbPath;
  delete process.env.DATABASE_URL;
  delete require.cache[sqlitePath];
  const db = require(sqlitePath);
  try {
    db.createUser({
      username: "synthetic-user",
      password_salt: "salt",
      password_hash: "hash",
      recovery_code_salt: null,
      recovery_code_hash: null,
      recovery_code_expires_at_ms: null,
    });

    const storedDb = new Database(dbPath, { readonly: true });
    try {
      const row = storedDb.prepare("SELECT user_id FROM users WHERE username = ?").get("synthetic-user");
      assert.match(row.user_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    } finally {
      storedDb.close();
    }
  } finally {
    db.close();
    delete require.cache[sqlitePath];
    if (previousModule) require.cache[sqlitePath] = previousModule;
    if (previousDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previousDbPath;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite rate limits are atomic, expire by window, and store no plaintext identity", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hours-rate-limit-sqlite-"));
  const previousDbPath = process.env.DB_PATH;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousModule = require.cache[sqlitePath];
  process.env.DB_PATH = path.join(root, "auth.sqlite");
  delete process.env.DATABASE_URL;
  delete require.cache[sqlitePath];
  const db = require(sqlitePath);
  const rawKey = "login:192.0.2.1:synthetic-user";
  const keyHash = require("../services/auth-rate-limit").hashRateLimitKey(rawKey);
  try {
    assert.deepEqual(db.consumeAuthRateLimitBucket(rawKey, 2, 60_000), { allowed: true, remaining: 1 });
    assert.deepEqual(db.consumeAuthRateLimitBucket(rawKey, 2, 60_000), { allowed: true, remaining: 0 });
    const blocked = db.consumeAuthRateLimitBucket(rawKey, 2, 60_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.ok(blocked.retryAfterMs > 0);

    const stored = new Database(process.env.DB_PATH, { readonly: true });
    try {
      const row = stored.prepare("SELECT key_hash FROM auth_rate_limit_buckets").get();
      assert.equal(row.key_hash, keyHash);
      assert.notEqual(row.key_hash, rawKey);
    } finally {
      stored.close();
    }

    const reset = new Database(process.env.DB_PATH);
    try { reset.prepare("UPDATE auth_rate_limit_buckets SET reset_at_ms = ? WHERE key_hash = ?").run(Date.now() - 1, keyHash); }
    finally { reset.close(); }
    assert.deepEqual(db.consumeAuthRateLimitBucket(rawKey, 2, 60_000), { allowed: true, remaining: 1 });
  } finally {
    db.close();
    delete require.cache[sqlitePath];
    if (previousModule) require.cache[sqlitePath] = previousModule;
    if (previousDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previousDbPath;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite adapter atomically rotates credentials and revokes only the target account", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hours-auth-sqlite-"));
  const previousDbPath = process.env.DB_PATH;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousModule = require.cache[sqlitePath];
  process.env.DB_PATH = path.join(root, "auth.sqlite");
  delete process.env.DATABASE_URL;
  delete require.cache[sqlitePath];
  const db = require(sqlitePath);
  try {
    db.createUser({
      username: changedCredentials.username,
      password_salt: "old-password-salt",
      password_hash: "old-password-hash",
      recovery_code_salt: changedCredentials.previous_recovery_code_salt,
      recovery_code_hash: changedCredentials.previous_recovery_code_hash,
      recovery_code_expires_at_ms: changedCredentials.previous_recovery_code_expires_at_ms,
    });
    db.createUser({ username: "other-user", password_salt: "s", password_hash: "h", recovery_code_salt: "s", recovery_code_hash: "h" });
    db.upsertSession({ token: "target-session", username: changedCredentials.username, expires_at_ms: Date.now() + 60_000 });
    db.upsertSession({ token: "other-session", username: "other-user", expires_at_ms: Date.now() + 60_000 });
    db.createMobileAuthToken({ token_hash: "target-token", username: changedCredentials.username, expires_at_ms: Date.now() + 60_000 });
    db.createMobileAuthToken({ token_hash: "other-token", username: "other-user", expires_at_ms: Date.now() + 60_000 });

    assert.equal(db.updateUserPasswordAndRecoveryCode(changedCredentials), true);
    assert.equal(db.getUserByUsername(changedCredentials.username).password_hash, "next-password-hash");
    assert.equal(db.getSessionByToken("target-session"), null);
    assert.ok(db.getSessionByToken("other-session"));
    assert.ok(db.getMobileAuthTokenByHash("target-token").revoked_at);
    assert.equal(db.getMobileAuthTokenByHash("other-token").revoked_at, null);

    const beforeConflict = db.getUserByUsername(changedCredentials.username);
    assert.equal(db.updateUserPasswordAndRecoveryCode(changedCredentials), false);
    assert.deepEqual(db.getUserByUsername(changedCredentials.username), beforeConflict);
  } finally {
    db.close();
    delete require.cache[sqlitePath];
    if (previousModule) require.cache[sqlitePath] = previousModule;
    if (previousDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previousDbPath;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createPostgresDriver({ failOnRevocation = false } = {}) {
  const calls = [];
  const state = {
    user: {
      username: changedCredentials.username,
      password_salt: "old-password-salt",
      password_hash: "old-password-hash",
      recovery_code_salt: changedCredentials.previous_recovery_code_salt,
      recovery_code_hash: changedCredentials.previous_recovery_code_hash,
      recovery_code_expires_at_ms: changedCredentials.previous_recovery_code_expires_at_ms,
    },
    sessions: [
      { token: "target-session", username: changedCredentials.username },
      { token: "other-session", username: "other-user" },
    ],
    tokens: [
      { token_hash: "target-token", username: changedCredentials.username, revoked_at: null },
      { token_hash: "other-token", username: "other-user", revoked_at: null },
    ],
    rateLimitBuckets: new Map(),
  };

  class Pool {
    on() {}
    async connect() {
      let snapshot = null;
      return {
        async query(query, params = []) {
          const sql = String(query).replace(/\s+/g, " ").trim();
          calls.push({ sql, params });
          if (sql === "BEGIN") { snapshot = structuredClone(state); return { rowCount: null, rows: [] }; }
          if (sql === "ROLLBACK") { Object.assign(state, snapshot); snapshot = null; return { rowCount: null, rows: [] }; }
          if (sql === "COMMIT") { snapshot = null; return { rowCount: null, rows: [] }; }
          if (sql.startsWith("INSERT INTO auth_rate_limit_buckets")) {
            const [keyHash, nowMs, windowMs, maxAttempts] = params;
            const existing = state.rateLimitBuckets.get(keyHash);
            const bucket = !existing || existing.reset_at_ms <= nowMs
              ? { attempt_count: 1, reset_at_ms: nowMs + windowMs }
              : { attempt_count: Math.min(maxAttempts + 1, existing.attempt_count + (existing.attempt_count <= maxAttempts ? 1 : 0)), reset_at_ms: existing.reset_at_ms };
            state.rateLimitBuckets.set(keyHash, bucket);
            return { rowCount: 1, rows: [{ ...bucket, attempt_count: String(bucket.attempt_count), reset_at_ms: String(bucket.reset_at_ms) }] };
          }
          if (sql.startsWith("UPDATE users SET")) {
            if (state.user.recovery_code_salt !== params[7] || state.user.recovery_code_hash !== params[8]
              || (state.user.recovery_code_expires_at_ms ?? null) !== (params[9] ?? null)) return { rowCount: 0, rows: [] };
            Object.assign(state.user, { password_salt: params[1], password_hash: params[2], recovery_code_salt: params[3], recovery_code_hash: params[4], recovery_code_expires_at_ms: params[5] });
            return { rowCount: 1, rows: [] };
          }
          if (sql.startsWith("DELETE FROM sessions")) {
            state.sessions = state.sessions.filter((session) => session.username !== params[0]);
            return { rowCount: 1, rows: [] };
          }
          if (sql.startsWith("UPDATE mobile_auth_tokens")) {
            if (failOnRevocation) throw new Error("synthetic token revocation failure");
            for (const token of state.tokens) if (token.username === params[0] && !token.revoked_at) token.revoked_at = params[1];
            return { rowCount: 1, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
        release() {},
      };
    }
    async query(query, params) { return (await this.connect()).query(query, params); }
    async end() {}
  }
  return { Pool, state, calls };
}

async function withMockPostgres(options, run) {
  const previousDbUrl = process.env.DATABASE_URL;
  const previousModule = require.cache[postgresPath];
  const originalLoad = Module._load;
  const driver = createPostgresDriver(options);
  process.env.DATABASE_URL = "postgres://synthetic.invalid/synthetic";
  delete require.cache[postgresPath];
  Module._load = function(request, parent, isMain) {
    if (request === "pg" && parent?.filename === postgresPath) return driver;
    return originalLoad.call(this, request, parent, isMain);
  };
  let db;
  try {
    db = require(postgresPath);
  } finally {
    Module._load = originalLoad;
  }
  try {
    await run(db, driver.state, driver.calls);
  } finally {
    await db.close();
    delete require.cache[postgresPath];
    if (previousModule) require.cache[postgresPath] = previousModule;
    if (previousDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDbUrl;
  }
}

test("PostgreSQL adapter matches SQLite's credential rotation and revocation contract", async () => {
  await withMockPostgres({}, async (db, state) => {
    assert.equal(await db.updateUserPasswordAndRecoveryCode(changedCredentials), true);
    assert.equal(state.user.password_hash, "next-password-hash");
    assert.deepEqual(state.sessions.map((session) => session.username), ["other-user"]);
    assert.ok(state.tokens.find((token) => token.username === changedCredentials.username).revoked_at);
    assert.equal(state.tokens.find((token) => token.username === "other-user").revoked_at, null);
    const beforeConflict = structuredClone(state);
    assert.equal(await db.updateUserPasswordAndRecoveryCode(changedCredentials), false);
    assert.deepEqual(state, beforeConflict);
  });
});

test("PostgreSQL adapter stores and locates hashed web-session tokens", async () => {
  await withMockPostgres({}, async (db, _state, calls) => {
    const rawToken = "synthetic-session-secret";
    await db.upsertSession({ token: rawToken, username: "synthetic-user", expires_at_ms: Date.now() + 60_000 });
    await db.getSessionByToken(rawToken);
    await db.touchSession(rawToken, Date.now() + 120_000);
    await db.deleteSession(rawToken);

    const inserts = calls.filter((call) => call.sql.startsWith("INSERT INTO sessions"));
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].params[0], hashSessionToken(rawToken));
    assert.notEqual(inserts[0].params[0], rawToken);
    assert.deepEqual(calls.find((call) => call.sql.startsWith("SELECT token, username, expires_at_ms") && call.sql.includes("FROM sessions")).params, [hashSessionToken(rawToken), rawToken]);
    assert.ok(calls.some((call) => call.sql.startsWith("UPDATE sessions") && call.params[0] === hashSessionToken(rawToken) && call.params[1] === rawToken));
    assert.ok(calls.some((call) => call.sql.startsWith("DELETE FROM sessions") && call.params[0] === hashSessionToken(rawToken) && call.params[1] === rawToken));
  });
});

test("PostgreSQL adapter shares hashed rate-limit buckets across instances", async () => {
  await withMockPostgres({}, async (db, state, calls) => {
    const rawKey = "login:192.0.2.1:synthetic-user";
    const keyHash = require("../services/auth-rate-limit").hashRateLimitKey(rawKey);
    assert.deepEqual(await db.consumeAuthRateLimitBucket(rawKey, 2, 60_000), { allowed: true, remaining: 1 });
    assert.deepEqual(await db.consumeAuthRateLimitBucket(rawKey, 2, 60_000), { allowed: true, remaining: 0 });
    const blocked = await db.consumeAuthRateLimitBucket(rawKey, 2, 60_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.ok(blocked.retryAfterMs > 0);
    assert.ok(state.rateLimitBuckets.has(keyHash));
    assert.equal(state.rateLimitBuckets.has(rawKey), false);
    assert.ok(calls.filter((call) => call.sql.startsWith("INSERT INTO auth_rate_limit_buckets")).every((call) => call.params[0] === keyHash));
  });
});

test("PostgreSQL adapter rolls back credentials and revocations if a transaction step fails", async () => {
  await withMockPostgres({ failOnRevocation: true }, async (db, state) => {
    const before = structuredClone(state);
    await assert.rejects(db.updateUserPasswordAndRecoveryCode(changedCredentials), /synthetic token revocation failure/);
    assert.deepEqual(state, before);
  });
});
