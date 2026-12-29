/* The editor's [n] identifies an excerpt. Only the export uses publication IDs.
 * Process the entire manuscript together so citeproc can update earlier citations. */
const References=(()=>{
 'use strict'
 let languages
 const styles=()=>api('styles')
 const key=s=>s&&Number(s.libraryID)>0&&/^[A-Z0-9]{8}$/.test(s.itemKey)?String(s.libraryID)+'/'+s.itemKey:''
 const doi=s=>String(s||'').trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase()
 const name=s=>String(s||'').split(/[，,;；]/).map(x=>x.trim()).filter(Boolean).map(x=>{
   const [family,...given]=x.split(/\s+/)
   return given.length?{family,given:given.join(' ')}:/[\u3400-\u9fff]/.test(x)?{literal:x}:{family}
 })
 function record(ref,items){
  const s=ref.source||{}, current=items[key(s)]
  const file=String(ref.name||'').split(/[\\/]/).pop().replace(/\.(?:txt|pdf|docx|md)$/i,'')
  const title=/^(?:file:|[a-z]:[\\/]|[/\\])/i.test(String(s.title||'').trim())?'':s.title
  const item={type:s.journal||s.doi?'article-journal':'document',title:title||file||'未命名资料',...current}
  if(!item.author?.length&&s.authors)item.author=name(s.authors)
  if(!item.issued){
   const y=String(s.date||'').match(/\b(?:1[5-9]|20|21)\d\d\b/)
   if(y)item.issued={'date-parts':[[Number(y[0])]]}
  }
  if(!item['container-title']&&s.journal)item['container-title']=s.journal
  if(!item.DOI&&s.doi)item.DOI=doi(s.doi)
  if(!item.URL&&!item.DOI&&!item['container-title']&&/^https?:\/\//i.test(s.url||''))item.URL=s.url
  delete item.abstract;delete item.note;delete item.originalText
  return item
 }
 function group(body,refs){
  const numbers=new Map(refs.map(ref=>[String(ref.number),ref]))
  const clusters=[]
  let end=-1
  for(const hit of body.matchAll(/\[([0-9]+)\]/g)){
   if(!numbers.has(hit[1]))continue
   const ref=numbers.get(hit[1])
   if(end<0||!/^[^\S\r\n]*$/.test(body.slice(end,hit.index)))clusters.push([])
   clusters.at(-1).push(ref)
   end=hit.index+hit[0].length
  }
  return clusters
 }
 async function render(id,groups,example=null){
  if(typeof CSL==='undefined')throw Error('请从 Zotero 重新打开拾页。')
  const keys=[...new Set(groups.flat().map(x=>key(x.source)).filter(Boolean))]
  if(!languages)languages=api('style-languages').catch(e=>{languages=null;throw e})
  const [locales,{xml,locale,items}]=await Promise.all([languages,api('style-data',{id,keys})])
  const publications=new Map(),aliases=new Map(),ids=new Map()
  const clusters=groups.map((refs,i)=>{
   const used=new Set()
   for(const ref of refs){
    const item=example||record(ref,items)
    const k=key(ref.source),d=doi(item.DOI),doc=Number(ref.docId)
    const tokens=[k&&'z:'+k,d&&'doi:'+d,doc>0&&'doc:'+doc,'n:'+ref.number].filter(Boolean)
    let uid=tokens.map(t=>aliases.get(t)).find(Boolean)
    if(!uid){
     uid='r'+ref.number
     publications.set(uid,{item:{...item,id:uid},numbers:new Set(),target:ref.number})
    }
    for(const t of tokens)aliases.set(t,uid)
    publications.get(uid).numbers.add(ref.number)
    ids.set(ref.number,uid)
    used.add(uid)
   }
   return {citationID:'c'+i,citationItems:[...used].map(id=>({id})),properties:{noteIndex:0}}
  })
  const engine=new CSL.Engine({
    retrieveLocale:lang=>locales[lang]||false,
    retrieveItem:uid=>structuredClone(publications.get(String(uid)).item)
  },xml,locale||'en-US',!!locale)
  engine.opt.development_extensions.parse_names=false
  const citations=engine.rebuildProcessorState(clusters,'html',[])
  const result=engine.makeBibliography()
  if(!result||citations.length!==groups.length)throw Error('该样式没有生成完整的引文或书目。')
  const [options,entries]=result
  const seen=new Set(),targets=new Map()
  const bibliography=entries.map((html,i)=>{
   const papers=options.entry_ids[i].map(uid=>publications.get(String(uid)))
   if(!papers.length||papers.some(p=>!p||seen.has(p)))throw Error('文末书目与正文引用未能对应。')
   const target=papers[0].target
   for(const p of papers){seen.add(p);targets.set(p.item.id,target)}
   return {html,target,numbers:papers.flatMap(p=>[...p.numbers])}
  })
  if(seen.size!==publications.size)throw Error('有文献未能生成书目，请核对来源。')
  return {
    citations:citations.map(([cid,,html],i)=>{
      if(cid!=='c'+i||!html)throw Error('正文引用顺序异常。')
      const numbers=groups[i].map(x=>x.number)
      return {numbers,html,target:targets.get(ids.get(numbers[0]))}
    }),
    bibliography,hangingindent:!!options.hangingindent,
    entryspacing:options.entryspacing??1,linespacing:options.linespacing??1,
    secondFieldAlign:options['second-field-align']||''
  }
 }
 function plain(html){
  // Only text is sent to the preview. The detached template never enters the DOM.
  const t=document.createElement('template')
  t.innerHTML=html
  for(const node of t.content.querySelectorAll('sup')){
    node.textContent=node.textContent.replace(/[0-9]/g,c=>'⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])
  }
  for(const node of t.content.querySelectorAll('.csl-left-margin'))node.append(' ')
  return t.content.textContent.replace(/\s+/g,' ').trim()
 }
 async function preview(id){
  const paper={type:'article-journal',author:[{family:'Chen',given:'Lin'},{family:'Li',given:'Yun'},{family:'Wang',given:'Min'}],
   title:'A comparative atlas of plant cells','container-title':'Example Journal','container-title-short':'Ex. J.',
   volume:'12',issue:'3',page:'125-138',issued:{'date-parts':[[2025]]}}
  const out=await render(id,[[{number:1,docId:1}]],paper)
  return {citation:plain(out.citations[0].html),entry:plain(out.bibliography[0].html)}
 }
 async function format(id,body,refs){
  const groups=group(body,refs)
  return groups.length?render(id,groups):null
 }
 return {styles,preview,format}
})()
