/* One read-only, in-memory view per panel. The write path deliberately
 * rechecks the Zotero catalog immediately before importing. */
var PaperIndex=(()=>{
 'use strict';
 const year=m=>String(m.date||'').match(/\b(?:19|20)\d\d\b/)?.[0]||'';
 const text=m=>[m.title,m.doi,m.authors,m.journal,m.date].filter(Boolean).join(' ');
 const words=q=>q.trim().split(/\s+/).map(JR.norm).filter(Boolean);
 const pause=()=>new Promise(r=>setTimeout(r,0));
 function create(readingNote){
  const preview=new WeakMap(),metaCache=new WeakMap();
  let version=0,ready=null,working=null,closed=false;
  const invalidate=(event,kind,ids)=>{
   ready=null;version++;
   if(kind==='item'&&event==='modify')for(const id of ids||[]){
    try{const it=Zotero.Items.get(id);if(it)metaCache.delete(it)}catch{}
   }
  };
  const observer=Zotero.Notifier.registerObserver({notify:invalidate},['item'],'jun-paper-index');
  function record(it,daily){
   let m=metaCache.get(it);
   if(!m||m.date!==it.dateModified){
    const meta=JR.meta(it);
    m={date:it.dateModified,meta,name:JR.norm(meta.title),doi:JR.norm(meta.doi),info:JR.norm(text(meta))};
    metaCache.set(it,m)
   }
   const notes=[];
   for(const id of it.getNotes()){
    const n=Zotero.Items.get(id);
    if(!n||n.deleted)continue;
    const name=n.getNoteTitle()||'',html=n.getNote();
    if(!daily.has(id)&&!/解读|导读|选读|每日一篇/.test(name)&&!html.includes('叶脉解读 '))continue;
    let old=preview.get(n);
    if(!old||old.html!==html||old.parent!==m||old.row.modified!==n.dateModified){
     const row=readingNote(n,it,name,html);
     row.key=JR.norm(row.title+' '+row.body);
     row.search=row.key+' '+m.info;
     old={parent:m,html,row};preview.set(n,old)
    }
    notes.push(old.row)
   }
   return {it,meta:m.meta,name:m.name,doi:m.doi,info:m.info,notes}
  }
  async function build(){
   await Zotero.Libraries.get(JR.user()).waitForDataLoad('item');
   const items=await Zotero.Items.getAll(JR.user(),true,false);
   const daily=new Set(Daily.state().week.map(row=>row.noteID));
   const rows=[],notes=[];
   let slice=Date.now();
   for(const it of items){
    if(closed)return;
    if(!it.isRegularItem()||it.deleted||it.itemTypeID===Zotero.ItemTypes.getID('computerProgram'))continue;
    const row=record(it,daily);
    rows.push(row);notes.push(...row.notes);
    if(Date.now()-slice>=14){await pause();slice=Date.now()}
   }
   rows.sort((a,b)=>String(b.it.dateAdded||'').localeCompare(a.it.dateAdded||'')||b.it.id-a.it.id);
   notes.sort((a,b)=>b.modified.localeCompare(a.modified));
   return {rows,notes}
  }
  async function read(){
   if(ready)return ready;
   if(!working){
    working=(async()=>{
     // Keep a live importer from starving the UI. A stale pass is never cached.
     let out;
     for(let attempt=0;attempt<2&&!closed;attempt++){
      const pass=version;
      out=await build();
      if(version===pass&&!closed){ready=out;break}
     }
     return out||{rows:[],notes:[]}
    })().finally(()=>{working=null})
   }
   return working
  }
  return {read,invalidate,dispose(){closed=true;invalidate();Zotero.Notifier.unregisterObserver(observer)}}
 }
 function search(rows,q){
  const keys=words(q),hits=[];
  for(const row of rows){
   if(row.it.deleted)continue;
   let score=0,body=false;
   for(const k of keys){
    if(row.name===k||row.doi===k)score+=12;
    else if(row.name.includes(k))score+=5;
    else if(row.info.includes(k))score+=3;
    else if(row.notes.some(n=>n.key.includes(k))){body=true;score++}
    else{score=-1;break}
   }
   if(score>=0)hits.push({row,score,body})
  }
  if(keys.length)hits.sort((a,b)=>b.score-a.score);
  return hits
 }
 return {create,words,search,year};
})();
