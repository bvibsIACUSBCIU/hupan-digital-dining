'use strict';
/* v52 角色导航：按角色只显示有权模块 + 待办徽标。服务端权限为准，这里只做收敛展示。 */
(function(){
  const HOMES={owner:['老板驾驶舱','/operations'],manager:['店长指挥台','/operations'],
    cashier:['收银台','/operations'],waiter:['服务员桌台地图','/tables'],
    cashier_waiter:['收银兼服务员双模式','/operations'],kitchen:['厨房 KDS 出餐屏','/operations'],
    marketing:['营销工作台','/marketing']};
  const LINKS={
    owner:[['驾驶舱','/operations','ops'],['桌台','/tables','tables'],['收银日结','/settlement','settle'],['预约','/reservations','res'],['菜单','/launch#products'],['营业设置','/launch#settings'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty'],['营销','/marketing','mkt'],['青瓷知识','/operations#knowledge'],['员工','/staff'],['操作日志','/audit']],
    manager:[['指挥台','/operations','ops'],['桌台','/tables','tables'],['收银日结','/settlement','settle'],['预约','/reservations','res'],['菜单','/launch#products'],['营业设置','/launch#settings'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty'],['营销','/marketing','mkt'],['青瓷知识','/operations#knowledge'],['员工','/staff'],['操作日志','/audit']],
    cashier:[['收银台','/operations','ops'],['收款日结','/settlement','settle'],['桌台','/tables','tables'],['预约','/reservations','res'],['菜单售罄/改价','/launch#products'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']],
    waiter:[['桌台地图','/tables','tables'],['订单核单','/operations','ops'],['收款登记','/settlement','settle'],['预约','/reservations','res'],['菜单售罄/改价','/launch#products'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']],
    cashier_waiter:[['收银台模式','/operations','ops'],['桌台模式','/tables','tables'],['收款日结','/settlement','settle'],['预约','/reservations','res'],['菜单售罄/改价','/launch#products'],['CRM','/launch#crm'],['会员优惠','/launch#loyalty']],
    kitchen:[['厨房 KDS','/operations','ops'],['售罄标记','/launch#products']],
    marketing:[['营销工作台','/marketing','mkt'],['知识草稿','/operations#knowledge'],['发券','/launch#loyalty'],['菜单查看','/launch#products']]
  };
  const style=document.createElement('style');
  style.textContent='.hp-role-nav{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 16px;background:#24382f;color:#fff;position:sticky;top:0;z-index:50}'
    +'.hp-role-nav strong{margin-right:8px;font-size:14px}.hp-role-nav a{color:#dce8df;text-decoration:none;padding:6px 10px;border:1px solid #4a6557;border-radius:999px;font-size:13px;min-height:44px;display:inline-flex;align-items:center}'
    +'.hp-role-nav a[aria-current="page"]{background:#e8b34b;color:#24382f;border-color:#e8b34b;font-weight:700}'
    +'.hp-badge{background:#c0392b;color:#fff;border-radius:999px;padding:0 7px;margin-left:6px;font-size:12px;font-weight:700}'
    +'@media(max-width:720px){.hp-role-nav{position:fixed;left:0;right:0;bottom:0;top:auto;flex-wrap:nowrap;overflow-x:auto;padding:8px 10px calc(8px + env(safe-area-inset-bottom));box-shadow:0 -2px 12px #0003}'
    +'.hp-role-nav strong{display:none}.hp-role-nav a{flex:none;min-height:44px;padding:10px 14px}'
    +'body{padding-bottom:76px}}';
  document.head.append(style);
  async function badges(role){
    const out={};
    try{
      if(role!=='marketing'){
        const r=await fetch('/api/operations/overview');if(r.ok){const d=await r.json();
          const st={};for(const s of d.stats||[])st[s.kind+':'+s.status]=Number(s.count)||0;
          const orders=d.orders||[];
          out.ops=(st['orders:submitted']||0)+(st['orders:reviewed']||0)+(st['orders:preparing']||0)+(st['orders:ready']||0);
          out.tables=orders.filter(o=>o.status==='ready'&&!o.delivered_at).length;
          out.settle=orders.filter(o=>o.status==='ready'&&o.delivered_at&&!o.settled).length;
          out.res=st['reservations:submitted']||0;
        }
      }else{
        const r=await fetch('/api/marketing/campaigns');if(r.ok){const d=await r.json();
          out.mkt=(d.campaigns||[]).filter(c=>c.status==='draft').length;}
      }
    }catch{}
    return out;
  }
  async function init(){
    let me;try{const r=await fetch('/api/staff/me');if(!r.ok)return;me=await r.json()}catch{return}
    const role=me.staff?.role;if(!LINKS[role])return;
    const nav=document.createElement('nav');nav.className='hp-role-nav';nav.setAttribute('aria-label','角色导航');
    const home=HOMES[role];
    nav.innerHTML='<strong>'+home[0]+'</strong>'+LINKS[role].map(([label,href,key])=>
      '<a href="'+href+'"'+(location.pathname===href.split('#')[0]&&(!href.includes('#')||location.hash===href.slice(href.indexOf('#')))?' aria-current="page"':'')
      +(key?' data-badge="'+key+'"':'')+'>'+label+'</a>').join('');
    document.body.prepend(nav);
    const counts=await badges(role);
    for(const a of nav.querySelectorAll('[data-badge]')){
      const n=counts[a.dataset.badge];if(n>0)a.insertAdjacentHTML('beforeend','<span class="hp-badge">'+n+'</span>');
    }
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
