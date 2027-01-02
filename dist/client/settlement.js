'use strict';
const API='/api/operations/settlement';
const $=id=>document.getElementById(id);
/* B-03：语言取统一机制 hpI18n（localStorage hpLang），跨页一致。 */
let en=window.hpI18n?.lang==='en', book=null, correction=null, tab='register', busy=false, refundId=null;
/* 页面内弹窗（confirm-modal.js 须排在本文件之前加载），不用原生 confirm。 */
const hpConfirm=(m,o)=>window.hpConfirm(m,o);
/* 从运营页「去收银页登记」跳来时预选该批：/settlement?order=<id> */
const preselectOrder=new URLSearchParams(location.search).get('order');
/* v59：未登录时登录链接保留小票预选目标，登录后回到本批。 */
if(preselectOrder)document.getElementById('login').href='/staff-login?next=settlement&order='+encodeURIComponent(preselectOrder);
let preselectDone=false;
const posCodeOk=v=>/^[A-Za-z0-9][A-Za-z0-9._/-]{0,47}$/.test(String(v||'').trim());
const t=(zh,english)=>en?english:zh;
const money=n=>(n/100).toFixed(2);
/* v102：新单短号（渠道字母 + 当日全局 4 位流水，如 T0001）；历史单无 day_seq 回落全号。 */
const orderShortNo=o=>o&&o.day_seq!=null?({dinein:'T',delivery:'O',pickup:'P'}[o.fulfil]||'')+String(o.day_seq).padStart(4,'0'):null;
const paidBy=m=>m==='cash'?t('现金','Cash'):m==='other'?t('其他','Other'):t('刷卡','Card');
function setMethod(m){
  if(!['cash','card','other'].includes(m))m='cash';
  $('method').value=m;
  document.querySelectorAll('#payMethods [data-method]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.method===m)));
  try{localStorage.setItem('hpMethod',m)}catch{}
}
function paintMethodAvailability(){
  const methods=book?.methods||['cash','card'];
  document.querySelectorAll('#payMethods [data-method]').forEach(b=>{
    const ok=methods.includes(b.dataset.method);
    b.disabled=!ok;b.hidden=!ok; /* 支付方式来自服务端 methods，未启用不展示 */
  });
  if(!methods.includes($('method').value))setMethod('cash');
}
const writable=()=>book.mode===(book.live?'live':'trial');
const query=()=>new URLSearchParams({day:$('day').value,mode:$('mode').value});
const matches=(str,filter)=>str.toLowerCase().includes($(filter).value.trim().toLowerCase());
function fils(value){
  const [whole,fraction='']=value.trim().split('.');
  if(!/^\d{1,8}(\.\d{1,2})?$/.test(value.trim())) return null;
  const n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  return n>0&&n<=1000000000?n:null;
}
function el(tag,content='',cls=''){
  const node=document.createElement(tag);
  node.textContent=content;
  node.className=cls;
  return node;
}
function button(label,fn){
  const node=el('button',label,'link');
  node.type='button';
  node.onclick=fn;
  return node;
}
function pair(dl,name,value,cls=''){
  dl.append(el('dt',name,cls),el('dd',value,cls));
}
function notice(msg='',error=false){
  $('notice').className=error?'error':'';
  $('notice').textContent=msg;
}
function selectTab(name){
  tab=name;
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
  $('register').hidden=tab!=='register';
  $('ledger').hidden=!['history','issues'].includes(tab);
  $('report').hidden=tab!=='report';
  if(!$('ledger').hidden) renderTickets();
}
function reset(ticket=null,preselectId=null){
  correction=ticket;
  $('register').reset();
  $('extras').replaceChildren();
  $('terminal').disabled=$('ticket').disabled=!!ticket;
  $('reasonRow').hidden=!ticket;
  $('reason').required=!!ticket;
  if(ticket){
    $('terminal').value=ticket.terminal;
    $('ticket').value=ticket.ticket_no;
    $('amount').value=money(ticket.amount_fils);
    setMethod(ticket.method);
    ticket.pos_items.forEach(addItem);
  }
  /* 预选单批：勾选该订单，金额预填该批总额，小票号默认 POS 开单号
     （格式不符合票号规则时留空，由收银照抄小票号）。支付方式仍由收银选。 */
  if(!ticket){let last='cash';try{last=localStorage.getItem('hpMethod')||'cash'}catch{}setMethod(last);
    $('amount').dataset.auto='';$('ticket').dataset.auto='';}
  const preselected=!ticket&&preselectId?book.orders.find(o=>o.id===preselectId&&!o.ticket_id):null;
  if(preselected){
    $('amount').value=money(preselected.total_fils);
    if(posCodeOk(preselected.pos_ref)) $('ticket').value=String(preselected.pos_ref).trim();
  }
  renderBatches(new Set(ticket?ticket.allocations.map(x=>x.order_id):preselected?[preselected.id]:[]));
  return preselected;
}
function renderBatches(selected){
  $('batches').replaceChildren();
  /* 同桌多单合并结账一键：同一次用餐 ≥2 批时一键全选并预填金额/小票号。 */
  if(!correction){
    const groups=new Map();
    for(const o of book.orders){if(o.ticket_id||!o.dining_id)continue;
      if(!groups.has(o.dining_id))groups.set(o.dining_id,[]);groups.get(o.dining_id).push(o)}
    for(const group of groups.values())if(group.length>1){
      const btn=button(t('同桌合并结账一键全选 · 桌 ','Merge table checkout · Table ')+(group[0].table_id||'—')+'（'+group.length+t(' 单 · AED ',' · AED ')+money(group.reduce((n,o)=>n+o.total_fils,0))+'）',()=>{
        const ids=new Set(group.map(o=>o.id));
        document.querySelectorAll('#batches input[type=checkbox]').forEach(c=>c.checked=ids.has(c.value));
        $('amount').value=money(group.reduce((n,o)=>n+o.total_fils,0));$('amount').dataset.auto=$('amount').value;
        const first=group.find(o=>posCodeOk(o.pos_ref));
        if(first){$('ticket').value=String(first.pos_ref).trim();$('ticket').dataset.auto=$('ticket').value}
        preview();$('save').focus();
      });
      btn.className='link';btn.title=t('合单只合已录 POS 的同餐次批次；待核单不在此混收','Merge covers POS-entered batches of one sitting only');
      $('batches').append(btn);
    }
  }
  $('editor').textContent=correction?t('更正差异票','Correct discrepancy'):t('收银机小票','POS receipt');
  let impact=document.getElementById('correctionImpact');
  if(!impact){impact=el('p','','muted');impact.id='correctionImpact';$('editor').after(impact)}
  impact.textContent=correction?t('对象：原票 '+correction.terminal+' / '+correction.ticket_no+' · AED '+money(correction.amount_fils)
    +' · 差额 '+money(correction.difference_fils)+'。影响：更正后以新票为准、原票留痕，差额结平才计入实收；请填更正依据。',
    'Object: original '+correction.terminal+' / '+correction.ticket_no+' · AED '+money(correction.amount_fils)
    +'. Impact: corrected ticket supersedes, original stays traced; counts as received only when balanced.')
   :t('对象：所选批次。影响：登记后批次结平/差额状态与日结汇总同步更新。','Object: selected batches. Impact: batch balance and day-close totals update together.');
  for(const order of book.orders){
    if(order.ticket_id && order.ticket_id!==correction?.id) continue;
    const label=el('label','','item'),check=el('input'),meta=el('span');
    check.type='checkbox';
    check.value=order.id;
    check.checked=selected.has(order.id);
    const title=order.fulfil==='dinein'?t('桌 ','Table ')+(order.table_id||'—'):
      order.fulfil==='pickup'?t('自提','Pickup'):t('外卖','Delivery');
    meta.append(el('strong',title+' · POS '+(order.pos_ref||'—')),el('small',(orderShortNo(order)||order.id)+' · '+(order.status==='ready'?t('已备妥','Ready'):t('备餐中','Preparing'))));
    label.dataset.orderId=order.id;label.append(check,meta,el('b',money(order.total_fils)));
    $('batches').append(label);
  }
  if(!$('batches').children.length) $('batches').append(el('p',t('没有待结批次。顾客订单核单后会出现在这里，也可去运营页看待核队列。','No open batches. Reviewed orders appear here; check the review queue in Operations.'),'muted'));
  preview();
}
function addItem(item={}){
  const row=el('div','','extra'),price=el('input'),reason=el('input');
  price.inputMode='decimal';
  price.placeholder='AED';
  price.required=reason.required=true;
  price.setAttribute('aria-label',t('独有项金额','POS item amount'));
  reason.placeholder=t('菜名及凭据','Item and evidence');
  reason.setAttribute('aria-label',reason.placeholder);
  reason.maxLength=150;
  if(item.amount_fils) price.value=money(item.amount_fils);
  reason.value=item.reason||'';
  const remove=button('×',()=>{row.remove();preview()});
  remove.setAttribute('aria-label',t('移除此项','Remove item'));
  row.append(price,reason,remove);
  $('extras').append(row);
}
function draft(){
  const ids=new Set(Array.from($('batches').querySelectorAll('input:checked'),n=>n.value));
  const allocations=book.orders.filter(o=>ids.has(o.id)).map(o=>({order_id:o.id,amount_fils:o.total_fils}));
  const pos_items=Array.from($('extras').children,row=>({
    amount_fils:fils(row.children[0].value),reason:row.children[1].value.trim()
  }));
  return {mode:book.mode,service_day:book.service_day,terminal:$('terminal').value,ticket_no:$('ticket').value,
    amount_fils:fils($('amount').value),method:$('method').value,allocations,pos_items,
    ...(correction?{action:'correct',replaces:correction.id,reason:$('reason').value.trim()}:{action:'collect'})};
}
function preview(){
  /* 收款预填：未手改时金额=已选应收合计，小票号=首批 POS 号。 */
  if(!correction&&book){
    const ids=new Set(Array.from($('batches').querySelectorAll('input:checked'),n=>n.value));
    const chosen=book.orders.filter(o=>ids.has(o.id));
    if(chosen.length){
      const due=money(chosen.reduce((n,o)=>n+o.total_fils,0));
      if(!$('amount').value||$('amount').value===$('amount').dataset.auto){$('amount').value=due;$('amount').dataset.auto=due}
      const first=chosen.find(o=>posCodeOk(o.pos_ref));
      if(first&&(!$('ticket').value||$('ticket').value===$('ticket').dataset.auto)){
        $('ticket').value=String(first.pos_ref).trim();$('ticket').dataset.auto=$('ticket').value}
    }
  }
  const x=draft(),dl=$('preview');
  const selected=book.orders.find(o=>o.id===x.allocations[0]?.order_id);
  const byId=new Map(book.orders.map(o=>[o.id,o]));
  for(const label of $('batches').querySelectorAll('label')){
    const input=label.firstChild,o=byId.get(input.value);
    input.disabled=!!selected && !input.checked && (!selected.dining_id||selected.dining_id!==o.dining_id);
    label.hidden=!input.checked && !matches(label.textContent,'search');
  }
  $('selected').textContent=x.allocations.length+t(' 批',' selected');
  const sum=lines=>lines.reduce((n,l)=>n+l.amount_fils,0);
  const invalid=!x.amount_fils||!x.allocations.length||x.pos_items.some(i=>!i.amount_fils||!i.reason);
  const diff=x.amount_fils-sum(x.allocations)-sum(x.pos_items);
  dl.replaceChildren();
  pair(dl,t('已分配','Allocated'),money(sum(x.allocations)));
  pair(dl,t('收银机独有项','POS-only'),money(sum(x.pos_items)));
  pair(dl,t('差额 · AED','Difference · AED'),invalid?'—':money(diff),!invalid&&diff?'alert':'');
  $('save').disabled=busy||!writable()||invalid||!!(correction&&diff);
  $('save').textContent=correction?t('核实并更正','Confirm correction'):
    !invalid&&diff?t('登记差异，暂不结清','Flag discrepancy · leave open'):
    book.mode==='trial'?t('登记演练小票','Record training receipt'):t('确认登记实收','Record receipt');
}
function renderTickets(){
  $('entries').replaceChildren();
  $('ledgerTitle').textContent=tab==='issues'?t('待核差异','Discrepancies'):t('收退款明细','Receipts and refunds');
  for(const x of book.tickets){
    if(tab==='issues'&&!x.difference_fils) continue;
    const no=x.terminal+' / '+x.ticket_no;
    if(!matches(no+' '+x.allocations.map(l=>l.order_id).join(' '),'filter')) continue;
    const tf=document.getElementById('ticketFilter')?.value||'';
    if(tf==='diff'&&!x.difference_fils)continue;
    if(['cash','card','other'].includes(tf)&&x.method!==tf)continue;
    if(tf==='refund'&&!x.refund_day)continue;
    if(tf==='balanced'&&(x.difference_fils||x.refund_day))continue;
    const article=el('article','',x.difference_fils?'diff-alert':''),bar=el('div','','bar'),detail=el('details');
    article.dataset.ticketNo=x.ticket_no;
    const status=x.difference_fils?t('差额 ','Difference ')+money(x.difference_fils):
      x.refund_day?t('已全退 ','Refunded ')+x.refund_day:t('已平','Balanced');
    bar.append(el('b',no),el('strong',paidBy(x.method)+' · AED '+money(x.amount_fils)),el('span',status,x.difference_fils?'alert':''));
    detail.append(el('summary',x.service_day+' · '+x.allocations.length+t(' 批 · 查看依据',' batches · Evidence')));
    const evidence=(lines,items)=>{
      lines.forEach(l=>{
        const ord=(book.orders||[]).find(o=>o.id===l.order_id);
        const where=ord?(ord.fulfil==='dinein'?t('桌 ','Table ')+(ord.table_id||'—'):ord.fulfil)+(ord.pos_ref?' · POS '+ord.pos_ref:'')+' · ':'';
        const row=el('p','','alloc-line');
        row.append(el('span',where+l.order_id),el('b','AED '+money(l.amount_fils)));
        detail.append(row);
      });
      items.forEach(l=>detail.append(el('p','POS · '+l.reason+' · '+money(l.amount_fils))));
    };
    evidence(x.allocations,x.pos_items);
    if(book.manager) detail.append(el('p',t('登记人 ','Recorded by ')+x.actor+' '+x.reason));
    if(x.replaces){
      detail.append(el('strong',t('更正前 ','Original ')+paidBy(x.original_method)+' · '+money(x.original_fils)+' · '+x.original_actor));
      evidence(x.original_allocations,x.original_items);
    }
    if(book.manager&&x.refund_day) detail.append(el('p',t('退款 ','Refund ')+x.refund_actor+' · '+x.refund_reference));
    if(x.difference_fils)bar.append(button(t('点差额进原票','Open original ticket'),()=>{
      $('filter').value=x.ticket_no;tab='issues';renderTickets();
      const target=document.querySelector('article[data-ticket-no="'+CSS.escape(x.ticket_no)+'"]');
      if(target){target.querySelector('details').open=true;target.classList.add('hp-flash');
        target.scrollIntoView({behavior:'smooth',block:'center'});
        setTimeout(()=>target.classList.remove('hp-flash'),4000)}
    }));
    if(book.manager&&writable()&&!x.refund_day){
      if(x.difference_fils) bar.append(button(t('核对更正','Correct'),()=>{reset(x);selectTab('register');$('amount').focus()}));
      else bar.append(button(t('全票退款','Full refund'),()=>{
        refundId=x.id;
        $('reference').value='';
        $('refund').returnValue='';
        $('refundInfo').textContent=no+' · AED '+money(x.amount_fils)+' · '+(book.mode==='trial'?t('演练','Training'):t('正式','Live'));
        $('refundImpact').textContent=t('对象：整张小票 '+no+'（'+x.allocations.length+' 批）。影响：登记后该票标记已全退，退款计入登记当日净收并进操作日志；结果在明细与班结汇总中核对。',
         'Object: whole ticket '+no+' ('+x.allocations.length+' batches). Impact: marked fully refunded, counted in today net and audit log; verify in details and day close.');
        const releaseLayer=window.hpShell?.pushLayer(()=>$('refund').close('cancel'));
        $('refund').addEventListener('close',()=>releaseLayer?.(),{once:true});
        $('refund').showModal();
      }));
    }
    article.append(bar,detail);
    $('entries').append(article);
  }
  if(!$('entries').children.length) $('entries').append(el('p',t('没有符合条件的小票，换个日期或支付方式试试。','No matching receipts. Try another date or method.'),'muted'));
}
function render(){
  paintMethodAvailability();
  const trial=book.mode==='trial';
  $('banner').textContent=trial&&book.live?t('历史演练账本，只读。请切换到正式账本登记。','Read only. Switch to the live ledger to record receipts.'):trial?t('演练专用 · 不登记正式实收，不产生积分。','Training only · No live receipts or points.'):
    book.live?t('正式账本 · 在收银机完成收退款后再登记。','Live ledger · Confirm payments and refunds at the POS first.'):
    t('正式账本 · 当前只读','Live ledger · Read only');
  $('banner').className=trial?'':'live';
  $('issues').textContent=t('差异','Issues')+' ('+book.tickets.filter(x=>x.difference_fils).length+')';
  $('reports').hidden=!book.manager;
  if(book.manager){
    $('download').href=API+'/export?'+query();
    $('totals').replaceChildren();
    for(const [k,s] of Object.entries({all:book.total,...book.channels})){
      const block=el('div'),dl=el('dl');
      block.append(el('h3',k==='all'?t('合计','Total'):paidBy(k)),dl);
      pair(dl,t('应收','Due'),money(s.due_fils));
      pair(dl,t('实收','Received'),money(s.received_fils));
      pair(dl,t('退款','Refunds'),money(s.refunded_fils));
      pair(dl,t('批次净额','Batch net'),money(s.allocated_net_fils));
      pair(dl,t('独有项净额','POS-only net'),money(s.pos_net_fils));
      if(k==='all') pair(dl,t('未登记','Open'),money(s.open_fils));
      pair(dl,t('差异票','Disputed')+' × '+s.disputes,money(s.disputed_fils),s.disputes?'alert':'');
      pair(dl,t('差额','Difference'),money(s.difference_fils),s.disputes?'alert':'');
      pair(dl,t('净收','Net'),money(s.net_fils));
      if(k!=='all')block.append(button(t('看'+paidBy(k)+'明细','View '+paidBy(k)+' details'),()=>{
        $('filter').value='';document.getElementById('ticketFilter').value=k;selectTab('history')}));
      if(k==='all')block.append(button(t('看全部小票明细','View all ticket details'),()=>{
        $('filter').value='';document.getElementById('ticketFilter').value='';selectTab('history')}));
      if(k==='all'&&s.disputes)block.append(button(t('差异标红 · 点差额进原票（','Open discrepancy tickets (')+s.disputes+'）',()=>{
        $('filter').value='';selectTab('issues');
        const target=document.querySelector('article.diff-alert');
        if(target){target.querySelector('details').open=true;target.classList.add('hp-flash');
          target.scrollIntoView({behavior:'smooth',block:'center'});
          setTimeout(()=>target.classList.remove('hp-flash'),4000)}
      }));
      $('totals').append(block);
    }
  }
  selectTab(!book.manager&&tab==='report'?'register':tab);
  if(book.manager)loadFx();
}
async function request(path,body){
  const r=await fetch(API+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  if(r.status===401||r.status===403){
    $('book').hidden=true;$('bookSpin').hidden=true;
    $('login').hidden=r.status!==401;
    throw Error(t('请登录并确认财务权限。','Sign in and check finance access.'));
  }
  if(r.status===409) throw Error(t('票号、订单状态或账本有变化，请刷新核对后再登记。','Check the receipt number, order and mode. Refresh before retrying.'));
  if(r.status===400) throw Error(t('请核对金额、凭据和票号。机台和票号请用英文字母或数字开头。','Check amounts, evidence and receipt numbers. Start identifiers with a letter or digit.'));
  if(!r.ok) throw Error();
  return r.json();
}
async function sync(body=null){
  if(busy) return;
  busy=true;
  $('book').inert=true;
  $('day').disabled=$('mode').disabled=$('refresh').disabled=true;
  /* v83：首次由 #bookSpin 静态转圈承接；已有账本时保留旧内容 + 状态行小转圈，
     同步期间不再整本 hidden 闪空，也不再用文字「正在核对…」占位。 */
  if(book){notice('');window.hpSpin?.show($('notice'),{inline:true})}
  try{
    let result=null;
    if(body){
      result=await request('',body);
      tab=result.status==='difference'?'issues':'history';
    }
    book=await request($('day').value?'?'+query():'');
    $('day').value=book.service_day;
    $('mode').value=book.mode;
    $('filter').value='';
    $('login').hidden=true;
    /* 带 ?order= 跳来且还没预选成功时，每次 sync 都尝试预选：
       切换营业日/账本后找到该批即可预选；登记提交后的 sync 不再预选。 */
    const preselected=!body&&preselectOrder&&!preselectDone?reset(null,preselectOrder):(reset(),null);
    render();
    $('bookSpin').hidden=true;
    $('book').hidden=false;
    if(preselected){
      preselectDone=true;
      selectTab('register');
      $('register').scrollIntoView({behavior:'smooth',block:'start'});
      ($('ticket').value?$('save'):$('ticket')).focus({preventScroll:true});
    }
    notice(result?result.status==='difference'?t('差异已登记，批次仍未结清。','Flagged. Batches remain open.'):
      result.status==='refunded'?t('已登记全票退款 · ','Full refund recorded · ')+result.service_day:
      t('小票已核平。','Receipt balanced.'):
      preselected?t('已预选批次 '+preselected.id+'，请核对支付方式与小票号后登记。','Batch '+preselected.id+' preselected. Check payment method and receipt no., then record.'):
      preselectOrder&&!preselectDone?t('未在当前营业日/账本的待结批次中找到 '+preselectOrder+'（可能已登记，或不在这一天）。请核对上方营业日与账本。','Batch '+preselectOrder+' is not open in this day/ledger (it may already be recorded, or belong to another day). Check the day and ledger above.'):'');
  }catch(err){
    notice(err instanceof TypeError||!err.message?t('操作结果未确认，请刷新核对后再操作。','Result unknown. Refresh and verify before retrying.'):err.message,true);
  }finally{
    busy=false;
    window.hpSpin?.hide($('notice'));
    $('book').inert=false;
    $('day').disabled=$('mode').disabled=$('refresh').disabled=false;
    if(book&&!$('book').hidden) preview();
  }
}
/* B-03：切换走 hpI18n.set（持久化 + 广播）；静态文案由 hpI18n.apply 按 [data-zh][data-en]
   交换，输入框 placeholder 在此同步；动态部分原地重渲染，账本/营业日/草稿状态不丢。 */
function applyLang(){
  $('lang').textContent=en?'中文':'English';
  document.documentElement.lang=en?'en':'zh-Hans';
  document.querySelectorAll('input[data-zh][data-en]').forEach(node=>{node.placeholder=en?node.dataset.en:node.dataset.zh});
  if(book&&!$('book').hidden){
    renderBatches(new Set(draft().allocations.map(l=>l.order_id)));
    render();
  }
}
$('lang').onclick=()=>{
  const next=en?'zh':'en';
  if(window.hpI18n)window.hpI18n.set(next);else{en=next==='en';applyLang()}
};
window.addEventListener('hp-lang-change',e=>{en=e.detail.lang==='en';applyLang()});
applyLang();
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>selectTab(b.dataset.tab));
$('refresh').onclick=$('day').onchange=$('mode').onchange=()=>sync();
$('register').oninput=preview;
$('filter').oninput=renderTickets;
document.getElementById('ticketFilter')?.addEventListener('change',renderTickets);
$('clear').onclick=()=>reset();
$('add').onclick=()=>{addItem();preview();$('extras').lastChild.firstChild.focus()};
$('register').onsubmit=async event=>{
  event.preventDefault();
  if(busy||$('save').disabled) return;
  const x=draft();
  if(await hpConfirm($('save').textContent+' · '+x.terminal+' / '+x.ticket_no+' · AED '+money(x.amount_fils)+'?',{confirmText:t('确认登记','Record')})) sync(x);
};
$('back').onclick=()=>$('refund').close('cancel');
$('refund').onclose=()=>{
  if($('refund').returnValue==='confirm') sync({action:'refund',mode:book.mode,ticket_id:refundId,reference:$('reference').value.trim()});
};
/* v77 外币实收：只登记原币与小票号，汇率未定不自动换算；列表随营业日/账本刷新。 */
function rateMicro(value){
  const v=String(value||'').trim();if(!v)return null;
  if(!/^\d{1,6}(\.\d{1,6})?$/.test(v))return undefined;
  const [w,f='']=v.split('.');const n=Number(w)*1000000+Number(f.padEnd(6,'0'));
  return n>0?n:null;
}
async function loadFx(){
  const box=$('fxList');if(!box||!book)return;
  try{
    const r=await fetch(API+'/fx?'+query(),{cache:'no-store'});
    const body=await r.json().catch(()=>null);
    box.replaceChildren();
    if(!r.ok||!body)return;
    if(!body.receipts.length){box.append(el('p',t('当日暂无外币实收登记。','No FX receipts recorded for this day.'),'muted'));return}
    for(const x of body.receipts){
      const line=el('p','', 'muted');
      line.textContent=x.ticket_no+' · '+x.currency+' '+(x.amount_minor/100).toFixed(2)
        +(x.rate_micro!=null?' @ '+(x.rate_micro/1000000):'')
        +(x.aed_fils!=null?' = AED '+money(x.aed_fils):'')
        +(x.difference_fils!=null?' · '+t('差额 AED ','Diff AED ')+money(x.difference_fils):'')
        +(x.note?' · '+x.note:'');
      box.append(line);
    }
  }catch{}
}
$('fxSave').onclick=async()=>{
  if(busy)return;
  const amount=fils($('fxAmount').value);
  const aedV=$('fxAed').value.trim()?fils($('fxAed').value):null;
  const expV=$('fxExpected').value.trim()?fils($('fxExpected').value):null;
  const rate=rateMicro($('fxRate').value);
  if(!posCodeOk($('fxTicket').value)||!amount||rate===undefined
     ||($('fxAed').value.trim()&&!aedV)||($('fxExpected').value.trim()&&!expV)){
    notice(t('请核对外币小票号、金额与汇率格式。','Check the FX receipt number, amount and rate format.'),true);return;
  }
  const x={action:'register',mode:book.mode,ticket_no:$('fxTicket').value.trim().toUpperCase(),
    currency:$('fxCurrency').value,amount_minor:amount,rate_micro:rate,aed_fils:aedV,expected_fils:expV,
    note:$('fxNote').value.trim()};
  if(!await hpConfirm(t('登记外币实收 ','Record FX receipt ')+x.currency+' '+($('fxAmount').value)+' · '+x.ticket_no+'?',{confirmText:t('确认登记','Record')}))return;
  try{
    const r=await fetch(API+'/fx',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(x)});
    const body=await r.json().catch(()=>null);
    if(!r.ok)throw Error(body?.error||r.status);
    notice(t('外币实收已登记。','FX receipt recorded.'));
    $('fxTicket').value='';$('fxAmount').value='';$('fxAed').value='';$('fxExpected').value='';$('fxNote').value='';
    loadFx();
  }catch(err){notice(t('登记失败：','Failed: ')+err.message,true)}
};
sync();

/* v47/v53：记住上次机台与支付方式；大按钮+数字键选方式；搜索回车定位。 */
(function(){
 try{
  const term=localStorage.getItem('hpTerminal'),meth=localStorage.getItem('hpMethod');
  if(term)$('terminal').value=term;
  if(meth)setMethod(meth);
  $('terminal').addEventListener('input',()=>localStorage.setItem('hpTerminal',$('terminal').value.trim()));
 }catch{}
 document.querySelectorAll('#payMethods [data-method]').forEach(b=>b.onclick=()=>{if(!b.disabled)setMethod(b.dataset.method)});
 document.addEventListener('keydown',e=>{
  if(window.hpShell?hpShell.shortcutBlocked(e)
    :(e.metaKey||e.ctrlKey||e.altKey||e.isComposing||document.querySelector('dialog[open]')
      ||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable))return;
  const k={'1':'cash','2':'card','3':'other'}[e.key];
  if(k&&(!$('payMethods').querySelector('[data-method="'+k+'"]')?.disabled)){e.preventDefault();setMethod(k)}
 });
 /* 扫码枪/回车定位：批次搜索回车勾选首个匹配批并预填；明细搜索回车定位首张票。 */
 $('search').addEventListener('keydown',e=>{
  if(e.key!=='Enter')return;e.preventDefault();
  const q=$('search').value.trim().toLowerCase();if(!q||!book)return;
  const hit=book.orders.find(o=>!o.ticket_id&&[o.id,o.table_id,o.pos_ref,orderShortNo(o)].some(v=>String(v||'').toLowerCase()===q))
   ||book.orders.find(o=>!o.ticket_id&&[o.id,o.table_id,o.pos_ref,orderShortNo(o)].some(v=>String(v||'').toLowerCase().includes(q)));
  if(!hit){notice(t('未找到待结批次','No open batch matches'),true);return}
  document.querySelectorAll('#batches input[type=checkbox]').forEach(c=>c.checked=c.value===hit.id);
  $('amount').dataset.auto='';$('ticket').dataset.auto='';$('amount').value='';$('ticket').value='';
  preview();
  const label=document.querySelector('#batches label[data-order-id="'+CSS.escape(hit.id)+'"]');
  if(label){label.hidden=false;label.classList.add('hp-flash');label.scrollIntoView({behavior:'smooth',block:'center'});
   setTimeout(()=>label.classList.remove('hp-flash'),4000)}
  $('save').focus({preventScroll:true});
 });
 $('filter').addEventListener('keydown',e=>{
  if(e.key!=='Enter')return;e.preventDefault();renderTickets();
  const target=document.querySelector('#entries article');
  if(target){target.classList.add('hp-flash');target.scrollIntoView({behavior:'smooth',block:'center'});
   setTimeout(()=>target.classList.remove('hp-flash'),4000)}
 });
})();
