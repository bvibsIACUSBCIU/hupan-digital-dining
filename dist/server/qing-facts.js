// Operational facts come from the same reads as the ordering and reservations pages.
import {bookingAvailability,dubaiNow,publicHours} from './schedule.js';
import {menuCatalog} from './launch.js';
import {publicBrandProfile} from './brand.js';

function requestedDate(question,today){
 const iso=question.match(/\b(\d{4}-\d\d-\d\d)\b/)?.[1];
 if(iso)return iso;
 const offset=/后天|day after tomorrow/.test(question)?2:/明天|明晚|明日|tomorrow/.test(question)?1:
  /今天|今日|今晚|现在|today|tonight|now/.test(question)?0:null;
 return offset===null?null:new Date(Date.parse(today)+offset*86400000).toISOString().slice(0,10);
}

function normalizeParty(q){
 const digit=c=>'零一二三四五六七八九'.indexOf(c==='两'?'二':c);
 return q.replace(/个\s*人/g,'人').replace(/([一二两三四五六七八九十]{1,3})(?=\s*(?:位|人|点))/g,word=>{
  if(word.length===1&&word!=='十')return digit(word);
  if(!/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(word))return word;
  const [a,b]=word.split('十');
  return (a?digit(a):1)*10+(b?digit(b):0);
 });
}

function requestedTime(q){
 const clock=q.match(/(?:^|\D)(\d{1,2}):(\d\d)\s*(am|pm)?\b/);
 const hour=q.match(/(?:^|\D)(\d{1,2})\s*(点半|点|am\b|pm\b)/);
 if(!clock&&!hour)return null;
 let h=Number((clock||hour)[1]);
 const m=clock?Number(clock[2]):hour[2]==='点半'?30:0;
 const period=clock?clock[3]:hour[2];
 if(h>23||m>59||(['am','pm'].includes(period)&&(h>12||h===0)))return 'invalid';
 if(h<12&&(period==='pm'||/下午|晚上|明晚|今晚/.test(q)))h+=12;
 if(h===12&&period==='am')h=0;
 return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
}

function slotsReply(result,date,guests,time,t){
 const sources=[t('Booking calendar · Dubai','订位日历 · 迪拜')];
 if(!result||!result.eligible||guests<1)return {sources,reply:t('Request a table 1–7 days ahead for 1–30 guests. For other requests please contact us.','可提前 1–7 天查询 1–30 人的订位。其他需求请联系餐厅。'),handoff:true};
 if(result.paused)return {sources,reply:t('New requests are paused. Please contact us.','门店暂停接受新申请，请联系餐厅。'),handoff:true};
 const slots=result.slots.filter(s=>s.available).map(s=>s.time);
 const heading=date+' · '+guests+t(' guests · Dubai time',' 位 · 迪拜时间');
 if(!slots.length)return {sources,reply:heading+'\n'+t('No online slots for this party size. Contact us about other options.','没有适合该人数的线上时段，请联系餐厅查询其他安排。'),handoff:true};
 const mins=s=>Number(s.slice(0,2))*60+Number(s.slice(-2));
 const distance=s=>Math.abs(mins(s)-mins(time||'19:00'));
 const choices=slots.sort((a,b)=>distance(a)-distance(b)).slice(0,5).sort();
 const status=!time?t('Suggested times','可申请时段'):slots.includes(time)?time+t(' is available to request',' 可申请'):
  time+t(' unavailable. Nearby times',' 不可选，可选附近时段');
 return {reply:heading+'\n'+status+'\n'+t('No table has been held. Restaurant confirmation is required.','还未预留餐桌，提交申请后须经餐厅确认。'),
  sources,booking:{date,guests,times:choices}};
}

function dishMatches(items,q){
 const alias={'m26-061':['烤鸭'],'m26-063':['烧鹅','roast goose'],'m26-064':['帝王蟹','king crab']};
 const matches=[];
 for(const item of items){
  const names=[item.nameZh,item.name].map(name=>name.split(/ · | \/ /)[0].normalize('NFKC').toLowerCase());
  const shortcuts=alias[item.id.slice(0,7)]||[];
  const match=[...names,...shortcuts.filter(n=>names.some(full=>full.includes(n)))].find(n=>n.length>=2&&q.includes(n)&&
   !(n==='烧鹅'&&/烧鹅腿?面/.test(q))&&!(n==='roast goose'&&/roast goose (leg )?noodles/.test(q)));
  if(match)matches.push({item,match});
 }
 return matches.filter(x=>!matches.some(y=>y.match!==x.match&&y.match.includes(x.match))).map(x=>x.item);
}
function menuLine(d,cfg,t,q){
 const price='AED '+(d.priceFils/100).toFixed(2);
 const delivery=d.delivery&&(!cfg.live||cfg.deliveryApproved);
 const channels=[d.dinein&&t('dine-in','堂食'),d.pickup&&t('pickup','自提'),delivery&&t('delivery','外卖')].filter(Boolean);
 const state=d.stock===0?t('Sold out','已售罄'):d.inquiry?t('Enquiry only','仅询价'):
  cfg.paused?t('Requests paused','暂停接单'):channels.join(' / ')||t('Unavailable','暂不可选');
 const parts=[t(d.name,d.nameZh),price,state];
 if(!cfg.paused&&d.stock!==0&&!d.inquiry){
  if(!delivery&&/外卖|配送|deliver/.test(q))parts.push(t('No delivery','不提供外卖'));
  if(!d.pickup&&/自提|打包|pick.?up|takeaway/.test(q))parts.push(t('No pickup','不提供自提'));
  if(d.waitMinutes)parts.push(t('About ','约 ')+d.waitMinutes.min+'–'+d.waitMinutes.max+t(' min',' 分钟'));
 }
 return parts.join(' · ');
}

export async function qingFacts(e,message){
 const q=message.normalize('NFKC').toLowerCase().trim();
 const zh=/[\u3400-\u9fff]/.test(q),t=(en,cn)=>zh?cn:en;
 const today=dubaiNow().date,date=requestedDate(q,today);
 // Allergen and halal answers use the restaurant's approved public wording
 // verbatim; both still hand off so staff verify the specific dish.
 if(/过敏|忌口|allerg|intolerance|celiac/.test(q))
  return {reply:t(publicBrandProfile.allergenEn,publicBrandProfile.allergenZh),handoff:true,sources:[t('Published restaurant profile','门店公开资料')]};
 if(/清真|halal/.test(q))
  return {reply:t(publicBrandProfile.halalEn,publicBrandProfile.halalZh),handoff:true,sources:[t('Published restaurant profile','门店公开资料')]};
 if(/营业时间|几点(开|关|打烊)|开门|关门|截单|营业吗|营业到|opening hours|business hours|when .*open|when .*close|what time .*open|what time .*close|last order/.test(q)){
  const target=date||today;
  if(!date&&/周|星期|礼拜|\d月|\d日|\d号|\d\/\d|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend/.test(q))
   return {reply:t('Please specify the Dubai date as YYYY-MM-DD.','请用 YYYY-MM-DD 指定想查询的迪拜日期。')};
  const h=await publicHours(e,target);
  if(!h||target<today||Date.parse(target)>Date.parse(today)+7*86400000)return {reply:t('Please check today or the next 7 days.','可查询今天及未来 7 天的营业时间。')};
  const hours=h.closed?t('Closed','休息'):h.opening+'–'+(h.closing<h.opening?t('next day ','次日 '):'')+h.closing+t(' · Last order before ',' · 截单 ')+(h.cutoff<h.opening?t('next day ','次日 '):'')+h.cutoff;
  return {reply:target+t(' · Dubai time',' · 迪拜时间')+'\n'+hours,sources:[t('Service calendar','门店营业日历')]};
 }
 // Published brand facts (address, parking, contacts, platforms, room terms).
 // Static public facts only — prices, stock and hours stay with the live
 // catalog and service calendar above. Booking-shaped questions are left to
 // the booking branch below.
 const brandSources=[t('Published restaurant profile','门店公开资料')];
 const bookingShaped=/有位|有桌|空位|余位|订位|订座|订桌|预约|预订|book|reservation/.test(q);
 if(/停车|parking|park the car|where.*park/.test(q))
  return {reply:t(publicBrandProfile.parkingEn,publicBrandProfile.parkingZh),sources:brandSources};
 // Deposit policy (v78 定版, forfeiture='non_refundable'): a question about
 // refunding/cancelling a deposit or about the deposit rules is a policy
 // question, never a booking request — even when it also mentions
 // 预订/reservation — and never just the room-terms list below, whose FAQ
 // only states amounts and says nothing about forfeiture. This branch must
 // stay ahead of both the room-terms branch and the booking branch.
 if(/订金|定金|押金|deposit/.test(q)&&
    /退|拿回|要回|返还|refund|forfeit|没收|取消|cancel|不来|没到|未到|爽约|no[ -]?show|改期|reschedul|政策|规则|条款|policy|terms|rules?|money back|get (?:it|my money|the deposit) back/.test(q)){
  const room=publicBrandProfile.faq.find(f=>/包间|private room/i.test(f.qZh+f.qEn));
  return {reply:t(publicBrandProfile.depositPolicyEn,publicBrandProfile.depositPolicyZh)+(room?'\n'+t(room.aEn,room.aZh):''),sources:brandSources};
 }
 if(!bookingShaped&&/低消|最低消费|订金|定金|押金|包间|包厢|minimum spend|deposit|private room/.test(q)){
  const room=publicBrandProfile.faq.find(f=>/包间|private room/i.test(f.qZh+f.qEn));
  if(room)return {reply:t(room.aEn,room.aZh),sources:brandSources};
 }
 if(/deliveroo|talabat|keeta|careem|外卖平台|delivery app|delivery platform/.test(q)){
  const lines=publicBrandProfile.platforms.map(p=>p.status==='live'?p.name+' · '+p.url:p.name+' · '+t(p.noteEn,p.noteZh));
  return {reply:lines.join('\n'),sources:brandSources};
 }
 if(!bookingShaped&&/地址|在哪|位置|怎么去|导航|address|located|directions|location/.test(q))
  return {reply:t(publicBrandProfile.addressEn,publicBrandProfile.addressZh)+'\n'+publicBrandProfile.mapsUrl,sources:brandSources};
 if(/电话|联系|邮箱|邮件|instagram|whatsapp|phone|email|contact/.test(q))
  return {reply:[t('Phone / WhatsApp','电话 / WhatsApp')+' · '+publicBrandProfile.phone,
   t('Email','邮箱')+' · '+publicBrandProfile.email,'Instagram · '+publicBrandProfile.instagram].join('\n'),sources:brandSources};
 const bookingText=normalizeParty(q);
 const count=bookingText.match(/(?:^|[^\d.])(\d+)\s*(?:位|人|guests?\b|people\b|pax\b)/)?.[1]||bookingText.match(/(?:party of|table for|booking for|reservation for)\s+(\d{1,3})\b/)?.[1];
 if(/订位|订座|订桌|预约|预订|有位|有桌|空位|余位|有位置|\b(book|booking|reservation|tables?|slots?)\b/.test(q)||date&&count&&(/还有|可用|available/.test(q)||requestedTime(bookingText))){
  const time=requestedTime(bookingText);
  if(!date||!count||time==='invalid')return {reply:t('Include a date and party size, for example “Table for 2 tomorrow at 19:00”.','请写明日期、人数，如“明天 2 位，19:00 有位吗？”')};
  return slotsReply(await bookingAvailability(e,date,Number(count)),date,Number(count),time,t);
 }
 const menuQuestion=/多少(?:钱|迪拉姆)|价格|售价|有货|有卖|还有吗|售罄|能点|价钱|how much|\b(price|cost|available|in stock|sold out)\b/.test(q);
 if(menuQuestion||
    /外卖|自提|打包|配送|多久|deliver|pick.?up|takeaway|how long/.test(q)){
  const {cfg,items}=await menuCatalog(e);
  const found=dishMatches(items,q);
  if(!found.length&&!menuQuestion)return null;
  const sources=[cfg.live?t('Current menu','当前菜单'):t('Trial menu','演练菜单')];
  if(!found.length)return {reply:t('I could not match that dish. Check the menu or ask staff.','当前菜单未匹配到菜名，请查看菜单或联系店员核实。'),sources,handoff:true};
  return {reply:found.slice(0,8).map(x=>menuLine(x,cfg,t,q)).join('\n')+'\n'+t('Subject to staff confirmation.','实际供应以店员核实为准。'),sources};
 }
 return null;
}
