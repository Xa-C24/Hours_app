"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { migrateSqliteAccountRoles } = require("../services/sqlite-account-roles");

test("v3 SQLite role constraint upgrades without losing users, sessions, tokens, indexes or sequence", () => {
  const db = new Database(":memory:");
  try {
    db.pragma("foreign_keys = ON");
    db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE,
        user_id TEXT UNIQUE, role INTEGER NOT NULL DEFAULT 1 CHECK (role IN (1, 2)),
        password_hash TEXT NOT NULL);
      CREATE INDEX idx_users_username ON users(username);
      CREATE TABLE sessions (token TEXT PRIMARY KEY, username TEXT REFERENCES users(username) ON DELETE CASCADE);
      CREATE TABLE mobile_auth_tokens (token TEXT PRIMARY KEY, username TEXT REFERENCES users(username) ON DELETE CASCADE);
      CREATE TABLE work_timers (username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE);
      INSERT INTO users VALUES (1,'free','id1',1,'hash1'),(2,'admin','id2',2,'hash2'),(99,'old','id99',1,'hash99');
      DELETE FROM users WHERE id=99;
      INSERT INTO sessions VALUES ('session','admin');
      INSERT INTO mobile_auth_tokens VALUES ('token','free');
      INSERT INTO work_timers VALUES ('admin');
    `);
    const original = db.prepare("SELECT * FROM users").all();
    migrateSqliteAccountRoles(db);
    migrateSqliteAccountRoles(db);
    assert.deepEqual(db.prepare("SELECT * FROM users").all(),original);
    assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n,1);
    assert.equal(db.prepare("SELECT count(*) n FROM mobile_auth_tokens").get().n,1);
    assert.equal(db.prepare("SELECT count(*) n FROM work_timers").get().n,1);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_users_username'").get());
    assert.equal(db.pragma("foreign_keys",{simple:true}),1);
    assert.deepEqual(db.pragma("foreign_key_check"),[]);
    assert.equal(db.prepare("INSERT INTO users(username,password_hash) VALUES ('new','hash')").run().lastInsertRowid,100);
    assert.equal(db.prepare("SELECT role FROM users WHERE username='new'").get().role,1);
    db.prepare("UPDATE users SET role=3 WHERE username='new'").run();
    assert.throws(()=>db.prepare("UPDATE users SET role=0").run(),/CHECK/);
    assert.throws(()=>db.prepare("UPDATE users SET role=4").run(),/CHECK/);
    assert.throws(()=>db.prepare("UPDATE users SET role=NULL").run(),/NOT NULL/);
    assert.throws(()=>db.prepare("INSERT INTO sessions VALUES ('bad','unknown')").run(),/FOREIGN KEY/);
  } finally { db.close(); }
});
