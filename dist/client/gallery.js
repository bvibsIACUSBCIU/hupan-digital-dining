
let photoIndex=0, photoSet=[], returnY=0, returnPage='menu';
const still=(src,en,zh)=>({src,en,zh});
const duckSet=[
 still('duck-hero.webp','Peking duck, ready to share','趁热夹起一片'),
 still('peking-0.webp','Amber skin, tender meat','酥皮下的嫩肉'),
 still('peking-1.webp','Crisp skin dipped in sugar','鸭皮轻蘸白糖'),
 still('peking-3.webp','The first cut','第一刀片鸭'),
 still('peking-2.webp','The classic pancake wrap','葱丝与薄饼'),
 still('real-duck.jpg','Carved at Hu Pan','湖畔片鸭现场'),
 still('real-roast-master.jpg','At the oven','炉火前的师傅')
];
const angles=[
 [],
 ['Pleats in the steamer','蒸笼里的褶纹','Folded by hand','指尖成形'],
 ['Red chilli and peppercorn','红椒与花椒','A bite from the wok','锅气入味'],
 ['Salmon and tuna','三文鱼与金枪鱼','A touch of soy','轻点酱油'],
 ['The grain of the salmon','三文鱼的纹理','Shaped by hand','手握成形'],
 ['Under the miso glaze','味噌焦香之下','A tender flake','细嫩鱼肉'],
 ['Swirls like ink','水墨纹理','A spoonful of mousse','一勺慕斯'],
 ['Chilli sauce on the shell','浓汁裹壳','Inside the claw','蟹钳里的嫩肉'],
 ['Fresh green peppercorns','鲜藤椒的清香','A delicate slice','鲜嫩鱼片'],
 ['Separate grains, delicate roe','米粒与鱼籽','One spoonful','舀起一勺']
];
const foodImages=menu.map((d,i)=>{
 if(!i)return duckSet;
 const [en,zh,en2,zh2]=angles[i];
 const macro=still(i<6?'taste-'+(i-1)+'.webp':'cuisine-'+(i-6)+'.webp',en,zh);
 const original=still(d.src,d.name,d.nameZh);
 const list=[macro,original,still('bite-'+(i-1)+'.webp',en2,zh2)];
 if(i===1)list.push(still('taste-5.webp','The final pleat','收口一捏'));
 return list
});
const galleryByStory={
 duck:duckSet,
 porcelain:[still('cha-0.webp','Cobalt lotus on porcelain','青花莲纹'),still('real-porcelain.jpg','The table at Hu Pan','湖畔的一桌青花'),still('cha-1.webp','Tea in blue and white','青花盛茶')],
 tea:[still('cha-1.webp','The first pour','第一盏茶'),still('tea-concept.jpg','Tea and pastries','茶与点心'),still('real-porcelain.jpg','By the water','水边茶席')],
 table:[still('real-private.jpg','A room for a gathering','一席团圆'),still('real-panorama.jpg','Dusk at the table','落日入席'),still('real-dining-room.jpg','The dining room','湖畔餐厅')],
 japan:[still('real-japanese-table.jpg','Sushi at Hu Pan','湖畔寿司'),foodImages[4][0],foodImages[3][0],still('real-japan.jpg','The Japanese selection','日料全席')],
 dubai:[still('real-terrace.jpg','Looking out over the Creek','露台临水'),still('real-panorama.jpg','Sunset across the Creek','隔水望日落'),still('real-culture.jpg','Light and shadow','室内光影')]
};
function credit(f){if(f.src.startsWith('/api/'))return T('Restaurant uploaded image','餐厅上传图片');return f.src.startsWith('real-')?T('Hu Pan · press photo','湖畔实拍 · 报道图'):T('AI illustration','AI 示意图')}
function photoName(f){return T(f.en,f.zh)}
function focusPoint(f){return ({'real-duck.jpg':'50% 82%','real-porcelain.jpg':'50% 65%','real-roast-master.jpg':'50% 42%','duck-hero.webp':'51% 55%','cha-1.webp':'50% 60%'})[f.src]||'50% 50%'}
const photoURL=f=>f.src.startsWith('/api/')?f.src:'assets/'+f.src;
function plate(f,urgent=false){return `<img src="${E(photoURL(f))}" alt="${E(photoName(f))}" style="object-position:${focusPoint(f)}" loading="${urgent?'eager':'lazy'}" decoding="async">`}
function showStory(id){returnY=window.scrollY;returnPage=S.page==='ai'?'ai':'home';photoIndex=0;S.story=id;if(id==='duck'){S.item=0;S.qty=1;S.itemNote=''}go('story')}
function leaveFeature(){go(returnPage);window.scrollTo(0,returnY)}
function photoStrip(set){
 photoSet=set;if(photoIndex>=set.length)photoIndex=0;
 const f=set[photoIndex];
 return `<section class="portfolio" aria-label="${T('Photo gallery','图片集')}">
 <button type="button" id="mainStill" class="mainStill" onclick="openPhoto(photoIndex)" aria-label="${T('Enlarge photo','放大图片')}" data-swipe>${plate(f,true)}<span class="zoommark">${icon('search')}<span>${T('Zoom','看大图')}</span></span></button>
 <div class="still-caption" aria-live="polite"><span id="position">${photoIndex+1} / ${set.length}</span><span id="stillname">${E(photoName(f))}</span><span id="stillcredit">${credit(f)}</span></div>
 <div class="film" style="--tiles:${set.length}">${set.map((p,i)=>`<button type="button" aria-label="${E(photoName(p))}" aria-pressed="${i===photoIndex}" onclick="chooseFrame(${i})">${plate(p,true)}</button>`).join('')}</div>
 </section>`
}
function chooseFrame(n){
 photoIndex=(n+photoSet.length)%photoSet.length;const f=photoSet[photoIndex];
 const image=document.querySelector('#mainStill img');image.src=photoURL(f);image.alt=photoName(f);image.style.objectPosition=focusPoint(f);
 document.querySelector('#position').textContent=(photoIndex+1)+' / '+photoSet.length;
 document.querySelector('#stillname').textContent=photoName(f);
 document.querySelector('#stillcredit').textContent=credit(f);
 document.querySelectorAll('.film button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===photoIndex)));
 const box=document.getElementById('photoView');
 if(box?.open){box.querySelector('img').src=photoURL(f);box.querySelector('img').alt=photoName(f);box.querySelector('figcaption').textContent=(photoIndex+1)+' / '+photoSet.length+'   ·   '+photoName(f)+'   ·   '+credit(f)}
}
function openPhoto(n){
 const box=document.createElement('dialog');box.id='photoView';
 box.innerHTML=`<button class="exitPhoto" type="button" aria-label="${T('Close','关闭')}" onclick="this.closest('dialog').close()">${icon('close')}</button><figure><img data-swipe alt=""><figcaption aria-live="polite"></figcaption></figure><div class="controls"><button onclick="chooseFrame(photoIndex-1)">${T('Previous photo','上一张')}</button><button onclick="chooseFrame(photoIndex+1)">${T('Next photo','下一张')}</button></div>`;
 document.body.append(box);box.onclose=()=>{document.body.style.overflow='';box.remove()};
 box.onclick=e=>{if(e.target===box)box.close()};box.showModal();document.body.style.overflow='hidden';chooseFrame(n);
}
let swipeStart=null;
document.addEventListener('touchstart',e=>{swipeStart=e.target.closest('[data-swipe]')&&e.touches.length===1?e.touches[0]:null},{passive:true});
document.addEventListener('touchend',e=>{if(!swipeStart)return;let pt=e.changedTouches[0],dx=pt.clientX-swipeStart.clientX,dy=pt.clientY-swipeStart.clientY;swipeStart=null;if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.5)chooseFrame(photoIndex+(dx<0?1:-1))},{passive:true});
document.addEventListener('keydown',e=>{if((document.querySelector('#photoView[open]')||e.target.closest('.portfolio'))&&['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();chooseFrame(photoIndex+(e.key==='ArrowRight'?1:-1))}});
function journalTile(id){
 const x=stories.find(x=>x.id===id),f=galleryByStory[id][0];
 return `<button class="journal-tile ${id}" onclick="showStory('${id}')">${plate(f)}<span class="journal-under"><span class="journal-heading">${id==='duck'?T('Peking duck','古法北京烤鸭'):tm(x,'title')}</span><span class="journal-caption">${id==='duck'?T('Crisp skin, tender meat and the first fold.','酥皮蘸糖，嫩肉卷饼。'):tm(x,'lead')}</span></span><span class="image-tag">${credit(f)}</span></button>`
}
function journal(){return `<section class="segment journal"><div class="journal-head"><h2>${T('Stories from our table','湖畔文化志')}</h2><p>${T('From the first pour to the last bite','从第一盏茶，到最后一口酥香')}</p></div><div class="journal-grid">${['duck','porcelain','tea','table','japan','dubai'].map(journalTile).join('')}</div></section>`}
function featureBack(){return btn(icon('back')+(returnPage==='ai'?T('Qingci','青瓷'):returnPage==='menu'?T('Menu','菜单'):T('Back to Hu Pan','返回湖畔')),'leaveFeature()','featureBack')}
function journalPage(){
 if(S.story==='duck')return foodPage(0);
 const x=stories.find(y=>y.id===S.story);
 const action={tea:["book('tea')",'Enquire about tea','预约下午茶'],table:["book('business')",'Plan private dining','预约宴席'],japan:["openMenu('japanese')",'View Japanese dishes','浏览经典日料']}[x.id]||["book('casual')",'Reserve a table','预订雅席'];
 return `<div class="feature">${featureBack()}<div class="featuregrid">${photoStrip(galleryByStory[x.id])}<article class="readblock"><p class="eyebrow">${T('Stories from our table','湖畔文化志')}</p><h1>${tm(x,'title')}</h1><p class="featurelead">${tm(x,'lead')}</p><p>${tm(x,'body')}</p>${x.source?`<a class="source-link" target="_blank" rel="noopener noreferrer" href="${x.source}">${x.sourceName}</a>`:''}${btn(T(action[1],action[2]),action[0],'primary',true)}</article></div></div>`
}
function savour(){
 const bites=[
 [1,'The first slice','第一片，尝本味','Try a slice on its own while the skin is still warm. Notice the fine layer of fat between the brittle skin and the tender meat.','趁热先尝一片原味。牙齿咬开薄脆的皮，皮下那层油脂随即化开，接着才是柔嫩的鸭肉。'],
 [2,'Skin and sugar','一蘸，听酥响','Dip just one edge of the skin in sugar. A few crystals give a second, finer crunch.','把酥皮的一角轻轻点进白糖。先是鸭皮的脆响，随后几粒细糖在舌尖慢慢化开。'],
 [4,'The pancake fold','一卷，葱香入饼','Spread a little sweet bean sauce on a warm pancake. Add duck, scallion and cucumber, fold the bottom up and tuck in the sides.','在温热的薄饼上抹一点甜面酱，放上鸭肉、葱丝和黄瓜。先折起底边，再把两侧合拢，一口咬下。']
 ];
 return `<section class="savour"><h2>${T('How to enjoy Peking duck','北京烤鸭，怎么吃？')}</h2><div class="bite-grid">${bites.map(([n,en,zh,body,bodyZh])=>`<article><button class="bitepic" onclick="openPhoto(${n})">${plate(duckSet[n])}<span class="image-tag">${credit(duckSet[n])}</span></button><h3>${T(en,zh)}</h3><p>${T(body,bodyZh)}</p></article>`).join('')}</div></section>`
}
function foodPage(i){
 const d=menu[i],isDuck=i===0&&!d.image;
 return `<div class="feature">${featureBack()}<div class="featuregrid">${photoStrip(foodImages[i])}<article class="buyblock">
 <p class="eyebrow">${d.group==='japanese'?T('Japanese classics','经典日料'):T('Chinese kitchen','中华食艺')}</p>
 <h1>${isDuck?T('Peking duck','古法北京烤鸭'):E(tm(d,'name'))}</h1>
 <p class="featurelead">${isDuck?T('The skin crackles at the first bite. Wrap a warm slice in a thin pancake with cool cucumber, scallion and sweet bean sauce.','枣红酥皮，轻咬便裂。趁热夹一片嫩肉，配上清脆的黄瓜、细葱丝和一点甜面酱，卷进薄饼里。'):E(tm(d,'desc'))}</p>
 <div class="detail-meta"><div><strong class="sum">${fmt(d.price)}</strong><small>${(liveMode()?T('Price','单价'):T('Sample price','示例单价'))}</small></div><div class="qty"><button onclick="S.qty=Math.max(1,S.qty-1);render()" aria-label="${T('Decrease','减少数量')}">−</button><b>${S.qty}</b><button onclick="S.qty++;render()" aria-label="${T('Increase','增加数量')}">+</button></div></div>
 <details class="noteField" ${S.itemNote?'open':''}><summary>${T('Add a request','添加菜品备注')}</summary><textarea aria-label="${T('Request','菜品备注')}" oninput="S.itemNote=this.value">${E(S.itemNote)}</textarea></details>
 ${d.available===false?'<p>'+T('Unavailable','暂停售卖')+'</p>':btn(icon('bag')+T('Add to basket','加入购物车')+' · '+fmt(d.price*S.qty),"add(S.item,S.qty,S.itemNote);go('cart')",'primary',true)}
 <p class="fineprint">${T('Please check ingredients and allergens with the restaurant.','食材及过敏原请与餐厅核实。')}</p>
 </article></div>${isDuck?savour():''}
 <div class="featurecraft">${isDuck?`<div class="oven"><button onclick="openPhoto(6)">${plate(duckSet[6])}<span class="image-tag">${credit(duckSet[6])}</span></button><div><p class="eyebrow">${T('Inside Hu Pan','湖畔后厨')}</p><h2>${T('From fire to table','从炉火到餐桌')}</h2><p>${T('The 2025 opening feature describes three ways to enjoy duck at Hu Pan. The skin comes with sugar, the meat with pancakes, and the bones are seasoned with salt and pepper. Ask about today’s serving options.','据湖畔开业报道，一只烤鸭分三吃。酥皮蘸糖、鸭肉卷饼，最后是椒盐鸭架。当日供应方式请向餐厅确认。')}</p></div></div>`:''}${d.craft?'<section class="craft-section"><h2>'+T('From the kitchen','制作工艺')+'</h2><p>'+E(d.craft)+'</p></section>':craft(d)}${d.allergens?'<p>'+T('Restaurant-provided ingredient information: ','餐厅提供食材信息：')+E(d.allergens)+'</p>':''}</div></div>`
}

render();
