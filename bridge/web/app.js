"use strict";
const inZotero=new URLSearchParams(location.search).get('zotero')==='1';
let messageNumber=0;
// The host validates the current session, action and payload. This module
// exposes no methods on window. Fragments never reach the HTTP server.
function tellZotero(action,fields={}){
 if(!inZotero)return;
 const nonce=Date.now().toString(36)+'-'+(++messageNumber).toString(36);
 location.hash='jr='+encodeURIComponent(JSON.stringify({action,...fields,nonce}));
}
const saveName=(s,ext)=>s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,140)+'.'+ext;
const $=q=>document.querySelector(q), $$=q=>Array.from(document.querySelectorAll(q));
const ico={
 camera:'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
 grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 book:'M12 6q-4-3-10-2v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
 star:'M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z',
 clock:'M3 4v5h5 M3.4 9a9 9 0 1 1 .1 6 M12 7v5l3.5 2',
 menu:'M3 5h18M3 12h18M3 19h18',
 plus:'M5 12h14 M12 5v14',minus:'M5 12h14',
 folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
 layers:'m2 8 10-5 10 5-10 5z M2 12l10 5 10-5 M2 16l10 5 10-5',
 settings:'M10 2h4l.7 2.5 2 .9 2.4-1.1 2.5 3.6-1.9 2v4l1.9 2-2.5 3.6-2.4-1.1-2 .9L14 22h-4l-.7-2.7-2-.9-2.4 1.1-2.5-3.6 1.9-2v-4l-1.9-2 2.5-3.6 2.4 1.1 2-.9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
 search:'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 1 1 15 0z M16 16l5 5',
 compare:'M3 4h7v16H3z M14 4h7v16h-7z',
 sync:'M20 3v6h-6M4 21v-6h6M20 9A8.5 8.5 0 0 0 3.7 8 M4 15a8.5 8.5 0 0 0 16.3 1',
 close:'m6 6 12 12M18 6 6 18',check:'m4 12 5 5L20 6',
 sort:'M6 3v18l-3-3m0 0 3 3 3-3 M11 6h10m-10 6h7m-7 6h4',
 down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6',
 out:'M13 4h7v7M20 4 10 14 M9 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-4',
 list:'M3 5h3v3H3z M10 6.5h11M3 11h3v3H3z M10 12.5h11 M3 17h3v3H3z M10 18.5h11',
 filter:'M4 7h6m5 0h5M4 17h3m5 0h8 M15 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M12 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
 crop:'M6 2v14q0 2 2 2h14M2 6h14q2 0 2 2v14 M10 14l12-12',
 fit:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
 file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5',
 copy:'M8 8h12v13H8z M4 16V3h12',
 download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
 pen:'M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1z M14 6l4 4',
 del:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
 image:'M3 4h18v16H3zM3 17l5-5 4 4 4-6 5 6M10 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0',
 note:'M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8m-8 4h5',
 link:'M10 14a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 10a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
 arrow:'M5 12h14m-5-5 5 5-5 5', back:'M19 12H5m5-5-5 5 5 5',info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v6m0-10v.5'
};
function I(key,s=18,fill=false){
 return `<svg aria-hidden="true" class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="${fill?'currentColor':'none'}" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"><path d="${ico[key]}"/></svg>`
}
const esc=s=>String(s??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const n=x=>x.toLocaleString('en-US');
const by=(act,icon,title,id='',cl='')=>`<button class="iconbtn ${cl}" data-act="${act}" data-id="${esc(id)}" aria-label="${esc(title)}" title="${esc(title)}">${I(icon,17,cl.includes('filled'))}</button>`;
const topics={
 T01:['C₄ 光合作用演化','#378361'],T02:['植物顺式调控','#c58744'],T03:['植物单细胞多组学','#668fbe'],T04:['CAM 与肉质叶','#91a753'],T05:['黄酮与光保护','#ac75a4'],T06:['AI 与虚拟细胞','#7b77be'],T07:['DNA 序列深度学习','#4d9fa2'],T08:['基因组组装与进化','#c97358'],P:['其他专题','#849492']
};
const preferred=['5-1','1-1','dce41476b32ea90f-1','f76d6363fd134a00-1','8-1','14-1','11-1','16-1','5-3','6-2','7-2','3-1','13-1','a0e4e86b90255d4b-1','10-3','5-5','17-2','8-3'];
const words=[
 ['单细胞多组学','single-cell multiomics','single cell multiomics'],['光呼吸','photorespiration'],['趋同演化','convergent evolution'],['束鞘','bundle sheath','bundle-sheath','bsc','维管束鞘','束鞘细胞','维管束鞘细胞'],['叶肉','叶肉细胞','mesophyll'],['水稻','rice','oryza sativa'],['高粱','sorghum'],['玉米','maize','zea mays'],['顺式元件','cis-elements','cis element','cis-regulatory element','cre','顺式调控元件'],['顺式调控','cis-regulation','cis-regulatory'],['单细胞','single cell','single-cell'],['染色质可及性','chromatin accessibility','开放染色质'],['叶绿体','chloroplast'],['基序','motif'],['光保护','photoprotection'],['叶脉','leaf vein'],['共线性','synteny'],['叶绿素','chlorophyll'],['拟南芥','arabidopsis'],['产量','yield'],['气孔','stomata','stomatal'],['演化','进化','evolution'],['趋同','convergence','convergent'],['维管束','vascular bundle'],['木薯','cassava'],['光合作用','photosynthesis'],['单核','single-nucleus'],['系统发育','phylogeny','phylogenetic'],['黄酮','flavonoid'],['花青素','anthocyanin'],['转录因子','transcription factor'],['克兰兹','kranz','花环结构']
];
let lib,st,figs,all,view='all',query='',kind='all',sort='best',mode='grid',results=[],limit=0,compare=[],sel=null,terms=[],hilite,idx=0,editing=false,syn=true,pre=false,stamp=0,zoom=[],cropMode=false,clip=null,syncZoom=true,busy=false;
let writes=Promise.resolve(),errorSaving=false,saveTimer,noticeTimer,findTimer;
let waiting=0,pendingNote='';
const updates=new BroadcastChannel('vein-library');
updates.onmessage=e=>{
 const next=e.data;
 if(!st||waiting||saveTimer||errorSaving||next.rev<=st.rev)return;
 if(st.roots.join('|')!==next.roots.join('|')){toast('另一窗口已更换资料目录，请刷新页面。',8000);return}
 st=next;
 if(!topics[view]&&!['all','core','stars','history','visual'].includes(view)&&!board())view='all';
 nav();
 if(!$r.open)render(true);
 else if(sel){
   const fav=isStar(sel.id);
   $('#fav').innerHTML=by('star','star',fav?'取消收藏':'收藏图版',sel.id,fav?'filled':'');
   if($('#notes')){const area=$('#notes'),txt=mark(sel.id).note||'';if(txt!==area.value)area.value=txt}
   if(!cropMode){clipTools();transform(zoom[0])}
 }
};
const $r=$('#reader'),$d=$('#dialog');
function toast(t,stay=2500){
 const box=$('#toast');box.textContent=t;if(!box.matches(':popover-open'))box.showPopover();
 clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>box.hidePopover(),stay);
}
async function fetchApi(url,data,asBlob=false){
 let res=await fetch('api/'+url,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),keepalive:url==='state'&&!!data.noteUpdate}:{});
 if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'连接失败，请重新打开叶脉。');
 return asBlob?res.blob():res.json();
}
function saveStatus(){
 const place=$('#saved');
 if(!place)return;
 place.textContent=errorSaving?'未保存':waiting||saveTimer?'保存中…':mark(sel?.id).note?'已保存':'自动保存到本机';
 place.classList.toggle('warning',errorSaving);
 $('#retryNote').hidden=!errorSaving;
}
function noteUpdate(){
 return {id:pendingNote,note:mark(pendingNote).note};
}
function save(part='full'){
 const {boards,stars,history,marks}=st;
 // A revision-checked full write also includes any pending edits. Keep the
 // common history-only and typing paths proportional to the change.
 const delta=part==='note'&&pendingNote?{noteUpdate:noteUpdate()}:
  part==='history'&&!pendingNote?{history}:null;
 const snapshot=structuredClone(delta&&!waiting&&!errorSaving?delta:{boards,stars,history,marks});
 clearTimeout(saveTimer);saveTimer=null;pendingNote='';
 waiting++;saveStatus();
 writes=writes.then(async()=>{
  try{
   const reply=await fetchApi('state',{...snapshot,rev:st.rev});
   st.rev=reply.rev;errorSaving=false;
  }catch(e){errorSaving=true;toast('未保存。'+e.message,9000)}
  waiting--;saveStatus();
  if(!errorSaving&&!waiting&&!saveTimer)updates.postMessage(st);
  resumeRoute();
 });
 return writes;
}
function flush(){
 return saveTimer?save('note'):errorSaving?save():writes;
}
function normalize(s){return (s||'').normalize('NFKC').toLowerCase().replace(/[‐‑‒–—−]/g,'-').replace(/\s+/g,' ')}
let stars=new Set(),topicCounts=new Map();
const isStar=id=>stars.has(id);
const board=()=>st.boards.find(b=>b.id===view);
const mark=id=>st.marks[id]||{};
const touch=id=>st.marks[id]??={};
const authors=p=>{
 const first=(p.authors||'').split(/[,;，；]/)[0].replace(/ et al\.?/i,'').replace(/\s+[A-Z]{1,4}\.?$/,'').trim();
 return first||p.journal||'作者未标注'
};
const year=p=>(p.date||'').slice(0,4);
const label=f=>f.label.replace('Figure ','Fig. ').replace('Extended Data Fig. ','Ext. ');
const citation=f=>[authors(f.p),year(f.p),f.label,mark(f.id).panel||''].filter(Boolean).join(' · ');
const unique=arr=>[...new Set(arr)];
const valid=arr=>arr.filter(id=>figs.has(id));
const isTopic=(p,t)=>t==='P'?p.topic.startsWith('P'):p.topics.includes(t);
const topic=p=>topics[p.topic]||topics.P;
const dot=p=>`<i class="dot" style="background:${topic(p)[1]}"></i>`;
// Index immutable fields once per catalogue, never once per keystroke or click.
function hydrate(){
 figs=new Map();
 for(const p of lib.papers){
  p.searchKey=normalize([p.title,p.en,p.authors,p.doi,p.journal,p.date,p.topicName,...p.topics].join(' '));
  p.figures.forEach((f,j)=>{
   f.p=p; f.order=j; f.short=normalize(f.caption+' '+f.label+' '+label(f));
   f.searchKey=normalize([f.text,f.english,...(f.panels||[]).map(panel=>panel.label)].join(' '));
   const rank=preferred.indexOf(p.core?p.core+'-'+f.label.replace('Figure ',''):f.id);
   f.rank=rank>=0?rank:100+(f.fullPage?10000:0)+(p.core?0:100)+j*500+(p.core||0);
   figs.set(f.id,f);
  })
 }
 all=[...figs.values()].sort((a,b)=>a.rank-b.rank||b.p.date.localeCompare(a.p.date)||a.p.topic.localeCompare(b.p.topic));
 topicCounts=new Map(Object.keys(topics).map(t=>[t,all.reduce((n,f)=>n+Number(isTopic(f.p,t)),0)]));
 compare=valid(compare);
 stamp=Date.now();
}
function nav(){
 stars=new Set(st.stars);
 const navScroll=$('#sidebar nav')?.scrollTop||0;
 function row(id,icon,name,count,iconHTML='',more=''){
  return `<button class="navrow ${view===id?'active':''}" data-act="nav" data-id="${id}" title="${esc(name)}">${iconHTML||I(icon)}<span>${esc(name)}</span><small>${n(count)}</small>${more}</button>`
 }
 $('#sidebar').innerHTML=`<button data-act="nav" data-id="all" class="brand"><img src="brand.svg" alt="">叶脉<span>VEIN</span></button>
  <nav>${row('all','grid','全部图版',all.length)}
  ${row('core','book','核心文献',lib.papers.filter(p=>p.core).length)}
  ${row('stars','star','我的收藏',valid(st.stars).length)}
  ${row('history','clock','最近浏览',valid(st.history).length)}
  <h4>研究主题</h4>
  ${Object.entries(topics).map(([k,[name,color]])=>{
    const count=topicCounts.get(k);
    return count?row(k,'',name,count,`<i class="dot" style="background:${color}"></i>`):'';
  }).join('')}
  <h4>我的图集 ${by('create','plus','创建图集')}</h4>
  ${st.boards.map(b=>row(b.id,'folder',b.name,valid(b.ids).length)).join('')}
  </nav>
  <div class="foot"><button data-act="settings" class="account" title="图库与设置"><i>叶</i><div><b>图库设置</b><small><em></em> 本地资料库</small></div>${I('settings',18)}</button></div>`;
 if(navScroll)$('#sidebar nav').scrollTop=navScroll;
}
function countNav(key,ids){
 const label=$('#sidebar .navrow[data-id="'+key+'"] small');
 if(label)label.textContent=n(valid(ids).length);
}
function topbar(){
 $('#top').innerHTML=`${by('menu','menu','展开导航','','mobile')}<div class="search">${I('search',19)}<input id="search" type="search" autocomplete="off" spellcheck="false" placeholder="搜索图注、面板、基因、论文或 DOI…" aria-label="搜索图版" maxlength="160" value="${esc(query)}"><kbd>Ctrl K</kbd>${by('clear','close','清除搜索')}${'<button class="camera" data-act="visual" aria-label="以图搜图 · 粘贴截图 Ctrl V" title="粘贴截图 Ctrl + V">'+I('camera',18)+'<span>以图搜图</span></button>'}</div>
 <div class="actions">${by('refresh','sync','重新扫描本地资料','','reload')}<button class="btn alt" data-act="compare" aria-label="图版对照">${I('compare',16)}<span>对照</span><small id="nCompare">${compare.length}</small></button>
 <button class="btn primary" data-act="create" aria-label="新建图集">${I('plus',18)}<span>新建图集</span></button></div>`;
}
function switchView(id,reset=true){
 clearTimeout(findTimer);
 if(reset){query='';$('#search').value=''}
 view=id;kind='all';sort='best';pre=false;
 document.body.classList.remove('showMenu');nav();render()
}
function matchPattern(a){
 if(/^[a-z]{1,3}\d?$/i.test(a))return new RegExp('(^|[^a-z0-9])'+a+'(?=$|[^a-z0-9])','i');
 return a;
}
const hit=(s,t)=>typeof t==='string'?s.includes(t):t.test(s);
function prepare(){
 const cleaned=normalize(query).replace(/^(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi[:：]\s*)(?=10\.\d{4,9}\/)/,'');
 const raw=cleaned.match(/"[^"]+"|\S+/g)||[];
 terms=raw.map(k=>{const pure=k.replaceAll('"','');return syn&&!k.includes('"')?(words.find(w=>w.includes(pure))||[pure]):[pure]}).filter(t=>t[0]);
 const parts=unique(terms.flat()).sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 hilite=parts.length?new RegExp('('+parts.join('|')+')','ig'):null;
 terms=terms.map(a=>a.map(matchPattern));
}
function hl(str){
 if(!hilite)return esc(str);
 return String(str||'').split(hilite).map((v,j)=>j%2?'<mark>'+esc(v)+'</mark>':esc(v)).join('');
}
function score(f,paperMatches){
 let v=0;
 for(let i=0;i<terms.length;++i){
  const tests=terms[i];
  const has=s=>tests.some(t=>hit(s,t));
  if(has(f.short))v+=10;
  else if(has(f.searchKey))v+=5;
  else if(st.marks[f.id]?.note&&has(normalize(st.marks[f.id].note)))v+=4;
  else if(paperMatches[i]??=has(f.p.searchKey))v+=2;
  else return -1;
 }
 return v;
}
function render(keep=false){
 clearTimeout(findTimer);
 const scroller=$('#scroll'),offset=keep?scroller.scrollTop:0;
 const anchor=offset?visibleCard():null;
 const anchorID=anchor?.dataset?.id,anchorTop=anchor?.getBoundingClientRect().top;
 prepare();
 const b=board(),recent=view==='history',favorite=view==='stars',set=b?.ids||(recent?st.history:favorite?st.stars:null);
 const pool=view==='visual'?valid(hits.map(h=>h.id)).map(i=>figs.get(i)):set?valid(set).map(id=>figs.get(id)):all.filter(f=>view==='all'||(view==='core'&&f.p.core)||isTopic(f.p,view));
 let base=pool.filter(f=>!pre||!f.p.preprint);
 if(terms.length){
  const papers=new Map();
  base=base.filter(f=>{
   if(!papers.has(f.p))papers.set(f.p,[]);
   f.score=score(f,papers.get(f.p));
   return f.score>=0;
  })
 }
 const fit=f=>kind==='all'||(kind==='single'&&!f.fullPage)||(kind==='page'&&f.fullPage)||(kind==='note'&&mark(f.id).note?.trim());
 results=base.filter(fit);
 if(sort==='date')results.sort((a,b)=>b.p.date.localeCompare(a.p.date));
 else if(sort==='author')results.sort((a,b)=>authors(a.p).localeCompare(authors(b.p))||a.order-b.order);
 else if(terms.length)results.sort((a,b)=>b.score-a.score||a.rank-b.rank);
 else if(view==='core')results.sort((a,b)=>a.p.core-b.p.core||a.order-b.order);
 const title=b?.name||topics[view]?.[0]||({visual:'以图搜图',all:'全部图版',core:'核心文献',stars:'我的收藏',history:'最近浏览'})[view];
 const count=unique(results.map(f=>f.p.id)).length;
 const counts=`<span class="numbers"><b>${n(results.length)}</b> 张图版 <i></i> <b>${n(count)}</b> 篇论文</span>`;
 const isHome=view==='all'&&!query;
 $('#heading').innerHTML=`${lib.warnings.length?`<button class="warn" data-act="settings">${I('info',15)} ${esc(lib.warnings.join('，'))} · 查看目录</button>`:''}
 <div class="intro ${isHome?'hero':''}"><div class="introtext">${view==='visual'?'<div class="vsummary"><img src="'+queryImage+'" alt="查询截图"><button class="btn alt" data-act="visual">换一张图</button><button class="text" data-act="nav" data-id="all">返回图库</button></div>':''}<div class="title"><h1>${esc(title)}</h1> ${b?by('rename','pen','重命名图集')+by('delete','del','删除图集'):''} ${counts}</div>
 ${isHome?`<div class="quick">${['束鞘细胞','C₄ 水稻','顺式元件','染色质可及性','UMAP'].map(t=>`<button data-act="suggest" data-id="${t}">${t}</button>`).join('')}</div>`:''}
 ${query?`<div class="qhelp">${view!=='all'?'<button class="text" data-act="every">在全部图版中搜索</button>':''}空格连接多个条件，双引号匹配原词。<label><input type="checkbox" id="syn" ${syn?'checked':''}> 中英近义词</label></div>`:''}
 ${b&&valid(b.ids).length<b.ids.length?`<small>${b.ids.length-valid(b.ids).length} 张图暂时找不到，已保留记录。</small>`:''}</div>
 ${b?`<button class="btn primary" data-act="export" ${results.length?'':'disabled'}>${I('download',17)}导出图集</button>`:''}</div>`;
 $('#toolbar').innerHTML=`<div class="filters">${[['all','全部'],['single','独立图表'],['page','原文整页'],['note','有笔记']].map(([id,name])=>`<button data-act="kind" data-id="${id}" class="${kind===id?'on':''}">${name}</button>`).join('')}</div>
 <div class="tools"><label class="omit"><input type="checkbox" id="pre" ${pre?'checked':''}>隐藏预印本</label><label class="sorting">${I('sort',16)}<select id="sort" aria-label="排序">${[['best',terms.length?'相关度':b?'图集顺序':recent?'最近浏览':favorite?'最近收藏':view==='core'?'阅读顺序':view==='visual'?'相似度':'推荐排序'],['date','最新发表'],['author','作者姓名']].map(([id,t])=>`<option ${sort===id?'selected':''} value="${id}">${t}</option>`).join('')}</select>${I('down',14)}</label>
 <div class="density">${by('mode','grid','网格视图','grid',mode==='grid'?'on':'')}${by('mode','list','列表视图','list',mode==='list'?'on':'')}</div></div>`;
 const old=limit;
 limit=0;
 $('#cards').replaceChildren();$('#cards').className=mode;
 const at=anchorID?results.findIndex(f=>f.id===anchorID):-1;
 grow(keep?Math.max(24,old,at+24):24);
 // Restore by identity even if new daily figures were inserted above this one.
 scroller.scrollTop=at<0?offset:scroller.scrollTop+$('#cards').children[at].getBoundingClientRect().top-anchorTop;
 if(!results.length)$('#cards').innerHTML=`<div class="empty">${I(b?'folder':favorite?'star':recent?'clock':'search',31)}
 <b>${!all.length?'还没有可用的图版':query||kind!=='all'||pre?'没有匹配的图版':b?'这个图集还是空的':favorite?'还没有收藏图版':view==='visual'?'没有找到可靠匹配':'还没有浏览记录'}</b>
 <p>${!all.length?'请选择每周论文或核心文献的本地目录。':query||kind!=='all'||pre?'试试更短的词，或清除筛选条件。':b?'打开任意图版，点击“加入图集”即可收录。':favorite?'点击图版右下角的书签即可收藏。':view==='visual'?'试试包含坐标轴、图例或更多细节的截图。':'打开过的图版会按时间排列在这里。'}</p>
 <button class="btn alt" data-act="${!all.length?'settings':query||kind!=='all'||pre?'resetFilters':'nav'}"  data-id="all">${!all.length?'设置目录':query||kind!=='all'||pre?'清除筛选':'浏览全部图版'}</button></div>`;
}
function card(f){
 const p=f.p,id=f.id,star=isStar(id),b=board(),chosen=compare.includes(id);
 const m=mark(id), a=authors(p);
 return `<article class="card ${chosen?'selected':''}" data-act="read" data-id="${id}" tabindex="0" aria-label="${esc(f.caption)}">
 <div class="picture"><img loading="lazy" decoding="async" src="thumb/${id}?v=${stamp}" alt="${esc(f.label)}">
 ${view==='visual'?'<span class="confidence">'+(strengths.get(f.id)==='strong'?'高度相似':strengths.get(f.id)==='possible'?'可能匹配':'待核对')+'</span>':''}${m.crop||m.note?`<span class="pin">${m.crop?I('crop',14):I('note',14)}</span>`:''}
 <div class="hover">${by('pick','compare',chosen?'从对照移除':'加入对照',id,chosen?'chosen':'')}${b?by('remove','minus','从图集移除',id):by('add','folder','加入图集',id)}</div></div>
 <div class="meta"><div class="byline">${dot(p)}<span>${esc(a)}</span>${year(p)?' '+esc(year(p)):''}<i></i><b>${esc(label(f))}</b>${p.preprint?'<em>预印本</em>':''}</div>
 <div class="caption" title="${esc(f.caption)}">${hl(f.caption.replace(/。$/,''))}</div>
 <div class="extra">${hl(p.title)}</div>
 <div class="source">${esc(topic(p)[0])}${f.fullPage?'<span>整页</span>':''}${b&&!terms.length&&kind==='all'&&sort==='best'&&!pre?`<div class="reorder">${by('earlier','left','前移一位',id)}${by('later','right','后移一位',id)}</div>`:''}
 ${by('star','star',star?'取消收藏':'收藏图版',id,star?'filled':'')}</div></div></article>`;
}
function visibleCard(){
 const area=$('#scroll'),list=$('#cards').children;
 if(!area.scrollTop||!limit)return;
 const edge=area.getBoundingClientRect().top;
 let lo=0,hi=list.length;
 while(lo<hi){
  const mid=(lo+hi)>>1;
  if(list[mid].getBoundingClientRect().bottom>edge)hi=mid;
  else lo=mid+1;
 }
 return list[lo];
}
function grow(num=24){
 const batch=results.slice(limit,limit+num);
 limit+=batch.length;
 $('#cards').insertAdjacentHTML('beforeend',batch.map(card).join(''));
 $('#more').innerHTML=limit<results.length?`<button class="btn alt" data-act="more">加载更多 · 已显示 ${n(limit)} / ${n(results.length)}</button>`:results.length?`共 ${n(results.length)} 张图版`:'';
}
function updateCards(ids){
 for(const i of unique(ids)) {
  const c=$('#cards [data-id="'+CSS.escape(i)+'"]');
  if(c&&figs.has(i))c.outerHTML=card(figs.get(i));
 }
}


function paintTray(){
 $('#nCompare').textContent=compare.length;
 $('#tray').innerHTML=compare.length?`<div class="bar"><b>图版对照</b><div class="picks">${compare.map(id=>`<button aria-label="移出对照" data-act="pick" data-id="${id}"><img src="thumb/${id}" alt="">${I('close',12)}</button>`).join('')}${compare.length===1?'<i>+</i>':''}</div>
 <small>${compare.length===1?'再选一张图':'已选 2 张'}</small><button class="btn primary" data-act="compare" ${compare.length<2?'disabled':''}>并排对照 ${I('arrow',16)}</button>${by('clearCompare','close','清空对照')}</div>`:'';
}
function pick(id){
 if(compare.includes(id))compare=compare.filter(i=>i!==id);
 else if(compare.length===2)return toast('已选两张。请先从对照栏移除一张。');
 else compare.push(id);
 updateCards([id]);paintTray();
 if($r.open&&sel){
  $('#compbutton').classList.toggle('on',compare.includes(id));
  $('#compbutton').innerHTML=I('compare',16)+(compare.includes(id)?'移出对照':'加入对照');
  if(compare.length===2)showCompare();else toast(compare.length?'已加入对照。选择另一张图即可并排查看。':'已移出对照');
 }
}
function toggleStar(id){
 const had=isStar(id);
 st.stars=had?st.stars.filter(i=>i!==id):[id,...st.stars];
 stars=new Set(st.stars);
 save();countNav('stars',st.stars);
 if(view==='stars'&&!$r.open)render(true);else updateCards([id]);
 if($r.open&&sel)$('#fav').innerHTML=by('star','star',had?'收藏图版':'取消收藏',id,had?'':'filled');
 toast(had?'已取消收藏':'已添加到我的收藏',1400)
}
function pdf(f,cl=''){
 if(inZotero&&f.p.pdf)return `<a class="${cl}" href="#" data-act="hostPDF" data-id="${esc(f.id)}">${I('file',16)} PDF ${f.page?'第 '+f.page+' 页':''} ${I('out',13)}</a>`;
 return f.p.pdf?`<a class="${cl}" href="pdf/${f.id}.pdf#page=${f.page||1}" target="_blank" rel="noopener noreferrer">${I('file',16)} PDF ${f.page?'第 '+f.page+' 页':''} ${I('out',13)}</a>`:'';
}
function articleLink(url){
 return /^https:\/\/(doi\.org|arxiv\.org|europepmc\.org|pubmed\.ncbi\.nlm\.nih\.gov)\//i.test(url||'')&&!/[\s\\\x00-\x1f]/.test(url);
}
function link(p){
 const url=p.doi?'https://doi.org/'+p.doi:p.url;
 if(inZotero)return articleLink(url)?`<a class="doi" href="#" data-act="hostLink" data-url="${esc(url)}">${esc(p.doi||'在线原文')} ${I('out',13)}</a>`:'';
 return /^https:\/\/(doi\.org|arxiv\.org|europepmc\.org|pubmed\.ncbi\.nlm\.nih\.gov)\//i.test(url||'')?`<a class="doi" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(p.doi||'在线原文')} ${I('out',13)}</a>`:''
}
function sourceInfo(f){
 const p=f.p;
 return `<div class="sourceInfo"><h3>${hl(p.title)}</h3><p class="en">${hl(p.en)}</p>
 <p class="muted">${esc(p.authors)}</p>
 <p>${esc([p.journal,p.date].filter(Boolean).join(' · '))}</p>${link(p)}
 ${p.sourceNote?`<p class="versionNote">${esc(p.sourceNote)}</p>`:''}
 ${p.summary?`<h5>${p.core?'摘要译文':'核心发现'}</h5><p>${hl(p.summary)}</p>`:''}
 ${p.relevance?`<h5>与你研究方向的联系</h5><p>${hl(p.relevance)}</p>`:''}
 <button class="text" data-act="revealmd">${I('folder',16)} 定位本地来源文件</button></div>`;
}
function panelContent(f,i){
 const a=f.panels[i];
 return a?[['why','为什么做'],['how','怎么做'],['result','结果解读'],['conclusion','结论']].map(([k,t])=>a[k]?`<div class="para"><b>${t}</b><p>${hl(a[k])}</p></div>`:'').join(''):'';
}
function analysisHtml(f){
 if(f.panels.length){
  const m=mark(f.id);
  let focus=f.panels.findIndex(p=>p.label===m.panel);
  if(focus<0&&terms.length){
   const scores=f.panels.map(p=>terms.filter(t=>t.some(w=>hit(normalize(Object.values(p).join(' ')),w))).length);
   focus=scores.indexOf(Math.max(...scores));
  }
  idx=Math.max(0,focus);
  return `<p class="kicker">面板解读 · ${f.panels.length}</p><div class="letters">${f.panels.map((a,i)=>`<button data-act="panel" data-id="${i}" class="${idx===i?'on':''}">${esc(a.label)}</button>`).join('')}</div>
  <button id="panelKeep" class="text mini" data-act="stayPanel">${m.panel?'已标记 '+esc(m.panel)+' · 取消标记':'标记面板 '+esc(f.panels[idx].label)+' 用于导出'}</button>
  <div id="analysis">${panelContent(f,idx)}</div>`
 }
 return `<div class="para full"><b>${f.p.core?'中文图注':f.p.fromZotero?'PDF 文本层':'图版解读'}</b><p>${hl(f.text)}</p>${f.english?`<b>原文图注</b><p lang="en">${hl(f.english)}</p>`:''}</div>`
}
function noteHtml(f){
 const m=mark(f.id);
 return `<div class="pad"><label for="notes">我的笔记</label><button type="button" class="text" id="retryNote" data-act="retryNote" hidden>重试保存</button><span id="saved" role="status"></span>
 <textarea id="notes" maxlength="8500" placeholder="这张图能回答什么？还缺哪一组对照？">${esc(m.note||'')}</textarea>
 <div class="small">笔记随图版保存，在所有图集中共用。</div></div>
 <div class="details">${m.panel?`<p>已标记面板 ${esc(m.panel)}</p>`:''}
 ${m.crop?'<p>已标记导出选区。原图保持完整。</p>':''}
 <h5>已加入的图集</h5>${st.boards.filter(b=>b.ids.includes(f.id)).map(b=>`<p>${I('folder',15)} ${esc(b.name)}</p>`).join('')||'<p>暂未加入图集</p>'}</div>`;
}
function showTab(id){
 $$('.infoTabs button').forEach(b=>b.classList.toggle('active',b.dataset.id===id));
 $('#readtext').innerHTML=id==='notes'?noteHtml(sel):id==='source'?sourceInfo(sel):analysisHtml(sel);
 $('#readtext').scrollTop=0;
 if(id==='notes'){saveStatus();$('#notes').focus()}
}
function related(f){
 return inZotero?`<button type="button" class="text related" data-act="related" data-id="${esc(f.id)}">${I('book',15)}关联文献</button>`:'';
}
function stage(f,num=0){
 return `<div class="stage" data-num="${num}"><img draggable="false" src="image/${f.id}?v=${stamp}" alt="${esc(f.caption)}"><div class="rect"></div></div>`
}
function zoomButtons(num){
 return `<div class="zoom" data-num="${num}">${by('minus','minus','缩小',num)}<span id="scale${num}">100%</span>${by('plus','plus','放大',num)}${by('fit','fit','适合窗口',num)}</div>`;
}
function openRead(id){
 const f=figs.get(id);if(!f)return;
 if(sel&&sel.id!==id)updateCards([sel.id]);
 sel=f;cropMode=false;clip=null;
 const p=f.p,star=isStar(id),selected=compare.includes(id);
 st.history=[id,...st.history.filter(i=>i!==id)].slice(0,120);save('history');countNav('history',st.history);
 $r.className='reading';
 $r.innerHTML=`<div class="readtop"><button class="text back" data-act="exit" aria-label="返回图库">${I('back',19)} 返回图库</button>
 <div class="ident">${dot(p)}<strong>${esc(citation(f))}</strong>${p.preprint?'<em class="pp">预印本</em>':''}</div>
 <div class="readActs"><span id="fav">${by('star','star',star?'取消收藏':'收藏图版',id,star?'filled':'')}</span>
 <button class="btn alt ${selected?'on':''}" id="compbutton" data-act="pick" data-id="${id}">${I('compare',16)}${selected?'移出对照':'加入对照'}</button>
 <button class="btn primary" data-act="add" data-id="${id}">${I('plus',17)}加入图集</button>${by('exit','close','关闭阅读器')}</div></div>
 <div class="viewer"><div class="imageSide"><div class="imageTop">${zoomButtons(0)}
 <div class="cliptools"></div></div>${stage(f)}
 <div class="film" aria-label="本文图版">${by('prev','left','本文上一张图 · ←')}<div class="strip">${p.figures.map(g=>`<button data-act="read" data-id="${g.id}" title="${esc(g.caption)}" class="${g.id===id?'current':''}"><img src="thumb/${g.id}?v=${stamp}" alt="${esc(g.label)}" loading="lazy"><span>${esc(label(g))}</span></button>`).join('')}</div>${by('next','right','本文下一张图 · →')}</div>
 </div>
 <div class="panel"><div class="paperhead"><div class="paperTag">${esc(topic(p)[0])} <i></i> ${p.core?'核心文献 '+String(p.core).padStart(2,'0'):p.fromZotero?'Zotero 图页':'每周论文'}${f.fullPage?' · 原文整页':''}</div>
 <h2>${hl(f.caption)}</h2><div class="quickActions">${pdf(f,'text')}${related(f)}<button class="text" data-act="cite">${I('copy',15)}复制出处</button></div></div>
 <div class="infoTabs">${[['analysis',p.core?'双语图注':p.fromZotero?'页内文字':'逐图解读'],['source','论文信息'],['notes','笔记'+(mark(id).note?' •':'')]].map(([k,name])=>`<button data-act="tab" data-id="${k}">${name}</button>`).join('')}</div>
 <div id="readtext"></div>
 <div class="disclaimer">${I('info',14)}${p.core?'本地图注译文，引用前请核对原文。':p.fromZotero?'已收录 PDF 整页，请核对自动识别的图号。':'来自本地 AI 解读，关键数据请核对原文。'}</div></div></div>`;
 if(!$r.open)$r.showModal();
 showTab('analysis');clipTools();bindStages();
 for(const [key,direction,title] of [['prev',-1,'上一张'],['next',1,'下一张']]){
  const button=$('.film [data-act="'+key+'"]'),other=adjacentFigure(direction);
  button.disabled=!other;
  const text=(other&&other.p!==p?'当前结果中的':'本文')+title+'图 · '+(direction<0?'←':'→');
  button.title=text+'　按住 Shift 按结果顺序切换';button.setAttribute('aria-label',text);
 }
 $('.strip .current')?.scrollIntoView({block:'nearest',inline:'center'});
}
function clipTools(){
 const saved=mark(sel.id).crop;
 $('.cliptools').innerHTML=cropMode?`<small>在原图上拖动框选</small><button class="text" data-act="stopCrop">取消</button><button class="btn primary" data-act="keepCrop">保存选区</button>`:
 `${saved?'<button class="text" data-act="clearCrop">取消选区</button>':''}<button class="text" data-act="crop">${I('crop',16)}${saved?'重选':'框选'}</button><button class="text" data-act="copyimage">${I('copy',16)}复制${saved?'选区':'图片'}</button>${by('downpic','download','保存图片')}${by('reveal','folder','定位原图')}`;
}
function adjacentFigure(direction,resultsOnly=false){
 const figures=sel.p.figures;
 if(!resultsOnly){
  const next=figures[figures.indexOf(sel)+direction];
  if(next)return next;
 }
 const at=results.indexOf(sel);
 // A figure reached via the filmstrip may not belong to the filtered results.
 if(at<0)return;
 for(let i=at+direction;i>=0&&i<results.length;i+=direction){
  if(resultsOnly||results[i].p!==sel.p)return results[i]
 }
}
function switchFig(direction,resultsOnly=false){
 const next=adjacentFigure(direction,resultsOnly);
 if(!next)return toast(direction>0?'已是最后一张图':'已是第一张图');
 openRead(next.id)
}
function showCompare(){
 if(compare.length!==2)return toast('将鼠标移至图版右上角，点击对照图标选满两张。',4200);
 if(sel)updateCards([sel.id]);
 if(saveTimer)flush();
 sel=null;cropMode=false;clip=null;$r.className='comparing';
 $r.innerHTML=`<div class="readtop"><button class="text back" data-act="exit" aria-label="返回图库">${I('back')} 返回图库</button><strong>图版对照</strong><div class="readActs"><label><input type="checkbox" id="syncZoom" ${syncZoom?'checked':''}> 同步缩放</label>
 <button class="btn alt" data-act="export">${I('download',16)}导出两张</button>
 <button class="btn primary" data-act="addBoth">${I('folder',17)}加入图集</button>${by('exit','close','关闭对照')}</div></div>
 <div class="twins">${compare.map((id,i)=>{
  const f=figs.get(id);
  return `<div class="imageSide"><div class="imageTop"><b>${esc(citation(f))}</b>${zoomButtons(i)}</div>${stage(f,i)}
  <div class="twinFoot"><p>${esc(f.caption)}</p><div>${pdf(f,'text')}<button class="text" data-act="read" data-id="${id}">查看详情 ${I('right',15)}</button></div></div></div>`
 }).join('')}</div>`;
 if(!$r.open)$r.showModal();bindStages();
}
function geometry(z){
 const s=z.el,img=z.img;const w=s.clientWidth,h=s.clientHeight;
 const ratio=Math.min(w/(img.naturalWidth||1),h/(img.naturalHeight||1));
 const iw=ratio*(img.naturalWidth||1)*z.k,ih=ratio*(img.naturalHeight||1)*z.k;
 return {w,h,iw,ih,left:w/2-iw*(.5+z.x),top:h/2-ih*(.5+z.y)};
}
function transform(z){
 if(!z||!z.el.isConnected)return;
 let g=geometry(z);
 if(!g.iw||!g.ih)return;
 const mx=Math.max(0,(1-g.w/g.iw)*.5),my=Math.max(0,(1-g.h/g.ih)*.5);
 z.x=Math.max(-mx,Math.min(mx,z.x));z.y=Math.max(-my,Math.min(my,z.y));
 g=geometry(z);
 Object.assign(z.img.style,{width:g.iw+'px',height:g.ih+'px',left:g.left+'px',top:g.top+'px'});
 z.el.classList.toggle('canPan',z.k>1);
 z.el.classList.toggle('cropping',cropMode);
 $('#scale'+z.el.dataset.num).textContent=Math.round(z.k*100)+'%';
 const r=z.el.querySelector('.rect'),a=cropMode?clip:(sel&&mark(sel.id).crop);
 r.hidden=!a;
 if(a)Object.assign(r.style,{left:g.left+a[0]*g.iw+'px',top:g.top+a[1]*g.ih+'px',width:(a[2]-a[0])*g.iw+'px',height:(a[3]-a[1])*g.ih+'px'});
}
function move(z){
 transform(z);
 if(syncZoom&&zoom.length===2)for(const b of zoom)if(z!==b){b.k=z.k;b.x=z.x;b.y=z.y;transform(b)}
}
function zoomTo(z,factor,ax=0,ay=0){
 const g=geometry(z),old=z.k;
 if(!g.iw||!g.ih)return;
 z.k=factor===0?1:Math.max(1,Math.min(9,z.k*factor));
 z.x+=ax/g.iw*(1-old/z.k);z.y+=ay/g.ih*(1-old/z.k);move(z);
}
// Gecko can lay out the gallery at 0 × 0 while another Zotero tool owns the deck.
const resizeStages=new ResizeObserver(()=>zoom.forEach(transform));
function bindStages(){
 resizeStages.disconnect();
 zoom=$$('.stage').map(el=>{
  const img=el.querySelector('img'),z={el,img,k:1,x:0,y:0};
  resizeStages.observe(el);img.onload=()=>transform(z);transform(z);
  el.onwheel=e=>{
   e.preventDefault();let r=el.getBoundingClientRect();
   zoomTo(z,e.deltaY>0?1/1.15:1.15,e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
  };
  el.ondblclick=()=>{if(!cropMode)zoomTo(z,z.k===1?2:0)};
  let down=null;
  function relative(e){
   let g=geometry(z),r=el.getBoundingClientRect(),clamp=v=>Math.min(1,Math.max(0,v));
   return [clamp((e.clientX-r.left-g.left)/g.iw),clamp((e.clientY-r.top-g.top)/g.ih)];
  }
  el.onpointerdown=e=>{
   if(e.button!==0)return;el.setPointerCapture(e.pointerId);
   down={x:e.clientX,y:e.clientY,rx:z.x,ry:z.y,a:relative(e)};
   if(cropMode){clip=null;transform(z)}
  }
  el.onpointermove=e=>{
   if(!down)return;
   if(cropMode){
    let [a,b]=down.a,[c,d]=relative(e);
    clip=[Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)];transform(z);
   }else{
    const g=geometry(z);z.x=down.rx-(e.clientX-down.x)/g.iw;z.y=down.ry-(e.clientY-down.y)/g.ih;move(z)
   }
  };
  el.onlostpointercapture=()=>down=null;
  return z;
 });
}
function closeReader(){
 const id=sel?.id;resizeStages.disconnect();$r.close();sel=null;cropMode=false;zoom=[];$r.innerHTML='';
 if(saveTimer)flush();
 if(view==='history'||view==='stars'||kind==='note'||query)render(true);else if(id)updateCards([id]);
 const cardEl=id&&$('#cards .card[data-id="'+CSS.escape(id)+'"]');
 if(cardEl&&cardEl.getBoundingClientRect().bottom>$('#scroll').getBoundingClientRect().top&&cardEl.getBoundingClientRect().top<innerHeight)cardEl.focus({preventScroll:true});
}


let targetIds=[],exportIds=[],creating=false;
function modal(title,content){
 $d.innerHTML=`<div class="modalTitle"><h2>${esc(title)}</h2>${by('cancel','close','关闭弹窗')}</div>${content}`;
 if(!$d.open)$d.showModal();
}
function formBoard(rename=false,add=false){
 if(!add)targetIds=[];creating=!rename;
 modal(rename?'重命名图集':'新建图集',`<label class="field">图集名称<input id="name" type="text" maxlength="50" placeholder="例如，C₄ 水稻的田间表现" value="${rename?esc(board().name):''}"></label>
 <div class="end"><button class="btn alt" data-act="cancel">取消</button><button class="btn primary" data-act="submitBoard">${rename?'保存':add?'创建并加入':'创建图集'}</button></div>`);
 $('#name').focus();$('#name').select()
}
function saveBoard(){
 const name=$('#name').value.trim();
 if(!name)return toast('请输入图集名称');
 if(st.boards.some(b=>b.name===name&&(creating||b.id!==view)))return toast('这个名称已被使用');
 const id=creating?'b'+Date.now():view;
 if(creating)st.boards.unshift({name,id,ids:[...targetIds]});
 else board().name=name;
 $d.close();save();nav();
 if(!creating||board())render(true);
 toast(!creating?'已重命名':targetIds.length?'已创建图集并加入图版':'已创建「'+name+'」');
 if($r.open&&$('#notes'))showTab('notes');
}
function chooseBoard(ids){
 targetIds=ids;
 modal('加入图集',`<div class="boardList">${st.boards.map(b=>{
  const done=ids.every(i=>b.ids.includes(i));
  return `<button data-act="toBoard" data-id="${b.id}" class="${done?'done':''}" ${done?'disabled':''}>${I('folder')}<span>${esc(b.name)}</span><small>${valid(b.ids).length} 张</small>${I(done?'check':'plus',17)}</button>`
 }).join('')}</div><button class="text createInline" data-act="createAdd">${I('plus',17)}新建图集</button>`);
}
function toBoard(id){
 const b=st.boards.find(b=>b.id===id);b.ids=unique(b.ids.concat(targetIds));
 save();nav();$d.close();if(board())render(true);toast('已加入「'+b.name+'」');if($('#notes'))showTab('notes');
}
function exportDialog(){
 const b=board();
 exportIds=$r.open?compare.slice():results.map(f=>f.id);
 const name=$r.open?'双图对照':b.name;
 const crops=exportIds.filter(id=>mark(id).crop).length;
 modal('导出图集',`<label class="field">导出名称<input id="exportName" type="text" maxlength="55" value="${esc(name)}"></label>
 <p class="sub">按当前顺序导出 ${exportIds.length} 张${crops?'，其中 '+crops+' 张已框选局部':''}。${exportIds.length>80?'请先筛选到 80 张以内。':''}</p>
 <button class="choice" data-act="download" data-id="pptx"><b>P</b><span><strong>PowerPoint 演示文稿</strong><small>每图一页，包含选区、出处、解读和笔记。</small></span>${I('download')}</button>
 <button class="choice" data-act="download" data-id="md"><b>M</b><span><strong>Markdown 笔记</strong><small>保留完整图版和 PDF 的本地路径，适合自用。</small></span>${I('download')}</button>
 <p class="small">导出会包含你的笔记。引用前请核对原文与图片使用范围。</p>`);
}
function downloadBlob(blob,name){
 let a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name.replace(/[<>:"/\\|?*]/g,'_');document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
async function download(kind){
 if(busy||!['md','pptx'].includes(kind))return;
 let name=$('#exportName').value.trim()||'叶脉图集';
 if(exportIds.length>80)return toast('每次最多 80 张，请先筛选图集。');
 busy=true;$$('.choice').forEach(b=>b.disabled=true);toast('正在生成文件…',60000);
 try{
  await flush();if(errorSaving)throw Error('尚有修改未保存，请重试。');
  const data={ids:exportIds.slice(),name};
  if(inZotero){
   tellZotero('export',{kind,data,name:saveName(name,kind)});
   $d.close();toast('请在 Zotero 中选择文件保存位置。');return;
  }
  const blob=await fetchApi(kind,data,true);
  downloadBlob(blob,name+'.'+kind);$d.close();toast('文件已生成，请查看浏览器下载列表。')
 }finally{busy=false;$$('.choice').forEach(b=>b.disabled=false);resumeRoute()}
}
function settings(){
 modal('本地图库',`<p class="sub">已收录 ${n(all.length)} 张图版，来自 ${n(lib.papers.length)} 篇论文。启动时自动扫描，也可以随时刷新。</p>
 <label class="field">每周论文 <small> · 逐图解读 Markdown 与配图</small><input id="weekly" value="${esc(st.roots[0])}"></label>
 <label class="field">核心文献 <small> · 01–05 阅读路线中的双语版</small><input id="core" value="${esc(st.roots[1])}"></label>
 <div class="small infoBox">仅识别上述两种本地目录结构。未配图的解读会跳过，部分资料归入多个主题。收藏、图集、笔记和选区存放在 <code>${esc(lib.dataDir)}\\library.json</code>。不改动源文件。<br><br>Ctrl K 搜索　← → 切图　Esc 返回　滚轮缩放<br>叶脉 ${esc(lib.version)}　·　上次扫描 ${lib.scanned}</div>
 <div class="end"><button class="btn alt" data-act="cancel">取消</button><button class="btn primary" data-act="rescan">保存并扫描</button></div>`)
}
async function refresh(roots){
 if(busy)return;busy=true;$('.reload')?.classList.add('spin');
 const old=all.length,settingsDialog=!!roots;toast('正在扫描本地资料…',30000);
 try{
  await flush();if(errorSaving)throw Error('有尚未保存的修改。请先核对笔记并重试保存。');
  await fetchApi('refresh',roots?{roots}:{});
  const [catalogue,updated]=await Promise.all([fetchApi('library'),fetchApi('state')]);
  // Scanning can take several seconds. Never replace edits made while waiting
  // for the network, nor close a reader or another dialog opened since then.
  if(!waiting&&!errorSaving&&!saveTimer&&updated.rev>st.rev)st=updated;
  if(settingsDialog&&$d.open&&$('#weekly'))$d.close();
  if($r.open||$d.open||waiting||errorSaving||saveTimer){
   libraryDue=true;
   toast('扫描完毕，关闭当前页面后更新图库。');return;
  }
  lib=catalogue;hydrate();nav();render(!roots);paintTray();
  toast(all.length===old?'扫描完毕，图版数量未变':`扫描完毕，现有 ${n(all.length)} 张图版`);
 }finally{busy=false;$('.reload')?.classList.remove('spin');resumeRoute()}
}
async function imageAction(copy){
 const f=sel;await flush();if(errorSaving)throw Error('笔记尚未保存，请重试。');
 if(inZotero){
  const name=saveName(citation(f)+(mark(f.id).crop?' 局部':''),'png');
  tellZotero('image',{id:f.id,copy,name});return;
 }
 const res=await fetch('clip/'+f.id);if(!res.ok)throw Error('图片读取失败，请刷新图库。');
 let blob=await res.blob();
 if(blob.type!=='image/png'){
  const img=await createImageBitmap(blob),c=document.createElement('canvas');c.width=img.width;c.height=img.height;c.getContext('2d').drawImage(img,0,0);blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));
 }
 let filename=citation(f)+(mark(f.id).crop?' 局部':'')+'.png';
 if(copy){
  try{await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);toast('已复制，可以直接粘贴到 PowerPoint 或 Word。');return}
  catch{toast('无法访问剪贴板，已改为下载图片。')}
 }
 downloadBlob(blob,filename)
}
async function cite(){
 const f=sel,p=f.p;
 const str=[p.authors,p.date,p.en||p.title,p.journal,p.preprint?'预印本':'',f.label+(mark(f.id).panel||'')+(mark(f.id).crop?'（局部）':''),f.page?'PDF p. '+f.page:'',p.doi?'https://doi.org/'+p.doi:p.url].filter(Boolean).join(' · ');
 try{await navigator.clipboard.writeText(str);toast('已复制出处')}
 catch{
  if(inZotero){tellZotero('cite',{text:str.slice(0,2000)});return}
  modal('复制出处',`<textarea readonly id="citation">${esc(str)}</textarea>`);$('#citation').select()
 }
}
function changeCrop(a){
 if(a===true){
  if(!clip||clip[2]-clip[0]<.005||clip[3]-clip[1]<.005)return toast('请在图像中拖动，框选需要的区域。');
  touch(sel.id).crop=clip;save();toast('复制图片和导出幻灯片时将使用此选区。');
 }
 if(a===false){delete touch(sel.id).crop;save();toast('已恢复完整图版')}
 clip=null;cropMode=false;transform(zoom[0]);clipTools();if($('#notes'))showTab('notes');
 resumeRoute();
}
function order(id,by){
 const ids=board().ids,i=ids.indexOf(id),j=i+by;
 if(i<0||j<0||j>=ids.length)return;
 [ids[i],ids[j]]=[ids[j],ids[i]];save();render(true)
}
async function act(k,id,el){
 switch(k){
 case 'visual':await visualDialog();break;
 case 'file':$('#upload').click();break;
 case 'menu':document.body.classList.toggle('showMenu');break;
 case 'nav':switchView(id);break;
 case 'resetFilters':switchView(view);break;
 case 'clear':query='';$('#search').value='';render();$('#search').focus();break;
 case 'suggest':query=id;$('#search').value=query;render();break;
 case 'every':switchView('all',false);break;
 case 'more':grow();break;
 case 'kind':kind=id;render();break;
 case 'mode':{
  if(mode===id)break;
  const anchor=visibleCard();
  mode=id;$('#cards').className=mode;
  $$('.density button').forEach(b=>b.classList.toggle('on',b.dataset.id===mode));
  if(anchor)anchor.scrollIntoView({block:'start',behavior:'instant'});
  break
 }
 case 'star':toggleStar(id);break;
 case 'pick':pick(id);break;
 case 'clearCompare':{let old=compare;compare=[];paintTray();updateCards(old);break}
 case 'read':openRead(id);break;
 case 'compare':showCompare();break;
 case 'prev':switchFig(-1);break;
 case 'next':switchFig(1);break;
 case 'exit':closeReader();break;
 case 'tab':showTab(id);break;
 case 'retryNote':await flush();break;
 case 'panel':idx=Number(id);$$('.letters button').forEach(b=>b.classList.toggle('on',b.dataset.id===id));$('#analysis').innerHTML=panelContent(sel,idx);$('#panelKeep').textContent=mark(sel.id).panel===sel.panels[idx].label?'已标记 '+sel.panels[idx].label+' · 取消标记':'标记面板 '+sel.panels[idx].label+' 用于导出';break;
 case 'stayPanel':{
  let m=touch(sel.id),name=sel.panels[idx].label;
  m.panel=m.panel===name?'':name;save();$('#panelKeep').textContent=m.panel?'已标记 '+name+' · 取消标记':'标记面板 '+name+' 用于导出';
  toast(m.panel?'导出时将附上面板 '+name+' 的解读。':'已取消面板标记');break
 }
 case 'fit':case 'plus':case 'minus':zoomTo(zoom[+id],k==='fit'?0:k==='plus'?1.25:.8);break;
 case 'crop':cropMode=true;clip=null;clipTools();transform(zoom[0]);break;
 case 'keepCrop':changeCrop(true);break;
 case 'clearCrop':changeCrop(false);break;
 case 'stopCrop':changeCrop(null);break;
 case 'copyimage':case 'downpic':await imageAction(k==='copyimage');break;
 case 'cite':await cite();break;
 case 'related':{
  if(!inZotero||!sel||sel.id!==id||!figs.has(id))return;
  if(cropMode)return toast('请先保存或取消选区。');
  await flush();
  if(errorSaving)return toast('请先保存笔记。');
  if(sel?.id===id&&$r.open)tellZotero('related',{id});
  break
 }
 case 'hostPDF':if(figs.get(id)?.p.pdf)tellZotero('pdf',{id});break;
 case 'hostLink':if(articleLink(el.dataset.url))tellZotero('link',{url:el.dataset.url});break;
 case 'reveal':case 'revealmd':await fetchApi('reveal',{id:sel.id,kind:k==='revealmd'?'md':'image'});break;
 case 'create':formBoard();break;
 case 'createAdd':formBoard(false,true);break;
 case 'rename':formBoard(true);break;
 case 'submitBoard':saveBoard();break;
 case 'delete':modal('删除图集',`<p class="sub">确认删除「${esc(board().name)}」？图版源文件、笔记和其他图集都会保留。</p><div class="end"><button data-act="cancel" class="btn alt">取消</button><button data-act="confirmDelete" class="btn danger">删除图集</button></div>`);break;
 case 'confirmDelete':st.boards=st.boards.filter(b=>b.id!==view);save();$d.close();switchView('all');break;
 case 'add':chooseBoard([id]);break;
 case 'addBoth':chooseBoard(compare.slice());break;
 case 'toBoard':toBoard(id);break;
 case 'remove':board().ids=board().ids.filter(i=>i!==id);save();render(true);nav();toast('已从图集移除，原图和笔记仍保留。');break;
 case 'earlier':case 'later':order(id,k==='earlier'?-1:1);break;
 case 'export':exportDialog();break;
 case 'download':await download(id);break;
 case 'settings':settings();break;
 case 'refresh':await refresh();break;
 case 'rescan':await refresh([$('#weekly').value.trim(),$('#core').value.trim()]);break;
 case 'cancel':$d.close();break;
 }
}
document.addEventListener('click',e=>{
 if(e.target===$d){const b=$d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)$d.close()}
 const el=e.target.closest('[data-act]');
 if(inZotero&&el?.tagName==='A')e.preventDefault();
 if(el)act(el.dataset.act,el.dataset.id,el).catch(e=>toast(e.message,5500));
});
document.addEventListener('compositionstart',e=>{if(e.target.id==='search')clearTimeout(findTimer)});
document.addEventListener('compositionend',e=>{
 if(e.target.id==='search'){query=e.target.value.trim();clearTimeout(findTimer);findTimer=setTimeout(()=>render(),100)}
});
document.addEventListener('input',e=>{
 if(e.target.id==='search'&&!e.isComposing){
  query=e.target.value.trim();clearTimeout(findTimer);findTimer=setTimeout(()=>render(),120)
 }
 if(e.target.id==='notes'&&sel){
  touch(sel.id).note=e.target.value;pendingNote=sel.id;
  clearTimeout(saveTimer);saveTimer=setTimeout(()=>save('note'),260);saveStatus();
  $('.infoTabs [data-id="notes"]').textContent=e.target.value.trim()?'笔记 •':'笔记';
 }
});
document.addEventListener('change',e=>{
 switch(e.target.id){
  case 'sort':sort=e.target.value;render();break;
  case 'pre':pre=e.target.checked;render();break;
  case 'syn':syn=e.target.checked;render();break;
  case 'upload':if(e.target.files[0])visualFile(e.target.files[0]);break;
  case 'syncZoom':syncZoom=e.target.checked;if(syncZoom)move(zoom[0]);break;
 }
});
$r.addEventListener('cancel',e=>{e.preventDefault();if(cropMode)changeCrop(null);else closeReader()});
document.addEventListener('keydown',e=>{
 if(e.isComposing||!st)return;
 if(e.target.id==='notes'&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();flush();return}
 if(e.target.id==='search'&&e.key==='Enter'){e.preventDefault();query=e.target.value.trim();render();return}
 if($d.open){if(e.key==='Enter'&&e.target.id==='name'){e.preventDefault();saveBoard()}return}
 if(e.key==='Escape'&&$r.open){
  e.preventDefault();if(cropMode)changeCrop(null);else closeReader();return
 }
 if(e.key==='Escape'&&!$r.open){
  if(document.body.classList.contains('showMenu'))document.body.classList.remove('showMenu');
  else if(query)act('clear');
 }
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!$r.open){e.preventDefault();$('#search').focus();$('#search').select();return}
 if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName))return;
 if($r.open&&sel&&!cropMode&&['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();switchFig(e.key==='ArrowRight'?1:-1,e.shiftKey)}
 if(['Enter',' '].includes(e.key)&&e.target.classList.contains('card')){e.preventDefault();openRead(e.target.dataset.id)}
 if(e.key==='/'&&!$r.open){e.preventDefault();$('#search').focus()}
});
$('#scroll').addEventListener('scroll',e=>{
 const s=e.target;
 if(s.scrollTop+s.clientHeight>=s.scrollHeight-480&&limit<results.length)grow();
},{passive:true});
document.addEventListener('error',e=>{
 if(e.target.tagName==='IMG'&&e.target.closest('.stage,.picture')){
  e.target.style.visibility='hidden';e.target.parentNode.classList.add('broken');
 }
},true);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&saveTimer)flush();
});
window.addEventListener('pagehide',()=>{
 if(!pendingNote||!saveTimer)return;
 clearTimeout(saveTimer);
 const body=JSON.stringify({noteUpdate:noteUpdate(),rev:st.rev});
 navigator.sendBeacon('api/state',new Blob([body],{type:'application/json'}));
});
// Host navigation is explicit. A background scan only changes the figure
// catalogue, never the user's board/note state or an active editor.
let destination=null,libraryDue=false,loadingLibrary=false;
function routeBlocked(){
 return $d.open||busy||cropMode||waiting||saveTimer||errorSaving||($r.open&&!destination);
}
function resumeRoute(){
 if(loadingLibrary||(!destination&&!libraryDue))return;
 queueMicrotask(()=>applyRoute().catch(e=>toast(e.message,5500)));
}
async function applyRoute(){
 if(loadingLibrary||routeBlocked())return;
 if(libraryDue){
  libraryDue=false;loadingLibrary=true;
  try{
   const before=stamp,fresh=await fetchApi('library');
   if(routeBlocked()){libraryDue=true;return}
   if(!libraryDue&&before===stamp){
    if($r.open)closeReader();
    lib=fresh;hydrate();nav();render(true);paintTray();
   }
  }catch(e){toast('图库更新失败。'+e.message,5500)}
  finally{loadingLibrary=false}
  if(libraryDue){resumeRoute();return}
 }
 if(!destination||routeBlocked())return;
 const route=destination;destination=null;
 const id=route.get('figure'),collection=route.get('board');
 if(id&&!figs.has(id))return toast('图库中找不到这张图版。');
 if(collection&&!st.boards.some(b=>b.id===collection))return toast('图库中找不到这个图集。');
 clearTimeout(findTimer);
 if($r.open)closeReader();
 if(id)openRead(id);
 else if(collection)switchView(collection);
 else{
  query=(route.get('q')||'').trim().slice(0,160);
  $('#search').value=query;switchView('all',false);
 }
}
function locate(hash){
 const prm=new URLSearchParams(hash.slice(1));
 if(!inZotero){
  if(figs.has(prm.get('figure')))openRead(prm.get('figure'));
  else if(prm.has('q')){query=prm.get('q').slice(0,155);$('#search').value=query;render()}
  else if(prm.has('board')){const id=prm.get('board');if(st.boards.some(b=>b.id===id))switchView(id)}
  return;
 }
 if(prm.has('jr'))return;
 if(prm.has('refresh'))libraryDue=true;
 if(prm.has('figure')||prm.has('board')||prm.has('q')){
  destination=prm;
  if(prm.has('figure')&&!figs.has(prm.get('figure')))libraryDue=true;
  // Complete the debounced note save before leaving the current figure.
  if(saveTimer||errorSaving)flush();
  if(cropMode)toast('请先保存或取消选区，随后将自动切换。');
 }
 return applyRoute();
}
async function boot(){
 try{
  [lib,st]=await Promise.all([fetchApi('library'),fetchApi('state')]);hydrate();nav();topbar();render();
  $r.addEventListener('close',resumeRoute);$d.addEventListener('close',resumeRoute);
  window.addEventListener('hashchange',e=>{
   Promise.resolve(locate(new URL(e.newURL).hash)).catch(error=>toast(error.message,5500));
  });
  await locate(location.hash);
  const live=new EventSource('api/active');
  live.onerror=()=>{if(!document.hidden)toast('正在恢复本地连接。若持续断开，请重新打开叶脉。',6000)};
  window.addEventListener('pagehide',()=>live.close(),{once:true});
  $('#loading').remove();
  tellZotero('ready',{count:all.length});
 }catch(e){
  tellZotero('failed');
  const loading=$('#loading');
  if(!loading)return toast(e.message,8000);
  loading.innerHTML=`<b>未能载入图库</b><span>${esc(e.message)}</span><button class="btn alt" data-act="retry">重新加载</button>`;
  $('#loading button').onclick=()=>location.reload();
 }
}
boot();


// Screenshot queries stay within this local session. Files are never saved.
let visualJob=0,hits=[],strengths=new Map(),queryImage='';
function visualActive(){return $d.open&&!!$('#vstate')}
function visualDialog(){
 modal('以图搜图',`<p class="sub">贴入一张截过的论文图，找回它在本地图库中的出处。</p>
 <button class="drop" data-act="file">${I('image',36)}<b>粘贴截图，或拖入图片</b><span>Ctrl + V　·　点击选择文件</span></button>
 <input id="upload" type="file" accept="image/png,image/jpeg,image/webp" hidden>
 <p id="vstate">支持 PNG、JPEG、WebP，最大 16 MB。</p>
 <progress id="vprogress" max="1" value="0" hidden></progress>
 <p class="small">首次建立本地索引约需一分钟，之后会复用。不会保存查询截图。结果按相似度排序，同一页可能含多张图，请核对原文。</p>`);
}
async function visualFile(file){
 if(!$d.open||!$('#vstate'))visualDialog();
 const job=++visualJob,live=()=>visualActive()&&job===visualJob;
 const message=t=>{if(live())$('#vstate').textContent=t};
 if(!file||file.size>16*1024**2||!['image/png','image/jpeg','image/webp'].includes(file.type))return message('请选择 16 MB 以内的 PNG、JPEG 或 WebP 图片。');
 const temp=URL.createObjectURL(file);
 let keep=false;
 try{
  $('.drop').innerHTML=`<img src="${temp}" alt="查询截图">`;
  message('正在检查本地图像索引…');
  let s=await fetchApi('visual',{});
  while(live()&&s.stage==='building'){
   const p=$('#vprogress');p.hidden=false;p.max=s.total||1;p.value=s.done;
   message(`正在建立本地图像索引　${n(s.done)} / ${n(s.total)}　·　可关闭后继续浏览`);
   await new Promise(r=>setTimeout(r,550));
   if(!live())return;
   s=await fetchApi('progress');
  }
  if(!live())return;
  $('#vprogress').hidden=true;
  if(s.stage!=='ready')throw Error(s.message||'图库已更新，请重试。');
  message('正在比对局部特征…');
  const resp=await fetch('api/match',{method:'POST',body:file,headers:{'Content-Type':file.type}});
  const result=await resp.json();
  if(!resp.ok)throw Error(result.error||'没有完成匹配，请重试。');
  if(!live())return;
  if(queryImage)URL.revokeObjectURL(queryImage);
  queryImage=temp;keep=true;hits=result.hits;strengths=new Map(hits.map(h=>[h.id,h.strength]));
  $d.close();switchView('visual');
 }catch(e){message(e.message)}
 finally{if(!keep)URL.revokeObjectURL(temp);if(live())$('#vprogress').hidden=true}
}
$d.addEventListener('close',()=>{visualJob++});
document.addEventListener('paste',e=>{
 if(!st||$r.open||($d.open&&!visualActive())||e.target.tagName==='TEXTAREA')return;
 let f=Array.from(e.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));
 if(f){e.preventDefault();visualFile(f)}
});
document.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault()});
document.addEventListener('drop',e=>{
 if(!e.dataTransfer?.files.length)return;
 e.preventDefault();
 if(st&&!$r.open&&(!$d.open||visualActive()))visualFile(e.dataTransfer.files[0]);
});
