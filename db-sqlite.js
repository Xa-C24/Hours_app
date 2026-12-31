const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const { workEntryFingerprint } = require("./services/work-entry-service");
const { hashSessionToken, sessionTokenLookupValues } = require("./services/session-token");
const { hashRateLimitKey } = require("./services/auth-rate-limit");

const defaultDbPath = path.resolve(__dirname, "data", "hours.db");
const configuredDbPath =
  typeof process.env.DB_PATH === "string" && process.env.DB_PATH.trim()
    ? process.env.DB_PATH.trim()
    : defaultDbPath;
const dbPath = path.isAbsolute(configuredDbPath)
  ? configuredDbPath
  : path.resolve(process.cwd(), configuredDbPath);
const dbDir = path.dirname(dbPath);
const userDbsDir = path.join(dbDir, "users");

fs.mkdirSync(dbDir, { recursive: true });
fs.mkdirSync(userDbsDir, { recursive: true });

const authDb = new Database(dbPath);
authDb.pragma("journal_mode = WAL");
authDb.pragma("foreign_keys = ON");

const authSchemaSql = `
CREATE TABLE IF NOT EXISTS work_timers (
  username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  role INTEGER NOT NULL DEFAULT 1 CHECK (role IN (1, 2)),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_code_salt TEXT,
  recovery_code_hash TEXT,
  recovery_code_expires_at_ms INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_username
  ON users (username);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (username) REFERENCES users (username) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_username
  ON sessions (username);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at_ms
  ON sessions (expires_at_ms);

CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (
  key_hash TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
  reset_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limit_buckets_reset_at_ms
  ON auth_rate_limit_buckets (reset_at_ms);

CREATE TABLE IF NOT EXISTS mobile_auth_tokens (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (username) REFERENCES users (username) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_tokens_username
  ON mobile_auth_tokens (username);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_tokens_expires_at_ms
  ON mobile_auth_tokens (expires_at_ms);
`;

const clientsSchemaSql = `
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  company_logo TEXT NOT NULL DEFAULT '',
  archived_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clients_company_name
  ON clients (company_name);
`;

const workEntriesSchemaSql = `
CREATE TABLE IF NOT EXISTS work_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  work_date TEXT NOT NULL
    CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  day_type TEXT NOT NULL DEFAULT 'office',
  arrival_time TEXT NOT NULL
    CHECK (arrival_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  departure_time TEXT NOT NULL
    CHECK (departure_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  lunch_break_minutes INTEGER NOT NULL
    CHECK (lunch_break_minutes >= 0),
  worked_minutes INTEGER NOT NULL
    CHECK (worked_minutes >= 0),
  comment_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  UNIQUE (client_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_work_entries_client_date
  ON work_entries (client_id, work_date);
`;

const payPeriodSalariesSchemaSql = `
CREATE TABLE IF NOT EXISTS pay_period_salaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  pay_period_month TEXT NOT NULL
    CHECK (pay_period_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  salary_amount_cents INTEGER NOT NULL
    CHECK (salary_amount_cents >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  UNIQUE (client_id, pay_period_month)
);

CREATE INDEX IF NOT EXISTS idx_pay_period_salaries_client_month
  ON pay_period_salaries (client_id, pay_period_month);
`;

const settingsSchemaSql = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

authDb.exec(authSchemaSql);

function tableExists(database, tableName) {
  const row = database
    .prepare(
      `
        SELECT name
        FROM sqlite_master
        WHERE type = 'table' AND name = ?
      `
    )
    .get(tableName);
  return Boolean(row);
}

function getTableColumns(database, tableName) {
  if (!tableExists(database, tableName)) {
    return [];
  }
  return database.prepare(`PRAGMA table_info(${tableName})`).all();
}

function ensureUsersRecoveryColumns(database) {
  const columns = getTableColumns(database, "users");
  const hasRecoverySaltColumn = columns.some((column) => column.name === "recovery_code_salt");
  const hasRecoveryHashColumn = columns.some((column) => column.name === "recovery_code_hash");
  const hasRecoveryExpiryColumn = columns.some((column) => column.name === "recovery_code_expires_at_ms");

  if (!hasRecoverySaltColumn) {
    database.prepare("ALTER TABLE users ADD COLUMN recovery_code_salt TEXT").run();
  }
  if (!hasRecoveryHashColumn) {
    database.prepare("ALTER TABLE users ADD COLUMN recovery_code_hash TEXT").run();
  }
  if (!hasRecoveryExpiryColumn) {
    database.prepare("ALTER TABLE users ADD COLUMN recovery_code_expires_at_ms INTEGER").run();
  }
}

function ensureClientsTable(database) {
  database.exec(clientsSchemaSql);
  const columns = getTableColumns(database, "clients");
  const hasArchivedAtColumn = columns.some((column) => column.name === "archived_at");
  const hasCompanyLogoColumn = columns.some((column) => column.name === "company_logo");

  if (!hasArchivedAtColumn) {
    database.prepare("ALTER TABLE clients ADD COLUMN archived_at TEXT").run();
  }
  if (!hasCompanyLogoColumn) {
    database.prepare("ALTER TABLE clients ADD COLUMN company_logo TEXT NOT NULL DEFAULT ''").run();
  }
}

function getOrCreateDefaultClientId(database) {
  ensureClientsTable(database);
  const existingClient = database
    .prepare(
      `
        SELECT id
        FROM clients
        WHERE archived_at IS NULL
        ORDER BY created_at ASC, id ASC
        LIMIT 1
      `
    )
    .get();

  if (existingClient) {
    return existingClient.id;
  }

  const result = database
    .prepare(
      `
        INSERT INTO clients (
          company_name,
          contact_name,
          email,
          phone,
          address,
          notes,
          company_logo,
          created_at
        )
        VALUES (
          'Client principal',
          '',
          '',
          '',
          '',
          '',
          '',
          datetime('now')
        )
      `
    )
    .run();

  return Number(result.lastInsertRowid);
}

function migrateWorkEntriesTable(database) {
  if (!tableExists(database, "work_entries")) {
    database.exec(workEntriesSchemaSql);
    return;
  }

  const columns = getTableColumns(database, "work_entries");
  const hasClientId = columns.some((column) => column.name === "client_id");
  const hasCommentColumn = columns.some((column) => column.name === "comment_text");
  const hasDayTypeColumn = columns.some((column) => column.name === "day_type");
  const hasIdColumn = columns.some((column) => column.name === "id");
  const hasPrimaryKeyOnWorkDate = columns.some(
    (column) => column.name === "work_date" && Number(column.pk) === 1
  );

  const indexList = database.prepare("PRAGMA index_list(work_entries)").all();
  const hasUniqueClientDateIndex = indexList.some((index) => {
    if (!index.unique) {
      return false;
    }
    const indexInfo = database.prepare(`PRAGMA index_info(${index.name})`).all();
    const indexedColumns = indexInfo.map((column) => column.name).join(",");
    return indexedColumns === "client_id,work_date";
  });

  if (hasClientId && hasIdColumn && !hasPrimaryKeyOnWorkDate && hasUniqueClientDateIndex) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_work_entries_client_date
        ON work_entries (client_id, work_date);
    `);
    return;
  }

  const defaultClientId = getOrCreateDefaultClientId(database);
  const dayTypeSelect = hasDayTypeColumn ? "day_type" : "'office'";
  const commentSelect = hasCommentColumn ? "comment_text" : "''";
  const clientIdSelect = hasClientId ? "client_id" : String(defaultClientId);

  database.exec(`
    BEGIN;

    CREATE TABLE work_entries_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL,
      work_date TEXT NOT NULL
        CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
      day_type TEXT NOT NULL DEFAULT 'office',
      arrival_time TEXT NOT NULL
        CHECK (arrival_time GLOB '[0-2][0-9]:[0-5][0-9]'),
      departure_time TEXT NOT NULL
        CHECK (departure_time GLOB '[0-2][0-9]:[0-5][0-9]'),
      lunch_break_minutes INTEGER NOT NULL
        CHECK (lunch_break_minutes >= 0),
      worked_minutes INTEGER NOT NULL
        CHECK (worked_minutes >= 0),
      comment_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
      UNIQUE (client_id, work_date)
    );

    INSERT INTO work_entries_new (
      client_id,
      work_date,
      day_type,
      arrival_time,
      departure_time,
      lunch_break_minutes,
      worked_minutes,
      comment_text,
      created_at,
      updated_at
    )
    SELECT
      ${clientIdSelect},
      work_date,
      ${dayTypeSelect},
      arrival_time,
      departure_time,
      lunch_break_minutes,
      worked_minutes,
      ${commentSelect},
      created_at,
      updated_at
    FROM work_entries;

    DROP TABLE work_entries;
    ALTER TABLE work_entries_new RENAME TO work_entries;

    CREATE INDEX IF NOT EXISTS idx_work_entries_client_date
      ON work_entries (client_id, work_date);

    COMMIT;
  `);
}

function migratePayPeriodSalariesTable(database) {
  if (!tableExists(database, "pay_period_salaries")) {
    database.exec(payPeriodSalariesSchemaSql);
    return;
  }

  const columns = getTableColumns(database, "pay_period_salaries");
  const hasClientId = columns.some((column) => column.name === "client_id");
  const hasIdColumn = columns.some((column) => column.name === "id");
  const hasPrimaryKeyOnMonth = columns.some(
    (column) => column.name === "pay_period_month" && Number(column.pk) === 1
  );
  const indexList = database.prepare("PRAGMA index_list(pay_period_salaries)").all();
  const hasUniqueClientMonthIndex = indexList.some((index) => {
    if (!index.unique) {
      return false;
    }
    const indexInfo = database.prepare(`PRAGMA index_info(${index.name})`).all();
    const indexedColumns = indexInfo.map((column) => column.name).join(",");
    return indexedColumns === "client_id,pay_period_month";
  });

  if (hasClientId && hasIdColumn && !hasPrimaryKeyOnMonth && hasUniqueClientMonthIndex) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_pay_period_salaries_client_month
        ON pay_period_salaries (client_id, pay_period_month);
    `);
    return;
  }

  const defaultClientId = getOrCreateDefaultClientId(database);
  const clientIdSelect = hasClientId ? "client_id" : String(defaultClientId);

  database.exec(`
    BEGIN;

    CREATE TABLE pay_period_salaries_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL,
      pay_period_month TEXT NOT NULL
        CHECK (pay_period_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
      salary_amount_cents INTEGER NOT NULL
        CHECK (salary_amount_cents >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
      UNIQUE (client_id, pay_period_month)
    );

    INSERT INTO pay_period_salaries_new (
      client_id,
      pay_period_month,
      salary_amount_cents,
      created_at,
      updated_at
    )
    SELECT
      ${clientIdSelect},
      pay_period_month,
      salary_amount_cents,
      created_at,
      updated_at
    FROM pay_period_salaries;

    DROP TABLE pay_period_salaries;
    ALTER TABLE pay_period_salaries_new RENAME TO pay_period_salaries;

    CREATE INDEX IF NOT EXISTS idx_pay_period_salaries_client_month
      ON pay_period_salaries (client_id, pay_period_month);

    COMMIT;
  `);
}

function initializeUserDatabase(database) {
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  ensureClientsTable(database);
  migrateWorkEntriesTable(database);
  migratePayPeriodSalariesTable(database);
  database.exec(settingsSchemaSql);
}

ensureUsersRecoveryColumns(authDb);
// Serialize the check and DDL for concurrent app starts on an older database.
authDb.transaction(() => {
  if (!getTableColumns(authDb, "users").some(({ name }) => name === "role")) {
    authDb.exec("ALTER TABLE users ADD COLUMN role INTEGER NOT NULL DEFAULT 1 CHECK (role IN (1, 2))");
  }
}).immediate();
const getUserRoleStmt = authDb.prepare("SELECT role FROM users WHERE username = ?");

const usersHasUserIdColumn = authDb.pragma("table_info(users)")
  .some((column) => column.name === "user_id");

const getUserByUsernameStmt = authDb.prepare(`
  SELECT
    id,
    username,
    password_salt,
    password_hash,
    recovery_code_salt,
    recovery_code_hash,
    recovery_code_expires_at_ms,
    created_at
  FROM users
  WHERE username = ?
`);

const createUserStmt = authDb.prepare(`
  INSERT INTO users (
    username,
    password_salt,
    password_hash,
    recovery_code_salt,
    recovery_code_hash,
    recovery_code_expires_at_ms,
    ${usersHasUserIdColumn ? "user_id," : ""}
    created_at,
    updated_at
  )
  VALUES (
    @username,
    @password_salt,
    @password_hash,
    @recovery_code_salt,
    @recovery_code_hash,
    @recovery_code_expires_at_ms,
    ${usersHasUserIdColumn ? "@user_id," : ""}
    datetime('now'),
    datetime('now')
  )
`);

const updateUserPasswordStmt = authDb.prepare(`
  UPDATE users
  SET
    password_salt = @password_salt,
    password_hash = @password_hash,
    updated_at = datetime('now')
  WHERE username = @username
`);

const updateUserPasswordAndRecoveryCodeStmt = authDb.prepare(`
  UPDATE users
  SET
    password_salt = @password_salt,
    password_hash = @password_hash,
    recovery_code_salt = @recovery_code_salt,
    recovery_code_hash = @recovery_code_hash,
    recovery_code_expires_at_ms = @recovery_code_expires_at_ms,
    updated_at = datetime('now')
  WHERE username = @username
    AND recovery_code_salt = @previous_recovery_code_salt
    AND recovery_code_hash = @previous_recovery_code_hash
    AND recovery_code_expires_at_ms IS @previous_recovery_code_expires_at_ms
`);

const upsertSessionStmt = authDb.prepare(`
  INSERT INTO sessions (
    token,
    username,
    expires_at_ms,
    created_at,
    updated_at
  )
  VALUES (
    @token,
    @username,
    @expires_at_ms,
    datetime('now'),
    datetime('now')
  )
  ON CONFLICT(token) DO UPDATE SET
    username = excluded.username,
    expires_at_ms = excluded.expires_at_ms,
    updated_at = datetime('now')
`);

const getSessionByTokenStmt = authDb.prepare(`
  SELECT
    token,
    username,
    expires_at_ms
  FROM sessions
  WHERE token = ? OR token = ?
  ORDER BY CASE WHEN token = ? THEN 0 ELSE 1 END
  LIMIT 1
`);

const touchSessionStmt = authDb.prepare(`
  UPDATE sessions
  SET expires_at_ms = ?, updated_at = datetime('now')
  WHERE token = ? OR token = ?
`);

const deleteSessionStmt = authDb.prepare(`
  DELETE FROM sessions
  WHERE token = ? OR token = ?
`);

const deleteExpiredSessionsStmt = authDb.prepare(`
  DELETE FROM sessions
  WHERE expires_at_ms <= ?
`);

const consumeAuthRateLimitBucketStmt = authDb.prepare(`
  INSERT INTO auth_rate_limit_buckets (key_hash, attempt_count, reset_at_ms)
  VALUES (@key_hash, 1, @reset_at_ms)
  ON CONFLICT(key_hash) DO UPDATE SET
    attempt_count = CASE
      WHEN auth_rate_limit_buckets.reset_at_ms <= @now_ms THEN 1
      WHEN auth_rate_limit_buckets.attempt_count <= @max_attempts THEN auth_rate_limit_buckets.attempt_count + 1
      ELSE auth_rate_limit_buckets.attempt_count
    END,
    reset_at_ms = CASE
      WHEN auth_rate_limit_buckets.reset_at_ms <= @now_ms THEN @reset_at_ms
      ELSE auth_rate_limit_buckets.reset_at_ms
    END
  RETURNING attempt_count, reset_at_ms
`);

const userStores = new Map();
let closePromise = null;
let rateLimitBucketOperations = 0;

function close() {
  if (closePromise) return closePromise;
  closePromise = (async () => {
    const errors = [];
    for (const store of userStores.values()) {
      try {
        store.database.close();
      } catch (error) {
        errors.push(error);
      }
    }
    userStores.clear();
    try {
      authDb.close();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors, "One or more SQLite connections could not be closed.");
  })();
  return closePromise;
}

function migrateExistingUserDbs() {
  if (!fs.existsSync(userDbsDir)) {
    return;
  }

  const files = fs.readdirSync(userDbsDir).filter((file) => file.endsWith(".db"));
  for (const file of files) {
    const filePath = path.join(userDbsDir, file);
    const userDb = new Database(filePath);
    initializeUserDatabase(userDb);
    userDb.close();
  }
}

migrateExistingUserDbs();

function getUserDbPath(username) {
  const usernameHash = crypto.createHash("sha256").update(username).digest("hex");
  return path.join(userDbsDir, `${usernameHash}.db`);
}

function getUserStore(username) {
  const safeUsername = typeof username === "string" ? username.trim() : "";
  if (!safeUsername) {
    throw new Error("Username is required to access user database.");
  }

  if (userStores.has(safeUsername)) {
    return userStores.get(safeUsername);
  }

  const userDbPath = getUserDbPath(safeUsername);
  const userDb = new Database(userDbPath);
  initializeUserDatabase(userDb);

  const upsertSettingStmt = userDb.prepare(`
    INSERT INTO settings (
      key,
      value,
      updated_at
    )
    VALUES (
      @key,
      @value,
      datetime('now')
    )
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now')
  `);

  const store = {
    database: userDb,
    getAllClientsStmt: userDb.prepare(`
      SELECT
        id,
        company_name,
        contact_name,
        email,
        phone,
        address,
        notes,
        company_logo,
        archived_at,
        created_at
      FROM clients
      WHERE archived_at IS NULL
      ORDER BY company_name COLLATE NOCASE ASC, id ASC
    `),
    getArchivedClientsStmt: userDb.prepare(`
      SELECT
        id,
        company_name,
        contact_name,
        email,
        phone,
        address,
        notes,
        company_logo,
        archived_at,
        created_at
      FROM clients
      WHERE archived_at IS NOT NULL
      ORDER BY archived_at DESC, company_name COLLATE NOCASE ASC, id ASC
    `),
    getClientByIdStmt: userDb.prepare(`
      SELECT
        id,
        company_name,
        contact_name,
        email,
        phone,
        address,
        notes,
        company_logo,
        archived_at,
        created_at
      FROM clients
      WHERE id = ?
    `),
    createClientStmt: userDb.prepare(`
      INSERT INTO clients (
        company_name,
        contact_name,
        email,
        phone,
        address,
        notes,
        company_logo,
        created_at
      )
      VALUES (
        @company_name,
        @contact_name,
        @email,
        @phone,
        @address,
        @notes,
        @company_logo,
        datetime('now')
      )
    `),
    updateClientStmt: userDb.prepare(`
      UPDATE clients
      SET
        company_name = @company_name,
        contact_name = @contact_name,
        email = @email,
        phone = @phone,
        address = @address,
        notes = @notes,
        company_logo = @company_logo
      WHERE id = @id
    `),
    deleteClientStmt: userDb.prepare(`
      DELETE FROM clients
      WHERE id = ?
    `),
    archiveClientStmt: userDb.prepare(`
      UPDATE clients
      SET archived_at = datetime('now')
      WHERE id = ?
        AND archived_at IS NULL
    `),
    restoreClientStmt: userDb.prepare(`
      UPDATE clients
      SET archived_at = NULL
      WHERE id = ?
        AND archived_at IS NOT NULL
    `),
    upsertWorkEntryStmt: userDb.prepare(`
      INSERT INTO work_entries (
        client_id,
        work_date,
        day_type,
        arrival_time,
        departure_time,
        lunch_break_minutes,
        worked_minutes,
        comment_text,
        created_at,
        updated_at
      )
      VALUES (
        @client_id,
        @work_date,
        @day_type,
        @arrival_time,
        @departure_time,
        @lunch_break_minutes,
        @worked_minutes,
        @comment_text,
        datetime('now'),
        datetime('now')
      )
      ON CONFLICT(client_id, work_date) DO UPDATE SET
        day_type = excluded.day_type,
        arrival_time = excluded.arrival_time,
        departure_time = excluded.departure_time,
        lunch_break_minutes = excluded.lunch_break_minutes,
        worked_minutes = excluded.worked_minutes,
        comment_text = excluded.comment_text,
        updated_at = datetime('now')
    `),
    deleteWorkEntryStmt: userDb.prepare(`
      DELETE FROM work_entries
      WHERE client_id = @client_id
        AND work_date = @work_date
    `),
    getWorkEntryByDateStmt: userDb.prepare(`
      SELECT
        id,
        client_id,
        work_date,
        day_type,
        arrival_time,
        departure_time,
        lunch_break_minutes,
        worked_minutes,
        comment_text
      FROM work_entries
      WHERE client_id = ?
        AND work_date = ?
    `),
    getWorkEntriesByClientStmt: userDb.prepare(`
      SELECT
        id,
        client_id,
        work_date,
        day_type,
        arrival_time,
        departure_time,
        lunch_break_minutes,
        worked_minutes,
        comment_text
      FROM work_entries
      WHERE client_id = ?
      ORDER BY work_date ASC
    `),
    getWorkEntriesByClientRangeStmt: userDb.prepare(`
      SELECT
        id,
        client_id,
        work_date,
        day_type,
        arrival_time,
        departure_time,
        lunch_break_minutes,
        worked_minutes,
        comment_text
      FROM work_entries
      WHERE client_id = ?
        AND work_date >= ?
        AND work_date < ?
      ORDER BY work_date ASC
    `),
    upsertPayPeriodSalaryStmt: userDb.prepare(`
      INSERT INTO pay_period_salaries (
        client_id,
        pay_period_month,
        salary_amount_cents,
        created_at,
        updated_at
      )
      VALUES (
        @client_id,
        @pay_period_month,
        @salary_amount_cents,
        datetime('now'),
        datetime('now')
      )
      ON CONFLICT(client_id, pay_period_month) DO UPDATE SET
        salary_amount_cents = excluded.salary_amount_cents,
        updated_at = datetime('now')
    `),
    deletePayPeriodSalaryStmt: userDb.prepare(`
      DELETE FROM pay_period_salaries
      WHERE client_id = ?
        AND pay_period_month = ?
    `),
    getPayPeriodSalaryStmt: userDb.prepare(`
      SELECT salary_amount_cents
      FROM pay_period_salaries
      WHERE client_id = ?
        AND pay_period_month = ?
    `),
    getAllSettingsStmt: userDb.prepare(`
      SELECT key, value
      FROM settings
    `),
    upsertSettingStmt,
    upsertSettingsTransaction: userDb.transaction((entries) => {
      for (const [key, value] of entries) {
        upsertSettingStmt.run({ key, value });
      }
    }),
    resetSettingsStmt: userDb.prepare(`
      DELETE FROM settings
    `),
  };

  userStores.set(safeUsername, store);
  return store;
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

function ensureUserDatabase(username) {
  getUserStore(username);
}

function getAllClients(username) {
  const store = getUserStore(username);
  return store.getAllClientsStmt.all();
}

function getArchivedClients(username) {
  const store = getUserStore(username);
  return store.getArchivedClientsStmt.all();
}

function getClientById(username, id) {
  const store = getUserStore(username);
  return store.getClientByIdStmt.get(id) || null;
}

function createClient(username, client) {
  const store = getUserStore(username);
  const payload = normalizeClientPayload(client);
  const result = store.createClientStmt.run(payload);
  return getClientById(username, Number(result.lastInsertRowid));
}

function updateClient(username, clientId, client) {
  const store = getUserStore(username);
  const payload = normalizeClientPayload(client);
  store.updateClientStmt.run({
    id: clientId,
    ...payload,
  });
  return getClientById(username, clientId);
}

function deleteClient(username, clientId) {
  const store = getUserStore(username);
  store.deleteClientStmt.run(clientId);
}

function archiveClient(username, clientId) {
  const store = getUserStore(username);
  store.archiveClientStmt.run(clientId);
}

function restoreClient(username, clientId) {
  const store = getUserStore(username);
  store.restoreClientStmt.run(clientId);
}

function getWorkEntriesByClient(username, clientId, startDate = null, endDate = null) {
  const store = getUserStore(username);
  if (typeof startDate === "string" && typeof endDate === "string") {
    return store.getWorkEntriesByClientRangeStmt.all(clientId, startDate, endDate);
  }
  return store.getWorkEntriesByClientStmt.all(clientId);
}

function getWorkEntryByDate(username, clientId, workDate) {
  const store = getUserStore(username);
  return store.getWorkEntryByDateStmt.get(clientId, workDate) || null;
}

function upsertWorkEntry(username, entry) {
  const store = getUserStore(username);
  store.upsertWorkEntryStmt.run(entry);
}

function saveWorkEntry(username, entry, originalWorkDate = "", options = {}) {
  const store = getUserStore(username);
  const transaction = store.database.transaction(() => {
    const source = originalWorkDate
      ? store.database.prepare("SELECT id,client_id,work_date,day_type,arrival_time,departure_time,lunch_break_minutes,worked_minutes,comment_text FROM work_entries WHERE client_id=? AND work_date=?").get(entry.client_id, originalWorkDate)
      : null;
    if (originalWorkDate && !source) return { ok: false, reason: "source_missing" };
    if (source && (!options.expectedSourceFingerprint || workEntryFingerprint(source) !== options.expectedSourceFingerprint)) return { ok: false, reason: "source_changed" };
    const target = store.database.prepare("SELECT id,client_id,work_date,day_type,arrival_time,departure_time,lunch_break_minutes,worked_minutes,comment_text FROM work_entries WHERE client_id=? AND work_date=?").get(entry.client_id, entry.work_date) || null;
    const sameRecord = source && target && Number(source.id) === Number(target.id);
    if (target && !sameRecord) {
      if (!options.allowReplace) return { ok: false, reason: "target_exists" };
      if (!options.expectedTargetFingerprint || workEntryFingerprint(target) !== options.expectedTargetFingerprint) return { ok: false, reason: "target_changed" };
      store.database.prepare("DELETE FROM work_entries WHERE client_id=? AND id=?").run(entry.client_id, target.id);
    }
    if (source) {
      store.database.prepare("UPDATE work_entries SET work_date=@work_date,day_type=@day_type,arrival_time=@arrival_time,departure_time=@departure_time,lunch_break_minutes=@lunch_break_minutes,worked_minutes=@worked_minutes,comment_text=@comment_text,updated_at=datetime('now') WHERE client_id=@client_id AND id=@id").run({ ...entry, id: source.id });
    } else if (target) {
      store.database.prepare("UPDATE work_entries SET day_type=@day_type,arrival_time=@arrival_time,departure_time=@departure_time,lunch_break_minutes=@lunch_break_minutes,worked_minutes=@worked_minutes,comment_text=@comment_text,updated_at=datetime('now') WHERE client_id=@client_id AND id=@id").run({ ...entry, id: target.id });
    } else {
      store.upsertWorkEntryStmt.run(entry);
    }
    return { ok: true };
  });
  return transaction.immediate();
}

function deleteWorkEntry(username, clientId, workDate) {
  const store = getUserStore(username);
  store.deleteWorkEntryStmt.run({ client_id: clientId, work_date: workDate });
}

function upsertPayPeriodSalary(username, payPeriodSalary) {
  const store = getUserStore(username);
  store.upsertPayPeriodSalaryStmt.run(payPeriodSalary);
}

function deletePayPeriodSalary(username, clientId, payPeriodMonth) {
  const store = getUserStore(username);
  store.deletePayPeriodSalaryStmt.run(clientId, payPeriodMonth);
}

function getPayPeriodSalary(username, clientId, payPeriodMonth) {
  const store = getUserStore(username);
  const row = store.getPayPeriodSalaryStmt.get(clientId, payPeriodMonth);
  return row ? row.salary_amount_cents : null;
}

function getSettings(username) {
  const store = getUserStore(username);
  return Object.fromEntries(
    store.getAllSettingsStmt.all().map((row) => {
      try {
        return [row.key, JSON.parse(row.value)];
      } catch (error) {
        return [row.key, row.value];
      }
    })
  );
}

function upsertSettings(username, settings) {
  const store = getUserStore(username);
  store.upsertSettingsTransaction(
    Object.entries(settings).map(([key, value]) => [key, JSON.stringify(value)])
  );
}

function resetSettings(username) {
  const store = getUserStore(username);
  store.resetSettingsStmt.run();
}

function getUserByUsername(username) {
  return getUserByUsernameStmt.get(username) || null;
}

function createUser(user) {
  createUserStmt.run({
    ...user,
    recovery_code_expires_at_ms: user.recovery_code_expires_at_ms ?? null,
    ...(usersHasUserIdColumn ? { user_id: user.user_id || crypto.randomUUID() } : {}),
  });
}

function deleteUserAfterFailedProvisioning(username) {
  return authDb.transaction(() => {
    authDb.prepare(`DELETE FROM users WHERE username = ?`).run(username);
  })();
}

function updateUserPassword(user) {
  updateUserPasswordStmt.run(user);
}

function updateUserPasswordAndRecoveryCode(user) {
  return authDb.transaction(() => {
    const result = updateUserPasswordAndRecoveryCodeStmt.run(user);
    if (result.changes !== 1) return false;
    authDb.prepare(`DELETE FROM sessions WHERE username = ?`).run(user.username);
    authDb.prepare(`UPDATE mobile_auth_tokens SET revoked_at = datetime('now') WHERE username = ? AND revoked_at IS NULL`).run(user.username);
    return true;
  })();
}

function upsertSession(session) {
  upsertSessionStmt.run({ ...session, token: hashSessionToken(session.token) });
}

function getSessionByToken(token) {
  const [hashedToken, legacyToken] = sessionTokenLookupValues(token);
  const session = getSessionByTokenStmt.get(hashedToken, legacyToken, hashedToken);
  return session ? { ...session, token } : null;
}

function touchSession(token, expiresAtMs) {
  return touchSessionStmt.run(expiresAtMs, ...sessionTokenLookupValues(token)).changes === 1;
}

function deleteSession(token) {
  deleteSessionStmt.run(...sessionTokenLookupValues(token));
}

function deleteExpiredSessions(nowMs) {
  deleteExpiredSessionsStmt.run(nowMs);
}

function consumeAuthRateLimitBucket(key, maxAttempts, windowMs) {
  const nowMs = Date.now();
  const normalizedMax = Math.max(1, Math.floor(Number(maxAttempts) || 1));
  const normalizedWindow = Math.max(1, Math.floor(Number(windowMs) || 1));
  const result = consumeAuthRateLimitBucketStmt.get({
    key_hash: hashRateLimitKey(key),
    now_ms: nowMs,
    reset_at_ms: nowMs + normalizedWindow,
    max_attempts: normalizedMax,
  });
  rateLimitBucketOperations += 1;
  if (rateLimitBucketOperations % 256 === 0) {
    authDb.prepare("DELETE FROM auth_rate_limit_buckets WHERE reset_at_ms <= ?").run(nowMs);
  }
  const resetAtMs = Number(result.reset_at_ms);
  const allowed = Number(result.attempt_count) <= normalizedMax;
  return {
    allowed,
    remaining: Math.max(0, normalizedMax - Number(result.attempt_count)),
    ...(allowed ? {} : { retryAfterMs: Math.max(0, resetAtMs - nowMs) }),
  };
}

function createMobileAuthToken(token) {
  authDb.prepare(`
    INSERT INTO mobile_auth_tokens (token_hash, username, expires_at_ms, created_at, last_used_at)
    VALUES (@token_hash, @username, @expires_at_ms, datetime('now'), datetime('now'))
  `).run(token);
}

function getMobileAuthTokenByHash(tokenHash) {
  return authDb.prepare(`
    SELECT token_hash, username, expires_at_ms, revoked_at
    FROM mobile_auth_tokens
    WHERE token_hash = ?
  `).get(tokenHash) || null;
}

function touchMobileAuthToken(tokenHash) {
  authDb.prepare(`UPDATE mobile_auth_tokens SET last_used_at = datetime('now') WHERE token_hash = ?`).run(tokenHash);
}

function revokeMobileAuthToken(tokenHash) {
  authDb.prepare(`
    UPDATE mobile_auth_tokens
    SET revoked_at = datetime('now')
    WHERE token_hash = ? AND revoked_at IS NULL
  `).run(tokenHash);
}

function revokeMobileAuthTokensByUsername(username) {
  authDb.prepare(`
    UPDATE mobile_auth_tokens
    SET revoked_at = datetime('now')
    WHERE username = ? AND revoked_at IS NULL
  `).run(username);
}

function deleteExpiredMobileAuthTokens(nowMs) {
  authDb.prepare(`DELETE FROM mobile_auth_tokens WHERE expires_at_ms <= ?`).run(nowMs);
}

async function healthCheck() {
  const row = authDb.prepare("SELECT 1 AS ok").get();
  return {
    ok: Boolean(row && row.ok === 1),
    engine: "sqlite",
  };
}

function getWorkTimer(username) {
  const row = authDb.prepare("SELECT version, state_json FROM work_timers WHERE username = ?").get(username);
  return row ? { version: row.version, state: JSON.parse(row.state_json) } : { version: 0, state: null };
}

function saveWorkTimer(username, version, state) {
  const json = JSON.stringify(state);
  const result = version === 0
    ? authDb.prepare("INSERT INTO work_timers (username, version, state_json) VALUES (?, 1, ?) ON CONFLICT(username) DO NOTHING").run(username, json)
    : authDb.prepare("UPDATE work_timers SET version = version + 1, state_json = ? WHERE username = ? AND version = ?").run(json, username, version);
  return result.changes === 1 ? { version: version + 1, state } : null;
}

function readAccountSnapshot(database) {
  const { fields } = require("./services/account-backup");
  const data = {};
  for (const [table, columns] of Object.entries(fields)) {
    data[table] = database.prepare(`SELECT ${columns.join(",")} FROM ${table} ORDER BY ${table === "clients" ? "id" : table === "work_entries" ? "client_id,work_date" : "client_id,pay_period_month"}`).all();
  }
  data.settings = Object.fromEntries(database.prepare("SELECT key,value FROM settings ORDER BY key").all().map(row=>[row.key,JSON.parse(row.value)]));
  return data;
}
function getAccountSnapshot(username) {
  const database = getUserStore(username).database;
  return database.transaction(()=>readAccountSnapshot(database))();
}
function restoreAccountSnapshot(username, data, expectedDigest, preserve) {
  const { fields, digest } = require("./services/account-backup");
  const database = getUserStore(username).database;
  return database.transaction(() => {
    const timer = getWorkTimer(username).state;
    if (timer && timer.end === null) { const error=new Error("Arrêtez le chronomètre avant la restauration."); error.status=409; throw error; }
    const before = readAccountSnapshot(database);
    if (digest(before) !== expectedDigest) { const error = new Error("Les données ont changé. Recommencez l’aperçu."); error.status = 409; throw error; }
    preserve(before);
    database.prepare("DELETE FROM work_entries").run();
    database.prepare("DELETE FROM pay_period_salaries").run();
    database.prepare("DELETE FROM clients").run();
    database.prepare("DELETE FROM settings").run();
    const ids = new Map();
    for (const [table, columns] of Object.entries(fields)) {
      const cols = columns.filter(c=>c !== "id");
      const insert = database.prepare(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(()=>"?").join(",")})`);
      for (const row of data[table]) {
        const result = insert.run(...cols.map(c=>c === "client_id" ? ids.get(row.client_id) : row[c]));
        if (table === "clients") ids.set(row.id,Number(result.lastInsertRowid));
      }
    }
    const setting = database.prepare("INSERT INTO settings (key,value,updated_at) VALUES (?,?,datetime('now'))");
    for (const [key,value] of Object.entries(data.settings)) setting.run(key,JSON.stringify(value));
    const after = readAccountSnapshot(database);
    require("./services/account-backup").verifyRestored(after,data,ids);
    return after;
  }).immediate();
}

function createStripeTestStore() {
  authDb.exec(`
    CREATE TABLE IF NOT EXISTS stripe_test_accounts (
      username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      customer TEXT UNIQUE
    )
  `);
  const select = authDb.prepare("SELECT token, customer FROM stripe_test_accounts WHERE username = ?");
  const insert = authDb.prepare("INSERT INTO stripe_test_accounts (username, token) VALUES (?, ?) ON CONFLICT(username) DO NOTHING");
  const bind = authDb.prepare("UPDATE stripe_test_accounts SET customer = ? WHERE username = ? AND token = ? AND customer IS NULL");
  return {
    get: (username) => select.get(username),
    ensure: authDb.transaction((username) => {
      insert.run(username, crypto.randomUUID());
      return select.get(username);
    }).immediate,
    bind: authDb.transaction((username, token, customer) => {
      bind.run(customer, username, token);
      const current = select.get(username);
      return current?.token === token ? current.customer : null;
    }).immediate,
  };
}

module.exports = {
  getAccountSnapshot,
  restoreAccountSnapshot,
  getLastWorkedEntry(username, clientId, beforeDate, earliestDate = null) {
    return getUserStore(username).database.prepare(`SELECT day_type, arrival_time, departure_time, lunch_break_minutes
      FROM work_entries WHERE client_id = ? AND work_date < ? AND (? IS NULL OR work_date >= ?) AND worked_minutes > 0
      ORDER BY work_date DESC LIMIT 1`).get(clientId, beforeDate, earliestDate, earliestDate) || null;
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
  createStripeTestStore,
  getUserByUsername,
  createUser,
  getUserRole: (username) => getUserRoleStmt.get(username)?.role,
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
