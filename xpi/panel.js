/* One chrome window per Zotero instance. HTML templates are inert; untrusted text is escaped. */
var JRPanel=function(w){
'use strict';
const d=w.document,$=id=>d.getElementById(id),E=x=>x===0?'0':JR.escape(x);
const {tabs,groups,sidebar}=WorkNavigation;
let kb=null,undoCount=0,embedURL='',weekly=[],noteRows=[];


const icon=t=>`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${tabs.find(x=>x[0]===t)[2]}"></path></svg>`;
const b=(a,label,c='',i='',disabled=false)=>`<button data-a="${a}" data-i="${E(i)}" class="${c}" ${disabled?'disabled':''}>${E(label)}</button>`;
const input=(id,v,ph)=>`<input id="${id}" type="search" placeholder="${E(ph)}" value="${E(v)}" aria-label="${E(ph)}" />`;
const flag=(id,label,v)=>`<label><input type="checkbox" id="${id}" ${v?'checked':''}/>${E(label)}</label>`;
const opt=(v,label,cur)=>`<option value="${E(v)}" ${String(v)===String(cur)?'selected':''}>${E(label)}</option>`;
const enabledTopics=()=>{const cfg=Harvest.config();return cfg.topics.filter(t=>cfg.enabled.includes(t.id))};
const topics=(id,cur,extra='')=>`<select id="${id}" aria-label="研究主题">${opt('all','全部主题',cur)}${extra}${(id==='rt'||id==='sub'?enabledTopics():Harvest.topics).map(t=>opt(t.id,t.name,cur)).join('')}</select>`;
const topicName=p=>p.topicName||Harvest.topics.find(t=>t.id===p.topic)?.name||'自定义';
const badge=(s,c='')=>s?`<span class="tag ${c}">${E(s)}</span>`:'';
const hint=s=>`<div class="hint">${E(s)}</div>`;
const empty=(s,detail='',action='')=>`<div class="blank"><h3>${E(s)}</h3>${hint(detail)}${action}</div>`;
const join=a=>a.filter(Boolean).join('  ·  ');
let tab='desk',items=[],roots=[],docs=[],lib=JR.emptyLibrary(),find=()=>null,localMatches=[],radar=null,viewF=[],viewP=[],detail=null,seen=new Set();
let active=0,disposed=false,timer,locked=false,loading='',loadError='',offset=18;
let state={natives:true,fig:'',selected:'',inbox:'',query:'',ft:'all',it:'all',target:'auto',days:'21',rt:'all',oa:true,linked:true,newOnly:false,rAdvanced:false};
const radarUI=RadarView({E,b,opt,flag,input,badge,hint,join,topics,enabledTopics,state});
radarUI.restore();
let radarBusy=false,trail=[];
function put(el,html){
 if(!el||disposed)return;
 const tree=new w.DOMParser().parseFromString('<!doctype html><body>'+html+'</body>','text/html');
 el.replaceChildren(...Array.from(tree.body.childNodes,x=>d.importNode(x,true)));
}
put($('app'),`<aside><button type="button" class="brand" data-a="nav" data-i="desk" title="返回叶脉"><img src="chrome://junresearch/content/leaf.svg"/><div>叶脉 <small>VEIN</small></div></button><nav>${sidebar.map(([t,l])=>`${groups[t]?'<h4>'+groups[t]+'</h4>':''}<button data-a="nav" data-i="${t}" id="n-${t}">${icon(t)}<span>${l}</span><small id="cnt-${t}"></small></button>`).join('')}</nav><footer><button data-a="library"><i>叶</i><div><strong>Zotero</strong><small>返回文库</small></div><b>↗</b></button></footer></aside>
 <main><header><button class="small text" id="contextBack" data-a="contextBack" hidden>← 返回</button><h1 id="title"></h1><div id="context"></div>${b('sync','同步选择','light')}</header>
 <div id="scroll"><section id="view"></section></div></main>
 <div id="leafStage" hidden><div id="embedHost"></div><div id="leafWaiting" role="status"><img src="chrome://junresearch/content/leaf.svg" alt=""/>叶脉 <span id="leafMessage">正在读取本地图版…</span></div></div>
 <div id="status" role="status" aria-live="polite" hidden></div>
 <dialog id="paperFinder" aria-label="文献快查"><div class="finderBox">
  <div class="finderTop">${icon('radar')}<input type="search" id="paperQuery" maxlength="160" placeholder="查题名、作者、DOI 或解读正文" aria-label="个人库快查" autocomplete="off" role="combobox" aria-controls="paperHits" aria-autocomplete="list" aria-expanded="true"/><button id="paperCancel" class="small">关闭 Esc</button></div>
  <div class="finderMeta"><b id="paperCount" aria-live="polite"></b><span>仅搜索本机个人库</span></div>
  <div id="paperHits" role="listbox" aria-label="匹配的文献"></div>
  <div class="finderKeys">↑ ↓ 选取　　Enter 查看原文、解读和图版</div></div>
 </dialog>
 <div id="layer" hidden></div><div id="embedded" hidden><div class="row" id="embedBar"><button data-a="unembed" class="small">← 返回</button><strong id="embedName"></strong><span class="push"></span><small id="writerStatus" role="status"></small>${b('external','浏览器打开 ↗','small')}</div><div id="writerHost" hidden></div></div>`);
const leaf=LeafHome.create(w,notify,()=>{
 if(!disposed&&tab==='desk')route('fig',false,true).catch(fail);
},relatedFigure);
let writerView=null,writerURL='';
async function embedded(type,url,session=null){
 if(disposed)return;
 if(!/^http:\/\/127\.0\.0\.1:\d{4,5}\//.test(url))throw Error('仅支持本机应用。');
 if(type==='leaf')return openLeaf(url.includes('#')?url.slice(url.indexOf('#')):'');
 unembed();embedURL=url;
 const host=$('writerHost');
 $('embedded').hidden=false;host.hidden=false;
 $('embedName').textContent='拾页写作';
 if(writerView?.element?.isConnected&&writerURL===url){writerView.element.focus();return}
 writerView?.dispose();writerView=null;writerURL='';
 host.replaceChildren();
 try{
  const page=url+'?zotero=1',status=$('writerStatus');
  status.textContent=session?.word?'':'旧版拾页仍在运行。请保存并关闭写作页，稍后重新打开。';
  let lastTicket='',busy=false;
  async function receive(location,b){
   if(!location.startsWith(page+'#word='))return;
   const ticket=location.slice(page.length+6);
   if(!/^[0-9a-f]{32}$/.test(ticket)||ticket===lastTicket||busy)return;
   busy=true;lastTicket=ticket;
   const doc=b.browsingContext?.currentWindowGlobal;
   const check=()=>{
    const principal=b.contentPrincipal;
    if(disposed||w.closed||!JunAddon.visible||$('embedded').hidden||host.hidden||
       !session||session.url+'/'!==url||writerView?.element!==b||host.firstElementChild!==b||
       !b.isConnected||!b.isRemoteBrowser||!principal||principal.isSystemPrincipal||
       principal.originNoSuffix!==session.url||!doc||b.browsingContext?.currentWindowGlobal!==doc||
       b.currentURI?.spec!==location)throw Error('写作页面已切换，已取消导出。');
   };
   try{
    await new Promise(resolve=>setTimeout(resolve,0));
    check();status.textContent='正在导出 Word 文稿…';
    const file=await Shiye.wordFile(session,ticket);
    const saved=await LeafActions.saveWord(file,check);
    if(writerView?.element===b)status.textContent=saved?'已保存 Word 文稿':'已取消导出';
   }catch(e){
    if(writerView?.element===b)status.textContent=e.message||'导出失败，请重试。';
   }finally{busy=false}
  }
  const view=await Embed.mount(w,host,page,{fixedPage:true,location:receive});
  if(disposed){view.dispose();return}
  writerView=view;writerURL=url;
 }catch(e){host.textContent='写作页暂时无法打开。可点右上角「浏览器打开」重试。';Zotero.logError(e)}
}
function unembed(){
 // Keep the writing session mounted while a draft is being autosaved.
 embedURL='';$('embedded').hidden=true;$('writerHost').hidden=true;
 if(tab==='desk'&&!$('leafStage').hidden)$('embedHost').firstElementChild?.focus()
}
function counter(id,num){if($('cnt-'+id))$('cnt-'+id).textContent=num?num.toLocaleString() :''}
const index=PaperIndex.create(readingNote);
const finder=PaperFinder.create({w,index,E,put,choose:it=>focusPaper(it).catch(fail)});
async function refreshNotes(){
 const snapshot=await index.read();
 if(!disposed)noteRows=snapshot.notes
}
function search(native){
 if(disposed||locked||!$('layer').hidden){
  if(native)JunAddon.hide();
  return
 }
 finder.open(native)
}
const positions=new Map();
let linkedFigure=null,backTo=null,typingTimer;
function remember(){
 clearTimeout(typingTimer);
 if(loading||disposed||!['radar','inbox','daily'].includes(tab))return;
 const scroll=$('scroll');
 positions.set(tab,{scroll:scroll.scrollTop,offset,seen,newOnly:state.newOnly,radar,
  opened:Array.from($('view').querySelectorAll('details'),(node,i)=>node.open?i:-1).filter(i=>i>=0)})
}
function restore(id){
 const saved=positions.get(tab);
 if(!saved||loading||disposed||id!==active||tab==='radar'&&saved.radar!==radar)return;
 const details=$('view').querySelectorAll('details');
 for(const n of saved.opened)if(details[n]&&details[n].id!=='planEditor')details[n].open=true;
 $('scroll').scrollTop=saved.scroll
}
async function focusPaper(it,f=null){
 if(disposed||locked)return;
 if(kb&&!kb.canLeave())return notify('草稿未能暂存，请先检查存储空间。',true);
 if((!it||it.deleted)&&!f)return notify('这篇文献已移动，请重新查找。');
 unembed();notify('');
 const back=tab==='selected'?backTo:tab;
 updateItems(it?[it]:[]);
 await route('selected',false,false,{f,back})
}
async function relatedFigure(f,check){
 const id=active,p=f.p;
 let it=null;
 if(p.fromZotero){
  const src=JR.fromKey(p);
  if(src&&!src.deleted)it=JR.parent(src)
 }else{
  if(/^[A-Z0-9]{8}$/.test(p.dailyKey||''))it=JR.fromKey({libraryID:JR.user(),key:p.dailyKey});
  if(!it||it.deleted||!it.isRegularItem())it=(await JR.lookup())(p)
 }
 if(disposed||active!==id)return;
 check();
 await focusPaper(it,f)
}
function notify(s,long=false){
 if(s==='文库整理完成。'&&['inbox','selected'].includes(tab)&&!locked&&!disposed&&!state.inbox)route(tab).catch(fail);
 if(disposed)return;
 clearTimeout(timer);
 $('status').hidden=!s;
 put($('status'),`<span>${E(s)}</span>${Shiye.busy?b('cancel','停止后续收录','small'):locked?'':b('dismiss','关闭','small')}`);
 if(!locked&&!long)timer=setTimeout(()=>{if(!disposed)$('status').hidden=true},5300)
}
function fail(e){Zotero.logError(e);notify(e.message||String(e),true)}
function go(t,label,c=''){return b('nav',label,c,t)}
function updateItems(selection){
 items=selection.filter(i=>i&&!i.deleted);
 roots=JR.roots(items);docs=[];
}
function matches(){
 localMatches=lib?JR.matchArticles(lib.papers,items):[];
 if(linkedFigure){
  const p=linkedFigure.p;
  localMatches=[p,...localMatches.filter(other=>other!==p&&(!p.id||other.id!==p.id))]
 }
}
async function activate({tab:t='desk',query='',items:selection=[],keepSearch=false}){
 if(locked){w.focus();return}
 if(kb&&!kb.canLeave())return notify('草稿未能暂存，请先检查存储空间。',true);
 finder.close(false);
 unembed();
 notify('');
 if(t==='queue'){dailyTab='queue';t='daily'}
 else if(t==='daily'&&!keepSearch)dailyTab='week';
 if(t==='write')return route(t);
 updateItems(selection);
 if(t==='fig'){state.fig=query;state.ft='all'}
 await route(t)
}
function openLeaf(hash=''){
 if(kb&&!kb.canLeave())return notify('草稿未能暂存，请先检查存储空间。',true);
 remember();linkedFigure=null;backTo=null;active++;tab='desk';loading='';loadError='';intakeStamp='';state.newOnly=false;
 closeLayer();seen=new Set();notify('');leaf.show(hash)
}
function title(){
 $('contextBack').hidden=tab!=='selected'||!backTo;
 if(!$('contextBack').hidden)$('contextBack').textContent='← '+(backTo==='desk'?(linkedFigure?'返回图版':'叶脉'):tabs.find(x=>x[0]===backTo)?.[1]||'返回');
 $('title').textContent=tabs.find(x=>x[0]===tab)[1];
 const label=roots.length?`已选 ${roots.length} 篇　·　${docs.length} 份 PDF`:'未选中文献';
 const showContext=tab==='protocols'||tab==='selected'&&!linkedFigure;
 $('context').hidden=!showContext;
 d.querySelector('header [data-a="sync"]').hidden=!showContext;
 $('context').textContent=label;
 $('context').title=roots.slice(0,8).map(p=>JR.meta(p).title).join('\n');
 for(const [key] of sidebar){
  const link=$('n-'+key);
  link.classList.toggle('on',tab===key);
  if(tab===key)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current')
 }
}
const galleryTab=t=>['fig','inbox','selected'].includes(t);
let updating=false,indexMessage='';
function reloadGallery(manual=false){
 if(disposed||updating)return;
 updating=true;
 indexMessage='正在后台更新图版，文献和解读可继续查阅。';
 const msg=$('indexMessage');if(msg)msg.textContent=indexMessage;
 JR.lib(true).then(data=>{
  if(disposed)return;
  lib=data;indexMessage='';counter('fig',lib.figs.length);
  if(manual)notify('已更新 '+lib.figs.length.toLocaleString()+' 张图版。');
 }).catch(e=>{
  if(disposed)return;
  Zotero.logError(e);
  indexMessage=lib.figs.length?'已保留上次的图版。可稍后重新扫描。':'图库暂时无法更新，仍可查阅文献和解读。';
  if(manual)notify(indexMessage,true);
 }).finally(()=>{
  updating=false;
  if(disposed||!galleryTab(tab)||detail||loading||seen.size)return;
  matches();render()
 });
}
function bounded(p,fallback,ms=6000){
 let timeout;
 return Promise.race([p,new Promise(r=>{timeout=w.setTimeout(()=>r(fallback),ms)})])
 .catch(e=>{Zotero.logError(e);return fallback})
 .finally(()=>w.clearTimeout(timeout));
}
async function route(t,refresh=false,offline=false,context={}){
 if(!tabs.some(x=>x[0]===t)||t==='desk')return openLeaf();
 if(t==='fig'&&!offline)return openLeaf(state.fig?'#q='+encodeURIComponent(state.fig):'');
 if(kb&&!kb.canLeave())return notify('草稿未能暂存，请先检查存储空间。',true);
 if(t==='write'){
  if(tab==='desk'&&$('leafStage').hidden)openLeaf();
  return action('writer')
 }
 remember();leaf.hide();
 const id=++active,saved=positions.get(t);
 linkedFigure=context.f||null;backTo=context.back||null;
 state.newOnly=saved?.newOnly||false;seen=new Set(saved?.seen);
 intakeStamp='';tab=t;offset=saved?.offset||18;viewF=[];viewP=[];closeLayer();loadError='';$('scroll').scrollTop=0;
 $('app').dataset.page=t;
 title();
 loading='正在读取…';
 render();
 try{
  if(galleryTab(t)){
   const missing=JR.emptyLibrary();
   const [data,test,files]=await Promise.all([
    bounded(JR.lib(),missing),bounded(JR.lookup(),find),t==='selected'?bounded(JR.docs(items),[],2400):[]
   ]);
   if(id!==active||disposed)return;
   docs=files;title();
   lib=JR.cache||data;find=test;matches();
   if(t!=='fig')await refreshNotes();
   if(id!==active||disposed)return;
   counter('fig',lib.figs.length);counter('inbox',noteRows.length||lib.papers.length);
   counter('daily',Daily.state().week.length);counter('selected',roots.length);
   if(refresh||JR.needsRepair())reloadGallery(refresh);
  }else{
   const files=t==='protocols'?await JR.docs(items):[];
   if(id!==active||disposed)return;
   docs=files;title();
  }
  if(t==='protocols'){
   loading='';put($('view'),'<div id="knowledge"></div>');
   if(!kb)kb=Knowledge.create({w,root:$('knowledge'),notify,selected:()=>items});
   await kb.show(t,$('knowledge'));return
  }


  if(t==='radar'){
   find=await JR.lookup();
   const recent=await JR.radarRead();
   if(disposed||id!==active)return;
   if(recent&&!radar)radarUI.restore(recent.options);
   if(!Harvest.config().enabled.includes(state.also))state.also='all';
   if(state.rt!=='all'&&!Harvest.config().enabled.includes(state.rt))state.rt='all';
   if(recent&&(!radar||radar.time<recent.time))radar=recent;
   if(saved&&saved.radar!==radar){seen.clear();offset=18;positions.delete(t)}
  }
  if(t==='settings')undoCount=await Organize.status()
 }catch(e){if(id===active){loadError=e.message||String(e);Zotero.logError(e)}}
 if(id!==active||disposed)return;
 loading='';render();restore(id)
}
function render(){
 if(disposed||tab==='desk'||tab==='protocols'&&!loading&&!loadError)return;
 const pages={daily:dailyView,fig:gallery,selected,inbox,radar:discover,settings};
 const typing=d.activeElement, editing=typing?.type==='search'&&typing?.id;
 const pos=editing?[typing.selectionStart,typing.selectionEnd]:null;
 put($('view'),loading?`<div class="loader"></div>${empty(loading)}`:loadError?empty('读取未完成',loadError,b('retry','重试')):pages[tab]());
 if(tab==='settings'&&!loading&&!loadError)preferences?.mount();
 if(editing&&$(editing)?.type==='search'){
  const box=$(editing);box.focus({preventScroll:true});box.setSelectionRange(...pos)
 }
}
const warn=()=>lib.warnings.map(s=>hint(s)).join('')+(indexMessage?'<div class="hint" id="indexMessage">'+E(indexMessage)+'</div>':'');
function selectionCard(index){
 const first=roots[0],from=linkedFigure?.p,meta=first?JR.meta(first):from;
 if(!meta)return empty('选择一篇文献','在个人库查找题名或解读，或从文库右键打开关联文献。',b('findPaper','文献快查','primary'));
 const files=docs.filter(doc=>doc.path),num=roots.length;
 const info=join([meta.journal,PaperIndex.year(meta),meta.doi]);
 const label=linkedFigure?join([topicName(from),linkedFigure.label,linkedFigure.page?'原文第 '+linkedFigure.page+' 页':'',first?'已关联':'本机图版']):num>1?'共选中 '+num+' 篇，当前显示第一篇题名':'我的文库';
 const actions=from?[
  !first&&!from.fromZotero?b('single','核对入库','small',index):'',
  from.md?b('md','解读原稿','small',index):'',
  first?.isRegularItem()&&from.md&&!Organize.report(first,from)?b('note','关联可编辑解读','small',index):'',
  from.doi?b('doi','复制 DOI','text',index):''
 ].join(''):'';
 const pdf=from?.pdf?b('sourcePDF','图版原文','primary small'):files.length===1?b('attached','阅读 PDF','primary small',files[0].aid):'';
 return `<article class="selection"><div class="eyebrow">${E(label)}</div>
 <h3>${E(meta.title||meta.en)}</h3>${info?'<p class="byline">'+E(info)+'</p>':''}
 <div class="row">${pdf}${first?b('show','定位条目','small',first.id):''}${go('write','拾页写作','small')}
 ${actions}</div>
 ${files.length>1?'<details class="attachedFiles"><summary>PDF 附件 · '+files.length+'</summary>'+files.map(file=>b('attached',file.path.split(/[\\/]/).pop(),'text',file.aid)).join('')+'</details>':''}</article>`
}
function readingNote(n,it,name,html){
 const heading=name.replace(/^(?:文献解读|每日一篇|AI\s*深度解读|本地解读|每日选读|论文解读)\s*[·|｜]\s*/,'')||name;
 // Keep the complete text for search. A separate display excerpt omits the
 // machine marker, repeated headings and bibliography generated by the importer.
 const blocks=html.replace(/<\/(?:h[1-6]|li|p|div|blockquote)>|<br\s*\/?>/gi,'\n')
   .split('\n').map(line=>JR.clean(line).replace(/&(?:gt|lt|nbsp|quot|#39);/g,c=>({'&gt;':'>','&lt;':'<','&nbsp;':' ','&quot;':'"','&#39;':"'"}[c]))).filter(Boolean);
 const meta=JR.meta(it);
 const clean=blocks.filter(t=>!/^叶脉解读\s/.test(t));
 const start=clean.findIndex(t=>/^(核心发现|核心结论|主要发现|一句话总结|核心摘要|解读摘要|核心要点|研究结论|研究背景与基础)$/.test(t));
 const content=clean.slice(start<0?0:start+1).filter(t=>t!==heading&&t!==name&&t!==meta.title&&
   !/^(?:打开原文 PDF|原标题\s|兴趣主题\s|检索来源\s|作者\s|[> ]*材料范围\s|[> ]*本地导读按关键词)/.test(t));
 const lead=content.find(t=>t.length>30&&!/(?:^|\s)10\.\d{4,9}\//.test(t))||content[0]||'';
 return {id:n.id,title:heading,body:clean.join(' '),lead,meta,it,modified:n.dateModified};
}
function noteCards(rows,max){
 if(!rows.length)return '';
 return '<div class="notesList">'+rows.slice(0,max).map(n=>{
  const terms=tab==='inbox'?state.inbox.trim().split(/\s+/).filter(Boolean):[];
  const q=terms.find(t=>n.body.toLowerCase().includes(t.toLowerCase())&&!n.title.toLowerCase().includes(t.toLowerCase()))||'';
  const idx=q?n.body.toLowerCase().indexOf(q.toLowerCase()):-1;
  const hit=idx>=0&&!n.title.toLowerCase().includes(q.toLowerCase())&&!n.lead.toLowerCase().includes(q.toLowerCase());
  const start=hit?Math.max(0,idx-35):0,src=hit?n.body:n.lead;
  const excerpt=(start?'…':'')+src.slice(start,start+164)+(src.length>start+164?'…':'');
  const marked=q?excerpt.split(new RegExp('('+q.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+')','ig')).map((s,i)=>i%2?'<mark>'+E(s)+'</mark>':E(s)).join(''):E(excerpt);
  const journal=n.meta.journal,year=String(n.meta.date||'').match(/\b(?:19|20)\d\d\b/)?.[0];
  const byline=join([journal,year,n.modified?'更新于 '+n.modified.slice(0,10):'']);
  return `<article class="readingCard"><div class="row"><small>${E(byline)}</small></div>
  <h3>${E(n.title)}</h3>${excerpt?'<p class="excerpt">'+marked+'</p>':''}
  <div class="row">${b('show','阅读与编辑','small',n.id)}${tab==='selected'?b('show','定位条目','text',n.it.id):b('focusItem','原文与图版','text',n.it.id)}</div></article>`
 }).join('')+'</div>'
}
function receipts(q){
 const reports=[];
 for(const r of q.recent||[]){
  try{
   const it=Zotero.Items.getByLibraryAndKey(JR.user(),r.key),n=Zotero.Items.get(r.noteID);
   if(it&&!it.deleted&&n&&!n.deleted&&n.isNote()&&n.parentItemID===it.id)
    reports.push({...r,id:it.id,title:JR.field(it,'title')||n.getNoteTitle()});
  }catch{}
  if(reports.length===3)break;
 }
 return reports;
}
function queueMetrics(x){
 const q=x.queue||{rows:[],total:0},fresh=q.rows.filter(t=>!t.historical);
 const finished=Math.max(0,(q.completed||0)-(q.history?.done||0));
 const current=q.rows.find(t=>t.phase==='working');
 const missing=fresh.filter(t=>t.phase==='waiting'&&t.reason==='file'&&!t.busy).length;
 const blocked=fresh.filter(t=>t.phase==='blocked').length;
 const rest=fresh.length-missing-blocked-Number(!!current&&!current.historical);
 const enabled=x.intake&&x.ai;
 const paused=!enabled||!!x.pending&&!current||x.remaining<x.reserve&&!current||/暂停|无法/.test(q.status||'');
 const summary=join([paused?'AI 解读已暂停':'',finished?'新入库已解读 '+finished+' 篇':'',
   rest?'待核对 '+rest+' 篇':'',missing?'等全文 '+missing+' 篇':'',blocked?'需处理 '+blocked+' 篇':'',
   q.history?.left?'历史待补 '+q.history.left+' 篇':'']);
 return {q,fresh,current,paused,summary:summary||(paused?'已暂停':current?'':'已开启，等待新论文'),reports:receipts(q)};
}
function batchLine(){
 const s=JR.batchStatus?.();
 if(!s?.active)return '';
 const files=s.phase==='files',done=files?s.fileDone:s.processed,total=files?s.fileTotal:s.total;
 const text=join([files?'已写入 '+s.added+' 篇':'正在写入书目',files?'核对全文 '+done+' / '+total:done+' / '+total,
  s.duplicate?'已跳过重复 '+s.duplicate+' 篇':'',s.queued?'另有 '+s.queued+' 批':'']);
 return `<div class="batchLine"><span>${E(text)}</span><progress value="${done}" max="${total||1}"></progress></div>`;
}
function intakeView(x){
 const {q,fresh,summary,reports,current,paused}=queueMetrics(x),history=q.rows.filter(t=>t.historical);
 function pending(r){
  const checking=r.phase==='working',later=r.next>Date.now()&&r.phase==='waiting'&&r.reason&&!r.busy&&!paused;
  const at=later?new Date(r.next).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
  const msg=r.busy?'书目已入库，正在获取全文':r.phase==='blocked'?'需核对 · '+r.status:r.status;
  return `<div class="jr-qrow${checking?' reviewing':''}"><div><strong>${E(r.title||r.key)}</strong><small>${E(join([msg,later?at+' 自动重查':'']))}</small></div><div class="row">${b('queueOpen','查看条目','small',r.key)}${r.phase==='waiting'&&!r.busy&&!paused?b('queueRetry','重查全文','small',r.key):''}${!checking?b('queueSkip','移出队列','text',r.key):''}</div></div>`;
 }
 const recent=reports.map(r=>`<div class="jr-qrow"><div><strong>${E(r.title)}</strong><small>${E(join(['已解读',r.figures?r.figures+' 张图版':'',r.at?new Date(r.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'']))}</small></div><div class="row">${b('show','阅读与编辑','small',r.noteID)}${b('focusItem','原文与图版','text',r.id)}</div></div>`).join('');
 const waiting=fresh.filter(r=>r!==current);
 const retryable=!paused&&q.rows.some(r=>!r.busy&&r.phase==='waiting');
 const allWaiting=q.rows.length>0&&q.rows.every(t=>t.phase==='waiting'&&t.reason==='file'&&!t.busy);
 const reason=allWaiting&&!paused&&!q.status?'当前 '+q.rows.length+' 篇都在等全文。把对应 PDF 附到原条目后会自动继续。':'';
 return `<article class="intake-box"><div class="row"><strong>${E(summary||'正在处理')}</strong><span class="push"></span>
 ${retryable?b('queueRetry','全部重查全文','small'):''}</div>
 ${batchLine()}${reason||q.status?hint(reason||q.status):''}${current?pending(current):''}
 ${recent?'<div class="row recentHeading"><h4>最近完成</h4><span class="push"></span>'+go('inbox','全部解读笔记 →','text')+'</div>'+recent:''}
 ${waiting.length?'<h4>待处理的新论文</h4>'+waiting.slice(0,5).map(pending).join(''):''}
 ${waiting.length>5?`<details id="morePending"><summary>其余 ${waiting.length-5} 篇新论文</summary>${waiting.slice(5).map(pending).join('')}</details>`:''}
 ${q.history?`<details id="queueDetails"><summary>历史补录　${q.history.done} / ${q.history.added} 篇已解读${q.history.left?'，待补 '+q.history.left+' 篇':''}</summary>${history.filter(r=>r!==current).map(pending).join('')||hint(history.length?'当前补录进度见上方。':'历史队列已处理完毕。')}</details>`:''}</article>`;
}
function syncView(){
 const s=ShiyeSync.status(),failures=s.failures||[];
 return `<div class="row"><strong>拾页同步</strong>${badge(s.running?'正在同步':s.enabled?'自动同步已开启':'已暂停',s.enabled?'':'gray')}
 <span class="push"></span>${b('shiyeRun','立即同步','small','',s.running||!s.enabled)}${b('shiyeSwitch',s.enabled?'暂停自动同步':'启用自动同步','text')}</div>
 <div class="sync-count">${E(join(['已同步 '+(s.synced||0)+' / '+(s.total||0)+' 份',s.unique?'去重后 '+s.unique+' 篇':'',s.running&&s.progress?'当前进度 '+s.progress+'%':'',s.pending?'待处理 '+s.pending:'',s.failed?'失败 '+s.failed:'',s.skipped?'跳过 '+s.skipped:'']))}</div>
 ${s.total?`<progress class="jr-progress" value="${Number(s.synced)||0}" max="${Number(s.total)||1}"></progress>`:''}
 ${hint(s.error||s.current||'同步个人文库中本机可读的 PDF。全文检索和证据匹配在本机运行。单份上限 192 MB、600 页。先按原文和页码检索，后台逐步补齐语义匹配。')}
 ${failures.length?`<details id="syncFailures"><summary>查看未收录的文件</summary>${failures.slice(0,25).map(f=>`<div class="jr-qrow"><div>${E(f.title)}<small>${E(f.error)}</small></div>${f.itemKey?b('queueOpen','查看条目','small',f.itemKey):''}</div>`).join('')}</details>`:''}`;
}
function liveStatus(){
 if(disposed)return;
 if($('syncSummary')){
  const opened=$('syncFailures')?.open;
  put($('syncSummary'),syncView());
  if(opened&&$('syncFailures'))$('syncFailures').open=true;
 }

 updateQueue(true);
}
let releaseSync=typeof ShiyeSync==='undefined'?null:ShiyeSync.subscribe(()=>{if(!disposed&&tab==='settings')liveStatus()});
let intakeStamp='';
function updateQueue(force=false){
 if(disposed||loading||!JunAddon.visible||!$('embedded').hidden||!['daily','radar'].includes(tab))return;
 const batch=JR.batchStatus?.();
 if(tab==='radar'){
  if(!$('radarBatch'))return;
  const st=batch?.active?JSON.stringify(batch):'idle';
  if(force||intakeStamp!=='radar'+st){put($('radarBatch'),batchLine());intakeStamp='radar'+st}
  return;
 }
 if(!$('intakeSummary'))return;
 const x=Daily.state(tab!=='daily');
 const stamp=JSON.stringify([tab,x.queue,x.ai,x.intake,x.running,x.pending,x.used,x.remaining,x.week,x.status,batch?.active&&batch]);
 if(!force&&intakeStamp===stamp)return;
 intakeStamp=stamp;
 if(tab==='daily'&&$('intakeSummary')){
  const open=['queueDetails','morePending'].filter(k=>$(k)?.open);
  put($('intakeSummary'),intakeView(x));
  for(const k of open)if($(k))$(k).open=true;
  if(JSON.stringify(x.week)!==JSON.stringify(weekly))put($('weekCards'),weekView(x));
  updateDailyControls(x);
 }
}
const refreshIntake=setInterval(()=>{
 try{updateQueue()}catch(e){Zotero.logError(e)}
},2300);
let dailyTab='week',draftPlan=null;
const planIds=['enabled','weekly','ai','intake','sub','hour','count','budget'];
function planFields(x){
 return {enabled:x.enabled,weekly:x.weekly,ai:x.ai,intake:x.intake,sub:x.topic,
  hour:String(x.hour),count:String(x.count),budget:String(x.budget)};
}
function readPlan(){
 return Object.fromEntries(planIds.map(k=>[k,$(k).type==='checkbox'?$(k).checked:$(k).value]));
}
function planChanged(){
 if(tab!=='daily'||!$('planEditor'))return;
 const c=readPlan(),base=planFields(Daily.state(true));
 draftPlan=planIds.some(k=>c[k]!==base[k])?c:null;
 $('paid').hidden=!c.ai;
 $('freePlan').hidden=c.ai;
 $('savePlan').disabled=!draftPlan;
 $('planChanged').hidden=!draftPlan;
 $('discardPlan').hidden=!draftPlan;
 $('planEditor').open=true;
 updateDailyControls(Daily.state());
}
function dollars(n){
 return '$'+Number(n||0).toFixed(6).replace(/(\.\d{2,}?)0+$/,'$1');
}
function budgetText(x){
 if(!x.ai&&!x.used)return 'API 已关闭';
 return join([x.ai?'本月已计入 '+dollars(x.used)+' / '+dollars(x.budget):'API 已关闭，本月已计入 '+dollars(x.used),
  x.pending?'含待结算预留':x.ai?'可用 '+dollars(x.remaining):'']);
}
function todayLocal(){
 const n=new Date();return [n.getFullYear(),String(n.getMonth()+1).padStart(2,'0'),String(n.getDate()).padStart(2,'0')].join('-');
}
function runState(x){
 const today=x.week.filter(t=>t.date===todayLocal()),end=today.length>=(x.ai?x.count:1)&&!today.some(t=>x.ai&&t.retryable);
 const button=x.pending?'等待解读回执':x.running?(x.queue?.processing?'正在处理入库论文':'正在选读…'):end?'今日选读已完成':x.ai&&x.remaining<x.reserve?'本月额度不足':'执行今日选读';
 return {button,disabled:button!=='执行今日选读'||!!draftPlan};
}
function usagePercent(x){return x.budget>0?Math.max(0,Math.min(100,x.used/x.budget*100)):0}
function updateDailyControls(x){
 const button=$('runSelection');
 if(!button)return;
 const st=runState(x);button.disabled=st.disabled;button.textContent=st.button;
 button.title=draftPlan?'请先保存或撤销设置':'';
 $('usageCurrent').textContent=(draftPlan?'当前生效的计划 · ':'')+budgetText(x);
 $('budgetMeter').value=usagePercent(x);
 $('queueCount').textContent=x.queue?.total?' '+x.queue.total:'';
 $('weekCount').textContent=' '+x.week.length;
 $('weekStatus').textContent=x.status?'上次选读 · '+x.status:'';
 $('weekStatus').hidden=!x.status;
}
function dailyPlan(x){
 const c=draftPlan||planFields(x),st=runState(x);
 const summary=join([x.enabled?'每天 '+String(x.hour).padStart(2,'0')+':00 起选读 '+(x.ai?x.count:1)+' 篇':'定时选读已关闭',
  x.topic==='all'?'全部主题':topicName(x),x.weekly?'每周一提醒':'',x.intake?(x.ai?'入库自动解读':'入库自动收图'):'入库自动处理已关闭']);
 return `<article class="planCard">
  <div class="row"><h2>选读计划</h2>${badge(x.ai?'AI 全文解读':'本机导读',x.ai?'':'gray')}<span class="push"></span>
  <button id="runSelection" data-a="runDaily" class="primary small" ${st.disabled?'disabled':''}>${st.button}</button></div>
  <p class="planLine">${E(summary)}</p>
  <div class="row"><small id="usageCurrent">${E((draftPlan?'当前生效的计划 · ':'')+budgetText(x))}</small><span class="push"></span><small id="planChanged" ${draftPlan?'':'hidden'}>更改尚未保存</small></div>
  <progress id="budgetMeter" aria-label="当月已计入金额占预算的百分比" value="${usagePercent(x)}" max="100" ${x.ai?'':'hidden'}></progress>
  ${x.needsApproval?hint('旧版付费流程已停用。如要使用内置的全文解读，请重新启用 API 并确认。'):''}
  <details id="planEditor" ${draftPlan?'open':''}><summary>调整计划与预算</summary>
   <div class="formline row">${flag('enabled','定时选读',c.enabled)}<label>开始时间<select id="hour" aria-label="开始时间">${Array.from({length:24},(_,n)=>opt(n,String(n).padStart(2,'0')+':00',c.hour)).join('')}</select></label>
   <label>主题${topics('sub',c.sub)}</label>${flag('weekly','每周一提醒阅读',c.weekly)}</div>
   <div class="formline row">${flag('intake','自动处理新入库论文',c.intake)}${flag('ai','启用 API 深度解读',c.ai)}</div>
   <div id="paid" ${c.ai?'':'hidden'}>
    <div class="formline row"><label>每日选读上限<input type="number" min="1" max="10" step="1" required id="count" value="${E(c.count)}"/> 篇</label>
    <label>月预算<input type="number" min="${x.reserve}" step="any" required id="budget" value="${E(c.budget)}"/> 美元</label></div>
    ${hint('当前使用 '+ReviewConfig.describes(ReviewConfig.current())+'，发送'+ReviewConfig.material(ReviewConfig.current())+'。入库解读与每日选读共用月预算，单独计算篇数。每次预留 '+dollars(x.reserve)+'，按用量估算。')}${b('preferences','设置模型与 API','text','model')}
   </div>
   <div id="freePlan" ${c.ai?'hidden':''}>${hint('关闭 API 后，每日只生成 1 篇本机导读。已启用自动处理时，本地可读的 PDF 仍会提取图页，全文解读保留在队列中。')}</div>
   ${hint('Zotero 运行时检查定时任务。Edge、文献雷达和手动导入的论文共用入库队列。导入保密资料前请关闭自动处理。')}
   <div class="row actions"><button id="savePlan" class="primary small" data-a="saveDaily" ${draftPlan?'':'disabled'}>保存设置</button><button id="discardPlan" data-a="discardPlan" class="text small" ${draftPlan?'':'hidden'}>撤销更改</button></div>
  </details></article>`;
}
function weekView(x){
 weekly=x.week;
 return weekly.map(row=>{
  const it=Zotero.Items.get(row.id);
  if(!it||it.deleted||it.key!==row.key)return '';
  const live=id=>{if(!id)return false;const entry=Zotero.Items.get(id);return entry&&!entry.deleted&&entry.parentItemID===it.id};
  return `<article class="weekPaper"><div class="row">${badge(row.date===todayLocal()?'今天':row.date)}${badge(row.mode,'gray')}${row.cost?badge(dollars(row.cost),'warm'):''}</div><h3>${E(row.title)}</h3><div class="row actions">${live(row.noteID)?b('show','阅读与编辑','primary small',row.noteID):''}${live(row.pdfID)?b('attached','阅读 PDF','small',row.pdfID):''}${b('focusItem','原文与图版','text',row.id)}${row.dir?b('folder','所在目录','text',row.id):''}</div></article>`;
 }).join('')||empty('最近七天暂无选读','自动选读的论文会出现在这里。其他文献可在「科研工具 → 解读笔记」中查阅。',go('inbox','查看全部解读','text'));
}
function chooseDaily(section){
 dailyTab=section;
 if(!$('intakeSummary'))return;
 for(const id of ['week','queue']){
  const el=$('mode-'+id);
  el.setAttribute('aria-pressed',String(id===section));
  el.classList.toggle('on',id===section);
 }
 $('weeklySection').hidden=section!=='week';
 $('intakeSummary').hidden=section!=='queue';
 updateQueue(true);
}
function dailyView(){
 const x=Daily.state();
 const mode=(id,title,n)=>`<button id="mode-${id}" data-a="dailyMode" data-i="${id}" class="${dailyTab===id?'on':''}" aria-pressed="${dailyTab===id}">${title}<span id="${id}Count">${n?' '+n:''}</span></button>`;
 return `<div class="dailyLayout"><div class="dailyTools">${dailyPlan(x)}</div><div class="dailyBody"><div class="sectionSwitch" role="group" aria-label="任务记录">${mode('week','最近七天',x.week.length)}${mode('queue','入库进度',x.queue?.total)}</div>
 <div id="weeklySection" ${dailyTab==='week'?'':'hidden'}><div class="hint" id="weekStatus" ${x.status?'':'hidden'}>${E(x.status?'上次选读 · '+x.status:'')}</div><div id="weekCards">${weekView(x)}</div></div>
 <div id="intakeSummary" ${dailyTab==='queue'?'':'hidden'}>${intakeView(x)}</div></div></div>`
}
async function saveDaily(){
 const x=Daily.state(),c=readPlan();
 if(!draftPlan)return;
 const o={enabled:c.enabled,weekly:c.weekly,ai:c.ai,intake:c.intake,topic:c.sub,hour:Number(c.hour)};
 if(o.ai){
  o.budget=Number(c.budget);o.count=Number(c.count);
  if(!$('count').checkValidity()||!Number.isInteger(o.count)||o.count<1||o.count>10){$('count').focus();return notify('每日选读上限须为 1 到 10 之间的整数。')}
  if(!$('budget').checkValidity()||!Number.isFinite(o.budget)||o.budget<x.reserve){$('budget').focus();return notify('月预算应至少为 '+dollars(x.reserve)+'。')}
  const expands=!x.ai||(o.enabled&&!x.enabled)||(o.intake&&!x.intake)||o.count>x.count||o.budget>x.budget;
  if(expands&&!Services.prompt.confirm(w,'确认使用 API',`本机会把${ReviewConfig.material(ReviewConfig.current())}发送至 ${ReviewConfig.target(ReviewConfig.current())}，使用 ${ReviewConfig.describes(ReviewConfig.current())}。每日选读最多 ${o.count} 篇。${o.intake?'新入库论文也会自动解读，另外排队。':''}每月共用上限 ${dollars(o.budget)}，每次预留 ${dollars(x.reserve)}。继续吗？`))return;
 }
 return busy('保存设置…',async()=>{await Daily.configure(o);draftPlan=null;render();return '选读计划已保存。'})
}
let preferences=null,prefTab='model';
function settings(){
 preferences=ResearchSettings.create({w,E,put,b,opt,badge,syncView,notify,copy,undo:undoCount,initial:prefTab,
  plan:async()=>{
   dailyTab='week';await route('daily');
   if(tab==='daily'&&$('planEditor')){$('planEditor').open=true;$('planEditor').scrollIntoView({block:'nearest'})}
  },
  onSearch:range=>{
   if(draftPlan)draftPlan.sub=range;
   if(state.rt!=='all'&&!Harvest.config().enabled.includes(state.rt))state.rt='all';
  }});
 prefTab='model';
 return preferences.html()
}

function grid(fs,paging=true){
 viewF=fs;
 if(!fs.length)return empty('暂无匹配的图版','试试图号、关键词或 DOI。');
 return `<div class="grid">${fs.slice(0,offset).map((f,i)=>{
 let url='';try{url=JR.src(f)}catch{}
 return `<button class="tile" data-a="detail" data-i="${i}"><div class="photo">${url?`<img src="${E(url)}" alt="${E(f.label)}" />`:'源图已移动'}</div><div class="tiletext"><div class="row"><strong>${E(f.label)}</strong><small>${E(f.page?'PDF '+f.page:'')}</small></div><div class="lines" title="${E(f.caption||f.p.title)}">${E(f.caption||f.p.title)}</div></div></button>`
 }).join('')}</div>${paging&&fs.length>offset?more(fs.length):''}`
}
function more(n){return `<div class="more">${b('more','继续显示　'+offset+' / '+n)}</div>`}
const searchCache=new WeakMap();
function figureSearch(fs,phrase){
 const q=phrase.trim().normalize('NFKC').toLowerCase();
 if(!q)return {list:fs};
 const number=q.match(/(?:^|[\s(（])(?:fig(?:ure)?\.?|图)\s*(s?\d+)[a-z]?(?!\d)/i)?.[1];
 const regular=filter(q),related=new Set(localMatches),literal=[],ranked=[];
 const terms=[...new Set((q.match(/[a-z][a-z0-9-]{2,}|c[34]|[\u3400-\u9fff]{2,}/g)||[]).filter(t=>!['the','and','are','our','that','with','for','from','were','was','this','have','these','fig','figure','show','shown','can'].includes(t)).map(JR.norm))].slice(0,20);
 for(const f of fs){
  let text=searchCache.get(f);
  if(!text){text=JR.norm([f.label,f.caption,f.text,paperText(f.p)].join(' '));searchCache.set(f,text)}
  const same=related.has(f.p),label=JR.norm(f.label);
  const isNumber=number&&label.match(/^(?:fig(?:ure)?|图)(s?\d+)/)?.[1]===number;
  if(regular(text)||(isNumber&&q.length<15))literal.push({f,score:(same?10:0)+(isNumber?2:0)});
  else if(isNumber&&same)ranked.push({f,score:50});
  else if(terms.length>=3){
   let n=terms.filter(t=>text.includes(t)).length;
   if(n>=Math.max(2,Math.ceil(terms.length/3)))ranked.push({f,score:n+(same?5:0)})
  }
 }
 let result=(literal.length?literal:ranked).sort((a,b)=>b.score-a.score);
 return {list:result.map(x=>x.f),partial:!literal.length&&ranked.length}
}
function filter(q){
 let words=q.trim().split(/\s+/).map(JR.norm).filter(Boolean);
 return s=>{if(!words.length)return true;const txt=JR.norm(s);return words.every(a=>txt.includes(a))}
}
function paperText(p){return [p.title,p.en,p.doi,p.authors,p.summary,p.journal,p.relevance].join(' ')}
function gallery(){
 
 let fs=lib.figs.filter(f=>state.ft==='all'||(state.ft==='core'?f.p.core:f.p.topic===state.ft||f.p.topics?.includes(state.ft)));
 const found=figureSearch(fs,state.fig);fs=found.list;
 return `<div class="row" id="fallbackNotice"><span>叶脉暂未连接，以下为本机缓存。</span>${go('desk','重试叶脉','primary')}${go('inbox','解读笔记')}</div>`+warn()+`<div class="row">${input('fig',state.fig,'图号、关键词、文章题名或 DOI')}${topics('ft',state.ft,opt('core','光合演化 · 核心',state.ft)+opt('P','Zotero 图页',state.ft))}${b('filter','查找','primary')}${b('refresh','重新扫描')}</div>
 <div class="heading"><h3>${fs.length} 张图版${found.partial?' · 部分关键词匹配':''}</h3>${b('leaf','截图找原图 · 对比 · 导出 PPTX','text')}</div>${grid(fs)}`
}
function selected(){
 const ps=localMatches;
 const native=noteRows.filter(n=>roots.some(it=>it.id===n.it.id));
 const fs=ps.flatMap(p=>p.figures);
 if(linkedFigure)fs.sort((a,b)=>Number(b.id===linkedFigure.id)-Number(a.id===linkedFigure.id));
 const entries=ps.filter(p=>p!==linkedFigure?.p&&!p.fromZotero&&!native.some(n=>find(p)?.id===n.it.id));
 const parentIDs=new Set(roots.map(r=>r.key));
 const pending=Daily.state(true).queue?.rows.find(t=>parentIDs.has(t.key));
 const details=entries.length?`<div class="heading"><h2>本地原稿</h2></div>`+paperList(entries,true):'';
 if(linkedFigure)viewP=[...entries,linkedFigure.p];
 return warn()+selectionCard(entries.length)+(pending?`<div class="row selectionStatus">${hint(pending.status)}${b('openQueue','查看入库进度','text')}</div>`:'')+
  noteCards(native,offset)+(native.length>offset?more(native.length):'')+details+
  (fs.length?`<div class="heading"><h2>关联图版　${fs.length}</h2></div>`+grid(fs):'')+
  (!native.length&&!fs.length&&!entries.length&&!pending&&roots.length?empty('还没有关联的解读或图版','请核对条目的 DOI 和 PDF。符合条件的新论文会自动处理。'):'')
}
function closeLayer(){detail=null;review=null;$('layer').hidden=true;$('layer').replaceChildren()}
function show(html){
 $('layer').hidden=false;
 put($('layer'),`<div class="modal" role="dialog" aria-modal="true"><div class="close">${b('close','关闭　Esc','small')}</div>${html}</div>`);
 $('layer').querySelector('button').focus()
}
function inspect(i){
 if(!viewF[i])return;
 const f=detail=viewF[i],p=f.p;
 const panels=(f.panels||[]).map(x=>`<article><h3>${E(x.label)}</h3>${[['问题',x.why],['方法',x.how],['结果',x.result],['结论',x.conclusion]].filter(k=>k[1]).map(([k,t])=>`<p><strong>${k}　</strong>${E(t)}</p>`).join('')}</article>`).join('');
 show(`<div class="eyebrow">${E(join([topicName(p),p.journal,p.date]))}</div><h2>${E(f.label)}　${E(p.title)}</h2><div class="row">${b('big','裁剪 · 对比 · 导出 ↗','primary')}${b('pdf','查看原文'+(f.page?' · PDF '+f.page:''))}${b('cite','复制图注与出处')}${b('prev','← 上一图','',0,i===0)}${b('next','下一图 →','',0,i===viewF.length-1)}</div>
 <img class="large" src="${E(JR.src(f,false))}" alt="${E(f.label)}"/><p>${E(f.caption)}</p>${hint(p.sourceNote||'已有图版解读供定位使用，引用前请核对原图及正文。')}${panels}`)
}
function destination(p){
 const list=JR.collections();
 return (state.target==='auto'?list.find(c=>c.name===JR.targets(p.topic)):list.find(c=>c.id===Number(state.target)))?.name||'我的文库（不分类）'
}
function importBar(local){
 const list=JR.collections(),id=state.target;
 const count=local?0:viewP.filter(p=>!find(p)&&!p.fromZotero).length;
 return `<div class="row control"><select id="target" aria-label="入库分类">${opt('auto','按主题归入分类',id)}${opt(0,'我的文库（不分类）',id)}${list.map(c=>opt(c.id,(c.parent?'　':'')+c.name,id)).join('')}</select>
 ${local?flag('linked','链接原 PDF',state.linked):flag('oa','立即下载开放全文',state.oa)}${flag('newOnly','仅看未入库',state.newOnly)}<span class="push"></span>${b('all',viewP.slice(0,offset).some(p=>!find(p)&&!p.fromZotero&&!seen.has(p))?'勾选已显示':'取消已显示','text','',!viewP.some(p=>!find(p)&&!p.fromZotero))}${b('batch','核对入库 · '+seen.size,local?'primary':'','',!seen.size)}${local?'':b('allImport','全选并入库 · '+count,'primary','',!count)}</div>`
}
function paperList(ps,one=false){
 const local=tab!=='radar';
 if(!one){
  for(const p of seen)if(!ps.includes(p)||find(p))seen.delete(p);
  if(state.newOnly)ps=ps.filter(p=>!find(p));
 }
 viewP=ps;
 const html=ps.slice(0,offset).map((p,i)=>{
  let inLib=find(p),authors=Array.isArray(p.authors)?p.authors.slice(0,3).join(' · '):p.authors;
  let choices=inLib?b('show','定位条目','small',inLib.id)+(local?'':b('focusItem','关联文献','text',inLib.id))+(local&&p.md?b('note',Organize.report(inLib,p)?'阅读与编辑解读':'关联可编辑解读','small',i):''):p.fromZotero?'':b('single','核对入库','small',i);
  if(!local&&inLib){
   const report=Organize.report(inLib,{id:'daily-'+inLib.key});
   if(report)choices+=b('show','阅读解读','small',report.id);
  }
  let r=[badge(topicName(p)),p.preprint?badge('预印本','warm'):'',inLib?badge('已入库','gray'):'',p.pdf?badge(local?'本机 PDF':'开放全文候选','gray'):'',p.figures?.length?badge(p.figures.length+' 张图','gray'):''].join('');
  const body=[p.en!==p.title?p.en:'',authors,p.doi,p.summary||p.abstract,p.relevance].filter(Boolean);
  return `<article class="paper${seen.has(p)?' checked':''}">${!one&&!inLib&&!p.fromZotero?`<input type="checkbox" class="pick" data-pick="${i}" aria-label="勾选文献" ${seen.has(p)?'checked':''}/>`:''}<div><div class="row">${r}</div><h3>${E(p.title)}</h3><small>${E(join([p.journal,p.date,p.source]))}</small>
  ${local?'':radarUI.evidence(p)}
  ${body.length?`<details><summary>${local?'查看解读与出处':'摘要与元数据'}</summary>${body.map(t=>`<p>${E(t)}</p>`).join('')}</details>`:''}
  <div class="row actions">${choices}${local?'':radarUI.graph(i)}${local&&p.figures?.length?b('first','查看图版','small',i):''}${local&&typeof p.md==='string'&&p.md?b('md','解读原稿','small',i):''}${local&&typeof p.pdf==='string'&&p.pdf?b('nativePDF','阅读 PDF','small',i):''}${p.url||p.doi?b('site','来源 ↗','text',i):''}${p.doi?b('doi','复制 DOI','text',i):''}</div></div></article>`
 }).join('');
 return (one?'':importBar(local))+(html||empty('没有符合条件的记录','试试其他关键词，或关闭「仅看未入库」。'))+(ps.length>offset?more(ps.length):'')
}
function inbox(){
 const match=filter(state.inbox),notes=state.natives&&noteRows.length;
 const keys=PaperIndex.words(state.inbox);
 const ns=notes?noteRows.filter(n=>keys.every(k=>n.search.includes(k))):[];
 const ps=notes?[]:lib.papers.filter(p=>!p.fromZotero&&(state.it==='all'||p.topic===state.it||p.topics?.includes(state.it))&&match(paperText(p)));
 const count=notes?ns.length:state.newOnly?ps.filter(p=>!find(p)).length:ps.length;
 const local=lib.papers.some(p=>!p.fromZotero);
 return (notes?'':warn())+`<div class="row catalogbar">${input('inbox',state.inbox,notes?'搜索解读正文、题名、作者或 DOI':'搜索解读原稿、作者或 DOI')}${notes?'':topics('it',state.it)}
 ${b('filter','搜索','primary')}${state.inbox?b('clearReports','清空','text'):''}${b(notes?'retry':'refresh','刷新','light')}</div>
 <div class="heading"><h2>${notes?'解读笔记':'本地解读原稿'}　${count}</h2>
 ${noteRows.length&&local?b('noteMode',notes?'查看本地原稿':'返回解读笔记','text'):''}</div>`+
 (notes?(noteCards(ns,offset)||empty('没有匹配的解读','请更换关键词，或清空搜索。'))+(ns.length>offset?more(ns.length):''):
 ps.length?paperList(ps):state.inbox||state.it!=='all'?empty('没有匹配的解读原稿','试试其他主题或关键词。'):
 empty('暂无解读','新论文解读完成后会出现在这里。',b('openQueue','查看入库进度','small')));
}
function discover(){
 const r=radar;
 const head=radarUI.bar(r,radarBusy)+`<div id="radarBatch" aria-live="polite">${batchLine()}</div>
   <div class="hint" id="radarProgress" role="status">${E(radarProgress)}</div>`;
 if(!r)return head+`<div class="heading"><h3>追踪 ${enabledTopics().length} 个研究方向</h3></div>
  <div class="pair">${enabledTopics().map(t=>`<button class="topic" data-a="topic" data-i="${E(t.id)}"><small>${E(t.id)}</small><h3>${E(t.name)}</h3><small>${E(t.terms.slice(0,2).join('  ·  '))}</small></button>`).join('')}</div>`;
 const ps=radarUI.filter(r.items);
 const count=state.newOnly?ps.filter(p=>!find(p)).length:ps.length;
 if(!r.items.length){viewP=[];seen.clear()}
 return head+radarUI.info(r)+radarUI.filters(r,count,radarBusy)+
  (r.items.length?paperList(ps):empty('没有匹配的候选文献','试试扩大时间范围、减少联合条件或查看来源响应。'))+
  (r.more&&offset>=count?`<div class="rdMore">${b('radarMore','再检索一批','light','',radarBusy)}</div>`:'')
}
async function runRadar(options,kind){
 if(radarBusy||disposed||review||JR.running)return;
 const before=radar,scroll=$('scroll').scrollTop;
 const prior={before,scroll,offset,seen:new Set(seen),filters:Object.fromEntries(Object.entries(state).filter(([k])=>k.startsWith('r')||k==='newOnly'))};
 radarBusy=true;radarProgress='正在准备检索…';render();
 const progress=msg=>{
  radarProgress=msg;
  if(!disposed&&tab==='radar'&&$('radarProgress'))$('radarProgress').textContent=msg;
 };
 try{
  const result=await JR.radar(options,progress,kind==='more'?before:null);
  if(disposed)return;
  if(!result.sources.length){
   radarProgress='检索未完成，已保留原结果。'+result.errors.join('　');return;
  }
  if(kind==='trace'){
   trail.push(prior);
   if(trail.length>4)trail.shift();
  }else if(kind!=='more')trail=[];
  const nextPicks=kind==='more'?Radar.reselection(prior.seen,result.items):new Set();
  const display=kind==='more'?prior.offset:18,newOnly=kind==='more'&&prior.filters.newOnly;
  if(kind!=='more')radarUI.reset();
  radar=result;
  positions.set('radar',{radar,seen:nextPicks,newOnly,offset:display,scroll:0,opened:[]});
  if(tab==='radar'){seen=nextPicks;state.newOnly=newOnly;offset=display}
  radarProgress=result.errors.filter(x=>/扩词|语义|个人库|本地词表/.test(x)).join('　');
  const fresh=await JR.lookup();
  if(!disposed&&tab==='radar'){find=fresh;$('scroll').scrollTop=0}
  else if(!disposed)notify('文献雷达已更新，共 '+result.items.length+' 篇候选。');
 }catch(e){radarProgress=e.message||'本次检索未完成。'}
 finally{
  radarBusy=false;
  if(!disposed&&tab==='radar'&&!loading)render()
 }
}

let review=null,radarProgress='',submission=0;
function preview(ps){
 const local=tab!=='radar',file=local?state.linked:state.oa;
 if(!ps.length)return;
 review={ps,destination:state.target,file,tab,source:radar};
 const conf=Daily.state(),auto=!local&&conf.intake&&conf.ai;
 const paid=auto?Math.min(Math.floor(conf.remaining/conf.reserve),ps.length):0;
 show(`<div class="eyebrow">ZOTERO　 /　 我的文库</div><h2>核对 ${ps.length} 篇文献</h2>
 ${hint('已入库的记录会跳过，原有条目保持不变。'+(file?(local?'将链接本机 PDF，移动原文件会导致链接失效。':'将尝试获取开放全文，下载失败时保留条目。'):'本次先保存元数据。'))}
  ${local?'':hint(auto?'新论文将进入解读队列。'+(file?'':'后台仍会查找开放全文。')+'匹配全文后，向 '+ReviewConfig.describes(ReviewConfig.current())+' 发送'+ReviewConfig.material(ReviewConfig.current())+'，将图版与解读笔记保存到本机。本月还可用 '+dollars(conf.remaining)+'，每篇预留 '+dollars(conf.reserve)+'，当前可预留 '+paid+' 篇。其余保留排队。':'自动全文解读尚未启用，可在每日选读中设置。')}
  ${!local&&ps.length>4?'<div class="row">'+b('commit','确认入库 · '+ps.length,'primary')+b('close','取消')+'</div>':''}
 ${ps.map(p=>`<article><div class="row">${badge(destination(p))}${p.preprint?badge('预印本','warm'):''}</div><h3>${E(p.en||p.title)}</h3><small>${E(join([p.journal,p.date,p.doi]))}</small>${file&&local?hint(p.pdf||'没有本地 PDF'):''}</article>`).join('')}
 <div class="row">${b('commit','确认入库','primary')}${b('close','取消')}</div>`)
}
async function openFigPDF(f){
 const p=f.p,id=active;
 if(p.pdf)return LeafActions.pdf(f,()=>{if(disposed||id!==active)throw Error('页面已切换。')});
 throw Error('暂无对应的本机 PDF，请在 Zotero 中补入原文后刷新图库。')
}
function copy(s){JR.copy(s);notify('已复制到剪贴板。')}
function askNote(name){return Services.prompt.confirm(w,'叶脉 · 新建子笔记','确定在个人库的以下条目下新建一条笔记？\n\n'+name)}
async function busy(msg,fn){
 locked=true;notify(msg);$('app').classList.add('working');
 try{
  const result=await fn();
  locked=false;notify(result||'',!!result&&result.length>60);
 }finally{locked=false;$('app')?.classList.remove('working')}
}
async function action(a,i=''){
 if(a==='cancel'){Shiye.cancel();notify('当前文件完成后停止。');return}
 if(locked||disposed)return;
 if(a==='dismiss')return notify('');
 if(tab==='radar'&&radarBusy&&['all','allImport','batch','single','commit','references','citations'].includes(a))return notify('检索中，请等待新结果再核对。');
 if(a==='close')return closeLayer();
 if(a==='openQueue'){dailyTab='queue';if(tab==='daily')return chooseDaily('queue');return route('daily')}
 if(a==='dailyMode')return chooseDaily(i);
 if(a==='preferences'){prefTab=i||'model';return route('settings')}
 if(a==='nav'){if(i==='daily')dailyTab='week';if(i==='fig')state.fig='';notify('');return route(i);}
 if(a==='sync')return activate({tab,items:JR.librarySelection(Zotero.getMainWindow()),keepSearch:true});
 if(a==='retry'||a==='refresh'){index.invalidate();return route(tab,a==='refresh',tab==='fig',{f:linkedFigure,back:backTo})}
 if(a==='filter'){
  clearTimeout(typingTimer);offset=18;
  if(tab!=='radar')seen.clear();
  $('scroll').scrollTop=0;render();return
 }
 if(a==='more'){offset+=18;render();return}
 if(a==='leaf')return openLeaf();
 if(a==='big')return openLeaf('#figure='+encodeURIComponent(detail.id));
 if(a==='detail')return inspect(+i);
 if(a==='first'){viewF=viewP[i].figures;return inspect(0)}
 if(a==='next'||a==='prev')return inspect(viewF.indexOf(detail)+(a==='next'?1:-1));
 if(a==='pdf')return openFigPDF(detail);
 if(a==='sourcePDF'&&linkedFigure)return openFigPDF(linkedFigure);
 if(a==='cite')return copy([detail.label+'　'+detail.caption,detail.p.en||detail.p.title,join([detail.p.journal,detail.p.date,detail.page?'PDF '+detail.page:'']),detail.p.doi?'https://doi.org/'+detail.p.doi:''].filter(Boolean).join('\n'));
 if(a==='site')return JR.visit(viewP[i]);
 if(a==='doi')return copy(viewP[i].doi);
 if(a==='md')return JR.openMarkdown(viewP[i].md);
 if(a==='show')return JR.showItem(i);
 if(a==='library'){JunAddon.library();return}
 if(a==='unembed'){unembed();return}
 if(a==='external'){if(embedURL)Zotero.launchURL(embedURL);return}
 if(a==='noteMode'||a==='clearReports'){
  clearTimeout(typingTimer);if(a==='noteMode')state.natives=!state.natives;else state.inbox='';
  state.newOnly=false;seen.clear();offset=18;render();return
 }
 if(a==='focusItem')return focusPaper(Zotero.Items.get(+i));
 if(a==='contextBack')return route(backTo||'desk');
 if(a==='findPaper')return search(false);
 if(a==='attached')return JR.openPage(Zotero.Items.get(+i));
 if(a==='archive'||a==='backup'||a==='folder'){
  const location=a==='backup'?PathUtils.join(LocalRuntime.root(),'Backups'):a==='archive'?LocalRuntime.papers():weekly.find(x=>x.id===Number(i))?.dir;
  if(!location||!(await IOUtils.exists(location)))throw Error('目录尚未建立。');
  const f=Zotero.File.pathToFile(location);
  if(f.isDirectory())f.launch();return
 }
 if(a==='undo'){
  if(!Services.prompt.confirm(w,'还原分类','将按迁移清单恢复旧的分类及其归属，同时撤销本次新增的归类。新文献和笔记保持不变。确定还原？'))return;
  return busy('还原原分类…',async()=>{await Organize.undo();undoCount=0;render();return '已还原分类。'})
 }
 if(a==='queueOpen'){
  const it=Zotero.Items.getByLibraryAndKey(JR.user(),i);
  if(!it||it.deleted)return notify('文献已移走。');
  return JR.showItem(it.id);
 }
 if(a==='queueSkip'){
  if(!Services.prompt.confirm(w,'移出解读队列','停止等待这篇论文的自动解读？Zotero 条目和附件都会保留。'))return;
  await Daily.skipIntake(i);intakeStamp='';liveStatus();return
 }
 if(a==='queueRetry'){
  Promise.resolve(Daily.retryIntake(i)).then(liveStatus).catch(fail);
  notify(i?'已安排重新核对这篇论文的全文。':'已安排重新核对全文，处理进度会自动更新。');return
 }
 if(a==='shiyeRun'){Promise.resolve(ShiyeSync.run(true)).catch(fail);liveStatus();return}
 if(a==='shiyeSwitch'){await ShiyeSync.enable(!ShiyeSync.status().enabled);liveStatus();return}
 if(a==='discardPlan'){draftPlan=null;render();return}
 if(a==='saveDaily')return saveDaily();
 if(a==='runDaily'){
  const config=Daily.state();
  if(runState(config).disabled)return;
  if(!Services.prompt.confirm(w,'执行今日选读','将按已保存的设置检索、归档并写入个人库。'+(config.ai?'将使用已授权的 API 预算，每天最多 '+config.count+' 篇。':'本机免费导读，每天 1 篇。')+'今日已完成的数量将计入。'))return;
  return busy('正在准备今日选读…',async()=>{try{const row=await Daily.run(s=>notify(s));return row?.status||'今日选读已完成。'}finally{render()}})
 }
 if(a==='note'){
  const p=viewP[i],item=find(p);
  if(!item)return;
  const note=Organize.report(item,p);
  if(note)return JR.showItem(note.id);
  if(askNote(JR.meta(item).title))return busy('正在关联完整解读…',async()=>{
    const entry=await Organize.attachReport(p,item);
    await JR.showItem(entry.noteID);return '已关联完整解读。'
  });return
 }
 if(a==='nativePDF'||a==='localpdf'){
  const p=viewP[i];
  return openFigPDF({p,page:0})
 }

 if(a==='allImport'&&tab==='radar'){
  const id=active,source=radar,lookup=await JR.lookup();
  if(disposed||tab!=='radar'||id!==active||source!==radar||review||radarBusy)return;
  find=lookup;
  const all=radarUI.filter(source.items).filter(p=>!find(p)&&!p.fromZotero);
  seen=new Set(all);render();
  if(!all.length)return notify('本次检索结果都已入库。');
  return preview(all)
 }
 if(a==='all'){
  const ps=viewP.slice(0,offset).filter(p=>!find(p)&&!p.fromZotero);
  const removing=ps.every(p=>seen.has(p));
  for(const p of ps)removing?seen.delete(p):seen.add(p);
  render();return
 }
 if(a==='batch'||a==='single'){
  const allowed=new Set(tab==='radar'?radarUI.filter(radar.items):viewP);
  const ps=(a==='batch'?[...seen]:[viewP[i]]).filter(p=>allowed.has(p)&&viewP.includes(p));
  if(!ps.length){render();return notify('当前筛选没有可提交的勾选项。')}
  return preview(ps)
 }
 if(a==='commit'&&review){
  const r=review;review=null;closeLayer();
  if(tab!==r.tab||tab==='radar'&&r.source!==radar)return notify('文献列表已变化，请再次核对。');
  if(tab==='radar'){
   const previous=radar,request=++submission;
   const progress=s=>{if(request!==submission||disposed||radar!==previous)return;radarProgress=s;if($('radarProgress'))$('radarProgress').textContent=s};
   const job=JR.importMany(r.ps,r.destination,r.file,null,async()=>{
    const lookup=await JR.lookup();
    if(disposed||request!==submission||radar!==previous||tab!=='radar')return;
    find=lookup;render();
   });
   radarProgress='';seen.clear();render();
   try{
    const out=await job;
    find=await JR.lookup();
    progress(join(['新增 '+out.added+' 篇','跳过重复 '+out.duplicate+' 篇',r.file?'已获取全文 '+out.files+' 份':'',out.missing?'等待全文 '+out.missing+' 份':'',out.errors.length?'失败 '+out.errors.length+' 篇，'+out.errors[0]:'']));
    if(!disposed&&tab==='radar'&&radar===previous&&!review)render();
    if(request===submission&&radar===previous&&tab!=='radar')notify(radarProgress);
   }catch(e){progress('本批已停止，请检查文库中已添加的论文。');throw e}
   return
  }
  return busy('正在写入 Zotero…',async()=>{
   const out=await JR.importMany(r.ps,r.destination,r.file,s=>notify(s));
   find=await JR.lookup();seen.clear();
   if(linkedFigure&&!roots.length){
    const it=find(linkedFigure.p);
    if(it){updateItems([it]);docs=await JR.docs(items);matches();title();await refreshNotes()}
   }
   render();
   return join(['新增 '+out.added+' 篇','重复 '+out.duplicate+' 篇',r.file?'附件 '+out.files+' 份':'',out.missing?'等待全文 '+out.missing+' 份':'',out.errors.length?'失败 '+out.errors.length+' 篇，'+out.errors[0]:''])
  })
 }
 if(a==='writer'){
  if(kb&&!kb.canLeave())return notify('草稿未能暂存，请先检查存储空间。',true);
  const panel=JunAddon.current;
  return busy('正在打开拾页写作…',async()=>{
   const writer=await JR.writer();
   if(!disposed&&panel===JunAddon.current)await writer.open(panel)
  })
 }
 if(a==='radarFilters'){state.rAdvanced=!state.rAdvanced;return render()}
 if(a==='radarClear'){radarUI.reset();state.newOnly=false;return action('filter')}
 if(a==='radarBack'&&!radarBusy&&trail.length){
  const last=trail.pop();radar=last.before;seen=last.seen;offset=last.offset;Object.assign(state,last.filters);
  radarProgress='';render();$('scroll').scrollTop=last.scroll;return
 }
 if(a==='topic'){state.query='';state.rt=i;state.also='all';return action('harvest')}
 if(a==='harvest')return runRadar(radarUI.options(),'search');
 if(a==='references'||a==='citations'){
  const {doi,title,workID}=viewP[i];
  return runRadar({v:2,trace:{seed:{doi,title,workID},direction:a},topic:'all',query:'',days:'0',limit:50,page:1},'trace');
 }
 if(a==='radarMore'&&radar?.more)return runRadar({...radar.options,page:radar.page+1},'more');

}
const dispatch=(a,i)=>action(a,i).catch(fail);
d.addEventListener('click',event=>{
 const el=event.target.closest?.('button[data-a]');
 if(el&&!el.disabled)dispatch(el.dataset.a,el.dataset.i);
 else if(event.target===$('layer'))dispatch('close')
});
d.addEventListener('input',e=>{
 const el=e.target;
 if(planIds.includes(el.id)&&tab==='daily'){planChanged();return}
 if(Object.hasOwn(state,el.id))state[el.id]=el.type==='checkbox'?el.checked:el.value;
 if(el.id==='inbox'&&tab==='inbox'&&!e.isComposing){
  clearTimeout(typingTimer);
  typingTimer=setTimeout(()=>{if(!disposed&&tab==='inbox'&&$('layer').hidden)dispatch('filter')},195)
 }
});
d.addEventListener('change',e=>{
 const el=e.target;
 if(planIds.includes(el.id)&&tab==='daily'){planChanged();return}
 if(el.dataset?.pick!==undefined){
  let p=viewP[el.dataset.pick];
  if(tab==='radar'&&radarBusy){el.checked=seen.has(p);return}
  el.checked?seen.add(p):seen.delete(p);
  const bt=d.querySelector('[data-a="batch"]');
  bt.disabled=!seen.size;bt.textContent='核对入库 · '+seen.size;
  const toggle=d.querySelector('[data-a="all"]');
  if(toggle)toggle.textContent=viewP.slice(0,offset).some(p=>!find(p)&&!p.fromZotero&&!seen.has(p))?'勾选已显示':'取消已显示';
  el.closest('article')?.classList.toggle('checked',seen.has(p));return
 }
 if(Object.hasOwn(state,el.id))state[el.id]=el.type==='checkbox'?el.checked:el.value;
 if(tab==='radar'){
  if(el.id==='rt')state.also='all';
  if(['rt','days','rMode'].includes(el.id)){render();return}
  if(['rKind','rStrict','rOA','rSort'].includes(el.id))return dispatch('filter');
 }
 if(['ft','it','newOnly'].includes(el.id))dispatch('filter')
});
d.addEventListener('keydown',e=>{
 if(e.isComposing)return;
 if(e.altKey&&detail&&['ArrowRight','ArrowLeft'].includes(e.key)){
  const i=viewF.indexOf(detail)+(e.key==='ArrowRight'?1:-1);if(viewF[i])inspect(i);e.preventDefault();return
 }
 if(e.key==='Escape'&&!$('layer').hidden){e.preventDefault();dispatch('close');return}
 if(!e.isComposing&&e.key==='Enter'&&['fig','inbox','query','rCites','rJournal','rMean'].includes(e.target.id)){
  e.preventDefault();dispatch(e.target.id==='query'?'harvest':'filter')
 }
});
function dailyUpdated(){
 if(disposed)return;
 index.invalidate();leaf.refresh();liveStatus();
 counter('daily',Daily.state().week.length);
 if(disposed)return;
 if(JR.cache){lib=JR.cache;matches()}
 if(!locked&&!loading&&!detail&&!review&&!seen.size&&galleryTab(tab)){
  const id=active;
  Promise.all([refreshNotes(),JR.lookup()]).then(([,lookup])=>{if(disposed||id!==active||loading||detail||review||seen.size)return;
   find=lookup;
   counter('fig',lib.figs.length);counter('inbox',noteRows.length||lib.papers.length);counter('daily',Daily.state().week.length);
   render()
  }).catch(fail);
 }
 if(tab==='radar'&&!radarBusy&&!locked&&!loading&&!detail&&!seen.size&&!review){
  const id=active;
  JR.lookup().then(lookup=>{
   if(disposed||id!==active||locked||loading||detail||seen.size||review)return;
   find=lookup;render();
  }).catch(fail);
 }
}
return {activate,notify,embedded,dailyUpdated,search,contextItems(){return tab==='selected'&&items.length?[...items]:null},closeSearch:()=>finder.close(false),atHome(){return tab==='desk'&&$('embedded').hidden},dispose(){active++;disposed=true;clearTimeout(typingTimer);finder.dispose();index.dispose();releaseSync?.();clearInterval(refreshIntake);clearTimeout(timer);kb?.dispose();leaf.dispose();writerView?.dispose()}};
};
