
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("free preview saves hours, restricts appearance and exports, and blocks Premium on the server", async () => {
  const temp = await fs.realpath(os.tmpdir());
  const fixture = await fs.mkdtemp(path.join(temp, "hours-free-plan-test-"));
  delete process.env.DATABASE_URL;
  process.env.DB_PATH = path.join(fixture, "test.db");
  process.env.ACCOUNT_BACKUP_DIR = path.join(fixture, "backups");
  process.env.NODE_ENV = "test";
  process.env.HOURS_LOCAL_FREEMIUM = "1";
  const db = require("../db");
  const { app } = require("../server");
  const username = "fixture-free-plan", token = "b".repeat(64), month = "2026-10", day = "2026-10-02";
  let server;
  try {
    db.createUser({ username, password_salt: "fixture", password_hash: "fixture", recovery_code_salt: null, recovery_code_hash: null });
    db.upsertSession({ token, username, expires_at_ms: Date.now()+60000 });
    const client = db.createClient(username, { company_name: "Client fictif" });
    db.upsertPayPeriodSalary(username, { client_id: client.id, pay_period_month: month, salary_amount_cents: 159925 });
    server = await new Promise((resolve,reject) => {
      const s = app.listen(0,"127.0.0.1",()=>resolve(s)); s.once("error",reject);
    });
    const base = "http://127.0.0.1:" + server.address().port;
    let cookie = "hours_session=" + token;
    const get = route => fetch(base+route,{headers:{cookie},redirect:"manual"});
    const q = "?month=" + month + "&clientId=" + client.id;
    const page = await get("/" + q);
    const csrfCookie = page.headers.getSetCookie().find(x=>x.startsWith("hours_csrf="))?.split(";")[0];
    assert.ok(csrfCookie);
    cookie += "; " + csrfCookie;
    const csrf = csrfCookie.slice(csrfCookie.indexOf("=")+1);
    const post = (route,body) => fetch(base+route,{
      method:"POST", headers:{cookie,"Content-Type":"application/json"}, body:JSON.stringify({...body,_csrf:csrf}), redirect:"manual"
    });
    assert.equal(page.status,200);
    const html = await page.text();
    assert.doesNotMatch(html,/href="\/export\.csv/);
    assert.match(html,/PDF et Excel/);
    assert.doesNotMatch(html,/<form action="\/pay-period-salary"|data-week-summary-index="|1[\s\u00a0]599,25/);
    assert.doesNotMatch(html,/href="\/export\.(?:xlsx|pdf)/);
    assert.equal((await get("/export.pdf"+q)).status,403);
    assert.equal((await get("/export.xlsx"+q)).status,403);
    assert.equal((await get("/export.xlsx?mode=history&clientId="+client.id)).status,403);
    const blockedSalary = await post("/pay-period-salary",{clientId:client.id,selectedMonth:month,salaryAmount:"9999.99"});
    assert.equal(blockedSalary.status,403);
    assert.equal(db.getPayPeriodSalary(username,client.id,month),159925);
    const entry = await post("/entries",{clientId:client.id, date:day, dayType:"office",arrivalTime:"09:00",departureTime:"17:00",
      lunchBreakMinutes:60,commentText:"Saisie gratuite",selectedMonth:month});
    assert.equal(entry.status,302);
    const csv = await get("/export.csv"+q+"&mode=history");
    assert.equal(csv.status,403);
    assert.equal((await get("/export.csv"+q)).status,403);
    for (const theme of ["deep-ocean-blue", "forest-green", "lavender-mist"]) {
      const response = await post("/api/settings", {theme});
      assert.equal((await response.json()).settings.theme, theme);
    }
    const locked = await post("/api/settings", {theme:"dark", accentColor:"coral"});
    const settings = (await locked.json()).settings;
    assert.equal(settings.theme, "lavender-mist");
    assert.equal(settings.accentColor, "amber");
    const calendar = await get("/api/v1/calendar"+q);
    assert.equal(calendar.status,200);
    assert.deepEqual((await calendar.json()).data.calendar.weeklyOvertimeByStart,{});
    const backup = await post("/account-backup/create",{});
    assert.equal(backup.status,200);
  } finally {
    if(server) await new Promise(resolve=>server.close(resolve));
    await db.close();
    if(path.dirname(await fs.realpath(fixture))===temp && path.basename(fixture).startsWith("hours-free-plan-test-")) {
      await fs.rm(fixture,{recursive:true,force:true});
    }
  }
});
