'use strict';
const $=id=>document.getElementById(id), body=$("body"), title=$("title"), modal=$("modal"), app=$("app")
const token=document.querySelector('meta[name="session"]').content
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))
const btn=(act,label,cls='',attrs='')=>`<button class="${cls}" data-act="${act}" ${attrs}>${label}</button>`
const fileIcon=(s)=>{
 const ext=s.split('.').pop().toLowerCase(), t=({docx:'W',pdf:'PDF',pptx:'P',txt:'T',md:'M',markdown:'M'})[ext]||'T'
 return `<i class="ficon ${esc(ext)}"><svg viewBox="0 0 20 23" fill="none"><path d="M4 1.8h8.2L17 6.5v13.2Q17 21 15.5 21h-11Q3 21 3 19.5V3.3Q3 1.8 4 1.8Z" stroke="currentColor" fill="currentColor" fill-opacity=".07" stroke-width="1.5"/><path d="M12 2v5h5" stroke="currentColor" stroke-width="1.3"/></svg><b>${t}</b></i>`
}
let switching=false,scope=0,maxWait,linkDown=false,manualQuery='',contextRequest=0
const focusMode=()=>app.classList.contains('focus')
const isEmbedded=window.top!==window.self||new URLSearchParams(location.search).get('zotero')==='1'
if(isEmbedded)document.querySelector('[data-act="quit"]').hidden=true
let S,d,tab="auto",auto=true,seq=0,pending,dirty=false,inflight,saveTimer,lastError,items=[],preview=[],toastTimer,importing=false,composing=false,ctx=null,exiting=false
function hits(){
 const nums=new Set([...body.value.matchAll(/\[(\d+)\]/g)].map(x=>x[1]))
 return d.refs.filter(x=>nums.has(String(x.number)))
}
const files=()=>S.docs.filter(x=>x.demo===d.demo)
const enabled=()=>files().filter(x=>!d.excluded.includes(x.id))
const sourceOf=x=>x.source||S.docs.find(doc=>doc.id===x.docId)?.source
function citeURL(x){
 const key=sourceOf(x)?.key, page=/^第\s*(\d+)\s*页$/.exec(x.location)
 return page&&/^[A-Z0-9]{8}$/.test(key||'')?'zotero://open-pdf/library/items/'+key+'?page='+page[1]:''
}
function describe(x){
 const src=sourceOf(x)
 return src?[src.authors,src.date,src.title,src.journal,src.doi].filter(Boolean).join(' · '):''
}
async function api(path,data={},name){
 let r
 try{
  r=await fetch('/api/'+path,{method:'POST',headers:{'X-Shiye':token,'Content-Type':name?'application/octet-stream':'application/json',...(name?{'X-Name':encodeURIComponent(name)}:{})},body:name?data:JSON.stringify(data)})
 }catch{throw Error('本地服务未连接，请重新打开拾页。')}
 if(!r.ok)throw Object.assign(Error((await r.json()).error||'操作失败。'),{status:r.status})
 return path==='export'?r.blob():r.json()
}
function tell(msg,ms=2800){
 clearTimeout(toastTimer)
 if(modal.open){
  let err=$('mErr')
  if(!err){err=document.createElement('div');err.id="mErr";err.className='danger';modal.querySelector('.mBody').prepend(err)}
  err.textContent=msg;err.scrollIntoView({block:'nearest'});return
 }
 $('toast').textContent=msg;$('toast').hidden=false
 toastTimer=setTimeout(()=>$('toast').hidden=true,ms)
}
function show(head,content,foot='',big=false){
 modal.className=big?'big':''
 modal.innerHTML=`<div class="mHead"><h2>${esc(head)}</h2><div class="grow"></div>${importing?'':btn('close',ic('x'),'icon','title="关闭"')}</div><div class="mBody">${content}</div>${foot?`<div class="mFoot">${foot}</div>`:''}`
 if(!modal.open)modal.showModal()
}
function closeModal(){if(!importing)modal.close()}
function saved(msg='已存本机',error=false){
 const el=$('saved')
 el.classList.toggle('err',error)
 el.innerHTML=ic(error?'alert':msg==='保存中…'?'edit':'circle')+esc(msg)
 el.title=error?(lastError?.message||msg):'立即保存 · Ctrl + S'
 $('recovery').hidden=!lastError
 if(lastError){
  $('saveMessage').textContent=lastError.message
  $('recovery').querySelector('[data-act="save"]').hidden=lastError.status===409
 }
}
function modified(){
 d.title=title.value;d.body=body.value;dirty=true
 if(lastError?.status===409)return
 clearTimeout(saveTimer)
 if(!lastError)saved('保存中…')
 const commit=()=>flush().catch(()=>{})
 saveTimer=setTimeout(commit,360)
 if(!maxWait)maxWait=setTimeout(commit,2200)
}
function flush(){
 clearTimeout(saveTimer);clearTimeout(maxWait);maxWait=0
 if(inflight)return inflight
 if(!dirty)return Promise.resolve()
 if(lastError?.status===409)return Promise.reject(lastError)
 // All callers await the same writer, including edits made while a save runs.
 inflight=(async()=>{
  try{
   while(dirty){
    const current=d
    dirty=false
    const r=await api('save',current)
    current.rev=r.rev;lastError=null;linkDown=false
    const row=S.drafts.find(x=>x.id===current.id)
    if(row)row.rev=r.rev
   }
   saved()
  }catch(e){dirty=true;lastError=e;saved('未保存',true);throw e}
  finally{inflight=null}
 })()
 return inflight
}
async function saveCopy(){
 if(!lastError||switching)return
 switching=true;app.inert=true
 clearTimeout(saveTimer);clearTimeout(maxWait);maxWait=0
 try{
  await inflight?.catch(()=>{})
  if(!dirty)return
  const next=await api('save-copy',d)
  load(next);tell('已另存副本，原稿保持不变。')
 }finally{switching=false;app.inert=false}
}
function renderDrafts(){
 $('drafts').innerHTML=S.drafts.map(x=>{
  const active=x.id===d.id,name=esc((active?d:x).title.trim()||'未命名草稿')
  const open=btn('draft',ic(x.demo?'file':'edit')+`<span>${name}</span>`,'rItem '+(active?'active':''),`data-id="${x.id}" title="${name}"`)
  const remove=x.demo?'':btn('deleteDraft',ic('trash'),'icon draftDelete',`data-id="${x.id}" aria-label="删除草稿「${name}」" title="删除草稿「${name}」"`)
  return `<div class="draftRow">${open}${remove}</div>`
 }).join('')
}
function rail(){
 const linked=S.docs.filter(x=>x.source).length
 $('demo').textContent=linked?'示例 · 新建草稿可用 '+linked+' 篇 Zotero 文献':'虚构示例'
 renderDrafts()
 $('fileLabel').textContent=(d.demo?'示例资料':'参考资料')+'  ·  '+enabled().length
 $('files').innerHTML=files().map(x=>btn('file',fileIcon(x.name)+`<span>${esc(x.source?.title||x.name)}</span>`,'rItem '+(d.excluded.includes(x.id)?'off':''),`data-id="${x.id}" title="${esc(x.source?.title||x.name)}"`)).join('')
}
function segment(){
 let t=body.value, a=body.selectionStart,b=body.selectionEnd
 if(a!==b&&t.slice(a,b).trim()&&!/^\s*(?:\[\d+\]|[-−]?[\d,.]+\s*[\u4e00-\u9fff%％℃a-zA-Z°]{0,5})\s*$/.test(t.slice(a,b)))return {a,b,raw:t.slice(a,b),label:'所选文字'}
 let left=a===0?0:t.lastIndexOf('\n',a-1)+1,right=t.indexOf('\n',a)
 if(right===-1)right=t.length
 let raw=t.slice(left,right)
 let n=t.slice(0,left).split('\n').filter(x=>x.trim()).length+1
 if(raw.length>420){
  left=Math.max(left,Math.min(right-420,a-260));right=Math.min(right,left+420)
  raw=t.slice(left,right)
 }
 return {a:left,b:right,raw,label:`第 ${n} 段`}
}
function paint(){
 let s=segment(),t=body.value,b=$('back')
 const diff=tab==='auto'&&auto&&ctx&&ctx.raw===s.raw?items.find(it=>it.difference)?.difference?.draft:null
 const fmt=(str,hot=false)=>{
  let text=esc(str).replace(/\[\d+\]/g,v=>`<span class="ref">${v}</span>`)
  if(hot&&diff)text=text.replace(esc(diff),`<span class="hot">${esc(diff)}</span>`)
  return text
 }
 b.innerHTML=fmt(t.slice(0,s.a))+'<span id="activeText">'+fmt(t.slice(s.a,s.b),true)+'</span>'+fmt(t.slice(s.b))+(t.endsWith('\n')?'\u200b':'')
 if(!focusMode()&&t.trim()&&s.raw.trim()&&auto&&tab==="auto"){
  const pos=$('activeText').getBoundingClientRect()
  const bar=document.createElement('i');bar.className="speck"
  bar.style.top=(pos.top-b.getBoundingClientRect().top-2)+'px';bar.style.height=(pos.height+4)+'px'
  b.appendChild(bar)
 }
 $('linkStatus').innerHTML=ic('link')+(focusMode()?'返回原文关联':tab==='search'?'手动检索中':tab==='refs'?'查看关联原文':auto?(s.raw.trim()?'正在关联'+(s.label.startsWith('第')?' · ':'')+s.label:'写下内容后自动关联'):'自动关联已暂停')
}
function sizeBox(el){
 const page=$('page'),top=page.scrollTop
 el.style.height='1px';el.style.height=el.scrollHeight+'px'
 page.scrollTop=top
}
function stats(){
 let list=hits()
 $('count').textContent=body.value.replace(/\s|\[\d+\]/g,'').length.toLocaleString()+' 字'
 $('citeCount').textContent=list.length+' 条引用'
 $('refTab').querySelector('span').textContent=list.length
 $('welcome').hidden=!!body.value
 if(!body.value)$('welcome').innerHTML=enabled().length?`已启用 ${enabled().length} 份参考资料。输入一段话，助手会查找相关原文。<br>${btn('search',ic('search')+'从资料里找一句话')}`:`先把手头的文件或笔记放进资料库。写作时，拾页会在这里帮你找到相关原文。<br>${btn('import',ic('plus')+'导入第一份资料')}`
}
function resize(){if(!d)return;sizeBox(title);sizeBox(body);paint()}
function load(state){
 S=state;d=S.draft;dirty=false;lastError=null;ctx=null;items=[]
 contextRequest++;scope=0;linkDown=false
 title.disabled=body.disabled=false
 $('literal').checked=false;$('scopeReset').hidden=true
 title.value=d.title;body.value=d.body;$('query').value=''
 $('cover').hidden=$('demo').hidden=!d.demo
 let pos=d.demo?body.value.indexOf('\n\n',body.value.indexOf('\n\n')+2):0
 body.setSelectionRange(pos<0?body.value.length:pos,pos<0?body.value.length:pos)
 $('page').scrollTop=0
 rail();stats();saved();resize();switchTab('auto',false);wordStyles.refreshLabel()
 document.title=(d.title||'未命名草稿')+' · 拾页'
 app.classList.remove('showRail','showDesk')
}
function panel(){app.classList.remove('focus','showRail');app.classList.toggle('showDesk',innerWidth<=840);focusIcon();resize()}
function switchTab(mode,reveal=true){
 tab=mode;clearTimeout(pending);seq++;items=[];ctx=null
 if(reveal)panel()
 $('searchBox').hidden=mode!=='search'
 $('autoTab').classList.toggle('current',mode==='auto')
 $('refTab').classList.toggle('current',mode==='refs')
 $('auto').classList.toggle('on',auto);$('auto').setAttribute('aria-pressed',auto)
 $('matches').scrollTop=0
 if(mode==='search')$('query').focus()
 else{scope=0;$('scopeReset').hidden=true}
 refresh(0)
}
function empty(icon,h,txt,controls=''){
 ctx=null;items=[];if(d)paint()
 $('matches').innerHTML=`<div class="empty">${ic(icon)}<h3>${esc(h)}</h3>${esc(txt)}<br>${controls}</div>`
}
function highlighted(text,phrase){
 const start=phrase?text.toLowerCase().indexOf(phrase.toLowerCase()):-1
 if(start<0)return esc(text)
 const before=Math.max(0,start-52),end=start+phrase.length
 return (before?'…':'')+esc(text.slice(before,start))+'<mark>'+esc(text.slice(start,end))+'</mark>'+esc(text.slice(end))
}
function card(x,i){
 let r=d.refs.find(a=>a.id===x.id&&a.docId===x.docId),used=r&&body.value.includes('['+r.number+']'),ref=tab==='refs'
 const show=tab==='auto',delta=x.difference
 let excerpt=tab==='search'?highlighted(x.text,manualQuery):esc(x.text)
 if(delta)excerpt=excerpt.replace(esc(delta.source),`<mark>${esc(delta.source)}</mark>`)
 const mismatch=delta?`<div class="diff"><div class="line">${ic('alert')}<strong>数值待核对</strong><span class="grow"></span>${btn('fix','采用原文','',`data-i="${i}" title="将草稿中的这一处数值替换为原文数值"`)}</div><div class="pair"><span>草稿 <b>${esc(delta.draft)}</b></span>${ic("arrow")}<span>原文 <b>${esc(delta.source)}</b></span></div></div>`:''
 const at=`data-i="${i}"`
 return `<div class="card">
 <div class="cardHead">${ref?`<b class="refNum">[${x.number}]</b>`:''}${btn('context',fileIcon(x.name)+`<span class="truncate">${esc(x.source?.title||x.name)}</span>`,'source',at+` title="${esc(x.source?.title||x.name)}"`)}<span class="loc">${esc(x.location)}</span>${show?btn('ignore',ic('x'),'icon',at+' title="本篇忽略这条推荐"'):''}</div>
 ${sourceOf(x)?'<div class="zoteroSource" title="'+esc(describe(x))+'">'+esc([sourceOf(x).authors,sourceOf(x).date,sourceOf(x).journal,sourceOf(x).doi].filter(Boolean).join(' · '))+'</div>':''}
 <p class="passage">${excerpt}</p>${mismatch}
 <div class="sourceLinks">${!scope&&tab!=='refs'?btn('scope','在本文中查找','source',at):''}
 ${citeURL(x)?btn('copyZotero','复制书目与原页链接','source',at):''}
 </div><div class="cardActions">${btn('context','查看原文'+ic('open'),'',at)}${ref?btn('locate','定位引用','',at):''}<span class="grow"></span>${btn('copy',ic('copy'),'icon',at+' title="复制原文"')}${btn('cite',ic('quote')+(used?'再引用':'引用'),'cite',at+' title="在光标处插入引用编号，保留原文摘录"')}</div>
 </div>`
}
function render(label){
 $('matches').innerHTML=`<div class="hint">${esc(label)}<span class="grow"></span>${tab==='auto'&&d.ignored.length?btn('restore','恢复已忽略'):""}</div>`+items.map(card).join('')
}
function refresh(delay=340){
 clearTimeout(pending);const id=++seq;paint()
 if(focusMode())return
 if(tab==='refs'){
  items=hits().sort((a,b)=>a.number-b.number)
  if(!items.length)return empty('quote','还没有引用','在关联原文中点击「引用」，来源就会出现在这里。',btn('auto','查看关联原文'))
  return render('在这里核对出处和原文摘录')
 }
 const manual=tab==='search',current=segment(),q=(manual?$('query').value:current.raw.replace(/\[\d+\]/g,'')).trim()
 const literal=manual&&$('literal').checked
 if(manual&&scope&&!enabled().some(x=>x.id===scope))return empty('books','该资料未启用','请换一篇文献，或恢复全部资料的检索。',btn('scopeReset','检索全部资料'))
 if(manual)manualQuery=q
 if(!manual&&!auto)return empty('spark','已暂停自动关联','仍然可以在资料中手动搜索。',btn('toggle','恢复自动关联'))
 if(!enabled().length)return empty('books',files().length?'没有启用的参考资料':'资料库正在等待本机资料','支持 PDF、Word、PPTX、Markdown 和纯文本。',btn(files().length?'library':'import',files().length?'选择资料':'导入资料'))
 if(!q||(!manual&&q.length<4))return empty(manual?'search':'edit',manual?'搜索已启用的资料':'等待写作内容',manual?'可以输入关键词，也可以描述你记得的大意。':'输入一段文字，或在正文中选中你要核对的句子。')
 if(!manual&&ctx?.raw===current.raw&&ctx.a===current.a&&items.length){paint();return}
 ctx=null;items=[]
 $('matches').innerHTML='<div class="hint">正在查找相关原文…</div>'
 pending=setTimeout(async()=>{
  try{
   const rows=await api("search",{query:q,manual,literal,docId:manual?scope:0,demo:d.demo,ignored:d.ignored,excluded:d.excluded})
   if(id!==seq)return
   ctx=current;items=rows;paint()
   if(!items.length)return empty('search','没有找到相关原文','试试选中更具体的一句话，或使用原文中的关键词。',!manual&&d.ignored.length?btn('restore','恢复已忽略'):btn(manual?'library':'search',manual?'查看资料库':'手动搜索'))
   render(manual?`${literal?'精确短语':'按相关性排序'} · ${items.length===20?'前 20':items.length} 条候选`:`根据${current.label}找到 ${items.length} 条原文`)
   $('matches').scrollTop=0
  }catch(e){if(id===seq)empty('alert','检索失败',e.message)}
 },delay)
}

function insertAt(a,b,str){
 if(body.value.length+str.length-(b-a)>250000)throw Error('超过正文长度上限。')
 body.focus({preventScroll:true});body.setSelectionRange(a,b)
 if(!document.execCommand('insertText',false,str)){
  body.setRangeText(str,a,b,'end');onInput()
 }
}
function externalText(text){
 return text.replace(/\[(\d+)\]/g,(v,i)=>d.refs.some(r=>String(r.number)===i)?'［'+i+'］':v)
}
body.addEventListener('paste',e=>{
 const raw=e.clipboardData?.getData('text/plain')
 if(!raw)return
 const text=externalText(raw)
 if(text!==raw){
  e.preventDefault()
  try{insertAt(body.selectionStart,body.selectionEnd,text);tell('为避免和本篇引用混淆，重复的外部编号已改用全角括号。',5000)}
  catch(e){tell(e.message)}
 }
})
function cite(x,quote=false){
 let r=d.refs.find(y=>y.id===x.id&&y.docId===x.docId)
 const fresh=!r
 if(!r){
  let n=Math.max(0,...d.refs.map(y=>y.number))+1
  while(body.value.includes('['+n+']')||(quote&&x.text.includes('['+n+']')))n++
  r={number:n,name:x.name,id:x.id,docId:x.docId,location:x.location,text:x.text,source:sourceOf(x)}
  if(d.refs.length>=1200||JSON.stringify([...d.refs,r]).length>1150000)throw Error('引用记录已达上限，请另建一篇草稿。')
 }
 const pos=body.selectionEnd
 const passage=quote?externalText(x.text):''
 const addition=(quote?'“'+passage+'”':'')+'['+r.number+']'
 if(body.value.length+addition.length>250000)throw Error('超过正文长度上限。')
 if(fresh)d.refs.push(r)
 insertAt(pos,pos,addition)
 stats();modified()
 tell(quote&&passage!==x.text?'外部引用改用全角括号，已引用中保留原句。':`已插入 [${r.number}]，可在「已引用」核对原文`)
 if(innerWidth<=840)app.classList.remove('showDesk')
}
function keepCursorVisible(){
 if(document.activeElement!==body||body.selectionEnd!==body.selectionStart||!body.value)return
 const it=document.createTreeWalker($('back'),NodeFilter.SHOW_TEXT),page=$('page')
 let remain=body.selectionEnd,node
 while((node=it.nextNode())){
  if(remain>node.length||remain===node.length&&node.data.endsWith('\n')){remain-=node.length;continue}
  const range=document.createRange()
  range.setStart(node,remain);range.collapse(true)
  const point=range.getBoundingClientRect(),view=page.getBoundingClientRect()
  if(point.height){
   if(point.bottom>view.bottom-15)page.scrollTop+=point.bottom-view.bottom+55
   else if(point.top<view.top+12)page.scrollTop-=view.top-point.top+40
  }
  break
 }
}
function onInput(){
 if(!d)return
 modified();stats();sizeBox(body)
 if(composing||tab==='search')paint()
 else refresh()
 keepCursorVisible()
}
function locate(a,b){
 app.classList.remove('showDesk');body.focus({preventScroll:true});body.setSelectionRange(a,b)
 refresh(0)
 const page=$('page'),spot=$('activeText').getBoundingClientRect()
 page.scrollTop+=spot.top-page.getBoundingClientRect().top-page.clientHeight*.36
}
function focusIcon(){
 const on=app.classList.contains('focus')
 $('focusBtn').innerHTML=ic(on?'min':'expand')
 $('focusBtn').title=(on?'退出':'进入')+'专注模式 · F8'
 $('focusBtn').setAttribute('aria-pressed',on)
 $('linkStatus').title='打开关联原文'
}
function openSearch(doc=null){
 const selected=body.value.slice(body.selectionStart,body.selectionEnd).trim()
 scope=doc?.docId||0
 const label=$('scopeReset')
 label.hidden=!scope
 if(scope){
  const name=sourceOf(doc)?.title||doc.name
  label.innerHTML='<span class="truncate">'+esc(name)+'</span>'+ic('x')
  label.title='取消限定 · '+name
 }
 if(selected&&(!scope||tab!=='search'))$('query').value=selected.slice(0,350)
 switchTab('search');$('query').select()
}
function library(){
 const group=S.docs.filter(x=>!x.demo)
 function row(x){const attrs=`data-id="${x.id}"`
  return `<div class="docrow">${btn("file",fileIcon(x.name)+`<span class="truncate">${esc(x.source?.title||x.name)}</span>`,'source',attrs)}<small>${x.count} 段</small>${d.demo?'':`<label><input type="checkbox" data-doc="${x.id}" ${d.excluded.includes(x.id)?'':'checked'}>本篇使用</label>`}${x.managed?'<small>Zotero</small>':btn("remove",ic('trash'),'icon danger',attrs+' title="移除这份资料"')}</div>`}
 show('资料库',`<p>${d.demo?'你的个人资料与示例分开保存。新建草稿后，即可使用这里的资料。':'勾选的资料参与本篇草稿的自动关联和手动搜索。'}</p><h3>个人资料 · ${group.length}</h3>${group.length?'<div class="libraryFind"><input type="search" aria-label="筛选资料" placeholder="按题目、作者、年份或 DOI 筛选" id="docFilter"><small id="docTotal"></small></div>':''}${group.length?group.map(row).join(''):'<p class="blurb">还没有个人资料，可以导入文件或粘贴笔记。</p>'}<p class="blurb">拾页只保留提取的文本与索引。你的原始文件始终留在原处。</p>`,btn('import',ic('upload')+'导入资料','outline')+btn(d.demo?'new':'close',d.demo?'新建草稿':'完成','solid'),true)
}
async function context(x){
 const owner=d.id,request=++contextRequest
 if(!S.docs.some(y=>y.id===x.docId)&&x.text){
  return show(x.name,'<p class="blurb">资料已移除，以下为引用时保留的原句 · '+esc(x.location)+'</p><div class="excerpt">'+esc(x.text)+'</div>',btn('close','返回写作','solid'))
 }
 const data=await api('detail',{id:x.docId})
 if(request!==contextRequest||owner!==d.id||modal.open&&importing)return
 preview=data.pieces.map(p=>({...p,source:data.source}))
 const active=preview.findIndex(y=>y.id===x.id)
 const citeHere=data.demo===d.demo
 function part(y,k){return `<div class="excerpt ${k===active?'match':''}"><div class="place">${esc(y.location)}${citeHere?btn('quoteText','插入原句和引用','',`data-i="${k}"`):''}</div>${esc(y.text)}</div>`}
 show(data.name,`<p class="blurb">${data.demo?'虚构示例 · 只展示演示摘录':'提取的文字 · 版式可能与原文不同'} · ${preview.length} 段</p>`+preview.map(part).join(''),btn('close','返回写作','outline')+(active>=0&&citeHere?btn('citePreview','引用选中段落','solid',`data-i="${active}"`):''),true)
 if(active>=0)modal.querySelector('.match')?.scrollIntoView({block:'center'})
}
modal.addEventListener('input',event=>{
 if(event.target.id!=='docFilter')return
 const terms=event.target.value.toLowerCase().trim().split(/\s+/)
 const docs=new Map(S.docs.map(x=>[x.id,x]))
 let shown=0
 for(const row of modal.querySelectorAll('.docrow')){
  const doc=docs.get(Number(row.querySelector('[data-id]').dataset.id))
  const text=doc?(doc.name+' '+describe(doc)).toLowerCase():''
  row.hidden=!terms.every(term=>text.includes(term))
  if(!row.hidden)shown++
 }
 $('docTotal').textContent=shown?'匹配 '+shown+' 篇':'无匹配'
})
function importer(){
 show("导入资料",`<button class="drop" data-act="browse">${ic('upload')}<b>选择文件或拖到这里</b><small>PDF · DOCX · PPTX · TXT · Markdown</small><small>支持多选，每份文件最大 192 MB</small></button><p class="blurb">${d.demo?'导入成功后将新建个人草稿，示例会保留。':''}资料只在本机处理。扫描件需先识别文字。</p>`,btn('paste',ic('edit')+'粘贴文字','outline')+btn('browse','选择文件','solid'))
}
async function upload(list,remember=null){
 if(importing||!list.length)return
 await flush();importing=true
 const errors=[],ok=[]
 show("正在本机建立索引",'<div id="fname"></div><div class="progress"><b id="percentage"></b></div><div id="hint" class="blurb"></div>')
 try{
 for(let file of list){
  $('fname').textContent=`${ok.length+errors.length+1} / ${list.length}　${file.name}`
  $('hint').textContent='正在提取文字…';$('percentage').style.width='2%'
  try{
   if(file.size>192*1024*1024)throw Error("单份文件不能超过 192 MB。")
   const {job}=await api('import',file,file.name)
   while(true){
    let info=await api('progress',{job})
    if(info.done){if(info.error)throw Error(info.error);ok.push(info.document);break}
    if(info.total){
     $('hint').textContent=`已处理 ${info.current} / ${info.total} 个片段`
     $('percentage').style.width=(3+95*info.current/info.total)+'%'
    }
    await new Promise(r=>setTimeout(r,280))
   }
  }catch(e){errors.push(file.name+' · '+e.message)}
 }
 if(ok.length){
  if(d.demo)load(await api('new'))
  else{S.docs=(await api('state',{id:d.id})).docs;rail();stats();switchTab('auto',false)}
 }
 }finally{importing=false;closeModal()}
 if(errors.length&&remember){
  await doAction('paste',{dataset:{}})
  $('noteTitle').value=remember.name;$('note').value=remember.text
  tell(errors[0]);return
 }
 if(errors.length)show(`已导入 ${ok.length} 份资料`,errors.map(m=>`<p>${esc(m)}</p>`).join(''),btn('close','完成','solid'))
 else tell(`已导入 ${ok.length} 份资料，收录 ${ok.reduce((s,x)=>s+x.count,0)} 个片段`)
}
function help(){
 show('关于拾页',`<h3>在写作中找回原文</h3><p>导入文件或粘贴笔记后，在正文里写作。光标移到哪一段，就查哪一段。选中文字可以缩小查询范围。按 Ctrl + K 搜索选中文字。勾选「精确短语」只看连续匹配的原文，也可在候选下方选择「在本文中查找」。按 F8 切换专注写作，按 Ctrl + S 立即保存。</p>
 <h3>引用与核对</h3><p>「引用」在光标或选区末尾插入 [序号]。「查看原文」可以插入原句和编号。删掉正文中的编号即可从导出列表移除对应来源。请为引用保留方括号加数字的写法。</p>
 <p>自动关联最多展示 3 条候选。数值核对仅比较相关片段中相同或等价单位的数字，每个单位只出现一次时才提示。请确认主体、日期和统计口径。提示可能误报或遗漏。</p>
 <h3>参考文献格式</h3><p>点草稿标题下方的期刊名，或在「导出」中选择「参考文献格式」。搜索期刊、预览示例后，点「应用到本稿」。每篇草稿分别保存格式。写作时正文保留编号，原文摘录可在「已引用」中核对。</p>
 <h3>导出与管理草稿</h3><p>点右上角「导出 → 导出 Word」，按本稿格式生成文内引用和文末参考文献。Markdown 仍保留编号和摘录。要删除草稿，点草稿旁的垃圾桶，或点标题下方的「…」，核对标题后再确认。资料库中的原文会保留。</p>
 <h3>本地数据与隐私</h3><p>应用使用量化版 multilingual-e5-small 模型及词语匹配，无需密钥。只处理当前草稿和导入内容。示例为虚构资料，与个人资料隔离。</p>
 <p>草稿、引文、文本与向量未加密保存在 <code>%LOCALAPPDATA%\\Shiye</code>。移除资料会清除其索引，已有草稿仍保留引用快照。关闭所有页面约 4 分钟后服务退出，独立页面也可点击左下角电源按钮。</p><p class="blurb">拾页 1.0 · Windows x64 · 本机 CPU 推理</p>`,btn('close','知道了','solid'),true)
}
const wordStyles=(()=>{
 let catalog
 function styles(){
  if(!catalog)catalog=(async()=>{
   if(typeof References==='undefined')throw Error()
   const rows=await References.styles()
   if(!Array.isArray(rows)||!rows.length)throw Error()
   return rows
  })().catch(()=>{catalog=null;throw Error('无法加载本机参考文献格式，请重新打开拾页。')})
  return catalog
 }
 const lookup=(rows,id)=>id?rows.find(row=>row.id===id):rows[0]
 function label(text){
  $('styleName').textContent=$('exportStyle').textContent=text
  $('styleChip').title=$('exportStyle').parentElement.title='Word 参考文献格式 · '+text
 }
 async function refreshLabel(){
  const draft=d
  label(draft.style||'参考文献格式')
  try{
   const rows=await styles()
   if(draft===d)label(lookup(rows,draft.style)?.title||'格式不可用')
  }catch{if(draft===d)label('格式加载失败')}
 }
 async function choose(){
  const draft=d
  // The retained editor can outlive a Zotero style installation.
  catalog=null
  const rows=await styles()
  if(draft!==d||switching||modal.open)return
  const initial=lookup(rows,draft.style)
  show('参考文献格式',`<div class="styleGrid">
    <div><input type="search" id="styleSearch" aria-label="搜索期刊或格式" placeholder="搜索期刊或格式" autofocus>
    <div id="styleList" role="group" aria-label="本机格式"></div></div>
    <div id="stylePreview" aria-live="polite"></div>
   </div><p class="blurb">仅用于本稿的 Word 导出。写作时保留引用编号，「已引用」中可核对原文摘录。</p>`,
   btn('close','取消','outline')+'<button class="solid" id="styleApply" disabled>应用到本稿</button>',true)
  const search=$('styleSearch'),list=$('styleList'),preview=$('stylePreview'),apply=$('styleApply')
  const current=()=>modal.open&&list===$('styleList')&&draft===d
  let picked,serial=0
  async function select(row){
   const request=++serial
   picked=row;apply.disabled=true
   for(const b of list.querySelectorAll('[data-style]'))b.setAttribute('aria-pressed',String(b.dataset.style===row?.id))
   if(!row){preview.textContent='请选择一种可用格式。';return}
   preview.textContent='正在生成示例…'
   try{
    const result=await References.preview(row.id)
    if(!current()||request!==serial)return
    if(!result?.citation||!result.entry)throw Error()
    preview.innerHTML=`<strong>${esc(row.title)}</strong><small>文内引用示例</small><p>${esc(result.citation)}</p><small>文末参考文献示例</small><p>${esc(result.entry)}</p>`
    apply.disabled=false
   }catch{if(current()&&request===serial)preview.textContent='无法预览此格式。请重试或选择其他格式。'}
  }
  function filter(){
   const terms=search.value.toLowerCase().trim().split(/\s+/)
   const matches=rows.filter(row=>{
    const aliases={'molecular-plant':'分子植物',nature:'自然','china-national-standard-gb-t-7714-2015-numeric':'国标 中文 gbt gb/t'}
    const haystack=[row.title,row.id,aliases[row.id],row.format==='numeric'?'数字 编号':'作者 年份'].join(' ').toLowerCase()
    return terms.every(t=>haystack.includes(t))
   })
   list.innerHTML=matches.map(row=>`<button data-style="${esc(row.id)}" aria-pressed="${picked?.id===row.id}"><span>${esc(row.title)}</span>${ic('check')}</button>`).join('')||'<small>没有匹配的格式，请换个关键词。</small>'
   if(!matches.includes(picked))select(search.value.trim()?matches[0]:initial)
   list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'})
  }
  list.onclick=e=>{
   const option=e.target.closest('[data-style]')
   if(option)select(lookup(rows,option.dataset.style))
  }
  search.oninput=filter
  apply.onclick=()=>{
   if(!current()||!picked||apply.disabled)return
   if(d.style!==picked.id){d.style=picked.id;modified()}
   label(picked.title);closeModal()
  }
  filter()
  if(!initial)preview.textContent='本稿保存的格式已不可用，请重新选择。'
 }
 async function format(draft){
  const row=lookup(await styles(),draft.style)
  if(!row)throw Error('本稿的参考文献格式不可用，请重新选择后导出 Word。')
  draft.style=row.id
  try{
   draft.formatted=await References.format(row.id,draft.body,draft.refs)
   if(!draft.formatted&&draft.refs.some(ref=>draft.body.includes('['+ref.number+']')))throw Error('未生成引用。')
  }catch(e){throw Error('无法按「'+row.title+'」生成参考文献，未导出 Word。'+(e.message||'请核对引用后重试。'))}
 }
 return {refreshLabel,choose,format}
})()
async function download(format){
 // Capture visible text immediately, including edits waiting for autosave.
 const snapshot=title.value
 const draft={format,title:snapshot,body:body.value,refs:d.refs}
 if(format==='docx'){
  const button=$('exports').querySelector('[data-act=docx]')
  if(button.disabled)return
  button.disabled=true
  try{
   draft.style=d.style||''
   draft.refs=structuredClone(d.refs.map(x=>({...x,source:sourceOf(x)})))
   await wordStyles.format(draft)
   if(!isEmbedded)return await saveDownload(draft)
   const job=await api('word-ticket',draft)
   if(!/^[0-9a-f]{32}$/.test(job.ticket))throw Error('未生成 Word 文稿，请重试。')
   location.replace('#word='+job.ticket)
  }finally{button.disabled=false}
  return
 }
 if(isEmbedded){
  const md=await (await api('export',draft)).text()
  show('Markdown 文稿', '<p class="blurb">已包含引用和出处。可直接复制，或用拾页上方的「浏览器打开」下载文件。</p><textarea id="copyMD" aria-label="Markdown 文稿" readonly>'+esc(md)+'</textarea>',btn('close','完成','outline')+btn('copyMD','复制 Markdown','solid'),true)
  $('copyMD').select();return
 }
 return saveDownload(draft)
}
async function saveDownload(draft){
 const {title:snapshot,format}=draft
 const blob=await api('export',draft)
 let link=document.createElement('a')
 link.href=URL.createObjectURL(blob);link.download=(snapshot.trim().replace(/[\\/:*?"<>|\r\n]/g,'_').slice(0,80)||'未命名草稿')+'.'+format
 document.body.appendChild(link);link.click();link.remove()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
let issues=[]
async function audit(){
 if(!enabled().length)return tell("请先导入并启用参考资料。")
 const text=body.value,queries=[]
 for(const line of text.matchAll(/[^\n]+/g)){
  for(let start=0;start<line[0].length;start+=340){
   const raw=line[0].slice(start,start+360)
   if(/\d/.test(raw.replace(/\[\d+\]/g,'')))queries.push({raw,a:line.index+start,b:line.index+start+raw.length})
  }
 }
 if(!queries.length)return tell("正文中尚未发现可核对的数字。")
 issues=[];let count=0
 show("全文核对",'<p id="auditProgress">正在查找含数字的段落…</p>',btn('close','停止','outline'))
 let marker=$('auditProgress')
 for(const q of queries.slice(0,120)){
  if(!modal.open||marker!==$('auditProgress'))return
  marker.textContent=`正在核对 ${++count} / ${Math.min(120,queries.length)} 个片段…`
  let rows=await api('search',{query:q.raw.replace(/\[\d+\]/g,''),demo:d.demo,excluded:d.excluded,ignored:d.ignored})
  if(!modal.open||marker!==$('auditProgress'))return
  let diff=rows.find(r=>r.difference)
  if(diff)issues.push({...q,diff})
 }
 if(!modal.open||marker!==$('auditProgress'))return
 show('全文核对',`<h3>${issues.length?'有 '+issues.length+' 处数值值得对照':'未发现符合条件的数值差异'}</h3><p class="blurb">已检查 ${count} 个含数字的片段。${queries.length>120?'仅检查前 120 段。':''}按相同单位与语义匹配，每段展示首个差异，无法判断事实正误。</p>`+issues.map(({raw,diff:r},i)=>`<div class="excerpt"><b>${esc(r.difference.draft)} ↔ ${esc(r.difference.source)}</b><p>${esc(raw)}</p><p class="blurb">${esc(r.name)} · ${esc(r.location)}<br>${esc(r.text)}</p>${btn('jump','回到这段核对','outline',`data-i="${i}"`)}</div>`).join(''),btn('close','返回写作','solid'),true)
}

async function confirmDraftDelete(id){
 if(switching||importing||modal.open)return
 const active=id===d.id, target=active?d:S.drafts.find(x=>x.id===id)
 if(!target||target.demo)return
 // Finish the local writer before binding the confirmation to an exact revision.
 switching=true;app.inert=true
 try{
  await flush()
  if(!Number.isSafeInteger(target.rev))throw Error('无法核对草稿版本，请重新打开拾页。')
  const name=esc(target.title.trim()||'未命名草稿')
  const info=S.drafts.filter(x=>!x.demo).length===1?'这是最后一篇个人草稿。删除后将新建空白草稿。':''
  show(active?'删除当前草稿？':'删除草稿？',
   `<strong class="draftName">${name}</strong><p>将永久删除这篇草稿的正文和引用记录，无法撤销。其他草稿和资料库文件会保留。</p>${info?`<p class="blurb">${info}</p>`:''}`,
   btn('close','取消','outline','autofocus')+btn('drop',ic('trash')+'确认删除','solid red',`data-id="${id}" data-rev="${target.rev}" data-active="${d.id}"`))
 }finally{app.inert=false;switching=false}
}
async function deleteDraft(el){
 if(switching||importing||!modal.open||!modal.contains(el))return
 const id=Number(el.dataset.id),rev=Number(el.dataset.rev),active=Number(el.dataset.active)
 const target=id===d.id?d:S.drafts.find(x=>x.id===id)
 if(!target||target.demo||active!==d.id||target.rev!==rev||dirty||inflight){
  closeModal();throw Error('草稿已变化，请核对后重新删除。')
 }
 switching=true;app.inert=true;el.disabled=true
 try{
  const next=await api('drop',{id,rev,active})
  closeModal()
  if(id===active)load(next)
  else{
   // Do not reset the editor's undo stack, selection or scroll position.
   S.drafts=next.drafts;renderDrafts()
  }
  tell('已删除草稿')
 }catch(e){
  closeModal()
  if(e.status===409){
   try{
    const state=await api('state',{id:active})
    S.drafts=state.drafts;renderDrafts()
   }catch{ /* Preserve the original conflict message and local edits. */ }
  }
  throw e
 }finally{app.inert=false;switching=false}
}

async function doAction(a,el){
 const i=Number(el.dataset.i),id=Number(el.dataset.id),x=items[i]
 switch(a){
  case 'close':return closeModal()
  case 'rail':
   app.classList.remove('focus','showDesk');app.classList.toggle(innerWidth<=1080?'showRail':'compact');focusIcon();return resize()
  case 'assistant':app.classList.remove('showRail','focus');app.classList.toggle('showDesk');focusIcon();return resize()
  case 'focus':
   app.classList.remove('showDesk','showRail');app.classList.toggle('focus')
   focusIcon();resize();refresh(0);body.focus({preventScroll:true});keepCursorVisible();return
  case 'save':await flush();return tell('已保存在本机')
  case 'saveCopy':return saveCopy()
  case 'help':return help()
  case 'new':case 'draft':
   if(switching)return
   switching=true;app.inert=true
   try{await flush();let state=await api(a==='new'?'new':'state',{id});closeModal();load(state)}
   finally{app.inert=false;switching=false}
   if(a==='new')title.focus();return
  case 'draftMore':
   if(!d.demo)return confirmDraftDelete(d.id)
   return show('示例草稿','示例中所有资料均为虚构，便于练习核对和引用。',btn('close','取消','outline')+btn('new','新建个人草稿','solid'))
  case 'deleteDraft':return confirmDraftDelete(id)
  case 'drop':return deleteDraft(el)
  case 'undo':case 'redo':
   body.focus({preventScroll:true});document.execCommand(a);return
  case 'scope':return openSearch(x)
  case 'scopeReset':scope=0;$('scopeReset').hidden=true;$('query').focus();return refresh(0)
  case 'search':return openSearch()
  case 'refs':case 'auto':scope=0;$('scopeReset').hidden=true;return switchTab(a)
  case 'toggle':auto=!auto;return switchTab('auto')
  case 'ignore':
   d.ignored.push(x.id);modified();ctx=null;return refresh(0)
  case 'restore':
   d.ignored=[];modified();ctx=null;return refresh(0)
  case 'cite':return cite(x)
  case 'locate':
   let code='['+x.number+']',pos=body.value.indexOf(code,body.selectionEnd)
   if(pos<0)pos=body.value.indexOf(code)
   if(pos>=0)locate(pos,pos+code.length);return
  case 'fix':{
   let diff=x.difference,at=ctx?.raw.indexOf(diff.draft)
   if(!ctx||at<0||body.value.slice(ctx.a,ctx.b)!==ctx.raw)throw Error("正文已改变，请重新选择要核对的内容。")
   let p=ctx.a+at
   if(/[\d.,−-]$/.test(body.value.slice(Math.max(p-1,0),p)))throw Error('这段文字可能截断了数值，请选中完整句子后核对。')
   insertAt(p,p+diff.draft.length,diff.source);app.classList.remove('showDesk')
   tell('已采用原文数值，可按 Ctrl + Z 撤销');return
  }
  case 'export':$('exports').hidden=!$('exports').hidden;return
  case 'styles':return wordStyles.choose()
  case 'docx':case 'md':return download(a)
  case 'copyZotero':{
   let text=[describe(x),x.location,citeURL(x)].filter(Boolean).join('　')
   try{await navigator.clipboard.writeText(text);tell('已复制书目与原页链接')}
   catch{show('书目与原页链接','<textarea id="copySource" readonly>'+esc(text)+'</textarea>',btn('close','完成','solid'));$('copySource').select()}
   return
  }
  case 'copyMD':case 'copy':case 'copyDraft':{
   const text=a==='copyMD'?$('copyMD').value:a==='copy'?x.text:body.value
   try{await navigator.clipboard.writeText(text);closeModal();tell('已复制到剪贴板')}
   catch{
    if(a==='copyMD'){$('copyMD').select();tell('已选中，请按 Ctrl + C 复制。');return}
    show('按 Ctrl + C 复制','<textarea id="copyFallback" readonly>'+esc(text)+'</textarea>',btn('close','完成','solid'))
    $('copyFallback').select()
   }
   return
  }
  case 'file':return context({docId:id})
  case 'context':return context(x)
  case 'quoteText':case 'citePreview':
   closeModal();return cite(preview[i],a==='quoteText')
  case 'library':return library()
  case 'remove':return show('从资料库移除？',`<p>${esc(S.docs.find(doc=>doc.id===id)?.name)}</p><p class="blurb">这会清除该资料的文本和索引，所有草稿将不再检索它。磁盘上的原文件与草稿中的已有引文会保留。</p>`,btn('library','取消','outline')+btn('confirmRemove','移除资料','solid red',`data-id="${id}"`))
  case 'confirmRemove':
   await api('remove',{id});S.docs=S.docs.filter(y=>y.id!==id);rail();stats();ctx=null;refresh(0);return library()
  case 'import':return importer()
  case 'browse':$('picker').click();return
  case 'paste':
   show('粘贴资料',`<input id="noteTitle" maxlength="180" placeholder="笔记名称（选填）" aria-label="笔记名称"><textarea id="note" placeholder="粘贴原文，按换行分段" maxlength="1000000" aria-label="笔记内容"></textarea>`,btn('import','返回','outline')+btn('submitNote','保存到资料库','solid'));$('noteTitle').focus();return
  case 'submitNote':{
   let name=($('noteTitle').value.trim().replace(/[\\/:*?<>|]/g,'_')||'未命名笔记').replace(/\.txt$/i,'')+'.txt'
   if(!$('note').value.trim())throw Error('请输入笔记内容。')
   return upload([new File([$('note').value],name,{type:'text/plain'})],{name:$('noteTitle').value,text:$('note').value})
  }
  case 'audit':return audit()
  case 'jump':{let q=issues[i];closeModal();auto=true;switchTab('auto');return locate(q.a,q.b)}
  case 'quit':return show('退出拾页？','当前草稿会先保存到本机。退出后，其他拾页窗口也将断开连接。',btn('close','取消','outline')+btn('exit','保存并退出','solid'))
  case 'exit':
   await flush();await api('exit');exiting=true;closeModal();app.innerHTML='<div class="empty" style="margin:auto">'+ic('circle')+'<h3>已保存并退出</h3>可以关闭页面了。再次使用时，请双击拾页应用。</div>';return
 }
}
document.addEventListener('click',event=>{
 const el=event.target.closest('[data-act]'),act=el?.dataset.act
 if(act!=='export')$('exports').hidden=true
 if(event.target===$("shade"))app.classList.remove('showRail','showDesk')
 if(!act||!d||switching||exiting)return
 doAction(act,el).catch(e=>tell(e.message,5200))
})
modal.addEventListener("cancel",e=>{if(importing||switching)e.preventDefault()})
modal.addEventListener("change",e=>{
 if(!e.target.dataset.doc)return
 const id=Number(e.target.dataset.doc)
 d.excluded=d.excluded.filter(x=>x!==id);if(!e.target.checked)d.excluded.push(id)
 ctx=null;modified();rail();stats();refresh(0)
})
body.addEventListener('input',onInput)
body.addEventListener('compositionstart',()=>composing=true)
body.addEventListener('compositionend',()=>{composing=false;onInput()})
body.addEventListener('click',()=>{if(!composing&&tab==='auto')refresh(100)})
body.addEventListener('keyup',e=>{if(!composing&&tab==='auto'&&/Arrow|Home|End|Page/.test(e.key))refresh(130)})
body.addEventListener('select',()=>{if(d&&!composing&&tab==='auto')refresh(120)})
title.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();body.focus();body.setSelectionRange(0,0);refresh(0)}})
title.addEventListener('input',()=>{
 modified();sizeBox(title)
 const row=S.drafts.find(y=>y.id===d.id)
 if(row)row.title=title.value
 renderDrafts();document.title=(title.value||'未命名草稿')+' · 拾页'
})
$('query').addEventListener('input',e=>{if(!e.isComposing)refresh(220)})
$('query').addEventListener('compositionend',()=>refresh(220))
$('literal').addEventListener('change',()=>refresh(0))
$('query').addEventListener("keydown",e=>{if(e.key==='Enter')refresh(0)})
$('picker').addEventListener("change",e=>{
 const list=Array.from(e.target.files);e.target.value=""
 upload(list).catch(e=>tell(e.message))
})
window.addEventListener('dragover',e=>{
 if(e.dataTransfer.types.includes('Files')){e.preventDefault();if(!importing&&!modal.open)$("drag").hidden=false}
})
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drag').hidden=true})
window.addEventListener('drop',e=>{
 if(!e.dataTransfer.types.includes('Files'))return
 e.preventDefault();$('drag').hidden=true
 if(!importing&&!switching&&d&&(!modal.open||modal.querySelector('.drop')))upload(Array.from(e.dataTransfer.files)).catch(e=>tell(e.message))
})
window.addEventListener('keydown',e=>{
 if(modal.open||!d||exiting||switching)return
 if((e.ctrlKey||e.metaKey)&&!e.isComposing){
  if(e.key.toLowerCase()==='k'){e.preventDefault();openSearch()}
  if(e.key.toLowerCase()==='s'){e.preventDefault();flush().then(()=>tell('已保存在本机')).catch(err=>tell(err.message))}
 }
 if(e.key==='F8'&&!e.isComposing){e.preventDefault();doAction('focus',$('focusBtn'));return}
 if(e.key==='Escape'){
  const wasFocus=focusMode()
  $('exports').hidden=true
  app.classList.remove('focus','showDesk','showRail');focusIcon();resize()
  if(tab==='search'){scope=0;$('scopeReset').hidden=true;switchTab('auto',false)}
  else if(wasFocus)refresh(0)
  body.focus({preventScroll:true})
 }
})
window.addEventListener('resize',()=>{
 if(innerWidth>840)app.classList.remove('showDesk')
 if(innerWidth>1080)app.classList.remove('showRail')
 resize()
})
window.addEventListener('beforeunload',e=>{
 if(!exiting&&(dirty||inflight||importing||switching)){e.preventDefault();e.returnValue=true}
})
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&dirty)flush().catch(()=>{})
})
async function syncDocuments(){
 if(exiting||!S||importing||switching)return
 try{
  const {revision}=await api('ping')
  if(linkDown&&!lastError&&!dirty&&!inflight){saved();linkDown=false}
  if(!revision||revision===S.revision)return
  const state=S,next=await api('documents')
  if(state!==S||importing||switching||exiting)return
  S.docs=next.docs;S.revision=next.revision
  rail();stats()
  if(!modal.open&&!composing&&!items.length){ctx=null;refresh(100)}
 }catch{linkDown=true;if(!lastError&&!dirty&&!inflight)saved('连接断开',true)}
}
setInterval(syncDocuments,12000)
focusIcon();api('state').then(load).catch(e=>{empty('alert','无法加载',e.message);tell(e.message,5000)})
