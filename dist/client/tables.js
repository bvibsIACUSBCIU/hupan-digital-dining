import QRCode from './vendor/tables-qr.js';

const $=id=>document.getElementById(id);
const panel=$('panel'),fields=$('fields');
/* B-03：语言取统一机制 hpI18n（localStorage hpLang），跨页一致。 */
let english=window.hpI18n?.lang==='en',tables=[],canConfigure=false,busy=false,visible=[],submit,myRole='',selectedTable=null,lastOkAt=null;
let planFloor=1,planVisible=true;
const ZONE_NAMES={GF_HALL:['一楼大厅','GF Hall'],GF_JAPANESE_COUNTER:['一楼日料吧台','GF Japanese Counter'],GF_TERRACE:['一楼露台','GF Terrace'],FF_HALL:['二楼大厅','FF Hall'],FF_BAR_COUNTER:['二楼吧台','FF Bar Counter'],FF_PRIVATE_ROOM:['二楼包厢','Private Rooms'],FF_TERRACE:['二楼露台','FF Terrace']};
const TYPE_NAMES={hall:['大厅','Hall'],counter:['吧台','Counter'],terrace:['露台','Terrace'],private_room:['包厢','Private room']};
const t=(zh,en)=>english?en:zh;
const labels={
 create:['新增餐桌','Add table'],edit:['编辑餐桌','Edit table'],open:['开台','Open'],
 clear:['清台','Clear'],move:['换桌','Move'],merge:['并桌','Merge'],rotate:['轮换桌码','Rotate code'],
 disable:['停用桌码','Disable code'],enable:['启用新码','Enable new code'],
 history:['操作记录','History'],settings:['管理','Manage'],print:['打印桌码','Print codes'],
 manual:['代录','Manual order'],view:['看单','Orders']
};
const name=action=>t(...labels[action]);
function node(tag,text,cls){
 const el=document.createElement(tag);
 if(text!=null)el.textContent=text;
 if(cls)el.className=cls;
 return el
}
function button(action,fn,cls){
 const b=node('button',name(action),cls);
 b.type='button';b.onclick=fn;
 return b
}
function message(text,error=false){
 $('status').textContent=text;
 $('status').classList.toggle('danger',error)
}
function describe(code){
 switch(code){
  case 'staff_login_required':return t('请先登录员工账号。','Please sign in as staff.');
  case 'staff_permission_denied':return t('当前账号无此权限。','You do not have permission.');
  case 'table_exists':return t('桌号已存在。','Table already exists.');
  case 'table_conflict':return t('版本冲突：桌台状态已被同事更新（或仍有未完成订单）。已刷新最新桌态，请核对来源桌、目标桌与受影响订单后再操作，不要按旧画面重试。','Version conflict: a colleague updated this table (or orders are pending). Latest state reloaded — re-check source, destination and affected orders before retrying.');
  case 'invalid_request':case 'invalid_table':return t('请检查桌号、区域和座位数。','Check the table number, area and seats.');
  case 'deposit_not_allowed':return t('只有包厢桌可以设置订金。','Deposits can only be set for private-room tables.');
  case 'invalid_policy':return t('政策金额不正确，请检查低消与订金。','Check the minimum-spend and deposit amounts.');
  default:return t('操作未确认，请刷新核对后再试。','Could not confirm. Refresh and verify before retrying.');
 }
}
async function api(path='',body){
 const res=await fetch('/api/operations/tables'+path,body?{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
 }:{cache:'no-store'});
 const data=await res.json();
 if(!res.ok)throw Error(data.error);
 return data
}
/* v64 状态口径：待清台 = 本餐次已有订单且全部完结（pending=0 且 orders>0）；
   刚开台 0 单仍是用餐中，不再误标待清台（与空桌角标冲突的根因）。 */
const clearState=r=>!!r.diningId&&(r.orders||0)>0&&!r.pending;
function draw(){
 const area=$('area').value,state=$('state').value,q=$('query').value.trim().toLowerCase();
 visible=tables.filter(r=>(!area||r.area===area)&&r.id.toLowerCase().includes(q)&&
  (!state||(state==='disabled'?!r.enabled:state==='open'?!!r.diningId&&!clearState(r):state==='ready'?r.ready>0:state==='clear'?clearState(r):r.enabled&&!r.diningId)));
 /* v56 待上桌置顶，其次待清台，再用餐时长久的，空桌最后。 */
 const rank=r=>!r.enabled?4:r.ready>0?0:clearState(r)?1:r.diningId?2:3;
 visible.sort((a,b)=>rank(a)-rank(b)||(b.ready||0)-(a.ready||0)||(a.since||Infinity)-(b.since||Infinity));
 const open=visible.filter(r=>r.diningId).length;
 const readyTables=visible.filter(r=>r.ready>0).length;
 $('counts').textContent=t(`共 ${visible.length} 桌 · 用餐中 ${open}`+(readyTables?` · 待上桌 ${readyTables} 桌`:''),`${visible.length} tables · ${open} occupied`+(readyTables?` · ${readyTables} to serve`:''));
 $('print').disabled=!visible.some(r=>r.url);
 drawFilterChips();
 const stateLabelOf=r=>!r.enabled?t('桌码停用','Code disabled'):r.ready>0?t('待上桌 ','Serve ')+r.ready:clearState(r)?t('待清台','Clear table'):r.diningId?t('用餐中','Occupied'):t('空桌','Empty');
 const detailOf=r=>{
  const mins=r.since?Math.max(0,Math.round((Date.now()-r.since)/60000)):null;
  return r.area+' · '+t('座位 ','Seats ')+r.capacity+(r.diningId?' · '+t('本餐次 ','Sitting: ')+r.pending+t(' 单未完成',' pending')+(mins!=null?' · '+t('首单至今 ','Since first order ')+(mins>=60?Math.floor(mins/60)+t('小时','h '):'')+(mins%60)+t('分钟','m'):' · '+t('首单至今未知（暂无订单）','since first order unknown (no orders yet)'))+(r.amount?' · '+t('本餐次金额 ','Sitting total ')+'AED '+(r.amount/100).toFixed(2):''):'')
 };
 /* v76 B 标准桌位信息：楼层/区域/桌型/弹性容量/现行政策（有标准数据时才显示）。 */
 const canonOf=r=>{
  if(r.floor==null&&!r.zone&&!r.type)return '';
  const zone=r.zone?(ZONE_NAMES[r.zone]?t(...ZONE_NAMES[r.zone]):r.zone):'';
  const type=r.type?(TYPE_NAMES[r.type]?t(...TYPE_NAMES[r.type]):r.type):'';
  const cap=r.capacityMin&&r.capacityMin!==r.capacity?r.capacityMin+'–'+r.capacity:r.capacity;
  let s=[r.floor?r.floor+(english?'F':'楼'):'',zone,type,t('容量 ','Capacity ')+cap].filter(Boolean).join(' · ');
  if(r.policy)s+=' · '+t('低消 ','Min ')+'AED '+((r.policy.minimumFils??0)/100).toFixed(0)
   +(r.policy.depositFils?' · '+t('订金 ','Deposit ')+'AED '+(r.policy.depositFils/100).toFixed(0)+(r.policy.collectable?t('（可收）',' (collectable)'):t('（仅记录）',' (record only)'))+(r.policy.forfeiture==='non_refundable'?t(' · 订金支付后不可取消、不可退',' · Deposit is non-refundable once paid and cannot be cancelled back'):''):'')
   +' · '+t('政策 v','Policy v')+r.policy.version;
  return s
 };
 const fillActions=(r,actions)=>{
  const link=(label,href)=>{const a=node('a',label,'quick');a.href=href;return a};
  if(r.diningId){
   const clear=button('clear',()=>change('clear',r),'primary');
   clear.disabled=r.pending>0;
   if(r.pending>0)clear.title=t('仍有未完成订单，不能清台','Open orders remain; cannot clear yet');
   actions.append(link(t('上桌/看单','Serve / orders'),'/operations?order='+encodeURIComponent(r.id)),
    link(t('收款','Collect'),'/settlement'),
    button('move',()=>change('move',r)),button('merge',()=>change('merge',r)),clear)
  }else if(r.enabled)actions.append(button('open',()=>change('open',r),'primary'));
  if(r.enabled)actions.append(link(name('manual'),'/?staff=1&view=menu'));
  if(canConfigure)actions.append(button('settings',()=>settings(r)));
  return actions
 };
 const cards=visible.map(r=>{
  const card=node('article',null,'state-'+(!r.enabled?'disabled':r.ready>0?'ready':clearState(r)?'clear':r.diningId?'open':'empty')),top=node('div',null,'row'),actions=node('div',null,'row actions');
  top.append(node('h3',r.id),node('span',stateLabelOf(r),'badge'+(r.ready>0?' ready':r.diningId?' open':'')));
  card.append(top,node('p',detailOf(r)));
  card.dataset.tableId=r.id;card.setAttribute('aria-selected',String(selectedTable===r.id));
  if(selectedTable===r.id)card.classList.add('hp-flash');
  card.addEventListener('click',e=>{if(!e.target.closest('button,a')){selectedTable=r.id;draw()}});
  fillActions(r,actions);
  if(!canConfigure&&r.enabled)card.append(node('small',t('桌码打印/轮换需老板或店长授权','Table-code printing/rotation needs owner/manager')));
  if(actions.childElementCount)card.append(actions);
  return card
 });
 $('grid').replaceChildren(...cards);
 /* v65 常驻详情面板（参考图 04 右栏）：选中桌在此看状态/金额并直接操作，与卡片共用同一套动作。 */
 const detailPanel=$('tableDetail');
 if(detailPanel){
  const r=tables.find(x=>x.id===selectedTable);
  if(!r)detailPanel.hidden=true;
  else{
   detailPanel.hidden=false;
   const head=node('div',null,'row');
   head.append(node('h3',r.id),node('span',stateLabelOf(r),'badge'+(r.ready>0?' ready':r.diningId?' open':'')));
   const acts=node('div',null,'row actions');
   fillActions(r,acts);
   const canon=canonOf(r);
   detailPanel.replaceChildren(head,node('p',detailOf(r)),...(canon?[node('p',canon)]:[]),acts);
  }
 }
 if(!cards.length){const guide=node('div',null,'hp-state');guide.dataset.kind='empty';
  guide.append(node('p',tables.length?t('没有匹配的餐桌，换个区域/状态或清空桌号搜索试试。','No matching tables. Try another area/status or clear the search.'):t('暂无餐桌。店长/老板点「新增餐桌」建桌后，服务员即可开台、代录。','No tables yet. A manager/owner adds tables, then staff can open and order.')));
  if(tables.length){const clear=node('button',t('清空筛选','Clear filters'));clear.type='button';
   clear.onclick=()=>{$('area').value=$('state').value=$('query').value='';draw()};guide.append(clear)}
  $('grid').append(guide)}
}
/* v91 平面图优先（Beta 2026-12-31 按真实座位图重设计）：默认平面图视图，
   列表退为次级入口。布局按座位图真实相对位置（坐标在服务端标准数据集）：
   一楼日料吧台北、开放式厨房西、大厅居中、露台环绕东与南、入口南侧中部；
   二楼包间西、酒吧吧台北、大厅居中、T59 长桌厅南、露台环绕东与南。
   桌形按桌型/容量近似图上形状；用餐中直显开桌时长与本餐次金额/单量。 */
/* v92：一楼补哈利法塔景观方向地标（v91 只加了二楼）；入口箭头按设计图改 ↑
   （指向室内）；二楼景观地标从 (93,96) 移到 (78,97.5)——原位置左半被 T73
   圆桌芯片盖住、右半贴画布边，移到南侧空区后完整可见。 */
const PLAN_LANDMARKS={
 1:[{x:37,y:3.5,text:['日料吧台','Sushi counter']},
    {x:4.5,y:34,text:['开放式厨房','Open kitchen'],vertical:true},
    {x:40,y:95.5,text:['入口 Entrance ↑','Entrance ↑']},
    {x:88,y:96,text:['哈利法塔景观方向 ↓','Burj Khalifa view ↓']}],
 2:[{x:45,y:4.5,text:['酒吧吧台','Bar counter']},
    {x:78,y:97.5,text:['哈利法塔景观方向 ↓','Burj Khalifa view ↓']}]
};
const planShapeOf=r=>r.type==='counter'?'counter':(r.id==='T59'||r.id==='T27')?'long':
 r.type==='private_room'?'room':(r.capacity>=6&&(r.type==='hall'||r.type==='terrace'))?'round':'square';
function drawPlan(){
 const wrap=$('planWrap');if(!wrap||!planVisible)return;
 const tabs=$('floorTabs');
 tabs.replaceChildren(...[1,2].map(f=>{
  const b=node('button',f+(english?'F':'楼'),'hp-chip');
  b.type='button';b.setAttribute('aria-pressed',String(planFloor===f));
  b.onclick=()=>{planFloor=f;drawPlan()};
  return b
 }));
 const canvas=$('planCanvas');canvas.replaceChildren();
 const stateOf=r=>!r.enabled?'disabled':r.ready>0?'ready':clearState(r)?'clear':r.diningId?'open':'empty';
 for(const mark of PLAN_LANDMARKS[planFloor]||[]){
  const el=node('div',null,'plan-landmark'+(mark.vertical?' vertical':''));
  el.style.left=mark.x+'%';el.style.top=mark.y+'%';
  el.append(node('span',t(...mark.text)));
  canvas.append(el);
 }
 const placed=tables.filter(r=>r.floor===planFloor&&r.posX!=null&&r.posY!=null);
 const zones=new Map();
 for(const r of placed){if(!zones.has(r.zone))zones.set(r.zone,[]);zones.get(r.zone).push(r)}
 for(const [zone,members] of zones){
  /* 露台环绕东、南两边，包围盒会盖住大厅——不画区域框，只靠桌位与地标示意。 */
  if(zone==='GF_TERRACE'||zone==='FF_TERRACE')continue;
  const xs=members.map(r=>r.posX),ys=members.map(r=>r.posY);
  const block=node('div',null,'plan-zone');
  /* v92：横向内边距 8→5——二楼包厢点云右界 28 与大厅点云左界 39 间隔仅 11，
     两侧各 8 时两框交叠（33..36 段）；改 5 后包厢框右界 33、大厅框左界 34，
     脱开 1 个百分点；纵向仍 7（吧台/大厅纵向间隔足够且框标签不与芯片相撞）。 */
  block.style.left=Math.max(0,Math.min(...xs)-5)+'%';block.style.top=Math.max(0,Math.min(...ys)-7)+'%';
  block.style.width=Math.min(100,Math.max(...xs)+5)-Math.max(0,Math.min(...xs)-5)+'%';
  block.style.height=Math.min(100,Math.max(...ys)+7)-Math.max(0,Math.min(...ys)-7)+'%';
  block.append(node('span',zone?(ZONE_NAMES[zone]?t(...ZONE_NAMES[zone]):zone):''));
  canvas.append(block);
 }
 for(const r of placed){
  const chip=node('button',null,'plan-table state-'+stateOf(r)+' shape-'+planShapeOf(r)+(r.type?' type-'+r.type:''));
  chip.style.left=r.posX+'%';chip.style.top=r.posY+'%';
  chip.setAttribute('aria-selected',String(selectedTable===r.id));
  chip.append(node('span',r.id),node('small',(r.capacityMin&&r.capacityMin!==r.capacity?r.capacityMin+'–':'')+r.capacity+t(' 位','')));
  if(r.diningId){
   const meta=[];
   if(r.since){const mins=Math.max(0,Math.round((Date.now()-r.since)/60000));
    meta.push(mins>=60?Math.floor(mins/60)+'h'+String(mins%60).padStart(2,'0')+'m':mins+'m')}
   if(r.amount)meta.push('AED '+(r.amount/100).toFixed(0));
   else if(r.orders)meta.push(r.orders+t(' 单',' orders'));
   if(meta.length)chip.append(node('small',meta.join(' · '),'plan-meta'));
  }
  chip.onclick=()=>{selectedTable=r.id;draw();drawPlan()};
  canvas.append(chip);
 }
 const unplaced=tables.filter(r=>r.floor===planFloor&&(r.posX==null||r.posY==null));
 $('planUnplaced').textContent=unplaced.length?t('未定位桌位（旧数据，导入座位图后补齐）：','Unplaced tables (legacy data): ')+unplaced.map(r=>r.id).join('、'):'';
}
/* v91 视图切换：平面图（默认）/ 列表（次级）共用同一选中态与详情面板。 */
function setView(plan){
 planVisible=plan;
 $('planWrap').hidden=!plan;
 $('grid').hidden=plan;
 $('planToggle').textContent=plan?t('收起平面图','Hide floor plan'):t('平面图','Floor plan');
 $('viewPlan').setAttribute('aria-pressed',String(plan));
 $('viewList').setAttribute('aria-pressed',String(!plan));
 if(plan)drawPlan();
}
$('planToggle').onclick=()=>setView(!planVisible);
$('viewPlan').onclick=()=>setView(true);
$('viewList').onclick=()=>setView(false);

/* v64 筛选改区域 tabs + 状态 chips（参考图结构）；原生 select 保留为状态载体，chips 与其双向同步。 */
function drawFilterChips(){
 const tabs=$('areaTabs'),chips=$('stateChips');
 if(tabs){
  const areas=['',...new Set(tables.map(r=>r.area))],cur=$('area').value;
  tabs.replaceChildren(...areas.map(a=>{
   const b=node('button',a||t('全部区域','All areas'),'hp-chip');
   b.type='button';b.setAttribute('aria-pressed',String(cur===a));
   b.onclick=()=>{$('area').value=a;draw()};
   return b
  }));
 }
 if(chips){
  const defs=[['',t('全部','All')],['empty',t('空桌','Empty')],['open',t('用餐中','Occupied')],['ready',t('待上桌','To serve')],['clear',t('待清台','To clear')],['disabled',t('桌码停用','Disabled')]];
  const count=v=>tables.filter(r=>v===''?true:v==='disabled'?!r.enabled:v==='open'?!!r.diningId&&!clearState(r):v==='ready'?r.ready>0:v==='clear'?clearState(r):r.enabled&&!r.diningId).length;
  const cur=$('state').value;
  chips.replaceChildren(...defs.map(([v,label])=>{
   const b=node('button',label+' '+count(v),'hp-chip');
   b.type='button';b.setAttribute('aria-pressed',String(cur===v));
   b.onclick=()=>{$('state').value=v;draw()};
   return b
  }));
 }
}
function applyTables(data){
 tables=data.tables.sort((a,b)=>a.area.localeCompare(b.area)||a.id.localeCompare(b.id,undefined,{numeric:true}));
 canConfigure=data.canConfigure;
 const previous=$('area').value;
 $('area').replaceChildren(new Option(t('全部区域','All areas'),''),...[...new Set(tables.map(r=>r.area))].map(a=>new Option(a,a)));
 if(tables.some(r=>r.area===previous))$('area').value=previous;
 $('board').hidden=false;
 $('login').hidden=true;
 $('create').hidden=$('print').hidden=!canConfigure;
 $('import').hidden=!canConfigure;
 drawDualTables();draw();drawPlan();
}
async function refresh(note='',opts={}){
 if(busy||panel.open)return;
 busy=true;
 $('refresh').disabled=true;
 $('board').inert=true;
 /* v83：首屏外壳与筛选静态先行、网格由 HTML 内置 spinner 承接；SWR 先用 60 秒
    缓存秒开再以服务端结果替换；已有快照时刷新只挂状态行小转圈（自动刷新 quiet
    不挂），不再整页 hidden 闪空、不再文字占位。 */
 if(!tables.length){
  const cached=window.hpCache?.get('tables');
  if(cached)applyTables(cached);
 }else if(!opts.quiet)window.hpSpin?.show($('status'),{inline:true});
 try{
  const data=await api();
  window.hpCache?.set('tables',data);
  applyTables(data);
  lastOkAt=Date.now();
  const clock=new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Dubai'});
  message(note||t('迪拜时间 '+clock+' 更新','Updated '+clock+' Dubai time'))
 }catch(err){
  if(tables.length&&!['staff_login_required','staff_permission_denied'].includes(err.message)){
   /* 刷新失败保留快照并标时间，写操作前服务端 version 仍会复核。 */
   const when=lastOkAt?new Date(lastOkAt).toLocaleTimeString('en-GB',{timeZone:'Asia/Dubai'}):'—';
   message(t('刷新失败，显示上次快照（迪拜 '+when+'）。'+describe(err.message),'Refresh failed; showing snapshot ('+when+' Dubai). '+describe(err.message)),true);
  }else if(['staff_login_required','staff_permission_denied'].includes(err.message)){
   tables=[];visible=[];canConfigure=false;
   $('grid').replaceChildren();
   $('board').hidden=$('create').hidden=$('print').hidden=true;
   $('login').hidden=false;
   message(describe(err.message),true)
  }else{
   /* v83：无快照的首拉失败也不整页藏起——外壳保留，网格区落错误说明。 */
   tables=[];visible=[];canConfigure=false;
   $('grid').replaceChildren(node('p',describe(err.message),'empty'));
   message(describe(err.message),true)
  }
 }finally{
  busy=false;$('board').inert=false;$('refresh').disabled=false;
  window.hpSpin?.hide($('status'))
 }
}
function dialog(action,r){
 panel.classList.toggle('preview',action==='print');
 $('title').textContent=(r?r.id+' · ':'')+name(action);
 fields.replaceChildren();
 $('error').textContent='';
 $('confirm').textContent=t('确认','Confirm');
 $('confirm').hidden=false;
 submit=null;
 if(!panel.open){const releaseLayer=window.hpShell?.pushLayer(()=>panel.close());
  panel.addEventListener('close',()=>releaseLayer?.(),{once:true});panel.showModal()}
 panel.scrollTop=0
}
function input(label,el){
 const wrap=node('label',label);
 el.required=true;wrap.append(el);fields.append(wrap);
 return el
}
function settings(r){
 dialog('settings',r);
 $('confirm').hidden=true;
 if(r.url)fields.append(button('print',()=>preview([r]),'primary'));
 for(const action of ['edit',...(r.enabled?['rotate','disable']:['enable'])]){
  fields.append(button(action,()=>change(action,r),action==='disable'?'danger':''))
 }
 fields.append(button('history',()=>historyFor(r)));
 if(canConfigure)policyForm(r)
}
/* v76 B 低消/订金政策：每次保存生成新版本，启用后才对新确认的预约生效；
   订金只记录规则，系统不自动扣款。没收口径 v78 定版（Beta 2026-12-31）：
   可收订金一经支付不可取消、顾客违约不退（non_refundable）。 */
function policyForm(r){
 const filsInput=(label,value,disabled)=>{
  const el=node('input');Object.assign(el,{type:'number',min:0,step:'0.01',value:value??''});
  el.disabled=!!disabled;
  const wrap=node('label',label);wrap.append(el);fields.append(wrap);return el
 };
 fields.append(node('p',t('低消 / 订金政策（保存为新版本）','Minimum / deposit policy (saved as a new version)')));
 const min=filsInput(t('低消（AED）','Minimum spend (AED)'),r.policy?r.policy.minimumFils/100:null);
 const dep=filsInput(t('订金（AED，仅包厢）','Deposit (AED, private rooms only)'),r.policy?r.policy.depositFils/100:null,r.type!=='private_room');
 const collectWrap=node('label',t('允许员工线下收取订金','Staff may collect the deposit in person'));
 const collect=node('input');collect.type='checkbox';collect.checked=!!r.policy?.collectable;collectWrap.prepend(collect);fields.append(collectWrap);
 /* v78 定版：订金没收口径。默认 non_refundable（支付后不可取消、不可退）。 */
 const forfeitWrap=node('label',t('订金取消/没收口径','Deposit cancellation / forfeiture rule'));
 const forfeit=node('select');
 forfeit.add(new Option(t('支付后不可取消、不可退','Non-refundable once paid'),'non_refundable'));
 forfeit.add(new Option(t('临时取消不退（界限另定）','Non-refundable on late cancellation'),'non_refundable_late_cancel'));
 forfeit.add(new Option(t('可退','Refundable'),'refundable'));
 forfeit.add(new Option(t('未定','Not decided'),'undefined'));
 forfeit.value=r.policy?.forfeiture||'non_refundable';
 forfeitWrap.append(forfeit);fields.append(forfeitWrap);
 fields.append(node('p',t('定版规则：订金一经支付不可取消，顾客取消或未到店一律不退。收取前请向顾客说明。','Final rule: once paid, a deposit cannot be cancelled back; guest cancellation or no-show forfeits it in full. Explain this to the guest before collecting.')));
 const actWrap=node('label',t('保存后立即启用（新确认预约按此政策）','Activate now (applies to newly confirmed bookings)'));
 const act=node('input');act.type='checkbox';act.checked=true;actWrap.prepend(act);fields.append(actWrap);
 const save=node('button',t('保存政策','Save policy'),'primary');save.type='button';
 save.onclick=async()=>{
  if(busy)return;busy=true;save.disabled=true;
  try{
   const toFils=el=>el.value===''?null:Math.round(Number(el.value)*100);
   await api('/policy',{tableId:r.id,minimumFils:toFils(min),depositFils:toFils(dep),
    collectable:collect.checked,forfeiture:forfeit.value,activate:act.checked});
   panel.close();await refresh(r.id+' · '+t('政策已保存','Policy saved'));
  }catch(err){$('error').textContent=describe(err.message)}
  finally{busy=false;save.disabled=false}
 };
 fields.append(save);
}
async function historyFor(r){
 dialog('history',r);
 $('confirm').hidden=true;
 const log=node('div');log.innerHTML=window.hpSpin?.html||'';
 fields.append(log);
 try{
  const {events}=await api('/history?id='+encodeURIComponent(r.id));
  log.textContent=t('最近 50 条 · 迪拜时间','Latest 50 · Dubai time');
  for(const event of events){
   const date=new Date(event.createdAt).toLocaleString('en-GB',{timeZone:'Asia/Dubai'});
   const info=node('div',null,'record');
   info.append(node('p',name(event.action)+' · '+event.id+(event.toId?' → '+event.toId:'')),
    node('small',date+' · '+t('员工 ','Staff ')+event.actor));
   log.append(info)
  }
 }catch(err){log.textContent=describe(err.message)}
}
function change(action,r){
 if(busy)return;
 dialog(action,r);
 const data=r?{id:r.id,version:r.version}:{};
 let id,area,capacity,dest,targets;
 if(action==='edit'||action==='create'){
  if(!r){
   id=input(t('桌号 · 字母、数字、空格、横线或下划线','Table · letters, numbers, spaces, - or _'),node('input'));
   id.maxLength=24;id.pattern='[\\p{L}\\p{N}][\\p{L}\\p{N} _\\-]*'
  }
  area=input(t('区域','Area'),node('input'));area.maxLength=40;area.value=r?.area||'';
  capacity=input(t('座位数','Seats'),node('input'));
  Object.assign(capacity,{type:'number',min:1,max:30,value:r?.capacity||4})
 }else if(action==='move'||action==='merge'){
  targets=tables.filter(other=>other.id!==r.id&&other.enabled&&!!other.diningId===(action==='merge'));
  if(!targets.length){
   fields.append(node('p',action==='move'?t('没有可用空桌。','No available tables.'):t('没有其他已开台餐桌。','No other open tables.')));
   $('confirm').hidden=true;return
  }
  fields.append(node('p',t('来源桌：','Source: ')+r.id+' · '+r.area+' · '+t('座位 ','Seats ')+r.capacity
   +' · '+t('受影响：本餐次 ','Affected: this sitting ')+r.pending+t(' 单未完成',' pending')
   +(r.amount?' · AED '+(r.amount/100).toFixed(2):'')));
  dest=input(t('目标桌','Destination'),node('select'));
  dest.add(new Option(t('选择桌号','Choose a table'),''));
  targets.forEach(other=>dest.add(new Option(other.id+' · '+other.area+' · '+t('座位 ','Seats ')+other.capacity
   +(action==='merge'?' · '+t('目标本餐次 ','target sitting ')+other.pending+t(' 单未完成',' pending')+(other.amount?' · AED '+(other.amount/100).toFixed(2):''):''),other.id)));
  const destNote=node('p',t('先选目标桌核对受影响订单；提交时服务端按 version 复核，冲突会提示刷新。','Pick a destination to review affected orders; the server re-checks version on submit.'));
  fields.append(destNote);
  dest.onchange=()=>{const to=targets.find(o=>o.id===dest.value);
   destNote.textContent=to?t('将把来源桌 '+r.id+' 本餐次全部订单'+(action==='merge'?'并入目标桌 ':'转到目标桌 ')+to.id
    +(action==='merge'?'，两桌订单统一结账，原桌腾空。':'，原桌腾空。')+'请提醒顾客扫目标桌桌码。',
    'All orders of this sitting move from '+r.id+' to '+to.id+'. Ask guests to scan the destination code.')
    :destNote.textContent};
  fields.append(node('p',action==='merge'?t('并桌：本桌本轮所有订单将合并到目标桌统一结账，金额汇总到目标桌；原桌随即腾空。合并后请提醒顾客扫目标桌桌码继续点餐。','Merge: all orders from this sitting will be combined onto the destination table for one bill, with amounts totalled there; this table becomes free. Ask guests to scan the destination code to keep ordering.'):t('换桌：本轮所有订单将转到目标桌，原桌腾空。请提醒顾客重新扫码。','Move: all batches from this sitting will move to the destination table. The source table will be free. Ask guests to scan the destination code.')))
 }else{
  const hints={
   open:['确认客人已落座？开台后可扫码下单。座位是桌台容量，系统无就餐人数字段，开台不强制填人数。','Are guests seated? Opening allows ordering. Seats are table capacity; no guest-count field exists, so none is required.'],
   clear:['确认本餐次结束且无未完成订单？清台后旧购物车不能再提交。收款与清台分开确认。','End this sitting with no open orders? Existing carts can no longer be submitted. Payment and clearing are confirmed separately.'],
   rotate:['旧码立即失效。本轮用餐保留，请更换纸质桌码并请顾客重新扫码。','The old code will expire. Replace the printed code and ask guests to rescan. This sitting stays open if active.'],
   disable:['立即停用旧码，保留本轮订单。重新启用时需打印新码。','Disable ordering by this code and retain orders. Reprint when enabled again.'],
   enable:['启用后请打印并摆放新桌码。','Print and display the new code after enabling.']
  };
  fields.append(node('p',t(...hints[action])))
 }
 submit=async()=>{
  if(id)data.id=id.value.trim();
  if(area)Object.assign(data,{area:area.value.trim(),capacity:capacity.valueAsNumber});
  if(dest){
   const to=targets.find(o=>o.id===dest.value);
   Object.assign(data,{toId:to.id,toVersion:to.version})
  }
  await api('/'+action,data);
  if(id){$('area').value=$('state').value=$('query').value=''}
  return data.id+(data.toId?' → '+data.toId:'')+' · '+name(action)+t('成功',' completed')
 }
}

// Vector modules and a four-module quiet zone keep printed codes sharp.
function slip(r){
 const qr=new QRCode(0,3); // automatic version, error correction Q
 qr.addData(r.tgUrl||r.url);qr.make();
 const n=qr.getModuleCount(),ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox',`-4 -4 ${n+8} ${n+8}`);
 svg.setAttribute('shape-rendering','crispEdges');
 let d='';
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))d+=`M${x} ${y}h1v1h-1z`;
 path.setAttribute('d',d);svg.append(path);
 const card=node('div',null,'slip');
 card.append(node('b','HU PAN　湖畔'),node('span',r.area),node('strong',r.id),svg,node('span',r.tgUrl?'扫码进 Telegram 小程序点菜 · Scan to order in Telegram':'扫码点菜 · Scan to order'));
 return card
}
function preview(rows){
 const selected=rows.filter(r=>r.url);
 if(!selected.length)return;
 dialog('print');
 const viaTelegram=selected.some(r=>r.tgUrl);
 fields.append(node('p',t('共 '+selected.length+' 张。'+(viaTelegram?'扫码进 Telegram 小程序点餐，网页链接仍可用。':'')+'印刷前请核准桌号和正式域名，并先试扫。','Printing '+selected.length+' codes.'+(viaTelegram?' Scanning opens the Telegram Mini App; the web link still works.':'')+' Verify table numbers and the final domain, and test a scan first.')),
  node('small',(selected[0].tgUrl||selected[0].url)+' · '+new URL(selected[0].url).origin));
 const slips=selected.map(slip);
 const list=node('div');
 list.append(...slips);
 fields.append(list);
 $('confirm').textContent=t('打印','Print');
 submit=async()=>{
  const latest=await api();
  if(selected.some(r=>!latest.tables.some(o=>o.id===r.id&&o.url===r.url&&o.tgUrl===r.tgUrl&&o.area===r.area)))throw Error('table_conflict');
  panel.close();
  $('paper').replaceChildren(...slips);
  document.body.classList.add('printing');
  window.print();
 }
}
window.addEventListener('afterprint',()=>{
 document.body.classList.remove('printing');
 $('paper').replaceChildren()
});
$('form').onsubmit=async ev=>{
 ev.preventDefault();
 if(busy||!submit)return;
 busy=true;
 $('confirm').disabled=$('close').disabled=true;
 let note;
 try{
  note=await submit();
  panel.close()
 }catch(err){
  if(['table_exists','invalid_request','invalid_table'].includes(err.message))$('error').textContent=describe(err.message);
  else{panel.close();note=describe(err.message)}
 }finally{
  busy=false;
  $('confirm').disabled=$('close').disabled=false;
  if(!panel.open)await refresh(note)
 }
};
panel.oncancel=ev=>{if(busy)ev.preventDefault()};
$('close').onclick=()=>panel.close();
$('create').onclick=()=>change('create');
$('print').onclick=()=>preview(visible);
$('refresh').onclick=()=>refresh();
/* v76 B 座位导入：先 dry-run 预览分类计数，店长/老板确认后才执行写入。 */
const importPanel=$('importPanel');
$('import').onclick=()=>{
 $('importResult').textContent='';
 $('importApply').disabled=true;
 if(!importPanel.open){const releaseLayer=window.hpShell?.pushLayer(()=>importPanel.close());
  importPanel.addEventListener('close',()=>releaseLayer?.(),{once:true});importPanel.showModal()}
};
$('importClose').onclick=()=>importPanel.close();
const importSummary=(x)=>{
 const c=x.counts;
 return t(`新增 ${c.create} · 更新 ${c.update} · 重复 ${c.duplicate} · 跳过 ${c.skip} · 冲突 ${c.conflict}`,
  `Create ${c.create} · Update ${c.update} · Duplicate ${c.duplicate} · Skip ${c.skip} · Conflict ${c.conflict}`)
  +(c.conflict?' · '+x.rows.filter(r=>r.action==='conflict').map(r=>r.id+'('+(r.reason||'')+')').join('、'):'')
};
$('importPreview').onclick=async()=>{
 $('importResult').textContent=t('预览中…','Previewing…');
 try{const x=await api('/import',{canonical:true,dryRun:true});
  $('importResult').textContent=t('预览（未写入）：','Preview (nothing written): ')+importSummary(x);
  $('importApply').disabled=false;
 }catch(err){$('importResult').textContent=describe(err.message)}
};
$('importApply').onclick=async()=>{
 $('importResult').textContent=t('导入中…','Importing…');
 try{const x=await api('/import',{canonical:true,dryRun:false});
  $('importResult').textContent=t('已导入：','Imported: ')+importSummary(x);
  $('importApply').disabled=true;
  await refresh(t('座位图已更新','Seating updated'));
 }catch(err){$('importResult').textContent=describe(err.message)}
};
for(const id of ['query','state','area'])$(id).oninput=draw;
/* B-03：切换走 hpI18n.set（持久化 + 广播）；静态文案由 hpI18n.apply 按 [data-zh][data-en]
   交换，动态部分 refresh 原地重渲染，区域/状态/搜索筛选不丢。 */
function applyLang(){
 document.documentElement.lang=english?'en':'zh-CN';
 $('lang').textContent=english?'中文':'EN';
 refresh()
}
$('lang').onclick=()=>{
 if(busy)return;
 const next=english?'zh':'en';
 if(window.hpI18n)window.hpI18n.set(next);else{english=next==='en';applyLang()}
};
window.addEventListener('hp-lang-change',e=>{english=e.detail.lang==='en';applyLang()});
$('lang').textContent=english?'中文':'EN';
/* v58 兼岗双模式：桌台模式手动切回收银台，保留筛选上下文；刷新不强切。 */
function saveTablesContext(){
 try{sessionStorage.setItem('hpTablesCtx',JSON.stringify({area:$('area').value,state:$('state').value,query:$('query').value,selectedTable}))}catch{}
}
function drawDualTables(){
 let bar=document.getElementById('hpDualMode');
 if(myRole!=='cashier_waiter'){bar?.remove();return}
 if(!bar){bar=node('nav',null,'hp-mode-switch');bar.id='hpDualMode';
  bar.setAttribute('aria-label',t('兼岗双模式','Dual mode'));
  document.querySelector('main').prepend(bar)}
 bar.replaceChildren();
 const a=node('a',t('收银台模式','Cashier mode'));a.href='/operations';a.onclick=()=>saveTablesContext();
 const cur=node('span',t('桌台模式','Tables mode'));cur.setAttribute('aria-current','true');
 bar.append(a,cur,node('span',t('切换保留本页筛选','Switching keeps filters here'),'hp-scope'));
}
window.hpAuth.verify().then(res=>res.ok?res.body:null).then(x=>{
 myRole=x?.staff?.role||'';
 if(myRole==='cashier_waiter'){try{const ctx=JSON.parse(sessionStorage.getItem('hpTablesCtx')||'null');
  if(ctx){$('state').value=ctx.state||'';$('query').value=ctx.query||'';selectedTable=ctx.selectedTable||null;
   if(ctx.area&&tables.some(r=>r.area===ctx.area))$('area').value=ctx.area;draw()}}catch{}}
 drawDualTables();
}).catch(()=>{});
for(const id of ['query','state','area'])$(id).addEventListener('change',saveTablesContext);
if(window.top===window){
 setView(true);
 refresh();
 setInterval(()=>{if(!document.hidden&&!$('board').hidden&&!document.activeElement?.matches('input,select,button'))refresh('',{quiet:true})},15000)
}else message(t('请单独打开员工页面。','Open the staff page in its own tab.'),true);
