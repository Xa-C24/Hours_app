const fs = require("node:fs");
const path = require("node:path");
const { POSTGRES_SCHEMA_VERSION } = require("../services/postgres-schema-version");

const SCHEMA_VERSION = POSTGRES_SCHEMA_VERSION;
const SCHEMA_FILE = path.resolve(__dirname, "..", "schema.sql");
const MIGRATION_LOCK_KEY = 724190185499;
const REQUIRED_UPGRADES = [
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_salt TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_hash TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_expires_at_ms BIGINT",
  "ALTER TABLE clients ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ",
  "ALTER TABLE clients ADD COLUMN IF NOT EXISTS company_logo TEXT NOT NULL DEFAULT ''",
  "CREATE TABLE IF NOT EXISTS work_timers (username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE, version INTEGER NOT NULL CHECK (version >= 0), state_json TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (key_hash TEXT PRIMARY KEY, attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1), reset_at_ms BIGINT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_auth_rate_limit_buckets_reset_at_ms ON auth_rate_limit_buckets (reset_at_ms)",
];
const OWNER_CONSTRAINTS = [
  "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='clients_username_id_unique' AND conrelid='clients'::regclass) THEN ALTER TABLE clients ADD CONSTRAINT clients_username_id_unique UNIQUE (username,id); END IF; END $$",
  "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='work_entries_owner_client_fk' AND conrelid='work_entries'::regclass) THEN ALTER TABLE work_entries ADD CONSTRAINT work_entries_owner_client_fk FOREIGN KEY (username,client_id) REFERENCES clients(username,id) ON DELETE CASCADE; END IF; END $$",
  "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pay_period_salaries_owner_client_fk' AND conrelid='pay_period_salaries'::regclass) THEN ALTER TABLE pay_period_salaries ADD CONSTRAINT pay_period_salaries_owner_client_fk FOREIGN KEY (username,client_id) REFERENCES clients(username,id) ON DELETE CASCADE; END IF; END $$",
];

async function applyPostgresMigrations(pool, options = {}) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool with connect() is required.");
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query("CREATE TABLE IF NOT EXISTS hours_schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    const applied = await client.query("SELECT version FROM hours_schema_migrations WHERE version = $1", [SCHEMA_VERSION]);
    if (applied.rows.length) {
      await client.query("COMMIT");
      transactionOpen = false;
      return { applied: false, version: SCHEMA_VERSION };
    }
    const baseVersion = 2;
    const base = await client.query("SELECT version FROM hours_schema_migrations WHERE version = $1", [baseVersion]);
    if (!base.rows.length) {
      const schemaSql = options.schemaSql ?? fs.readFileSync(options.schemaFile || SCHEMA_FILE, "utf8");
      await client.query(schemaSql);
      for (const statement of REQUIRED_UPGRADES) await client.query(statement);
      for (const statement of OWNER_CONSTRAINTS) await client.query(statement);
      await client.query("INSERT INTO hours_schema_migrations (version,name) VALUES ($1,$2)", [baseVersion, "shared-auth-rate-limit-buckets"]);
    }
    const rolesVersion = 3;
    const roles = await client.query("SELECT version FROM hours_schema_migrations WHERE version = $1", [rolesVersion]);
    if (!roles.rows.length) {
      await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS role SMALLINT NOT NULL DEFAULT 1");
      await client.query("ALTER TABLE users ALTER COLUMN role SET DEFAULT 1, ALTER COLUMN role SET NOT NULL");
      await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_role_check' AND conrelid='users'::regclass) THEN ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (1, 2, 3)); END IF; END $$");
      await client.query("INSERT INTO hours_schema_migrations (version,name) VALUES ($1,$2)", [rolesVersion, "user-account-roles"]);
    }
    // Replace only the named role CHECK, preserving all rows and other constraints.
    await client.query("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check, ADD CONSTRAINT users_role_check CHECK (role IN (1, 2, 3))");
    await client.query("INSERT INTO hours_schema_migrations (version,name) VALUES ($1,$2)", [SCHEMA_VERSION, "premium-account-role"]);
    await client.query("COMMIT");
    transactionOpen = false;
    return { applied: true, version: SCHEMA_VERSION };
  } catch (error) {
    if (transactionOpen) {
      try { await client.query("ROLLBACK"); } catch (_) { /* preserve the migration error */ }
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { SCHEMA_VERSION, applyPostgresMigrations };

if (require.main === module) {
  const { Pool } = require("pg");
  const { postgresPoolOptions } = require("../services/postgres-connection-options");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const pool = new Pool(postgresPoolOptions(process.env.DATABASE_URL));
  applyPostgresMigrations(pool)
    .then((result) => process.stdout.write(JSON.stringify(result) + "\n"))
    .catch((error) => { process.stderr.write("PostgreSQL schema migration failed: " + String(error.message || "unknown error") + "\n"); process.exitCode = 1; })
    .finally(() => pool.end());
}
