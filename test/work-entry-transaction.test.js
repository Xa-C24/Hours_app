const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const Module = require("node:module");
const { workEntryFingerprint } = require("../services/work-entry-service");

function entry(clientId, date, comment) {
  return { client_id: clientId, work_date: date, day_type: "office", arrival_time: "09:00", departure_time: "17:00", lunch_break_minutes: 60, worked_minutes: 420, comment_text: comment };
}
function accountFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hours-lot2-workentry-"));
  const oldPath = process.env.DB_PATH, oldUrl = process.env.DATABASE_URL;
  const dbPath = path.resolve(__dirname, "..", "db-sqlite.js");
  const oldModule = require.cache[dbPath];
  process.env.DB_PATH = path.join(root, "auth.sqlite"); delete process.env.DATABASE_URL; delete require.cache[dbPath];
  const db = require(dbPath);
  function addUser(username) {
    db.createUser({ username, password_salt:"s", password_hash:"h", recovery_code_salt:null, recovery_code_hash:null, recovery_code_expires_at_ms:null, created_at:new Date().toISOString(), updated_at:new Date().toISOString() });
    db.ensureUserDatabase(username);
    return db.createClient(username, { company_name:"Synthetic " + username });
  }
  return { root, db, addUser, close() {
    db.close(); delete require.cache[dbPath]; if(oldModule) require.cache[dbPath]=oldModule;
    if(oldPath===undefined) delete process.env.DB_PATH; else process.env.DB_PATH=oldPath;
    if(oldUrl===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=oldUrl;
    fs.rmSync(root,{recursive:true,force:true});
  } };
}

test("SQLite date moves are atomic, reject stale replacement and serialize concurrent moves", () => {
  const fixture = accountFixture();
  try {
    const alice = fixture.addUser("synthetic-alice"), bob = fixture.addUser("synthetic-bob"), db=fixture.db;
    db.upsertWorkEntry("synthetic-alice", entry(alice.id,"2026-10-01","source"));
    assert.deepEqual(db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-02","moved"),"2026-10-01",{expectedSourceFingerprint:workEntryFingerprint(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-01"))}),{ok:true});
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-01"),null);
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-02").comment_text,"moved");

    db.upsertWorkEntry("synthetic-alice",entry(alice.id,"2026-10-03","source-2"));
    db.upsertWorkEntry("synthetic-alice",entry(alice.id,"2026-10-04","target"));
    const source=db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-03"); let sourceFingerprint=workEntryFingerprint(source); db.upsertWorkEntry("synthetic-alice",entry(alice.id,"2026-10-03","changed-elsewhere")); assert.equal(db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-04","stale-edit"),"2026-10-03",{expectedSourceFingerprint:sourceFingerprint}).reason,"source_changed"); assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-03").comment_text,"changed-elsewhere"); sourceFingerprint=workEntryFingerprint(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-03")); const conflict=db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-04","replacement"),"2026-10-03",{expectedSourceFingerprint:sourceFingerprint});
    assert.equal(conflict.reason,"target_exists");
    const target=db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-04");
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-03").comment_text,"changed-elsewhere");
    assert.equal(db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-04","replacement"),"2026-10-03",{allowReplace:true,expectedSourceFingerprint:sourceFingerprint,expectedTargetFingerprint:"stale"}).reason,"target_changed");
    assert.deepEqual(db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-04","replacement"),"2026-10-03",{allowReplace:true,expectedSourceFingerprint:sourceFingerprint,expectedTargetFingerprint:workEntryFingerprint(target)}),{ok:true});
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-03"),null);
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-04").comment_text,"replacement");

    db.upsertWorkEntry("synthetic-alice",entry(alice.id,"2026-10-05","rollback-source"));
    db.upsertWorkEntry("synthetic-alice",entry(alice.id,"2026-10-06","rollback-target"));
    const userDbPath=path.join(fixture.root,"users",crypto.createHash("sha256").update("synthetic-alice").digest("hex")+".db");
    const Database=require("better-sqlite3");let raw=new Database(userDbPath);
    raw.exec("CREATE TRIGGER synthetic_move_failure BEFORE UPDATE ON work_entries WHEN NEW.work_date='2026-10-06' BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END");raw.close();
    const rollbackTarget=db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-06");
    assert.throws(()=>db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-06","must-rollback"),"2026-10-05",{allowReplace:true,expectedSourceFingerprint:workEntryFingerprint(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-05")),expectedTargetFingerprint:workEntryFingerprint(rollbackTarget)}),/synthetic rollback/);
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-05").comment_text,"rollback-source");
    assert.equal(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-06").comment_text,"rollback-target");
    raw=new Database(userDbPath);raw.exec("DROP TRIGGER synthetic_move_failure");raw.close();

    db.upsertWorkEntry("synthetic-alice",entry(alice.id,"2026-10-07","concurrent-source"));
    const concurrentFingerprint=workEntryFingerprint(db.getWorkEntryByDate("synthetic-alice",alice.id,"2026-10-07")); const outcomes=[db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-08","move-a"),"2026-10-07",{expectedSourceFingerprint:concurrentFingerprint}),db.saveWorkEntry("synthetic-alice",entry(alice.id,"2026-10-09","move-b"),"2026-10-07",{expectedSourceFingerprint:concurrentFingerprint})];
    assert.equal(outcomes.filter(result=>result.ok).length,1);
    assert.equal(outcomes.filter(result=>result.reason==="source_missing").length,1);
    db.upsertWorkEntry("synthetic-bob",entry(bob.id,"2026-10-02","bob-private"));
    assert.equal(db.getWorkEntryByDate("synthetic-bob",bob.id,"2026-10-02").comment_text,"bob-private");
  } finally { fixture.close(); }
});

function loadMockPostgresAdapter(initialRows=[]) {
  let rows=structuredClone(initialRows), snapshot=null, failUpdate=false, released=0;
  const pgPool={
    async query(sql){assert.equal(sql,"SELECT 1 AS ok");return{rows:[{ok:1}]};},
    on(){},
    async connect(){return{
      async query(sql,p=[]) {
        if(sql==="BEGIN"){snapshot=structuredClone(rows);return{rows:[]};}
        if(sql==="COMMIT"){snapshot=null;return{rows:[]};}
        if(sql==="ROLLBACK"){rows=snapshot;snapshot=null;return{rows:[]};}
        if(sql.startsWith("SELECT id,client_id,work_date")){return{rows:structuredClone(rows.filter(r=>r.username===p[0]&&Number(r.client_id)===Number(p[1])&&r.work_date===p[2]))};}
        if(sql.startsWith("DELETE FROM work_entries")){rows=rows.filter(r=>!(r.username===p[0]&&Number(r.client_id)===Number(p[1])&&Number(r.id)===Number(p[2])));return{rowCount:1,rows:[]};}
        if(sql.startsWith("UPDATE work_entries")){if(failUpdate)throw Error("synthetic update failure");const sourceMode=p.length===10;const id=Number(p[p.length-1]);const row=rows.find(r=>r.username===p[sourceMode?7:6]&&Number(r.client_id)===Number(p[sourceMode?8:7])&&Number(r.id)===id);if(!row)return{rowCount:0,rows:[]};if(sourceMode){[row.work_date,row.day_type,row.arrival_time,row.departure_time,row.lunch_break_minutes,row.worked_minutes,row.comment_text]=p.slice(0,7);}else{[row.day_type,row.arrival_time,row.departure_time,row.lunch_break_minutes,row.worked_minutes,row.comment_text]=p.slice(0,6);}return{rowCount:1,rows:[]};}
        if(sql.startsWith("INSERT INTO work_entries")){if(rows.some(r=>r.username===p[0]&&Number(r.client_id)===Number(p[1])&&r.work_date===p[2])){const error=Error("unique");error.code="23505";throw error;}rows.push({id:Math.max(0,...rows.map(r=>Number(r.id)))+1,username:p[0],client_id:p[1],work_date:p[2],day_type:p[3],arrival_time:p[4],departure_time:p[5],lunch_break_minutes:p[6],worked_minutes:p[7],comment_text:p[8]});return{rowCount:1,rows:[]};}
        throw Error("Unexpected synthetic query: "+sql);
      },release(){released++;}
    };},async end(){}
  };
  const adapterPath=path.resolve(__dirname,"..","db-postgres.js"), oldUrl=process.env.DATABASE_URL, oldModule=require.cache[adapterPath], oldLoad=Module._load;
  process.env.DATABASE_URL="postgres://synthetic:synthetic@localhost/synthetic";delete require.cache[adapterPath];
  Module._load=function(request,parent,isMain){if(request==="pg")return{Pool:class{constructor(){return pgPool;}}};return oldLoad.call(this,request,parent,isMain);};
  const db=require(adapterPath);Module._load=oldLoad;
  return{db,get rows(){return rows;},set failUpdate(v){failUpdate=v;},get released(){return released;},close(){db.close();delete require.cache[adapterPath];if(oldModule)require.cache[adapterPath]=oldModule;if(oldUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=oldUrl;}};
}

test("PostgreSQL day movement uses one owner-scoped transaction and rolls back partial replacement", async () => {
  const initial=[
    {id:1,username:"alice",client_id:10,work_date:"2026-10-01",day_type:"office",arrival_time:"09:00",departure_time:"17:00",lunch_break_minutes:60,worked_minutes:420,comment_text:"source"},
    {id:2,username:"alice",client_id:10,work_date:"2026-10-02",day_type:"office",arrival_time:"10:00",departure_time:"18:00",lunch_break_minutes:60,worked_minutes:420,comment_text:"target"},
    {id:3,username:"bob",client_id:10,work_date:"2026-10-02",day_type:"office",arrival_time:"08:00",departure_time:"16:00",lunch_break_minutes:60,worked_minutes:420,comment_text:"private"},
  ];const fixture=loadMockPostgresAdapter(initial);
  try{
    const staleSourceFingerprint=workEntryFingerprint(fixture.rows.find(r=>r.id===1));fixture.rows.find(r=>r.id===1).comment_text="changed-elsewhere";
     assert.equal((await fixture.db.saveWorkEntry("alice",entry(10,"2026-10-02","stale-edit"),"2026-10-01",{expectedSourceFingerprint:staleSourceFingerprint})).reason,"source_changed");
     assert.equal((await fixture.db.saveWorkEntry("alice",entry(10,"2026-10-02","replace"),"2026-10-01",{expectedSourceFingerprint:workEntryFingerprint(fixture.rows.find(r=>r.id===1))})).reason,"target_exists");
    const target=fixture.rows.find(r=>r.id===2);
    assert.equal((await fixture.db.saveWorkEntry("alice",entry(10,"2026-10-02","replace"),"2026-10-01",{allowReplace:true,expectedSourceFingerprint:workEntryFingerprint(fixture.rows.find(r=>r.id===1)),expectedTargetFingerprint:workEntryFingerprint(target)})).ok,true);
    assert.equal(fixture.rows.some(r=>r.id===1),true);
    assert.equal(fixture.rows.find(r=>r.id===1).work_date,"2026-10-02");
    assert.equal(fixture.rows.some(r=>r.id===2),false);
    assert.equal(fixture.rows.find(r=>r.username==="bob").comment_text,"private");
    fixture.rows.push({id:4,username:"alice",client_id:10,work_date:"2026-10-03",day_type:"office",arrival_time:"09:00",departure_time:"17:00",lunch_break_minutes:60,worked_minutes:420,comment_text:"rollback-source"});
    fixture.rows.push({id:5,username:"alice",client_id:10,work_date:"2026-10-04",day_type:"office",arrival_time:"10:00",departure_time:"18:00",lunch_break_minutes:60,worked_minutes:420,comment_text:"rollback-target"});
    const rollbackTarget=fixture.rows.find(r=>r.id===5);fixture.failUpdate=true;
    await assert.rejects(fixture.db.saveWorkEntry("alice",entry(10,"2026-10-04","failure"),"2026-10-03",{allowReplace:true,expectedSourceFingerprint:workEntryFingerprint(fixture.rows.find(r=>r.id===4)),expectedTargetFingerprint:workEntryFingerprint(rollbackTarget)}),/synthetic update failure/);
    assert.equal(fixture.rows.some(r=>r.id===4),true);assert.equal(fixture.rows.some(r=>r.id===5),true);
  }finally{fixture.close();}
});
