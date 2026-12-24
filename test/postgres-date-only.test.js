const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

for (const tz of ["Europe/Paris", "UTC", "America/New_York"]) {
  test("PostgreSQL date-only backup retains the business day in " + tz, () => {
    const script = [
      'const { types } = require("pg");',
      'const { canonicalRow } = require("./services/account-backup");',
      'const { postgresDateOnly } = require("./services/postgres-date-only");',
      'const assert = require("node:assert/strict");',
      'const date = "2026-10-02";',
      'const timestamp = new Date("2026-10-02T18:21:12.000Z");',
      'const parsed = types.getTypeParser(types.builtins.DATE)(date);',
      'assert.equal(postgresDateOnly(parsed), date);',
      'assert.equal(postgresDateOnly(date), date);',
      'assert.deepEqual(canonicalRow({ work_date: parsed, updated_at: timestamp }),',
      '  { work_date: date, updated_at: timestamp.toISOString() });',
    ].join("\n");
    execFileSync(process.execPath, ["-e", script], {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env, TZ: tz },
    });
  });
}
