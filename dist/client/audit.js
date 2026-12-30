'use strict';
/* v54 操作日志页（仅老板/店长）：按人/角色/模块/对象/时间筛选、关键词搜索、
   导出 CSV、敏感操作红标置顶。日志只增不删，本页无删除入口。 */
(function(){
  const $=id=>document.getElementById(id);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ROLE={owner:'老板',manager:'店长',cashier:'收银',waiter:'服务员',cashier_waiter:'收银兼服务员',kitchen:'厨房',marketing:'营销',guest:'顾客'};
  const MODULE={order:'订单',reservation:'预约',settlement:'收款/退款',table:'桌台',menu:'菜单',settings:'营业设置',staff:'员工',auth:'登录退出',marketing:'营销',knowledge:'知识库',coupon:'优惠券'};
  const SOURCE={backend:'后台',miniapp:'小程序',bot:'Bot'};
  let offset=0,total=0;
  function params(){
    const p=new URLSearchParams();
    const put=(k,v)=>{if(v)p.set(k,v)};
    put('q',$('fQ').value.trim());put('actor',$('fActor').value);put('role',$('fRole').value);
    put('module',$('fModule').value);put('object',$('fObject').value.trim());
    const dubai=v=>v?Date.parse(v+':00+04:00'):null;
    const from=dubai($('fFrom').value),to=dubai($('fTo').value);
    if(from)put('from',String(from));if(to)put('to',String(to));
    if($('fSensitive').checked){p.set('sensitive','1');p.set('pin','1')}
    return p;
  }
  function row(r){
    const who=esc(r.actor_label||r.actor)+(r.actor_role?'（'+esc(ROLE[r.actor_role]||r.actor_role)+'）':'');
    const change=(r.old_value||r.new_value)
      ?'<span class="audit-change"><span><small>旧值</small>'+esc(r.old_value||'—')+'</span><span aria-hidden="true">→</span><span><small>新值</small>'+esc(r.new_value||'—')+'</span></span>':'';
    return '<tr'+(r.sensitive?' class="sensitive"':'')+'><td>'+esc(r.dubai_time)+'</td><td>'+who
      +'<br><small>'+esc(r.actor)+'</small></td><td>'+esc(MODULE[r.module]||r.module)+'</td><td>'+esc(r.action)
      +(r.sensitive?'<span class="audit-badge">敏感</span>':'')+'</td><td>'+esc(r.object_label||r.entity_id)
      +'</td><td>'+esc(r.field||'')+'</td><td>'+change+(r.note?'<br><small>'+esc(r.note)+'</small>':'')
      +'</td><td>'+esc(SOURCE[r.source]||r.source)+'</td><td>'+esc(r.result)+'</td></tr>';
  }
  async function load(reset){
    /* v83：筛选外壳静态先行，表格区用品牌 spinner 承接，不再整段空白等待。 */
    if(reset){offset=0;$('auditRows').innerHTML='<tr><td colspan="9">'+(window.hpSpin?.html||'')+'</td></tr>'}
    const p=params();p.set('limit','100');p.set('offset',String(offset));
    const r=await fetch('/api/operations/audit?'+p);
    if(r.status===401){$('auditStatus').innerHTML='请先<a href="/staff-login?next=audit">员工登录</a>。';return}
    if(r.status===403){$('auditStatus').textContent='操作日志仅老板/店长可查看。';return}
    if(!r.ok){$('auditStatus').innerHTML='加载失败（筛选条件保留）。<button type="button" id="auditRetry">重试</button>';
      $('auditRetry').onclick=()=>load(true);return}
    const d=await r.json();total=d.total;
    $('auditStatus').textContent='全角色编辑行为记录 · 只增不删 · 迪拜时间';
    $('auditPanel').hidden=false;
    $('auditRows').insertAdjacentHTML('beforeend',d.events.map(row).join('')||'<tr><td colspan="9">无符合条件的记录，可放宽筛选（清空关键词/日期）后重试</td></tr>');
    offset+=d.events.length;
    $('auditCount').textContent='共 '+total+' 条，已显示 '+Math.min(offset,total)+' 条 · 只增不删 · 敏感操作红标 · 导出 CSV 按当前筛选（服务端限制）';
    $('auditMore').hidden=offset>=total;
    const sel=$('fActor');
    if(sel.options.length<=1)for(const a of d.actors){
      const o=document.createElement('option');o.value=a.actor;
      o.textContent=(a.label||a.actor)+(a.role?'（'+(ROLE[a.role]||a.role)+'）':'');
      sel.append(o);
    }
  }
  $('auditFilters').addEventListener('submit',ev=>{ev.preventDefault();load(true)});
  $('auditMore').addEventListener('click',()=>load(false));
  $('auditExport').addEventListener('click',()=>{
    location.href='/api/operations/audit/export?'+params();
  });
  load(true);
})();
