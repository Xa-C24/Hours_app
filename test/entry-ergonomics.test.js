const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const dayTypes = require('../public/day-types');
const source = fs.readFileSync(path.join(__dirname,'../views/index.ejs'),'utf8');
const start=source.indexOf('const entryPreview =');
const end=source.indexOf('const updateSubmitButton',start);
const helpers=source.slice(start,source.indexOf('let weekPreview',start));
const {entryPreview,previewWeekBounds,previewPayMonth,previewWeekMinutes}=vm.runInNewContext(helpers+'\n({entryPreview,previewWeekBounds,previewPayMonth,previewWeekMinutes})',{window:{hoursDayTypes:dayTypes}});
test('daily preview mirrors net worked time, exact objective and half-day pause rule',()=>{
 assert.equal(entryPreview('office','08:00','17:00','60',420).minutes,480);
 assert.equal(entryPreview('office','08:00','17:00','60',420).target,420);
 assert.equal(entryPreview('office__leave','08:00','11:30','90',420).minutes,210);
 assert.equal(entryPreview('office__leave','08:00','11:30','90',420).target,210);
 assert.equal(entryPreview('leave','','','',420).minutes,0);
 assert.equal(entryPreview('leave','','','',420).target,0);
});
test('incomplete or invalid hours are not presented as a completed day',()=>{
 for (const [a,d,b] of [['','17:00','60'],['17:00','08:00','0'],['08:00','09:00','61'],['08:00','17:00','-1'],['08:00','17:00',''],['08:00','17:00','0.5']]) assert.equal(entryPreview('office',a,d,b,420).minutes,null);
});
test('week follows Monday to Sunday, even across a pay period or year boundary',()=>{
 const b=previewWeekBounds('2026-12-15');
 assert.equal(b.start,'2026-12-14');assert.equal(b.end,'2026-12-20');
 assert.equal(previewPayMonth(b.start),'2026-12');assert.equal(previewPayMonth(b.end),'2027-01');
 assert.equal(previewPayMonth('2027-01-31'),'2027-02');
 assert.equal(previewWeekBounds('2027-01-01').start,'2026-12-28');
 assert.equal(previewWeekBounds('2027-01-01').end,'2027-01-03');
 assert.equal(previewWeekBounds('2026-02-31'),null);
});
test('week preview replaces saved day rather than counting it twice, excludes moved original and outside dates',()=>{
 const rows=[{work_date:'2026-12-14',worked_minutes:420},{work_date:'2026-12-15',worked_minutes:420},{work_date:'2026-12-16',worked_minutes:300},{work_date:'2026-12-21',worked_minutes:420}];
 const b=previewWeekBounds('2026-12-15');
 assert.equal(previewWeekMinutes(rows,b,'2026-12-15','2026-12-15',480),1200);
 assert.equal(previewWeekMinutes(rows,b,'2026-12-15','2026-12-16',480),900);
});
function fixture() {
 const requests=[];
 const field=value=>({value});
 const state={isLoading:false};
 const context={window:{hoursDayTypes:dayTypes},dateInput:field('2026-12-15'),clientIdInput:field('1'),originalWorkDateInput:field('2026-12-15'),dayTypeSelect:field('office'),arrivalInput:field('08:00'),departureInput:field('17:00'),lunchInput:field('60'),summaryTargetMinutes:420,summaryValue:{},summaryFeedback:{},weekValue:{},weekLabel:{},weekDetail:{},state,AbortController,formatMinutesToHHMM:m=>String(m),formatDurationLabel:m=>String(m),fetch:(url,opts)=>new Promise(resolve=>requests.push({url,opts,resolve}))};
 const render=vm.runInNewContext(source.slice(start,end)+'\nrenderSummary;',context);
 const respond=(r,client,month,entries)=>r.resolve({ok:true,json:async()=>({clientId:client,month,entries})});
 return {context,requests,render,respond};
}
test('week fetch uses both pay periods and ignores late responses when the date changes',async()=>{
 const {context,requests,render,respond}=fixture();
 render();
 assert.equal(requests.length,2);
 assert.match(requests[0].url,/month=2026-12/);assert.match(requests[1].url,/month=2027-01/);
 context.dateInput.value='2027-01-20';context.originalWorkDateInput.value='';render();
 assert.equal(requests.length,3);assert.equal(requests[0].opts.signal.aborted,true);
 respond(requests[0],1,'2026-12',[{work_date:'2026-12-14',worked_minutes:420}]);
 respond(requests[1],1,'2027-01',[]);
 respond(requests[2],1,'2027-02',[{work_date:'2027-01-19',worked_minutes:420}]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(context.weekValue.textContent,'900');
 context.departureInput.value='16:00';render();
 assert.equal(context.weekValue.textContent,'840');
 assert.equal(requests.length,3);
});
test('optional comment is collapsed only when empty, prefill stays in manual section, save remains manual',()=>{
 assert.match(source,/<details class="entry-comment-disclosure" data-entry-comment-disclosure <%= formData.commentText \? "open" : "" %>>/);
 assert.match(source,/commentDisclosure\.open = Boolean\(entry\.commentText\.trim\(\)\)/);
 assert.ok(source.indexOf('entry-manual-shortcuts')>source.indexOf('class="entry-hours-grid"'));
 assert.ok(source.indexOf('entry-manual-shortcuts')<source.indexOf('data-entry-live-summary'));
 assert.match(source,/data-entry-prefill="usual"/);
 assert.match(source,/data-entry-prefill="last"/);
 assert.match(source,/data-entry-submit-button/);
});
