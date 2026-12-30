'use strict';
const $=id=>document.getElementById(id);
/* v70 单语渲染：语言取统一机制 hpI18n（localStorage hpLang），切换不丢当前列表状态。 */
let lang=window.hpI18n?.lang||'zh';
const L=(zh,en)=>lang==='en'?en:zh;
const pair=v=>Array.isArray(v)?v[lang==='en'?1:0]:v;
const states={submitted:['待确认','Pending'],reviewed:['已确认','Confirmed'],completed:['已完成','Completed'],
  rejected:['已婉拒','Declined'],cancelled:['已取消','Cancelled']};
const actions={reviewed:['确认订位','Confirm'],completed:['完成','Complete'],rejected:['婉拒','Decline'],cancelled:['取消预约','Cancel'],cancel_approve:['同意取消','Approve cancellation'],cancel_reject:['拒绝取消','Decline cancellation']};
const messages={
  staff_login_required:['请先登录员工账号','Sign in as staff'],
  staff_permission_denied:['当前账号无权操作','Permission denied'],
  invalid_reservation:['请检查联系方式、人数和金额','Check contact details, guests and amounts'],
  reservation_window:['请选明天起的七天内','Select one of the next seven days'],
  slot_unavailable:['时段或桌位不可用，请核对营业时间、桌位并刷新','Check hours and table availability, then refresh'],
  active_booking_conflict:['已确认的预约或其他修改与本次调整冲突','Check confirmed bookings and refresh'],
  invalid_hours:['请检查营业时间，避免与相邻营业日重叠','Check service times and adjacent days'],
  invalid_transition:['预约状态已改变，请刷新','Status changed. Refresh the list.'],
  conflict:['记录已改变，请刷新','Record changed. Refresh the list.'],
  invalid_request:['请检查填写内容','Check your entries'],
  invalid_date:['日期无效','Invalid date']
};
const mode=x=>x==='live'?L('正式','Live'):L('试运营','Trial');
const money=n=>n==null?'':(n/100).toFixed(2);
const fils=s=>s===''?null:Math.round(Number(s)*100);
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const error=e=>pair(messages[e.message])||L('操作结果未确认，请刷新核对','Refresh to verify the result');
const form=id=>$(id).querySelector('form');
const manual=form('manual'), review=form('review'), hours=form('hours');
let data, version=0, key, selection, saving=false, resFilter='';
function node(tag,text,cls){
  const el=document.createElement(tag);
  el.textContent=text;
  if(cls) el.className=cls;
  return el;
}
function button(label,fn,cls='light'){
  const el=node('button',label,cls);
  el.type='button';
  el.onclick=fn;
  return el;
}
function option(select,value){
  return Array.from(select.options).find(o=>o.value===value)?.textContent||value;
}
async function api(suffix,body){
  const res=await fetch('/api/operations/schedule'+suffix,body?{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
  }:{cache:'no-store'});
  if(res.status===401||res.status===403){
    $('board').hidden=$('new').hidden=true;
    $('list').replaceChildren();
    $('login').hidden=false;
    for(const d of document.querySelectorAll('dialog[open]')) d.close();
  }
  const x=await res.json();
  if(!res.ok) throw Error(x.error);
  return x;
}

function card(r){
  const el=node('article','','panel'), title=node('div','','row');
  title.append(node('strong',r.time),node('b',r.contact_name+' · '+r.guests+L(' 位',' guests')),
    node('span',pair(states[r.status]),'tag '+r.status));
  el.append(title,node('small',mode(r.mode)+' · '+r.id));
  const table=data.tables.find(t=>t.id===r.table_id);
  if(r.table_id) el.append(node('p',L('桌位 ','Table ')+r.table_id+'  '+(table?.area||'')));
  if(r.pref_table_id||r.pref_zone) el.append(node('p',L('偏好 ','Prefers ')
    +[r.pref_table_id,r.pref_zone].filter(Boolean).join(' · '),'note'));
  if(r.expand_status==='pending') el.append(node('p',L('⚠ 已申请扩容（人数超过单桌容量），等待老板/店长审批','⚠ Expansion requested; awaiting owner/manager'),'warn'));
  if(r.expand_status==='approved') el.append(node('p',L('扩容已批准','Expansion approved'),'note'));
  if(r.expand_status==='rejected') el.append(node('p',L('扩容未批准','Expansion declined'),'note'));
  if(r.policy_id) el.append(node('p',L('已套用桌位政策 v','Seating policy applied v')+r.policy_version,'note'));
  el.append(node('p',r.phone+'  ·  '+option(manual.elements.occasion,r.occasion)+'  ·  '+option(manual.elements.source,r.source)
    +(r.entered_by?'  ·  '+L('经办 ','Staff ')+r.entered_by:'')));
  const tgUser=String(r.telegram_username||'').replace(/^@+/,'');
  if(tgUser||r.telegram_name){
    const tgLine=node('p','Telegram · ');
    if(tgUser){
      const link=node('a','@'+tgUser);
      link.href='https://t.me/'+encodeURIComponent(tgUser);
      link.target='_blank';link.rel='noopener';
      tgLine.append(link);
    }else tgLine.append(document.createTextNode(r.telegram_name));
    if(r.tg_user_id)tgLine.append(document.createTextNode('  ·  ID '+r.tg_user_id));
    el.append(tgLine);
  }
  if(r.guest_notice==='failed'||r.guest_notice==='pending')
    el.append(node('p',L('通知未确认，请电话联系','Please follow up by phone'),'warn'));
  if(r.notes) el.append(node('p',r.notes,'note'));
  if(r.preorder.length) el.append(node('p',L('预选 ','Preferences ')+r.preorder.map(
    p=>(p.nameZh||p.name)+' / '+p.name+' × '+p.qty+(p.note?' ('+p.note+')':'')).join(' · ')));
  const amounts=[[L('预算','Budget'),r.budget_fils],[L('低消','Minimum'),r.minimum_fils],[L('订金','Deposit'),r.deposit_fils]]
    .filter(([,n])=>n!=null).map(([label,n])=>label+' AED '+money(n));
  if(amounts.length) el.append(node('p',amounts.join(' · ')));
  if(r.deposit_fils>0&&r.policy_forfeiture==='non_refundable')
    el.append(node('p',L('订金口径：支付后不可取消、不可退（顾客违约不退）','Deposit rule: non-refundable once paid; guest cancellation/no-show forfeits it')));
  if(r.staff_note) el.append(node('p',L('留言 ','Note ')+r.staff_note));
  const row=node('div','','row');
  if(r.cancel_requested_at) el.append(node('p',L('⚠ 顾客已申请取消，流程冻结','⚠ Cancellation requested'),'warn'));
  const allowed=r.cancel_requested_at?(['owner','manager'].includes(data.role)?['cancel_approve','cancel_reject']:[])
    :r.status==='submitted'?['reviewed','rejected','cancelled']:r.status==='reviewed'?['completed','cancelled']:[];
  if(r.status==='submitted'&&!r.cancel_requested_at)
    el.append(node('p','未确认：可直接取消，不占桌。','note'));
  if(r.status==='reviewed'&&!r.cancel_requested_at)
    el.append(node('p','已确认占桌：顾客取消须申请审批；员工取消请先联系顾客并留言说明。','note'));
  if(r.cancel_requested_at&&!['owner','manager'].includes(data.role))
    el.append(node('p','下一步：等待老板/店长审批取消申请，期间不要分配或完成。','warn'));
  for(const action of allowed)
    row.append(button(pair(actions[action]),()=>openReview(r,action),action===allowed[0]?'primary':'light'));
  if(allowed.length) el.append(row);
  return el;
}

function render(){
  $('board').hidden=$('new').hidden=false;
  $('login').hidden=true;
  const prefSel=manual.elements.pref_table_id;
  if(prefSel){
    const cur=prefSel.value;
    prefSel.replaceChildren(new Option(L('不限','No preference'),''));
    for(const t of data.tables)
      prefSel.add(new Option(t.id+' · '+t.area+' · '+t.capacity+L(' 位',' seats'),t.id));
    if([...prefSel.options].some(o=>o.value===cur)) prefSel.value=cur;
  }
  $('date').value=data.date;
  $('mode').textContent=mode(data.mode);
  $('pending').replaceChildren(node('small',L('待确认','Pending')));
  if(!data.pending.length) $('pending').append(node('small',L('暂无待确认预约','No pending requests')));
  for(const d of data.pending) $('pending').append(button(d.date.slice(5)+'  ·  '+d.count,()=>load(d.date),'chip'));
  const rows=[...data.reservations]
    .filter(r=>!resFilter||(resFilter==='cancel'?!!r.cancel_requested_at
      :resFilter==='cancelled'?['cancelled','rejected'].includes(r.status):r.status===resFilter))
    .sort((a,b)=>String(a.time).localeCompare(String(b.time))||a.created_at-b.created_at);
  $('list').replaceChildren(...rows.map(card));
  if(!rows.length) $('list').append(node('p',data.reservations.length
    ?'当前状态筛选下无预约，可切换「全部」或日期。'
    :L('当天暂无预约，可点上方「员工代录」新增，或切换日期查看','No reservations; add one above or change date'),'empty'));
  document.querySelectorAll('[data-res-filter]').forEach(b=>
    b.setAttribute('aria-pressed',String(b.dataset.resFilter===resFilter)));
  $('previous').hidden=!data.offset;
  $('next').hidden=!data.more;
  const h=data.hours;
  const label=t=>(t<h.opening?L('次日 ','+1 day '):'')+t;
  $('service').textContent=data.date+(h.custom?L(' · 特别安排',' · Special hours'):'')+'\n'+
    (h.closed?L('停业','Closed')+'\n'+L('下一步：新预约不可选该日；已确认预约请逐个联系顾客。','Next: this day cannot be booked; contact confirmed guests individually.')
      :h.opening+' – '+label(h.closing)+'\n截单 · Cutoff  '+label(h.cutoff));
  $('edit').hidden=!data.canEditHours||data.date<data.today;
}
async function load(date='',offset=0,notice='',bust=false){
  const token=++version;
  /* v83 丝滑口径：首屏外壳/工具栏静态先行、列表区由 HTML 内置 spinner 承接；
     已有数据时只在状态行挂小转圈（150ms 阈值，见 hpSpin），不再整页文字「正在加载」。
     SWR：同日期/页码 60 秒内的 hpCache 先渲染秒开，后台回来的服务端结果再替换；
     写操作保存后与手动刷新传 bust=true，跳过缓存渲染，避免旧状态闪现。 */
  const cacheKey='res:'+date+':'+offset;
  if(!bust){
    const cached=window.hpCache?.get(cacheKey);
    if(cached){data=cached;render()}
  }
  if(data) window.hpSpin?.show($('message'),{inline:true});
  $('board').inert=true;
  try{
    const x=await api('?'+new URLSearchParams({date,offset}));
    if(token!==version) return;
    data=x;
    window.hpCache?.set(cacheKey,x);
    render();
    $('message').textContent=notice;
  }catch(e){
    if(token!==version) return;
    if(data) $('date').value=data.date;
    else $('list').replaceChildren(node('p',error(e),'empty'));
    $('message').textContent=(notice?notice+' · ':'')+error(e);
  }finally{
    if(token===version){$('board').inert=false;window.hpSpin?.hide($('message'))}
  }
}
$('date').onchange=()=>load($('date').value);
$('refresh').onclick=()=>load(data.date,data.offset,'',true);
$('today').onclick=()=>load();
$('previous').onclick=()=>load(data.date,data.offset-50);
$('next').onclick=()=>load(data.date,data.offset+50);

for(const el of document.querySelectorAll('.amounts')) el.append($('amounts').content.cloneNode(true));
for(const d of document.querySelectorAll('dialog')){
  d.querySelector('.actions .light').onclick=()=>d.close();
  d.oncancel=e=>{if(saving)e.preventDefault()};
}
function show(id,hint){
  $(id).querySelector('.hint').textContent=hint;
  $(id).querySelector('[role=alert]').textContent='';
  const releaseLayer=window.hpShell?.pushLayer(()=>$(id).close());
  $(id).addEventListener('close',()=>releaseLayer?.(),{once:true});
  $(id).showModal();
}
$('new').onclick=()=>{
  key=crypto.randomUUID();
  manual.reset();
  const day=manual.elements.date;
  day.min=shift(data.today,1);
  day.max=shift(data.today,7);
  day.value=data.date>=day.min&&data.date<=day.max?data.date:day.min;
  show('manual',mode(data.mode)+' · '+L('申请不占桌，需另行确认','Confirm separately to hold a table'));
};
async function openReview(r,status){
  if(status==='reviewed'){
    /* 分配桌位前重查冲突：先拉最新当日数据，再用最新桌位/状态打开。 */
    $('message').textContent='分配前重新核对余位与冲突…';
    await load(data.date,data.offset,'',true);
    const fresh=data.reservations.find(x=>x.id===r.id);
    if(!fresh||fresh.status!=='submitted'||fresh.cancel_requested_at){
      $('message').textContent='该预约状态已变化（可能已确认/取消/申请取消），请按最新列表处理。';
      return;
    }
    r=fresh;
  }
  selection={id:r.id,status};
  review.reset();
  const fields=review.elements;
  $('review-title').textContent=$('apply').textContent=pair(actions[status]);
  $('seat').hidden=review.querySelector('.amounts').hidden=status!=='reviewed';
  /* 扩容待审批时才显示审批行；已批准扩容可分配超容量桌（服务端复核）。 */
  const expandRow=$('expandRow');
  expandRow.hidden=!(status==='reviewed'&&r.expand_status==='pending');
  if(!expandRow.hidden) fields.expand.value='';
  const expandOpen=['pending','approved'].includes(r.expand_status);
  fields.table_id.replaceChildren(new Option(L('自动分配','Best fit'),''));
  for(const t of data.tables.filter(t=>t.capacity>=r.guests||expandOpen))
    fields.table_id.add(new Option(t.id+' · '+t.area+' · '+t.capacity+L(' 位',' seats')
      +(t.policyMinimum!=null?' · '+L('低消 ','Min ')+money(t.policyMinimum):'')
      +(t.policyDeposit!=null?' · '+L('订金 ','Dep ')+money(t.policyDeposit):'')
      +(t.policyDeposit>0&&t.policyForfeiture==='non_refundable'?' · '+L('订金不可退','Deposit non-refundable'):''),t.id));
  if(r.pref_table_id&&[...fields.table_id.options].some(o=>o.value===r.pref_table_id))
    fields.table_id.value=r.pref_table_id;
  fields.table_id.onchange=()=>{
    const t=data.tables.find(x=>x.id===fields.table_id.value);
    if(!t) return;
    if(fields.minimum.value===''&&t.policyMinimum!=null) fields.minimum.value=money(t.policyMinimum);
    if(fields.deposit.value===''&&t.policyDeposit!=null) fields.deposit.value=money(t.policyDeposit);
  };
  fields.minimum.value=money(r.minimum_fils);
  fields.deposit.value=money(r.deposit_fils);
  fields.note.value=r.staff_note;
  show('review',[mode(r.mode),r.date,r.time,r.contact_name,r.guests+L(' 位',' guests'),
    status==='reviewed'?'已重查最新余位，提交时服务端再验冲突'
    :status==='cancelled'&&r.status==='submitted'?'未确认可直接取消'
    :status==='cancelled'?'已确认取消：请留言说明并通知顾客':''].filter(Boolean).join(' · '));
}
const toggleHours=()=>hours.querySelector('fieldset').disabled=hours.elements.closed.checked;
hours.elements.closed.onchange=toggleHours;
$('edit').onclick=()=>{
  const h=data.hours, fields=hours.elements;
  fields.closed.checked=h.closed;
  const weekend=[0,5,6].includes(new Date(data.date).getUTCDay());
  fields.opening.value=h.opening||'12:00';
  fields.cutoff.value=h.cutoff||(weekend?'23:45':'22:45');
  fields.closing.value=h.closing||(weekend?'00:00':'23:00');
  $('reset').hidden=!h.custom;
  toggleHours();
  show('hours',data.date+' · '+L('迪拜营业日','Dubai service day'));
};
async function save(id,suffix,body,date=data.date){
  if(saving) return;
  saving=true;
  const dialog=$(id);
  dialog.querySelector('form').inert=true;
  try{
    await api('/'+suffix,body);
    dialog.close();
    await load(date,id==='manual'?0:data.offset,id==='manual'?L('已代录，待确认','Request saved, pending confirmation'):L('已保存','Saved'),true);
  }catch(e){
    (dialog.open?dialog.querySelector('[role=alert]'):$('message')).textContent=error(e);
  }finally{
    saving=false;
    dialog.querySelector('form').inert=false;
  }
}
function fields(f){
  const {minimum,deposit,...x}=Object.fromEntries(new FormData(f));
  return {...x,minimum_fils:fils(minimum),deposit_fils:fils(deposit)};
}
manual.onsubmit=e=>{
  e.preventDefault();
  const x=fields(manual);
  save('manual','reservations',{...x,key,mode:data.mode,guests:Number(x.guests),
    pref_zone:x.pref_zone||null,pref_table_id:x.pref_table_id||null,
    expand:manual.elements.expand.checked},x.date);
};
review.onsubmit=e=>{
  e.preventDefault();
  const x=fields(review);
  if(!x.expand) delete x.expand;
  save('review','status',{...selection,...x});
};
hours.onsubmit=e=>{
  e.preventDefault();
  save('hours','hours',{...Object.fromEntries(new FormData(hours)),date:data.date,closed:hours.elements.closed.checked,revision:data.hours.revision});
};
$('reset').onclick=()=>save('hours','hours',{date:data.date,reset:true,revision:data.hours.revision});
load();

document.querySelectorAll('[data-res-filter]').forEach(b=>b.onclick=()=>{resFilter=b.dataset.resFilter;if(data)render()});
/* 人数变化时提示桌位容量联动（确认时按人数筛桌）。 */
manual.elements.guests?.addEventListener('input',e=>{
  const n=Number(e.target.value);
  if(data&&n>0){
    const fits=data.tables.filter(t=>t.capacity>=n).length;
    $('message').textContent=fits?('人数 '+n+'：现有 '+fits+' 张桌容量可容纳，确认分配时再验时段冲突。')
      :('人数 '+n+'：暂无单桌容量可容纳，请联系店长拼桌或改期。');
  }
});

/* v70 语言切换：走统一 hpI18n 持久化；静态文案由 hpI18n.apply 交换，动态列表原地重渲染（筛选/日期/分页状态不变）。 */
const langBtn=$('lang');
if(langBtn){
  langBtn.textContent=lang==='en'?'中文':'EN';
  langBtn.onclick=()=>{
    const next=lang==='zh'?'en':'zh';
    if(window.hpI18n)window.hpI18n.set(next); else lang=next;
    lang=next;langBtn.textContent=next==='en'?'中文':'EN';
    if(data)render();
  };
}
window.addEventListener('hp-lang-change',e=>{lang=e.detail.lang;if(langBtn)langBtn.textContent=lang==='en'?'中文':'EN';if(data)render()});
