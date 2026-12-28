'use strict';
const freshQ=()=>({n:2,b:500,omit:new Set(),kind:'all',occasion:'casual',turn:0,history:[],plan:[],blocked:false});
let Q=freshQ();
const examples={
duck:'北京烤鸭怎么吃|烤鸭为什么特别|鸭皮蘸糖|烤鸭工艺|why is peking duck special|how to eat duck|roast duck history|duck pancakes',
porcelain:'青花瓷|青花餐具|瓷器文化|青瓷和青花|blue and white porcelain|tell me about the tableware|ceramics',
tea:'下午茶|茶道|喝茶|茶点|afternoon tea|tea ceremony|tea time',
japan:'日料文化|刺身和寿司区别|what is sashimi|sushi tradition',
book:'订位|预订|订座|预约|reserve|book a table|reservation',
plan:'推荐|怎么点|菜单|预算|搭配|招牌菜|吃什么|晚餐|约会|宴请|日料|换菜|中餐|带孩子|suggest|recommend|dinner|plan a menu|budget|what should we order|family|lunch|japanese|chinese|birthday|business|anniversary|signature dishes'
};
// Character bigrams and words, nearest example by cosine similarity.
function tokens(s){return new Set([...(s.match(/[a-z]+/g)||[]),...Array.from(s.matchAll(/(?=([\u3400-\u9fff]{2}))/gu),m=>m[1])])}
const samples=Object.entries(examples).flatMap(([id,str])=>str.split('|').map(x=>[id,tokens(x)]));
function intent(s){let best=.16,tag='help',f=tokens(s);for(const [key,t] of samples){let score=[...t].filter(x=>f.has(x)).length/Math.sqrt(t.size*f.size);if(score>best){best=score;tag=key}}return tag}
const dishWords=[/鸭|duck/,/点心|dim sum/,/牛|beef/,/刺身|sashimi/,/寿司|sushi|nigiri/,/鳕鱼|cod/,/甜品|慕斯|mousse|dessert/,/蟹|crab/,/石斑|grouper/,/炒饭|rice/];
function choose(q,want){
 let list=q.kind==='jp'?[3,5,4]:[0,1,5,9,2,3,8,7,4,6];
 if(q.kind==='cn')list=list.filter(i=>menu[i].available!==false&&menu[i].group==='chinese');
 list=list.filter(i=>!q.omit.has(i));if(q.turn&&list.length)list.push(...list.splice(0,q.turn%list.length));
 list.sort((a,b)=>Number(want.includes(b))-Number(want.includes(a)));
 let best=-1,out=[],qty=Math.ceil(q.n/5),target=Math.min(6,q.n+1);
 for(let m=1;m<1<<list.length;m++){
 let arr=list.filter((_,k)=>m>>k&1);if(arr.length>target||arr.every(i=>i===6))continue;
 if(arr.some(i=>menu[i].available===false))continue;let total=arr.reduce((v,i)=>v+menu[i].price*qty,0);if(total>q.b)continue;
 let score=arr.reduce((v,i)=>v+14-list.indexOf(i)+(want.includes(i)?100:0),0);
 if(score>best){out=arr.map(i=>({i,q:qty}));best=score}
 }return out
}
function answer(input){
 let s=input.toLowerCase().normalize('NFKC').replace(/(\d),(?=\d{3})/g,'$1').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g,w=>1+'one two three four five six seven eight nine ten'.split(' ').indexOf(w)).replace(/[一二两三四五六七八九十](?=个?[位人名])/g,w=>' 一二三四五六七八九十'.indexOf(w==='两'?'二':w)+'');
 let n=s.match(/(\d+)\s*(?:个?[位人名]|people|guests|pax|persons|adults|diners|of us)|(?:for|party of|we are|我们)\s*(\d{1,2})\b/);
 let b=s.replace(n?.[0]||'',' ').match(/(?:预算|aed|budget|under|以内|不超过|换成|改成|降到|控制在)\D{0,9}(\d+)|(\d{2,})\s*(?:迪|元|块|以内|aed|dhs|dirhams)|(\d{3,})/);
 let guests=Number(n?.[1]||n?.[2]||Q.n),budget=Number(b?.[1]||b?.[2]||b?.[3]||Q.b);
 if(guests<1||guests>30||!budget||budget>999999)return {key:'limit'};
 Q.n=guests;if(b)Q.b=budget*(/人均|per person|each/.test(s)?guests:1);
 if(/生日|纪念|求婚|庆祝|birthday|anniversary|proposal/.test(s))Q.occasion='celebration';
 if(/商务|宴请|包间|business|private room/.test(s))Q.occasion='business';
 if(/日落|靠窗|sunset|waterfront/.test(s))Q.occasion='sunset';
 if(/过敏|忌口|清真|素食|乳糖|麸质|坚果|allerg|halal|vegan|vegetarian|gluten|intoleran|nuts|海鲜|seafood|shellfish|不吃肉/.test(s))Q.blocked=true;
 if(Q.blocked){Q.plan=[];return {key:'safe'}}
 if(/不要日料|no japanese/.test(s))Q.kind='cn';else if(/日料|日式|japanese/.test(s))Q.kind='jp';
 if(/中餐|中式|chinese/.test(s))Q.kind='cn';
 if(/都可以|不限|mixed|either/.test(s))Q.kind='all';
 let prev=Q.omit.size;
 if(/不辣|不要辣|不吃辣|清淡|mild|not spicy|no chil|non.spicy|no spicy/.test(s))[2,7,8].forEach(i=>Q.omit.add(i));
 if(/生食|不吃生|no raw|cooked only/.test(s))[3,4].forEach(i=>Q.omit.add(i));
 let want=[];
 for(let part of s.split(/[,，。;；]|but /))dishWords.forEach((re,i)=>{if(re.test(part)){if(/不吃|去掉|不要|不想|换掉|without|skip|remove|no |avoid/.test(part))Q.omit.add(i);else want.push(i)}});
 const swap=/换一|换个|换几|换菜|another|different|swap/.test(s);if(swap)Q.turn++;
 let key=intent(s);
 if(/订位|订座|预订|预约|book |reserv/.test(s)&&!/茶|tea/.test(s))key='book';
 else if(/下午茶|茶道|afternoon tea/.test(s))key='tea';
 else if(n||b||swap||prev!==Q.omit.size||/推荐|搭配|预算|recommend|suggest|menu|宴请|生日|日落|包间|纪念|求婚/.test(s))key='plan';
 if(key==='plan'){Q.plan=choose(Q,want);if(!Q.plan.length)key='low'}
 return {key,missing:key==='plan'&&want.some(i=>!Q.plan.some(x=>x.i===i))}
}
const prompts=()=>[T('Dinner for 4, AED 1,500','四位，预算 1500 迪拉姆'),T('How do I eat Peking duck?','北京烤鸭怎么吃？'),T('Afternoon tea','下午茶'),T('Blue and white porcelain','青花瓷的故事'),T('Birthday for 2, AED 600','两人生日晚餐，预算 600'),T('Japanese for 2, AED 400','两位日料，预算 400')];
async function askQ(v){
 v=String(v||'').trim();if(!v||Q.busy)return;
 if(/[一-鿿]/.test(v))S.lang='zh';else if(/[a-z]{3,}/i.test(v.replace(/aed/ig,'')))S.lang='en';
 const state=Q,prior=Q.history.filter(x=>x.aiReply).slice(-2).flatMap(x=>[{role:'user',content:x.v},{role:'assistant',content:x.aiReply}]);
 // 未登录：青瓷不回答，只提示先登录。
 if(!S.user){render();document.getElementById('qsignin')?.scrollIntoView({block:'nearest'});return}
 let r=answer(v);const item={v,...r};Q.history.push(item);Q.history=Q.history.slice(-6);
 state.busy=true;render();
 try{const a=await fetch('/api/qingci/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:v,history:prior})});const j=await a.json();if(!a.ok)throw Error(j.error);item.aiReply=j.reply}
 catch(e){item.aiError=e.message||'ai_unavailable'}
 finally{state.busy=false;if(Q===state&&S.page==='ai'){render();document.getElementById('qreply')?.scrollIntoView({block:'nearest'})}}
}
function qBook(tea=false){
 S.guests=Q.n;book(tea?'tea':Q.occasion);
 S.qNote=tea?T('Afternoon tea enquiry','下午茶咨询'):Q.blocked?T('Please contact me about dietary requirements.','请联系我核对饮食限制。'):Q.plan.map(x=>tm(menu[x.i],'name')+' × '+x.q).join(' · ');
 render()
}
function ai(){
 const t=T,l=Q.history.at(-1)||{},key=l.key;
 if(!S.user)return '<section class="qing"><div class="qhero"><small>HU PAN &nbsp; / &nbsp; AI CONCIERGE</small><h1>'+t('Qingci · 青瓷','青瓷 · Qingci')+'</h1><div>'+t('Your dining concierge','湖畔专属宾客管家')+'</div></div><div class="qbody"><div class="panel blank" id="qsignin"><div class="avatar">'+icon('spark')+'</div><h2>'+t('Sign in to chat with Qingci','登录后与青瓷对话')+'</h2><p class="small">'+t('Qingci answers only for signed-in guests. You can browse the menu without signing in.','青瓷只为已登录的宾客解答。不登录也可以浏览菜单。')+'</p>'+btn(t('Sign in with Telegram','使用 Telegram 登录'),"loginPage('ai')",'tg',true)+'<p class="small">'+t('No Telegram? Our team can help you directly.','没有 Telegram？也可以直接联系餐厅：')+'</p>'+contactLinks()+'</div></div></section>';
 let story={
 duck:t('Try the crisp skin first with a few grains of sugar. Then lay a slice on a warm pancake with cucumber, scallion and sweet bean sauce. Fold the bottom up before rolling.','第一片，趁热把脆皮轻蘸白糖。第二片，铺在温热的薄饼上，加黄瓜、葱丝和甜面酱。先折起饼底，再卷紧，酱汁就留在里面了。'),
 porcelain:t('At Hu Pan, look at the blue motifs on the white porcelain. The cobalt is painted under a clear glaze. My name, Qingci, means celadon, a different tradition known for its soft green glaze.','坐下时，不妨看看湖畔的青花瓷。匠人用钴料在瓷坯上绘纹，再罩透明釉烧成。我的名字「青瓷」则来自另一种瓷器，它的青色藏在釉里。'),
 japan:t('Sashimi highlights the fish itself. Nigiri pairs it with seasoned rice. For a cooked alternative, try the miso cod.','刺身可以细品鱼肉本身的质地，握寿司多了一层醋饭的清香。喜欢熟食的话，可以看看味噌烤鳕鱼。'),
 tea:t('For a quiet afternoon, try tea with our dim sum and landscape mousse. The suggested time is 3 pm. Please confirm the selection and availability with the restaurant.','想在水岸坐一会儿，可以配一笼广式点心和水墨山水红薯慕斯。建议下午三点，茶品和席位请与餐厅确认。'),
 safe:t('I cannot verify ingredients, cross-contact or certification. Please check with staff before choosing dishes. Recommendations are paused until you reset.','原料、交叉接触和认证情况需要餐厅核实。我先暂停配菜，请与店员确认后再重新开始。'),
 low:t('I couldn’t fit a full suggestion within these preferences. Try a higher budget or reset.','按当前偏好与预算，暂时配不出合适的菜单。可以调整预算，或重新开始。'),
 limit:t('Please enter 1–30 guests and a positive AED budget.','请填写 1 至 30 位宾客和有效的迪拉姆预算。'),
 book:t('I can prepare a reservation request. Choose a date and time on the next page. Review your details before submitting a trial request.','我可以帮您填好人数和用餐场景。下一步请选择日期与时段。提交前请核对信息，当前为试运营申请。'),
 help:t('I can help with the menu, tea, porcelain or a table request. Try “Dinner for 4, AED 800”.','我熟悉湖畔的菜单、茶点、瓷器和订位流程。试试说「四位，预算 800 迪拉姆」。')
 };
 let total=Q.plan.reduce((a,x)=>a+x.q*menu[x.i].price,0);
 let dish=Q.plan[0]?.i;
 let label=occasions.find(x=>x[0]===Q.occasion)[S.lang==='zh'?2:1];
 let intro=key==='plan'?t('For '+Q.n+' · '+label+' · '+fmt(Q.b)+' total budget',label+' · '+Q.n+' 位 · 总预算 '+fmt(Q.b)):story[key];
 let buttons=btn(t('Preview reservation','模拟订位'),'qBook('+(key==='tea')+')','outline');
 let detail='';
 if(key==='plan'){
 detail='<p>'+t('Start with ','建议先尝')+E(tm(menu[dish],'name'))+t('. ', '。')+E(tm(menu[dish],'desc'))+'</p>'+Q.plan.map(({i,q})=>'<button class="qd" onclick="selectDish('+i+')">'+plate(foodImages[i][0])+'<span>' +E(tm(menu[i],'name'))+' × '+q+'</span><b>'+fmt(menu[i].price*q)+'</b></button>').join('')+'<p><b>'+t('Sample subtotal','示例合计')+' '+fmt(total)+'</b> · '+t('Remaining ','剩余 ')+fmt(Q.b-total)+'</p>'+(l.missing?'<p>'+t('Some requested dishes could not be included.','部分指定菜品未能加入本次搭配。')+'</p>':'');
 buttons=btn(t('Add selection','整桌加购'),'S.lastPlan=Q.plan;planAdd()')+buttons+btn(t('Another menu','换一桌'),"askQ(T('Another menu','换一桌'))",'outline')
 }else if(['duck','tea','porcelain','japan'].includes(key)){
 detail='<button class="qpic" onclick="showStory(\''+key+'\')">'+plate(galleryByStory[key][0])+'<span>'+t('View gallery','看图集')+'</span></button>';
 buttons=btn(t('Explore the menu','查看菜单'),'openMenu()')+buttons;
 }
 return '<section class="qing"><div class="qhero"><small>HU PAN &nbsp; / &nbsp; AI CONCIERGE</small><h1>'+t('Qingci · 青瓷','青瓷 · Qingci')+'</h1><div>'+t('Your dining concierge','湖畔专属宾客管家')+'</div></div><div class="qbody"><div class="row"><b>'+t('Welcome to Hu Pan','欢迎来到湖畔')+'</b><button class="textbtn" onclick="Q=freshQ();render();window.scrollTo(0,0)">'+t('Start over','重新开始')+'</button></div><p>'+t('What brings you to our table? Tell me your party size, budget and tastes, or ask about a tradition.','您好，我是青瓷。今晚有几位贵宾？告诉我预算和口味，我来配一桌菜。您也可以问我一道菜的故事。')+'</p><div class="qs">'+prompts().map((x,i)=>'<button onclick="askQ(prompts()['+i+'])">'+x+'</button>').join('')+'</div>'+(key?'<div id="qreply" aria-live="polite"><div class="qq">'+E(l.v)+'</div>'+(Q.busy?'<p>'+t('Qingci is thinking…','青瓷正在为您思考…')+'</p>':l.aiReply?'<div class="q-model-reply">'+E(l.aiReply)+'</div>':l.aiError?'<p class="small">'+(l.aiError==='ai_limit'?t('Daily AI limit reached. Local guide below.','今日智能问答次数已达上限，以下为本地指南。'):t('The AI service is unavailable. Local guide below.','智能服务暂时不可用，以下为本地指南。'))+'</p>':'')+(l.aiReply&&key!=='plan'?'':'<strong>'+intro+'</strong>'+detail)+'<div class="qs">'+buttons+'</div></div>':'')+'<form onsubmit="event.preventDefault();askQ(this.elements.query.value)"><input required maxlength="600" name="query" aria-label="'+t('Ask Qingci','问青瓷')+'" placeholder="'+t('Ask Qingci…','问问青瓷…')+'"><button '+(Q.busy?'disabled':'')+'>'+t('Send','发送')+'</button></form><small>'+t('AI concierge for signed-in guests · Sample prices · Confirm allergens with staff.','登录后使用 AI 管家 · 图价仅供参考 · 过敏原请向餐厅核实。')+'</small></div></section>'
}
