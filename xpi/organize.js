/* Local, opt-in personal library maintenance. Plans are data only. */
var Organize=(function(){
'use strict';
const scoped=/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/i.test(PathUtils.profileDir);
const base=scoped?PathUtils.join(PathUtils.profileDir,'plans'):PathUtils.join(LocalRuntime.root(),'Backups','migration');
const path=n=>PathUtils.join(base,n);
const findCollection=k=>Zotero.Collections.getByLibraryAndKey(JR.user(),k);
const findItem=k=>Zotero.Items.getByLibraryAndKey(JR.user(),k);
const need=(v,msg)=>{if(!v)throw Error(msg)};
const eq=(a,b)=>a.length===b.length&&a.every(x=>b.includes(x));
const file=async n=>JSON.parse(await IOUtils.readUTF8(path(n)));
const write=async(n,o)=>{
 const s=JSON.stringify(o,null,2);
 await IOUtils.writeUTF8(path(n),s);
 need(await IOUtils.readUTF8(path(n))===s,'整理清单校验失败。')
};
async function ensureCollection(name){
 let c=Zotero.Collections.getByLibrary(JR.user(),true).find(c=>c.name===name&&!c.deleted);
 if(!c){c=new Zotero.Collection();c.name=name;c.libraryID=JR.user();await c.saveTx()}
 return c
}
function validate(data){
 const {items,old,collections}=data;
 need(items.length>0&&items.length<2000&&old.length&&old.length<50,'整理范围有误。');
 const current={};
 for(const [key,info] of Object.entries(collections)){
  const c=findCollection(key);
  need(c&&!c.deleted&&c.name===info.name&&(!c.parentID?!info.parent:Zotero.Collections.get(c.parentID).key===info.parent),'分类已变化，停止整理。'+info.name);
  current[key]=c
 }
 const known=new Map();
 for(const row of items){
  const it=findItem(row.key);
  need(it&&!it.deleted&&it.isTopLevelItem()&&!known.has(it.key),'条目已改变或重复。'+row.key);
  need(eq(it.getCollections().map(id=>Zotero.Collections.get(id).key).filter(k=>old.includes(k)),row.old),'原分类已变化。'+row.key);
  need(row.targets.length&&row.targets.every(k=>(k==='REVIEW'||current[k])&&!old.includes(k)),'目标类别无法识别。');
  known.set(it.key,it)
 }
 for(const k of old){
  const c=current[k];
  need(c&&c.getChildCollections().every(child=>old.includes(child.key)),'旧分类有新增子目录，已停止。');
  need(eq(c.getChildItems().map(it=>it.key),items.filter(row=>row.old.includes(k)).map(row=>row.key)),'旧分类出现额外条目，已停止。'+c.name)
 }
 return {known,current}
}
async function apply(data,mode='move'){
 await Zotero.Libraries.get(JR.user()).waitForDataLoad('item');
 need(['move','tag','retain'].includes(mode),'未指定处理方式。');
 validate(data);
 const review=data.items.some(row=>row.targets.includes('REVIEW'))?await ensureCollection('待核对'):null;
 const {known,current}=validate(data);
 const result={mode,time:new Date().toISOString(),items:[],previous:data.old,roots:data.old.filter(k=>!data.collections[k].parent),collections:data.collections};
 if(review)current.REVIEW=review;
 await Zotero.DB.executeTransaction(async()=>{
  for(const row of data.items){
   const item=known.get(row.key);
   const was=item.getCollections().map(id=>Zotero.Collections.get(id).key);
   const assigned=row.targets.map(k=>current[k].key);
   const added=assigned.filter(k=>!was.includes(k)),tags=[];
   for(const k of row.targets)item.addToCollection(current[k].id);
   if(mode!=='retain'){
    for(const k of row.old){
     if(mode==='tag'){
      const tag='原分类/'+current[k].name;
      if(!item.hasTag(tag)){item.addTag(tag);tags.push(tag)}
     }
     item.removeFromCollection(current[k].id)
    }
   }
   await item.save({skipDateModifiedUpdate:true});
   need(!item.deleted&&assigned.every(key=>item.inCollection(findCollection(key).id)),'条目归类校验失败。');
   result.items.push({key:item.key,was,added,tags})
  }
  if(mode!=='retain'){
   for(const k of result.roots){
    current[k].deleted=true;
    await current[k].save({deleteItems:false})
   }
  }
  for(const item of known.values())need(!item.deleted&&item.getCollections().length,'条目校验失败。')
 });
 return result
}
async function restore(result){
 let missing=[];
 for(const k of result.previous)if(!findCollection(k))missing.push(result.collections[k].name);
 need(!missing.length,'回收站中的原分类已清空。请使用迁移前备份。');
 await Zotero.DB.executeTransaction(async()=>{
  const pending=[...result.previous],restored=new Set();
  while(pending.length){
   let i=pending.findIndex(k=>!result.collections[k].parent||restored.has(result.collections[k].parent));
   need(i>=0,'分类层级有误。');
   const k=pending.splice(i,1)[0],c=findCollection(k);
   if(c.deleted){c.deleted=false;await c.save()}
   restored.add(k)
  }
  for(const row of result.items){
   const it=findItem(row.key);if(!it||it.deleted)continue;
   for(const k of row.was){
    const c=findCollection(k);if(c&&!c.deleted)it.addToCollection(c.id)
   }
   for(const k of row.added){
    const c=findCollection(k);if(c&&!c.deleted)it.removeFromCollection(c.id)
   }
   for(const tag of row.tags)if(it.hasTag(tag))it.removeTag(tag);
   await it.save({skipDateModifiedUpdate:true})
  }
 })
}
async function migrate(data,mode){
 if(await IOUtils.exists(path('collection-result.json')))throw Error('分类已经整理过。');
 validate(data);await write('collection-backup.json',data);
 let result=await apply(data,mode);
 await write('collection-result.json',result);
 return result.items.length
}
async function undo(){
 need(!await IOUtils.exists(path('restored.json')),'已经还原。');
 await restore(await file('collection-result.json'));await write('restored.json',{date:new Date()})
}
function noteBody(text,p,a){
 let lines=text.replace(/\r/g,'').split('\n'),out=[];
 for(let line of lines){
  if(!line.trim()||/^!\[.*?\]\(/.test(line))continue;
  if(a&&/^\[打开本地 PDF 全文\]/.test(line)){
   out.push('<p><a href="zotero://open-pdf/library/items/'+a.key+'?page=1">打开原文 PDF</a></p>');continue
  }
  if(a)line=line.replace(/^\[查看大图\]\([^)]+\)\s*·\s*/,'');
  const heading=/^#+ /.test(line);
  let s=JR.escape(line.replace(/^#{1,6}\s+/,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*/g,'').trim());
  if(!s)continue;
  if(a)s=s.replace(/PDF\s*第\s*(\d+)\s*页/g,(m,n)=>'<a href="zotero://open-pdf/library/items/'+a.key+'?page='+Number(n)+'">'+m+'</a>');
  out.push(heading?'<h3>'+s+'</h3>':'<p>'+s+'</p>')
 }
 return '<h2>文献解读 · '+JR.escape(p.title)+'</h2><p>叶脉解读 '+JR.escape(p.id)+'　'+JR.escape(p.doi)+'</p>'+out.join('')
}
function report(it,p){
 if(!it||!it.isRegularItem())return null;
 for(const id of it.getNotes()){
  const n=Zotero.Items.get(id);
  if(!n?.deleted&&(n?.getNote().includes('叶脉解读 '+p.id)||n?.getNote().includes('叶脉解读 daily-'+it.key+'　')))return n
 }
 return null
}
async function linkDocument(item,loc,type,label){
 const a=new Zotero.Item('attachment');
 a.libraryID=item.libraryID;a.parentID=item.id;
 a.attachmentLinkMode=Zotero.Attachments.LINK_MODE_LINKED_FILE;
 a.attachmentContentType=type;a.attachmentPath=loc;
 a.setField('title',label);
 await a.saveTx();
 if(type==='application/pdf')try{await Zotero.FullText.queueItem(a)}catch(e){Zotero.logError(e)}
 return a
}
async function attachReport(p,it,withPDF=true){
 need(it&&it.isRegularItem()&&it.libraryID===JR.user()&&!it.deleted,'只支持个人库中的文献。');
 need(p.local&&typeof p.md==='string'&&/^[A-Za-z]:[\\/].+\.md$/i.test(p.md)&&!p.md.includes('\0'),'解读路径无效。');
 const checked=await IOUtils.stat(p.md);
 need(checked.type==='regular'&&checked.size<3*1024*1024,'解读文件无法读取。');
 const md=await IOUtils.readUTF8(p.md);
 const paths=new Map();
 for(let id of it.getAttachments()){
  const a=Zotero.Items.get(id);
  if(!a||a.deleted)continue;
  const loc=await a.getFilePathAsync().catch(()=>false);
  if(loc)paths.set(loc.toLowerCase(),a)
 }
 let att=null;
 if(withPDF&&typeof p.pdf==='string'&&/^[A-Za-z]:[\\/].+\.pdf$/i.test(p.pdf)&&await IOUtils.exists(p.pdf)){
  att=paths.get(p.pdf.toLowerCase());
  if(!att&&!Array.from(paths.values()).some(a=>a.isPDFAttachment()))att=await linkDocument(it,p.pdf,'application/pdf','论文原文')
 }
 const linked=paths.get(p.md.toLowerCase())||await linkDocument(it,p.md,'text/markdown','原始解读 · Markdown');
 let note=report(it,p);
 if(!note){
  note=new Zotero.Item('note');note.libraryID=JR.user();note.parentID=it.id;
  note.setNote(noteBody(md,p,att));await note.saveTx()
 }
 return {id:it.id,key:it.key,noteID:note.id,pdfID:att?.id,mdID:linked.id}
}
async function history(mode,progress){
 const lib=await JR.lib();
 need(lib.adapted,'关闭原版叶脉后请重试。');
 const manifest=await file('readings.json');
 const records=new Map(lib.papers.filter(p=>!p.core&&!p.fromZotero).map(p=>[p.id,p]));
 const papers=[];
 for(const [id,m] of Object.entries(manifest)){
  const p=records.get(id);
  need(p&&p.en===m.title&&PathUtils.filename(p.md)===PathUtils.filename(m.md),'原报告已变动。'+id);
  const archive=LocalRuntime.papers()+'\\';
  need(m.md.startsWith(archive)&&m.md.endsWith('.md')&&await IOUtils.exists(m.md),'报告路径有误。');
  if(m.pdf)need(m.pdf.startsWith(archive)&&m.pdf.toLowerCase().endsWith('.pdf')&&PathUtils.filename(p.pdf)===PathUtils.filename(m.pdf)&&await IOUtils.exists(m.pdf),'全文路径有误。');
  papers.push({...p,topic:m.topic,md:m.md,pdf:m.pdf})
 }
 const find=await JR.lookup();
 const stats={time:new Date().toISOString(),added:0,linked:0,skipped:0,failed:[],records:[]};
 const importable=papers.filter(p=>!find(p));
 if(mode==='all'&&importable.length){
  let out=await JR.importMany(importable,'auto',false,progress);
  stats.added=out.added;
  for(let id of out.items)find.add(Zotero.Items.get(id))
 }
 const collections=JR.collections();
 for(const [i,p] of papers.entries()){
  try{
   const it=find(p);
   if(!it){stats.skipped++;continue}
   progress?.('关联解读 '+(i+1)+' / '+papers.length);
   if(i%20===0)await write('indexing.json',{linked:stats.linked,failed:stats.failed.length,total:papers.length});
   const destination=collections.find(c=>c.name===JR.targets(p.topic));
   if(destination&&!it.inCollection(destination.id)){it.addToCollection(destination.id);await it.saveTx({skipDateModifiedUpdate:true})}
   const entry=await attachReport(p,it);
   stats.records.push(entry);stats.linked++;
  }catch(e){stats.failed.push({id:p.id,error:String(e)})}
 }
 return stats
}
let pending=null;
async function start(){
 // Only process the opted-in local plan for this exact profile and launch.
 if(scoped||!await IOUtils.exists(path('job.json'))||await IOUtils.exists(path('started.json')))return;
 const job=await file('job.json');
 if(job.profile!==PathUtils.profileDir||job.process!==Services.appinfo.processID||job.version!==JunAddon.version||Math.abs(Date.now()-job.issued)>600000)return;
 await write('started.json',{time:new Date().toISOString()});
 const outcome={};
 if(job.classify){
  try{outcome.classified=await migrate(await file('map.json'),job.classify)}
  catch(e){outcome.error=String(e);Zotero.logError(e)}
 }
 if(['all','matched'].includes(job.history)){
  try{const h=await history(job.history,msg=>JunAddon.current?.notify(msg));await write('history.json',h);outcome.reports=h.linked;outcome.added=h.added}
  catch(e){outcome.historyError=String(e);Zotero.logError(e)}
 }
 await write('completed.json',outcome);
 JunAddon.current?.notify(outcome.error||outcome.historyError||'文库整理完成。')
}
async function status(){
 if(!await IOUtils.exists(path('collection-result.json'))||await IOUtils.exists(path('restored.json')))return 0;
 return (await file('collection-result.json')).items.length
}
return {apply,restore,migrate,undo,attachReport,report,noteBody,history,start,status};
})();
