var JR=(function(){
'use strict';
const cc=Components.classes,ci=Components.interfaces,env=k=>Services.env.get(k),join=(...a)=>PathUtils.join(...a);
const user=()=>Zotero.Libraries.userLibraryID,local=()=>env('LOCALAPPDATA'),home=()=>join(local(),'JunResearch');
let root,cache,ym=null,linking=null,clock,running=false,stopped=false,versions={},synced=false;
const wait=ms=>new Promise(r=>setTimeout(r,ms)),warn=e=>Zotero.logError(e);
const file=p=>Zotero.File.pathToFile(p);
const saveText=async(path,text)=>{
  try{await IOUtils.writeUTF8(path,text,{tmpPath:path+'.tmp'})}
  catch(e){await IOUtils.writeUTF8(path,text);if(await IOUtils.readUTF8(path)!==text)throw e}
};
function digest(f){
  const input=cc['@mozilla.org/network/file-input-stream;1'].createInstance(ci.nsIFileInputStream);
  input.init(f,1,0,0);
  try{
    const hash=cc['@mozilla.org/security/hash;1'].createInstance(ci.nsICryptoHash);
    hash.init(hash.SHA256);hash.updateFromStream(input,0xffffffff);
    return Array.from(hash.finish(false),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  }finally{input.close()}
}
async function scriptEngine(name){
  const info=JunFiles[name],entry=name+'.py';
  const base=join(home(),'engines',name+'-'+info.hash.slice(0,16));
  const parts=info.parts.map(p=>{
    if(!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:py|txt|dll|md|docx|json)$/.test(p.name))throw Error('本机组件路径无效。');
    return {...p,path:p.name.split('/')};
  });
  const valid=dir=>parts.every(p=>{
    try{const f=file(join(dir,...p.path));return f.isFile()&&f.fileSize===p.size&&digest(f)===p.hash}
    catch{return false}
  });
  let dir=base;
  for(let i=0;i<3;i++){
    if(valid(dir))return join(dir,entry);
    if(!await IOUtils.exists(dir))break;
    dir=base+'-repair-'+(i+1);
  }
  if(await IOUtils.exists(dir)){
    if(valid(dir))return join(dir,entry);
    dir=base+'-'+Services.uuid.generateUUID().toString().slice(1,9);
  }
  for(const folder of new Set(parts.map(p=>PathUtils.parent(join(dir,...p.path))))){
    await IOUtils.makeDirectory(folder,{createAncestors:true,ignoreExisting:true});
  }
  const src=Services.io.newURI(root);
  if(src.scheme!=='jar')throw Error('请用完整 XPI 安装。');
  const archive=src.QueryInterface(ci.nsIJARURI).JARFile.QueryInterface(ci.nsIFileURL).file;
  const zip=cc['@mozilla.org/libjar/zip-reader;1'].createInstance(ci.nsIZipReader);
  zip.open(archive);
  try{for(const p of parts)zip.extract('engines/'+name+'/'+p.name,file(join(dir,...p.path)))}
  finally{zip.close()}
  if(!valid(dir))throw Error('本机解读组件校验失败，未提交付费请求。');
  return join(dir,entry);
}
async function engine(name){
  if(name==='review')return scriptEngine(name);
  if(versions[name])return versions[name];
  const info=JunFiles[name],dir=join(home(),'engines',info.hash.slice(0,16));
  await IOUtils.makeDirectory(dir,{ignoreExisting:true,createAncestors:true});
  const filename=name+'.exe';
  let dest=join(dir,filename),f=file(dest);
  const verify=()=>{try{return f.isFile()&&f.fileSize===info.size&&digest(f)===info.hash}catch{return false}};
  if(!verify()){
    // A previous interruption can leave a partial executable. Never load
    // it or overwrite a locked binary. Extract a fresh verified copy.
    if(f.exists()){
      dest=join(dir,'verified-'+filename);
      f=file(dest);
      if(verify()){versions[name]=dest;return dest}
      if(f.exists()){
        dest=join(dir,Services.uuid.generateUUID().toString().slice(1,9)+'-'+filename);
        f=file(dest);
      }
    }
    const src=Services.io.newURI(root);
    if(src.scheme!=='jar')throw Error('请用完整 XPI 安装。');
    const archive=src.QueryInterface(ci.nsIJARURI).JARFile.QueryInterface(ci.nsIFileURL).file;
    const zip=cc['@mozilla.org/libjar/zip-reader;1'].createInstance(ci.nsIZipReader);
    zip.open(archive);try{zip.extract('engines/'+filename,f)}finally{zip.close()}
    if(!verify())throw Error('组件解包校验失败。请重新安装插件。');
  }
  versions[name]=dest;
  return dest;
}
async function writer(){
  if(!synced){Shiye.configure({exe:await engine('Shiye')});synced=true}
  return Shiye;
}
async function localApi(base,route,data,timeout=30000){
  const opts={noCache:true,anon:true,followRedirects:false,successCodes:false,logBodyLength:0,errorDelayMax:0,timeout};
  if(data!==undefined){
    opts.body=JSON.stringify(data);
    opts.headers={'Content-Type':'application/json'};
  }
  let response;
  try{response=await Zotero.HTTP.request(data===undefined?'GET':'POST',base+'api/'+route,opts)}
  catch{throw Error('未能连接叶脉。请稍后重试。')}
  let obj;
  try{obj=JSON.parse(response.responseText)}catch{throw Error('叶脉的本地响应无法读取。')}
  if(response.status!==200)throw Error(obj.error||'本地请求失败。');
  return obj;
}
// The local gallery publishes this index. Native notes and the offline
// fallback can read it independently of the gallery process.
const leafDir=()=>join(local(),'YeMai');
const session=()=> 'jr-'+Services.appinfo.processID+'-'+Services.uuid.generateUUID().toString().slice(1,13);
let sid='',rebuilding=null,reading=null,lastAuto=0;
const indexPath=()=>join(leafDir(),'zotero-index-v1.json');
const fallbackPath=()=>join(home(),'zotero-index-backup-v1.json');
const emptyLibrary=()=>({adapted:true,papers:[],figs:[],warnings:[],degraded:true});
async function boardState(){
 for(const name of ['library.json','library.bak']){
  try{
   const s=JSON.parse(await IOUtils.readUTF8(join(leafDir(),name)));
   if(!Array.isArray(s.boards))continue;
   return {boards:s.boards.filter(b=>typeof b?.name==='string'&&Array.isArray(b.ids)),
           history:Array.isArray(s.history)?s.history:[],stars:Array.isArray(s.stars)?s.stars:[]};
  }catch{}
 }
 return {boards:[],stars:[],history:[]}
}
function decodeIndex(raw){
 const data=JSON.parse(raw);
 if(data?.schema!==1||!Array.isArray(data.papers))throw Error('图库索引格式不匹配。');
 const o={adapted:true,papers:[],figs:[],warnings:Array.isArray(data.warnings)?data.warnings.filter(s=>typeof s==='string'):[]};
 for(const p of data.papers){
  if(!p||typeof p.title!=='string'||!Array.isArray(p.figures))throw Error('图版条目缺失。');
  p.local=true;
  for(const f of p.figures){
   if(!f||typeof f.id!=='string'||typeof f.image!=='string')throw Error('图版路径缺失。');
   f.p=p;o.figs.push(f);
  }
  o.papers.push(p);
 }
 return o;
}
// A normal desktop launch and a packaged launcher may see different
// LocalAppData trees. The archive already used for this library is common to
// both. Keep its index scoped to this Zotero profile, away from the XPI.
async function mirrorPath(){
 try{
  const base='D:\\ZoteroResearch',name=PathUtils.filename(PathUtils.profileDir);
  if(/[\\/]hostlab[\\/]/i.test(PathUtils.profileDir)||!name||name==='.'||name==='..')return null;
  if(await IOUtils.exists(join(base,'Papers')))return join(base,'Indexes',name,'zotero-index-v1.json');
 }catch{}
 return null;
}
async function remember(dest,raw,stat){
 try{
  if(!dest)return;
  await IOUtils.makeDirectory(PathUtils.parent(dest),{ignoreExisting:true,createAncestors:true});
  if(await IOUtils.exists(dest)){
   const s=await IOUtils.stat(dest);
   if(s.lastModified>=stat.lastModified&&s.size===stat.size)return;
  }
  await saveText(dest,raw);
 }catch(e){warn(e)}
}
async function loadIndex(primaryOnly=false){
 const primary=indexPath(),mirror=await mirrorPath();
 const scan=async p=>{
   if(!p)return null;
   for(let i=0;i<3;++i)try{
    if(!await IOUtils.exists(p))return null;
    const stat=await IOUtils.stat(p);
    return stat.type==='regular'&&stat.size<192*1024*1024?{p,stat}:null;
   }catch{await wait(85)}
   return null;
 };
 const local=await scan(primary), shared=primaryOnly?null:await scan(mirror);
 const choices=[local,shared].filter(Boolean).sort((a,b)=>b.stat.lastModified-a.stat.lastModified);
 if(!primaryOnly)choices.push(await scan(fallbackPath()));
 for(const choice of choices){
  if(!choice)continue;
  const {p,stat}=choice;
  try{
   let text;
   for(let i=0;i<3;i++)try{text=await IOUtils.readUTF8(p);break}catch(e){if(i===2)throw e;await wait(90)}
   const next=decodeIndex(text);
   if(p===primary){
    next.indexStamp=stat.lastModified+':'+stat.size;
    if(!next.warnings.length&&next.figs.length){
      const complete=Promise.all([remember(fallbackPath(),text,stat),remember(mirror,text,stat)]);
      if(primaryOnly)await complete;
    }
   }else if(p===fallbackPath())next.recovered=true;
   return next;
  }catch(e){if(primaryOnly)warn(e)}
 }
 return null
}

async function snapshot(){
 if(rebuilding)return rebuilding;
 rebuilding=(async()=>{
  const exe=await engine('YeMai');
  if(stopped)throw Error('已停止更新。');
  let clock;
  try{
   await Promise.race([
    Zotero.Utilities.Internal.exec(exe,['--zotero','--snapshot']),
    new Promise((_,reject)=>{clock=setTimeout(()=>reject(Error('后台索引仍在生成。')),85000)})
   ]);
  }finally{clearTimeout(clock)}
  const data=await loadIndex(true);
  if(!data)throw Error('没有生成完整的图版索引。');
  if(!data.figs.length&&cache?.figs.length)throw Error('未发现可用的原图，保留现有索引。');
  cache=data;
  // When an editor is already running, keep its own copy current as well.
  if(ym&&!stopped)refreshLeaf().catch(warn);
  return data;
 })();
 try{return await rebuilding}finally{rebuilding=null}
}
async function lib(force=false){
 if(force)return snapshot();
 if(reading)return reading;
 reading=(async()=>{
   const before=cache;
   let primary=false;
   if(before){
    if(!ym)return before;
    try{
     const stat=await IOUtils.stat(indexPath());
     if(before.indexStamp===stat.lastModified+':'+stat.size)return before;
     primary=true;
    }catch{return before}
   }
   const loaded=await loadIndex(primary);
   if(cache===before)cache=loaded||before||emptyLibrary();
   return cache;
 })();
 try{return await reading}finally{reading=null}
}
function needsRepair(){
 if(rebuilding||(!cache?.degraded&&!cache?.recovered)||Date.now()-lastAuto<120000)return false;
 lastAuto=Date.now();return true;
}
async function probe(){
 if(!sid)return;
 try{
  const o=JSON.parse(await IOUtils.readUTF8(join(leafDir(),'zotero-session-'+sid+'.json')));
  if(!Number.isInteger(o.port)||o.port<1024||o.port>65535||!/^\/[A-Za-z0-9_-]{20,64}\/$/.test(o.prefix))return;
  const url='http://127.0.0.1:'+o.port+o.prefix;
  const ping=await localApi(url,'ping',undefined,1250);
  if(ping.ok&&ping.zotero)return {url,adapted:true};
 }catch{}
}
let refreshing=null;
async function refreshLeaf(){
 if(!ym||stopped)return;
 if(!refreshing)refreshing=(async()=>{
   const c=await probe();
   if(c&&!stopped)return localApi(c.url,'refresh',{},85000);
 })().finally(()=>{refreshing=null});
 return refreshing;
}
async function connect(){
 if(linking)return linking;
 linking=(async()=>{
  const up=await probe();if(up)return ym=up;
  const exe=await engine('YeMai');
  for(let attempt=0;attempt<2&&!stopped;attempt++){
   sid=session();
   const p=cc['@mozilla.org/process/util;1'].createInstance(ci.nsIProcess);
   p.init(file(exe));p.runwAsync(['--zotero','--session-id',sid],3,{observe(){}});
   const end=Date.now()+38000;
   do{
    await wait(215);
    if(stopped)return;
    const check=await probe();
    if(check)return ym=check;
    if(!p.isRunning)break;
   }while(Date.now()<end);
   if(p.isRunning)break;
  }
  throw Error('叶脉暂未就绪，可先查阅本机图版或返回文库。');
 })();
 try{return await linking}finally{linking=null}
}

async function capture(doc,page){
  let c=await connect();
  if(!c.adapted)throw Error('旧版叶脉正在运行。请关闭旧窗口，约两分钟后重试。');
  const res=await localApi(c.url,'zotero-add',{...doc,pdf:doc.path,page},90000);
  const fresh=await loadIndex(true);
  if(fresh)cache=fresh;else await snapshot();
  return res;
}
async function launch(f,board){
  const c=await connect();
  const link=c.url+(c.adapted&&f?'#figure='+encodeURIComponent(f.id):c.adapted&&board?'#board='+encodeURIComponent(board):'');
  if(JunAddon.current?.embedded)return JunAddon.current.embedded('leaf',link);
  Zotero.launchURL(link);
}
function localPath(path,ext){
  if(typeof path!=='string'||!/^[A-Za-z]:[\\/]/.test(path)||!ext.test(path)||path.includes('\0'))throw Error('没有可用的本机文件。');
  const f=file(path);if(!f.exists()||!f.isFile())throw Error('文件已移动，请刷新图库。');
  return f;
}
function src(f,thumb=true){
  if(f.image)return Services.io.newFileURI(localPath(f.image,/\.(?:png|jpeg|jpg|webp)$/i)).spec;
  throw Error('原图位置不可用，请重新扫描。')
}
function openMarkdown(path){
 Zotero.launchFile(localPath(path,/\.md$/i))
}
function librarySelection(win){
  const rdr=win?.Zotero_Tabs?.selectedType==='reader'&&Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
  if(rdr?.itemID)return [Zotero.Items.get(rdr.itemID)];
  return win?.ZoteroPane?.getSelectedItems?.()||[];
}
function parent(item){
  if(!item||item.deleted)return null;
  if(item.isRegularItem())return item;
  if(item.parentItemID)return parent(Zotero.Items.get(item.parentItemID));
  return item.isPDFAttachment()?item:null;
}
function unique(items){return Array.from(new Map(items.filter(Boolean).map(i=>[i.id,i])).values())}
function roots(items){return unique(items.map(parent))}
function pdfs(items){
  return unique(items.flatMap(i=>{
    if(!i||i.deleted)return [];
    const p=i.isAnnotation()?i.parentItem:i;
    if(p?.isPDFAttachment())return parent(p)?[p]:[];
    const r=parent(i);
    if(!r?.isRegularItem())return [];
    return r.getAttachments().map(id=>Zotero.Items.get(id)).filter(a=>a?.isPDFAttachment()&&!a.deleted)
  }))
}
function clean(x){return String(x||'').replace(/<\/?[a-z][^<>]*>/gi,'').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim()}
function field(p,k){try{return clean(p.getField(k))}catch{return ''}}
function doi(s){return (Zotero.Utilities.cleanDOI(String(s||''))||'').toLowerCase().replace(/[.,;]$/,'')}
function norm(s){return clean(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'')}
function meta(p){
  const authors=p.isRegularItem()?p.getCreators().map(c=>[c.lastName,c.firstName].filter(Boolean).join(' ')).join(', '):'';
  return {title:field(p,'title')||p.getDisplayTitle(),doi:doi(field(p,'DOI')||p.getExtraField?.('DOI')),date:field(p,'date'),authors,preprint:p.itemType==='preprint'||p.itemTypeID===Zotero.ItemTypes.getID('preprint'),journal:field(p,'publicationTitle')||field(p,'repository'),url:field(p,'url')}
}
async function docs(items){
  const out=[];for(const a of pdfs(items)){
    const path=await a.getFilePathAsync().catch(()=>false),p=parent(a);
    out.push({...meta(p),key:a.key,itemKey:p.key,libraryID:a.libraryID,path:path||'',aid:a.id});
  }
  return out;
}
function catalog(articles){
  const dois=new Map(),titles=new Map(),pmids=new Map(),keys=new Map();
  const titleKey=(title,preprint)=>(preprint?'P:':'J:')+title;
  function add(it){
    if(!it.isRegularItem()||it.deleted)return;
    const d=doi(field(it,'DOI')||it.getExtraField?.('DOI')),t=norm(field(it,'title'));
    const pmid=field(it,'PMID');
    keys.set(it.libraryID+'/'+it.key,it);
    if(d&&!dois.has(d))dois.set(d,it);
    if(pmid&&!pmids.has(pmid))pmids.set(pmid,it);
    if(t.length>12){
      const k=titleKey(t,it.itemTypeID===Zotero.ItemTypes.getID('preprint'));
      if(!titles.has(k))titles.set(k,[]);
      titles.get(k).push({it,d,pmid})
    }
  }
  for(const it of articles)add(it);
  function find(p){
    const original=p.fromZotero&&keys.get(p.libraryID+'/'+p.itemKey);
    if(original)return original;
    const d=doi(p.doi),pmid=clean(p.pmid);
    if(d&&dois.has(d))return dois.get(d);
    if(pmid&&pmids.has(pmid))return pmids.get(pmid);
    const matches=titles.get(titleKey(norm(p.en||p.title),p.preprint));
    return matches?.find(v=>(!d||!v.d||d===v.d)&&(!pmid||!v.pmid||pmid===v.pmid))?.it||null
  }
  find.add=add;
  return find
}
async function lookup(){
 await Zotero.Libraries.get(user()).waitForDataLoad('item');
 const items=await Zotero.Items.getAll(user(),true,false);
 return catalog(items)
}
// A gallery page number belongs to an exact PDF edition. Resolve it against
// native attachments, including linked and parentless files. Never open a DOI
// or hand a PDF to the Windows file association when the source is missing.
const pdfLocation=path=>String(path||'').replace(/\//g,'\\').toLowerCase();
function attachmentPath(item){
 try{
  const path=item.getFilePath();
  return typeof path==='string'&&/^[a-z]:[\\/].+\.pdf$/i.test(path)?path:'';
 }catch{return ''}
}
async function pdfDigest(path){
 if(typeof IOUtils.computeHexDigest==='function'){
  try{return (await IOUtils.computeHexDigest(path,'sha256')).toLowerCase()}catch{}
 }
 return digest(file(path));
}
function galleryParent(p,all){
 const daily=/^[A-Z0-9]{8}$/.test(p.dailyKey||'')&&fromKey({libraryID:user(),key:p.dailyKey});
 if(daily?.isRegularItem?.()&&!daily.deleted&&(!doi(p.doi)||!doi(field(daily,'DOI'))||
    doi(p.doi)===doi(field(daily,'DOI'))))return daily;
 return catalog(all)(p);
}
async function resolveGalleryPDF(p,stat,check){
 const uid=user(),src=pdfLocation(p.pdf);
 const fixed=p.fromZotero;
 await Zotero.Libraries.get(fixed?p.libraryID:uid).waitForDataLoad('item');
 check();
 const all=fixed?[]:await Zotero.Items.getAll(uid,false,false);
 const target=fixed?fromKey(p):galleryParent(p,all);
 let sourceHash;
 const identical=async path=>{
  if(!path)return false;
  if(pdfLocation(path)===src)return true;
  const disk=await IOUtils.stat(path).catch(()=>null);
  if(disk?.type!=='regular'||disk.size!==stat.size)return false;
  sourceHash??=pdfDigest(p.pdf);
  return (await sourceHash)===(await pdfDigest(path));
 };
 // An explicitly identified attachment must never be silently relinked.
 if(fixed){
  if(target?.isPDFAttachment?.()&&!target.deleted&&target.libraryID===p.libraryID&&
    parent(target)&&(!p.itemKey||parent(target).key===p.itemKey)&&await identical(attachmentPath(target)))return target;
  throw Error('图版与 Zotero 原文附件不再匹配，请刷新图库。');
 }
 const candidates=[];
 for(const a of all){
  if(a.libraryID!==uid||a.deleted||!a.isPDFAttachment()||!parent(a))continue;
  const path=attachmentPath(a);
  if(path)candidates.push({a,path});
 }
 // Prefer the matching publication (and its existing annotations). The same
 // document can also be stored under a directory junction or another filename.
 const preferred=[],other=[];
 for(const c of candidates)(target&&c.a.parentItemID===target.id?preferred:other).push(c);
 for(const pool of [preferred,other]){
  const hit=pool.find(v=>pdfLocation(v.path)===src);
  if(hit)return hit.a;
  for(let i=0;i<pool.length;i+=16){
   check();
   const batch=pool.slice(i,i+16);
   const matches=await Promise.all(batch.map(({path})=>identical(path)));
   const j=matches.indexOf(true);
   if(j>=0)return batch[j].a;
  }
 }
 const current=await IOUtils.stat(p.pdf).catch(()=>null);
 if(current?.type!=='regular'||current.size!==stat.size||current.lastModified!==stat.lastModified)
  throw Error('原文已变更，请刷新图库后重试。');
 check();
 if(stopped||target?.deleted||target&&attachmentBusy(target.key))throw Error('原文附件正在变更，请稍后重试。');
 const options={file:p.pdf,contentType:'application/pdf'};
 if(target){
  options.parentItemID=target.id;
  options.title='图版原文 · '+PathUtils.filename(p.pdf);
 }else{
  options.libraryID=uid;
  options.title=clean(p.en||p.title)||PathUtils.filename(p.pdf);
 }
 return Zotero.Attachments.linkFromFile(options);
}
// Serialize lookup and linking across the embedded UI and the cached gallery.
// Keep navigation per invocation so repeat opens still select the requested page.
const openedGallery=new WeakMap();
function gallerySource(a){
 if(!a||a.deleted)return null;
 const path=pdfLocation(attachmentPath(a));
 if(!path)return null;
 const opened=openedGallery.get(a);
 if(opened?.path===path)return opened.paper;
 return cache?.papers.find(p=>!p.fromZotero&&pdfLocation(p.pdf)===path);
}
let galleryTail=Promise.resolve();
function galleryAttachment(p,stat,check){
 const task=galleryTail.then(async()=>{
  const a=await resolveGalleryPDF(p,stat,check);
  if(!p.fromZotero)openedGallery.set(a,{path:pdfLocation(attachmentPath(a)),paper:p});
  return a;
 });
 galleryTail=task.catch(()=>{});
 return task;
}
function matchArticles(papers,items){
 const filtered=roots(items),find=catalog(filtered);
 return papers.filter(p=>find(p)||filtered.some(i=>p.fromZotero&&(p.itemKey===i.key||p.key===i.key)&&p.libraryID===i.libraryID))
}
function collections(){
 return Zotero.Collections.getByLibrary(user(),true).map(c=>({id:c.id,name:c.name,parent:c.parentID||0}))
}
function targets(topic){
  return ({T01:'C4 Evolution',T02:'Cis-regulation',T03:'Single-cell',T04:'CAM',T05:'Photoprotection',T06:'Virtual Cell',T07:'Foundation Models',T08:'Genome Assembly'})[topic]
}
function addAuthor(str){
 let s=clean(str),firstName='',lastName=s;
 if(s.includes(',')){[lastName,...s]=s.split(',');firstName=s.join(',').trim()}
 else if(/\s/.test(s)&&!/(consortium|group|collaboration|committee|team)\b/i.test(s)){
  let a=s.split(' ');
  if(/^[A-Z.-]{1,6}$/.test(a.at(-1))){firstName=a.pop();lastName=a.join(' ')}
  else{lastName=a.pop();firstName=a.join(' ')}
 }
 return {creatorType:'author',firstName,lastName,fieldMode:firstName?0:1}
}
function validURL(s){
 if(typeof s!=='string'||!/^https:\/\//i.test(s))return '';
 try{
  const u=new URL(s),h=u.hostname.toLowerCase();
  if(!h.includes('.')||h.endsWith('.local')||h.endsWith('.localhost')||h.endsWith('.internal')||h.includes(':')||/^[\d.]+$/.test(h)||u.username||u.password||u.port)return '';
  return u.href
 }catch{return ''}
}
function visit(p){
 const url=validURL(p.url)|| (doi(p.doi)?'https://doi.org/'+encodeURI(doi(p.doi)):'');
 if(!url)throw Error('没有可用的原文链接。');
 Zotero.launchURL(url)
}
function splitAuthors(p){
 if(Array.isArray(p.authors))return p.authors.map(clean);
 const str=clean(p.authors).replace(/\bet al\..*$/i,'').trim();
 if(!str)return [];
 return str.includes(';')?str.split(/\s*;\s*/):str.split(/,\s*(?=[^\d])/)
}
// Serialize only bibliographic writes. Each turn reads the current library, so a
// second window or the daily job can submit overlapping selections safely.
let writeTail=Promise.resolve(),lastBatch=null,fileWorkers=0;
const batches=new Set(),saving=new Set(),transfers=new Map(),fileQueue=[],deadlines=new Set();
const metadataBusy=()=>Array.from(batches).some(b=>b.phase==='metadata');
const attachmentBusy=key=>transfers.has(key);
function batchStatus(){
 const active=Array.from(batches),b=active.find(x=>x.phase==='metadata')||active[0]||lastBatch;
 const r=b?.result;
 return Object.freeze({active:!!active.length,phase:b?.phase||'idle',queued:Math.max(0,active.length-1),
   total:b?.total||0,processed:b?.processed||0,added:r?.added||0,duplicate:r?.duplicate||0,
   files:r?.files||0,missing:r?.missing||0,errors:r?.errors.length||(b?.phase==='error'?1:0),
   fileTotal:b?.fileTotal||0,fileDone:b?.fileDone||0,started:b?.started||0,
   updated:b?.updated||0,message:b?.message||''});
}
function batchMessage(b,message){
 b.updated=Date.now();b.message=message;
 // An old panel can be gone by the time its background task reports back.
 try{const p=b.progress?.(message);if(p?.then)Promise.resolve(p).catch(warn)}catch(e){warn(e)}
}
function bounded(promise,ms,message,onTimeout){
 let timer,expire;
 const expiry=new Promise((_,reject)=>{
  expire=()=>{onTimeout?.();reject(Error(stopped?'入库任务已停止。':message))};
  deadlines.add(expire);
  timer=setTimeout(expire,ms);
  if(stopped)expire();
 });
 return Promise.race([promise,expiry]).finally(()=>{clearTimeout(timer);deadlines.delete(expire)});
}
function stop(){
 stopped=true;clearInterval(clock);
 for(const expire of deadlines)expire();
}
function currentFile(t){
 return !stopped&&!t.expired&&transfers.get(t.it.key)===t&&!t.it.deleted&&
   Zotero.Items.get(t.it.id)?.key===t.it.key;
}
function unlockFile(t){
 if(transfers.get(t.it.key)===t)transfers.delete(t.it.key);
}
async function discardTemp(t){
 if(!t.dir||t.committing||t.cleaning)return;
 t.cleaning=true;
 try{await IOUtils.remove(t.dir,{recursive:true,ignoreAbsent:true});t.dir=null}
 catch(e){warn(e)}
 finally{t.cleaning=false}
}
// Store only while we still own the item. A storage commit already handed to
// Zotero cannot be cancelled. Keep just that item's guard until it settles.
async function attach(t,commit){
 if(!currentFile(t))return false;
 if(pdfs([t.it]).length)return true;
 t.committing=true;
 try{return await commit()}
 finally{t.committing=false;if(t.expired)unlockFile(t)}
}
async function importFile(t){
 const {p,it}=t,A=Zotero.Attachments;
 if(!currentFile(t))return false;
 if(pdfs([it]).length)return true;
 if(p.local){
  if(!p.pdf)return false;
  const f=localPath(p.pdf,/\.pdf$/i);
  return attach(t,()=>A.linkFromFile({file:f.path,parentItemID:it.id,contentType:'application/pdf'}));
 }
 const links=[p.pdf,...(Array.isArray(p.pdfs)?p.pdfs:[])].map(validURL).filter(Boolean);
 const resolvers=Array.from(new Set(links)).slice(0,6).map(url=>({url,accessMethod:'oa'}));
 // Don't start a late OA lookup after this paper has timed out.
 for(const resolver of A.getFileResolvers(it,['oa'])){
  resolvers.push(typeof resolver==='function'?async()=>currentFile(t)?await resolver():[]:resolver);
 }
 if(!resolvers.length)return false;
 // addFileFromURLs combines download and commit. A timeout around it would
 // allow the unobserved request to add a duplicate long after our return.
 const dir=(await A.createTemporaryStorageDirectory()).path;
 t.dir=dir;
 try{
  const path=join(dir,'file.tmp');
  if(!currentFile(t))return false;
  const result=await A.downloadFirstAvailableFile(resolvers,path,{
    enforceFileType:true,shouldDisplayCaptcha:false,
    onBeforeRequest(url){
     if(!currentFile(t)||!validURL(url)||pdfs([it]).length)throw Error('此项下载已停止。');
    }
  });
  if(!currentFile(t)||!validURL(result?.url))return false;
  const contentType=await Zotero.MIME.getMIMETypeFromFile(path);
  if(contentType!=='application/pdf'||!currentFile(t))return false;
  const title=result.title||'开放全文';
  const base=A.getFileBaseNameFromItem(it,{attachmentTitle:title})||'paper';
  const filename=await Zotero.File.rename(path,base+'.pdf');
  return await attach(t,async()=>{
   const saved=await A.createURLAttachmentFromTemporaryStorageDirectory({
    directory:dir,filename,title,contentType,url:result.url,libraryID:it.libraryID,parentItemID:it.id
   });
   if(saved)t.dir=null;
   return saved;
  });
 }finally{
  // Only the private directory allocated above is disposable. Never remove
  // it while a native save/move is in flight, even after a network timeout.
  await discardTemp(t);
 }
}
async function runFile(t){
 const b=t.batch,r=b.result;
 try{
  if(!currentFile(t))return;
  batchMessage(b,'已入库 '+r.added+' 篇，正在核对全文 '+b.fileDone+' / '+b.fileTotal);
  const added=await bounded(importFile(t),35000,'全文获取超时',()=>{
   t.expired=true;discardTemp(t).catch(warn);
  });
  if(added)r.files++;
  else r.missing++;
 }catch{r.missing++}
 finally{
  if(!t.committing)unlockFile(t);
  b.fileDone++;
  if(!stopped)batchMessage(b,'已入库 '+r.added+' 篇，全文核对 '+b.fileDone+' / '+b.fileTotal+'，已获取 '+r.files+' 份');
 }
}
function pumpFiles(){
 while(fileWorkers<2&&fileQueue.length){
  const t=fileQueue.shift();
  fileWorkers++;
  runFile(t).finally(()=>{fileWorkers--;t.resolve();pumpFiles()}).catch(warn);
 }
}
async function writeBatch(b,papers,destination,withFiles){
 if(stopped)throw Error('入库任务已停止。');
 batchMessage(b,'正在核对文库中的条目…');
 const find=await bounded(lookup(),30000,'读取文库超时。已保留已有条目，请稍后重试。');
 // Connector imports can arrive between two saveTx calls in the same batch.
 let observer;
 try{
  observer=Zotero.Notifier?.registerObserver({notify(event,type,ids){
   if(event!=='add'||type!=='item')return;
   for(const id of ids){
    const it=Zotero.Items.get(id);
    if(it?.libraryID===user()&&!saving.has(it))find.add(it);
   }
  }},['item'],'junBatch');
  await writeRows(b,papers,destination,withFiles,find);
 }finally{
  if(observer!=null)Zotero.Notifier.unregisterObserver(observer);
 }
}
async function writeRows(b,papers,destination,withFiles,find){
 const result=b.result,collectionList=collections();
 for(const [i,p] of papers.entries()){
   if(stopped)break;
   batchMessage(b,'正在处理 '+(i+1)+' / '+papers.length);
   let uncertain=false;
   try{
     const existing=find(p);
     if(existing){result.duplicate++;result.items.push(existing.id);continue}
     if(saving.size&&catalog(saving)(p))throw Error('上一次保存仍在等待 Zotero 确认，未重复写入。');
     const title=clean(p.en||p.title);
     if(!title)throw Error('缺少题名');
     const target=destination==='auto'?collectionList.find(c=>c.name===targets(p.topic))?.id:Number(destination);
     if(target&&!collectionList.some(c=>c.id===target))throw Error('目标分类已失效');
     const it=new Zotero.Item(p.preprint?'preprint':'journalArticle');
     it.libraryID=user();
     const fields={title,date:p.date,DOI:doi(p.doi),url:validURL(p.url),abstractNote:p.abstract,
       volume:p.volume,issue:p.issue,pages:p.pages,[p.preprint?'repository':'publicationTitle']:p.journal,
       language:p.language,ISSN:p.issn,PMID:p.pmid,PMCID:p.pmcid,libraryCatalog:!p.local&&p.source};
     for(const [k,v] of Object.entries(fields)){
      if(!v)continue;
      if(Zotero.ItemFields.isValidForType(Zotero.ItemFields.getID(k),it.itemTypeID))it.setField(k,clean(v))
     }
     const authors=splitAuthors(p).filter(s=>s&&s.trim()&&!/^et al/i.test(s)).map(addAuthor);
     if(authors.length)it.setCreators(authors);
     if(target)it.setCollections([target]);
     if(p.topic&&p.topic!=='custom')it.addTag('叶脉/'+p.topic);
     if(p.protocol===true)it.addTag('叶脉/Protocol');
     // Retain a reservation if a save outlives our UI timeout. Retrying the
     // same selection while Zotero is still committing must not add it twice.
     saving.add(it);
     const saved=Promise.resolve().then(()=>it.saveTx()).then(()=>{
       if((p.local||p.protocol===true)&&typeof Intake!=='undefined'){
        try{Intake.exclude(it.key)}catch(e){warn(e)}
       }
     }).finally(()=>saving.delete(it));
     await bounded(saved,30000,'Zotero 保存未确认，剩余条目未处理。稍后可重新核对入库。',()=>{uncertain=true});
     find.add(it);result.added++;result.items.push(it.id);
     if(withFiles&&!stopped){
      const t={batch:b,p,it};
      transfers.set(it.key,t);b.attachments.push(t);b.fileTotal++;
     }
   }catch(e){
     result.errors.push(clean(p?.title).slice(0,50)+' · '+String(e?.message||e));
     if(uncertain)break;
   }finally{b.processed++;b.updated=Date.now()}
 }
}
async function importMany(papers,destination,withFiles,progress,onWritten){
 const result={added:0,duplicate:0,files:0,errors:[],missing:0,items:[]};
 const list=Array.from(papers);
 const b={phase:'metadata',total:list.length,processed:0,fileTotal:0,fileDone:0,
   result,attachments:[],progress,started:Date.now(),updated:Date.now(),message:'等待写入文库…'};
 batches.add(b);
 const written=writeTail.then(()=>writeBatch(b,list,destination,withFiles));
 writeTail=written.catch(()=>{});
 try{
  await written;
  if(b.fileTotal){
   b.phase='files';
   if(onWritten)Promise.resolve().then(()=>onWritten()).catch(warn);
   batchMessage(b,'书目已入库，正在后台核对全文。');
   const files=b.attachments.map(t=>new Promise(resolve=>{t.resolve=resolve;fileQueue.push(t)}));
   pumpFiles();await Promise.all(files);
  }
  b.phase=result.errors.length&&!result.added&&!result.duplicate?'error':'done';
  b.message='新增 '+result.added+' 篇，跳过重复 '+result.duplicate+' 篇'+
   (b.fileTotal?'，已获取全文 '+result.files+' 份，等待全文 '+result.missing+' 份':'')+
   (result.errors.length?'，失败 '+result.errors.length+' 篇，'+result.errors[0]:'');
  return result;
 }catch(e){
  b.phase='error';b.message=String(e?.message||e);throw e;
 }finally{
  for(const t of b.attachments)if(!t.committing)unlockFile(t);
  batches.delete(b);
  b.progress=null;b.attachments.length=0;b.updated=Date.now();
  lastBatch=b;
 }
}
async function showItem(id){
 if(typeof JunAddon!=='undefined')JunAddon?.library?.();
 const w=Zotero.getMainWindow();w.focus();
 for(let i=0;i<50&&!w.ZoteroPane.collectionsView?.itemTreeView;i++)await wait(80);
 await w.ZoteroPane.selectItem(Number(id));
}
async function openPage(item,page,annotation){
 if(!item||item.deleted||!item.isPDFAttachment())throw Error('Zotero 附件已移走，请重新关联。');
 const number=Number(page);
 const opts=annotation?{annotationID:annotation}:Number.isSafeInteger(number)&&number>0?{pageIndex:number-1}:undefined;
 if(typeof JunAddon!=='undefined')JunAddon?.hide?.();
 Zotero.getMainWindow().focus();await Zotero.Reader.open(item.id,opts)
}
function fromKey(hit){return hit.key&&Zotero.Items.getByLibraryAndKey(hit.libraryID||user(),hit.key)}
function copy(s){cc['@mozilla.org/widget/clipboardhelper;1'].getService(ci.nsIClipboardHelper).copyString(s)}
function pageLink(a,page,annotation){
 const scope=a.libraryID===user()?'library':'groups/'+Zotero.Libraries.get(a.libraryID).groupID;
 return 'zotero://open-pdf/'+scope+'/items/'+a.key+'?page='+(page||1)+(annotation?'&annotation='+annotation:'')
}
const escape=s=>String(s||'').replace(/[&<>"']/g,a=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[a]));
async function createNote(parentID,heading,html){
 const it=Zotero.Items.get(Number(parentID));
 if(!it||it.libraryID!==user()||!it.isRegularItem()||it.deleted)throw Error('仅支持在个人库的父条目上添加笔记。');
 const note=new Zotero.Item('note');note.libraryID=user();note.parentID=it.id;
 note.setNote('<h2>'+escape(heading)+'</h2>'+html);
 await note.saveTx();return note
}
async function noteForPaper(it,p){
 // Versions of the same paper can have different page numbers. Only link a known attachment.
 const path=String(p.pdf||'').toLowerCase().replace(/\//g,'\\');
 const doc=(await docs([it])).find(d=>(p.fromZotero&&p.libraryID===d.libraryID&&p.key===d.key)||
   (path&&d.path.toLowerCase().replace(/\//g,'\\')===path));
 let html='<p>以下为已有中文解读，引用请核对原文。</p><p>'+escape(p.summary||p.title)+'</p>';
 if(p.relevance)html+='<p>'+escape(p.relevance)+'</p>';
 if(p.figures?.length)html+='<h3>图版目录</h3>';
 for(const f of p.figures||[]){
   const n=Number(f.page),label=Number.isSafeInteger(n)&&n>0?'PDF 第 '+n+' 页':'';
   const link=label&&doc?'<a href="'+escape(pageLink(doc,n))+'">'+label+'</a>':label;
   html+='<p><strong>'+escape(f.label)+'</strong>　'+escape(f.caption)+'　'+link+'</p>'
 }
 return createNote(it.id,'本地解读 · '+p.title,html)
}
const pref='extensions.junresearch.';
const readPref=(k,v)=>Services.prefs.getStringPref(pref+k,v);
function configure(k,v){Services.prefs.setStringPref(pref+k,String(v))}
async function radarRead(){
 try{return JSON.parse(await IOUtils.readUTF8(join(home(),'radar.json')))}catch{return null}
}
async function radar(options,progress){
 if(running)throw Error('文献雷达正在检索。请稍候。');
 running=true;
 try{
  let prev=await radarRead();
  const result=await Harvest.search({...options,round:Math.floor(Date.now()/86400000),recent:prev?.items?.slice(0,5).map(p=>p.topic)||[]},progress);
  const obj={...result,time:Date.now(),options};
  if(obj.sources.length){
   await IOUtils.makeDirectory(home(),{ignoreExisting:true,createAncestors:true});
   await saveText(join(home(),'radar.json'),JSON.stringify(obj))
  }
  return obj
 }finally{running=false}
}
function schedule(){
 const tick=async()=>{
  if(stopped||running||readPref('auto','0')!=='1')return;
  const now=new Date(),date=now.toDateString();
  if(now.getHours()<8||readPref('attempt','')===date)return;
  configure('attempt',date);
  try{
   let out=await radar({topic:readPref('topic','all'),days:21,query:'',limit:40});
   if(!out.sources.length)configure('status','今日订阅未连接到检索源。');
   else{
    configure('status','今日订阅找到 '+out.items.length+' 条候选。');
    JunAddon.current?.notify('订阅已更新。打开文献雷达查看新结果。')
   }
  }catch(e){configure('status','订阅失败。'+e.message)}
 };
 setTimeout(tick,12000);clock=setInterval(tick,900000)
}
async function pipeline(){
 const python=await IOUtils.exists('D:\\python3.12\\pythonw.exe');
 const key=await IOUtils.exists('D:\\ZoteroResearch\\Private\\openai.dpapi');
 return [python?'本机 Python 已就绪。':'找不到本机 Python。',key?'已找到 Windows 加密凭据。':'本机尚未配置加密凭据。'];
}
return {init(r){root=r},stop,lib,launch,writer,capture,src,openMarkdown,galleryAttachment,gallerySource,librarySelection,parent,roots,docs,meta,field,doi,norm,lookup,matchArticles,collections,targets,importMany,visit,showItem,openPage,fromKey,copy,batchStatus,attachmentBusy,noteForPaper,escape,radarRead,radar,schedule,readPref,configure,pipeline,user,engine,connect,refreshLeaf,validURL,clean,sha256:path=>digest(file(path)),
 state:boardState,emptyLibrary,needsRepair,
 get importing(){return metadataBusy()},get cache(){return cache},get running(){return running}};
})();
