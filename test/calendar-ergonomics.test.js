const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { mobilePayPeriodMonthForDate, mobilePayPeriodBounds, clampMobileDateToPeriod } = require('../public/workspace-tabs');
const view = fs.readFileSync(path.resolve(__dirname,'../views/index.ejs'),'utf8');
const js = fs.readFileSync(path.resolve(__dirname,'../public/workspace-tabs.js'),'utf8');
const store = fs.readFileSync(path.resolve(__dirname,'../public/settings-store.js'),'utf8');
test('mobile keeps the entire pay period across months and years',()=>{
  assert.equal(mobilePayPeriodMonthForDate('2026-12-24'),'2027-01');
  assert.equal(mobilePayPeriodMonthForDate('2026-12-14'),'2026-12');
  assert.equal(mobilePayPeriodMonthForDate('2027-01-31'),'2027-02');
  assert.deepEqual(mobilePayPeriodBounds('2027-01'),{start:'2026-12-15',end:'2027-01-14'});
  assert.equal(clampMobileDateToPeriod('2026-12-24','2027-01'),'2026-12-24');
  assert.equal(clampMobileDateToPeriod('2027-01-15','2027-01'),'2027-01-14');
  assert.deepEqual(mobilePayPeriodBounds('2027-01',{payPeriodStartDate:'2026-12-15',payPeriodEndDate:'2027-01-14'}),{start:'2026-12-15',end:'2027-01-14'});
  assert.ok(js.includes('isoDate >= bounds.start && isoDate <= bounds.end'));
});
test('calendar rows expose the state and editing works through existing entry path',()=>{
  assert.ok(view.includes('calendar-day.stateLabel')===false);
  assert.ok(view.includes('<%= calendarDay.stateLabel %>'));
  assert.ok(view.includes('aria-current="date"'));
  assert.ok(store.includes('aria-current="date"'));
  assert.ok(js.includes('aria-current="date"'));
  assert.ok(js.includes('data-mobile-calendar-edit'));
  assert.ok(js.includes('openEntryForDate(createButton.dataset.mobileCalendarCreate || createButton.dataset.mobileCalendarEdit || "")'));
});
test('weekly and period totals on mobile use the server values, respecting access',()=>{
  const start=js.indexOf('function renderPeriodTotals(monthData)');
  const end=js.indexOf('function renderMonth()',start);
  const output={innerHTML:''}; const bootstrap={premiumFeaturesAvailable:true};
  const ctx=vm.createContext({mobileCalendarTotals:output,bootstrap,state:{selectedDate:'2026-12-24'},parseIsoDate:s=>new Date(s+'T12:00:00'),toIsoDate:d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),escapeHtml:String});
  vm.runInContext(js.slice(start,end),ctx);
  const fixture={totalHHMM:'43:15',totalOvertimeHHMM:'01:35',weeklyOvertimeByStart:{'2026-12-21':70}};
  ctx.renderPeriodTotals(fixture);assert.ok(output.innerHTML.includes('01:10'));assert.ok(output.innerHTML.includes('01:35'));assert.ok(output.innerHTML.includes('43:15'));
  bootstrap.premiumFeaturesAvailable=false;ctx.renderPeriodTotals(fixture);assert.ok(!output.innerHTML.includes('01:10'));assert.ok(output.innerHTML.includes('01:35'));assert.ok(output.innerHTML.includes('43:15'));
});
