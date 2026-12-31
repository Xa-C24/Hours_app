const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createDatabaseInitializer } = require("../services/database-initializer");
const { postgresPoolOptions } = require("../services/postgres-connection-options");
const { SCHEMA_VERSION, applyPostgresMigrations } = require("../scripts/migrate-postgres-schema");

function migrationPool({ failOn = "", versions = [] } = {}) {
  const applied = new Set(versions);
  const calls = [];
  let released = 0;
  return {
    calls,
    get released() { return released; },
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ sql, params });
          if (failOn && sql.includes(failOn)) throw new Error("synthetic failure");
          if (sql.startsWith("SELECT version FROM hours_schema_migrations")) return { rows: applied.has(params[0]) ? [{ version: params[0] }] : [] };
          if (sql.startsWith("INSERT INTO hours_schema_migrations")) applied.add(params[0]);
          return { rows: [], rowCount: 1 };
        },
        release() { released++; },
      };
    },
  };
}

test("PostgreSQL initializer shares concurrent probes and retries after a transient failure", async () => {
  let count = 0;
  const pool = { async query(sql) { count++; assert.equal(sql, "SELECT 1 AS ok"); if (count === 1) throw new Error("temporary outage"); return { rows: [{ ok: 1 }] }; } };
  const initialize = createDatabaseInitializer(pool);
  await assert.rejects(initialize(), /temporary outage/);
  const [a, b, c] = await Promise.all([initialize(), initialize(), initialize()]);
  assert.equal(count, 2);
  assert.strictEqual(a, b); assert.strictEqual(b, c);
});

test("PostgreSQL pool applies bounded connect, idle, query and statement timeouts", () => {
  const options = postgresPoolOptions("postgres://synthetic:synthetic@localhost/synthetic");
  assert.equal(options.connectionTimeoutMillis, 5000);
  assert.equal(options.idleTimeoutMillis, 30000);
  assert.equal(options.query_timeout, 15000);
  assert.equal(options.statement_timeout, 15000);
});

test("explicit schema migration installs the M01 schema once and is non-destructive", async () => {
  const pool = migrationPool();
  const first = await applyPostgresMigrations(pool);
  assert.deepEqual(first, { applied: true, version: SCHEMA_VERSION });
  const sql = pool.calls.map((call) => call.sql).join(" ");
  for (const table of ["users", "sessions", "auth_rate_limit_buckets", "mobile_auth_tokens", "clients", "work_entries", "pay_period_salaries", "settings", "work_timers"]) assert.match(sql, new RegExp("CREATE TABLE IF NOT EXISTS " + table));
  assert.match(sql, /recovery_code_expires_at_ms BIGINT/);
  assert.match(sql, /work_entries_owner_client_fk/);
  assert.match(sql, /pay_period_salaries_owner_client_fk/);
  assert.doesNotMatch(sql, /(DROP|TRUNCATE|DELETE FROM)/i);
  const callCount = pool.calls.length;
  assert.deepEqual(await applyPostgresMigrations(pool), { applied: false, version: SCHEMA_VERSION });
  assert.equal(pool.calls.length, callCount + 5, "replay checks the ledger and commits without reapplying DDL");
  assert.equal(pool.released, 2);
});

test("v4 upgrades a v2 database without rebuilding or promoting existing accounts", async () => {
  const pool = migrationPool({ versions: [2] });
  assert.deepEqual(await applyPostgresMigrations(pool), { applied: true, version: 4 });
  const sql = pool.calls.map(call => call.sql).join(" ");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS role SMALLINT NOT NULL DEFAULT 1/);
  assert.match(sql, /CHECK \(role IN \(1, 2, 3\)\)/);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS users|UPDATE users SET role/);
  assert.deepEqual(pool.calls.filter(c=>c.sql.startsWith("INSERT INTO hours_schema_migrations")).map(c=>c.params), [[3, "user-account-roles"], [4, "premium-account-role"]]);
});

test("failed schema migration rolls back and releases its connection", async () => {
  const pool = migrationPool({ failOn: "ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_hash" });
  await assert.rejects(applyPostgresMigrations(pool), /synthetic failure/);
  assert.ok(pool.calls.some((call) => call.sql === "ROLLBACK"));
  assert.equal(pool.released, 1);
});

test("health readiness checks are read-only and startup initializer contains no DDL", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "..", "db-postgres.js"), "utf8");
  const init = source.slice(source.indexOf("const initializeDatabase"), source.indexOf("function mapClientRow"));
  const health = source.slice(source.indexOf("async function healthCheck"), source.indexOf("async function getWorkTimer"));
  assert.match(init, /createDatabaseInitializer\(pool\)/);
  assert.doesNotMatch(init, /CREATE TABLE|ALTER TABLE/);
  assert.match(health, /to_regclass/);
  assert.match(health, /hours_schema_migrations/);
  assert.doesNotMatch(health, /CREATE TABLE|ALTER TABLE/);
});

test("v4 upgrades existing v3 without rewriting account rows", async () => {
  const pool = migrationPool({ versions: [2,3] });
  assert.deepEqual(await applyPostgresMigrations(pool), { applied: true, version: 4 });
  const sql = pool.calls.map(c=>c.sql).join(" ");
  assert.match(sql, /DROP CONSTRAINT IF EXISTS users_role_check, ADD CONSTRAINT users_role_check CHECK \(role IN \(1, 2, 3\)\)/);
  assert.doesNotMatch(sql, /UPDATE users|DROP TABLE|DELETE FROM/);
  assert.deepEqual(pool.calls.filter(c=>c.sql.startsWith("INSERT INTO hours_schema_migrations")).map(c=>c.params), [[4, "premium-account-role"]]);
});
