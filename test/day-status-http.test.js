const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { options, workedFraction } = require('../public/day-types');

test('all 36 statuses create and update through the real web route and SQLite constraints', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hours-day-status-test-'));
  process.env.DB_PATH = path.join(dir,'fixture.db');
  process.env.NODE_ENV = 'test';
  delete process.env.DATABASE_URL;
  const db = require('../db');
  const username = 'fixture-status'; const token = 'f'.repeat(64);
  let server;
  try {
    db.createUser({username,password_salt:'fixture',password_hash:'fixture',recovery_code_salt:null,recovery_code_hash:null});
    db.upsertSession({token,username,expires_at_ms:Date.now()+600000});
    const client = db.createClient(username,{company_name:'Fictif'});
    const {app} = require('../server');
    server = await new Promise(resolve=>{ const s=app.listen(0,'127.0.0.1',()=>resolve(s)); });
    const base = 'http://127.0.0.1:'+server.address().port;
    const cookie = 'hours_session='+token;
    const page = await fetch(base+'/?clientId='+client.id,{headers:{cookie}});
    const csrfCookie = page.headers.getSetCookie().find(s=>s.startsWith('hours_csrf='))?.split(';')[0];
    assert.ok(csrfCookie);
    const headers={cookie:cookie+'; '+csrfCookie}; const csrf=csrfCookie.split('=')[1];
    const dateFor = i => new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10);
    const verify = async (date, kind, existing) => {
      const fraction = workedFraction(kind);
      let fingerprint='';
      if(existing){const r=await fetch(base+'/api/entries/by-date?clientId='+client.id+'&date='+date,{headers});assert.equal(r.status,200);fingerprint=(await r.json()).entry.fingerprint;assert.match(fingerprint,/^[a-f0-9]{64}$/);}
      const payload={_csrf:csrf,clientId:String(client.id),date,selectedMonth:date.slice(0,7),dayType:kind,originalWorkDate:existing?date:'',originalWorkEntryFingerprint:fingerprint,commentText:'Recette statut'};
      if(fraction){Object.assign(payload,{arrivalTime:'08:00',departureTime:fraction===0.5?'11:30':'16:00',lunchBreakMinutes:'60'});}
      const r=await fetch(base+'/entries',{headers,method:'POST',body:new URLSearchParams(payload),redirect:'manual'});
      assert.equal(r.status,302,`${existing?'Edit':'Create'} ${kind}`);
      const e=db.getWorkEntryByDate(username,client.id,date);
      assert.equal(e.day_type,kind); assert.equal(e.worked_minutes,fraction===0?0:fraction===0.5?210:420);
      assert.equal(e.lunch_break_minutes,fraction===1?60:0);
      assert.equal(e.arrival_time,fraction?'08:00':'00:00');
      assert.equal(e.departure_time,fraction===0?'00:00':fraction===0.5?'11:30':'16:00');
      assert.equal(e.comment_text,'Recette statut');
    };
    assert.equal(options.length,36);
    for(let i=0;i<options.length;i++) await verify(dateFor(i),options[i].value,false);
    for(let i=0;i<options.length;i++) await verify(dateFor(i),options[(i+7)%options.length].value,true);
    // Same day: office -> every possible status -> office, so absence/work transitions are tested too.
    for(const {value} of options){await verify(dateFor(0),value,true);await verify(dateFor(0),'office',true);}
    assert.equal(db.getWorkEntriesByClient(username,client.id).length,36);
  } finally {
    if(server) await new Promise(r=>server.close(r)); await db.close();
    const actual=fs.realpathSync(dir); if(path.dirname(actual).toLowerCase()===fs.realpathSync(os.tmpdir()).toLowerCase()&&path.basename(actual).startsWith('hours-day-status-test-')) fs.rmSync(actual,{recursive:true,force:true});
  }
});
