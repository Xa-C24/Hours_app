const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../server.js"),"utf8");
const section=source.slice(source.indexOf("function getPayPeriodMonthForDate("),source.indexOf("function getCurrentMonth("));
const period=vm.runInNewContext(section+"\ngetPayPeriodMonthForDate",{DATE_REGEX:/^\d{4}-\d{2}-\d{2}$/,pad2:v=>String(v).padStart(2,"0")});
test("all dates map to the 15th-to-14th pay period, including leap years and short months",()=>{
 for(let year=2024;year<=2032;year++)for(let month=1;month<=12;month++){
  const last=new Date(Date.UTC(year,month,0)).getUTCDate();
  for(let day=1;day<=last;day++){
   const date=[year,String(month).padStart(2,"0"),String(day).padStart(2,"0")].join("-");
   const expected=new Date(Date.UTC(year,month-1+(day>=15?1:0),1)).toISOString().slice(0,7);
   assert.equal(period(date),expected,date);
  }
 }
 assert.equal(period("2026-02-29"),"");
 assert.equal(period("2026-02-31"),"");
});
test("weekly net overtime is assigned once to the correct period and compensates short and half days",async()=>{
 const originalDb=require.cache[require.resolve("../db")];
 const originalServer=require.cache[require.resolve("../server")];
 const rows=[
  {work_date:"2026-02-13",day_type:"office",worked_minutes:480},
  {work_date:"2027-01-25",day_type:"office",worked_minutes:480},
  {work_date:"2027-01-26",day_type:"remote",worked_minutes:390},
  {work_date:"2027-01-27",day_type:"office__leave",worked_minutes:240},
  {work_date:"2027-01-28",day_type:"rtt",worked_minutes:0},
  {work_date:"2027-01-29",day_type:"sick_leave",worked_minutes:0},
  {work_date:"2027-01-31",day_type:"office",worked_minutes:480},
  {work_date:"2027-02-14",day_type:"office",worked_minutes:450},
  {work_date:"2027-02-15",day_type:"remote",worked_minutes:480}
 ];
 delete require.cache[require.resolve("../server")];
 require.cache[require.resolve("../db")]={id:require.resolve("../db"),filename:require.resolve("../db"),loaded:true,exports:{
  async getUserRole(){return 2},async getPayPeriodSalary(){return null},
  async getWorkEntriesByClient(user,client,start,end){assert.equal(user,"fixture");assert.equal(client,1);return rows.filter(r=>r.work_date>=start&&r.work_date<end)}
 }};
 try{
  const {getMonthData}=require("../server");
  const feb=await getMonthData("fixture",1,"2027-02");
  const mar=await getMonthData("fixture",1,"2027-03");
  // Week of 25 Jan: +60 -30 +30 +60 = 120; week ending 14 Feb +30.
  assert.equal(feb.totalOvertimeMinutes,150);
  assert.equal(feb.totalOvertimeHHMM,"02:30");
  assert.equal(feb.totalMinutes,2040);
  assert.equal(mar.totalOvertimeMinutes,60);
  assert.equal(mar.totalMinutes,480);
  assert.equal(feb.weeklyOvertimeByStart["2027-01-25"],120);
  const toMinutes = hhmm => hhmm.split(":").reduce((n,v)=>n*60+Number(v),0);
  for(const periodData of [feb,mar]) assert.equal(periodData.displayEntries.filter(row=>row.is_week_total).reduce((sum,row)=>sum+toMinutes(row.week_total_overtime_hhmm),0),periodData.totalOvertimeMinutes);
  const previous = await getMonthData("fixture",1,"2026-02");
  const next = await getMonthData("fixture",1,"2026-03");
  assert.equal(previous.totalOvertimeMinutes,0);
  assert.equal(previous.displayEntries.find(row=>row.is_week_total).week_total_overtime_hhmm,"00:00");
  assert.match(previous.displayEntries.find(row=>row.is_week_total).week_summary_label,/reportées/i);
  assert.equal(next.entries.length,0);
  assert.equal(next.totalOvertimeMinutes,60);
  assert.equal(next.displayEntries[0].week_total_overtime_hhmm,"01:00");
  assert.match(next.displayEntries[0].week_summary_label,/précédente/i);
  const {buildPeriodWorkbook}=require("../excel-export");
  const wb=await buildPeriodWorkbook({client:{company_name:"Fixture"},monthData:next});
  assert.equal(wb.worksheets[0].getRow(9).getCell(7).value,1/24);
  assert.match(String(wb.worksheets[0].getCell("G8").note),/avant compensation/);
  const {buildPeriodPdfModel}=require("../pdf-export");
  assert.equal(buildPeriodPdfModel({client:{company_name:"Fixture"},monthData:next}).kpis[1].value,"01:00");
 }finally{
  delete require.cache[require.resolve("../server")];
  delete require.cache[require.resolve("../db")];
  if(originalDb)require.cache[require.resolve("../db")]=originalDb;
  if(originalServer)require.cache[require.resolve("../server")]=originalServer;
 }
});
