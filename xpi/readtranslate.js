/* Serialize approved PDF translations. Cache by attachment and exact source
 * paragraph so overlapping selections and page requests only pay once. */
var ReadTranslate=(()=>{
 'use strict';
 const WIDTH=4500,COUNT=24,MAXFILE=32*1024*1024;
 let queue=Promise.resolve();
 const valid=s=>typeof s==='string'&&s.length<=36000&&!!s.trim()&&!s.includes('\0');
 // Some models move a sentence into the previous JSON field and
 // return only its line number. Never reuse such a receipt for prose.
 const usable=(source,value)=>valid(value)&&
  !(/[A-Za-z]{3,}[\s\S]*[A-Za-z]{3,}/.test(source)&&!/\p{L}/u.test(value));
 function digest(text){
  const Encoder=Zotero.getMainWindow().TextEncoder;
  const bytes=new Encoder().encode(text),hash=Components.classes['@mozilla.org/security/hash;1'].createInstance(Components.interfaces.nsICryptoHash);
  hash.init(hash.SHA256);hash.update(bytes,bytes.length);
  return Array.from(hash.finish(false),ch=>ch.charCodeAt(0).toString(16).padStart(2,'0')).join('')
 }
 function split(text){
  const parts=[];
  while(text.length>WIDTH){
   let n=WIDTH;
   if(/[\uD800-\uDBFF]/.test(text[n-1]))n--;
   for(let i=n;i>n/2;i--){
    if(/[\s。！？；]/.test(text[i-1])){n=i;break}
   }
   parts.push(text.slice(0,n).trim());text=text.slice(n).trimStart()
  }
  if(text)parts.push(text);
  return parts
 }
 function prepare({attachment:a,paragraphs}){
  if(!a||a.deleted||!Number.isSafeInteger(a.libraryID)||a.libraryID<=0||!/^[A-Z0-9]{8}$/.test(a.key))
   throw Error('缺少对应的 PDF 附件，请重新打开原文。');
  if(!Array.isArray(paragraphs)||!paragraphs.length||paragraphs.some(t=>typeof t!=='string'||!t.trim()||t.includes('\0')))
   throw Error('未能读取有效正文，请选中原文后翻译。');
  if(paragraphs.length>2500||paragraphs.reduce((n,t)=>n+t.length,0)>120000)
   throw Error('当前内容过长，请分段选中后翻译。');
  const root=PathUtils.join(PathUtils.profileDir,'jun-reader-translations');
  const path=PathUtils.join(root,'zh-v1-'+a.libraryID+'-'+a.key+'.json');
  const unique=new Map();
  const lines=paragraphs.map(p=>split(p.trim()).map(t=>{
   const key=digest(t);unique.set(key,t);return key
  }));
  return {root,path,lines,unique}
 }
 async function load(path){
  if(!await IOUtils.exists(path))return Object.create(null);
  try{
   if((await IOUtils.stat(path)).size>MAXFILE)throw Error();
   const doc=JSON.parse(await IOUtils.readUTF8(path));
   if(doc.version!==1||!doc.rows||Array.isArray(doc.rows)||typeof doc.rows!=='object')throw Error();
   return doc.rows
  }catch{throw Error('本机译文缓存暂时无法读取，未提交翻译。')}
 }
 function assemble({lines,unique},rows){
  if(lines.some(keys=>keys.some(k=>!usable(unique.get(k),rows[k]))))return null;
  return lines.map(keys=>keys.map(k=>rows[k]).join(''))
 }
 async function cached(opts){
  if(!opts.paragraphs?.length)return null;
  const plan=prepare(opts);
  return assemble(plan,await load(plan.path))
 }
 async function cachedRows(opts){
  const plan=prepare(opts),rows=await load(plan.path);
  return partial(plan,rows)
 }
 function partial(plan,rows){
  return plan.lines.map(keys=>keys.every(k=>usable(plan.unique.get(k),rows[k]))?keys.map(k=>rows[k]).join(''):'')
 }
 function batches(unique,rows){
  const all=[];
  let batch=[],size=0;
  for(const [key,text] of unique){
   if(usable(text,rows[key]))continue;
   if(batch.length>=COUNT||size+text.length>WIDTH){batch=[];size=0}
   if(!batch.length)all.push(batch);
   batch.push([key,text]);size+=text.length
  }
  return all
 }
 async function submit(texts){
  const name='jr-translate-'+Services.uuid.generateUUID().toString().slice(1,-1);
  const job=PathUtils.join(PathUtils.profileDir,name+'.json'),result=PathUtils.join(PathUtils.profileDir,name+'.result');
  let response;
  try{
   await IOUtils.writeUTF8(job,JSON.stringify({paragraphs:texts,langto:'zh-CN'}),{mode:'create'});
   await LocalRuntime.translate(job);
   response=JSON.parse(await IOUtils.readUTF8(result))
  }catch{throw Error('未收到完整的翻译回执，请先核对本机组件及用量。不会自动重试。')}
  finally{
   for(const file of [job,result])try{await IOUtils.remove(file,{ignoreAbsent:true})}catch{}
  }
  if(response?.error)throw Error(response.error);
  const values=response?.translations;
  if(!Array.isArray(values)||values.length!==texts.length||!values.every(valid))
   throw Error('译文与原文的段落数或格式不匹配，未显示不完整的译文。');
  const micro=Number.isSafeInteger(response.micro)&&response.micro>=0?response.micro:null;
  return {values,micro}
 }
 async function run(plan,{w,attachment,confirm,progress=()=>{},onBatch,alive=()=>true}){
  const present=()=>!attachment.deleted&&(!w||!w.closed)&&alive();
  if(!present())return null;
  const rows=await load(plan.path),jobs=batches(plan.unique,rows);
  if(!present())return null;
  if(!jobs.length)return assemble(plan,rows);
  const texts=jobs.flat().map(x=>x[1]);
  const size=texts.reduce((n,s)=>n+Array.from(s).length,0);
  const preview=texts.join('\n\n');
  const message='将向 OpenAI 发送 '+size+' 个原文字符，分 '+jobs.length+' 批翻译为中文。仅发送未缓存的文字，不发送 PDF 文件。按 API 用量单独计费，不占自动解读额度。译文仅缓存在本机。\n\n请确认允许外发以下原文。'+(preview.length>320?'下方为开头节选。':'')+'\n\n'+preview.slice(0,320)+(preview.length>320?'…':'');
  const ok=confirm?await confirm(message):Services.prompt.confirm(w||Zotero.getMainWindow(),'对照翻译 · 确认发送原文',message);
  if(ok!==true||!present())return null;
  await IOUtils.makeDirectory(plan.root,{ignoreExisting:true});
  for(let i=0;i<jobs.length;i++){
   if(!present())return null;
   const batch=jobs[i];
   progress('翻译中 · '+(i+1)+' / '+jobs.length+' 批');
   if(!present())return null;
   const {values,micro}=await submit(batch.map(x=>x[1]));
   let missed=0;
   batch.forEach(([key,text],n)=>{
    if(usable(text,values[n]))rows[key]=values[n].trim();
    else missed++;
   });
   // Persist even when the user changed pages while this request ran.
   try{
    const data=JSON.stringify({version:1,rows});
    const Encoder=Zotero.getMainWindow().TextEncoder;
    if(new Encoder().encode(data).length>MAXFILE)throw Error();
    await IOUtils.writeUTF8(plan.path,data,{tmpPath:plan.path+'.tmp'})
   }catch{throw Error('本批翻译已完成，但无法保存缓存。后续翻译已停止，请先核对磁盘和费用。')}
   // Publish complete paragraphs only, after the atomic cache write. A later
   // failure must not hide earlier batches or make them eligible for retry.
   if(onBatch&&present())onBatch(partial(plan,rows),micro);
   if(missed)throw Error(missed+' 段只返回数字或符号。有效译文已保存，可单独重译缺失的段落。');
  }
  return present()?assemble(plan,rows):null
 }
 async function translate(opts){
  const plan=prepare(opts);
  const result=queue.then(()=>run(plan,opts));
  queue=result.catch(()=>{});
  return result
 }
 return {translate,cached,cachedRows};
})();
