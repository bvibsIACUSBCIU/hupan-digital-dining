'use strict';
const $=i=>document.getElementById(i);let lang='zh',data,me;const t=(zh,en)=>lang==='zh'?zh:en;const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const role=k=>({owner:t('老板','Owner'),manager:t('店长','Manager'),cashier_waiter:t('收银兼服务员','Cashier & waiter'),waiter:t('服务员','Waiter'),cashier:t('收银','Cashier'),kitchen:t('厨房','Kitchen'),marketing:t('营销','Marketing')})[k]||k;
async function api(path,body){const r=await fetch('/api/staff/'+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const x=await r.json();if(!r.ok)throw Error(x.error||'request_failed');return x}
function toast(m){$('toast').textContent=m;$('toast').hidden=false;setTimeout(()=>$('toast').hidden=true,3000)}
async function refresh(){data=await api('members');draw()}
function draw(){if(!data)return;
 $('members').innerHTML=data.members.map(m=>{const self=m.user_id===me.id,locked=me.role==='manager'&&['owner','manager'].includes(m.role);return '<div class="entry"><div><strong>'+esc(m.label||m.telegram_name||m.user_id)+'</strong><small>'+esc(m.user_id)+' · '+esc(role(m.role))+' · '+(m.enabled?t('已授权','Active'):t('已停用','Disabled'))+(self?' · '+t('本人','You'):'')+(locked?' · '+t('受保护：店长不可修改老板/同级店长','Protected: managers cannot edit owner/peers'):'')+'</small></div><div class="actions">'+(self||locked?'':'<button class="tertiary" data-edit="'+esc(m.user_id)+'">'+t('修改','Edit')+'</button>')+(self||locked||!m.enabled?'':'<button class="tertiary" data-disable="'+esc(m.user_id)+'">'+t('停用','Disable')+'</button>')+'</div></div>'}).join('');
 $('logs').innerHTML=data.logs.map(x=>'<div class="entry"><div>'+esc(x.action)+' · '+esc(x.target)+'<small>'+esc(x.actor)+' · '+esc(new Date(x.created_at).toLocaleString('en-AE',{timeZone:'Asia/Dubai'}))+'</small></div></div>').join('')}
$('memberForm').onsubmit=async e=>{e.preventDefault();const id=$('id').value.trim(),name=$('name').value.trim(),r=$('role').value;
 const existing=data?.members.find(m=>m.user_id===id);
 const impact=existing&&existing.role!==r
  ?t('角色变更：','Role change: ')+role(existing.role)+' → '+role(r)+t('。影响：该员工现有会话立即失效，须重新登录；权限按新角色，历史日志保留。',' Impact: current sessions are revoked; they must sign in again under the new role; history is kept.')
  :t('影响：授权后该员工用本人 Telegram 登录；改角色/停用会使其会话失效。',' Impact: they sign in with their own Telegram; role changes/disable revoke sessions.');
 if(!await hpConfirm(t('确认把此账号授权为：','Authorize this account as: ')+role(r)+' · '+id+(r==='owner'?t('（老板拥有全部权限）',' (owner has full access)'):'')+'\n'+impact))return;e.submitter.disabled=true;try{await api('members',{id,label:name,role:r});e.target.reset();await refresh();toast(t('已保存员工权限；该员工须重新登录','Staff permissions saved; the employee must sign in again'))}catch{toast(t('授权失败，检查数字 ID 或权限','Authorization failed. Check the numeric ID or permission.'))}finally{e.submitter.disabled=false}};
$('members').onclick=async e=>{const edit=e.target.closest('[data-edit]'),dis=e.target.closest('[data-disable]');
 if(edit){const m=data.members.find(x=>x.user_id===edit.dataset.edit);$('id').value=m.user_id;$('name').value=m.label;$('role').value=m.role;$('memberForm').scrollIntoView({behavior:'smooth'});return}
 if(!dis||!await hpConfirm(t('停用后该员工会话立即失效、无法访问后台，历史日志保留。确认停用？','Disable? Sessions are revoked immediately; audit history is kept.')))return;
 try{await api('disable',{id:dis.dataset.disable});await refresh();toast(t('账号已停用','Employee disabled'))}
 catch(err){toast(err.message==='last_owner'?t('至少要保留一位启用的老板','At least one active owner must remain'):t('停用失败','Unable to disable'))}};
$('lang').onclick=()=>{lang=lang==='zh'?'en':'zh';$('lang').textContent=lang==='zh'?'EN':'中文';document.querySelectorAll('[data-zh]').forEach(e=>e.textContent=e.dataset[lang]);draw()};
$('logout').onclick=async()=>{await api('logout',{}).catch(()=>{});location.replace('/staff-login')};
api('me').then(async x=>{if(!x.permissions.includes('staff'))throw Error('owner_required');me=x.staff;$('status').textContent=me.role==='manager'?t('店长已授权 · 可管理下级员工，不可动老板/同级店长','Manager authorized · manages junior staff only'):t('老板已授权','Owner authorized');if(me.role==='manager')for(const o of $('role').options)o.hidden=['owner','manager'].includes(o.value);await refresh();$('locked').hidden=true;$('studio').hidden=false}).catch(e=>{$('status').textContent=t('需要老板/店长权限','Owner/manager authorization required');$('reason').textContent=e.message==='owner_required'?t('此角色无法管理人员。','This role cannot manage employees.'):t('请先登录。','Please sign in.')});
