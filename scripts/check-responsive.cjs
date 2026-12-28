const fs=require('fs');const path=require('path');const os=require('os');const {spawn}=require('child_process');
const root=process.cwd();const temp=fs.mkdtempSync(path.join(os.tmpdir(),'hours-responsive-'));delete process.env.DATABASE_URL;process.env.NODE_ENV='test';process.env.DB_PATH=path.join(temp,'fixture.db');process.env.ACCOUNT_BACKUP_DIR=path.join(temp,'backups');process.env.HOURS_LOCAL_FREEMIUM='1';
const db=require(path.join(root,'db'));const Database=require('better-sqlite3');const username='responsive-fixture',token='d'.repeat(64);const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let server,edge,ws;
(async()=>{
 db.createUser({username,password_salt:'fixture',password_hash:'fixture',recovery_code_salt:null,recovery_code_hash:null});
 const auth=new Database(process.env.DB_PATH);auth.prepare('UPDATE users SET role=2 WHERE username=?').run(username);auth.close();
 db.upsertSession({token,username,expires_at_ms:Date.now()+600000});
 const client=db.createClient(username,{company_name:'Atelier de démonstration - Société de test très longue'});
 const now=new Date();const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
 const month=new Date(now.getFullYear(), now.getMonth()+(now.getDate()>=15?1:0),1);
 const selected=iso(month).slice(0,7);
 const start=new Date(month.getFullYear(),month.getMonth()-1,15);
 for(let i=0;i<24;i++){const day=new Date(start);day.setDate(day.getDate()+i);if(day>now)break;const kind=i%5===0?'leave':i%7===0?'office__leave':i%3===0?'remote':'office';const work=kind==='leave'?0:kind==='office__leave'?210:480;db.upsertWorkEntry(username,{client_id:client.id,work_date:iso(day),day_type:kind,arrival_time:work?'08:00':'00:00',departure_time:work?(work===210?'11:30':'17:00'):'00:00',lunch_break_minutes:work===480?60:0,worked_minutes:work,comment_text:i===0?'Un commentaire de test assez long pour valider la mise en page.':''});}
 const archived=db.createClient(username,{company_name:'Établissement fictif'});
 for(const [date,type,minutes] of [['2026-01-14','office',420],['2026-01-15','remote',480],['2026-01-31','office__leave',210],['2026-02-01','rtt',0]])db.upsertWorkEntry(username,{client_id:archived.id,work_date:date,day_type:type,arrival_time:'08:00',departure_time:minutes===480?'17:00':minutes===210?'11:30':'16:00',lunch_break_minutes:minutes===480||minutes===420?60:0,worked_minutes:minutes,comment_text:''});
 db.archiveClient(username,archived.id);
 const {app}=require(path.join(root,'server'));server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});
 const base='http://127.0.0.1:'+server.address().port;
 const executable=process.env['ProgramFiles(x86)']+'\\Microsoft\\Edge\\Application\\msedge.exe';
 edge=spawn(executable,['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+path.join(temp,'edge'),'about:blank'],{windowsHide:true,stdio:'ignore'});
 const portFile=path.join(temp,'edge','DevToolsActivePort');
 for(let i=0;i<100&&!fs.existsSync(portFile);i++)await sleep(100);
 if(!fs.existsSync(portFile))throw Error('Navigateur de test indisponible');
 const port=fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0];
 const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(pages.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 let id=0;const waiting=new Map();const errors=[];
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id && waiting.has(m.id)){const {r,j}=waiting.get(m.id);waiting.delete(m.id);m.error?j(Error(m.error.message)):r(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text+' '+(m.params.exceptionDetails.exception?.description||''));});
 const send=(method,params={})=>new Promise((r,j)=>{const n=++id;waiting.set(n,{r,j});ws.send(JSON.stringify({id:n,method,params}));setTimeout(()=>{if(waiting.delete(n))j(Error('CDP timeout '+method));},12000).unref()});
 const evaluate=async expression=>{const o=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(o.exceptionDetails)throw Error(o.exceptionDetails.exception?.description||o.exceptionDetails.text);return o.result.value;};
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
 await send('Network.setCookie',{name:'hours_session',value:token,url:base});
 const metrics=[]; const calculationChecks=[];
 const swipeOnly=process.argv.includes('--swipe-only');
 const archiveOnly=process.argv.includes('--archive-only');
 const archiveChecks=[];
 const settingsOnly=process.argv.includes("--settings-only"); const settingsChecks=[];
 const absenceOnly=process.argv.includes("--absence-only"); const editOnly=process.argv.includes("--edit-only")||absenceOnly; const editChecks=[];
 const swipes=[];
 const sizes=settingsOnly?[[1280,800],[768,1024],[393,852]]:editOnly?[[1280,800],[393,852]]:archiveOnly?[[393,852],[768,1024],[1280,800]]:swipeOnly?[[393,852]]:[[320,568],[375,667],[390,844],[430,932],[768,1024],[1024,768],[1280,800],[1440,900]];
 for(const [width,height] of sizes){
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<701,screenWidth:width,screenHeight:height});
  await send('Emulation.setTouchEmulationEnabled',{enabled:width<=1050,maxTouchPoints:width<=1050?5:1});
  await send('Page.navigate',{url:base+'/?month='+selected+'&clientId='+client.id+'&uiRecipe='+width});
  for(let i=0;i<40;i++){await sleep(125);if(await evaluate('document.readyState==="complete" && Boolean(document.querySelector("[data-entry-form]")) && location.search.includes("uiRecipe='+width+'")'))break;}
  await sleep(350);
  await evaluate("document.querySelector('[data-onboarding-skip]')?.click()");
  await sleep(400);

  if(settingsOnly){
   const click=async selector=>{await evaluate('document.querySelector('+JSON.stringify(selector)+')?.click()');await sleep(330);};
   const scope=width<=700?'[data-mobile-view=settings]':'[data-settings-workspace]';
   const inspect=async x=>evaluate('(()=>{const root=document.querySelector('+JSON.stringify(scope)+');return ('+x+')(root)})()');
   if(width<=700)await click('[data-mobile-nav-button][data-target-view=settings]');else await click('[data-open-settings-workspace][data-settings-target=profile]');
   const name=await inspect("r=>!!r.querySelector('[data-settings-section=profile] [data-setting-key=profileEmail]')");
   const fixtureEmail='fixture-'+width+'@example.invalid';
   await inspect(`r=>{const el=r.querySelector('[data-settings-section=profile] [data-setting-key=profileEmail]');el.value='${fixtureEmail}';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true}`);
   await click(scope+' [data-settings-section=profile] [data-settings-save-section=profile]');await sleep(250);const savedProfile=db.getSettings(username).profileEmail===fixtureEmail;
   await evaluate('window.hoursSettingsStore.savePatch({workingDays:[1,2,3,4,5],dailyGoal:420,weeklyGoal:2100})');
   await click(scope+' [data-settings-nav-item][data-settings-target=work]');
   const dirty=await inspect("r=>{const section=r.querySelector('[data-settings-section=work]');const fields=[...section.querySelectorAll('[data-setting-key=workingDays]')];for(const field of fields){field.checked=[1,2,3,4].includes(Number(field.value));field.dispatchEvent(new Event('change',{bubbles:true}));}return section.querySelector('[data-settings-save-status]').dataset.state}");
   await click(scope+' [data-settings-section=work] [data-settings-save-section=work]');await sleep(250);
   const workSaved=await inspect("r=>r.querySelector('[data-settings-section=work] [data-settings-save-status]').dataset.state");
   const daysActual=db.getSettings(username).workingDays;const dailyBefore=db.getSettings(username).dailyGoal;
   await click(scope+' [data-settings-nav-item][data-settings-target=goals]');
   const weekBefore=await inspect("r=>r.querySelector('[data-settings-section=goals] [data-setting-key=weeklyGoal]').value");
   await inspect("r=>{const e=r.querySelector('[data-settings-section=goals] input[data-setting-key=weeklyGoal]');e.value='32';e.dispatchEvent(new Event('change',{bubbles:true}));return true}");await sleep(350);
   const changedWeekly=db.getSettings(username);const weeklySaved=await inspect("r=>r.querySelector('[data-settings-section=goals] [data-settings-save-status]').dataset.state");
   await inspect("r=>{const e=r.querySelector('[data-settings-section=goals] input[data-setting-key=dailyGoal]');e.value='06:30';e.dispatchEvent(new Event('change',{bubbles:true}));return true}");await sleep(350);
   const changedDaily=db.getSettings(username);const goalRendered=await inspect("r=>{const g=r.querySelector('[data-settings-section=goals]');return {daily:g.querySelector('[data-settings-daily-goal-display]').textContent,weekly:g.querySelector('[data-setting-key=weeklyGoal]').value,note:g.querySelector('[data-settings-weekly-goal-note]').textContent,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+2}}");
   const goalOk=dirty==='dirty'&&workSaved==='saved'&&JSON.stringify(daysActual)==='[1,2,3,4]'&&dailyBefore===420&&weekBefore==='28'&&changedWeekly.dailyGoal===480&&changedWeekly.weeklyGoal===1920&&weeklySaved==='saved'&&changedDaily.dailyGoal===390&&changedDaily.weeklyGoal===1560&&goalRendered.daily==='06:30'&&goalRendered.weekly==='26'&&!goalRendered.overflow;
   const shotDir=path.join(root,'tmp','settings-qa');if(!fs.existsSync(shotDir))fs.mkdirSync(shotDir,{recursive:true});const screen=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shotDir,'goals-'+width+'.png'),Buffer.from(screen.data,'base64'));

   await click(scope+' [data-settings-nav-item][data-settings-target=goals]');
   const weekly=await inspect("r=>{const el=r.querySelector('[data-settings-section=goals] [data-setting-key=weeklyGoal]');return !!el&&el.getClientRects().length>0}");
   await click(scope+' [data-settings-nav-item][data-settings-target=help]');
   const help=await inspect("r=>{const section=r.querySelector('[data-settings-section=help]');const input=section.querySelector('[data-settings-help-search]');const items=[...section.querySelectorAll('[data-settings-help-item]')];input.value='teletravail';input.dispatchEvent(new Event('input',{bubbles:true}));const filtered=items.filter(x=>!x.hidden).length;input.value='zzzzz';input.dispatchEvent(new Event('input',{bubbles:true}));const empty=!section.querySelector('[data-settings-help-empty]').hidden;input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));return {count:items.length,filtered,empty,visible:!section.hidden&&section.getClientRects().length>0}}");
   await click(scope+' [data-settings-nav-item][data-settings-target=account]');
   const backupLink=await inspect("r=>!!r.querySelector('[data-settings-section=account] a[href*=backup]')");
   const resetBefore=await evaluate("(()=>{window.__resetConfirm=0;window.confirm=()=>{window.__resetConfirm++;return false};return true})()");
   await click(scope+' [data-settings-section=account] [data-settings-reset]');
   const resetCalls=await evaluate('window.__resetConfirm');
   await send('Page.navigate',{url:base+'/?backup=1&clientId='+client.id+'&settingsRecipe='+width});
   for(let i=0;i<60;i++){await sleep(100);if(await evaluate('document.readyState==="complete" && location.search.includes("settingsRecipe='+width+'")'))break;}
   await sleep(500);
   const backup=await evaluate("Boolean(document.querySelector('[data-account-backup]')?.closest('details')?.open)");
   settingsChecks.push({width,name,savedProfile,weekly,help,backupLink,backup,resetCalls,goalOk,dirty,workSaved,weekBefore,weeklySaved,goalRendered,ok:goalOk&&name&&savedProfile&&weekly&&help.count===6&&help.filtered===1&&help.empty&&help.visible&&backupLink&&backup&&resetCalls===1});continue;
  }
  if(swipeOnly){
   const active=()=>evaluate("document.querySelector('[data-mobile-nav-button][aria-pressed=true]')?.dataset.targetView");
   const choose=async view=>{await evaluate("document.querySelector('[data-mobile-nav-button][data-target-view="+view+"]')?.click()");await sleep(300);};
   const drag=async (dx,dy)=>{
    const point=await evaluate("(()=>{const root=document.querySelector('[data-mobile-view].is-active[aria-hidden=false]');if(!root)return null;const h=root.querySelector('h2,h3');h?.scrollIntoView({block:'center',behavior:'instant'});return true;})()");
    if(!point)throw Error('Aucun écran actif');
    await sleep(180);
    const start=await evaluate("(()=>{const root=document.querySelector('[data-mobile-view].is-active[aria-hidden=false]');const x=Math.round(innerWidth*"+(dx<0?.78:.22)+");const r=root.getBoundingClientRect();for(let y=Math.max(150,Math.ceil(r.top+20));y<Math.min(innerHeight-130,r.bottom-20);y+=12){const hit=document.elementFromPoint(x,y);if(hit&&root.contains(hit)&&!hit.closest(\"input,textarea,select,button,a,summary,[role='button'],.calendar-board-scroll,.table-wrapper,.archived-history,.settings-mobile-nav,.work-timer\"))return {x,y};}return null;})()");
    if(!start){ console.log(await evaluate("(()=>({active:document.querySelector('[data-mobile-view].is-active[aria-hidden=false]')?.getBoundingClientRect().toJSON(),scrollY,hit:[200,320,450,600].map(y=>({y,tag:document.elementFromPoint(200,y)?.tagName,cls:document.elementFromPoint(200,y)?.className,text:document.elementFromPoint(200,y)?.textContent?.trim().slice(0,100)}))}))()"));throw Error('Pas de zone de glissement libre');}
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start.x,y:start.y,id:1}]});
    for(let i=1;i<=8;i++){await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+dx*i/8,y:start.y+dy*i/8,id:1}]});await sleep(22);}
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await sleep(350);
   };
   await choose('entry');
   for(const [name,dx,dy,expected] of [
    ['gauche : Saisie vers Agenda',-155,0,'calendar'],
    ['droite : Agenda vers Saisie',155,0,'entry'],
    ['droite : Saisie vers Aujourd’hui',155,0,'dashboard'],
    ['gauche : Aujourd’hui vers Saisie',-155,0,'entry'],
    ['droite : Saisie vers Aujourd’hui',155,0,'dashboard'],
    ['bord droit : pas de retour cyclique',155,0,'dashboard'],
    ['vertical : aucun changement',0,120,'dashboard'],
    ['geste court : aucun changement',-30,0,'dashboard']
       ]){const before=await active();await drag(dx,dy);const after=await active();swipes.push({name,before,after,expected,ok:after===expected});}
   continue;
  }


  if(editOnly){
   const navigate=async(date)=>{await send('Page.navigate',{url:base+'/?month='+selected+'&clientId='+client.id+'&editRecipe='+Date.now()});for(let i=0;i<80;i++){await sleep(100);if(await evaluate('document.readyState==="complete" && Boolean(document.querySelector("[data-entry-form]")) && location.search.includes("editRecipe=")'))break;}await evaluate("document.querySelector('[data-onboarding-skip]')?.click()");await sleep(350);};
   const date=iso(new Date(start.getFullYear(),start.getMonth(),start.getDate()+(absenceOnly&&width<=700?6:3)));
   const readRecord=()=>db.getWorkEntryByDate(username,client.id,date);
   const select=async(sel,val)=>evaluate('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e)throw Error("missing select");e.value='+JSON.stringify(val)+';e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value;})()');
   await navigate(date);
   const before=await readRecord();const target=absenceOnly?(width>700?'sick_leave':'rtt'):(before.day_type==='remote'?'office':'remote');
   const click=async selector=>{await evaluate('document.querySelector('+JSON.stringify(selector)+')?.click()');await sleep(350);};
   if(width>700){await click('[data-dashboard-action=calendar]');const dot=await evaluate('(()=>{const e=document.querySelector(".calendar-day-card.is-remote .calendar-remote-dot");return e?getComputedStyle(e).backgroundColor:null;})()');await click('[data-calendar-day][data-date="'+date+'"]');await select('#dayDetailsType',target);const conflict=await evaluate(`(async()=>{const f=document.querySelector('.day-details-form');const data=new URLSearchParams(new FormData(f));data.set('originalWorkEntryFingerprint','obsolete');const r=await fetch('/entries',{method:'POST',body:data});let html=await r.text();return {status:r.status,message:html.includes('Une entrée existe')||html.includes('a changé'),body:r.status===500?html.slice(0,120):null};})()`);console.log('stale fingerprint test',JSON.stringify(conflict));if(conflict.status===500||!conflict.message)throw Error('Conflict rendering failed');const token=await evaluate('document.querySelector(".day-details-form input[name=originalWorkEntryFingerprint]")?.value');await evaluate('document.querySelector(".day-details-form").requestSubmit(document.querySelector(".day-details-form .btn-primary"))');await sleep(1200);const after=await readRecord();editChecks.push({width,before:before.day_type,target,after:after.day_type,token:token?.length,dot,ok:after.day_type===target&&after.worked_minutes===(absenceOnly?0:before.worked_minutes)&&token?.length===64&&dot==='rgb(21, 149, 156)'});}
   else{await click('[data-mobile-nav-button][data-target-view=calendar]');await click('[data-mobile-calendar-day="'+date+'"]');await click('[data-mobile-calendar-edit]');await sleep(500);await select('#dayType',target);const token=await evaluate('document.querySelector("#entryFormPanel input[name=originalWorkEntryFingerprint]")?.value');const form=await evaluate(`(()=>{const f=document.querySelector('#entryFormPanel');return {data:Object.fromEntries(new FormData(f)),valid:f.checkValidity(),invalid:[...f.querySelectorAll(':invalid')].map(e=>e.name),disabled:f.querySelector('[data-entry-submit-button]').disabled}})()`);await evaluate('document.querySelector("#entryFormPanel").requestSubmit(document.querySelector("#entryFormPanel [data-entry-submit-button]"))');await sleep(1600);const after=await readRecord();const alert=await evaluate('document.querySelector(".alert")?.textContent?.trim()');editChecks.push({width,date,actualDate:form.data.date,valid:form.valid,alert,before:before.day_type,target,after:after.day_type,token:token?.length,ok:form.data.date===date&&after.day_type===target&&after.worked_minutes===(absenceOnly?0:before.worked_minutes)&&token?.length===64});}
   continue;
  }

  if(archiveOnly){
   const click=async selector=>{await evaluate("document.querySelector("+JSON.stringify(selector)+")?.click()");await sleep(250);};
   if(width<=700)await click('[data-mobile-nav-button][data-target-view=history]');else await click('[data-dashboard-action=history]');
   const pre=await evaluate("(()=>({backupClosed:!document.querySelector('.archive-backup-disclosure').open,manageClosed:!document.querySelector('.archive-management').open,historyClosed:document.querySelector('[data-archived-history]').hidden,searchCount:document.querySelector('[data-archive-client-count]').textContent}))()");
   await click('[data-archived-history-toggle]');
   const result=await evaluate("(()=>{const sel=document.querySelector('[data-archive-period]');const rows=[...document.querySelectorAll('[data-archive-history-row]')];const search=document.querySelector('[data-archived-client-search]');sel.value='2026-02';sel.dispatchEvent(new Event('change',{bubbles:true}));const filtered=rows.filter(r=>!r.hidden).length;const total=document.querySelector('[data-archive-history-count]').textContent;search.value='introuvable';search.dispatchEvent(new Event('input',{bubbles:true}));const noMatch=!document.querySelector('[data-archived-client-empty]').hidden;search.value='etablissement';search.dispatchEvent(new Event('input',{bubbles:true}));return {filtered,total,noMatch,accentMatch:!document.querySelector('[data-archived-client-item]').hidden,docWidth:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth}})()");
   if(width<=700)await click('[data-mobile-nav-button][data-target-view=calendar]');else await click('[data-dashboard-action=calendar]');
   const tt=await evaluate("(()=>{const selector=innerWidth<=1050?'[data-mobile-calendar-day][data-state-tone=remote]':'[data-calendar-day][data-state-tone=remote]';const card=document.querySelector(selector);const legend=document.querySelector('.calendar-legend-item.is-remote');return {cards:document.querySelectorAll(selector).length,label:legend?.textContent?.trim(),accent:card?getComputedStyle(card).getPropertyValue('--calendar-accent').trim():''}})()");
   archiveChecks.push({width,...pre,...result,tt,ok:pre.backupClosed&&pre.manageClosed&&pre.historyClosed&&result.filtered===3&&result.total.includes('11:30')&&result.noMatch&&result.accentMatch&&result.docWidth<=result.viewport+1&&tt.cards>0&&tt.label.includes('TT')&&!!tt.accent});
   continue;
  }
  for(const view of ['dashboard','entry','calendar','history','settings']){
   if(view==='settings' && width>700){await evaluate('document.querySelector("[data-open-settings-workspace][data-settings-target=profile]")?.click()');}
   else if(width<=700) await evaluate('document.querySelector(\'[data-mobile-nav-button][data-target-view="'+view+'"]\')?.click()');
   else if(view!=='dashboard') await evaluate('document.querySelector(\'[data-dashboard-action="'+view+'"]\')?.click()');
   await sleep(280);
   const report=await evaluate(`(()=>{const w=document.documentElement.clientWidth;const el=document.querySelector('[data-mobile-view="${view}"]');const visible=e=>e&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';const root=${view==='settings'&&width>700?'document.querySelector("[data-settings-workspace]")':'el'}; const offenders=root?Array.from(root.querySelectorAll('button,input,select,a,textarea,summary,h1,h2,h3,[data-entry-week-value]')).filter(e=>visible(e)&&!e.closest('[hidden],.calendar-board-scroll,.table-wrapper,.archived-history,.app-custom-select-menu')&&!e.closest('[aria-hidden=true]')).map(e=>{const r=e.getBoundingClientRect();return {text:(e.textContent||e.getAttribute('aria-label')||e.name||e.id||e.className||'').trim().slice(0,55),left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)};}).filter(r=>r.width>0&&(r.left<-3||r.right>w+3)).slice(0,10):[];const nav=Array.from(document.querySelectorAll('[data-mobile-nav-button]')).filter(visible).map(e=>Math.round(e.getBoundingClientRect().height));return {viewport:w,scrollWidth:document.documentElement.scrollWidth,active:!!(root&&Array.from(root.querySelectorAll('h2,h3,button')).some(e=>visible(e)&&!e.closest('[hidden]'))),offenders,navMin:nav.length?Math.min(...nav):null}})()`);
   metrics.push({width,height,view,...report});
   if(view==='dashboard'){const calc=await evaluate(`(()=>{const b=JSON.parse(document.getElementById('hours-settings-bootstrap').textContent);const sum=b.dashboardEntries.reduce((n,r)=>n+Number(r.worked_minutes),0);const fmt=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');const read=k=>document.querySelector('[data-settings-cockpit="'+k+'"]')?.textContent?.trim();const overtime=Math.max(0,b.dashboardEntries.reduce((n,r)=>n+Number(r.worked_minutes)-Number(r.target_minutes),0));return {expectedWeek:fmt(sum),actualWeek:read('weekTotal'),expectedOvertime:fmt(overtime),actualOvertime:read('weekOvertime'),expectedMonth:fmt(b.entries.reduce((n,r)=>n+Number(r.worked_minutes),0)),actualMonth:read('monthWorked'),expectedMonthOvertime:fmt(b.totalOvertimeMinutes),actualMonthOvertime:read('monthOvertime')}})()`); calculationChecks.push({width,...calc,ok:calc.expectedWeek===calc.actualWeek&&calc.expectedOvertime===calc.actualOvertime&&calc.expectedMonth===calc.actualMonth&&calc.expectedMonthOvertime===calc.actualMonthOvertime});}
  }
 }
 const issues=metrics.filter(m=>m.offenders.length||m.scrollWidth>m.viewport+3||!m.active||m.navMin&&m.navMin<44);
 console.log(JSON.stringify({sizes:metrics.length,calculationChecks,swipes,archiveChecks,editChecks,settingsChecks,issues,errors:[...new Set(errors)].slice(0,10)},null,2));
 if(issues.length||errors.length||calculationChecks.some(check=>!check.ok)||swipes.some(check=>!check.ok)||archiveChecks.some(check=>!check.ok)||editChecks.some(check=>!check.ok)||settingsChecks.some(check=>!check.ok))process.exitCode=1;
})().catch(err=>{console.error(err.stack);process.exitCode=1;}).finally(async()=>{if(ws)ws.close();if(edge)edge.kill();if(server)await new Promise(r=>server.close(r));await db.close();
 // Only remove this run’s own isolated fixture/profile, never any local user files.
 try { const real=fs.realpathSync(temp), parent=fs.realpathSync(os.tmpdir()); if(path.dirname(real).toLowerCase()===parent.toLowerCase() && path.basename(real).startsWith("hours-responsive-")) fs.rmSync(real,{recursive:true,force:true,maxRetries:2,retryDelay:200}); }catch(_){}
});
