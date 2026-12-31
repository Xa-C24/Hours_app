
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
  const Database = require("better-sqlite3");
  // Simulate an existing auth database created before users had roles.
  const legacy = new Database(process.env.DB_PATH);
  legacy.exec("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
  legacy.exec("INSERT INTO users (username,password_salt,password_hash,created_at,updated_at) VALUES ('legacy-user','fixture','fixture','2026-01-01','2026-01-01')");
  legacy.close();
  const db = require("../db");
  const { createFreemiumPolicy, shiftPeriod } = require("../services/freemium-policy");
  const policy = createFreemiumPolicy({ premiumFeaturesAvailable: false, createdAt: new Date() });
  const first = policy.firstExportPeriod;
  const month = shiftPeriod(first, -1), day = month + "-02", oldMonth = shiftPeriod(first, -3), oldDay = oldMonth + "-02";
  const username = "fixture-free-plan", token = "b".repeat(64);
  const adminUser = "fixture-admin", adminToken = "c".repeat(64);
  let server;
  try {
    db.createUser({ username, password_salt: "fixture", password_hash: "fixture", recovery_code_salt: null, recovery_code_hash: null });
    db.upsertSession({ token, username, expires_at_ms: Date.now()+60000 });
    const client = db.createClient(username, { company_name: "Client fictif" });
    db.upsertPayPeriodSalary(username, { client_id: client.id, pay_period_month: month, salary_amount_cents: 159925 });
    db.createUser({ username: adminUser, password_salt: "fixture", password_hash: "fixture", recovery_code_salt: null, recovery_code_hash: null, role: 2 });
    const foreignOnly = db.createClient(username, { company_name: "Client reserve au compte normal" });
    const row = (id, work_date, comment_text) => ({ client_id:id, work_date, comment_text, day_type:"office", arrival_time:"09:00", departure_time:"17:00", lunch_break_minutes:60, worked_minutes:420 });
    db.upsertWorkEntry(username, row(client.id, oldDay, "HISTORY_PRIVATE_OLD"));
    db.upsertWorkEntry(username, row(client.id, first+"-02", "FIRST_REPORT_VISIBLE"));
    const archived = db.createClient(username, { company_name:"Archive synthétique" });
    db.upsertWorkEntry(username, row(archived.id,oldDay,"ARCHIVED_PRIVATE_OLD"));
    db.upsertWorkEntry(username, row(archived.id,policy.earliestDate,"ARCHIVED_VISIBLE"));
    db.archiveClient(username, archived.id);
    const foreignQuery = "?month=" + month + "&clientId=" + foreignOnly.id;
    const adminClient = db.createClient(adminUser, { company_name: "Client admin fictif" });
    assert.equal(db.getUserRole("legacy-user"),1);
    assert.equal(db.getUserRole(username),1);
    assert.equal(db.getUserRole(adminUser),1,"new accounts cannot self-promote");
    const roleDb = new Database(process.env.DB_PATH);
    try {
      assert.throws(() => roleDb.prepare("UPDATE users SET role=4 WHERE username=?").run(adminUser), /CHECK constraint/);
      assert.throws(() => roleDb.prepare("UPDATE users SET role=NULL WHERE username=?").run(adminUser), /NOT NULL/);
      assert.equal(roleDb.prepare("UPDATE users SET role=2 WHERE username=? AND role=1").run(adminUser).changes,1);
    } finally { roleDb.close(); }
    db.upsertSession({ token: adminToken, username: adminUser, expires_at_ms: Date.now()+60000 });
    const { app } = require("../server");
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
    assert.match(html,/data-period-export-allowed hidden/);
    assert.match(html,/Exports après la première période/);
    assert.doesNotMatch(html,/<form action="\/pay-period-salary"|data-week-summary-index="|1[\s\u00a0]599,25/);
    assert.doesNotMatch(html,/HISTORY_PRIVATE_OLD|ARCHIVED_PRIVATE_OLD/);
    assert.match(html,/ARCHIVED_VISIBLE/);
    const fq = "?month=" + first + "&clientId=" + client.id;
    assert.doesNotMatch(await (await get("/"+fq)).text(), /data-period-export-allowed hidden/);
    for (const ext of ["csv","pdf","xlsx"]) {
      const report = await get("/export."+ext+fq);
      assert.equal(report.status,200,ext);
      assert.ok((await report.arrayBuffer()).byteLength > 0, ext);
      assert.equal((await get("/export."+ext+fq+"&mode=history")).status,403);
    }
    const oq = "?month=" + oldMonth + "&clientId=" + client.id;
    const lockedPage = await get("/"+oq);
    const lockedHtml = await lockedPage.text();
    assert.equal(lockedPage.status,200);
    assert.match(lockedHtml,/Cette période est réservée à Premium/);
    assert.doesNotMatch(lockedHtml,/HISTORY_PRIVATE_OLD|ARCHIVED_PRIVATE_OLD/);
    assert.equal((await get("/api/entries/month"+oq)).status,403);
    assert.equal((await get("/api/v1/calendar"+oq)).status,403);
    assert.equal((await get("/api/entries/by-date?clientId="+client.id+"&date="+oldDay)).status,403);
    assert.equal((await get("/api/entries/month?month="+policy.earliestPeriod+"&clientId="+client.id)).status,200);
    assert.equal((await post("/entries/"+oldDay+"/delete",{clientId:client.id,selectedMonth:oldMonth})).status,403);
    assert.equal(db.getWorkEntryByDate(username,client.id,oldDay).comment_text,"HISTORY_PRIVATE_OLD");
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
    // Mobile and web must both use the same personalized work-day target.
    assert.equal((await post("/api/settings",{dailyGoal:480})).status,200);
    const webGoal = await (await get("/api/entries/month"+q)).json();
    const mobileGoal = (await (await get("/api/v1/calendar"+q)).json()).data.calendar;
    assert.equal(webGoal.entries.find(e=>e.work_date===day).target_minutes,480);
    assert.equal(mobileGoal.entries.find(e=>e.work_date===day).target_minutes,480);
    assert.equal(mobileGoal.totalOvertimeMinutes,webGoal.totalOvertimeMinutes);

    const backup = await post("/account-backup/create",{});
    assert.equal(backup.status,200);
    const backupInfo=await backup.json();
    const snapshot=await (await get("/account-backup/download/"+encodeURIComponent(backupInfo.name))).json();
    assert.ok(snapshot.data.work_entries.some(row=>row.comment_text==="HISTORY_PRIVATE_OLD"),"full data export remains independent");
    assert.ok(snapshot.data.work_entries.some(row=>row.comment_text==="ARCHIVED_PRIVATE_OLD"));
    const spoof = await post("/api/settings", { role: "admin", premiumFeaturesAvailable: true });
    assert.equal((await spoof.json()).settings.role, undefined);
    assert.equal((await fetch(base+"/export.csv"+q,{headers:{cookie,"X-Role":"admin"}})).status,403);

    let adminCookie = "hours_session=" + adminToken;
    const adminGet = route => fetch(base+route,{headers:{cookie:adminCookie},redirect:"manual"});
    const aq = "?month=" + month + "&clientId=" + adminClient.id;
    const adminPage = await adminGet("/"+aq);
    assert.equal(adminPage.status,200);
    const adminHtml = await adminPage.text();
    assert.match(adminHtml,/Compte administrateur/);
    assert.match(adminHtml,/href="\/export\.csv/);
    assert.doesNotMatch(adminHtml,/data-period-export-allowed hidden/);
    const adminCsrfCookie = adminPage.headers.getSetCookie().find(x=>x.startsWith("hours_csrf="))?.split(";")[0];
    assert.ok(adminCsrfCookie);
    adminCookie += "; " + adminCsrfCookie;
    const adminCsrf = adminCsrfCookie.slice(adminCsrfCookie.indexOf("=")+1);
    const adminPost = (route,body) => fetch(base+route,{method:"POST",headers:{cookie:adminCookie,"Content-Type":"application/json"},body:JSON.stringify({...body,_csrf:adminCsrf}),redirect:"manual"});
    const adminSettings = await adminPost("/api/settings", {theme:"dark",accentColor:"coral"});
    assert.equal((await adminSettings.json()).settings.theme,"dark");
    const adminSalary = await adminPost("/pay-period-salary",{clientId:adminClient.id,selectedMonth:month,salaryAmount:"1234.56"});
    assert.equal(adminSalary.status,302);
    assert.equal(db.getPayPeriodSalary(adminUser,adminClient.id,month),123456);
    for (const ext of ["csv", "pdf", "xlsx"]) {
      const own = await adminGet("/export."+ext+aq);
      assert.equal(own.status,200,ext);
      await own.arrayBuffer();
      assert.equal((await adminGet("/export."+ext+foreignQuery)).status,400,ext+" cross-account");
    }
    assert.equal((await adminGet("/api/v1/calendar"+foreignQuery)).status,404);
    const sharedId = await adminGet("/api/v1/calendar"+q);
    assert.match(JSON.stringify(await sharedId.json()), /Client admin fictif/);
    assert.doesNotMatch(JSON.stringify(await (await get("/api/v1/calendar"+q)).json()), /Client admin fictif/);
    assert.equal((await get("/export.csv"+q)).status,403);
    const revokeDb = new Database(process.env.DB_PATH);
    try { revokeDb.prepare("UPDATE users SET role=1 WHERE username=?").run(adminUser); } finally { revokeDb.close(); }
    assert.equal((await adminGet("/export.csv"+aq)).status,403,"revocation applies to the existing session");
    // Premium is distinct from administrator, but has the same feature access.
    const promoteDb = new Database(process.env.DB_PATH);
    try { promoteDb.prepare("UPDATE users SET role=3 WHERE username=?").run(adminUser); } finally { promoteDb.close(); }
    const premiumHtml = await (await adminGet("/"+aq)).text();
    assert.match(premiumHtml,/Compte Premium/);
    assert.doesNotMatch(premiumHtml,/Compte administrateur/);
    for (const ext of ["csv","pdf","xlsx"]) {
      const own = await adminGet("/export."+ext+aq);
      assert.equal(own.status,200,ext);
      assert.ok((await own.arrayBuffer()).byteLength>0);
      assert.equal((await adminGet("/export."+ext+"?mode=history&clientId="+adminClient.id)).status,200);
      assert.equal((await adminGet("/export."+ext+foreignQuery)).status,400);
    }
    const downgrade = new Database(process.env.DB_PATH);
    try { downgrade.prepare("UPDATE users SET role=1 WHERE username=?").run(adminUser); } finally { downgrade.close(); }
    assert.equal((await adminGet("/export.csv"+aq)).status,403);

  } finally {
    if(server) await new Promise(resolve=>server.close(resolve));
    await db.close();
    if(path.dirname(await fs.realpath(fixture))===temp && path.basename(fixture).startsWith("hours-free-plan-test-")) {
      await fs.rm(fixture,{recursive:true,force:true});
    }
  }
});
