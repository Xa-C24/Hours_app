
"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");
const { postgresPoolOptions } = require("../services/postgres-connection-options");
const { applyPostgresMigrations } = require("./migrate-postgres-schema");
const { hashSessionToken } = require("../services/session-token");
const PROJECT = "dawn-math-07687307", BRANCH = "br-hidden-morning-amhfn6qz";
const TABLES = ["users", "sessions", "mobile_auth_tokens", "clients", "work_entries", "pay_period_salaries", "settings", "work_timers"];
const DAY = "2026-10-02", MONTH = DAY.slice(0, 7);
const check = (v, msg) => { if (!v) throw new Error(msg); };

async function verifyTarget(value, key) {
  check(value && key, "URL ou cle API de recette absente.");
  let target; try { target = new URL(value); } catch { throw new Error("URL PostgreSQL invalide."); }
  check(["postgres:", "postgresql:"].includes(target.protocol) && /^ep-[a-z0-9.-]+\.neon\.tech$/.test(target.hostname)
    && !target.hostname.includes("-pooler.") && target.pathname === "/neondb", "URL directe Neon /neondb requise.");
  check(postgresPoolOptions(value).ssl?.rejectUnauthorized === true, "Verification TLS obligatoire.");
  const root = "https://console.neon.tech/api/v2/projects/" + PROJECT;
  const get = async suffix => {
    const response = await fetch(root + suffix, { redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + key, Accept: "application/json" } });
    check(response.ok, "Verification API Neon refusee (HTTP " + response.status + ").");
    return response.json();
  };
  const [projectPayload, branchPayload, endpointPayload] = await Promise.all([get(""), get("/branches/" + BRANCH), get("/endpoints")]);
  const project = projectPayload.project || projectPayload;
  const branch = branchPayload.branch || branchPayload;
  check(project.id === PROJECT && project.name === "App_Hours", "Projet Neon inattendu. Aucun acces SQL.");
  check(branch.id === BRANCH && branch.project_id === PROJECT && branch.name === "Branch_Test" && branch.default !== true,
    "Branche autre que Branch_Test. Aucun acces SQL.");
  const endpoint = (endpointPayload.endpoints || []).find(e => e.branch_id === BRANCH && e.host === target.hostname);
  check(endpoint?.type === "read_write", "L URL ne pointe pas vers le point de connexion direct de Branch_Test. Aucun acces SQL.");
}

async function assertEmpty(pool) {
  const identity = await pool.query("SELECT current_database() AS db, current_schema() AS schema");
  check(identity.rows[0]?.db === "neondb" && identity.rows[0]?.schema === "public", "Base ou schema inattendu.");
  const { rows } = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");
  const exists = new Set(rows.map(r => r.table_name));
  for (const table of TABLES.filter(t => exists.has(t))) {
    const result = await pool.query("SELECT EXISTS (SELECT 1 FROM public." + table + " LIMIT 1) AS occupied");
    check(result.rows[0]?.occupied === false, "Table de recette non vide : " + table + ". Aucune ecriture.");
  }
}

function clientFor(base, username, marker) {
  const cookie = new Map(), password = crypto.randomBytes(24).toString("base64url");
  async function request(url, body, json = false) {
    const headers = { cookie: Array.from(cookie, ([k,v]) => k + "=" + v).join("; ") };
    let data;
    if (body !== undefined) {
      body = { ...body, _csrf: cookie.get("hours_csrf") || "" };
      headers["Content-Type"] = json ? "application/json" : "application/x-www-form-urlencoded";
      data = json ? JSON.stringify(body) : new URLSearchParams(body);
    }
    const r = await fetch(base + url, { method: body === undefined ? "GET" : "POST", body: data, headers,
      redirect: "manual", signal: AbortSignal.timeout(20000) });
    for (const set of r.headers.getSetCookie()) {
      const pair = set.split(";",1)[0], eq = pair.indexOf("=");
      if (eq > 0) cookie.set(pair.slice(0,eq),pair.slice(eq+1));
    }
    return { status: r.status, location: r.headers.get("location") || "", text: await r.text() };
  }
  async function signUp() {
    check((await request("/register")).status === 200, "Page inscription indisponible.");
    check((await request("/register", { username, password })).status === 200, "Inscription refusee.");
    check((await request("/login")).status === 200, "Page connexion indisponible.");
    const login = await request("/login", { username, password });
    check([302,303].includes(login.status) && cookie.get("hours_session"), "Connexion ou cookie de session manquant.");
  }
  async function backup() {
    const b = await request("/account-backup/create", {}, true);
    check(b.status === 200, "Creation sauvegarde refusee (HTTP " + b.status + ").");
    const { name } = JSON.parse(b.text);
    check(/^\d+-manual-[a-f0-9-]+\.json$/.test(name), "Nom de sauvegarde inattendu.");
    const r = await request("/account-backup/download/" + name);
    check(r.status === 200, "Telechargement sauvegarde refuse.");
    return { name, envelope: JSON.parse(r.text) };
  }
  async function seed() {
    const c = await request("/clients", {company_name: marker, selectedMonth: MONTH});
    const id = new URL(c.location || "/", base).searchParams.get("clientId");
    check([302,303].includes(c.status) && /^\d+$/.test(id || ""), "Client fictif non cree.");
    const e = await request("/entries", {clientId:id, date:DAY, dayType:"office", arrivalTime:"09:00", departureTime:"17:00",
      lunchBreakMinutes:"60", commentText:marker, selectedMonth:MONTH});
    check([302,303].includes(e.status), "Journee fictive non enregistree (HTTP " + e.status + ").");
    return id;
  }
  return { request, signUp, seed, backup, token: () => cookie.get("hours_session") };
}

async function run() {
  const value = process.env.M01_TEST_DATABASE_URL, key = process.env.NEON_API_KEY;
  const suffix = crypto.randomBytes(6).toString("hex");
  const users = ["recette-a-" + suffix, "recette-b-" + suffix];
  const markers = ["RECETTE-A-" + suffix, "RECETTE-B-" + suffix];
  let step = "Verification Branch_Test", pool, server, db, backupDir, wrote = false, failure;
  try {
    await verifyTarget(value, key);
    console.log("OK - Branche et endpoint Neon verifies : App_Hours / Branch_Test.");
    pool = new Pool(postgresPoolOptions(value));
    step = "Controle des tables de recette";
    await assertEmpty(pool);
    step = "Schema de recette";
    await applyPostgresMigrations(pool);
    await assertEmpty(pool);
    console.log("OK - Schema de recette pret et tables applicatives vides.");
    process.env.DATABASE_URL = value;
    process.env.NODE_ENV = "test";
    backupDir = await fs.mkdtemp(path.join(os.tmpdir(), "hours-neon-recette-"));
    process.env.ACCOUNT_BACKUP_DIR = backupDir;
    db = require("../db");
    const { app } = require("../server");
    step = "Demarrage HTTP local";
    server = await new Promise((resolve,reject) => {
      const s = app.listen(0,"127.0.0.1",()=>resolve(s)); s.once("error",reject);
    });
    const base = "http://127.0.0.1:" + server.address().port;
    check((await fetch(base+"/healthz", {signal:AbortSignal.timeout(15000)})).status === 200, "Healthz non disponible.");
    step = "Creation et sessions des deux comptes";
    const a=clientFor(base,users[0],markers[0]), b=clientFor(base,users[1],markers[1]);
    wrote = true;
    await a.signUp(); await b.signUp();
    const tokens = [a.token(),b.token()];
    check(tokens[0] !== tokens[1], "Sessions non distinctes.");
    const stored = await pool.query("SELECT username,token FROM public.sessions WHERE username = ANY($1::text[])", [users]);
    check(stored.rows.length === 2 && users.every((user,i) => stored.rows.some(r => r.username === user
      && r.token !== tokens[i] && r.token === hashSessionToken(tokens[i]))), "Sessions stockees sans hash attendu.");
    const aid=await a.seed(), bid=await b.seed();
    console.log("OK - Deux comptes, deux sessions distinctes et jetons hashes.");
    step = "Isolation et exports";
    const csv = await a.request("/export.csv?clientId=" + aid + "&month=" + MONTH + "&mode=history");
    check(csv.status === 200 && csv.text.includes(markers[0]) && !csv.text.includes(markers[1]), "Export CSV non isole.");
    check((await a.request("/export.csv?clientId=" + bid + "&month=" + MONTH)).status === 400, "Client etranger exportable.");
    const A = await a.backup(), B = await b.backup();
    check(A.envelope.data.work_entries.length === 1 && A.envelope.data.work_entries[0].work_date === DAY
      && A.envelope.data.work_entries[0].comment_text === markers[0] && !JSON.stringify(A.envelope).includes(markers[1]),
      "JSON A invalide, non isole, ou date decalee.");
    check(B.envelope.data.work_entries[0]?.comment_text === markers[1], "Donnees du compte B absentes.");
    check((await b.request("/account-backup/download/" + A.name)).status === 404, "Le fichier A est accessible a B.");
    check((await b.request("/account-backup/preview", {backup:A.envelope}, true)).status === 400, "Import croise non refuse.");
    console.log("OK - CSV et JSON isoles ; date du 02/10/2026 intacte.");
    step = "Restauration JSON";
    check([302,303].includes((await a.request("/entries/" + DAY + "/delete", {clientId:aid, selectedMonth:MONTH})).status),
      "Effacement de la journee fictive refuse.");
    const preview=await a.request("/account-backup/preview",{backup:A.envelope},true);
    check(preview.status === 200, "Apercu de restauration refuse.");
    const pr=JSON.parse(preview.text);
    check(typeof pr.token === "string" && (await a.backup()).envelope.data.work_entries.length === 0, "Etat avant restauration inattendu.");
    const restore=await a.request("/account-backup/restore",{token:pr.token,confirm:"RESTAURER"},true);
    check(restore.status === 200 && JSON.parse(restore.text).restored === true, "Restauration refusee (HTTP " + restore.status + ").");
    check((await a.request("/account-backup/restore",{token:pr.token,confirm:"RESTAURER"},true)).status === 409, "Rejeu non refuse.");
    const after=(await a.backup()).envelope.data.work_entries;
    check(after.length === 1 && after[0].work_date === DAY && after[0].comment_text === markers[0], "Journee restauree non conforme.");
    assert.deepEqual((await b.backup()).envelope.data,B.envelope.data);
    step = "Deconnexion separee";
    check([302,303].includes((await a.request("/logout",{})).status), "Deconnexion refusee.");
    check((await a.request("/account-backup/status")).status !== 200 && (await b.request("/account-backup/status")).status === 200,
      "Sessions non independantes a la deconnexion.");
    console.log("OK - Restauration du compte A, compte B intact et deconnexion separee.");
  } catch (e) {
    failure = step;
    console.error("ECHEC - " + step + (e.name === "AssertionError" ? "" : " : " + String(e.message || "").replace(/postgres(?:ql)?:\/\/\S+/gi,"[URL masquee]").slice(0,220)));
  } finally {
    try {
      if(server) await new Promise(resolve=>server.close(resolve));
      if(db) await db.close();
      if(wrote) {
        await pool.query("DELETE FROM public.users WHERE username = ANY($1::text[])",[users]);
        await assertEmpty(pool);
        console.log("OK - Comptes et donnees de recette nettoyes.");
      }
      if(backupDir) await fs.rm(backupDir,{recursive:true,force:true});
    } catch (e) {
      failure ||= "nettoyage"; console.error("ECHEC - Nettoyage a verifier (aucune suppression hors des comptes de recette).");
    } finally { if(pool) await pool.end(); }
  }
  if(failure) process.exitCode = 1;
  else console.log("GO - Parcours HTTP Neon (sessions, CSV, JSON, restauration). Dump et restauration du service non testes.");
}
module.exports = { verifyTarget };
if (require.main === module) run().catch(()=>{console.error("ECHEC - Erreur inattendue, aucune valeur secrete affichee.");process.exitCode=1;});
