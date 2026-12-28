'use strict';
const freshQ=()=>({history:[],busy:false});
let Q=freshQ();

const prompts=()=>[
 T('Table for 2 tomorrow at 19:00','明天 2 位，19:00 有位吗？'),
 T('Opening hours today','今天的营业时间'),
 T('How much is Peking duck?','北京烤鸭多少钱？'),
 T('Dinner for 4, AED 1,500','四位晚餐，预算 1500 迪拉姆'),
 T('Blue and white porcelain','青花瓷的故事')
];

async function askQ(value){
 const message=String(value||'').trim();
 if(!message||Q.busy)return;
 if(!S.user){render();return}
 const state=Q;
 const history=state.history.filter(x=>x.reply&&!x.lookup&&!x.handoff).slice(-2)
  .map(x=>({role:'user',content:x.message}));
 const item={message};
 state.history=[...state.history.slice(-5),item];
 state.busy=true;render();
 try{
  const {response,data}=await fetchTimeout('/api/qingci/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message,history})},32000,async response=>({response,data:await response.json()}));
  if(state!==Q)return;
  if(response.status===401){
   resetGuest();
   if(S.page==='ai')loginPage('ai');else render();
   return;
  }
  if(!response.ok)throw Error(data.error);
  item.reply=data.reply;item.sources=data.sources;item.booking=data.booking;
  item.handoff=data.handoff;item.lookup=data.kind==='lookup';
 }catch(e){item.error=e.name==='AbortError'?'timeout':e.message||'unavailable'}
 finally{
  state.busy=false;
  if(Q===state&&S.page==='ai'){
   render();document.getElementById('qreply')?.scrollIntoView({block:'nearest'});
  }
 }
}

function chooseQTime(index){
 const query=Q.history.at(-1)?.booking,time=query?.times[index];
 if(!time||!S.user||Q.busy)return;
 book('casual',{date:query.date,guests:query.guests,time});
}
function qAnswer(item,current){
 const waiting=current&&Q.busy;
 const error=item.error==='ai_limit'?T('Daily AI limit reached. You can still look up dishes and booking times.','今日模型额度已用完，仍可查询菜品和预约时段。'):
  item.error==='timeout'?T('The connection is taking too long. Please try again.','网络响应超时，请重试。'):
  T('Unable to check now. Please contact the restaurant.','暂时无法查询，请直接联系餐厅。');
 const times=current&&item.booking?.times;
 return `<article class="q-turn" ${current?'id="qreply" aria-live="polite"':''}>
  <div class="qq">${E(item.message)}</div>
  <div class="q-model-reply">${waiting?T('Checking…','正在查询…'):E(item.reply||error)}</div>
  ${item.sources?.length?'<small class="q-source">'+T('References · ','参考资料 · ')+item.sources.map(E).join(' / ')+'</small>':''}
  ${times?.length?`<div class="qs q-times">${times.map((time,i)=>btn(E(time),['chooseQTime',i],'outline')).join('')}</div>
    <small>${T('Select a time to review your request.','点选时间，进入订位页核对。')}</small>`:''}
  ${current&&(item.handoff||item.error)?contactLinks():''}
 </article>`;
}
function ai(){
 const intro=`<div class="qhero"><small>HU PAN　 /　 DUBAI</small><h1>${T('Qingci · 青瓷','青瓷 · Qingci')}</h1>
  <div>${T('Your dining concierge','湖畔用餐管家')}</div></div>`;
 if(!S.user)return `<section class="qing">${intro}<div class="qbody" id="qsignin">
  <h2>${T('Sign in to chat with Qingci','登录后与青瓷对话')}</h2>
  <p>${T('Browse the menu without signing in, or contact our team.','无需登录即可浏览菜单，也可直接联系餐厅。')}</p>
  ${btn(T('Sign in with Telegram','使用 Telegram 登录'),['loginPage','ai'],'primary',true)}${contactLinks()}</div></section>`;
 return `<section class="qing">${intro}<div class="qbody">
  <div class="row"><b>${T('How can I help?','想了解什么？')}</b>
   <button type="button" class="textbtn" ${actionAttrs('restartQ')}>${T('Start over','重新开始')}</button></div>
  <p>${T('Ask about a dish, opening hours or a table. Include your date and party size for availability.',
   '可以查菜价、营业时间和可预约时段。订位请告诉我日期和人数。')}</p>
  <div class="qs">${prompts().map((x,i)=>'<button type="button" '+(Q.busy?'disabled ':'')+actionAttrs(['askPrompt',i])+'>'+E(x)+'</button>').join('')}</div>
  ${Q.history.map((item,i)=>qAnswer(item,i===Q.history.length-1)).join('')}
  <form id="qing-form">
   <input required ${Q.busy?'disabled':''} maxlength="600" name="query" autocomplete="off" aria-label="${T('Ask Qingci','问青瓷')}" placeholder="${T('Ask Qingci…','问问青瓷…')}">
   <button ${Q.busy?'disabled':''}>${T('Send','发送')}</button>
  </form>
  <small>${T('Confirm allergies with staff. Please leave private details out of chat.','过敏及饮食限制请与店员核实。请勿在对话中填写个人隐私信息。')}</small>
  <div class="qs q-links">${btn(T('Menu','菜单'),"openMenu",'outline')}${btn(T('Reserve','订位'),"book",'outline')}
   <a class="btn outline" href="https://wa.me/971585886266" target="_blank" rel="noopener">${T('Contact staff','联系店员')}</a>
  </div></div></section>`;
}
