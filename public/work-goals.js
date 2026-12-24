(function(){
  const defaults=[1,2,3,4,5];
  const count=days=>new Set((Array.isArray(days)?days:defaults).filter(d=>Number.isInteger(d)&&d>=0&&d<=6)).size;
  const weekly=(daily,days)=>Math.max(0,Math.min(1440,Math.round(Number(daily)||0)))*count(days);
  function fromWeekly(hours,days){
    const n=count(days), text=String(hours??'').trim().replace(',','.');
    if(!n||!text||!Number.isFinite(Number(text))||Number(text)<0||Number(text)>n*24)return null;
    const dailyGoal=Math.round(Number(text)*60/n);
    return {dailyGoal,weeklyGoal:weekly(dailyGoal,days)};
  }
  const api={count,weekly,fromWeekly};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(typeof window!=='undefined')window.hoursWorkGoals=api;
})();
