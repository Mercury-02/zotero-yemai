/* Personal SOP directory. The prior multi-tool draft file is read-only. */
var Knowledge=(()=>{
'use strict';
const tag='叶脉/Protocol';
const kinds=['通用','干实验','湿实验'];
const E=s=>JR.escape(String(s??'')), nl=s=>E(s).replace(/\r?\n/g,'<br/>');
const label=(i)=>i?.isNote()?i.getNoteTitle():JR.field(i,'title')||i?.getDisplayTitle()||'未命名条目';
function bibliography(i){
 try{
  const fmt=Zotero.QuickCopy.unserializeSetting(Zotero.Prefs.get('export.quickCopy.setting'));
  if(fmt.mode==='bibliography'){
   const text=Zotero.QuickCopy.getContentFromItems([i],fmt)?.text?.trim();
   if(text)return text.replace(/^(?:\[\d+\]|\d+[.)])\s*/,'')
  }
 }catch{}
 const m=JR.meta(i);
 return [m.authors,m.date,label(i),m.journal,m.doi?'https://doi.org/'+m.doi:m.url].filter(Boolean).join('. ')
}
async function translateProtocol(text,{w,langto='zh-CN'}={}){
 const raw=String(text||'').trim();
 if(!raw)throw Error('请先选中要翻译的文字。');
 if(raw.length>5000)throw Error('请选中不超过 5000 字的一段文字再翻译。');
 if(!Services.prompt.confirm(w||Zotero.getMainWindow(),'使用 OpenAI 翻译选文',
   '将向 OpenAI 发送这 '+raw.length+' 个字符，使用本机凭据按 API 用量单独计费，不占自动解读额度。请确认可以外发。\n\n'+raw.slice(0,260)+(raw.length>260?'…':'')))return '';
 const dir=PathUtils.parent(await JR.engine('review'));
 const name='jr-translate-'+Services.uuid.generateUUID().toString().slice(1,-1);
 const job=PathUtils.join(PathUtils.profileDir,name+'.json'),result=PathUtils.join(PathUtils.profileDir,name+'.result');
 try{
  await IOUtils.writeUTF8(job,JSON.stringify({text:raw,langto}),{mode:'create'});
  await Zotero.Utilities.Internal.exec('D:\\python3.12\\pythonw.exe',['-I','-S','-B',PathUtils.join(dir,'translate.py'),job]);
  const response=JSON.parse(await IOUtils.readUTF8(result));
  if(!response.translation)throw Error(response.error||'未收到译文。');
  return response.translation;
 }finally{
  for(const f of [job,result])try{await IOUtils.remove(f,{ignoreAbsent:true})}catch{}
 }
}
async function tagged(tag){
 await Zotero.Libraries.get(JR.user()).waitForDataLoad('item');
 const s=new Zotero.Search();s.libraryID=JR.user();
 s.addCondition('tag','is',tag);
 const ids=await s.search();
 return ids.length?(await Zotero.Items.getAsync(ids)).filter(i=>i&&!i.deleted).sort((a,b)=>b.dateModified.localeCompare(a.dateModified)||b.id-a.id):[]
}
async function picker(){
 const {classes:cc,interfaces:ci}=Components;
 const fp=cc['@mozilla.org/filepicker;1'].createInstance(ci.nsIFilePicker);
 fp.init(Zotero.getMainWindow().browsingContext,'选择自己的文档',ci.nsIFilePicker.modeOpen);
 fp.appendFilter('文档','*.pdf;*.txt;*.md;*.docx');
 const ok=await new Promise(r=>fp.open(r));
 return ok===ci.nsIFilePicker.returnOK?fp.file?.path||'':''
}
async function storeProtocol({title='',date='',authors='',url='',doi='',body='',path='',kind='通用'}){
 title=title.trim();doi=doi.trim();url=url.trim();
 if(!title)throw Error('请给文档起一个标题。');
 if(url&&!JR.validURL(url))throw Error('请填写有效的 HTTPS 来源网址。');
 if(doi&&!JR.doi(doi))throw Error('请核对 DOI 格式。');
 if(path&&(!/\.(pdf|txt|md|docx)$/i.test(path)||!(await IOUtils.exists(path))))throw Error('请重新选择有效的本地文档。');
 const find=await JR.lookup(),existing=find({title,doi});
 if(existing)throw Error('这条文献已在 Zotero 中。选中原条目后使用「收录所选」，避免重复。');
 const i=new Zotero.Item('document');i.libraryID=JR.user();
 for(const [k,v] of Object.entries({title,date,DOI:JR.doi(doi),url:JR.validURL(url),type:'Protocol',abstractNote:body}))if(v)i.setField(k,v.trim());
 if(authors.trim())i.setCreators(authors.split(/[;；]/).map(a=>a.trim()).filter(Boolean).map(lastName=>({lastName,fieldMode:1,creatorType:'author'})));
 i.addTag(tag);i.addTag('类型/'+kind);
 await i.saveTx();
 let error='';
 if(path)try{
  await Zotero.Attachments.importFromFile({file:path,parentItemID:i.id})
 }catch{error='条目已保存，但附件复制失败。请从 Zotero 将文件附到该条目。'}
 return {item:i,error}
}
async function markProtocol(i,kind){
 if(!i?.isRegularItem()||i.libraryID!==JR.user()||i.deleted)throw Error('请选择个人库中的父条目。');
 i.addTag(tag);
 if(!kinds.some(k=>i.hasTag('类型/'+k)))i.addTag('类型/'+kind);
 await i.saveTx();return i
}
async function saveTranslation(i,text){
 if(!text||!i?.isRegularItem()||i.libraryID!==JR.user())throw Error('请先翻译个人库中的文档。');
 const note=new Zotero.Item('note');note.libraryID=JR.user();note.parentID=i.id;
 note.setNote('<h2>译文 · '+E(label(i))+'</h2><p>'+nl(text)+'</p><p>机器翻译，引用请核对来源。</p>');
 await note.saveTx()
}
function blank(){
 return {title:'',body:'',date:'',authors:'',url:'',doi:'',path:'',kind:'通用'}
}
function create({w,root,notify=()=>{},selected=()=>[]}){
 const d=w.document;
 let disposed=false,loading=false,epoch=0,filter='',mode='records',detail=null,fullText='',translated='',query='',busy='',searchStatus='',kind='通用';
 let records=[],hits=[],entries=[],loadPromise,saveTimer,queue=Promise.resolve(),saveFailure=false;
 let draft=null,hadDraft=false,facet='',limit=40,writeID=0,savedID=0;
 function saveLabel(){
  return saveFailure?'未能暂存':saveTimer||writeID!==savedID?'正在暂存…':savedID||hadDraft?'已暂存本机':'草稿自动暂存'
 }
 const archive=PathUtils.join(PathUtils.profileDir,'jun-protocol-draft.json');
 const $=s=>root?.querySelector(s),put=(el,html)=>{
  if(!el||disposed)return;
  const tree=new w.DOMParser().parseFromString('<!doctype html><body>'+html+'</body>','text/html');
  el.replaceChildren(...Array.from(tree.body.childNodes,n=>d.importNode(n,true)))
 };
 const button=(k,text,ix='',cls='',disabled=false)=>'<button class="'+cls+'" type="button" data-k="'+k+'" data-x="'+E(ix)+'" '+(disabled?'disabled':'')+'>'+E(text)+'</button>';
 const opt=(arr,val)=>arr.map(s=>'<option '+(s===val?'selected':'')+'>'+E(s)+'</option>').join('');
 const input=(k,ph,v,other='')=>'<input data-kf="'+k+'" placeholder="'+E(ph)+'" aria-label="'+E(ph)+'" value="'+E(v)+'" '+other+'/>';
 const badge=s=>'<span class="tag">'+E(s)+'</span>';
 const confirm=(title,info)=>Services.prompt.confirm(w,title,info);
 const error=e=>notify(e?.message||String(e),true);
 function asText(html){
  const doc=new w.DOMParser().parseFromString(html||'','text/html');
  for(const br of doc.querySelectorAll('br'))br.replaceWith('\n');
  for(const p of doc.querySelectorAll('p,h1,h2,h3,li,blockquote,tr'))p.append('\n');
  return doc.body.textContent.trim()
 }
 async function load(){
  const value=blank();
  const local=await IOUtils.exists(archive);
  const path=local?archive:PathUtils.join(PathUtils.profileDir,'jun-research-drafts.json');
  if(local||await IOUtils.exists(path)){
   try{
    const data=JSON.parse(await IOUtils.readUTF8(path));
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error();
    const source=local?data:data.protocols;
    if(source){
     if(typeof source!=='object'||Array.isArray(source))throw Error();
     for(const key of Object.keys(value))if(typeof source[key]==='string')value[key]=source[key];
     if(!kinds.includes(value.kind))value.kind='通用';
     hadDraft=true
    }
   }catch{throw Error('本地草稿暂时无法读取。为保留原文，未写入新草稿。')}
  }
  draft=value
 }
 function persist(){
  clearTimeout(saveTimer);saveTimer=0;
  if(!draft)return queue;
  const id=++writeID,text=JSON.stringify(draft);
  queue=queue.then(async()=>{
   await IOUtils.writeUTF8(archive,text,{tmpPath:archive+'.tmp'});
   savedID=id;saveFailure=false;
   if($('.kb-save'))$('.kb-save').textContent=saveLabel()
  }).catch(()=>{saveFailure=true;if($('.kb-save'))$('.kb-save').textContent=saveLabel();notify('本机草稿未保存，请将内容存入 Zotero 或复制备份。',true)});
  return queue
 }
 function changed(){
  if($('.kb-save'))$('.kb-save').textContent='正在暂存…';
  clearTimeout(saveTimer);saveTimer=setTimeout(persist,320)
 }
 function resetFilter(){filter='';facet='';limit=40}
 function shelf(){
  const terms=filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list=entries.filter(e=>(!facet||facet===e.group)&&terms.every(t=>e.search.includes(t)));
  const groups=kinds.filter(k=>k===facet||entries.some(e=>e.group===k));
  const choices=groups.length&&!(!detail&&mode==='records')?'<div class="kb-facets">'+['',...groups].map(g=>button('facet',g||'全部',g,'small'+(g===facet?' kb-current':''))).join('')+'</div>':'';
  const items=list.slice(0,limit).map(e=>{
   const pos=terms.length?e.data.toLowerCase().indexOf(terms[0]):-1;
   const context=pos<0?'':e.data.slice(Math.max(0,pos-15),pos+55).replace(/\s+/g,' ');
   return '<button data-k="view" data-x="'+e.i.id+'" aria-pressed="'+(detail===e.i)+'" class="kb-rowitem'+(detail===e.i?' chosen':'')+'"><span>'+E(e.title)+'</span><small>'+E(e.meta)+'</small>'+(context?'<small class="kb-snippet">'+E((pos>15?'…':'')+context)+'</small>':'')+'</button>'
  }).join('');
  return choices+'<div class="kb-row kb-count"><strong>已保存</strong><small aria-live="polite">'+list.length+' / '+entries.length+' 条</small></div>'+
    '<div class="kb-results">'+(items+(list.length>limit?button('more','继续显示 · 还有 '+(list.length-limit)+' 条','','small kb-more'):'')||
    '<div class="kb-empty">'+(filter||facet?'没有匹配的记录。'+button('resetFilter','清除筛选','','small'):'保存后可以在这里调阅。')+'</div>')+'</div>'
 }
 async function refresh(key){
  const seq=epoch,rows=await tagged(tag);
  if(seq!==epoch||disposed)return;
  records=rows.filter(i=>i.isRegularItem());
  entries=records.map(i=>{
   const title=label(i),data=JR.field(i,'abstractNote'),labels=i.getTags().map(t=>t.tag);
   const group=kinds.find(k=>labels.includes('类型/'+k))||'通用';
   const meta=[group,JR.field(i,'date')||i.dateModified.slice(0,10)].join(' · ');
   const source=[JR.field(i,'DOI'),JR.meta(i).authors,JR.field(i,'url')];
   return {i,title,group,meta,data,search:[title,meta,data,...labels,...source].join(' ').toLowerCase()}
  });
  if(key)detail=records.find(i=>i.key===key)||null
 }
 function selection(){
  const chosen=selected()||[];
  return [...new Map(chosen.map(i=>i?.isNote()?i:JR.parent(i)).filter(i=>i&&!i.deleted).map(i=>[i.id,i])).values()]
 }
 function kindSelect(k,value){
  return '<select data-kf="'+k+'" aria-label="资料类型">'+opt(kinds,value)+'</select>'
 }
 function protocol(){
  const a=draft;
  if(mode==='manual')return '<div class="kb-row kb-heading"><strong>导入个人文档</strong><span class="kb-save" role="status">'+saveLabel()+'</span>'+kindSelect('kind',a.kind)+button('reset','清空','','small')+'</div>'+
    '<div class="kb-title">'+input('title','文档标题',a.title)+'</div>'+
    '<div class="kb-row kb-meta">'+input('authors','作者或机构，多位用分号分开',a.authors)+input('date','文档日期',a.date,'type="date"')+'</div>'+
    '<div class="kb-row">'+input('doi','DOI（可选）',a.doi)+input('url','来源网址（HTTPS）',a.url)+'</div>'+
    '<textarea data-kf="body" class="kb-body" aria-label="摘要或个人记录" placeholder="粘贴自己的文档，或记录版本、摘要与出处…">'+E(a.body)+'</textarea>'+
    '<div class="kb-row">'+button('pick','选择本地附件')+(a.path?'<small>'+E(PathUtils.filename(a.path))+'</small>'+button('unpick','移除','','small'):'<small>PDF、TXT、MD 或 DOCX</small>')+'</div>'+
    '<div class="hint">保存为个人库中的文档条目。所选文件会复制进 Zotero，原文件保持不变。</div>'+
    '<div class="kb-row kb-action">'+button('store','保存文档','','primary')+button('back','返回目录')+'</div>';
  if(mode==='web')return '<div class="kb-row kb-heading"><strong>检索公开文献目录</strong>'+kindSelect('pickKind',kind)+'</div>'+
    '<div class="kb-row">'+input('query','输入关键词或 DOI',query,'type="search"')+button('search','联网检索','','primary')+'</div>'+
    '<div class="hint">仅发送检索词。通过文献雷达查找近十年的相关书目，DOI 检索不限时间。结果可能包含一般论文，请核对后收录。</div>'+
    (searchStatus?'<div class="hint">'+E(searchStatus)+'</div>':'')+hits.map((p,n)=>
      '<div class="kb-sub"><strong>'+E(p.title)+'</strong><small>'+E([p.date,p.journal,p.doi,p.source].filter(Boolean).join(' · '))+'</small>'+
      (p.abstract?'<details><summary>摘要</summary><p>'+E(p.abstract)+'</p></details>':'')+
      '<div class="kb-row">'+button('keep',p.translation?'保存书目和译文':'保存书目',n,'small')+button('collectPDF','收录并尝试获取全文',n,'small')+button('visit','来源 ↗',n,'small')+button('translateHit','译为中文',n,'small')+'</div>'+
      (p.translation?'<p>'+E(p.translation)+'</p>':'')+'</div>').join('');
  const personal=selection().filter(i=>i.isRegularItem()&&i.libraryID===JR.user());
  const fresh=personal.filter(i=>!i.hasTag(tag));
  return '<div class="kb-intro"><div class="eyebrow">PROTOCOL　/　我的目录</div><h2>实验方法与操作规程</h2>'+
    (entries.length?'<div class="kb-stats">'+['',...kinds].map(k=>{
      const count=k?entries.filter(e=>e.group===k).length:entries.length;
      return button('facet',(k||'全部')+'　'+count,k,'small'+(k===facet?' kb-current':''),!count)
    }).join('')+'</div>':'')+
    '<p>'+(entries.length?'选择分类查找已存文档。':'手动导入本地文件，或在文献检索中查找方法。')+'打开条目即可查看附件、翻译选文或复制引文。</p></div>'+
    '<div class="kb-sub"><strong>从 Zotero 收录</strong><small>只为个人库中的文献添加分类标签，保留原有条目和附件。</small>'+
    (personal.length?'<div class="kb-selection">'+personal.slice(0,3).map(i=>'<div>'+E(label(i))+(i.hasTag(tag)?badge('已收录'):'')+'</div>').join('')+(personal.length>3?'<small>另有 '+(personal.length-3)+' 条</small>':'')+'</div>':'<small>在文库选中文献后，点上方的「同步选择」。</small>')+
    '<div class="kb-row">'+kindSelect('pickKind',kind)+button('mark','收录所选 · '+fresh.length,'','primary',!fresh.length)+'</div></div>'
 }
 function read(){
  const i=detail,entry=entries.find(x=>x.i===i);
  if(!entry)return '';
  let markup='<div class="kb-row kb-heading">'+button('back','返回目录','','small')+button('open','在 Zotero 中打开',i.id,'small')+'</div><h2>'+E(entry.title)+'</h2><small>'+E(entry.meta)+'</small>';
   const m=JR.meta(i);
   const attachments=i.getAttachments().map(id=>Zotero.Items.get(id)).filter(a=>a&&!a.deleted&&a.isFileAttachment());
   const notes=i.getNotes().map(id=>Zotero.Items.get(id)).filter(a=>a&&!a.deleted);
   markup+='<p>'+E([m.authors,m.journal,m.doi].filter(Boolean).join(' · '))+'</p><div class="kb-row">'+button('copyRef','复制引文','','primary')+
     (m.url||m.doi?button('visitRecord','来源 ↗'):'')+'</div>'+
     (entry.data?'<p class="kb-content">'+E(entry.data)+'</p>':'')+
     attachments.map(a=>'<div class="kb-ref"><span>'+E(a.attachmentFilename||label(a))+'</span>'+button('attachment','打开',a.id,'small')+
     (a.isPDFAttachment()||/\.(txt|md)$/i.test(a.attachmentFilename)?button('excerpt','提取文字',a.id,'small'):'')+'</div>').join('')+
     '<div class="kb-sub"><strong>对照翻译</strong><small>默认翻译题名与摘要。也可粘贴文字或选中片段，确认后交给已配置的翻译服务。</small>'+
       '<textarea data-kf="excerpt" aria-label="待翻译文字" rows="5">'+E(fullText)+'</textarea>'+
       '<div class="kb-row">'+button('translate','译为中文','','small')+button('english','译为英文','','small')+'</div>'+
       (translated?'<p class="kb-content">'+E(translated)+'</p>'+button('saveTranslation','另存译文为子笔记','','small'):'')+'</div>'+
       (notes.length?'<div class="kb-sub"><strong>随附笔记</strong>'+notes.map(n=>'<details><summary>'+E(label(n))+'</summary><p>'+E(asText(n.getNote()))+'</p></details>').join('')+'</div>':'')
  return markup
 }
 function render(){
  if(disposed||!root||!draft)return;
  root.classList.add('kb');
  const y=$('.kb-results')?.scrollTop||0;
  const bodyField=$('.kb-body'),caret=bodyField?[bodyField.selectionStart,bodyField.selectionEnd,bodyField.scrollTop]:null;
  const content=detail?read():protocol();
  const top='<div class="kb-row kb-modes">'+button('back','我的目录','','small '+(!detail&&mode==='records'?'primary':''))+
    button('import','手动导入','','small '+(mode==='manual'?'primary':''))+button('web','文献检索','','small '+(mode==='web'?'primary':''))+'</div>';
  put(root,top+'<div class="kb-layout"><article class="kb-editor">'+content+'</article><article class="kb-shelf">'+
    '<div class="kb-row">'+input('filter','题名、作者、DOI 或摘要',filter,'type="search"')+button('refresh','刷新','','small')+'</div>'+
    '<div class="kb-list">'+shelf()+'</div></article></div>');
  if($('.kb-results'))$('.kb-results').scrollTop=y;
  if(caret&&$('.kb-body')){
   const el=$('.kb-body');el.setSelectionRange(caret[0],caret[1]);el.scrollTop=caret[2]
  }
 }
 async function action(k,x){
  const a=draft,seq=epoch;
  if(k==='more'||k==='facet'||k==='resetFilter'){
   const y=k==='more'?$('.kb-results')?.scrollTop||0:0;
   if(k==='more')limit+=40;
   else if(k==='facet'){facet=x;limit=40}
   else{resetFilter();$('[data-kf="filter"]').value=''}
   put($('.kb-list'),shelf());$('.kb-results').scrollTop=y;
   for(const b of root.querySelectorAll('.kb-stats button'))b.classList.toggle('kb-current',b.dataset.x===facet);
   if(k==='facet'&&$('.kb-shelf').getBoundingClientRect().top>=w.innerHeight)$('.kb-shelf').scrollIntoView({block:'start'});
   return
  }
  if(k==='refresh'){await refresh(detail?.key);if(seq===epoch)render();return}
  if(k==='back'||k==='web'||k==='import'){
   detail=null;mode=k==='import'?'manual':k==='web'?'web':'records';render();return
  }
  if(k==='view'){
   detail=records.find(i=>i.id===+x);
   if(!detail)return;
   mode='records';translated='';fullText=[label(detail),JR.field(detail,'abstractNote')].filter(Boolean).join('\n\n');
   render();root.scrollIntoView?.({block:'start'});return
  }
  if(k==='open')return JR.showItem(+x);
  if(k==='reset'){
   if(Object.keys(a).some(key=>key!=='kind'&&a[key])&&!confirm('清空草稿','只清空当前文档草稿，已存入 Zotero 的条目会保留。'))return;
   draft=blank();searchStatus='';changed();render();return
  }
  if(k==='copyRef'){
   JR.copy(bibliography(detail));
   notify('已复制。');return
  }
  if(k==='pick'||k==='unpick'){
   const path=k==='pick'?await picker():'';
   if(seq!==epoch||!path&&k==='pick')return;
   a.path=path;
   if(!a.title&&path)a.title=PathUtils.filename(path).replace(/\.[^.]+$/,'');
   changed();render();return
  }
  if(k==='store'){
   const original=JSON.stringify(a),snapshot={...a},result=await storeProtocol(snapshot);
   if(JSON.stringify(a)===original)draft=blank();
   await persist();
   if(seq===epoch){
    resetFilter();await refresh(result.item.key);if(seq!==epoch)return;
    if(original!==JSON.stringify(a)||draft.body||draft.title){
     detail=null;render();notify(result.error||'已存入提交时的版本，后续编辑已保留在草稿中。',!!result.error);return
    }
    mode='records';fullText=[snapshot.title,snapshot.body].filter(Boolean).join('\n\n');translated='';
    render();notify(result.error||'已保存到 Zotero 文档库。',!!result.error)
   }
   return
  }
  if(k==='mark'){
   const items=selection().filter(i=>i.isRegularItem()&&i.libraryID===JR.user()&&!i.hasTag(tag));
   if(!items.length)throw Error('请选中个人库文献，并点击「同步选择」。');
   if(!confirm('收录所选','将为这 '+items.length+' 条文献添加 Protocol 和分类标签，原有文献与附件会保留。'))return;
   const picked=kind;for(const i of items)await markProtocol(i,picked);
   if(seq!==epoch)return;resetFilter();await refresh();if(seq!==epoch)return;render();notify('已收录 '+items.length+' 条文献。');return
  }
  if(k==='search'){
   const text=query.trim();if(!text)throw Error('请填写关键词或 DOI。');
   hits=[];searchStatus='正在检索公开文献目录…';render();
   const r=await Harvest.search({query:JR.doi(text)||/\bprotocols?\b/i.test(text)?text:text+' protocol',days:3650,limit:28});
   if(seq!==epoch)return;
   hits=r.items;
   searchStatus=r.sources.length?'检索到 '+hits.length+' 条书目 · '+r.sources.join(' / '):'未能连接文献服务，请检查网络后重试。';
   render();return
  }
  if(k==='keep'||k==='collectPDF'){
   let status='';
   const paper=hits[x],picked=kind,existing=(await JR.lookup())(paper);
   if(seq!==epoch)return;
   if(existing&&!confirm('已在文库','给原条目添加 Protocol 分类标签？\n\n'+label(existing)))return;
   let i=existing;
   if(!i){
    const out=await JR.importMany([{...paper,protocol:true}],0,k==='collectPDF');
    if(k==='collectPDF')status=out.files?' 已保存全文。':' 暂未取得可用的开放全文。';
    if(!out.items.length)throw Error(out.errors[0]||'保存失败。');
    i=Zotero.Items.get(out.items[0])
   }
   await markProtocol(i,picked);
   if(paper.translation)await saveTranslation(i,paper.translation);
   if(seq!==epoch)return;resetFilter();await refresh();if(seq!==epoch)return;render();notify('已收录书目。从目录打开可查看或引用。'+status+(existing&&k==='collectPDF'?' 已有记录请从原条目查找全文。':''));return
  }
  if(k==='visit'||k==='visitRecord')return JR.visit(k==='visit'?hits[x]:JR.meta(detail));
  if(k==='attachment'||k==='excerpt'){
   const attachment=Zotero.Items.get(+x);
   if(k==='attachment'){
    if(attachment.isPDFAttachment())return JR.openPage(attachment,1);
    return Zotero.getMainWindow().ZoteroPane.viewAttachment(attachment.id)
   }
   const path=attachment.isPDFAttachment()?Zotero.Fulltext.getItemCacheFile(attachment).path:await attachment.getFilePathAsync();
   if(!path||!(await IOUtils.exists(path)))throw Error('本机尚无可读文本，请在 Zotero 完成全文索引，或粘贴选文。');
   const text=(await IOUtils.readUTF8(path,{maxBytes:250000})).trim();if(seq!==epoch)return;fullText=text;translated='';render();
   notify('已读取本机文本预览，请选取一段翻译。');return
  }
  if(k==='translate'||k==='english'||k==='translateHit'){
   const hit=k==='translateHit'?hits[x]:null,el=$('[data-kf="excerpt"]');
   const text=hit?[hit.title,hit.abstract].filter(Boolean).join('\n\n'):el.value.slice(el.selectionStart,el.selectionEnd)||el.value;
   const out=await translateProtocol(text,{w,langto:k==='english'?'en-US':'zh-CN'});
   if(!out||seq!==epoch)return;
   if(hit)hit.translation=out;else translated=out;
   render();return
  }
  if(k==='saveTranslation'){
   await saveTranslation(detail,translated);if(seq!==epoch)return;translated='';render();notify('译文已保存为子笔记。')
  }
 }
 function handleInput(e){
  const el=e.target,f=el.dataset?.kf,v=el.value;
  if(!f||!draft)return;
  if(f==='filter'){if(filter!==v){filter=v;limit=40;put($('.kb-list'),shelf())}return}
  if(f==='query'){query=v;return}
  if(f==='pickKind'){kind=v;return}
  if(f==='excerpt'){fullText=v;return}
  if(Object.hasOwn(draft,f)&&typeof draft[f]==='string'){
   if(draft[f]!==v){draft[f]=v;changed()}
  }
 }
 function dispatch(k,x){
  if(loading||disposed||busy)return;
  const seq=epoch;busy=k;
  root.setAttribute('aria-busy','true');
  return action(k,x).catch(e=>{
   if(seq!==epoch)return;
   if(k==='search'){searchStatus='检索未完成，请稍后重试。';render()}
   error(e)
  }).finally(()=>{if(seq===epoch){busy='';root.removeAttribute('aria-busy')}})
 }
 function click(e){
  const btn=e.target.closest?.('[data-k]');
  if(btn&&!btn.disabled){e.preventDefault();dispatch(btn.dataset.k,btn.dataset.x)}
 }
 function key(e){
  if(e.isComposing)return;
  if(e.target.dataset?.kf==='filter'&&e.key==='Enter'){e.preventDefault();$('.kb-rowitem')?.click();return}
  if(e.target.dataset?.kf==='filter'&&e.key==='Escape'){e.preventDefault();dispatch('resetFilter','');return}
  if(e.ctrlKey&&e.key.toLowerCase()==='s'&&!detail&&mode==='manual'){
   e.preventDefault();dispatch('store')
  }
  if(e.key==='Enter'&&e.target.dataset?.kf==='query'){
   e.preventDefault();dispatch('search')
  }
 }
 function events(on){
  const op=on?'addEventListener':'removeEventListener';
  for(const [type,fn] of [['input',handleInput],['change',handleInput],['click',click],['keydown',key]])root?.[op](type,fn)
 }
 async function show(t,node){
  if(t!=='protocols'||disposed)return;
  const seq=++epoch;loading=true;busy='';
  events(false);root=node||root;
  if(!root)throw Error('工作台未加载。');
  root.removeAttribute('aria-busy');
  events(true);
  try{
   await (loadPromise||(loadPromise=load().catch(e=>{loadPromise=null;throw e})));if(seq!==epoch)return;
   await refresh(detail?.key);if(seq!==epoch)return;
   render()
  }finally{if(seq===epoch)loading=false}
 }
 function dispose(){
  if(disposed)return queue;
  disposed=true;epoch++;events(false);
  if(saveTimer)persist();
  return queue
 }
 return {show,dispose,canLeave(){if(saveTimer||saveFailure)persist();return !saveFailure}}
}
return {create};
})();
