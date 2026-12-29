/* Personal-library paper intake. New papers plus an explicit local key list.
 * The daily scheduler owns the single worker, monetary ledger and crash receipt.
 * Never enumerate annotation text, user notes, tags or file paths for upload. */
var Intake=(function(){
'use strict';
const pref='inbox.v1',minute=60000,remoteLimit=18*1024*1024,localLimit=49999999;
const join=(...parts)=>PathUtils.join(...parts);
const newQueue=()=>({version:1,since:Date.now(),known:[],tasks:[],completed:0,last:''});
let api=null,q=newQueue(),seen=new Set(),timer=null,observer=null,working=false,generation=0;
let ready=false,problem='',staged=[],exclusions=new Set();
const validKey=key=>/^[A-Z0-9]{8}$/.test(key);
const byKey=key=>Zotero.Items.getByLibraryAndKey(JR.user(),key);
const isPaper=it=>!!(it&&!it.deleted&&it.libraryID===JR.user()&&it.isRegularItem()&&
  ['journalArticle','conferencePaper','preprint','bookSection'].includes(it.itemType||Zotero.ItemTypes.getName(it.itemTypeID)));
const titleOf=it=>JR.field(it,'title').slice(0,240);
const privateLabel=/(?:\bdraft\b(?!\s+genome)|\bunpublished\b|\bconfidential\b|\bprivate\b|未公开|未发表|保密|内部资料|草稿|手稿|未投稿|不解读|不上传|实验记录|科研灵感|叶脉\/Protocol|(?:^|[\s/])SOP(?:\s|$))/i;
const supplement=/(?:\b(?:supplement(?:al|ary)?|appendix|supporting (?:information|material)|data sheet|cover letter|peer review|reviewer comments?|response to reviewers)\b|附录|补充(?:材料|信息)|审稿意见)/i;
function excluded(it){
  if(!isPaper(it)||privateLabel.test(titleOf(it)))return true;
  return it.getTags().some(v=>privateLabel.test(v.tag)||/^叶脉\/(?:实验记录|科研灵感|写作|Protocol)/i.test(v.tag));
}
function reviewed(it){
  return !!Organize.report(it,{id:'daily-'+it.key})||it.getNotes().some(id=>{
    const n=Zotero.Items.get(id);
    return n&&!n.deleted&&/^(?:文献解读|每日一篇|AI 深度解读|本地解读)\s*·/.test(n.getNoteTitle());
  });
}
function auth(){
  const c=api.prefs();
  return c.intake&&c.ai&&c.pipeline;
}
function persist(){
  if(!ready||problem)return;
  try{
    q.known=Array.from(seen);
    api.set(pref,JSON.stringify(q),true);
  }catch(e){
    problem='入库记录无法写入，已停止新提交。';
    throw e;
  }
}
function state(){
  const rows=q.tasks.map(({key,title,status,phase,next,historical,reason})=>({key,title,status,phase,next,historical,reason,busy:!!JR.attachmentBusy?.(key)}));
  const processing=rows.filter(t=>t.phase==='working').length;
  const blocked=rows.filter(t=>t.phase==='blocked').length;
  const due=rows.filter(t=>!['blocked','working'].includes(t.phase)&&t.next<=Date.now()).length;
  let status=problem||(!ready?'正在读取入库记录…':'');
  if(!problem&&api){
    if(!api.prefs().intake)status='新论文自动解读已关闭，现有待办已保留。';
    else if(!auth())status='已保留待办，启用本机 API 深度解读后继续。';
    else if(!processing&&rows.length&&!api.enough())status='剩余额度不足一次预留，待办保留至额度恢复。';
    else if(!processing&&api.pending())status='正在等待上次解读的回执。';
  }
  return {total:rows.length,waiting:rows.length-processing-blocked-due,ready:due,blocked,processing,
    completed:q.completed,recent:q.recent||[],status,rows,history:q.historyImport?{
      added:q.historyImport.added,done:q.historyImport.done||0,linked:q.historyImport.linked||0,
      left:rows.filter(t=>t.historical).length}:null};
}
function wake(delay=1500){
  if(!api||!ready||problem)return;
  clearTimeout(timer);
  timer=setTimeout(()=>pump().catch(e=>Zotero.logError(e)),delay);
}
function touch(task,phase,status,after=0){
  task.phase=phase;task.status=status;task.next=Date.now()+after;
  q.last=status;persist();
}
function exclude(key){
  if(!validKey(key)||!api)return;
  if(!ready){exclusions.add(key);return}
  seen.add(key);
  q.tasks=q.tasks.filter(t=>t.key!==key);
  persist();
}
function skip(key){
  if(api?.pending()?.key===key)throw Error('解读已提交，请等待回执。');
  exclude(key);
  return state();
}
function retry(key){
  for(const t of q.tasks){
    if(key&&key!==t.key)continue;
    if(t.phase==='working'||t.phase==='blocked'||JR.attachmentBusy?.(t.key))continue;
    Object.assign(t,{phase:'ready',reason:'',next:0,tries:0,localChecked:false,status:'已安排重新检查'});
  }
  if(key){
    const i=q.tasks.findIndex(t=>t.key===key&&t.phase==='ready');
    if(i>0)q.tasks.unshift(...q.tasks.splice(i,1));
  }
  persist();wake(50);
  return state();
}
function defer(task,msg,reason){
  task.reason=reason;task.tries=(task.tries||0)+1;
  const delays=reason==='file'?[5,30,180,720,1440,4320,10080]:[10,60,240,720,1440];
  const mins=delays[Math.min(task.tries-1,delays.length-1)];
  touch(task,'waiting',msg,mins*minute);
}
function finish(row,ok){
  if(!api)return;
  if(!ready){staged.push({row,ok});return}
  const task=q.tasks.find(t=>t.key===row.key);
  if(!task)return;
  if(ok){
    if(!task.historical)q.recent=[{key:task.key,noteID:row.noteID,figures:row.figures,at:Date.now()},
      ...(q.recent||[]).filter(t=>t.key!==task.key)].slice(0,20);
    q.completed++;
    if(task.historical&&q.historyImport)q.historyImport.done=(q.historyImport.done||0)+1;
    q.last=row.status||'已存入解读库。';
    exclude(task.key);
  }else if(row.retryable){
    task.retryable=true;
    defer(task,row.status+' 将重新尝试。','worker');
  }else touch(task,'blocked',row.status||'需要核对回执，未再次提交。');
}
function candidate(it,added=false){
  if(!it||it.libraryID!==JR.user())return false;
  const pdf=it.isAttachment?.();
  if(pdf){
    if(!it.isPDFAttachment()||!it.parentItemID)return false;
    it=Zotero.Items.get(it.parentItemID);
    added=false;
  }
  if(!it||it.libraryID!==JR.user()||!it.isRegularItem()||!validKey(it.key))return false;
  const key=it.key,t=q.tasks.find(row=>row.key===key);
  if(!seen.has(key)){
    if(!added)return false;
    seen.add(key);
    if(!api.prefs().intake||!isPaper(it)||it.itemType==='bookSection'||excluded(it)||exclusions.has(key))return true;
    const created=Date.parse(String(it.dateAdded||'').replace(' ','T')+'Z');
    if(Number.isFinite(created)&&created+120000<q.since)return true;
    q.tasks.push({key,title:titleOf(it),phase:'waiting',status:'等待条目与 PDF 完成入库',next:Date.now()+20000,tries:0});
    return true;
  }
  if(!t||t.phase==='working'||t.phase==='blocked')return false;
  t.title=titleOf(it);
  t.localChecked=false;
  if(pdf){t.status='已收到 PDF，准备核对原文';t.reason='';t.phase='waiting';t.next=Date.now()+3500}
  else t.next=Math.min(t.next||Date.now(),Date.now()+20000);
  t.tries=0;
  return true;
}
function notify(event,type,ids){
  if(!api||type!=='item'||!['add','modify','trash','delete'].includes(event))return;
  if(!ready){staged.push({event,ids:ids.slice()});return}
  let changed=false;
  for(const id of ids){
    const it=Zotero.Items.get(id);
    if(it&&candidate(it,event==='add'))changed=true;
  }
  if(changed){persist();wake()}
}
// The historical pass is opt-in per profile. The complete key list and its
// receipt are saved together with the queue before scheduling any work.
function identity(it){
  return {doi:JR.doi(JR.field(it,'DOI')||it.getExtraField?.('DOI')),title:JR.norm(JR.field(it,'title'))};
}
function sameArticle(a,b){
  return a.doi&&b.doi?a.doi===b.doi:a.title.length>=12&&a.title===b.title;
}
function historicalReport(it,records){
  const row=records.get(it.key);
  let guide=!!(row&&!row.cost&&/本地.*导读/.test(row.mode||''));
  if(row&&!guide)return {reason:'review'};
  if(Organize.report(it,{id:'daily-'+it.key}))return {reason:'review'};
  let bilingual=false;
  for(const id of it.getNotes()){
    const n=Zotero.Items.get(id);
    if(!n||n.deleted)continue;
    const title=n.getNoteTitle();
    if(!/^(?:文献解读|每日一篇|AI\s*深度解读|本地解读|中英对照|双语翻译|本地导读)/.test(title))continue;
    const content=n.getNote();
    if(/叶脉解读\s+daily-|使用\s+gpt-|深度同行点评|图表深度解析/.test(content))return {reason:'review'};
    if(/叶脉解读\s+c[0-9a-f]{16}\b/i.test(content)||/中英对照|双语翻译|双语译文/.test(title)||
        (/^本地解读/.test(title)&&/以下为已有中文解读，引用请核对原文/.test(content))){
      bilingual=true;continue;
    }
    if(/本地导读按关键词定位原句|未发起付费请求|本地 PDF 导读/.test(content)||
       (guide&&(/^每日一篇/.test(title)||n.id===row?.noteID))){guide=true;continue}
    return {reason:'review'};
  }
  for(const id of it.getAttachments()){
    const a=Zotero.Items.get(id);
    if(!a||a.deleted||a.isPDFAttachment())continue;
    const label=JR.field(a,'title');
    if(/(?:深度解读|文献解读|全文解读|解读报告|^reading\.ai\.md$)/i.test(label))return {reason:'attached'};
    if(!guide&&!bilingual&&/(?:原始解读|解读\s*·\s*Markdown|^reading\.md$)/i.test(label))return {reason:'attached'};
  }
  return {upgrade:guide?'guide':bilingual?'bilingual':''};
}
function doneBefore(it,task){
  if(task.historical)return !!historicalReport(it,new Map(api.history().map(r=>[r.key,r]))).reason;
  return reviewed(it)||api.history().some(r=>r.key===it.key);
}
const hashOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
async function historicalSource(it,ref){
  if(!ref||!hashOK(ref.digest)||excluded(it))return null;
  if(ref.clean&&!hashOK(ref.clean))throw Error('无效的核对记录。');
  const key=it.key;
  // Paths are constructed only from Zotero data and the standard archive.
  // A plan never names a file on disk or supplies a download address.
  if(ref.open===true){
    const p=article(it),path=join(await api.archive(key),ref.clean?'source.pdf':'reading.pdf');
    if(!p.doi||!ref.doi||JR.doi(ref.doi)!==p.doi||JR.sha256(path)!==ref.digest)
      throw Error('开放全文未通过标识核对。');
    const file=ref.clean?join(await api.archive(key),'reading.pdf'):path;
    if(ref.clean&&JR.sha256(file)!==ref.clean)throw Error('本机核对副本已改变。');
    const st=await IOUtils.stat(file);
    if(st.type!=='regular'||st.size>=50000000)throw Error('公开文件大小无效。');
    const check=await api.inspect(p,await IOUtils.read(file),true);
    if(!check||excluded(it))throw Error('开放全文未通过题名核对。');
    let att=(await JR.docs([it])).find(d=>d.path===path);
    if(!att)att=await api.addFile(path,'开放全文 · 已核对 DOI','application/pdf',it.id);
    ref={...ref,primary:att.key};
  }
  if(!validKey(ref.primary))throw Error('缺少核实过的 PDF。');
  const result={primary:ref.primary,digest:ref.digest,clean:ref.clean||'',open:ref.open===true};
  if(typeof ref.title==='string'&&ref.title.length>=15&&ref.title.length<=600&&
    JR.norm(ref.title).includes(JR.norm(JR.field(it,'title')).replace(/^\d{1,3}(?=to)/,'')))result.title=ref.title;
  if(ref.doi&&!article(it).doi&&JR.doi(ref.doi)===ref.doi)result.doi=ref.doi;
  return result;
}
// An unattached public preprint may be filed only for an explicitly
// identified attachment matching the original digest and first-page DOI.
async function attachPreprint(s,items,job){
  if(!s||!validKey(s.primary)||!hashOK(s.digest)||!hashOK(s.clean)||!/^10\.1101\/[\d.]+$/.test(s.doi)
    ||typeof s.title!=='string'||s.title.length<20||privateLabel.test(s.title)||!Array.isArray(s.authors))return;
  const att=byKey(s.primary);
  if(!att||att.deleted||!att.isAttachment()||!att.isPDFAttachment()||att.getTags().some(v=>privateLabel.test(v.tag)))return;
  const file=await att.getFilePathAsync();
  if(!file||JR.sha256(file)!==s.digest)return;
  const copy=join(await api.archive(s.primary),'reading.pdf');
  if(!await IOUtils.exists(copy)||JR.sha256(copy)!==s.clean)return;
  const check=await api.inspect(s,await IOUtils.read(copy),true);
  if(!check||!check.pages.slice(0,2).join('').replace(/\s/g,'').includes(s.doi))return;
  let it=att.parentItemID&&Zotero.Items.get(att.parentItemID);
  if(it&&(!isPaper(it)||identity(it).doi!==s.doi))return;
  if(!it){
    if(items.some(i=>isPaper(i)&&identity(i).doi===s.doi))return;
    it=new Zotero.Item('preprint');it.libraryID=JR.user();
    for(const [k,v] of Object.entries({title:s.title,DOI:s.doi,url:'https://doi.org/'+s.doi,repository:'bioRxiv',date:s.date})){
      if(v&&Zotero.ItemFields.isValidForType(Zotero.ItemFields.getID(k),it.itemTypeID))it.setField(k,v);
    }
    if(!it.getField('DOI'))it.setField('extra','DOI: '+s.doi);
    it.setCreators(s.authors.slice(0,100).map(a=>({firstName:a.firstName,lastName:a.lastName,creatorType:'author'})));
    it.setCollections(att.getCollections());
    await Zotero.DB.executeTransaction(async()=>{
      await it.save();seen.add(it.key);
      att.parentID=it.id;await att.save();
    });
    items.push(it);
  }
  const fileCopy=join(await api.archive(it.key),'reading.pdf');
  if(!await IOUtils.exists(fileCopy))await IOUtils.copy(copy,fileCopy,{noOverwrite:true});
  if(JR.sha256(fileCopy)!==s.clean)return;
  job.keys.push(it.key);
  job.files[it.key]={primary:att.key,digest:s.digest,clean:s.clean,doi:s.doi};
}
async function reconcileVersions(job,token){
  const h=q.historyImport;
  if(!h||h.created!==job.created||!job.editions)return;
  h.versions=h.versions||{};
  for(const [key,v] of Object.entries(job.editions)){
    if(!api||generation!==token||!ready)return;
    if(!validKey(key)||!job.keys.includes(key)||h.versions[key]||!hashOK(v.digest))continue;
    try{
      const it=byKey(key),t=q.tasks.find(t=>t.key===key&&t.historical);
      if(!it||excluded(it)||!v.parentDoi||identity(it).doi!==v.parentDoi||api.pending()?.key===key)continue;
      const att=byKey(v.primary);
      if(!att?.isPDFAttachment?.()||att.parentItemID!==it.id||att.deleted||JR.sha256(await att.getFilePathAsync())!==v.digest)continue;
      if(v.open&&t&&t.source?.digest===v.digest&&t.phase!=='working'&&t.phase!=='blocked'){
        const verified=await historicalSource(it,v.open);
        if(!verified?.open)continue;
        t.source=verified;t.status='已关联核实的正式版本';t.next=0;
        h.versions[key]='open';
      }else if(v.doi&&v.doi!==v.parentDoi&&v.doi===JR.doi(v.doi)){
        if(t&&t.source?.digest===v.digest&&t.phase!=='working'&&t.phase!=='blocked'){
          t.source.edition={doi:v.doi,journal:JR.clean(v.journal).slice(0,160),date:JR.clean(v.date).slice(0,10),preprint:v.preprint===true};
          t.status='将按本机原文的实际版本解读';
          h.versions[key]='matched';
        }else if(!t&&hashOK(v.corrected)){
          const note=Organize.report(it,{id:'daily-'+key});
          if(!note||note.dateAdded!==note.dateModified||!note.getNote().includes('叶脉解读 daily-'+key))continue;
          const file=join(await api.archive(key),'reading.md');
          if(JR.sha256(file)!==v.corrected)continue;
          const text=await IOUtils.readUTF8(file);
          if(!text.includes('https://doi.org/'+v.doi))continue;
          const title=text.split('\n')[0].replace(/^#\s+/,'');
          note.setNote(Organize.noteBody(text,{title,id:'daily-'+key,doi:v.doi},att));
          await note.saveTx();
          h.versions[key]='corrected';
        }
      }
      persist();
    }catch(e){Zotero.logError(e)}
  }
}
// The one-time receipt may contain checked corrections for image-only
// material. Never replace a user-edited note or accept a path from the list.
// Recover a thesis filed under the journal paper sharing its title. Only an
// explicit, verified historical plan can request this. Preserve the attachment
// key and annotations, and link both records inside the same library.
async function reconcileThesis(job,token){
  const h=q.historyImport,v=job.thesis;
  if(!h||!v||h.created!==job.created||h.thesis||!ready||generation!==token||
     !validKey(v.paper)||!job.keys.includes(v.paper)||!validKey(v.primary)||
     !validKey(v.articlePDF)||!hashOK(v.digest)||!hashOK(v.articleHash)||!hashOK(v.review)||
     api.pending()?.key===v.paper)return;
  const paper=byKey(v.paper),article=byKey(v.articlePDF),att=byKey(v.primary);
  if(!paper||excluded(paper)||!v.doi||identity(paper).doi!==v.doi||
     !article?.isPDFAttachment?.()||!att?.isPDFAttachment?.()||article.deleted||att.deleted||
     article.parentItemID!==paper.id||att.key===article.key||att.libraryID!==paper.libraryID||
     !Organize.report(paper,{id:'daily-'+paper.key})||
     JR.sha256(await article.getFilePathAsync())!==v.articleHash||
     JR.sha256(await att.getFilePathAsync())!==v.digest)return;
  const fields=['title','university','date','url','firstName','lastName'];
  if(!fields.every(k=>typeof v[k]==='string'&&v[k].length>0&&v[k].length<=500)||
     !/^\d{4}(-\d{2})?$/.test(v.date)||!/^https?:\/\/nrs\.harvard\.edu\/urn-3:HUL\.InstRepos:\d+$/.test(v.url)||
     !JR.norm(JR.field(paper,'title')).includes(JR.norm(v.title))||v.title.length<20)return;
  const file=join(await api.archive(att.key),'thesis.md');
  if(JR.sha256(file)!==v.review)return;
  const text=await IOUtils.readUTF8(file);
  if(!text.startsWith('# ')||text.length>1000000||!text.includes(v.url)||!text.includes('博士')||
     !JR.norm(text).includes(JR.norm(v.title))||generation!==token||!ready)return;
  let target=att.parentItem;
  if(target?.id===paper.id){
    const matches=(await Zotero.Items.getAll(JR.user(),true,false)).filter(it=>
      it.itemTypeID===Zotero.ItemTypes.getID('thesis')&&JR.field(it,'url')===v.url);
    if(matches.length)return;
    target=new Zotero.Item('thesis');target.libraryID=paper.libraryID;
    for(const name of ['title','university','date','url'])target.setField(name,v[name]);
    target.setField('thesisType','PhD dissertation');
    target.setCreators([{creatorType:'author',firstName:v.firstName,lastName:v.lastName}]);
    target.setCollections(paper.getCollections());
    await Zotero.DB.executeTransaction(async()=>{
      if(att.parentItemID!==paper.id||att.deleted||paper.deleted||article.deleted)throw Error('来源已改变');
      await target.save();
      att.parentID=target.id;await att.save();
      target.addRelatedItem(paper);paper.addRelatedItem(target);
      await target.save();await paper.save();
    });
  }
  if(!target||target.deleted||target.itemTypeID!==Zotero.ItemTypes.getID('thesis')||
     JR.field(target,'url')!==v.url||!target.relatedItems.includes(paper.key))return;
  const id='daily-'+target.key;
  let note=Organize.report(target,{id});
  if(!note){
    note=new Zotero.Item('note');note.libraryID=target.libraryID;note.parentID=target.id;
    note.setNote(Organize.noteBody(text,{id,title:text.split('\n')[0].slice(2),doi:v.url},att));
    await note.saveTx();
  }
  const docs=await Promise.all(target.getAttachments().map(k=>Zotero.Items.get(k).getFilePathAsync()));
  if(!docs.includes(file))await api.addFile(file,'学位论文解读 · Markdown','text/markdown',target.id);
  h.thesis={key:target.key,pdf:att.key,note:note.key};
  persist();
}

async function reconcilePlates(job,token){
  const h=q.historyImport;
  if(!h||h.created!==job.created||!job.plates)return;
  h.plates=h.plates||{};
  for(const [key,v] of Object.entries(job.plates)){
    if(!api||!ready||generation!==token)return;
    if(!validKey(key)||!job.keys.includes(key)||h.plates[key]===v.corrected||!hashOK(v.corrected)||
       !hashOK(v.digest)||!validKey(v.primary)||api.pending()?.key===key)continue;
    try{
      const it=byKey(key),att=byKey(v.primary);
      if(!it||excluded(it)||!att?.isPDFAttachment?.()||att.deleted||att.parentItemID!==it.id||
         JR.sha256(await att.getFilePathAsync())!==v.digest)continue;
      let note=Organize.report(it,{id:'daily-'+key});
      const local=v.localReport===true&&q.tasks.find(t=>t.historical&&t.phase==='blocked'&&
        t.key===key&&t.source?.primary===att.key&&t.source.digest===v.digest);
      if(!local&&(!note||!note.getNote().includes('叶脉解读 daily-'+key)))continue;
      const dir=await api.archive(key),file=join(dir,'reading.md');
      if(JR.sha256(file)!==v.corrected)continue;
      const text=await IOUtils.readUTF8(file);
      if(!text.startsWith('# ')||text.length>1000000)continue;
      const title=text.split('\n')[0].replace(/^#\s+/,'');
      const body=Organize.noteBody(text,{id:'daily-'+key,title,doi:v.doi&&JR.doi(v.doi)||identity(it).doi},att);
      if(local){
        // A checked, locally supplied report can satisfy a blocked item.
        // Never clear the billing reservation or resubmit the PDF.
        const files=await Promise.all(it.getAttachments().map(id=>Zotero.Items.get(id).getFilePathAsync()));
        if(!files.includes(file))await api.addFile(file,'全文核读 · Markdown','text/markdown',it.id);
        if(!note){
          note=new Zotero.Item('note');note.libraryID=it.libraryID;note.parentID=it.id;
          note.setNote(body);await note.saveTx();
        }
        h.localReports=h.localReports||{};
        h.localReports[key]={note:note.key,previous:local.status};
        h.done=(h.done||0)+1;q.completed++;
        q.tasks=q.tasks.filter(t=>t!==local);
        q.last='已关联独立核读报告。原有用量记录保留，未重新提交。';
      }else if(note.dateAdded===note.dateModified&&note.getNote()!==body){
        note.setNote(body);await note.saveTx();
      }
      for(const pic of (v.assets||[]).slice(0,50)){
        if(!/^S?[1-9]\d?$/.test(pic.number)||!hashOK(pic.hash))continue;
        const path=join(dir,'figures','publisher','figure'+pic.number+'.png');
        if(JR.sha256(path)!==pic.hash)continue;
        const attached=await Promise.all(it.getAttachments().map(id=>Zotero.Items.get(id).getFilePathAsync()));
        if(!attached.includes(path))await api.addFile(path,'原始图版 · Figure '+pic.number,'image/png',it.id);
      }
      h.plates[key]=v.corrected;persist();
    }catch(e){Zotero.logError(e)}
  }
}
async function importHistory(items,token){
  const path=join(PathUtils.profileDir,'jun-history-import-v1.json');
  if(!await IOUtils.exists(path))return;
  const st=await IOUtils.stat(path);
  if(st.type!=='regular'||st.size>1024*1024)throw Error('历史导入清单无效。');
  const job=JSON.parse((await IOUtils.readUTF8(path)).replace(/^\uFEFF/,''));
  if(token!==generation||!ready)return;
  if(job?.version!==1||job.libraryID!==JR.user()||!Array.isArray(job.keys)||
     !Number.isSafeInteger(job.created)||job.created<1||job.created>Date.now()+300000)
    throw Error('历史导入清单与当前个人库不匹配。');
  if(q.historyImport?.created>=job.created){
    await reconcileVersions(job,token);
    await reconcilePlates(job,token);
    try{await reconcileThesis(job,token)}catch(e){Zotero.logError(e)}
    if(!ready||generation!==token)return;
    // A previous release could treat image-only trailing pages as missing.
    if(!q.historyImport.pageCheck){
      for(const t of q.tasks)if(t.historical&&t.source&&t.phase==='waiting'&&
        !t.retryable&&t.status?.startsWith('原文未下载或题名不匹配')){
        t.phase='ready';t.next=0;t.status='重新核对含无文字图版的原文';
      }
      q.historyImport.pageCheck=true;persist();
    }
    // Recheck only unverified archived open files in the original queue.
    // No new task, submission or receipt is created by this operation.
    if(q.historyImport.created===job.created)for(const t of q.tasks){
      if(!t.historical||t.source||q.historyImport.reasons?.[t.key]!=='fileCheck'||
         !job.files?.[t.key]?.open||!job.keys.includes(t.key)||t.phase==='blocked'||t.phase==='working')continue;
      if(!ready||generation!==token)return;
      const it=byKey(t.key);
      if(!it||excluded(it)||doneBefore(it,t))continue;
      try{
        const ref=await historicalSource(it,job.files[t.key]);
        if(!ref||!ready||generation!==token)return;
        t.source=ref;delete q.historyImport.reasons[t.key];
        touch(t,'ready','已核对公开原文及图版页，等待解读');
      }catch(e){Zotero.logError(e)}
    }
    return;
  }
  if(job.preprint&&job.files)try{await attachPreprint(job.preprint,items,job)}catch(e){Zotero.logError(e)}
  const source=await JR.lib();
  if(token!==generation||!ready)return;
  const old=(source?.papers||[]).filter(p=>p.md&&!p.fromZotero&&!p.core&&!/中英对照|双语翻译/.test(p.md))
    .map(p=>({doi:JR.doi(p.doi),title:JR.norm(p.en||p.title),dailyKey:p.dailyKey,pdf:p.pdf}));
  const records=new Map(api.history().map(r=>[r.key,r]));
  const seenPapers=[],queued=[],batch=[],upgrades=new Map();
  const summary={created:job.created,processedAt:Date.now(),added:0,skipped:0,
    alreadyQueued:0,existing:0,invalid:0,duplicates:0,reasons:{},upgrades:{}};
  const skip=(key,reason,field)=>{
    summary.skipped++;summary[field]++;
    if(validKey(key))summary.reasons[key]=reason;
  };
  const valid=new Map();
  for(const it of items){
    if(!isPaper(it))continue;
    valid.set(it.key,it);
    const {reason,upgrade}=historicalReport(it,records);
    if(reason)seenPapers.push({...identity(it),key:it.key,reason});
    if(upgrade)upgrades.set(it.key,upgrade);
  }
  const enrolled=new Set(q.tasks.map(t=>t.key));
  const reserved=api.pending()?.key;
  if(reserved)enrolled.add(reserved);
  for(const key of enrolled){
    const it=valid.get(key);if(it)queued.push(identity(it));
  }
  const requested=new Set();
  for(const key of job.keys){
    if(typeof key!=='string'||!validKey(key)||!valid.has(key)){
      skip(key,'invalid','invalid');continue;
    }
    if(requested.has(key)){summary.duplicates++;summary.skipped++;continue}
    requested.add(key);
    const it=valid.get(key);
    if(excluded(it)||(it.itemType==='bookSection'&&!job.files?.[key]?.open)){skip(key,'excluded','invalid');continue}
    if(enrolled.has(key)){skip(key,'queued','alreadyQueued');continue}
    const id=identity(it),same=seenPapers.find(p=>p.key===key)||seenPapers.find(p=>sameArticle(id,p));
    if(same){skip(key,same.key===key?same.reason:'reviewedDuplicate','existing');continue}
    const matched=old.find(p=>p.dailyKey===key||sameArticle(id,p));
    if(matched){skip(key,matched.pdf?'indexed':'indexedNoPDF','existing');continue}
    let source=null;
    try{source=await historicalSource(it,job.files?.[key])}
    catch(e){Zotero.logError(e);summary.reasons[key]='fileCheck';if(job.files?.[key]&&!job.files[key].open){skip(key,'fileCheck','invalid');continue}}
    if(token!==generation||!ready)return;
    const pdf=it.getAttachments().some(i=>{
      const a=Zotero.Items.get(i);return a&&!a.deleted&&a.isPDFAttachment();
    });
    batch.push({key,id,pdf,source,title:titleOf(it)});
  }
  // Where several historical items represent the same work, prefer the one
  // with an attached PDF. Keep all source items and their annotations intact.
  batch.sort((a,b)=>Number(b.pdf)-Number(a.pdf));
  for(const entry of batch){
    if(queued.some(id=>sameArticle(entry.id,id))){
      skip(entry.key,'duplicate','duplicates');continue;
    }
    queued.push(entry.id);seen.add(entry.key);
    const upgrade=upgrades.get(entry.key)||'';
    if(upgrade)summary.upgrades[entry.key]=upgrade;
    q.tasks.push({key:entry.key,title:entry.title,historical:true,source:entry.source,upgrade,phase:'ready',
      status:entry.pdf?'等待核对历史原文':'等待查找历史文献开放全文',next:0,tries:0});
    summary.added++;
  }
  summary.linked=0;
  // Link exact bibliographic duplicates in both directions without moving
  // attachments, merging the items or copying editable user notes.
  for(const [duplicate,primary] of Object.entries(job.duplicateOf||{})){
    if(token!==generation||!ready)return;
    if(!requested.has(duplicate)||!requested.has(primary)||summary.reasons[duplicate]!=='duplicate')continue;
    const a=valid.get(duplicate),b=valid.get(primary);
    if(!a||!b||excluded(a)||excluded(b)||a.id===b.id)continue;
    const x=identity(a),y=identity(b);
    if(!x.doi||x.doi!==y.doi||x.title.length<12||x.title!==y.title)continue;
    try{
      if(!a.relatedItems.includes(b.key)){a.addRelatedItem(b);await a.saveTx()}
      if(!b.relatedItems.includes(a.key)){b.addRelatedItem(a);await b.saveTx()}
      summary.linked++;
    }catch(e){Zotero.logError(e)}
  }
  q.historyImport=summary;
  q.last='历史文献已排队 '+summary.added+' 篇，跳过 '+summary.skipped+' 项。';
  persist();
}
async function start(hooks){
  stop();const token=generation;
  api=hooks;problem='';ready=false;staged=[];exclusions.clear();
  try{
    const old=api.read(pref,null);
    if(old&&(old.version!==1||!Array.isArray(old.tasks)||!Array.isArray(old.known)||
        !Number.isFinite(old.since)||!old.tasks.every(t=>validKey(t.key))))throw Error('无效的入库队列。');
    q=old||newQueue();seen=new Set(q.known);
    observer=Zotero.Notifier.registerObserver({notify},['item'],'junIntake');
    await Zotero.Libraries.get(JR.user()).waitForDataLoad('item');
    const items=await Zotero.Items.getAll(JR.user(),true,true);
    if(!api||generation!==token)return;
    const arriving=new Set(staged.filter(s=>s.event==='add').flatMap(s=>s.ids));
    const reserved=api.pending()?.key;
    for(const t of q.tasks){
      if(t.phase==='working'&&t.key!==reserved){t.phase='ready';t.next=0;t.status='恢复上次未完成的本地任务'}
      // Older versions also marked unavailable files as locally complete.
      if(t.localChecked&&!t.captureStamp)t.localChecked=false;
    }
    // First install establishes a durable boundary. Startup reconciliation
    // after this point catches additions whose notification was interrupted.
    for(const it of items){
      if(!it.isRegularItem()||!validKey(it.key))continue;
      if(!old&&!arriving.has(it.id))seen.add(it.key);
      else if(!seen.has(it.key))candidate(it,true);
    }
    // Rebuild recent links once for profiles predating the per-item receipts.
    if(!Array.isArray(q.recent)){
      q.recent=[];
      const target=Math.min(20,(q.completed||0)-(q.historyImport?.done||0));
      if(target>0){
        const daily=new Set(hooks.history().map(x=>x.key));
        const boundary=q.historyImport?.processedAt||q.since;
        for(const it of items.filter(it=>isPaper(it)&&!daily.has(it.key)&&
          Date.parse(String(it.dateAdded).replace(' ','T')+'Z')>=boundary)
          .sort((a,b)=>b.dateAdded.localeCompare(a.dateAdded))){
          const n=Organize.report(it,{id:'daily-'+it.key});
          if(n)q.recent.push({key:it.key,noteID:n.id,at:Date.parse(n.dateAdded.replace(' ','T')+'Z')});
          if(q.recent.length>=target)break;
        }
        q.recent.sort((a,b)=>b.at-a.at);
      }
    }
    ready=true;
    for(const key of exclusions)exclude(key);
    for(const msg of staged)msg.row?finish(msg.row,msg.ok):notify(msg.event,'item',msg.ids);
    staged=[];exclusions.clear();persist();
    try{await importHistory(items,token)}
    catch(e){
      if(token===generation)q.last='历史清单未能载入。已保留原有队列。';
      Zotero.logError(e);
    }
    if(token===generation)wake(6000);
  }catch(e){
    if(generation===token)problem='无法读取新论文队列，已暂停自动解读。';
    throw e;
  }
}
function stop(){
  generation++;
  prepared=null;
  clearTimeout(timer);
  if(observer!=null)try{Zotero.Notifier.unregisterObserver(observer)}catch{}
  observer=null;api=null;ready=false;
}
function article(it){
  const m=JR.meta(it),title=JR.field(it,'title').slice(0,600);
  const doi=JR.doi(m.doi);
  const tags=it.getTags().map(t=>t.tag);
  const topic=Harvest.topics.find(t=>tags.includes('叶脉/'+t.id))?.id||
    Harvest.topics.find(t=>t.terms?.some(s=>title.toLowerCase().includes(s.toLowerCase())))?.id||'';
  const preprint=m.preprint;
  const arxiv=/^https:\/\/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?)(?:\.pdf)?(?:[?#].*)?$/i.exec(m.url||'');
  const pmcid=(JR.field(it,'PMCID')||it.getExtraField?.('PMCID')||'').trim().toUpperCase();
  // Local notes, abstract fields, arbitrary URLs, filenames and Zotero tags
  // are not part of this request. Keep only source bibliographic fields.
  return {title,doi,authors:m.authors,date:m.date,preprint,journal:m.journal||JR.field(it,'proceedingsTitle'),
    source:'Zotero',topic,url:doi?'https://doi.org/'+doi:arxiv?'https://arxiv.org/abs/'+arxiv[1]:'',
    pdf:arxiv?'https://arxiv.org/pdf/'+arxiv[1]:'',pmcid:/^PMC\d+$/.test(pmcid)?pmcid:''};
}
function primary(d){
  const att=Zotero.Items.get(d.aid);
  if(!att||att.deleted||att.getTags().some(v=>privateLabel.test(v.tag)))return false;
  const label=JR.field(att,'title')+' '+String(d.path||'').split(/[\\/]/).pop().replace(/_/g,' ');
  return !privateLabel.test(label)&&!supplement.test(label);
}
function embeddedAnnotations(bytes){
  // Restrict PDF submission to clean articles. Some publisher PDFs include
  // a dangling name-tree entry which resolves to a literal empty dictionary.
  // A real attachment, an annotation, or an ambiguous tree is still blocked.
  const annotation=/\/(?:EmbeddedFile|FileAttachment|Filespec|AFRelationship)\b|\/Subtype\s*\/(?:Text|FreeText|Popup|Ink|Sound|Caret|Highlight|Underline|StrikeOut|Squiggly)\b/;
  let tree=false;
  for(let i=0;i<bytes.length;i+=16384){
    const s=String.fromCharCode(...bytes.subarray(Math.max(0,i-64),i+16384));
    if(annotation.test(s))return true;
    if(/\/EmbeddedFiles\b/.test(s))tree=true;
  }
  if(!tree)return false;
  const parts=[];
  for(let i=0;i<bytes.length;i+=16384)parts.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
  const source=parts.join('');
  if(/\/(?:ObjStm|Encrypt)\b/.test(source)||source.split('%%EOF',3).length!==2)return true;
  const marker=source.split('/EmbeddedFiles',3);
  if(marker.length!==2)return true;
  const target=/^\s*([1-9]\d{0,8})\s+(\d{1,5})\s+R\b/.exec(marker[1]);
  if(!target)return !/^\s*<<\s*>>/.test(marker[1]);
  const object=new RegExp('(?:^|[\\r\\n])\\s*'+target[1]+'\\s+'+target[2]+'\\s+obj\\b','g');
  if(!object.test(source))return true;
  const start=object.lastIndex;
  if(object.test(source))return true;
  return !/^\s*<<\s*>>\s*endobj\b/.test(source.slice(start,start+160));
}
async function localPages(task,docs,p){
  const it=byKey(task.key),token=generation;
  task.localChecked=false;
  for(const d of docs){
    if(!api||token!==generation||!q.tasks.includes(task)||!api.prefs().intake)return;
    if(!d.path)continue;
    touch(task,'working','正在本机核对图表与 PDF 页码');
    const result=await collectPages({intake:true,id:it.id,key:it.key,pdfID:d.aid,pdfKey:d.key},null,null,p);
    if(result.checked){
      task.localChecked=true;
      return result;
    }
  }
}
// The PDF worker preserves physical pages but can flatten all line breaks.
// Require a caption boundary AND title, not a bare mention of a figure or
// table. Keep supplementary numbers separate from the numbered main figures.
function captionPlan(pages){
  const best=new Map();
  const label=/(?<![\p{L}\p{N}])((?:Extended Data|Supplementary)\s+)?(Fig(?:ure)?\.?|图|Table|Tab\.|表)\s*(S?)([1-9]\d{0,2})(?![\dA-Za-z])/giu;
  const prose=/^(?:[),;]|(?:and|or|to|in|for|of|but|as|with|below|above|also|shows?|summari[sz]es?|presents?|illustrates?|depicts?|lists?|includes?|describes?|gives?|reports?|contains?|displays?|compares?|demonstrates?|provides?|indicates?|depicted|is|are|has|have|was|were|we|see)\b|显示|表明|列出|中|的|所示|可见|可知|见[图表])/i;
  for(const [i,raw] of pages.slice(0,180).entries()){
    const text=String(raw||'').slice(0,40000).normalize('NFKC');
    if(/(?:^|\s)(?:figure|table)\s+(?:captions|legends)\b/i.test(text))continue;
    for(const m of text.matchAll(label)){
      const table=/^(?:Tab|表)/i.test(m[2]);
      const before=text.slice(Math.max(0,m.index-60),m.index).trimEnd();
      const tail=text.slice(m.index+m[0].length,m.index+m[0].length+120);
      const separator=/^\s*([.:|｜–—。-])\s*/.exec(tail);
      const title=tail.slice(separator?.[0].length||0).trimStart();
      if(title.length<4||prose.test(title)||/^\d/.test(tail.trimStart()))continue;
      const start=!before||/[.!?。！？]$/.test(before);
      if(!start&&!/[\d%)]$|(?:^|\s)[A-H]$/.test(before)&&!/[|｜]/.test(separator?.[1]||''))continue;
      if(!separator&&(!start||!/^[A-Z\u3400-\u9fff]/.test(title)))continue;
      const id=(table?'T':'F')+(m[1]?.toLowerCase().startsWith('extended')?'E':m[1]||m[3]?'S':'')+m[4];
      const score=Number(!!separator)*2+Number(start);
      const old=best.get(id);
      if(!old||score>old.score)best.set(id,{id,page:i+1,score});
      else if(old.score===score&&old.page!==i+1)old.ambiguous=true;
    }
  }
  return [...best.values()].filter(c=>!c.ambiguous);
}
// Only the currently verified PDF's caption locations are kept in memory.
// No text, paths, or local page hints are added to a model request.
let prepared=null;
async function collectPages(row,receipt=null,pages=null,paper=null){
  const token=generation,hooks=api,empty={count:0,added:0,checked:false};
  if(!hooks||!row.pdfID||!validKey(row.pdfKey)||typeof JR.capture!=='function')return empty;
  const it=Zotero.Items.get(row.id),att=Zotero.Items.get(row.pdfID);
  const task=row.intake&&q.tasks.find(t=>t.key===row.key);
  const valid=()=>api===hooks&&token===generation&&(!row.intake||hooks.prefs().intake)&&
    (!task||q.tasks.includes(task))&&it?.key===row.key&&!excluded(it)&&
    att?.key===row.pdfKey&&att.parentItemID===it.id&&att.libraryID===JR.user()&&
    !att.deleted&&att.isPDFAttachment()&&!JR.attachmentBusy?.(row.key);
  if(!valid())return empty;
  const d=(await JR.docs([att])).find(x=>x.aid===att.id&&x.key===att.key&&x.itemKey===it.key&&primary(x));
  if(!d||!d.path||!/^[A-Z]:[\\/].+\.pdf$/i.test(d.path)||!valid())return empty;
  const f=await IOUtils.stat(d.path).catch(()=>null);
  if(!f||f.type!=='regular'||!f.size||f.size>128*1024*1024)return empty;
  const stamp=f.size+'@'+f.lastModified;
  const ref=task?.historical&&task.source;
  if(ref&&(ref.primary!==d.key||JR.sha256(d.path)!==ref.digest))return empty;
  const readyPlan=prepared?.key===att.key&&prepared.stamp===stamp&&prepared.token===token;
  if(!readyPlan){
    if(receipt?.digest&&!ref&&JR.sha256(d.path)!==receipt.digest)return empty;
    const bytes=await IOUtils.read(d.path,{maxBytes:f.size+1});
    if(bytes.length!==f.size||embeddedAnnotations(bytes)||!valid())return empty;
    if(!pages)pages=(await hooks.inspect(paper||article(it),bytes,true))?.pages;
    if(!pages)return empty;
  }
  if(!valid())return empty;
  const plan=readyPlan?prepared.plan:captionPlan(pages);
  const covered=new Set(),full=new Set(),seenPages=new Set();
  for(const fig of receipt?.figures||[]){
    if(!Number.isSafeInteger(fig?.page)||fig.page<1||fig.page>180)continue;
    if(fig.full===true)full.add(fig.page);
    if(/^S?[1-9]\d{0,2}$/i.test(fig.number))covered.add('F'+String(fig.number).toUpperCase());
  }
  // lib() reads the existing cache. Never ask for a full rebuild here.
  const indexed=async()=>{
    const source=(await JR.lib())?.papers?.find(x=>x.fromZotero&&x.key===d.key&&x.libraryID===d.libraryID);
    if(!source||source.versionStamp&&(f.size!==source.versionStamp[0]||
        Math.abs(f.lastModified-source.versionStamp[1]/1e6)>2))return;
    for(const fig of source.figures||[])if(Number.isSafeInteger(fig.page)&&fig.page>0)seenPages.add(fig.page);
  };
  await indexed();
  if(task?.captured===d.key&&task.captureStamp===stamp)
    for(const page of task.capturePages||[])seenPages.add(page);
  const base=seenPages.size,deadline=Date.now()+30000;
  let count=base,complete=true;
  const capture=async page=>{
    if(!valid()||Date.now()>=deadline)return false;
    const current=await IOUtils.stat(d.path).catch(()=>null);
    if(!current||current.size!==f.size||current.lastModified!==f.lastModified||!valid()||!primary(d))return false;
    try{
      const out=await JR.capture({...d,url:''},page);
      if(!valid())return false;
      if(page)seenPages.add(page);
      else await indexed();
      // The bridge returns the TOTAL for this attachment, not a delta.
      count=Math.max(count,seenPages.size,Number(out?.count)||0);
      return true;
    }catch(e){
      if(!page&&/未发现同时包含图版和图注/.test(e.message||''))return true;
      Zotero.logError(e);return false;
    }
  };
  // On a fresh paper the local engine can detect all illustrated pages in
  // one pass. A partial review must never recapture its already linked figures.
  const auto=!base&&!receipt?.figures?.length&&plan.some(c=>c.id.startsWith('F')&&c.page<=150);
  if(auto&&!await capture(0))complete=false;
  const targets=new Set();
  for(const {id,page} of plan){
    if(covered.has(id)||full.has(page)||seenPages.has(page))continue;
    if(auto&&!seenPages.size&&id.startsWith('F')&&page<=150)continue;
    targets.add(page);
  }
  for(const page of targets){
    if(!complete||!await capture(page)){complete=false;break}
  }
  if(!valid())return empty;
  if(task){
    task.captured=d.key;task.pages=count;task.captureStamp=stamp;task.capturePages=[...seenPages];
  }
  return {count,added:Math.max(0,count-base),checked:complete};
}
async function findOpen(p,valid){
  const candidates=api.links(p);
  let unsuitable=false;
  if(p.doi&&valid()){
    // Send only the public DOI to the built-in Zotero OA resolver and radar.
    // No authenticated page, cookie or arbitrary user URL is forwarded.
    const within=(promise,ms)=>new Promise((resolve,reject)=>{
      const clock=setTimeout(()=>resolve(null),ms);
      Promise.resolve(promise).then(resolve,reject).finally(()=>clearTimeout(clock));
    });
    const [resolved,found]=await Promise.allSettled([
      within(Zotero.Utilities.Internal.getOpenAccessPDFURLs?.(p.doi,{timeout:9500}),12000),
      within(Harvest.search({query:p.doi,topic:'all',limit:4,days:21}),19000)
    ]);
    if(!valid())return;
    if(Array.isArray(resolved.value))candidates.push(...api.links({pdfs:resolved.value.map(hit=>hit.url)}));
    for(const hit of found.value?.items||[])if(JR.doi(hit.doi)===p.doi){
      if(hit.pmcid)candidates.unshift(...api.links({pmcid:hit.pmcid}));
      candidates.push(...api.links(hit));
    }
  }
  const deadline=Date.now()+50000,blocked=new Set();
  for(const url of Array.from(new Set(candidates)).slice(0,5)){
    if(!valid()||Date.now()>=deadline)return;
    try{
      const bytes=await api.download(url,deadline,blocked);
      if(!bytes||bytes.length>remoteLimit)continue;
      if(embeddedAnnotations(bytes)){unsuitable=true;continue}
      const obj=await api.inspect(p,bytes);
      if(obj&&obj.pages.length<=65)return {bytes,pages:obj.pages};
    }catch{}
  }
  if(unsuitable)return {rejected:true};
}
async function process(task,token){
  const it=byKey(task.key);
  if(!it||excluded(it)||doneBefore(it,task)){
    exclude(task.key);return;
  }
  const p=article(it),hooks=api,ref=task.historical&&task.source;
  const itemIdentity={title:p.title,doi:p.doi};
  if(it.itemType==='bookSection'&&(!task.historical||!ref?.open))
    return defer(task,'书籍章节尚未取得可核对的全文。','file');
  if(ref?.title)p.title=ref.title;
  if(ref?.doi)p.doi=ref.doi;
  if(ref?.edition)Object.assign(p,ref.edition);
  if(p.doi&&p.doi!==itemIdentity.doi)p.url='https://doi.org/'+p.doi;
  const valid=()=>token===generation&&api===hooks&&ready&&!problem&&q.tasks.includes(task)&&
    auth()&&api.enough()&&!api.pending()&&!excluded(it)&&!JR.attachmentBusy?.(task.key)&&
    JR.field(it,'title').slice(0,600)===itemIdentity.title&&JR.doi(JR.meta(it).doi)===itemIdentity.doi;
  if(p.title.length<5||(!p.doi&&!p.pmcid&&!p.pdf&&!(ref&&p.authors&&p.title.length>=15)&&!(p.journal&&p.date&&p.authors))){
    return defer(task,'等待可核验的论文题名、DOI 或出版信息。','file');
  }
  const existing=(await Zotero.Items.getAll(JR.user(),true,false)).some(i=>{
    if(i.key===task.key||!isPaper(i))return false;
    const doi=JR.doi(JR.field(i,'DOI')||i.getExtraField?.('DOI'));
    if(p.doi&&doi)return p.doi===doi&&doneBefore(i,task);
    const t=JR.norm(p.title);
    return t.length>=12&&JR.norm(JR.field(i,'title'))===t&&doneBefore(i,task);
  });
  if(existing){
    q.last='该论文已在文库中解读，未重复提交。';exclude(task.key);return;
  }
  touch(task,'working','正在核对原文 PDF');
  if(task.historical&&!ref&&q.historyImport?.reasons?.[task.key]==='fileCheck')
    return defer(task,'归档版本未通过交叉核对，暂未提交。','file');
  const documents=await JR.docs([it]);
  const matches=documents.filter(primary).filter(d=>!ref||d.key===ref.primary);
  if(ref&&!matches.length)return defer(task,'原指定附件已变更，等待核对。','file');
  if(!matches.length&&documents.some(d=>Zotero.Items.get(d.aid)?.getTags().some(v=>privateLabel.test(v.tag))))
    return defer(task,'附件已标为敏感资料，未提交。','file');
  if(token!==generation||!q.tasks.includes(task))return;
  if(!auth()||!hooks.enough()){
    if(!hooks.prefs().intake)return;
    const result=await localPages(task,matches,p);
    if(token!==generation||!q.tasks.includes(task))return;
    if(!result?.checked)return defer(task,'等待本机可核验的原文 PDF，将自动重查。','file');
    return touch(task,'waiting',(task.pages?'已本地收录 '+task.pages+' 页。':'')+'等待 API 或额度恢复。');
  }
  await hooks.checkLocal();
  if(!valid())return;
  let doc=null,bytes=null,oversize=false,annotated=false,pages=null,sourceStat=null;
  for(const candidate of matches){
    if(!valid())return;
    if(!candidate.path||!/^[A-Z]:[\\/].+\.pdf$/i.test(candidate.path))continue;
    try{
      if(ref&&JR.sha256(candidate.path)!==ref.digest)continue;
      const file=ref?.clean?join(await hooks.archive(task.key),'reading.pdf'):candidate.path;
      if(ref?.clean&&JR.sha256(file)!==ref.clean)continue;
      const stat=await IOUtils.stat(file);
      if(stat.type!=='regular'||!stat.size)continue;
      if(stat.size>localLimit){oversize=true;continue}
      const data=await IOUtils.read(file,{maxBytes:localLimit+1});
      if(data.length!==stat.size)continue;
      if(embeddedAnnotations(data)){annotated=true;continue}
      const content=await hooks.inspect(p,data,true);
      if(!content)continue;
      if(content.pages.length>180){oversize=true;continue}
      doc=candidate;bytes=data;
      if(!ref?.clean||ref.clean===ref.digest){pages=content.pages;sourceStat=stat}
      break;
    }catch{}
  }
  if(!valid())return;
  if(!bytes&&matches.length){
    if(annotated)return defer(task,'检测到 PDF 内嵌批注或附加文件，未上传。请补入未批注的原文。','file');
    if(oversize&&!task.historical)await localPages(task,matches,p);
    if(token!==generation||!q.tasks.includes(task))return;
    return defer(task,oversize?'本机原文达到 50 MB 或超过 180 页，等待合适版本。':'原文未下载或题名不匹配，等待可核验 PDF。','file');
  }
  if(!bytes){
    touch(task,'working','正在查找与条目匹配的开放全文');
    const found=await findOpen(p,valid);
    if(!valid())return;
    if((await JR.docs([it])).some(primary))return touch(task,'waiting','已检测到新附件，等待入库完成。',8000);
    if(found?.rejected)return defer(task,'公开 PDF 可能带有批注或附加文件，等待干净版本。','file');
    if(!found?.bytes)return defer(task,'尚未取得开放全文，补入 PDF 后会自动继续。','file');
    ({bytes,pages}=found);
  }
  if(!valid())return;
  const dir=await hooks.archive(it.key),pdfPath=join(dir,'reading.pdf'),mdPath=join(dir,'reading.md');
  let original=await IOUtils.exists(mdPath);
  if(original&&task.historical&&task.upgrade==='guide'){
    // Preserve the existing guide untouched. Daily.finishReview saves the
    // deep report as a separate reading.ai.md and creates a new child note.
    const meta=await IOUtils.stat(mdPath);
    if(meta.type==='regular'&&meta.size<2*1024*1024){
      const text=await IOUtils.readUTF8(mdPath);
      if(/本地导读按关键词定位原句|未发起付费请求|本地 PDF 导读/.test(text)&&
        !/使用\s+gpt-|深度同行点评|图表深度解析/.test(text))original=false;
    }
  }
  if(original||await IOUtils.exists(join(dir,'reading.ai.md'))){
    return touch(task,'blocked','已有本地报告，未覆盖或重复提交。');
  }
  if(await IOUtils.exists(pdfPath)){
    const size=(await IOUtils.stat(pdfPath)).size;
    if(size!==bytes.length||(doc?(ref?.clean||JR.sha256(doc.path))!==JR.sha256(pdfPath):
       !(await IOUtils.read(pdfPath,{maxBytes:remoteLimit+1})).every((v,i)=>v===bytes[i])))
      return touch(task,'blocked','归档中的原文与条目不一致，未覆盖。');
  }else await IOUtils.write(pdfPath,bytes,{mode:'create'});
  if(!valid())return;
  let att=doc?Zotero.Items.get(doc.aid):null;
  if(!doc){
    if((await JR.docs([it])).some(primary))return defer(task,'已检测到新附件，稍后核对。','file');
    att=await hooks.addFile(pdfPath,'开放全文','application/pdf',it.id);
    sourceStat=await IOUtils.stat(pdfPath);
  }
  if(!att||att.deleted||att.parentItemID!==it.id||doneBefore(it,task)||!valid())return;
  const row={intake:true,verifiedLocal:!!doc,date:hooks.date(),id:it.id,key:it.key,title:p.title,doi:p.doi,topic:p.topic,
    source:'Zotero',dir,noteID:null,mdID:null,pdfID:att.id,pdfPath,pdfKey:att.key,mdPath,
    mode:'入库解读',cost:0,status:'',retryable:!!task.retryable,
    captured:task.captured===att.key?task.pages:0};
  if(pages&&sourceStat)prepared={key:att.key,token,stamp:sourceStat.size+'@'+sourceStat.lastModified,plan:captionPlan(pages)};
  try{
    await hooks.review(row,p,status=>touch(task,'working',status),
      ()=>valid()&&!doneBefore(it,task)&&!att.deleted&&att.parentItemID===it.id&&(!doc||primary(doc))&&
        (!doc||(ref?.clean?JR.sha256(doc.path)===ref.digest&&JR.sha256(pdfPath)===ref.clean:JR.sha256(doc.path)===JR.sha256(pdfPath))));
  }finally{if(prepared?.token===token)prepared=null}
}
async function pump(){
  if(!api||!ready||problem)return;
  if(working){wake(10000);return}
  const token=generation,hooks=api;
  working=true;
  let task;
  try{
    if(hooks.pending())await hooks.recover();
    if(hooks.busy()||!hooks.prefs().intake||!q.tasks.length)return;
    const available=t=>!JR.attachmentBusy?.(t.key)&&t.phase!=='blocked'&&t.phase!=='working'&&t.next<=Date.now()&&
      ((!t.localChecked)||(auth()&&hooks.enough()));
    const fresh=q.tasks.filter(t=>!t.historical&&available(t));
    task=fresh.find(t=>byKey(t.key)?.getAttachments().some(id=>Zotero.Items.get(id)?.isPDFAttachment()))||
      fresh.find(t=>byKey(t.key)?.getExtraField?.('PMCID')||JR.field(byKey(t.key),'PMCID'))||fresh[0]||q.tasks.find(available);
    if(!task)return;
    if(auth()&&hooks.enough())await hooks.priority();
    if(token!==generation||!q.tasks.includes(task)||hooks.busy()||!hooks.prefs().intake)return;
    await hooks.exclusive(()=>process(task,token));
  }catch(e){
    if(generation!==token)return;
    if(task&&q.tasks.includes(task)&&!hooks.pending()){
      if(/已有解读回执|未重复提交/.test(e.message||''))touch(task,'blocked','已有解读回执，未再次提交。');
      else defer(task,'本机资料暂未就绪，稍后重试。','worker');
    }
    Zotero.logError(e);
  }finally{
    working=false;
    if(generation===token&&task&&q.tasks.includes(task)&&task.phase==='working'&&!hooks.pending())
      touch(task,'waiting','等待入库完成或解读设置恢复。',minute);
    if(generation===token)wake(q.tasks.length&&auth()&&hooks.enough()?4000:30000);
  }
}
return {start,stop,state,exclude,retry,skip,wake,finish,collectPages};
})();
