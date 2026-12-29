/* Personal-library PDF mirror. The only writes are to the local Shiye index
 * and this profile's disposable checkpoint. No Zotero item or draft is edited.
 * The catalog's SHA-256 values are authoritative after any interruption. */
var ShiyeSync=(function(){
 'use strict';
 const pref='shiye.auto', limit=192*1024*1024;
 const listeners=new Set(), tick=ms=>new Promise(done=>setTimeout(done,ms));
 const inLab=()=>/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/i.test(PathUtils.profileDir);
 const statePath=()=>PathUtils.join(PathUtils.profileDir,'jun-shiye-sync-v1.json');
 let job=null,timer=null,watch=null,stopped=false,paused=false,started=false,dirty=false,needsStyles=true;
 let info={running:false,total:0,synced:0,unique:0,pending:0,failed:0,skipped:0,progress:0,
   current:'',last:0,error:'',failures:[],added:0,reused:0};
 function enabled(){return JR.readPref(pref,'1')!=='0'}
 function status(){return {...info,enabled:enabled(),failures:info.failures.map(x=>({...x}))}}
 function inform(patch){
   Object.assign(info,patch);
   if(!stopped)for(const fn of listeners)try{fn(status())}catch(e){Zotero.logError(e)}
 }
 function subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}
 function summary(rows,total=rows.length){
   let synced=0,failed=0,skipped=0;
   const keys=new Set(),failures=[];
   for(const r of rows){
     if(r.ok){synced++;keys.add(r.fp)}
     else if(r.error){
       if(r.skipped)skipped++;else failed++;
       failures.push({title:r.meta.title,key:r.meta.key,itemKey:r.meta.itemKey,error:r.error,skipped:!!r.skipped});
     }
   }
   return {total,synced,unique:keys.size,pending:total-synced-failed-skipped,failed,skipped,failures};
 }
 const cancelled=()=>stopped||paused;
 async function read(){
   try{
     const obj=JSON.parse(await IOUtils.readUTF8(statePath()));
     if(obj?.schema===1&&Array.isArray(obj.rows)&&obj.rows.every(r=>r.meta?.key))return obj;
   }catch{}
   return {rows:[],last:0,complete:false}
 }
 async function checkpoint(rows,complete,last){
   const path=statePath();
   const text=JSON.stringify({schema:1,complete,last,rows});
   // Reconstructible cache, never authoritative for the content of a draft.
   try{await IOUtils.writeUTF8(path,text,{tmpPath:path+'.tmp'})}
   catch{await IOUtils.writeUTF8(path,text)}
 }
 function source(p,a){
   const m=JR.meta(p);
   const crop=(v,n)=>Array.from(String(v||'')).slice(0,n).join('');
   return {title:crop(m.title||'未命名资料',1800),authors:crop(m.authors,1800),journal:crop(m.journal,320),
     doi:crop(m.doi,260),date:crop(m.date,100),url:crop(m.url,600),key:a.key,itemKey:p.key,libraryID:a.libraryID}
 }
 async function fingerprint(path){
   if(typeof IOUtils.computeHexDigest==='function'){
     try{return (await IOUtils.computeHexDigest(path,'sha256')).toLowerCase()}catch{}
   }
   await tick(0);
   return JR.sha256(path).toLowerCase();
 }
 const asError=e=>String(e?.message||e||'暂时无法收录。').slice(0,230);
 function failed(r,error,skip=false){
   r.ok=false;r.skipped=skip;r.error=asError(error);r.attempts=(r.attempts||0)+1;
   r.next=Date.now()+Math.min(6*3600000,300000*2**Math.min(r.attempts-1,7));
 }
 function success(r){
   r.ok=true;delete r.next;delete r.attempts;delete r.skipped;delete r.error;
 }
 function sourceList(rows){
   // Prefer actual publication records to standalone PDFs when bytes coincide.
   return rows.map(r=>r.meta).sort((a,b)=>
    Number(a.key===a.itemKey)-Number(b.key===b.itemKey)||Number(!!b.doi)-Number(!!a.doi)||a.key.localeCompare(b.key))
 }
 async function sync(force){
   const last=await read(),previous=new Map(last.rows.map(r=>[r.meta.key,r]));
   const uid=JR.user();
   await Zotero.Libraries.get(uid).waitForDataLoad('item');
   const all=await Zotero.Items.getAll(uid,false,false);
   const attachments=all.filter(a=>a.libraryID===uid&&!a.deleted&&a.isAttachment()&&a.isPDFAttachment()&&
      (!a.parentItemID||!!JR.parent(a))).sort((a,b)=>b.id-a.id);
   const rows=[],groups=new Map(),locations=new Map();
   let changed=force||!last.complete||last.rows.length!==attachments.length||
     Date.now()-last.last>=6*3600000;
   inform({last:last.last||0,total:attachments.length,current:'核对个人库 PDF',pending:attachments.length,
     synced:0,unique:0,failed:0,skipped:0,failures:[],added:0,reused:0});
   for(const [i,a] of attachments.entries()){
     if(cancelled())return;
     const p=JR.parent(a);
     if(!p)continue;
     const meta=source(p,a),prior=previous.get(a.key);
     const r={meta,ok:false};rows.push(r);
     try{
       const path=await a.getFilePathAsync().catch(()=>false);
       if(!path||!/^[A-Za-z]:[\\/].*\.pdf$/i.test(path))throw Error('未找到本机 PDF，请先下载或重新关联附件。');
       const stat=await IOUtils.stat(path);
       if(stat.type!=='regular'||!stat.size)throw Error('PDF 为空或不是普通文件。');
       if(stat.size>limit)throw Error('PDF 超过 192 MB，请先压缩。');
       r.sig=[path,stat.lastModified,stat.size];
       const same=prior?.fp&&JSON.stringify(prior.sig)===JSON.stringify(r.sig);
       r.fp=same?prior.fp:await fingerprint(path);
       if(!/^[a-f0-9]{64}$/.test(r.fp))throw Error('无法读取文件摘要。');
       if(same&&prior.ok)success(r);
       if(same&&prior.error&&!prior.skipped){
         r.attempts=prior.attempts||0;
         if(!force&&prior.next>Date.now()){r.error=prior.error;r.next=prior.next}
       }
       if(!same||!prior.ok&&!r.error||JSON.stringify(prior.meta)!==JSON.stringify(meta))changed=true;
       if(!groups.has(r.fp))groups.set(r.fp,[]);
       groups.get(r.fp).push(r);locations.set(a.key,path);
     }catch(e){
       failed(r,e,true);
       if(!prior?.skipped||prior.error!==r.error)changed=true;
     }
     if(i%10===0){inform({...summary(rows,attachments.length),progress:Math.round((i+1)*100/attachments.length)});await tick(6)}
   }
   if(cancelled())return;
   inform({...summary(rows),progress:0});
   // Refresh Zotero citation metadata even if no PDF bytes changed.
   if(needsStyles||changed){
     needsStyles=false;
     await Shiye.refreshStyles?.();
     if(cancelled())return;
   }
   if(!changed&&(!rows.length||await Shiye.hasIndex()))return;
   if(!rows.length&&!last.rows.length){inform({last:Date.now()});return}
   // Always reconcile against the real catalog after an interrupted batch.
   // No deletion API is used. A superseded managed source is merely hidden.
   await checkpoint(rows,false,last.last||0);
   const writer=await JR.writer();
   const catalog=await writer.catalog();
   if(cancelled())return;
   const existing=new Map(catalog.map(d=>[d.fp,d]));
   const changes=[],todo=[];
   for(const d of catalog){
     const group=groups.get(d.fp)||[];
     const refs=sourceList(group);
     if(JSON.stringify(d.refs)!==JSON.stringify(refs))changes.push({id:d.id,fp:d.fp,refs});
   }
   for(let i=0;i<changes.length;i+=40){
     if(cancelled())return;
     await writer.associate(changes.slice(i,i+40));
   }
   for(const [fp,group] of groups){
     if(existing.has(fp)){group.forEach(success);continue}
     for(const r of group)r.ok=false;
     if(group.some(r=>!r.error))todo.push(group);
   }
   const counts=summary(rows);
   inform({...counts,reused:counts.synced,current:''});
   await checkpoint(rows,false,last.last||0);
   let added=0,lastWrite=Date.now(),processed=0;
   for(const group of todo){
     if(cancelled())return;
     const refs=sourceList(group),primary=refs[0];
     inform({current:primary.title,progress:0});
     try{
       const data=await writer.syncFile({...primary,path:locations.get(primary.key)},
         (n,total)=>inform({progress:total?Math.min(100,Math.floor(n*100/total)):0}),cancelled);
       if(cancelled())return;
       if(data.fp!==group[0].fp)throw Error('索引期间 PDF 已变动，将重新核对。');
       await writer.associate([{id:data.id,fp:data.fp,refs}]);
       group.forEach(success);if(!data.duplicate)added++;
     }catch(e){
       if(cancelled())return;
       group.forEach(r=>failed(r,e));
       if(/拾页本地连接中断|旧版拾页|正在处理|启动|插件正在退出/.test(asError(e)))throw e;
     }
     inform({...summary(rows),added,progress:100});
     // During the initial bulk import, give recent additions and edits a turn
     // without waiting for every other PDF. The catalog resumes by fingerprint.
     if(++processed>=3&&dirty&&processed<todo.length){
       await checkpoint(rows,false,last.last||0);return
     }
     if(Date.now()-lastWrite>10000){
       await checkpoint(rows,false,last.last||0);lastWrite=Date.now();
     }
     await tick(20);
   }
   if(cancelled())return;
   const now=Date.now();
   await checkpoint(rows,true,now);
   inform({...summary(rows),last:now});
 }
 function schedule(delay){
   if(!started||stopped||!enabled())return;
   if(job){dirty=true;return}
   clearTimeout(timer);timer=setTimeout(()=>run(false),delay);
 }
 function run(force=false){
   if(stopped||!force&&!enabled())return Promise.resolve(status());
   if(job)return job;
   clearTimeout(timer);paused=false;dirty=false;
   inform({running:true,current:'核对个人库 PDF',progress:0,error:''});
   job=sync(force).catch(e=>{
     if(!cancelled())inform({error:asError(e)});
   }).then(()=>{
     job=null;inform({running:false,current:'',progress:0});
     schedule(dirty?2600:info.error||info.failed?300000:1200000);
     return status()
   });
   return job;
 }
 function start(options={}){
   if(started||(inLab()&&!options.test))return;
   started=true;stopped=false;
   watch=Zotero.Notifier.registerObserver({notify(action,type){
      if(type==='item'&&['add','delete','modify','trash','restore'].includes(action)){
        needsStyles=true;schedule(4500);
      }
   }},['item'],'junShiyeSync');
   read().then(cache=>{if(!job&&!stopped&&!info.last)inform({...summary(cache.rows),last:cache.last||0})});
   schedule(options.test?250:14500);
 }
 function stop(){
   stopped=true;started=false;paused=true;
   clearTimeout(timer);listeners.clear();
   if(watch!=null)Zotero.Notifier.unregisterObserver(watch);
   watch=null;
 }
 function enable(value){
   JR.configure(pref,value?'1':'0');
   if(value)schedule(0);else{paused=true;clearTimeout(timer)}
   inform({});return status();
 }
 return {start,stop,run,enable,status,subscribe}
})();
