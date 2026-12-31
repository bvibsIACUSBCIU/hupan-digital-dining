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
  item.reply=data.reply;item.sources=data.sources;item.booking=data.booking;item.dishes=data.dishes;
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

// Render the model's Markdown safely: escape first, then headings/bold/lists.
function qMarkdown(text){
 const inline=t=>E(t).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*]+)\*/g,'<em>$1</em>');
 const out=[];let list=null;
 const closeList=()=>{if(list){out.push('</'+list+'>');list=null}};
 for(const raw of String(text||'').split('\n')){
  const line=raw.trim();
  if(!line){closeList();continue}
  if(/^-{3,}$/.test(line)){closeList();out.push('<hr>');continue}
  const head=line.match(/^#{1,6}\s+(.*)$/);
  if(head){closeList();out.push('<h3>'+inline(head[1])+'</h3>');continue}
  const item=line.match(/^[-*·]\s+(.*)$/)||line.match(/^\d+[.、)]\s+(.*)$/);
  if(item){if(list!=='ul'){closeList();out.push('<ul>');list='ul'}out.push('<li>'+inline(item[1])+'</li>');continue}
  closeList();out.push('<p>'+inline(line)+'</p>');
 }
 closeList();
 return out.join('');
}
function qDishCards(item,index){
 const rows=(item.dishes||[]).map(({id,qty})=>{
  const i=menu.findIndex(d=>d.id===id),d=menu[i];
  return d?{d,i,qty:Math.min(30,Math.max(1,Number(qty)||1))}:null;
 }).filter(Boolean);
 if(!rows.length)return '';
 const total=rows.reduce((sum,{d,qty})=>sum+d.priceFils*qty,0);
 return '<div class="q-dishes">'+rows.map(({d,i,qty})=>
  '<article class="q-dish"><button type="button" class="q-dish-photo" '+actionAttrs(['selectDish',i])+' aria-label="'+E(tm(d,'name'))+'">'+picture(d)+'</button>'+
  '<div class="q-dish-body"><b>'+E(tm(d,'name'))+'</b><span>'+(qty>1?'× '+qty+' · ':'')+amount(d.priceFils*qty)+'</span></div>'+
  '<button type="button" class="plus-dish" aria-label="'+T('Add ','加入')+E(tm(d,'name'))+'" '+actionAttrs(['add',i])+'>'+icon('plus')+'</button></article>').join('')+
  '<div class="q-dishes-foot"><span>'+T('Recommended total ','推荐合计 ')+amount(total)+'</span>'+
  btn(T('Order these dishes','去点餐 · 加入购物车'),['addQingDishes',index],'primary')+'</div></div>';
}
function addQingDishes(index){
 const item=Q.history[index];
 if(!item?.dishes?.length)return;
 if(selectionBlocked())return toast(T('Ordering is temporarily unavailable.','暂时无法点餐，请稍后重试。'));
 let added=0;const skipped=[];
 for(const {id,qty} of item.dishes){
  const i=menu.findIndex(d=>d.id===id),d=menu[i];
  if(!d){skipped.push(id);continue}
  const name=tm(d,'name');
  if(!d.available||!d[S.fulfil]){skipped.push(name);continue}
  const want=Math.max(1,Number(qty)||1);
  const line=S.cart[d.id]||{qty:0,note:''};
  const capDish=Math.min(30,d.stock==null?30:d.stock);
  const capTotal=80-qtyTotal();
  const room=Math.max(0,Math.min(capDish-line.qty,capTotal));
  const addQty=Math.min(want,room);
  if(addQty>0){line.qty+=addQty;S.cart[d.id]=line;added+=addQty;if(addQty<want)skipped.push(name)}
  else skipped.push(name);
 }
 if(!added)return toast(T('These dishes are unavailable now.','这些菜品暂时无法点餐。'));
 persist();
 toast(T('Added '+added+' item(s).','已加入 '+added+' 份。')+(skipped.length?T(' Skipped: ',' 跳过：')+[...new Set(skipped)].join('、'):''));
 go('cart');
}
function qAnswer(item,current,index){
 const waiting=current&&Q.busy;
 const error=item.error==='ai_limit'?T('Daily AI limit reached. You can still look up dishes and booking times.','今日模型额度已用完，仍可查询菜品和预约时段。'):
  item.error==='timeout'?T('The connection is taking too long. Please try again.','网络响应超时，请重试。'):
  T('Unable to check now. Please contact the restaurant.','暂时无法查询，请直接联系餐厅。');
 const times=current&&item.booking?.times;
 return `<article class="q-turn" ${current?'id="qreply" aria-live="polite"':''}>
  <div class="qq">${E(item.message)}</div>
  <div class="q-model-reply">${waiting?'<span class="hp-spinner hp-spinner-sm" aria-hidden="true"></span>':item.reply?qMarkdown(item.reply):E(error)}</div>
  ${waiting?'':qDishCards(item,index)}${item.sources?.length?'<small class="q-source">'+T('References · ','参考资料 · ')+item.sources.map(E).join(' / ')+'</small>':''}
  ${times?.length?`<div class="qs q-times">${times.map((time,i)=>btn(E(time),['chooseQTime',i],'outline')).join('')}</div>
    <small>${T('Select a time to review your request.','点选时间，进入订位页核对。')}</small>`:''}
  ${current&&(item.handoff||item.error)?contactLinks():''}
 </article>`;
}
function ai(){
 const intro=`<div class="qhero"><small>HU PAN　 /　 DUBAI</small><h1>${T('Qingci · 青瓷','青瓷 · Qingci')}</h1>
  <div>${T('Your dining concierge','湖畔用餐管家')}</div></div>`;
 /* v95 P1：身份恢复未完成（identityReady=false）时只显示品牌转圈，不先闪
    登录墙。根因见 app.js resolveIdentity 末尾的竞态说明：冷启动会话恢复
    慢或瞬时失败时 S.user 尚为空，旧逻辑只看 S.user 就渲染登录墙，令牌
    其实并未失效。登录墙从此只在身份解析已定案且确无用户时出现。 */
 if(!S.user&&!identityReady)return `<section class="qing">${intro}<div class="qbody"><div class="hp-spinbox" role="status" aria-label="Loading"><span class="hp-spinner"></span></div></div></section>`;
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
  ${Q.history.map((item,i)=>qAnswer(item,i===Q.history.length-1,i)).join('')}
  <form id="qing-form">
   <input required ${Q.busy?'disabled':''} maxlength="600" name="query" autocomplete="off" aria-label="${T('Ask Qingci','问青瓷')}" placeholder="${T('Ask Qingci…','问问青瓷…')}">
   <button ${Q.busy?'disabled':''}>${T('Send','发送')}</button>
  </form>
  <small>${T('Confirm allergies with staff. Please leave private details out of chat.','过敏及饮食限制请与店员核实。请勿在对话中填写个人隐私信息。')}</small>
  <div class="qs q-links">${btn(T('Menu','菜单'),"openMenu",'outline')}${btn(T('Reserve','订位'),"book",'outline')}
   <a class="btn outline" href="https://wa.me/971585886266" target="_blank" rel="noopener">${T('Contact staff','联系店员')}</a>
  </div></div></section>`;
}
