// Public brand profile for HU PAN. Every fact here is taken from the
// restaurant's own 2026-12-30 business reply (reference docx) and is safe to
// show guests: no internal staffing, no unconfirmed policy, no private
// contacts. Unverified links are never invented — Keeta has no store link
// yet, so it is exposed as an app entry with an explanatory note, and Careem
// (not launched) is not listed at all.
export const publicBrandProfile={
  nameEn:'Hu Pan Restaurant & Lounge',
  nameZh:'湖畔餐厅',
  shortName:'HU PAN',
  groupEn:'Ying Ji Group',
  groupZh:'赢记集团',
  legalName:'HU PAN RESTAURANT LOUNGE L.L.C',
  addressEn:'The Grand, Dubai Creek Harbour, Dubai, UAE · Shop No. 11 + 12',
  addressZh:'The Grand, Dubai Creek Harbour, Dubai, UAE · Shop 11 + 12 号铺',
  mapsUrl:'https://www.google.com/maps/search/?api=1&query=Hu+Pan+Restaurant+Dubai+Creek+Harbour&query_place_id=ChIJI5dpMNVnXz4Rk626ILVQ0QQ',
  parkingEn:'Marina Parking (underground) — free for 4 hours.',
  parkingZh:'Marina Parking 地下停车场，免费停车 4 小时。',
  phone:'+971 58 588 6266',
  whatsapp:'https://wa.me/971585886266',
  email:'hupan@yingji.me',
  instagram:'@hupan_dxb',
  instagramUrl:'https://www.instagram.com/hupan_dxb',
  domain:'hupan.getlantis.ai',
  languages:['中文','English'],
  hoursNoteEn:'Mon–Thu 12:00–23:00 (last order 22:45); Fri–Sun 12:00–00:00 (last order 23:45). Live hours come from the service calendar.',
  hoursNoteZh:'周一至周四 12:00–23:00（22:45 截单）；周五至周日 12:00–次日 00:00（23:45 截单）。实际营业以门店日历为准。',
  // Deposit forfeiture policy, finalized in v78 (seating policy
  // forfeiture='non_refundable'); wording matches the guest-facing
  // reservation card in dist/client/dining.js exactly.
  depositPolicyEn:'Once paid, the deposit cannot be cancelled and is non-refundable if you cancel or do not show up.',
  depositPolicyZh:'订金一经支付不可取消；如您取消或未到店，订金不予退还。',
  pricingNoteEn:'Menu prices exclude VAT; 5% VAT is added at checkout. No service charge.',
  pricingNoteZh:'菜单价格不含 VAT，结账另加 5% VAT，不收服务费。',
  halalEn:'Halal food is served. The restaurant does not currently hold a halal certification.',
  halalZh:'餐厅提供清真食品，目前没有专门的清真认证证书。',
  allergenEn:'Please tell us about any food allergies or special dietary requirements before ordering. Our kitchen can help check ingredients, but we cannot guarantee allergen-free food or eliminate all cross-contact.',
  allergenZh:'请在下单前告知食物过敏或特殊饮食需求。厨房会协助核实，但无法保证完全无过敏原或避免所有交叉接触。',
  brandStoryEn:'Hu Pan, part of Ying Ji Group, sits by the water at Dubai Creek Harbour and is dedicated to authentic, traditional Chinese cuisine: Cantonese dim sum by a Cantonese chef, Sichuan dishes by a Sichuan chef, Japanese dishes by a Japanese chef, hand-pulled noodles by a chef from Gansu, and Peking duck by a chef who worked at Quanjude.',
  brandStoryZh:'湖畔餐厅隶属赢记集团，坐落于迪拜云溪港，以地道、正宗的传统中餐为宗旨。港式点心由粤菜师傅制作，川菜由四川师傅掌勺，日料由日本师傅制作，拉面由来自中国甘肃省的师傅制作，北京烤鸭由曾在全聚德工作的师傅呈现。',
  platforms:[
    {id:'deliveroo',name:'Deliveroo',status:'live',url:'https://deliveroo.ae/en/menu/dubai/dubai-island-district/hu-pan-restaurant',
     noteEn:'Hu Pan store page (merchant-supplied, store ID to be confirmed in the merchant backend).',
     noteZh:'湖畔门店页（由商户提供，店铺 ID 待商户后台核对）。'},
    {id:'talabat',name:'Talabat',status:'live',url:'https://www.talabat.com/uae/hu-pan-restaurant',
     noteEn:'Hu Pan brand entry; choose a delivery area to see the menu. Store ID to be confirmed in the merchant backend.',
     noteZh:'湖畔品牌入口，选择配送区域后显示菜单；店铺 ID 待商户后台核对。'},
    {id:'keeta',name:'Keeta',status:'app_only',url:'https://play.google.com/store/apps/details?gl=AE&id=com.sankuai.sailor.afooddelivery',
     noteEn:'Hu Pan is live on Keeta, but no verified store link is available yet. Search “Hu Pan” in the Keeta app with the delivery location set to Dubai Creek Harbour.',
     noteZh:'餐厅已上线 Keeta，但暂无可核实的专属门店链接。请在 Keeta 应用内将配送位置设为 Dubai Creek Harbour 后搜索“Hu Pan”。'}
    // Careem is not launched and is deliberately not listed.
  ],
  faq:[
    {qEn:'Where can I park?',qZh:'停车方便吗？',
     aEn:'Marina Parking (underground) — free for 4 hours.',aZh:'Marina Parking 地下停车场，免费停车 4 小时。'},
    {qEn:'Is there a dress code?',qZh:'有着装要求吗？',
     aEn:'No special dress code.',aZh:'没有特别着装要求。'},
    {qEn:'Do you have private rooms?',qZh:'有包间吗？',
     aEn:'Yes. Private rooms have minimum spends and deposits: the large sea-view room (12–16 guests) AED 6,000 minimum with an AED 1,000 deposit; medium rooms (6–8 guests) AED 3,000 with AED 500; the small room (4 guests) AED 1,500 with AED 500. Non-private-room reservations have no deposit. Applicable terms are shown before any deposit is collected.',
     aZh:'有。包间设最低消费与订金：最大海景包间（12–16 人）低消 AED 6,000、订金 AED 1,000；中型包间（每间 6–8 人）低消 AED 3,000、订金 AED 500；小包间（4 人）低消 AED 1,500、订金 AED 500。非包间预约不收订金。收取订金前会向客人展示适用规则。'},
    {qEn:'Are children welcome?',qZh:'欢迎儿童吗？',
     aEn:'Children are welcome, with no special restrictions.',aZh:'欢迎儿童，没有特别限制。'},
    {qEn:'Can I bring a pet?',qZh:'可以带宠物吗？',
     aEn:'Outdoor seating can be arranged for guests with pets.',aZh:'可安排户外座位。'},
    {qEn:'Is the food halal?',qZh:'是清真食品吗？',
     aEn:'Halal food is served. The restaurant does not currently hold a halal certification.',
     aZh:'餐厅提供清真食品，目前没有专门的清真认证证书。'},
    {qEn:'What about food allergies?',qZh:'食物过敏怎么办？',
     aEn:'Please tell us about any allergies in advance so the kitchen can check. We cannot guarantee completely allergen-free food.',
     aZh:'请提前告知过敏情况，由厨房核实；无法保证完全无过敏原。'},
    {qEn:'Do you serve afternoon tea or coffee?',qZh:'有下午茶和咖啡吗？',
     aEn:'Tea and coffee can be ordered any time during opening hours; see the menu for items and prices.',
     aZh:'营业期间均可点单，种类及价格见菜单。'},
    {qEn:'Can you host events or buyouts?',qZh:'可以办活动或包场吗？',
     aEn:'Events and buyouts are arranged with the store directly; contact us to discuss a plan.',
     aZh:'活动与包场由门店沟通安排，欢迎联系门店商谈方案。'}
  ]
};

// Public read-only endpoint. Wiring (controller, dist/server/index.js):
//   import {brandApi} from './brand.js';
//   if(p==='/api/brand/profile')return brandApi(r,e,{json,bad});
export function brandApi(r,e,ctx){
  if(r.method!=='GET')return ctx.bad('method_not_allowed',405);
  return ctx.json({profile:publicBrandProfile});
}
