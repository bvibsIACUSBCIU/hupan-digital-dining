'use strict';
/* HU PAN 页面内确认弹窗：替代原生 confirm()/prompt()/alert()。
   原生弹窗在自动化浏览器里会被静默取消，员工也会误以为点了没反应。
   用法：
     await hpConfirm('确认释放？', {confirmText:'确认释放'})        -> true/false
     await hpPrompt('原因', {label:'原因（顾客可见）', required:true}) -> string/null
     await hpAlert('已完结，是否清台？', {actions:[
       {label:'清台', value:'clear', primary:true},
       {label:'暂不清台', value:'later'}]})                        -> value/null（关闭时）
   无框架、自带样式；多次调用按顺序排队，不会叠两个弹窗。 */
(function(){
 if(window.hpConfirm&&window.hpPrompt&&window.hpAlert)return;
 const STYLE_ID='hp-modal-style';
 function ensureStyle(){
  if(document.getElementById(STYLE_ID))return;
  const style=document.createElement('style');
  style.id=STYLE_ID;
  style.textContent=[
   '.hp-modal{width:min(92vw,440px);max-height:88dvh;overflow:auto;border:1px solid #d8ddd5;border-radius:12px;',
   'padding:clamp(18px,4vw,26px);background:#fffefa;color:#1b332f;font:15px/1.55 system-ui,sans-serif;',
   'box-shadow:0 18px 50px rgba(18,40,34,.28)}',
   '.hp-modal::backdrop{background:rgba(21,43,36,.6)}',
   '.hp-modal h2{margin:0 0 10px;font-size:19px;line-height:1.35}',
   '.hp-modal .hp-modal-msg{margin:0;white-space:pre-line;overflow-wrap:anywhere}',
   '.hp-modal label{display:block;margin-top:14px;color:#60716c;font-size:14px}',
   '.hp-modal input,.hp-modal select{width:100%;box-sizing:border-box;margin-top:5px;font:inherit;',
   'border:1px solid #bbc9c1;border-radius:7px;min-height:48px;font-size:16px;background:#fff;color:#1b332f;padding:9px 12px}',
   '.hp-modal input[readonly]{background:#f6f5ee;color:#60716c}',
   '.hp-modal .hp-modal-hint{margin:6px 0 0;color:#60716c;font-size:13px}',
   '.hp-modal .hp-modal-error{margin:12px 0 0;color:#9f3522;white-space:pre-line;overflow-wrap:anywhere}',
   '.hp-modal .hp-modal-error a{color:#9f3522;font-weight:650;text-underline-offset:3px}',
   '.hp-modal .hp-modal-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:20px}',
   '.hp-modal button{font:inherit;cursor:pointer;border-radius:7px;min-height:48px;padding:9px 18px;',
   'border:1px solid #bbc9c1;background:#fff;color:#1b332f}',
   '.hp-modal button.hp-primary{background:#305343;border-color:transparent;color:#fff;font-weight:650}',
   '.hp-modal button.hp-danger{background:#9f3522;border-color:transparent;color:#fff;font-weight:650}',
   '.hp-modal button:disabled{opacity:.55;cursor:default}',
   '.hp-modal :focus-visible{outline:3px solid #b5863b;outline-offset:2px}'
  ].join('');
  document.head.append(style);
 }
 /* 排队执行，避免两个弹窗同时打开互相遮挡。 */
 let chain=Promise.resolve();
 function enqueue(open){
  const result=chain.then(open,open);
  chain=result.then(()=>{},()=>{});
  return result;
 }
 function show({title,message,input,actions,dismissValue}){
  return enqueue(()=>new Promise(resolve=>{
   ensureStyle();
   const previouslyFocused=document.activeElement;
   const dialog=document.createElement('dialog');
   dialog.className='hp-modal';
   dialog.setAttribute('role','alertdialog');
   dialog.setAttribute('aria-modal','true');
   const form=document.createElement('form');
   form.method='dialog';
   form.noValidate=true;
   if(title){
    const heading=document.createElement('h2');
    heading.textContent=title;
    form.append(heading);
   }
   const body=document.createElement('p');
   body.className='hp-modal-msg';
   body.textContent=message==null?'':String(message);
   form.append(body);
   let field=null,error=null;
   if(input){
    const label=document.createElement('label');
    label.textContent=input.label||'请输入';
    field=document.createElement('input');
    field.type=input.type||'text';
    if(input.placeholder)field.placeholder=input.placeholder;
    if(input.value!=null)field.value=input.value;
    if(input.pattern)field.pattern=input.pattern;
    if(input.title)field.title=input.title;
    if(input.inputMode)field.inputMode=input.inputMode;
    if(input.maxLength)field.maxLength=input.maxLength;
    if(input.required)field.required=true;
    field.autocomplete='off';
    label.append(field);
    form.append(label);
    if(input.hint){
     const hint=document.createElement('p');
     hint.className='hp-modal-hint';
     hint.textContent=input.hint;
     form.append(hint);
    }
    error=document.createElement('p');
    error.className='hp-modal-error';
    error.setAttribute('role','alert');
    error.hidden=true;
    form.append(error);
   }
   const bar=document.createElement('div');
   bar.className='hp-modal-actions';
   let settled=false;
   const finish=value=>{
    if(settled)return;
    settled=true;
    if(dialog.open)dialog.close();
    dialog.remove();
    if(previouslyFocused&&document.contains(previouslyFocused))previouslyFocused.focus?.({preventScroll:true});
    resolve(value);
   };
   const submitValue=()=>{
    if(!input)return actions.find(a=>a.primary)?.value??actions[0]?.value;
    const value=field.value.trim();
    if(input.required&&!value){
     error.textContent='请填写'+(input.label||'内容')+'。';
     error.hidden=false;
     field.focus();
     return undefined;
    }
    if(input.pattern&&value&&!new RegExp('^(?:'+input.pattern+')$').test(value)){
     error.textContent=input.title||'格式不正确，请核对后重试。';
     error.hidden=false;
     field.focus();
     field.select?.();
     return undefined;
    }
    return value;
   };
   for(const action of actions){
    const button=document.createElement('button');
    button.type=action.submit?'submit':'button';
    button.textContent=action.label;
    if(action.primary)button.className=action.danger?'hp-danger':'hp-primary';
    else if(action.danger)button.className='hp-danger';
    button.onclick=event=>{
     if(action.submit){
      /* 走 form submit 统一校验；这里只拦住默认关窗。 */
      event.preventDefault();
      const value=submitValue();
      if(value!==undefined)finish(value);
     }else finish(action.value);
    };
    bar.append(button);
   }
   form.append(bar);
   dialog.append(form);
   /* Esc / 点遮罩关闭：按取消处理，不执行任何动作。 */
   dialog.addEventListener('cancel',event=>{event.preventDefault();finish(dismissValue)});
   dialog.addEventListener('click',event=>{
    if(event.target!==dialog)return;
    const rect=dialog.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)finish(dismissValue);
   });
   form.addEventListener('submit',event=>{
    event.preventDefault();
    const value=submitValue();
    if(value!==undefined)finish(value);
   });
   document.body.append(dialog);
   const releaseLayer=window.hpShell?.pushLayer(()=>finish(dismissValue));
   dialog.addEventListener('close',()=>releaseLayer?.(),{once:true});
   dialog.showModal();
   const focusTarget=field||bar.querySelector('.hp-primary,.hp-danger')||bar.querySelector('button');
   focusTarget?.focus();
   if(field&&field.value)field.select?.();
  }));
 }
 window.hpConfirm=function(message,options={}){
  return show({
   title:options.title,
   message,
   dismissValue:false,
   actions:[
    {label:options.cancelText||'取消',value:false},
    {label:options.confirmText||'确认',value:true,primary:true,danger:!!options.danger,submit:true}
   ]
  });
 };
 window.hpPrompt=function(message,options={}){
  return show({
   title:options.title,
   message,
   dismissValue:null,
   input:{
    label:options.label||'请输入',
    placeholder:options.placeholder,
    value:options.defaultValue??options.value,
    required:!!options.required,
    pattern:options.pattern,
    title:options.patternTitle,
    hint:options.hint,
    inputMode:options.inputMode,
    maxLength:options.maxLength,
    type:options.type
   },
   actions:[
    {label:options.cancelText||'取消',value:null},
    {label:options.confirmText||'确认',value:true,primary:true,submit:true}
   ]
  });
 };
 window.hpAlert=function(message,options={}){
  const actions=Array.isArray(options.actions)&&options.actions.length
   ?options.actions.map((a,i)=>({label:a.label||'知道了',value:'value' in a?a.value:true,primary:!!a.primary||(i===0&&!options.actions.some(x=>x.primary)),danger:!!a.danger}))
   :[{label:options.confirmText||'知道了',value:true,primary:true}];
  return show({title:options.title,message,dismissValue:null,actions});
 };
})();
