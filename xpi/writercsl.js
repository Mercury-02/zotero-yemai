/* One-way, local citation cache. Never read drafts, attachment paths or PDF contents. */
var WriterCSL=(()=>{
  'use strict';
  const inFlight=new Map();
  const fields=[
    'title','title-short','original-title','volume-title','container-title','container-title-short',
    'journalAbbreviation','volume','issue','page','page-first','article-number','number','edition',
    'part-number','part-title','chapter-number','section','number-of-pages','number-of-volumes',
    'collection-title','collection-number','publisher','publisher-place','original-publisher',
    'original-publisher-place','event-title','event-place','genre','medium','status','version',
    'language','authority','DOI','PMID','PMCID','ISSN','ISBN'
  ];
  const roles=[
    'author','editor','translator','container-author','collection-editor','original-author',
    'reviewed-author','chair','contributor','director','organizer','composer','performer',
    'producer','executive-producer','host','guest','interviewer','narrator','recipient',
    'series-creator','script-writer'
  ];
  const nameFields=['family','given','literal','suffix','dropping-particle','non-dropping-particle'];
  const printArticles=new Set(['article-journal','article-magazine','article-newspaper']);

  function value(x) {
    if(typeof x==='number'&&Number.isFinite(x))return x;
    if(typeof x!=='string')return;
    const text=x.trim();
    if(!text||/^(?:file:|[a-z]:[\\/]|\\\\|\/(?:home|Users)\/)/i.test(text))return;
    return text;
  }
  function pick(source,keys){
    const out={};
    for(const key of keys){
      const v=value(source?.[key]);
      if(v!==undefined)out[key]=v;
    }
    return out;
  }
  function creator(person){
    const out=pick(person,nameFields);
    if(!out.literal&&!out.family&&!out.given)return null;
    for(const key of ['comma-suffix','static-ordering']){
      if(typeof person[key]==='boolean')out[key]=person[key];
    }
    return out;
  }
  function date(d){
    if(!d||typeof d!=='object')return;
    const out=pick(d,['season','literal','raw']);
    const parts=d['date-parts'];
    if(Array.isArray(parts)&&parts.length&&parts.length<=2&&parts.every(row=>
       Array.isArray(row)&&row.length>=1&&row.length<=3&&
       row.every(n=>Number.isSafeInteger(n)||typeof n==='string'&&/^-?\d+$/.test(n)))){
      out['date-parts']=parts.map(row=>row.slice());
    }
    if(typeof d.circa==='boolean')out.circa=d.circa;
    if(out['date-parts']||out.literal||out.raw)return out;
  }
  function abbreviator(){
    // Zotero's dictionaries include both whole journal titles and individual
    // words. Resolve missing abbreviations once per distinct journal.
    const short=Object.create(null),table={default:{'container-title':short}};
    let available=typeof Zotero.Cite?.getAbbreviation==='function';
    return title=>{
      if(!available||typeof title!=='string')return;
      if(!Object.hasOwn(short,title)){
        try{Zotero.Cite.getAbbreviation('',table,'default','container-title',title)}
        catch{available=false;return}
      }
      if(short[title]!==title)return value(short[title]);
    };
  }
  function metadata(raw,id,abbreviate){
    if(!raw||typeof raw.type!=='string'||!/^[a-z][a-z_-]*$/.test(raw.type))throw Error('CSL type');
    const row={id,type:raw.type,...pick(raw,fields)};
    for(const role of roles){
      if(!Array.isArray(raw[role]))continue;
      const people=raw[role].map(creator).filter(Boolean);
      if(people.length)row[role]=people;
    }
    for(const k of ['issued','original-date','submitted','event-date']){
      const v=date(raw[k]);if(v)row[k]=v;
    }
    if(!row['container-title-short']){
      const shorter=row.journalAbbreviation||
        (printArticles.has(row.type)&&abbreviate(row['container-title']));
      if(shorter)row['container-title-short']=shorter;
    }
    // Keep links for online-only publications. Omit database landing pages
    // and retrieval timestamps when a print-style citation is sufficient.
    if(!(printArticles.has(row.type)&&(row.page||row.DOI||row['article-number']))&&typeof raw.URL==='string'){
      try{
        const url=new URL(raw.URL);
        if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password){
          row.URL=url.href;
          const accessed=date(raw.accessed);if(accessed)row.accessed=accessed;
        }
      }catch{}
    }
    return row;
  }

  function styleID(uri,used){
    const slug=/^https?:\/\/(?:www\.)?zotero\.org\/styles\/([a-z0-9][a-z0-9-]{0,149})\/?$/i.exec(uri)?.[1]?.toLowerCase();
    if(slug&&!used.has(slug))return slug;
    // A non-Zotero URI can be a local path. Only persist a stable opaque label.
    const base='custom-'+Zotero.Utilities.Internal.md5(uri);
    let id=base,n=1;
    while(used.has(id))id=base+'-'+(++n);
    return id;
  }
  function styleRecord(style,used,xmlByID){
    const uri=style.styleID;
    if(typeof uri!=='string'||!uri||!style.title)return;
    let parent=style;
    const seen=new Set();
    while(parent.source){
      if(seen.has(parent.styleID))return;
      seen.add(parent.styleID);
      parent=Zotero.Styles.get(parent.source);
      if(!parent)return;
    }
    if(parent.class!=='in-text'||!parent.hasBibliography)return;
    let xml=xmlByID.get(parent.styleID);
    if(!xml){
      xml=parent.getXML();
      if(typeof xml!=='string'||!/<(?:\w+:)?style[\s>]/.test(xml))return;
      xmlByID.set(parent.styleID,xml);
    }
    const category=style.categories||parent.categories;
    const format=typeof category==='string'?category:'';
    const id=styleID(uri,used);
    used.add(id);
    return {id,title:style.title,format,xml,locale:style.locale||parent.locale||''};
  }

  function hasPDF(item,uid){
    if(!item||item.deleted||item.libraryID!==uid||!item.isRegularItem())return false;
    return item.getAttachments().some(id=>{
      try{
        const a=Zotero.Items.get(id);
        return a&&!a.deleted&&a.libraryID===uid&&a.parentItemID===item.id&&a.isPDFAttachment();
      }catch{return false}
    });
  }
  async function build(folder){
    const uid=Zotero.Libraries.userLibraryID;
    await Zotero.Styles.init();
    await Zotero.Libraries.get(uid).waitForDataLoad('item');
    const styles=Zotero.Styles.getVisible();
    // The fourth argument requests IDs only, avoiding a second array of
    // materialized objects for the whole library. Child notes are unnecessary.
    const parents=await Zotero.Items.getAll(uid,true,false,true);
    await IOUtils.makeDirectory(folder,{createAncestors:true,ignoreExisting:true});
    const dest=PathUtils.join(folder,'writer-csl.json');
    const tmp=dest+'.'+Services.uuid.generateUUID().toString().slice(1,-1)+'.tmp';
    const counts={styles:0,items:0,skipped:0};
    const used=new Set(),xmlByID=new Map(),abbreviate=abbreviator();
    let next=Date.now()+15;
    let buffer='';
    async function flush(){
      await IOUtils.writeUTF8(tmp,buffer,{mode:'append'});
      buffer='';
    }
    async function tick(){
      if(buffer.length>=512*1024)await flush();
      if(Date.now()>=next){
        await new Promise(resolve=>setTimeout(resolve,0));
        next=Date.now()+15;
      }
    }
    try{
      await IOUtils.writeUTF8(tmp,'{"schema":1,"styles":[',{mode:'create'});
      for(const style of styles){
        try{
          const record=styleRecord(style,used,xmlByID);
          if(record){
            const encoded=JSON.stringify(record);
            buffer+=(counts.styles?',':'')+encoded;
            counts.styles++;
          }
        }catch{counts.skipped++}
        await tick();
      }
      xmlByID.clear();
      buffer+='],"items":{';
      for(const candidate of parents){
        try{
          const item=typeof candidate==='number'?Zotero.Items.get(candidate):candidate;
          if(hasPDF(item,uid)&&/^[A-Z0-9]{8}$/.test(item.key)){
            const id=uid+'/'+item.key;
            const raw=await Zotero.Utilities.Item.itemToCSLJSON(item);
            const encoded=JSON.stringify(metadata(raw,id,abbreviate));
            buffer+=(counts.items?',':'')+JSON.stringify(id)+':'+encoded;
            counts.items++;
          }
        }catch{counts.skipped++}
        await tick();
      }
      buffer+='}}';
      await flush();
      // A failed conversion or disk error leaves the previous file intact.
      await IOUtils.move(tmp,dest,{noOverwrite:false});
      return counts;
    }finally{
      await IOUtils.remove(tmp,{ignoreAbsent:true}).catch(()=>{});
    }
  }
  return {
    async refresh(dataDir){
      if(!inFlight.has(dataDir)){
        inFlight.set(dataDir,build(dataDir).finally(()=>inFlight.delete(dataDir)));
      }
      return inFlight.get(dataDir);
    }
  };
})();
