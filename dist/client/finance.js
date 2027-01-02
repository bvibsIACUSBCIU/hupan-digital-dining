'use strict';
const API='/api/operations/finance';
const $=id=>document.getElementById(id);
/* B-03：语言取统一机制 hpI18n（localStorage hpLang），跨页一致。 */
let en=window.hpI18n?.lang==='en',data=null;
const t=(zh,english)=>en?english:zh;
const money=n=>(n/100).toFixed(2);
const paidBy=m=>m==='cash'?t('现金','Cash'):m==='other'?t('其他','Other'):t('刷卡','Card');
function notice(msg='',error=false){$('notice').className=error?'error':'';$('notice').textContent=msg}
function el(tag,content='',cls=''){const n=document.createElement(tag);n.textContent=content;n.className=cls;return n}
function table(headers,rows,emptyText){
  if(!rows.length)return el('p',emptyText,'fin-empty');
  const wrap=el('div','','fin-scroll'),tb=el('table','','fin-table'),head=el('thead'),tr=el('tr');
  headers.forEach(h=>tr.append(el('th',h)));head.append(tr);tb.append(head);
  const body=el('tbody');
  rows.forEach(cells=>{const r=el('tr');cells.forEach(c=>r.append(el('td',c)));body.append(r)});
  tb.append(body);wrap.append(tb);return wrap;
}
function kpi(label,value){const a=el('article');a.append(el('small',label),el('strong',value));return a}
function render(){
  if(!data)return;
  /* B-02：横幅按所选账本 data.mode 渲染，不能用 data.live（餐厅营业开关）。 */
  $('banner').textContent=data.mode==='live'?t('正式账本期间汇总（只读）。','Live ledger period summary (read-only).'):t('试运营演练账本期间汇总（只读）；正式开关打开后请切正式账本。','Training ledger period summary (read-only); switch to the live ledger once live.');
  const T=data.total;
  const kpis=$('kpis');kpis.innerHTML='';
  [[t('期间净收','Net receipts'),T.net_fils],[t('已登记实收','Receipts'),T.received_fils],
   [t('退款合计','Refunds'),T.refunded_fils],[t('差额金额','Differences'),T.difference_fils],
   [t('未结批次金额','Open batches'),T.open_fils],[t('小票数','Tickets'),null]].forEach(([label,v])=>{
    kpis.append(kpi(label,v===null?String(T.count):'AED '+money(v)));
  });
  /* v77：期间 VAT 合计与外币实收 AED 合计（员工录入值），有数据时才展示。 */
  if(data.vat_fils)kpis.append(kpi(t('其中 VAT','of which VAT'),'AED '+money(data.vat_fils)));
  if(data.fx_aed_fils)kpis.append(kpi(t('外币实收 · AED 值','FX receipts · AED value'),'AED '+money(data.fx_aed_fils)));
  if(!data.balanced)notice(t('期间内存在差额票或未结批次，汇总未完全核平，请到收银与日结逐日核对。','Difference tickets or open batches exist in this period; reconcile day by day in Settlement.'),true);
  const chRows=Object.entries(data.channels).filter(([,c])=>c.count||c.received_fils||c.refunded_fils)
    .map(([k,c])=>[paidBy(k),String(c.count),money(c.received_fils),money(c.refunded_fils),money(c.net_fils)]);
  $('channels').replaceChildren(table([t('方式','Method'),t('小票数','Tickets'),t('实收','Received'),t('退款','Refunds'),t('净收','Net')],chRows,t('期间内暂无登记小票。','No registered tickets in this period.')));
  const dayRows=[...data.days].reverse().map(d=>[d.day,String(d.total.count),money(d.total.received_fils),money(d.total.refunded_fils),money(d.total.net_fils),d.balanced?t('已核平','Balanced'):t('未核平','Open')]);
  $('days').replaceChildren(table([t('营业日','Service day'),t('小票数','Tickets'),t('实收','Received'),t('退款','Refunds'),t('净收','Net'),t('状态','Status')],dayRows,t('暂无数据。','No data.')));
  if(data.manager){
    $('refundSection').hidden=false;
    const rf=data.refunds.map(x=>[x.refund_day,x.ticket_no+' · '+x.terminal,paidBy(x.method),money(x.amount_fils),x.reference||'—']);
    $('refunds').replaceChildren(table([t('退款日','Refund day'),t('小票','Ticket'),t('方式','Method'),t('金额 · AED','Amount · AED'),t('凭据/原因','Reference')],rf,t('期间内暂无退款登记。','No refunds recorded in this period.')));
    $('download').hidden=false;
    const fx=data.fx||[];
    $('fxSection').hidden=!fx.length;
    if(fx.length){
      const fxRows=fx.map(x=>[x.service_day,x.ticket_no,x.currency+' '+(x.amount_minor/100).toFixed(2),
        x.rate_micro!=null?String(x.rate_micro/1000000):'—',x.aed_fils!=null?money(x.aed_fils):'—',
        x.difference_fils!=null?money(x.difference_fils):'—',x.note||'—']);
      $('fx').replaceChildren(table([t('登记日','Day'),t('小票','Ticket'),t('原币金额','Original'),t('汇率','Rate'),t('AED 值','AED value'),t('差额 · AED','Difference · AED'),t('备注','Note')],fxRows,''));
    }
  }else{
    $('refundSection').hidden=true;$('download').hidden=true;$('fxSection').hidden=true;
  }
  const q=new URLSearchParams({mode:$('mode').value,from:$('from').value,to:$('to').value});
  $('download').href=API+'/export?'+q;
}
/* v100：首屏不带 mode——与日结页（settlement.js）同口径，由服务端按餐厅营业
   开关返回默认账本（dev/prod live 时即正式账本），再用已有的 select 回填逻辑
   显示；用户手动切换后 modeInit=true，本次会话内后续请求都带其选择，
   离开再回来也先由服务端定默认，不再被 select 首项（trial）重置回演练账本。 */
let modeInit=false;
async function sync(){
  const q=new URLSearchParams({from:$('from').value,to:$('to').value});
  if(modeInit)q.set('mode',$('mode').value);
  /* v83：首屏外壳静态先行、汇总区 spinner 承接（HTML 内置）；切账本/日期时旧数据
     保留 + 状态行小转圈，不再整页文字「正在读取…」。SWR：同参数 60 秒缓存先渲染。 */
  const cacheKey='fin:'+q.toString();
  if(!data){
    const cached=window.hpCache?.get(cacheKey);
    if(cached){data=cached;modeInit=true;$('mode').value=data.mode;$('from').value=data.from;$('to').value=data.to;render()}
  }else{
    notice('');window.hpSpin?.show($('notice'),{inline:true});
  }
  try{
    const res=await fetch(API+'?'+q,{headers:{accept:'application/json'}});
    const body=await res.json().catch(()=>null);
    if(res.status===401){$('login').hidden=false;$('book').hidden=true;notice(t('请先登录员工后台。','Sign in to the staff portal first.'),true);return}
    if(!res.ok||!body)throw Error(body?.error||res.status);
    data=body;modeInit=true;window.hpCache?.set(cacheKey,body);
    $('login').hidden=true;$('book').hidden=false;notice('');
    $('mode').value=data.mode;$('from').value=data.from;$('to').value=data.to;
    render();
  }catch(e){
    if(!data)$('kpis').replaceChildren(el('p',t('暂无数据。','No data.')));
    notice(t('读取失败：','Failed to load: ')+e.message,true);
  }finally{window.hpSpin?.hide($('notice'))}
}
/* B-03：切换走 hpI18n.set（持久化 + 广播 hp-lang-change）；静态文案由 hpI18n.apply
   按 [data-zh][data-en] 交换，本页只重渲染动态部分，账本/日期范围状态不丢。 */
function applyLang(){
  $('lang').textContent=en?'中文':'English';
  document.documentElement.lang=en?'en':'zh-Hans';
  render();
}
$('lang').onclick=()=>{
  const next=en?'zh':'en';
  if(window.hpI18n)window.hpI18n.set(next);else{en=next==='en';applyLang()}
};
window.addEventListener('hp-lang-change',e=>{en=e.detail.lang==='en';applyLang()});
applyLang();
$('refresh').onclick=sync;
$('mode').onchange=()=>{modeInit=true;sync()};
$('from').onchange=$('to').onchange=sync;
(()=>{ /* 默认近 7 日（含今日，迪拜日） */
  const dubai=new Date(Date.now()+4*3600000);
  const iso=d=>d.toISOString().slice(0,10);
  $('to').value=iso(dubai);$('from').value=iso(new Date(dubai.getTime()-6*86400000));
  sync();
})();
