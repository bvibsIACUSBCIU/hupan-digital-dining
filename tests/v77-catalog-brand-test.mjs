// Agent D: SKU preservation, weekend buffet gating, eligibility interface,
// public-fact knowledge drafts, public-email allowlist, brand profile links.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {menu2026} from '../dist/server/catalog.js';
import {safeProduct,products,visibleProducts} from '../dist/server/menu.js';
import {WEEKEND_BUFFET_ID,weekendBuffet,weekendBuffetProduct,productEligibility,eligibilitySnapshot,stationForProduct,stationForGroup,kitchenStations} from '../dist/server/catalog-rules.js';
import {knowledgeApi,retrieveKnowledge,publicationIssue} from '../dist/server/qing-knowledge.js';
import {publicBrandProfile,brandApi} from '../dist/server/brand.js';

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s},async batch(ss){db.exec('BEGIN');try{const out=[];for(const s of ss)out.push(await s.run());db.exec('COMMIT');return out}catch(err){db.exec('ROLLBACK');throw err}}};
const e={DB};
const ctx={SITE:'https://example.test',json:(x,s=200)=>Response.json(x,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),
  staffSession:async r=>r.headers.get('x-role')?{role:r.headers.get('x-role'),id:'owner-1'}:null};
async function kreq(path,role='owner',body){
  const headers={'x-role':role,origin:ctx.SITE};
  return knowledgeApi(new Request(ctx.SITE+path,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{})}),e,ctx);
}

// D01: the numbered 2026 edition is untouched — no renumbering, no duplicates.
assert.equal(menu2026.length,170);
assert.equal(new Set(menu2026.map(p=>p.id)).size,170);
assert.ok(menu2026.every(p=>p.id.startsWith('m26-')));

// The buffet is not seeded as a DB row (baseline product counts stay frozen);
// its draft payload validates through safeProduct with fields preserved, and
// as an inactive/unapproved draft it can never be guest-visible.
const rows=await products(e);
assert.ok(!rows.some(p=>p.id===WEEKEND_BUFFET_ID),'buffet not seeded into products');
const buffet=safeProduct(weekendBuffetProduct);
assert.ok(buffet,'buffet draft payload is a valid product');
assert.equal(buffet.priceFils,18800);
assert.equal(buffet.perPerson,true);
assert.deepEqual(buffet.saleWindow,{days:[0,6],start:'12:00',end:'17:00'});
assert.equal(buffet.active,false);assert.equal(buffet.approved,false);
assert.equal(buffet.stock,null);
assert.ok(!visibleProducts([buffet],true).some(p=>p.id===WEEKEND_BUFFET_ID));
assert.ok(!visibleProducts([buffet],false).some(p=>p.id===WEEKEND_BUFFET_ID));
assert.equal(weekendBuffet.priceFils,buffet.priceFils);
assert.deepEqual(weekendBuffet.saleWindow,buffet.saleWindow);
assert.ok(weekendBuffet.pendingConfirmation.includes('child_price'));

// safeProduct: malformed window invalidates; per-person flag only when true.
const base={id:'pkg-x',name:'X',nameZh:'测试',priceFils:1000,group:'set',stock:null,active:true,approved:true,dinein:true};
assert.equal(safeProduct({...base,saleWindow:{days:[9],start:'12:00',end:'17:00'}}),null);
assert.equal(safeProduct({...base,saleWindow:{days:[6],start:'17:00',end:'12:00'}}),null);
assert.equal(safeProduct(base).perPerson,undefined);
assert.equal(safeProduct({...base,perPerson:true}).perPerson,true);

// D02: eligibility fails closed for the draft, opens only when approved+active
// inside the Sat/Sun 12:00–17:00 window, and totals are price × people.
const sat={date:'2026-01-03',time:'13:00'},sun={date:'2026-01-04',time:'12:00'},mon={date:'2026-01-05',time:'13:00'};
let r=productEligibility(buffet,{when:sat,qty:2});
assert.equal(r.eligible,false);assert.ok(r.reasons.includes('not_approved'));assert.ok(r.reasons.includes('inactive'));assert.equal(r.totalFils,null);
const live={...buffet,active:true,approved:true};
r=productEligibility(live,{when:sat,qty:4});
assert.deepEqual(r,{eligible:true,reasons:[],unitPriceFils:18800,qty:4,totalFils:75200,perPerson:true,saleWindow:buffet.saleWindow});
assert.equal(productEligibility(live,{when:sun,qty:1}).eligible,true,'Sunday 12:00 opens');
assert.ok(productEligibility(live,{when:mon,qty:1}).reasons.includes('outside_sale_day'));
assert.ok(productEligibility(live,{when:{date:'2026-01-03',time:'11:59'},qty:1}).reasons.includes('outside_sale_hours'));
assert.ok(productEligibility(live,{when:{date:'2026-01-03',time:'17:00'},qty:1}).reasons.includes('outside_sale_hours'),'end is exclusive');
assert.ok(productEligibility(live,{when:sat,qty:0}).reasons.includes('invalid_qty'));
assert.ok(productEligibility(live,{when:sat,qty:2,channel:'delivery'}).reasons.includes('channel_unavailable'));
assert.ok(productEligibility({...live,stock:0},{when:sat,qty:1}).reasons.includes('sold_out'));
assert.ok(productEligibility({...live,stock:3},{when:sat,qty:4}).reasons.includes('insufficient_stock'));
assert.ok(productEligibility({...live,saleWindow:undefined},{when:sat,qty:1}).reasons.includes('window_unconfigured'));
assert.ok(productEligibility(null,{when:sat}).reasons.includes('unknown_product'));
// Ordinary dishes without a window stay eligible (no regression for A/B).
const dish=menu2026.find(p=>p.active&&p.priceFils!=null);
assert.equal(productEligibility({...dish,active:true,approved:true},{when:mon,qty:2}).totalFils,dish.priceFils*2);

// D04 + allowlist: seeded knowledge drafts exist, unpublished, unsearchable.
const drafts=await (await kreq('/api/operations/knowledge')).json();
const brandDoc=drafts.documents.find(d=>d.id==='d0000000-0000-4000-8000-000000000001');
const faqDoc=drafts.documents.find(d=>d.id==='d0000000-0000-4000-8000-000000000002');
assert.ok(brandDoc&&faqDoc,'both drafts seeded');
assert.equal(brandDoc.published_revision,null);assert.equal(faqDoc.published_revision,null);
assert.equal((await retrieveKnowledge(e,'北京烤鸭全聚德')).length,0,'drafts are not public');
// The public service email is allowlisted; any other email stays blocked.
assert.equal(publicationIssue('联系','客服邮箱 hupan@yingji.me，电话 +971 58 588 6266'),null);
assert.equal(publicationIssue('联系','客服邮箱 hupan@yingji.me，私人邮箱 someone@example.com'),'private_email');
assert.equal(publicationIssue('联系','hupan@yingji.me / +971 50 000 0000'),'private_phone');
// Owner can publish both drafts end-to-end (public facts only), then Qing finds them.
assert.equal((await kreq('/api/operations/knowledge/publish','owner',{id:faqDoc.id,revision:1})).status,200);
assert.equal((await kreq('/api/operations/knowledge/publish','owner',{id:brandDoc.id,revision:1})).status,200);
assert.ok((await retrieveKnowledge(e,'北京烤鸭全聚德')).some(x=>x.excerpt.includes('全聚德')));
assert.ok((await retrieveKnowledge(e,'停车免费')).some(x=>x.excerpt.includes('免费停车 4 小时')));

// D03/D05: brand profile facts and platform links match the business reply.
assert.equal(publicBrandProfile.email,'hupan@yingji.me');
assert.equal(publicBrandProfile.phone,'+971 58 588 6266');
assert.equal(publicBrandProfile.instagram,'@hupan_dxb');
assert.match(publicBrandProfile.halalZh,/没有专门的清真认证证书/);
assert.match(publicBrandProfile.allergenZh,/无法保证完全无过敏原/);
const byId=Object.fromEntries(publicBrandProfile.platforms.map(p=>[p.id,p]));
assert.equal(byId.deliveroo.url,'https://deliveroo.ae/en/menu/dubai/dubai-island-district/hu-pan-restaurant');
assert.equal(byId.talabat.url,'https://www.talabat.com/uae/hu-pan-restaurant');
assert.equal(byId.keeta.status,'app_only');
assert.ok(byId.keeta.url.includes('play.google.com'),'Keeta link is the app, never a guessed store page');
assert.match(byId.keeta.noteZh,/暂无可核实的专属门店链接/);
assert.equal(byId.careem,undefined,'Careem is not launched and must not be listed');
assert.ok(!JSON.stringify(publicBrandProfile).includes('careem'),'no Careem entry in the public profile');
assert.ok(!JSON.stringify(publicBrandProfile).includes('wechat')&&!JSON.stringify(publicBrandProfile).includes('微信'),'no invented WeChat entry');
assert.ok(publicBrandProfile.faq.some(f=>/订金 AED 1,000/.test(f.aZh)),'FAQ carries confirmed room deposit facts');
const apiRes=brandApi(new Request(ctx.SITE+'/api/brand/profile'),e,ctx);
assert.equal(apiRes.status,200);
assert.equal((await apiRes.json()).profile.shortName,'HU PAN');
assert.equal(brandApi(new Request(ctx.SITE+'/api/brand/profile',{method:'POST'}),e,ctx).status,405);

// Station routing for C: every live menu group maps to a real station, and
// unknown groups fall back to the generic kitchen instead of being dropped.
assert.equal(stationForGroup('dim-sum').id,'dim_sum');
assert.equal(stationForGroup('sashimi').id,'japanese');
assert.equal(stationForGroup('noodles').id,'lamian');
assert.equal(stationForGroup('cantonese-roasts').id,'roast');
assert.equal(stationForGroup('wok-specialties').id,'wok');
assert.equal(stationForGroup('no-such-group').id,'kitchen');
for(const p of menu2026)assert.ok(kitchenStations[stationForProduct(p).id],'station for '+p.id);
assert.equal(stationForProduct(menu2026.find(p=>p.group==='dim-sum')).nameZh,'点心部');

// Eligibility snapshot: what A/B persist at write time, immune to later edits.
const snap=eligibilitySnapshot({...live,updatedAt:123456789},productEligibility(live,{when:sat,qty:3}),sat);
assert.deepEqual({id:snap.productId,unit:snap.unitPriceFils,qty:snap.qty,total:snap.totalFils,ver:snap.priceVersion,at:snap.checkedAt},
 {id:WEEKEND_BUFFET_ID,unit:18800,qty:3,total:56400,ver:123456789,at:'2026-01-03 13:00'});
assert.equal(snap.unit,'person');
assert.equal(eligibilitySnapshot(null,null),null);

// Client brand module: same public facts, no invented links (evaluated with
// no T/E helpers, so it must fall back to Chinese without throwing).
globalThis.window={};
await import('../dist/client/brand.js');
const clientBrand=globalThis.window.HuPanBrand;
assert.deepEqual(clientBrand.profile.platforms.map(p=>p.id),['deliveroo','talabat','keeta']);
assert.ok(clientBrand.profile.platforms.find(p=>p.id==='keeta').url.includes('play.google.com'));
assert.match(clientBrand.visitHtml(),/免费停车 4 小时/);
assert.match(clientBrand.platformLinksHtml(),/Deliveroo/);
assert.ok(!JSON.stringify(clientBrand.profile).includes('careem'));

console.log('v77-catalog-brand-test PASS');
