import media from '../client/assets/manifest.json' with {type:'json'};
import source from '../../docs/menu/menu-2026.json' with {type:'json'};

// The 2026 source is a numbered edition. Never renumber it when adding dishes.
// IDs and photos refer to dish numbers, not to the expanded list or translated names.
export const categories=source.categories.map(c=>({...c,name:c.nameEn}));
export const guidance='过敏原及辣度请告知服务员 / Please tell staff about allergies and spice preferences.';

export const menu2026=source.items.flatMap((dish,index)=>{
  const number=String(index+1).padStart(3,'0');
  const inquiry=dish.price.type==='by_weight';
  const choices=dish.variants.length?dish.variants:dish.options.length?dish.options:[null];
  return choices.map((choice,i)=>{
    const zh=choice?.labelZh||choice?.nameZh||'';
    const en=choice?.labelEn||choice?.nameEn||zh.replace('寸',' inch');
    const aed=choice?.amountAed??dish.price.amountAed;
    const suffix=choice?'-'+(dish.variants.length?'v':'o')+(i+1):'';
    const active=aed!=null;
    return {
      id:'m26-'+number+suffix,group:dish.category,
      name:dish.nameEn+(en?' · '+en:'')+(inquiry?' / kg':''),
      nameZh:dish.nameZh+(zh?' · '+zh:'')+(inquiry?' / 公斤':''),
      priceFils:active?aed*100:null,size:inquiry?'kg':choice?.labelZh||'',
      tags:dish.tags,waitMinutes:dish.waitMinutes,inquiry,
      photo:media.menu[number]?.src||'',image:'',stock:null,approved:false,
      active,dinein:active&&!inquiry,pickup:active&&!inquiry,delivery:active&&!inquiry&&!dish.waitMinutes,
      allergens:guidance
    };
  });
});
export const originals=new Map(menu2026.map(p=>[p.id,p]));

// Legacy consumers import this illustrative fallback. Quotes and AI must use
// menuCatalog(e) for current prices, availability and review state.
export const catalog=[];
