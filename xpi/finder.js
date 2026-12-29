/* Local keyboard search. Never send the user's query to a remote source. */
var PaperFinder=(()=>{
 'use strict';
 function create({w,index,E,put,choose}){
  const d=w.document,el=id=>d.getElementById(id),dialog=el('paperFinder');
  const field=el('paperQuery'),list=el('paperHits'),summary=el('paperCount');
  let generation=0,active=0,results=[],frame=null,previous=null,fromNative=false;
  function close(cancel=true){
   generation++;clearTimeout(frame);
   if(!dialog.open)return;
   dialog.close();
   if(!cancel)return;
   if(fromNative)JunAddon.hide();
   else if(previous?.isConnected)previous.focus({preventScroll:true})
  }
  function select(n){
   if(!results.length)return;
   el('hit-'+active)?.setAttribute('aria-selected','false');
   active=(n+results.length)%results.length;
   const row=el('hit-'+active);
   row.setAttribute('aria-selected','true');
   field.setAttribute('aria-activedescendant',row.id);
   row.scrollIntoView({block:'nearest'})
  }
  async function update(turn){
   try{
    const {rows}=await index.read();
    if(turn!==generation||!dialog.open)return;
    const query=field.value.trim(),hits=PaperIndex.search(rows,query);
    results=hits.slice(0,query?35:9);active=0;
    summary.textContent=query?'找到 '+hits.length+' 篇'+(hits.length>35?'，显示前 35 篇':''):'最近入库';
    const body=results.map(({row,body},n)=>{
     const m=row.meta;
     const info=[PaperIndex.year(m),m.journal,m.doi].filter(Boolean).join('   ·   ');
     const label=body?'命中解读':row.notes.length?'有解读':'';
     return `<div role="option" id="hit-${n}" aria-selected="false" data-hit="${n}"><div><strong>${E(m.title)}</strong>
      <small>${E(info||m.authors)}</small></div>${label?'<span class="tag">'+label+'</span>':''}</div>`
    }).join('');
    put(list,body||'<p class="emptySearch">'+(query?'个人库中没有匹配的论文。试试作者、DOI 或解读正文中的词。':'个人库中还没有论文。')+'</p>');
    list.scrollTop=0;
    if(results.length)select(0);
    else field.removeAttribute('aria-activedescendant')
   }catch(e){
    if(turn!==generation)return;
    summary.textContent='暂时无法读取个人库，请稍后重试。';Zotero.logError(e)
   }
  }
  function query(immediate=false){
   const turn=++generation;
   clearTimeout(frame);results=[];list.replaceChildren();field.removeAttribute('aria-activedescendant');
   summary.textContent='正在检索个人库…';
   frame=setTimeout(()=>update(turn),immediate?0:85)
  }
  function open(native=false){
   if(!dialog.open){
    previous=d.activeElement;fromNative=native;field.value='';
    dialog.showModal();query(true)
   }
   field.focus();field.select()
  }
  function confirm(n){
   const selected=results[n]?.row.it;
   if(!selected)return;
   if(selected.deleted){index.invalidate();query(true);return}
   close(false);choose(selected)
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
  dialog.addEventListener('click',e=>{
   const hit=e.target.closest('[data-hit]');
   if(hit)confirm(Number(hit.dataset.hit));
   else if(e.target===dialog||e.target.closest('#paperCancel'))close()
  });
  field.addEventListener('input',e=>{if(!e.isComposing)query()});
  field.addEventListener('compositionend',()=>query());
  field.addEventListener('keydown',e=>{
   if(e.isComposing||e.keyCode===229)return;
   if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   if(e.key==='Enter')confirm(active);
   else select(active+(e.key==='ArrowDown'?1:-1))
  });
  return {open,close,dispose(){close(false);results=[]}}
 }
 return {create};
})();
