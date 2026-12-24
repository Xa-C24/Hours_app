const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const view = fs.readFileSync(path.resolve(__dirname, '../views/index.ejs'), 'utf8');
const css = fs.readFileSync(path.resolve(__dirname, '../public/style.css'), 'utf8');

test('home prioritizes the existing timer, entry and calendar ahead of reporting', () => {
  ejs.compile(view, { filename: path.resolve(__dirname, '../views/index.ejs') });
  const timer = view.indexOf('id="cockpit-timer-controls"');
  const entry = view.indexOf('data-dashboard-action="entry"', timer);
  const calendar = view.indexOf('data-dashboard-action="calendar"', entry);
  const history = view.indexOf('data-dashboard-action="history"', calendar);
  const reporting = view.indexOf('class="cockpit-hero ', history);
  assert.ok(timer >= 0 && timer < entry && entry < calendar && calendar < history && history < reporting);
  assert.equal((view.match(/id="cockpit-timer-controls"/g) || []).length, 1);
  assert.match(view, /aria-label="Chronomètre de la journée" hidden/);
  assert.match(view, /home-header-spacer/);
  assert.match(css, /home-header-spacer[^}]+height: clamp/);
});

test('timer buttons retain their existing actions and provide visible dashboard labels', () => {
  for (const action of ['play', 'pause', 'stop']) assert.equal((view.match(new RegExp('data-timer-action="' + action + '"', 'g')) || []).length, 1);
  assert.match(view, /data-timer-play-label>Démarrer/);
  assert.match(view, /class="timer-action-label">Pause/);
  assert.match(view, /class="timer-action-label">Terminer/);
  assert.match(css, /cockpit-timer-controls \.timer-action-label \{ display: block/);
  assert.match(css, /grid-template-areas: "heading clock" "context clock" "status status" "actions actions"/);
});


test('compact header keeps client and account menus separate from the appearance disclosure', () => {
  const header = view.slice(view.indexOf('class="page-header page-header-premium page-header-compact"'),view.indexOf('</header>',view.indexOf('class="page-header page-header-premium page-header-compact"')));
  assert.match(header,/id="clientSelectApp"/);
  assert.match(header,/data-open-client-info-modal/);
  assert.match(header,/data-open-client-modal/);
  assert.match(header,/data-notifications-menu/);
  assert.match(header,/class="user-menu"/);
  const appearance = header.slice(header.indexOf('data-header-appearance-menu'),header.indexOf('</details>',header.indexOf('data-header-appearance-menu')));
  assert.match(appearance,/<summary class="header-appearance-trigger">/);
  assert.match(appearance,/id="themeSelectApp" data-theme-selector/);
  assert.match(appearance,/id="styleSelectApp" data-style-selector/);
  assert.doesNotMatch(appearance,/id="clientSelectApp"|data-notifications-menu/);
  assert.ok(css.includes("header-appearance-menu:not([open]) .header-appearance-panel { display: none; }"));
  assert.match(css,/header-appearance-trigger:focus-visible/);
});

test('appearance disclosure closes from outside or Escape without stealing an open selector', () => {
  const vm = require('node:vm');
  const start = view.indexOf('const appearanceMenu = document.querySelector("[data-header-appearance-menu]");');
  const end = view.indexOf('})();',start);
  const events = {}, menuEvents = {};
  let focus = 0, selectOpen = false;
  const inside = {};
  const trigger = {focus(){focus++;}};
  const menu = {open:true,contains(v){return v===inside;},querySelector(q){return q==='summary'?trigger:selectOpen?{}:null;},addEventListener(k,v){menuEvents[k]=v;}};
  vm.runInNewContext('(()=>{'+view.slice(start,end)+'})()', {document:{querySelector(){return menu;},addEventListener(k,v){events[k]=v;}}});
  events.click({target:inside}); assert.equal(menu.open,true);
  events.click({target:{}}); assert.equal(menu.open,false);
  menu.open=true;selectOpen=true;menuEvents.keydown({key:'Escape',stopPropagation(){}});assert.equal(menu.open,true);
  selectOpen=false;menuEvents.keydown({key:'Escape',stopPropagation(){}});assert.equal(menu.open,false);assert.equal(focus,1);
});
