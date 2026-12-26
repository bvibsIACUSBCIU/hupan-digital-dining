async function readOfficeZip(file){
 const bytes=new Uint8Array(await file.arrayBuffer()),v=new DataView(bytes.buffer),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50){end=i;break}
 if(end<0)throw Error('invalid_zip');const count=u16(end+10);if(count>4000||u16(end+4)!==0||u16(end+6)!==0)throw Error('zip_limit');
 let pos=u32(end+16);const files={};let total=0;
 for(let i=0;i<count;i++){
  if(pos+46>bytes.length||u32(pos)!==0x02014b50)throw Error('invalid_zip');
  const flags=u16(pos+8),method=u16(pos+10),size=u32(pos+20),plain=u32(pos+24),nl=u16(pos+28),extra=u16(pos+30),comment=u16(pos+32),offset=u32(pos+42),name=new TextDecoder().decode(bytes.slice(pos+46,pos+46+nl));pos+=46+nl+extra+comment;
  if(!/^(word\/document\.xml|xl\/(workbook\.xml|sharedStrings\.xml|worksheets\/sheet\d+\.xml))$/.test(name))continue;
  total+=plain;if(total>20000000||flags&1||![0,8].includes(method)||offset+30>bytes.length||u32(offset)!==0x04034b50)throw Error('zip_limit');
  const start=offset+30+u16(offset+26)+u16(offset+28);if(start+size>bytes.length)throw Error('invalid_zip');
  files[name]={async:async()=>{let data=bytes.slice(start,start+size);if(method===8){const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let out=[],n=0;try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>plain||n>20000000)throw Error('zip_limit');out.push(value)}}finally{await reader.cancel().catch(()=>{})}data=new Uint8Array(await new Blob(out).arrayBuffer())}if(data.length!==plain)throw Error('invalid_zip');return new TextDecoder().decode(data)}};
 }
 return {files,file:name=>files[name]||null};
}
/* Owner-side document text extraction; no file data is sent to an external extractor. */
async function extractKnowledgeFile(file){
 const ext=file.name.toLowerCase().split('.').pop();
 if(['txt','md','csv','json'].includes(ext))return await file.text();
 if(ext==='pdf'){
  const pdf=await import('/vendor/pdfjs/pdf.min.mjs');pdf.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.min.mjs';
  const doc=await pdf.getDocument({data:await file.arrayBuffer(),cMapUrl:'/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/',isEvalSupported:false,useSystemFonts:true}).promise;
  let out=[];try{for(let i=1;i<=Math.min(doc.numPages,100);i++){const page=await doc.getPage(i),t=await page.getTextContent();out.push(t.items.map(x=>x.str+(x.hasEOL?'\n':' ')).join('').trim());if(out.join('\n').length>18000)break}if(doc.numPages>100||out.join('\n').length>18000)throw Error('too_long');return out.join('\n\n')}finally{await doc.destroy()}
 }
 if(['docx','xlsx'].includes(ext)){
  const zip=await readOfficeZip(file);
  const xml=async name=>{const x=zip.file(name);if(!x)return null;const d=new DOMParser().parseFromString(await x.async('string'),'application/xml');if(d.querySelector('parsererror'))throw Error('invalid_xml');return d};
  const els=(node,tag)=>node?[...node.getElementsByTagNameNS('*',tag)]:[];
  if(ext==='docx'){const d=await xml('word/document.xml');return els(d,'p').map(p=>els(p,'t').map(t=>t.textContent).join('')).join('\n')}
  const strings=els(await xml('xl/sharedStrings.xml'),'si').map(si=>els(si,'t').map(t=>t.textContent).join(''));
  const files=Object.keys(zip.files).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const names=els(await xml('xl/workbook.xml'),'sheet').map(s=>s.getAttribute('name'));
  let out=[];for(let i=0;i<files.length;i++){const d=await xml(files[i]);out.push('['+(names[i]||'Sheet '+(i+1))+']');for(const row of els(d,'row')){out.push(els(row,'c').map(c=>{const v=els(c,'v')[0]?.textContent||'';return c.getAttribute('t')==='s'?strings[Number(v)]||'':c.getAttribute('t')==='inlineStr'?els(c,'t').map(t=>t.textContent).join(''):v}).join('\t'));if(out.join('\n').length>18000)throw Error('too_long')}}
  return out.join('\n')
 }
 return '';
}
