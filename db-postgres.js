const { Pool } = require("pg");
const { postgresDateOnly } = require("./services/postgres-date-only");
const { createDatabaseInitializer } = require("./services/database-initializer");
const { workEntryFingerprint } = require("./services/work-entry-service");
const { logSafeError } = require("./services/server-reliability");
const { hashSessionToken, sessionTokenLookupValues } = require("./services/session-token");
const { hashRateLimitKey } = require("./services/auth-rate-limit");
const { POSTGRES_SCHEMA_VERSION } = require("./services/postgres-schema-version");

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required for PostgreSQL mode.");
}

const { postgresPoolOptions } = require("./services/postgres-connection-options");
const pool = new Pool(postgresPoolOptions(connectionString));
pool.on("error", (error) => logSafeError("postgres_idle_client_error", error));
let poolClosePromise = null;
let rateLimitBucketOperations = 0;

function close() {
  if (!poolClosePromise) poolClosePromise = pool.end();
  return poolClosePromise;
}

const initializeDatabase = createDatabaseInitializer(pool);

function nowIsoString() {
  return new Date().toISOString();
}

function mapClientRow(row) {
  if (!row) {
    return null;
  }
  return {
    ...row,
    id: Number(row.id),
    archived_at: row.archived_at ? new Date(row.archived_at).toISOString().replace("T", " ").slice(0, 19) : null,
    created_at: row.created_at ? new Date(row.created_at).toISOString().replace("T", " ").slice(0, 19) : "",
  };
}

function mapWorkEntryRow(row) {
  if (!row) {
    return null;
  }
  return {
    ...row,
    id: Number(row.id),
    client_id: Number(row.client_id),
    work_date: postgresDateOnly(row.work_date),
  };
}

function normalizeClientPayload(client) {
  return {
    company_name:
      typeof client.company_name === "string" ? client.company_name.trim() : "",
    contact_name:
      typeof client.contact_name === "string" ? client.contact_name.trim() : "",
    email: typeof client.email === "string" ? client.email.trim() : "",
    phone: typeof client.phone === "string" ? client.phone.trim() : "",
    address: typeof client.address === "string" ? client.address.trim() : "",
    notes: typeof client.notes === "string" ? client.notes.trim() : "",
    company_logo:
      typeof client.company_logo === "string" && client.company_logo.trim().startsWith("data:image/")
        ? client.company_logo.trim()
        : "",
  };
}

async function ensureUserDatabase() {
  await initializeDatabase();
}

async function getAllClients(username) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT id, company_name, contact_name, email, phone, address, notes, company_logo, archived_at, created_at
      FROM clients
      WHERE username = $1
        AND archived_at IS NULL
      ORDER BY company_name ASC, id ASC
    `,
    [username]
  );
  return result.rows.map(mapClientRow);
}

async function getArchivedClients(username) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT id, company_name, contact_name, email, phone, address, notes, company_logo, archived_at, created_at
      FROM clients
      WHERE username = $1
        AND archived_at IS NOT NULL
      ORDER BY archived_at DESC, company_name ASC, id ASC
    `,
    [username]
  );
  return result.rows.map(mapClientRow);
}

async function getClientById(username, id) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT id, company_name, contact_name, email, phone, address, notes, company_logo, archived_at, created_at
      FROM clients
      WHERE username = $1
        AND id = $2
    `,
    [username, id]
  );
  return mapClientRow(result.rows[0] || null);
}

async function createClient(username, client) {
  await initializeDatabase();
  const payload = normalizeClientPayload(client);
  const result = await pool.query(
    `
      INSERT INTO clients (
        username,
        company_name,
        contact_name,
        email,
        phone,
        address,
        notes,
        company_logo
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id
    `,
    [
      username,
      payload.company_name,
      payload.contact_name,
      payload.email,
      payload.phone,
      payload.address,
      payload.notes,
      payload.company_logo,
    ]
  );
  return getClientById(username, Number(result.rows[0].id));
}

async function updateClient(username, clientId, client) {
  await initializeDatabase();
  const payload = normalizeClientPayload(client);
  await pool.query(
    `
      UPDATE clients
      SET
        company_name = $3,
        contact_name = $4,
        email = $5,
        phone = $6,
        address = $7,
        notes = $8,
        company_logo = $9
      WHERE username = $1
        AND id = $2
    `,
    [
      username,
      clientId,
      payload.company_name,
      payload.contact_name,
      payload.email,
      payload.phone,
      payload.address,
      payload.notes,
      payload.company_logo,
    ]
  );
  return getClientById(username, clientId);
}

async function deleteClient(username, clientId) {
  await initializeDatabase();
  await pool.query(`DELETE FROM clients WHERE username = $1 AND id = $2`, [username, clientId]);
}

async function archiveClient(username, clientId) {
  await initializeDatabase();
  await pool.query(
    `
      UPDATE clients
      SET archived_at = NOW()
      WHERE username = $1
        AND id = $2
        AND archived_at IS NULL
    `,
    [username, clientId]
  );
}

async function restoreClient(username, clientId) {
  await initializeDatabase();
  await pool.query(
    `
      UPDATE clients
      SET archived_at = NULL
      WHERE username = $1
        AND id = $2
        AND archived_at IS NOT NULL
    `,
    [username, clientId]
  );
}

async function getWorkEntriesByClient(username, clientId, startDate = null, endDate = null) {
  await initializeDatabase();
  const result =
    typeof startDate === "string" && typeof endDate === "string"
      ? await pool.query(
          `
            SELECT id, client_id, work_date, day_type, arrival_time, departure_time,
                   lunch_break_minutes, worked_minutes, comment_text
            FROM work_entries
            WHERE username = $1
              AND client_id = $2
              AND work_date >= $3
              AND work_date < $4
            ORDER BY work_date ASC
          `,
          [username, clientId, startDate, endDate]
        )
      : await pool.query(
          `
            SELECT id, client_id, work_date, day_type, arrival_time, departure_time,
                   lunch_break_minutes, worked_minutes, comment_text
            FROM work_entries
            WHERE username = $1
              AND client_id = $2
            ORDER BY work_date ASC
          `,
          [username, clientId]
        );
  return result.rows.map(mapWorkEntryRow);
}

async function getWorkEntryByDate(username, clientId, workDate) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT id, client_id, work_date, day_type, arrival_time, departure_time,
             lunch_break_minutes, worked_minutes, comment_text
      FROM work_entries
      WHERE username = $1
        AND client_id = $2
        AND work_date = $3
    `,
    [username, clientId, workDate]
  );
  return mapWorkEntryRow(result.rows[0] || null);
}

async function saveWorkEntry(username, entry, originalWorkDate = "", options = {}) {
  await initializeDatabase();
  const connection = await pool.connect();
  let transactionOpen = false;
  try {
    await connection.query("BEGIN");
    transactionOpen = true;
    const source = originalWorkDate
      ? (await connection.query("SELECT id,client_id,work_date,day_type,arrival_time,departure_time,lunch_break_minutes,worked_minutes,comment_text FROM work_entries WHERE username=$1 AND client_id=$2 AND work_date=$3 FOR UPDATE", [username, entry.client_id, originalWorkDate])).rows[0]
      : null;
    if (originalWorkDate && !source) {
      await connection.query("ROLLBACK"); transactionOpen = false;
      return { ok: false, reason: "source_missing" };
    }
    if (source && (!options.expectedSourceFingerprint || workEntryFingerprint(mapWorkEntryRow(source)) !== options.expectedSourceFingerprint)) {
      await connection.query("ROLLBACK"); transactionOpen = false;
      return { ok: false, reason: "source_changed" };
    }
    const target = (await connection.query("SELECT id,client_id,work_date,day_type,arrival_time,departure_time,lunch_break_minutes,worked_minutes,comment_text FROM work_entries WHERE username=$1 AND client_id=$2 AND work_date=$3 FOR UPDATE", [username, entry.client_id, entry.work_date])).rows[0] || null;
    const sameRecord = source && target && String(source.id) === String(target.id);
    if (target && !sameRecord) {
      if (!options.allowReplace) {
        await connection.query("ROLLBACK"); transactionOpen = false;
        return { ok: false, reason: "target_exists" };
      }
      if (!options.expectedTargetFingerprint || workEntryFingerprint(mapWorkEntryRow(target)) !== options.expectedTargetFingerprint) {
        await connection.query("ROLLBACK"); transactionOpen = false;
        return { ok: false, reason: "target_changed" };
      }
      await connection.query("DELETE FROM work_entries WHERE username=$1 AND client_id=$2 AND id=$3", [username, entry.client_id, target.id]);
    }
    if (source) {
      await connection.query("UPDATE work_entries SET work_date=$1,day_type=$2,arrival_time=$3,departure_time=$4,lunch_break_minutes=$5,worked_minutes=$6,comment_text=$7,updated_at=NOW() WHERE username=$8 AND client_id=$9 AND id=$10", [entry.work_date,entry.day_type,entry.arrival_time,entry.departure_time,entry.lunch_break_minutes,entry.worked_minutes,entry.comment_text,username,entry.client_id,source.id]);
    } else if (target) {
      await connection.query("UPDATE work_entries SET day_type=$1,arrival_time=$2,departure_time=$3,lunch_break_minutes=$4,worked_minutes=$5,comment_text=$6,updated_at=NOW() WHERE username=$7 AND client_id=$8 AND id=$9", [entry.day_type,entry.arrival_time,entry.departure_time,entry.lunch_break_minutes,entry.worked_minutes,entry.comment_text,username,entry.client_id,target.id]);
    } else {
      await connection.query("INSERT INTO work_entries (username,client_id,work_date,day_type,arrival_time,departure_time,lunch_break_minutes,worked_minutes,comment_text) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [username,entry.client_id,entry.work_date,entry.day_type,entry.arrival_time,entry.departure_time,entry.lunch_break_minutes,entry.worked_minutes,entry.comment_text]);
    }
    await connection.query("COMMIT"); transactionOpen = false;
    return { ok: true };
  } catch (error) {
    if (transactionOpen) { try { await connection.query("ROLLBACK"); } catch (_) { /* preserve the write failure */ } }
    if (error.code === "23505") return { ok: false, reason: "target_exists" };
    throw error;
  } finally {
    connection.release();
  }
}

async function upsertWorkEntry(username, entry) {
  await initializeDatabase();
  await pool.query(
    `
      INSERT INTO work_entries (
        username,
        client_id,
        work_date,
        day_type,
        arrival_time,
        departure_time,
        lunch_break_minutes,
        worked_minutes,
        comment_text
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (username, client_id, work_date) DO UPDATE SET
        day_type = EXCLUDED.day_type,
        arrival_time = EXCLUDED.arrival_time,
        departure_time = EXCLUDED.departure_time,
        lunch_break_minutes = EXCLUDED.lunch_break_minutes,
        worked_minutes = EXCLUDED.worked_minutes,
        comment_text = EXCLUDED.comment_text,
        updated_at = NOW()
    `,
    [
      username,
      entry.client_id,
      entry.work_date,
      entry.day_type,
      entry.arrival_time,
      entry.departure_time,
      entry.lunch_break_minutes,
      entry.worked_minutes,
      entry.comment_text,
    ]
  );
}

async function deleteWorkEntry(username, clientId, workDate) {
  await initializeDatabase();
  await pool.query(
    `
      DELETE FROM work_entries
      WHERE username = $1
        AND client_id = $2
        AND work_date = $3
    `,
    [username, clientId, workDate]
  );
}

async function upsertPayPeriodSalary(username, payPeriodSalary) {
  await initializeDatabase();
  await pool.query(
    `
      INSERT INTO pay_period_salaries (
        username,
        client_id,
        pay_period_month,
        salary_amount_cents
      )
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (username, client_id, pay_period_month) DO UPDATE SET
        salary_amount_cents = EXCLUDED.salary_amount_cents,
        updated_at = NOW()
    `,
    [
      username,
      payPeriodSalary.client_id,
      payPeriodSalary.pay_period_month,
      payPeriodSalary.salary_amount_cents,
    ]
  );
}

async function deletePayPeriodSalary(username, clientId, payPeriodMonth) {
  await initializeDatabase();
  await pool.query(
    `
      DELETE FROM pay_period_salaries
      WHERE username = $1
        AND client_id = $2
        AND pay_period_month = $3
    `,
    [username, clientId, payPeriodMonth]
  );
}

async function getPayPeriodSalary(username, clientId, payPeriodMonth) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT salary_amount_cents
      FROM pay_period_salaries
      WHERE username = $1
        AND client_id = $2
        AND pay_period_month = $3
    `,
    [username, clientId, payPeriodMonth]
  );
  return result.rows[0] ? Number(result.rows[0].salary_amount_cents) : null;
}

async function getSettings(username) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT key, value
      FROM settings
      WHERE username = $1
    `,
    [username]
  );
  return Object.fromEntries(result.rows.map((row) => [row.key, row.value]));
}

async function upsertSettings(username, settings) {
  await initializeDatabase();
  const entries = Object.entries(settings);
  for (const [key, value] of entries) {
    await pool.query(
      `
        INSERT INTO settings (
          username,
          key,
          value,
          updated_at
        )
        VALUES ($1, $2, $3::jsonb, NOW())
        ON CONFLICT (username, key) DO UPDATE SET
          value = EXCLUDED.value,
          updated_at = NOW()
      `,
      [username, key, JSON.stringify(value)]
    );
  }
}

async function resetSettings(username) {
  await initializeDatabase();
  await pool.query(`DELETE FROM settings WHERE username = $1`, [username]);
}

async function getUserByUsername(username) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT id, username, password_salt, password_hash, recovery_code_salt, recovery_code_hash, recovery_code_expires_at_ms, created_at
      FROM users
      WHERE username = $1
    `,
    [username]
  );
  return result.rows[0] || null;
}

async function createUser(user) {
  await initializeDatabase();
  await pool.query(
    `
      INSERT INTO users (
        username,
        password_salt,
        password_hash,
        recovery_code_salt,
        recovery_code_hash,
        recovery_code_expires_at_ms,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
    `,
    [
      user.username,
      user.password_salt,
      user.password_hash,
      user.recovery_code_salt,
      user.recovery_code_hash,
      user.recovery_code_expires_at_ms ?? null,
      nowIsoString(),
    ]
  );
}

async function deleteUserAfterFailedProvisioning(username) {
  await initializeDatabase();
  await pool.query(`DELETE FROM users WHERE username = $1`, [username]);
}

async function updateUserPassword(user) {
  await initializeDatabase();
  await pool.query(
    `
      UPDATE users
      SET password_salt = $2, password_hash = $3, updated_at = $4
      WHERE username = $1
    `,
    [user.username, user.password_salt, user.password_hash, nowIsoString()]
  );
}

async function updateUserPasswordAndRecoveryCode(user) {
  await initializeDatabase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `
        UPDATE users
        SET
          password_salt = $2,
          password_hash = $3,
          recovery_code_salt = $4,
          recovery_code_hash = $5,
          recovery_code_expires_at_ms = $6,
          updated_at = $7
        WHERE username = $1
          AND recovery_code_salt = $8
          AND recovery_code_hash = $9
          AND recovery_code_expires_at_ms IS NOT DISTINCT FROM $10
      `,
      [
        user.username,
        user.password_salt,
        user.password_hash,
        user.recovery_code_salt,
        user.recovery_code_hash,
        user.recovery_code_expires_at_ms,
        nowIsoString(),
        user.previous_recovery_code_salt,
        user.previous_recovery_code_hash,
        user.previous_recovery_code_expires_at_ms ?? null,
      ]
    );
    if (result.rowCount !== 1) {
      await client.query("ROLLBACK");
      return false;
    }
    await client.query(`DELETE FROM sessions WHERE username = $1`, [user.username]);
    await client.query(
      `UPDATE mobile_auth_tokens SET revoked_at = $2 WHERE username = $1 AND revoked_at IS NULL`,
      [user.username, nowIsoString()]
    );
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function upsertSession(session) {
  await initializeDatabase();
  await pool.query(
    `
      INSERT INTO sessions (
        token,
        username,
        expires_at_ms,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $4)
      ON CONFLICT (token) DO UPDATE SET
        username = EXCLUDED.username,
        expires_at_ms = EXCLUDED.expires_at_ms,
        updated_at = EXCLUDED.updated_at
    `,
    [hashSessionToken(session.token), session.username, session.expires_at_ms, nowIsoString()]
  );
}

async function getSessionByToken(token) {
  await initializeDatabase();
  const [hashedToken, legacyToken] = sessionTokenLookupValues(token);
  const result = await pool.query(
    `
      SELECT token, username, expires_at_ms
      FROM sessions
      WHERE token = $1 OR token = $2
      ORDER BY CASE WHEN token = $1 THEN 0 ELSE 1 END
      LIMIT 1
    `,
    [hashedToken, legacyToken]
  );
  return result.rows[0] ? { ...result.rows[0], token } : null;
}

async function touchSession(token, expiresAtMs) {
  await initializeDatabase();
  const result = await pool.query(
    `UPDATE sessions SET expires_at_ms = $3, updated_at = $4 WHERE token = $1 OR token = $2`,
    [...sessionTokenLookupValues(token), expiresAtMs, nowIsoString()]
  );
  return result.rowCount === 1;
}

async function deleteSession(token) {
  await initializeDatabase();
  await pool.query(`DELETE FROM sessions WHERE token = $1 OR token = $2`, sessionTokenLookupValues(token));
}

async function deleteExpiredSessions(nowMs) {
  await initializeDatabase();
  await pool.query(`DELETE FROM sessions WHERE expires_at_ms <= $1`, [nowMs]);
}

async function consumeAuthRateLimitBucket(key, maxAttempts, windowMs) {
  await initializeDatabase();
  const nowMs = Date.now();
  const normalizedMax = Math.max(1, Math.floor(Number(maxAttempts) || 1));
  const normalizedWindow = Math.max(1, Math.floor(Number(windowMs) || 1));
  const result = await pool.query(`
    INSERT INTO auth_rate_limit_buckets (key_hash, attempt_count, reset_at_ms)
    VALUES ($1, 1, $2::bigint + $3::bigint)
    ON CONFLICT (key_hash) DO UPDATE SET
      attempt_count = CASE
        WHEN auth_rate_limit_buckets.reset_at_ms <= $2::bigint THEN 1
        WHEN auth_rate_limit_buckets.attempt_count <= $4 THEN auth_rate_limit_buckets.attempt_count + 1
        ELSE auth_rate_limit_buckets.attempt_count
      END,
      reset_at_ms = CASE
        WHEN auth_rate_limit_buckets.reset_at_ms <= $2::bigint THEN $2::bigint + $3::bigint
        ELSE auth_rate_limit_buckets.reset_at_ms
      END
    RETURNING attempt_count, reset_at_ms
  `, [hashRateLimitKey(key), nowMs, normalizedWindow, normalizedMax]);
  rateLimitBucketOperations += 1;
  if (rateLimitBucketOperations % 256 === 0) {
    await pool.query("DELETE FROM auth_rate_limit_buckets WHERE reset_at_ms <= $1", [nowMs]);
  }
  const attemptCount = Number(result.rows[0].attempt_count);
  const resetAtMs = Number(result.rows[0].reset_at_ms);
  const allowed = attemptCount <= normalizedMax;
  return {
    allowed,
    remaining: Math.max(0, normalizedMax - attemptCount),
    ...(allowed ? {} : { retryAfterMs: Math.max(0, resetAtMs - nowMs) }),
  };
}

async function createMobileAuthToken(token) {
  await initializeDatabase();
  await pool.query(
    `
      INSERT INTO mobile_auth_tokens (token_hash, username, expires_at_ms, created_at, last_used_at)
      VALUES ($1, $2, $3, $4, $4)
    `,
    [token.token_hash, token.username, token.expires_at_ms, nowIsoString()]
  );
}

async function getMobileAuthTokenByHash(tokenHash) {
  await initializeDatabase();
  const result = await pool.query(
    `
      SELECT token_hash, username, expires_at_ms, revoked_at
      FROM mobile_auth_tokens
      WHERE token_hash = $1
    `,
    [tokenHash]
  );
  return result.rows[0] || null;
}

async function touchMobileAuthToken(tokenHash) {
  await initializeDatabase();
  await pool.query(
    `UPDATE mobile_auth_tokens SET last_used_at = $2 WHERE token_hash = $1`,
    [tokenHash, nowIsoString()]
  );
}

async function revokeMobileAuthToken(tokenHash) {
  await initializeDatabase();
  await pool.query(
    `UPDATE mobile_auth_tokens SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash, nowIsoString()]
  );
}

async function revokeMobileAuthTokensByUsername(username) {
  await initializeDatabase();
  await pool.query(
    `UPDATE mobile_auth_tokens SET revoked_at = $2 WHERE username = $1 AND revoked_at IS NULL`,
    [username, nowIsoString()]
  );
}

async function deleteExpiredMobileAuthTokens(nowMs) {
  await initializeDatabase();
  await pool.query(`DELETE FROM mobile_auth_tokens WHERE expires_at_ms <= $1`, [nowMs]);
}

async function healthCheck() {
  await initializeDatabase();
  const table = await pool.query("SELECT to_regclass('public.hours_schema_migrations') IS NOT NULL AS migration_table_exists");
  if (!table.rows[0]?.migration_table_exists) return { ok: false, engine: "postgres" };
  const result = await pool.query("SELECT EXISTS (SELECT 1 FROM hours_schema_migrations WHERE version >= $1) AS ready", [POSTGRES_SCHEMA_VERSION]);
  return { ok: Boolean(result.rows[0]?.ready), engine: "postgres" };
}

async function getWorkTimer(username) {
  await initializeDatabase();
  const result = await pool.query("SELECT version, state_json FROM work_timers WHERE username = $1", [username]);
  const row = result.rows[0];
  return row ? { version: row.version, state: JSON.parse(row.state_json) } : { version: 0, state: null };
}

async function saveWorkTimer(username, version, state) {
  await initializeDatabase();
  const json = JSON.stringify(state);
  const result = version === 0
    ? await pool.query("INSERT INTO work_timers (username, version, state_json) VALUES ($1, 1, $2) ON CONFLICT(username) DO NOTHING RETURNING version", [username, json])
    : await pool.query("UPDATE work_timers SET version = version + 1, state_json = $1 WHERE username = $2 AND version = $3 RETURNING version", [json, username, version]);
  return result.rowCount === 1 ? { version: version + 1, state } : null;
}

async function readAccountSnapshot(connection, username) {
  const { fields, canonicalRow } = require("./services/account-backup");
  const data = {};
  for (const [table, columns] of Object.entries(fields)) {
    const result = await connection.query(`SELECT ${columns.join(",")} FROM ${table} WHERE username=$1 ORDER BY ${table === "clients" ? "id" : table === "work_entries" ? "client_id,work_date" : "client_id,pay_period_month"}`, [username]);
    data[table] = result.rows.map(canonicalRow);
  }
  const result = await connection.query("SELECT key,value FROM settings WHERE username=$1 ORDER BY key",[username]);
  data.settings = Object.fromEntries(result.rows.map(row=>[row.key,row.value]));
  return data;
}
async function getAccountSnapshot(username) {
  await initializeDatabase();
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const data = await readAccountSnapshot(connection,username);
    await connection.query("COMMIT");
    return data;
  } catch(error) { await connection.query("ROLLBACK"); throw error; }
  finally { connection.release(); }
}
async function restoreAccountSnapshot(username, data, expectedDigest, preserve) {
  await initializeDatabase();
  const { fields, digest } = require("./services/account-backup");
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    await connection.query("SELECT username FROM users WHERE username=$1 FOR UPDATE",[username]);
    const timerRow = (await connection.query("SELECT state_json FROM work_timers WHERE username=$1 FOR UPDATE",[username])).rows[0];
    const timer = timerRow ? JSON.parse(timerRow.state_json) : null;
    if (timer && timer.end === null) { const error=new Error("Arrêtez le chronomètre avant la restauration."); error.status=409; throw error; }
    const before = await readAccountSnapshot(connection,username);
    if (digest(before) !== expectedDigest) { const error = new Error("Les données ont changé. Recommencez l’aperçu."); error.status=409; throw error; }
    preserve(before);
    for (const table of ["work_entries","pay_period_salaries","clients","settings"]) await connection.query(`DELETE FROM ${table} WHERE username=$1`,[username]);
    const ids = new Map();
    for (const [table, columns] of Object.entries(fields)) {
      const cols = columns.filter(c=>c !== "id");
      for (const row of data[table]) {
        const result = await connection.query(`INSERT INTO ${table} (username,${cols.join(",")}) VALUES ($1,${cols.map((_,i)=>`$${i+2}`).join(",")}) RETURNING id`,[username,...cols.map(c=>c === "client_id" ? ids.get(row.client_id) : row[c])]);
        if (table === "clients") ids.set(row.id,Number(result.rows[0].id));
      }
    }
    for (const [key,value] of Object.entries(data.settings)) await connection.query("INSERT INTO settings (username,key,value) VALUES ($1,$2,$3::jsonb)",[username,key,JSON.stringify(value)]);
    const after = await readAccountSnapshot(connection,username);
    require("./services/account-backup").verifyRestored(after,data,ids);
    await connection.query("COMMIT");
    return after;
  } catch(error) { await connection.query("ROLLBACK"); throw error; }
  finally { connection.release(); }
}

module.exports = {
  getAccountSnapshot,
  restoreAccountSnapshot,
  async getLastWorkedEntry(username, clientId, beforeDate, earliestDate = null) {
    await initializeDatabase();
    const result = await pool.query(`SELECT day_type, arrival_time, departure_time, lunch_break_minutes
      FROM work_entries WHERE username = $1 AND client_id = $2 AND work_date < $3 AND ($4::date IS NULL OR work_date >= $4::date) AND worked_minutes > 0
      ORDER BY work_date DESC LIMIT 1`, [username, clientId, beforeDate, earliestDate]);
    return result.rows[0] || null;
  },
  getWorkTimer,
  saveWorkTimer,
  ensureUserDatabase,
  getAllClients,
  getArchivedClients,
  getClientById,
  createClient,
  updateClient,
  deleteClient,
  archiveClient,
  restoreClient,
  getWorkEntriesByClient,
  getWorkEntryByDate,
  upsertWorkEntry,
  saveWorkEntry,
  deleteWorkEntry,
  upsertPayPeriodSalary,
  deletePayPeriodSalary,
  getPayPeriodSalary,
  getSettings,
  upsertSettings,
  resetSettings,
  getUserByUsername,
  createUser,
  getUserRole: async (username) => {
    await initializeDatabase();
    const result = await pool.query("SELECT role FROM users WHERE username = $1", [username]);
    return result.rows[0]?.role;
  },
  deleteUserAfterFailedProvisioning,
  updateUserPassword,
  updateUserPasswordAndRecoveryCode,
  upsertSession,
  getSessionByToken,
  touchSession,
  deleteSession,
  deleteExpiredSessions,
  consumeAuthRateLimitBucket,
  createMobileAuthToken,
  getMobileAuthTokenByHash,
  touchMobileAuthToken,
  revokeMobileAuthToken,
  revokeMobileAuthTokensByUsername,
  deleteExpiredMobileAuthTokens,
  healthCheck,
  close,
};
