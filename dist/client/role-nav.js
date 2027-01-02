'use strict';
/* v59 岗位外壳（批次1建立，批次2沿用）：电脑左侧岗位导航 / 手机常用入口+更多，收敛各页旧入口为一套。
   服务端权限为准，这里只按角色展示有权模块；保留 next/order/hash 深链原样。
   同时提供弹层栈（返回先关层、恢复焦点、滚动锁）、离线横幅、快捷键守卫、统一状态组件。 */
(function(){
  /* v81 命名统一（Beta 2026-12-31）：胶囊统一品牌名「Hupan 经营后台」，角色身份作副标题小字保留。 */
  const ROLE_NAMES={owner:'老板',manager:'店长',deputy_manager:'副店长',supervisor:'主管',
    deputy_supervisor:'副主管',lead:'领班',cashier:'收银',waiter:'服务员',
    cashier_waiter:'收银兼服务员',kitchen:'厨房',marketing:'营销'};
  const GROUPS={
    owner:[['门店运营',[['经营概览','/operations','ops'],['桌台管理','/tables','tables'],['预约管理','/reservations','res'],['收银与日结','/settlement','settle'],['代录订单','/?staff=1&view=menu']]], /* v80：老板与店长同级全权，入口与店长一致 */
      ['顾客与营销',[['营销内容','/marketing','mkt'],['青瓷知识','/operations#knowledge'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]],
      ['门店管理',[['菜单管理','/launch#products'],['营业设置','/launch#settings'],['财务中心','/finance','fin'],['员工与权限','/staff'],['操作日志','/audit']]]],
    manager:[['门店运营',[['指挥台','/operations','ops'],['桌台管理','/tables','tables'],['预约管理','/reservations','res'],['收银与日结','/settlement','settle'],['代录订单','/?staff=1&view=menu']]],
      ['顾客与营销',[['营销内容','/marketing','mkt'],['青瓷知识','/operations#knowledge'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]],
      ['门店管理',[['菜单管理','/launch#products'],['营业设置','/launch#settings'],['财务中心','/finance','fin'],['员工与权限','/staff'],['操作日志','/audit']]]],
    deputy_manager:[['门店运营',[['指挥台','/operations','ops'],['桌台管理','/tables','tables'],['预约管理','/reservations','res'],['收银与日结','/settlement','settle'],['代录订单','/?staff=1&view=menu']]],
      ['顾客与营销',[['营销内容','/marketing','mkt'],['青瓷知识','/operations#knowledge'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]],
      ['门店管理',[['菜单管理','/launch#products'],['操作日志','/audit']]]],
    supervisor:[['门店服务',[['桌台地图','/tables','tables'],['订单核单','/operations','ops'],['预约','/reservations','res'],['代录订单','/?staff=1&view=menu']]],
      ['收银与菜单',[['收款登记','/settlement','settle'],['菜单售罄/改价','/launch#products']]],
      ['顾客服务',[['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]]],
    deputy_supervisor:[['门店服务',[['桌台地图','/tables','tables'],['订单核单','/operations','ops'],['预约','/reservations','res'],['代录订单','/?staff=1&view=menu']]],
      ['收银与菜单',[['收款登记','/settlement','settle'],['菜单售罄/改价','/launch#products']]],
      ['顾客服务',[['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]]],
    lead:[['门店服务',[['桌台地图','/tables','tables'],['订单核单','/operations','ops'],['预约','/reservations','res'],['代录订单','/?staff=1&view=menu']]],
      ['菜单与顾客',[['菜单售罄/改价','/launch#products'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]]],
    cashier:[['收银工作',[['收银台','/operations','ops'],['收款日结','/settlement','settle'],['代录订单','/?staff=1&view=menu']]],
      ['门店服务',[['桌台','/tables','tables'],['预约','/reservations','res'],['菜单售罄/改价','/launch#products']]],
      ['顾客服务',[['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]]],
    waiter:[['门店服务',[['桌台地图','/tables','tables'],['订单核单','/operations','ops'],['预约','/reservations','res'],['代录订单','/?staff=1&view=menu']]],
      ['收银与菜单',[['收款登记','/settlement','settle'],['菜单售罄/改价','/launch#products']]],
      ['顾客服务',[['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]]],
    cashier_waiter:[['双模式',[['收银台模式','/operations','ops'],['桌台模式','/tables','tables'],['收款日结','/settlement','settle'],['代录订单','/?staff=1&view=menu']]],
      ['门店服务',[['预约','/reservations','res'],['菜单售罄/改价','/launch#products']]],
      ['顾客服务',[['CRM','/launch#crm'],['会员优惠','/launch#loyalty']]]],
    kitchen:[['厨房',[['厨房 KDS','/operations','ops'],['售罄标记','/launch#products']]]],
    marketing:[['营销',[['营销工作台','/marketing','mkt'],['知识草稿','/operations#knowledge'],['发券','/launch#loyalty'],['菜单查看','/launch#products']]]]
  };
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const layers=[];
  function syncLayerUi(){
    document.body.classList.toggle('hp-scroll-lock',layers.length>0);
    const back=window.Telegram?.WebApp?.BackButton;
    if(back){try{layers.length?back.show():back.hide()}catch{}}
  }
  function pushLayer(close){
    const entry={close,focus:document.activeElement};
    layers.push(entry);syncLayerUi();
    return ()=>{const i=layers.indexOf(entry);if(i>=0)layers.splice(i,1);syncLayerUi();
      if(entry.focus&&document.contains(entry.focus))entry.focus.focus?.({preventScroll:true})};
  }
  function closeTopLayer(){const top=layers[layers.length-1];if(top){top.close();return true}return false}
  try{window.Telegram?.WebApp?.BackButton?.onClick?.(()=>closeTopLayer())}catch{}
  function shortcutBlocked(e){
    if(e.metaKey||e.ctrlKey||e.altKey||e.isComposing||e.keyCode===229)return true;
    if(document.querySelector('dialog[open]'))return true;
    const el=document.activeElement;
    return !!el&&(el.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(el.tagName));
  }
  function stateHtml(kind,title,message,actionsHtml){
    return '<div class="hp-state" data-kind="'+esc(kind)+'" role="'+(kind==='error'||kind==='conflict'?'alert':'status')+'">'
      +(title?'<strong>'+esc(title)+'</strong>':'')+(message?'<p>'+esc(message)+'</p>':'')
      +(actionsHtml?'<div class="hp-state-actions">'+actionsHtml+'</div>':'')+'</div>';
  }
  let offlineBar=null;
  function paintOffline(){
    if(!offlineBar){
      offlineBar=document.createElement('div');offlineBar.className='hp-offline-bar';offlineBar.setAttribute('role','alert');
      offlineBar.innerHTML='<span>当前离线，显示的是上次快照；收款/审批等写操作请恢复网络后先刷新核对。</span>';
      document.body.prepend(offlineBar);
    }
    offlineBar.hidden=navigator.onLine;
  }
  window.addEventListener('offline',paintOffline);
  window.addEventListener('online',paintOffline);
  window.hpShell={pushLayer,closeTopLayer,shortcutBlocked,stateHtml,
    get layerCount(){return layers.length}};
  function markCurrent(root){
    const links=[...root.querySelectorAll('a.hp-shell-link')];
    let best=null,bestScore=-1;
    for(const a of links){
      const u=new URL(a.getAttribute('href'),location.origin);
      if(u.pathname!==location.pathname)continue;
      const score=u.hash?(u.hash===location.hash?2:-1):(location.hash?0:1);
      if(score>bestScore){bestScore=score;best=a}
    }
    for(const a of links){
      if(a===best)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    }
    return best;
  }
  async function badges(role){
    const out={};
    try{
      if(role!=='marketing'){
        const r=await fetch('/api/operations/overview');if(r.ok){const d=await r.json();
          const st={};for(const s of d.stats||[])st[s.kind+':'+s.status]=Number(s.count)||0;
          const orders=d.orders||[];
          out.ops=(st['orders:submitted']||0)+(st['orders:reviewed']||0)+(st['orders:preparing']||0)+(st['orders:ready']||0);
          out.tables={n:orders.filter(o=>o.status==='ready'&&!o.delivered_at).length,page:true};
          out.settle={n:orders.filter(o=>o.status==='ready'&&o.delivered_at&&!o.settled).length,page:true};
          out.res=st['reservations:submitted']||0;
        }
      }else{
        const r=await fetch('/api/marketing/campaigns');if(r.ok){const d=await r.json();
          out.mkt=(d.campaigns||[]).filter(c=>c.status==='draft').length;}
      }
    }catch{}
    return out;
  }
  let shellKey='';
  function removeShell(){
    document.querySelectorAll('.hp-shell-nav,.hp-shell-sheet,.hp-topbar').forEach(el=>el.remove());
    document.body.classList.remove('hp-shell');shellKey='';
  }
  function renderShell(me){
    const role=me.staff?.role;if(!GROUPS[role])return false;
    const key=role+'|'+(me.staff?.label||'');
    if(key===shellKey)return true;
    removeShell();shellKey=key;
    const flat=GROUPS[role].flatMap(([,links])=>links);
    const nav=document.createElement('nav');
    nav.className='hp-shell-nav';nav.setAttribute('aria-label','岗位导航');
    const linkHtml=([label,href,key])=>'<a class="hp-shell-link" href="'+esc(href)+'"'+(key?' data-badge="'+key+'"':'')+'>'+esc(label)+'</a>';
    nav.innerHTML='<a class="hp-shell-brand" href="'+esc(flat[0][1])+'"><img src="/assets/logo.png" alt="">'
      +'<span><strong>HU PAN</strong><small>湖畔 · DUBAI</small></span></a>'
      +'<p class="hp-shell-role">Hupan 经营后台<small>'+esc(ROLE_NAMES[role]||role)+(me.staff?.label?' · '+esc(me.staff.label):'')+'</small></p>'
      +GROUPS[role].map(([group,links])=>'<p class="hp-shell-group">'+esc(group)+'</p>'+links.map(linkHtml).join('')).join('');
    const sheet=document.createElement('div');
    sheet.className='hp-shell-sheet';sheet.hidden=true;sheet.setAttribute('aria-label','更多入口');
    sheet.innerHTML=flat.slice(4).map(linkHtml).join('');
    /* v105 缺陷3：共用外壳统一提供「退出登录」——此前只有 operations/marketing/
       staff 三页有页内退出钮，桌台/收银/日结/财务/审计/预约/营业设置页无处退出，
       共享 iPad 换账号只能绕 /operations 页顶。侧栏（桌面）与「更多」面板
       （移动端）各放一个，动作与 operations 页内退出同口径：POST
       /api/staff/logout → 清本地会话缓存 → 回员工登录页。 */
    const doLogout=async()=>{
      try{await fetch('/api/staff/logout',{method:'POST'})}catch{}
      try{window.hpAuth?.clear()}catch{}
      location.replace('/staff-login');
    };
    const navLogout=document.createElement('button');
    navLogout.type='button';navLogout.className='hp-shell-link hp-shell-extra hp-shell-logout';navLogout.textContent='退出登录';
    navLogout.addEventListener('click',doLogout);
    const sheetLogout=document.createElement('button');
    sheetLogout.type='button';sheetLogout.className='hp-shell-link hp-shell-logout';sheetLogout.textContent='退出登录';
    sheetLogout.addEventListener('click',doLogout);
    sheet.append(sheetLogout);
    const more=document.createElement('button');
    more.type='button';more.className='hp-shell-more-btn';more.textContent='更多';
    more.setAttribute('aria-expanded','false');
    let releaseSheet=null;
    const closeSheet=()=>{if(sheet.hidden)return;sheet.hidden=true;more.setAttribute('aria-expanded','false');
      const r=releaseSheet;releaseSheet=null;r?.()};
    more.onclick=()=>{
      if(sheet.hidden){sheet.hidden=false;more.setAttribute('aria-expanded','true');
        releaseSheet=pushLayer(closeSheet);sheet.querySelector('a')?.focus()}
      else closeSheet();
    };
    sheet.addEventListener('click',e=>{if(e.target.closest('a'))closeSheet()});
    document.addEventListener('click',e=>{
      if(!sheet.hidden&&!sheet.contains(e.target)&&e.target!==more)closeSheet();
    });
    const style=document.createElement('style');
    style.textContent='@media(max-width:860px){.hp-shell-nav .hp-shell-link.hp-shell-extra{display:none}}';
    document.head.append(style);
    nav.querySelectorAll('a.hp-shell-link').forEach((a,i)=>{if(i>=4)a.classList.add('hp-shell-extra')});
    if(flat.length>4)nav.append(more);
    nav.append(navLogout);
    document.body.prepend(sheet);
    document.body.prepend(nav);
    document.body.classList.add('hp-shell');
    /* v64 统一顶栏（参考图结构）：门店名 + 测试环境徽标 + 迪拜时间；营业状态不在此断言，以营业设置为准。 */
    const topbar=document.createElement('div');
    topbar.className='hp-topbar';
    topbar.innerHTML='<span class="hp-topbar-store"><strong>HU PAN</strong> 湖畔 · Dubai Creek Harbour</span>'
      +'<span class="hp-topbar-badge">测试环境</span>'
      +'<span class="hp-topbar-clock" data-hp-clock></span>';
    nav.after(topbar);
    const clockEl=topbar.querySelector('[data-hp-clock]');
    const tick=()=>{clockEl.textContent=new Date().toLocaleString('zh-CN',{timeZone:'Asia/Dubai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' 迪拜'};
    tick();setInterval(tick,30000);
    const remark=()=>{
      /* 全局唯一当前项：手机上当前入口在「更多」里时高亮更多面板那份，桌面高亮左导航。 */
      const mobile=window.matchMedia('(max-width:860px)').matches;
      const navBest=markCurrent(nav);
      const inSheet=mobile&&navBest?.classList.contains('hp-shell-extra');
      if(inSheet){navBest.removeAttribute('aria-current');markCurrent(sheet)}
      else sheet.querySelectorAll('[aria-current]').forEach(a=>a.removeAttribute('aria-current'));
    };
    window.addEventListener('resize',remark);
    remark();
    window.addEventListener('hashchange',remark);
  }
  async function paintBadges(role){
    const counts=await badges(role);
    for(const a of document.querySelectorAll('.hp-shell-nav [data-badge],.hp-shell-sheet [data-badge]')){
      const v=counts[a.dataset.badge];const n=typeof v==='object'&&v?v.n:v;
      if(n>0)a.insertAdjacentHTML('beforeend','<span class="hp-badge"'+(v?.page?' title="本页计数"':'')+'>'+n+'</span>');
    }
  }
  /* v81：外壳改走全站共享会话引导（auth-gate.js）——命中会话缓存先同步渲染外壳，
     再以共享 verify() 的实时结果校正；401 时撤下乐观渲染的外壳。 */
  async function init(){
    if(location.pathname==='/staff-login')return;
    const cached=window.hpAuth?.cached;
    if(cached)renderShell({staff:cached});
    let res;try{res=await window.hpAuth.verify()}catch{if(!cached)removeShell();return}
    if(!res.ok){if(res.status===401||!cached)removeShell();return}
    const me=res.body;
    if(!renderShell(me))return;
    paintBadges(me.staff.role);
  }
  /* v83：脚本标签已前移到 <body> 后第一位（各管理页统一），body 存在即刻同步建壳，
     不再等 DOMContentLoaded——录屏实证旧口径下外壳最后才蹦出、切页整页重排。
     init() 在首个 await 前先用会话缓存 renderShell，外壳成为首绘的一部分。 */
  if(document.body)init();else document.addEventListener('DOMContentLoaded',init);
  paintOffline();

  /* v70 统一语言机制：偏好存 localStorage hpLang；[data-zh][data-en] 单语切换。
     各页原有切换钮继续管本页动态文案，本机制负责静态文案与跨页偏好一致。 */
  const hpI18n={
    get lang(){try{return localStorage.getItem('hpLang')||'zh'}catch{return 'zh'}},
    apply(root){
      const l=this.lang;
      (root||document).querySelectorAll('[data-zh][data-en]').forEach(el=>{el.textContent=el.dataset[l]});
      document.documentElement.lang=l==='en'?'en':'zh-CN';
    },
    set(l){try{localStorage.setItem('hpLang',l)}catch{} this.apply();
      window.dispatchEvent(new CustomEvent('hp-lang-change',{detail:{lang:l}}));}
  };
  window.hpI18n=hpI18n;
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>hpI18n.apply());
  else hpI18n.apply();
})();
