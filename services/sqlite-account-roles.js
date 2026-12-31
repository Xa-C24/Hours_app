"use strict";

const oldCheck = /CHECK\s*\(\s*role\s+IN\s*\(\s*1\s*,\s*2\s*\)\s*\)/i;
const newCheck = /CHECK\s*\(\s*role\s+IN\s*\(\s*1\s*,\s*2\s*,\s*3\s*\)\s*\)/i;
const quote = name => '"' + name.replace(/"/g, '""') + '"';

function migrateSqliteAccountRoles(db) {
  // Foreign keys must be switched off outside the transaction for the documented
  // SQLite table rebuild. All referencing rows and original schema objects survive.
  const fk = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      const columns = db.pragma("table_info(users)");
      if (!columns.some(column => column.name === "role")) {
        db.exec("ALTER TABLE users ADD COLUMN role INTEGER NOT NULL DEFAULT 1 CHECK (role IN (1, 2, 3))");
        return;
      }
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql;
      if (newCheck.test(sql)) return;
      if (!oldCheck.test(sql)) throw new Error("Unrecognized users role constraint; refusing automatic migration.");
      const rebuilt = sql.replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:"users"|users)\s*\(/i, "CREATE TABLE users_roles_upgrade (")
        .replace(oldCheck, "CHECK (role IN (1, 2, 3))");
      if (!rebuilt.startsWith("CREATE TABLE users_roles_upgrade (")) throw new Error("Unrecognized users table definition.");
      const objects = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='users' AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type").all();
      const seqTable = db.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").get();
      const sequence = seqTable && db.prepare("SELECT seq FROM sqlite_sequence WHERE name='users'").get();
      const names = columns.map(c => quote(c.name)).join(", ");
      db.exec(rebuilt);
      db.exec(`INSERT INTO users_roles_upgrade (${names}) SELECT ${names} FROM users`);
      db.exec("DROP TABLE users; ALTER TABLE users_roles_upgrade RENAME TO users;");
      for (const { sql } of objects) db.exec(sql);
      if (sequence) {
        const updated = db.prepare("UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name='users'").run(sequence.seq);
        if (!updated.changes) db.prepare("INSERT INTO sqlite_sequence (name,seq) VALUES ('users',?)").run(sequence.seq);
      }
      if (db.pragma("foreign_key_check").length) throw new Error("Foreign key violations after users role migration.");
    }).immediate();
  } finally {
    db.pragma("foreign_keys = " + (fk ? "ON" : "OFF"));
  }
}

module.exports = { migrateSqliteAccountRoles };
