/* One companion per native PDF browser. The browser never moves or reloads. */
var ReaderPane=(()=>{
 'use strict';
 const ns='http://www.w3.org/1999/xhtml';
 const panes=new Map();
 let observer,scheduled,clock,running=false;
 const clean=s=>s.replace(/<[^>]*>/g,'').replace(/&(?:#(x[\da-f]+|\d+)|amp|gt|lt|nbsp|quot|apos);/gi,(m,c)=>{
  if(!c)return {'&amp;':'&','&lt;':'<','&gt;':'>','&nbsp;':' ','&quot;':'"','&apos;':"'"}[m.toLowerCase()]||m;
  const n=Number(c[0].toLowerCase()==='x'?'0'+c:c);
  return n>0&&n<=0x10ffff?String.fromCodePoint(n):m;
 }).replace(/\s+/g,' ').trim();
 // Discard markup, including all event handlers and external resources. Only
 // matching attachment links become buttons with validated numeric page indices.
 function blocks(html,attachment){
  const out=[];
  for(const line of html.replace(/<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>/gi,'')
      .replace(/<\/(?:h[1-6]|p|li|div|blockquote|tr)>|<br\s*\/?>/gi,'\n').split('\n')){
   const text=clean(line);
   if(!text||/^叶脉解读\s/.test(text))continue;
   const match=line.match(/<a\b[^>]*?\bhref=["']zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/([A-Z0-9]{8})\?page=(\d+)(?:&[^"']*)?["']/i);
   const page=match&&match[1]===attachment.key&&/^(?:PDF\s*第|第|打开原文)/i.test(text)?Number(match[2]):0;
   if(/^打开原文\s*PDF/.test(text))continue;
   out.push({text,page,heading:/<h[1-6]\b/i.test(line)});
  }
  return out;
 }
 // Existing notes use either a Word-style list, a full-width space, or
 // a colon. Split only an explicit label at the start of a block.
 const labels=new Map([['为什么做','why'],['怎么做','how'],['结果解读','result'],['结果','result'],['结论','conclusion']]);
 function explanation(text){
  const match=text?.match(/^(?:[-*•·]\s+)?(?:\*\*)?(为什么做|怎么做|结果解读|结果|结论)(?:\*\*)?(?:\s*[:：]\s*|\s+)(?:\*\*)?(.+)$/);
  if(match)return {title:match[1],kind:labels.get(match[1]),body:match[2]};
 }
 function findNote(parent,attachment){
  if(!parent||parent.deleted)return null;
  const notes=[];
  for(const id of parent.getNotes()){
   const n=Zotero.Items.get(id);
   if(!n||n.deleted||n.parentID!==parent.id)continue;
   const title=n.getNoteTitle()||'',html=n.getNote();
   if(!/解读|导读|选读|每日一篇/.test(title)&&!html.includes('叶脉解读 '))continue;
   const score=(html.includes('/items/'+attachment.key+'?page=')?8:0)+
    (/核心发现|图表深度解析/.test(html)?4:0)+(/深度解读|文献解读/.test(title)?2:0);
   notes.push({id,title,html,score,date:n.dateModified});
  }
  return notes.sort((a,b)=>b.score-a.score||b.date.localeCompare(a.date))[0];
 }
 // Local-only gallery papers can have captions but no editable Zotero note.
 // Render indexed text in memory, never convert it into a note on open.
 function galleryBlocks(p){
  const data=[{heading:true,text:clean(p.title||p.en)}];
  if(p.summary)data.push({heading:true,text:'核心摘要'},{text:clean(p.summary)});
  for(const f of p.figures||[]){
   if(!f.caption&&!f.text)continue;
   data.push({heading:true,text:clean(f.label||f.caption)});
   const page=Number(f.page);
   if(Number.isSafeInteger(page)&&page>0)data.push({text:'PDF 第 '+page+' 页',page});
   data.push({text:clean(f.text||f.caption)});
   for(const panel of f.panels||[]){
    if(panel.label)data.push({heading:true,text:clean(panel.label)});
    for(const [label,key] of [['为什么做','why'],['怎么做','how'],['结果','result'],['结论','conclusion']]){
     if(panel[key])data.push({text:label+'：'+clean(panel[key])});
    }
   }
  }
  return data;
 }
 function mount(reader){
  const b=reader?._iframe;
  if(!running||!b?.isConnected||reader.type!=='pdf'||!reader.itemID)return;
  if(panes.has(b))return panes.get(b);
  const host=b.parentElement,d=b.ownerDocument,w=d.defaultView;
  const frame=d.createElementNS(ns,'iframe'),bar=d.createElementNS(ns,'div');
  frame.className='jr-reader-pane';frame.title='叶脉 · 深度解读';
  frame.style.cssText='display:block;flex:none;align-self:stretch;min-width:0;min-height:0;height:auto;border:0;margin:0;';
  bar.setAttribute('role','separator');bar.setAttribute('aria-orientation','vertical');
  bar.setAttribute('aria-label','调整深度解读宽度');bar.title='拖动调宽，双击恢复默认宽度';bar.tabIndex=0;
  bar.style.cssText='align-self:stretch;flex:0 0 6px;min-width:6px;touch-action:none;cursor:col-resize;background:var(--material-sidepane,rgba(127,138,133,.15));border-inline:1px solid #78978138;box-sizing:border-box';
  const left=frame.cloneNode(false),leftBar=bar.cloneNode(false);
  left.className='jr-reader-translation';left.title='叶脉 · 对照翻译';
  leftBar.className='jr-reader-left-split';bar.className='jr-reader-right-split';
  leftBar.setAttribute('aria-label','调整对照翻译宽度');
  left.style.display=leftBar.style.display='none';
  const restore=[];
  function style(el,key,val){
   const old=el.style.getPropertyValue(key),priority=el.style.getPropertyPriority(key);
   el.style.setProperty(key,val);
   restore.push(()=>old?el.style.setProperty(key,old,priority):el.style.removeProperty(key));
  }
  style(host,'flex-direction','row');style(host,'min-width','0');
  style(b,'flex','1 1 0%');style(b,'min-width','0');style(b,'min-height','0');
  let doc,leftDoc,unbindTheme,disposed=false,readyTimer,pending,translated=false,folded=false,drag=null;
  let dirty=true,activePage=-1,lastNote,lastParent,anchor,targets=[],links=[],reading=0;
  const $=id=>doc.getElementById(id)||leftDoc.getElementById(id);
  const make=(tag,text='',cls='',owner=doc)=>{
   const el=owner.createElementNS(ns,tag);
   if(text)el.textContent=text;
   if(cls)el.className=cls;
   return el;
  };
  const connected=()=>!disposed&&!w.closed&&b.isConnected&&frame.isConnected&&left.isConnected&&b.parentElement===host;
  const visible=()=>connected()&&(!reader.tabID||!w.Zotero_Tabs||w.Zotero_Tabs.selectedID===reader.tabID)&&
   !(w===JunAddon.win&&JunAddon.visible);
  const attachment=()=>Zotero.Items.get(reader.itemID);
  // Keep Zotero's native browser in place so selection, zoom and annotations survive layout changes.
  const pref=side=>side==='left'?'reader.translationWidth':translated?'reader.analysisWidth':'reader.noteWidth';
  function width(side,value){
   const size=host.clientWidth||w.innerWidth||1100;
   const desired=(key,defaultWidth)=>{
    const val=key===side?value:Number(JR.readPref(pref(key),''));
    return Number.isFinite(val)&&val>0?Math.round(val):Math.round(defaultWidth);
   };
   const min=translated?Math.min(275,Math.floor(size*.215)):Math.min(304,Math.floor(size*.49));
   const center=translated?Math.min(size*.52,Math.max(780,size*.40)):Math.min(size*.60,780);
   const room=Math.floor(size-center)-(translated?6:0)-(folded?0:6);
   const standard=Math.min(620,size*.24);
   let l=translated?Math.max(min,desired('left',standard)):0;
   let r=folded?32:Math.max(min,desired('right',translated?standard:Math.min(550,Math.max(360,size*.275))));
   if(translated&&!folded&&side){
    if(side==='left')r=frame.clientWidth;
    else l=left.clientWidth;
   }
   // Keep the opposite pane fixed during a drag. On window resize shrink both proportionally.
   if(l+r>room){
    if(!translated||side==='right')r=folded?32:Math.max(min,room-l);
    else if(folded||side==='left')l=Math.max(min,room-r);
    else{
     l=Math.max(min,Math.min(room-min,Math.round(room*l/(l+r))));
     r=Math.max(min,room-l);
    }
   }
   function fit(el,handle,px,max){
    if(el.style.width!==px+'px')el.style.width=px+'px';
    handle.setAttribute('aria-valuenow',String(px));
    handle.setAttribute('aria-valuemin',String(min));
    handle.setAttribute('aria-valuemax',String(Math.max(min,max)));
   }
   fit(frame,bar,r,room-l);
   fit(left,leftBar,l,room-r);
  }
  function resizer(side,el,handle){
   const sign=side==='left'?1:-1;
   const enabled=()=>side==='left'?translated:!folded;
   const save=()=>{
    JR.configure(pref(side),String(el.clientWidth));
    if(translated&&!folded){
     const other=side==='left'?'right':'left';
     JR.configure(pref(other),String((side==='left'?frame:left).clientWidth));
    }
   };
   handle.addEventListener('pointerdown',e=>{
    if(drag||!enabled()||e.button!==0)return;
    e.preventDefault();handle.setPointerCapture(e.pointerId);
    drag={side,x:e.clientX,start:el.clientWidth};
   });
   handle.addEventListener('pointermove',e=>{
    if(drag?.side===side)width(side,Math.max(1,drag.start+sign*(e.clientX-drag.x)));
   });
   handle.addEventListener('lostpointercapture',()=>{
    if(drag?.side!==side)return;
    drag=null;if(!disposed&&enabled())save();
   });
   handle.addEventListener('dblclick',()=>{JR.configure(pref(side),'');width()});
   handle.addEventListener('keydown',e=>{
    if(enabled()&&['ArrowLeft','ArrowRight'].includes(e.key)){
     e.preventDefault();width(side,el.clientWidth+sign*(e.key==='ArrowRight'?20:-20));save();
    }
   });
  }
  resizer('left',left,leftBar);resizer('right',frame,bar);
  const resize=new w.ResizeObserver(()=>{if(connected()&&!drag&&host.clientWidth)width()});
  function fold(value){
   folded=value;
   $('expand').hidden=!value;$('panes').hidden=value;
   bar.style.display=value?'none':'block';
   width();if(!value)tick();
  }
  function notice(message=''){
   $('notice').textContent=message;$('notice').hidden=!message;
  }
  function jumpTo(el){
   const article=$('article');
   article.scrollTop+=el.getBoundingClientRect().top-article.getBoundingClientRect().top-12;
  }
  function highlight(){
   anchor=null;
   for(const link of links){
    const match=link.page===activePage+1;
    link.button.classList.toggle('here',match);
    if(match&&!anchor)anchor=link.heading||link.button;
   }
   $('jump').hidden=!anchor;
  }
  function refresh(){
   const att=attachment(),parent=att?.parentItem,n=att&&!att.deleted?findNote(parent,att):null;
   const paper=!n&&JR.gallerySource(att);
   const local=paper&&(paper.summary||paper.figures?.some(f=>f.caption||f.text));
   const article=$('article'),chapters=$('chapters');
   dirty=false;
   if(n&&n.id===lastNote?.id&&n.html===lastNote.html&&parent.id===lastParent)return;
   const previous=(n&&lastNote?.id===n.id||local&&!lastNote)?article.scrollTop:0;
   lastNote=n;lastParent=parent?.id;
   targets=[];links=[];anchor=null;
   article.replaceChildren();chapters.replaceChildren();notice();
   $('tools').hidden=!n&&!local;
   $('edit').hidden=!n;
   const fallback=clean(parent?.getField('title')||att?.getField('title')||'PDF 原文');
   if(!n&&!local){
    const box=make('div','','empty');
    let status='';
    if(parent?.libraryID===JR.user())try{status=Intake.state().rows.find(r=>r.key===parent.key)?.status}catch{}
    article.append(make('h1',fallback));
    box.append(make('h3',parent?'暂未关联解读':'独立 PDF 附件'),make('p',!parent?
     '将 PDF 归入文献条目后，这里会显示对应的解读笔记。现在可以直接使用对照翻译。':
     status||'条目下有解读笔记时，会自动显示在这里。你也可以先使用对照翻译。'));
    if(parent?.libraryID===JR.user()){
     const queue=make('button','查看入库进度','page-action');
     queue.onclick=()=>JunAddon.launch('queue');box.append(queue);
    }
    article.append(box);
    return;
   }
   if(local)notice('来自叶脉图库 · 本地摘要与图注');
   const data=local?galleryBlocks(paper):blocks(n.html,att),title=(data[0]?.heading?data.shift().text:n?.title||fallback)
    .replace(/^(?:文献解读|每日一篇|AI\s*深度解读|本地解读|每日选读|论文解读|深度解读)\s*[·|｜]\s*/,'')||fallback;
   const top=make('h1',title);top.title=fallback;article.append(top);
   const add=(el,label)=>{
    const option=make('option',label);option.value=String(targets.length);chapters.append(option);targets.push(el);
   };
   add(top,'解读目录');
   const core=/^(?:核心发现|核心结论|核心摘要|核心要点|主要发现|一句话总结|解读摘要)$/;
   const intro=data.findIndex(r=>core.test(r.text));
   let group=article,heading,details,points;
   for(const [i,{text,page,heading:isHeading}] of data.entries()){
    if(text===title||text===n?.title)continue;
    if(i<intro&&!page){
     if(!details){details=make('details');details.append(make('summary','文献信息与解读范围'));article.append(details)}
     details.append(make('p',text.replace(/^>\s*/,'')));continue;
    }
    const point=!page&&explanation(text);
    if(point){
     if(!points){points=make('dl','','points');group.append(points)}
     const row=make('div','','point');
     row.dataset.kind=point.kind;
     row.append(make('dt',point.title),make('dd',point.body));points.append(row);
     continue;
    }
    points=null;
    if(page){
     const button=make('button','↗  PDF 第 '+page+' 页','page-link');
     button.title='跳转到 PDF 第 '+page+' 页';
     button.onclick=()=>{notice();ReaderText.gotoPage(reader,page-1).catch(()=>{if(connected())notice('这份附件没有对应页码。')})};
     links.push({button,page,heading});
     if(heading?.classList.contains('figure-title')&&group.lastElementChild===heading){
      const bar=make('div','','figure-row');
      group.append(bar);bar.append(heading,button);
     }else group.append(button);
    }else if(isHeading||core.test(text)){
     const major=core.test(text)||/^\d+[.、．]\s*/.test(text);
     group=article;
     if(core.test(text)){group=make('div','','core');article.append(group)}
     const figure=/^(?:(?:extended data |supplementary )?(?:figure|fig\.?|table|图|表|补充图|扩展数据图))\s*[sS]?\d/i.test(text);
     const panel=!major&&!figure&&!!explanation(data[i+1]?.text);
     heading=make(major?'h2':'h3',text,figure?'figure-title':panel?'panel-title':'');
     if(panel&&/^[A-Za-z]$/.test(text))heading.classList.add('letter');
     group.append(heading);
     if(!/^[A-Za-z]$/.test(text))add(heading,text.slice(0,64));
    }else{
     group.append(make('p',text.replace(/^[-*]\s+/,'• ')));
    }
   }
   article.scrollTop=previous;
   highlight();
  }

  // Only a deliberate action may reach translate(). Merely navigating pages
  // reads the local text layer and saved paragraphs, including partial caches.
  let mode=null,debounce;
  function valid(m){
   if(!connected()||mode!==m||!translated)return false;
   if(!m.selection&&ReaderText.current(reader)!==m.page){mode=null;return false}
   return true;
  }
  function update(m,info=''){
   if(!valid(m))return;
   let count=0;
   for(const row of m.rows){
    if(row.value)count++;
    if(row.zh.textContent!==row.value)row.zh.textContent=row.value;
    row.zh.hidden=!row.value;row.box.classList.toggle('done',!!row.value);
    row.button.hidden=!!row.value||m.selection||m.rows.length===1;
    row.button.disabled=m.busy;
   }
   const all=count&&count===m.rows.length;
   $('translate-all').disabled=!!(m.busy||!m.rows.length||all);
   $('translate-all').textContent=all?'已翻译':m.selection?'翻译选段':count&&!m.busy?'翻译剩余段落':'翻译本页';
   $('language').hidden=!count;
   const progress=count?'已译 '+count+' / '+m.rows.length+' 段':'';
   const fee=m.charged&&m.micro!=null?' · 本次约 $'+(m.micro/1000000).toFixed(6).replace(/0{1,2}$/,''):'';
   const status=info?[progress,info].filter(Boolean).join(' · '):all?
    (m.charged?'翻译完成 · '+count+' 段':'已显示 '+count+' 段本机译文'):
    progress||m.rows.length+' 段原文 · 确认后翻译，按用量计费';
   $('status').textContent=status+fee;
  }
  async function submit(m,subset){
   if(!valid(m)||m.busy||!subset.length)return;
   m.busy=true;m.micro=0;m.charged=false;update(m,'正在核对本机译文…');
   const apply=values=>{
    const lookup=new Map(subset.map((r,i)=>[r.text,values[i]]));
    for(const row of m.rows)if(lookup.get(row.text))row.value=lookup.get(row.text);
   };
   let message='';
   try{
    const values=await ReadTranslate.translate({
     w,attachment:attachment(),paragraphs:subset.map(r=>r.text),
     alive:()=>valid(m),progress:msg=>update(m,msg),
     onBatch:(partial,micro)=>{
      if(!valid(m))return;
      m.charged=true;
      m.micro=m.micro==null||micro==null?null:m.micro+micro;
      apply(partial);
      update(m);
     }
    });
    if(!valid(m))return;
    if(!values){message='已取消翻译';return}
    apply(values);
   }catch(e){message=e.message||'翻译未完成。'}
   finally{m.busy=false;update(m,message)}
  }
  function preview(page,selection=''){
   clearTimeout(debounce);
   const m=mode={page,selection,rows:[],busy:true};
   $('where').textContent=(selection?'选段 · ':'')+'第 '+(page+1)+' 页';
   $('return').hidden=!selection;$('pairs').replaceChildren();$('pairs').scrollTop=0;
   $('pairs').classList.remove('only-zh');$('language').textContent='只看译文';
   update(m,'正在读取原文…');
   debounce=setTimeout(async()=>{
    if(!valid(m))return;
    try{
     const texts=selection?await ReaderText.selection(reader,page,selection):await ReaderText.paragraphs(reader,page);
     if(!valid(m))return;
     if(!texts.length){m.busy=false;update(m,selection?'只选中了页边行号，请重新选中正文。':'本页没有可提取的文字。扫描页需先做 OCR。');return}
     m.rows=texts.map(text=>{
      const box=make('div','','pair',leftDoc),zh=make('p','','zh',leftDoc),button=make('button','翻译这段','',leftDoc);
      if (/^(?:abstract|summary|key\s*words?|highlights|introduction|results|discussion|conclusions?|references|figure legends|materials and methods|methods|acknowledg[e]?ments?|funding|author contributions?)\s*[:.]?$/i.test(text))
       box.classList.add('section-title');
      const row={box,text,zh,button,value:''};
      button.onclick=()=>submit(m,[row]);
      box.append(make('p',text,'original',leftDoc),zh,button);$('pairs').append(box);
      return row;
     });
     update(m,'正在读取本机译文…');
     const values=await ReadTranslate.cachedRows({attachment:attachment(),paragraphs:texts});
     if(!valid(m))return;
     m.rows.forEach((r,i)=>r.value=values[i]);
     m.busy=false;update(m);
     if(selection)await submit(m,m.rows.filter(r=>!r.value));
    }catch(e){if(valid(m)){m.busy=false;update(m,e.message||'暂时无法提取本页文字，请在 PDF 中选中原文后翻译。')}}
   },selection?0:130);
  }
  function toggle(value,selection='',page){
   translated=value;
   left.style.display=leftBar.style.display=value?'block':'none';
   $('translation').hidden=!value;
   $('bilingual').setAttribute('aria-pressed',String(value));
   width();mode=null;clearTimeout(debounce);
   if(value){
    if(selection)preview(Number.isInteger(page)&&page>=0?page:ReaderText.current(reader),selection);
    else if(ReaderText.pageCount(reader))preview(ReaderText.current(reader));
    else $('status').textContent='正在等待 PDF 加载…';
   }
  }
  function select(text,page){
   if(!doc){pending={text,page};return}
   toggle(true,text,page);
  }
  function tick(){
   if(!doc||(folded&&!translated)||!visible())return;
   if(!folded&&dirty)try{refresh()}catch(e){dirty=false;notice('暂时无法读取解读，请重新打开此标签页。');Zotero.logError(e)}
   if(!ReaderText.pageCount(reader))return;
   const current=ReaderText.current(reader);
   if(current!==activePage){activePage=current;highlight()}
   if(translated&&!mode?.selection&&mode?.page!==current)preview(current);
  }
  function ready(){
   if(doc||!connected()||!frame.contentDocument?.getElementById('article')||!left.contentDocument?.getElementById('pairs'))return;
   doc=frame.contentDocument;leftDoc=left.contentDocument;
   if(!w.Zotero_Tabs){
    const control=$('window-theme');
    control.hidden=false;
    unbindTheme=JunTheme.bind(w,control,true);
   }
   clearInterval(readyTimer);frame.removeEventListener('load',ready,true);left.removeEventListener('load',ready,true);
   $('collapse').onclick=()=>fold(true);$('expand').onclick=()=>fold(false);
   $('edit').onclick=()=>{if(lastNote)JR.showItem(lastNote.id).catch(e=>JunAddon.error(e))};
   $('jump').onclick=()=>{if(anchor)jumpTo(anchor)};
   $('chapters').onchange=e=>{const el=targets[e.target.selectedIndex];if(el)jumpTo(el);e.target.selectedIndex=0};
   $('bilingual').onclick=()=>toggle(!translated);$('close').onclick=()=>toggle(false);
   $('return').onclick=()=>preview(ReaderText.current(reader));
   $('translate-all').onclick=()=>{if(mode)submit(mode,mode.rows.filter(r=>!r.value))};
   $('language').onclick=()=>{$('language').textContent=$('pairs').classList.toggle('only-zh')?'中英对照':'只看译文'};
   tick();
   if(pending){select(pending.text,pending.page);pending=null}
  }
  function dispose(){
   if(disposed)return;
   disposed=true;panes.delete(b);mode=null;
   clearTimeout(debounce);clearInterval(readyTimer);
   try{unbindTheme?.();resize.disconnect();w.removeEventListener('unload',dispose);frame.removeEventListener('load',ready,true);left.removeEventListener('load',ready,true);
    left.remove();leftBar.remove();frame.remove();bar.remove();for(const undo of restore.reverse())undo();
   }catch{}
   doc=leftDoc=null;
  }
  const pane={select,tick,dispose,connected,dirty(){dirty=true}};
  panes.set(b,pane);
  try{
   width();resize.observe(host);
   frame.addEventListener('load',ready,true);left.addEventListener('load',ready,true);
   frame.src='chrome://junresearch/content/readerpane.xhtml';
   left.src='chrome://junresearch/content/readertranslation.xhtml';
   b.before(left,leftBar);b.after(bar,frame);
   w.addEventListener('unload',dispose,{once:true});
   readyTimer=setInterval(()=>{ready();if(++reading>=120&&!doc)dispose()},80);
  }catch(e){dispose();throw e}
  return pane;
 }
 function scan(){
  if(!running)return;
  for(const p of panes.values())if(!p.connected())p.dispose();
  for(const reader of Zotero.Reader._readers||[])try{mount(reader)}catch(e){Zotero.logError(e)}
 }
 function toolbar({reader}){
  try{mount(reader)}catch(e){Zotero.logError(e)}
 }
 function start(id){
  running=true;
  Zotero.Reader.registerEventListener('renderToolbar',toolbar,id);
  observer=Zotero.Notifier.registerObserver({notify(event,type){
   if(type==='item')for(const p of panes.values())p.dirty();
   if(type==='tab'){clearTimeout(scheduled);scheduled=setTimeout(scan,100)}
  }},['tab','item'],'jun-reader-notes');
  scan();
  clock=setInterval(()=>{
   for(const p of panes.values())try{
    if(p.connected())p.tick();else p.dispose();
   }catch(e){p.dispose();Zotero.logError(e)}
  },450);
 }
 function stop(){
  running=false;clearInterval(clock);clearTimeout(scheduled);
  if(observer)Zotero.Notifier.unregisterObserver(observer);
  try{Zotero.Reader.unregisterEventListener('renderToolbar',toolbar)}catch{}
  for(const p of panes.values())p.dispose();
 }
 function selection(reader,text,page){
  try{mount(reader)?.select(text,page)}catch(e){JunAddon.error(e)}
 }
 return {start,stop,selection};
})();
