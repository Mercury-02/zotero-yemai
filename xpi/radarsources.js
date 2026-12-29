/* Interactive retrieval only. Each provider receives public search terms;
 * no profile identifiers, vectors, notes or local library entries. */
var RadarSources=(()=>{
 'use strict';
 const H=Harvest.kit, uniq=xs=>[...new Set(xs.filter(Boolean))];
 function terms(c,style='',wide=false){
  const pre=style==='ep'?'TITLE_ABS:':style==='ar'?'all:':'',post=style==='pm'?'[tiab]':'';
  const group=xs=>H.expr(xs,pre,post);
  const groups=c.match?.clauses||[];
  const topic=c.picks.map(t=>RadarQuery.topic(t).clauses[0]);
  const max=style==='oa'?4:6;
  let expr='';
  if(c.doi)return 'DOI:"'+c.doi+'"';
  if(c.smart){
   // Preserve the two strongest anchors for the broader, complementary query.
   // Limit endpoint syntax length without weakening our local verification.
   const keep=wide?groups.slice(0,2):groups;
   expr=keep.map(g=>group(g.slice(0,max))).join(' AND ');
   if(wide&&groups.length>2)expr+=' AND '+group(uniq(groups.slice(2).flatMap(g=>g.slice(0,4))));
  }else if(c.match)expr=c.match.expression(pre,post);
  for(const ts of topic){
   if(groups.some(g=>g.length&&g.every(k=>ts.includes(k))))continue;
   const next=group(ts.slice(0,expr?max:14));
   if(!expr||encodeURIComponent(expr+next).length<1450)expr=expr?'('+expr+') AND '+next:next;
  }
  if(!expr)expr=group(uniq(c.rules.flatMap(t=>t.terms.slice(0,3))));
  if(encodeURIComponent(expr).length>1590){
   const choices=groups.length?groups:topic.length?topic:c.rules.map(t=>t.terms);
   const words=uniq(choices.flatMap(g=>g.slice(0,2))).slice(0,8);
   while(words.length>1&&encodeURIComponent(group(words)).length>1500)words.pop();
   expr=group(words);
  }
  return expr;
 }
 function simple(c){
  const first=c.match?.clauses.map(g=>g[0])||[];
  return uniq([...first,...c.picks.filter(t=>!t.terms.some(k=>first.includes(RadarQuery.normalize(k)))).map(t=>t.terms[0])]);
 }
 async function fetch(c,report){
  const jobs=[],raw=[],sources=[],errors=[],next={},seen=c.cursors;
  const job=(id,run)=>{
   if(c.enabled.has(id)&&(!seen||Object.hasOwn(seen,id)))jobs.push({id,run,name:Harvest.sources.find(x=>x.id===id).name});
  };
  const add=xs=>raw.push(...xs);
  const size=Math.min(100,Math.max(40,c.limit));
  const step=(id,n,total)=>{if(n>=total&&!c.doi)next[id]=c.page+1};
  const dates=c.start+':'+c.end;
  job('europe',async()=>{
   const cursors=seen?.europe||((c.smart&&c.match.clauses.length>=3)?['*','*']:['*']);
   const after=[];
   for(const [i,cursor] of cursors.entries()){
    if(!cursor)continue;
    if(i)await H.delay(360);
    const text=terms(c,'ep',i>0);
    const response=await H.get(c,H.europeURL,{query:'('+text+') AND FIRST_PDATE:['+c.start+' TO '+c.end+']',
      format:'json',resultType:'core',pageSize:size,cursorMark:cursor});
    const rows=H.europeRows(response);
    add(rows);
    if(!c.doi&&response.nextCursorMark&&response.nextCursorMark!==cursor&&response.hitCount>size*c.page){
     after[i]=response.nextCursorMark;next.europe=after;
    }
   }
  });
  job('openalex',async()=>{
   const filter=c.doi?'doi:'+c.doi:'from_publication_date:'+c.start+',to_publication_date:'+c.end;
   const search=c.doi?'':terms(c,'oa',true);
   // OpenAlex rejects wildcards on its default stemmed field (HTTP 400).
   const field=search.includes('*')?'search.exact':'search';
   const obj=await H.get(c,'https://api.openalex.org/works',{
    ...(search?{[field]:search}:{}),filter:filter+',is_retracted:false',page:c.page,per_page:size,
    select:'id,title,publication_date,doi,ids,type,authorships,abstract_inverted_index,primary_location,best_oa_location,biblio,language,cited_by_count'});
   add(H.openRows(obj));
   if(obj.meta?.count>size*c.page&&!c.doi)next.openalex=c.page+1;
  });
  job('pubmed',async()=>{
   const rows=await H.pubmed(c.doi?c:{...c,pubTerm:terms(c,'pm',true),pubStart:50*(c.page-1)});
   add(rows);step('pubmed',rows.length,50);
  });
  job('crossref',async()=>{
   const base='https://api.crossref.org/works',n=Math.min(size,65);
   const words=simple(c);
   const kw=words.length?words.join(' '):c.topicOrder[(c.page-1)%c.topicOrder.length].terms[0];
   const obj=c.doi?await H.get(c,base+'/'+encodeURIComponent(c.doi)):
    await H.get(c,base,{filter:'from-pub-date:'+c.start+',until-pub-date:'+c.end+',type:journal-article',
     'query.bibliographic':kw.replace(/\*/g,''),rows:n,offset:(c.page-1)*n,
     select:'title,published-online,published,container-title,author,abstract,DOI,volume,issue,page,ISSN,is-referenced-by-count,type'});
   const rows=H.crossRows(obj,c.doi);
   add(rows);step('crossref',rows.length,n);
  });
  job('scholar',async()=>{
   const base='https://api.semanticscholar.org/graph/v1/paper/';
   const fields='title,externalIds,publicationDate,authors,abstract,openAccessPdf,url,venue,citationCount,publicationTypes';
   const qs=c.match?.clauses||[uniq((c.picks.length?c.picks:c.rules).flatMap(t=>t.terms.slice(0,3)))];
   const query=qs.slice(0,3).map(g=>'('+g.slice(0,6).map(w=>'"'+w+'"').join(' | ')+')').join(' + ');
   const obj=c.doi?{data:[await H.get(c,base+'DOI:'+encodeURIComponent(c.doi),{fields})]}:
    await H.get(c,base+'search/bulk',{query,publicationDateOrYear:dates,fields,...(seen?.scholar?{token:seen.scholar}:{})});
   add(H.required(obj.data).slice(0,1000).map(x=>({source:'Semantic Scholar',title:x.title,date:x.publicationDate,doi:x.externalIds?.DOI,
    pmid:x.externalIds?.PubMed,pmcid:x.externalIds?.PubMedCentral,journal:x.venue,url:x.url,citations:x.citationCount,
    kind:x.publicationTypes?.join(' '),abstract:x.abstract,authors:x.authors?.map(a=>a.name),pdfs:[x.openAccessPdf?.url]})));
   if(obj.token&&typeof obj.token==='string')next.scholar=obj.token;
  });
  if(!c.doi){
   if(c.match||c.arxivTopics.length)job('arxiv',async()=>{
    const rows=await H.arxiv({...c,arxivTerm:terms(c,'ar',true),arxivStart:(c.page-1)*45});
    add(rows);step('arxiv',rows.length,45);
   });
   if(!c.match||c.restricted){
    job('biorxiv',()=>H.biorxiv(c,!c.match&&c.picks.length&&c.picks.every(t=>t.plant||/^T0[1-5]$/.test(t.preset))?'plant_biology':'',add));
    for(const [name,url] of Object.entries(H.feeds))job(H.feedID(name),async()=>add(await H.rss(c,name,url)));
   }
  }
  if(!jobs.length)throw Error('当前检索没有可用来源。请检查来源设置。');
  let index=0,done=0;
  const worker=async()=>{
   while(index<jobs.length){
    const {run,name}=jobs[index++];
    report('检索 '+name+'　'+done+' / '+jobs.length+'　已取回 '+raw.length+' 条题录');
    const before=raw.length;
    try{await run();sources.push(name)}
    catch(e){
     errors.push(name+' · '+H.labelError(e));
     if(raw.slice(before).some(p=>p.source===name))sources.push(name);
    }
    done++;
   }
  };
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},worker));
  return {items:raw,sources,errors,next,more:!!Object.keys(next).length};
 }
 return {fetch,terms};
})();
