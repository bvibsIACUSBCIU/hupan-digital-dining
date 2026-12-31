// v63 guest fixes (Beta 2026-12-30 phone feedback):
// 1) category chips are a horizontal swipe row under the search box on phones,
//    chips scroll to groups and the scroll-spy highlights the group in view;
// 2) adding to the basket updates only the dish stepper / basket dock / badge /
//    summary — the dish list (and its <img> nodes) is never rebuilt;
// 3) the menu bind bar takes a typed/pasted table code directly (button turns
//    into “Bind”), and the scan button opens Telegram's QR scanner;
// 4) reserve/checkout forms cannot overflow horizontally;
// 5) the reservation form collects a Telegram @username (auto-filled from the
//    Telegram session, editable) and the server stores it plus the TG user id.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {scheduleApi} from '../dist/server/schedule.js';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const dining=read('dist/client/dining.js');
const app=read('dist/client/app.js');
const css=read('dist/client/dining.css');
const server=read('dist/server/schedule.js');
const staffRes=read('dist/client/reservations.js');

// 1) Horizontal chips + scroll-to-group + scroll-spy.
assert(css.includes('flex-direction:row')&&css.includes('#menu-categories::-webkit-scrollbar{display:none}'),
 'phone category bar is a horizontal swipe row');
assert(dining.includes('data-menu-group=')&&dining.includes("scrollIntoView({block:'start',behavior:'smooth'})"),
 'chips scroll to their dish group');
assert(dining.includes('function menuSpy()')&&dining.includes('queueMenuSpy'),
 'scroll-spy highlights the group in view');
assert(!dining.includes("(S.filter==='all'||d.group===S.filter)"),
 'category chips no longer filter the dish list away');

// 2) Incremental add-to-cart.
assert(app.includes("document.querySelector('[data-plate-action=\"'+dish.id+'\"]')")&&app.includes('updateDishAction(dish);updateCartChrome()'),
 'add() uses the incremental plate-slot update instead of render()');
assert(dining.includes('function updateDishAction(d)')&&dining.includes('data-plate-action="'),
 'stepper slot is swapped in place, photo nodes survive');
assert(dining.includes('function updateCartChrome()'),
 'basket dock, header badge and summary update without a list rebuild');

// 3) Bind bar + scanner.
assert(dining.includes('id="bind-inline-input"')&&dining.includes('function bindBarPrimary()'),
 'menu bind bar has a direct table-code input');
assert(dining.includes('function bindBarLabel()')&&dining.includes("T('Bind','绑定')")&&dining.includes("T('Scan table QR','扫桌码')"),
 'bind bar button switches between Scan and Bind');
assert(dining.includes('function scanTableQr(onText)')&&dining.includes('showScanQrPopup'),
 'scan button opens the Telegram QR scanner with a fallback toast');
assert(app.includes("target.id==='bind-inline-input'"),
 'bind bar input is tracked as the bind draft');
assert(css.includes('.bind-sheet{height:min(100dvh'),
 'bind sheet is pinned to the visible viewport, not pushed under the nav');

// 4) No horizontal overflow on the reserve form.
assert(css.includes('.order-form>*{min-width:0}')&&css.includes('overflow-x:clip'),
 'form children may shrink and the page has an overflow-x guard');

// 5) Reservation Telegram field, client + server + staff view.
assert(dining.includes("field('telegram_username'")&&dining.includes('function tgIdentity()')&&dining.includes('initDataUnsafe'),
 'reservation form auto-fills the Telegram account');
assert(dining.includes('d.telegram_username??tgAuto'),
 'auto-fill never overrides a value the guest already typed');
assert(server.includes('tg_user_id')&&server.includes('x.telegram_username'),
 'server stores the submitted Telegram username and the session TG id');
assert(fs.existsSync(new URL('../drizzle/0025_reservation_tg.sql',import.meta.url)),
 'migration 0025 adds tg_user_id');
assert(staffRes.includes('https://t.me/'),
 'staff reservation cards link to the guest Telegram account');

// Functional: reservation submit stores the form username + session TG id.
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())
 db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const env={DB:{prepare(sql){
 let args=[];const stmt=db.prepare(sql);
 return {bind(...values){args=values;return this},
  async first(){return stmt.get(...args)||null},
  async all(){return {results:stmt.all(...args)}},
  async run(){return {meta:stmt.run(...args)}}};
}}};
const SITE='https://v63.invalid';
const ctx={SITE,json:(data,status=200)=>Response.json(data,{status}),
 bad:(error,status=400)=>Response.json({error},{status}),
 session:async r=>r.headers.get('role')==='guest'?{id:'424242',name:'TG User',username:'session_name'}:null,
 staffSession:async()=>null,
 tg:async()=>{throw Error('offline')}};
const realNow=Date.now;
try{
 Date.now=()=>Date.parse('2027-01-03T20:01:00Z');
 db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code) VALUES ('A','private',4,1,'test3')");
 const book='/api/commerce/reservations';
 const request=(more={})=>({key:crypto.randomUUID(),date:'2027-01-05',time:'19:00',guests:3,occasion:'casual',
  phone:'00000000',name:'Test',acceptTrial:true,...more});
 const call=async body=>{
  const r=new Request(SITE+book,{method:'POST',headers:{role:'guest',origin:SITE},body:JSON.stringify(body)});
  const response=await scheduleApi(r,env,ctx);
  assert.equal(response.status,201,await response.clone().text().catch(()=>''));
  return (await response.json()).reservation;
 };
 const stored=id=>db.prepare('SELECT * FROM guest_reservations WHERE id=?').get(id);
 const a=await call(request({telegram_username:'@Form_Name1'}));
 assert.equal(stored(a.id).telegram_username,'Form_Name1','form @username is stored without the @');
 assert.equal(stored(a.id).tg_user_id,'424242','session TG user id is stored');
 const b=await call(request({telegram_username:'x'}));
 assert.equal(stored(b.id).telegram_username,'session_name','invalid form value falls back to the account username');
 const c=await call(request());
 assert.equal(stored(c.id).telegram_username,'session_name','missing field falls back to the account username');
 assert.equal(stored(c.id).tg_user_id,'424242');
}finally{Date.now=realNow}

// 6) Design-pack alignment (2026-12-30 audit vs HU PAN design index).
const gallery=read('dist/client/gallery.js');
assert(app.includes("'Order','点餐'"),'bottom nav second tab follows the design label 点餐');
assert(dining.includes('function reserveWhen(d)')&&dining.includes('data-res-date')&&dining.includes('renderTimeChips'),
 'reserve uses same-screen date chips, guest stepper and time chips (design 07)');
assert(dining.includes('basket-thumb'),'checkout rows carry dish thumbnails (design 03)');
assert(css.includes('.plate-bottom b{white-space:nowrap'),'dish price never wraps onto two lines (design 02)');
assert(gallery.includes('home-status')&&gallery.includes('ai-entry')&&!gallery.includes('homeSignature'),
 'home has status line and the Qingci entry card; signature section removed in v89 (design 01, Beta 2026-12-31)');
console.log('v63 guest fixes test PASS');
