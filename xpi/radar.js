/* The manual radar is independent of the daily rotation and its cost ledger. */
var Radar=(()=>{
 'use strict';
 const H=Harvest.kit, Q=RadarQuery;
 const unique=xs=>[...new Set(xs.filter(Boolean))];
 const explicit=q=>/["“”「」„()*]|\b(?:and|or|not)\b/i.test(q.normalize('NFKC'));
 const planPath=()=>PathUtils.join(PathUtils.profileDir,'jun-radar','expansion-v1.json');
 const valid=p=>p?.ok&&typeof p.english==='string'&&Array.isArray(p.groups)&&p.groups.length>0&&p.groups.length<=6&&
   p.groups.every(g=>typeof g.label==='string'&&g.terms?.length&&Array.isArray(g.terms)&&g.terms.every(t=>typeof t==='string'&&t.length<=120));
 async function expand(query,topic,report){
  const path=planPath(),now=Date.now();
  let cache=[];
  try{
   const xs=JSON.parse(await IOUtils.readUTF8(path));
   cache=xs.filter(x=>now-x.time<30*86400000&&valid(x.plan)).slice(0,32);
  }catch{}
  const hit=cache.find(x=>x.query===query&&x.topic===topic);
  if(hit)return {...hit.plan,cached:true};
  report('正在扩展中英文检索词…');
  let plan;
  try{plan=await LocalRuntime.radar('--radar-expand',{query,topic})}
  catch{return {error:'扩词组件未返回回执，请核对用量。未自动重试。'}}
  if(!valid(plan))return {error:plan?.error||'扩词结果无效。'};
  try{await IOUtils.writeUTF8(path,JSON.stringify([{time:now,query,topic,plan},...cache.slice(0,31)]),{tmpPath:path+'.tmp'})}catch{return {...plan,noCache:true}}
  return plan;
 }
 function enhance(query,plan){
  const parsed=Q.smart(query,null),local=parsed.clauses;
  if(!valid(plan))return {error:plan?.error,groups:local.map((g,i)=>({
   label:parsed.aliases[i]?.find(t=>/\p{Script=Han}/u.test(t)&&Q.normalize(query).includes(t))||g[0],
   terms:g,aliases:parsed.aliases[i]||g
  }))};
  return {...plan,groups:plan.groups.map(group=>{
   const base=unique(group.terms.map(Q.normalize));
   const additions=local.filter(g=>g.some(t=>base.includes(t)));
   const label=Q.smart(group.label,null).clauses;
   if(label.length===1&&label[0].length>1)additions.push(label[0]);
   const extra=unique(additions.flat());
   const terms=unique([base[0],...extra,...base]).slice(0,12);
   const aliases=unique([...terms,...parsed.aliases.filter(g=>g.some(t=>terms.includes(t))).flat().filter(t=>/\p{Script=Han}/u.test(t))]);
   return {label:group.label,terms,aliases};
  })};
 }
 function context(o){
  if(typeof o.query!=='string'||o.query.length>180)throw Error('请将检索词缩短至 180 字符以内。');
  const normalized=o.query.normalize('NFKC');
  const doiURL=/^https?:\/\/(?:dx\.)?doi\.org\/10\.\d{4,9}\/[^\s?#]+$/i.test(normalized);
  if(H.sensitive(doiURL?normalized.replace(/^https?:\/\//i,''):normalized))
   throw Error('检索词疑似包含密钥、邮箱、网址或文件位置。只支持单独输入 DOI 链接。');
  const c=H.searchContext({...o,topic:o.trace?'all':o.topic,query:o.trace?'':o.query});
  if(c.doi&&!/^(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi\s*:\s*)?10\.\d{4,9}\/\S+$/i.test(o.query.trim()))
   throw Error('请单独输入 DOI 或其链接，不能和其他检索词混用。');
  c.page=Math.max(1,Number(o.page)||1);
  if(!Number.isInteger(c.page)||c.page>20)throw Error('已达到本次翻页上限，请缩小年份范围。');
  c.limit=[50,100,200,500].includes(Number(o.limit))?Number(o.limit):100;
  c.picks=c.selected?[c.selected]:[];
  if(o.also&&o.also!=='all'&&!o.trace){
   const t=c.rules.find(t=>t.id===o.also);
   if(!t)throw Error('联合主题已停用，请重新选择。');
   if(!c.selected)throw Error('请先选择第一个研究主题。');
   if(c.selected===t)throw Error('请选择两个不同的研究主题。');
   c.picks.push(t);
  }
  if(o.trace||c.doi||String(o.days)==='0')c.start='1800-01-01';
  else if(o.days==='years'){
   const year=Number(c.end.slice(0,4)),a=Number(o.since),b=Number(o.until);
   if(!Number.isInteger(a)||!Number.isInteger(b)||a<1800||a>b||b>year)throw Error('起止年份应在 1800 年至今年之间，且起始年不能晚于截止年。');
   c.start=a+'-01-01';if(b<year)c.end=b+'-12-31';
  }
  c.smart=!!(o.query&&!c.doi&&!o.trace&&o.mode!=='precise'&&!explicit(o.query));
  c.signature=JSON.stringify([o.query,c.picks.map(t=>t.id),o.mode,o.days,o.since,o.until,o.limit,o.trace||null,[...c.enabled],c.rules.map(t=>[t.id,t.name,t.terms,t.plant])]);
  return c;
 }
 function select(p,c){
  const body=p.title+' '+p.abstract;
  const hits=H.classify(p,{...c,selected:null,custom:false});
  const main=c.picks[0]&&hits.find(x=>x.id===c.picks[0].id)||hits[0];
  if(c.picks.some(t=>!hits.some(x=>x.id===t.id)))return false;
  if(c.doi&&p.doi!==c.doi)return false;
  if(c.match&&!c.match.match(body))return false;
  if(!c.trace&&!c.doi&&!c.match&&!main)return false;
  const coverage=c.match?.coverage(body)??1;
  const title=c.match?.titleScore(p.title)??(c.trace||c.doi?1:Math.min(1,Number(main?.score||0)/60));
  const evidence=c.groups.filter(g=>g.test.match(body)).map(g=>({
   label:g.label,term:g.terms.find(t=>g.termsTest.get(t).match(p.title))||g.terms.find(t=>g.termsTest.get(t).match(body))||g.label,
   inTitle:g.test.match(p.title)
  }));
  const matched=evidence.map(g=>g.label);
  const anchors=c.groups.slice(0,2);
  const emphasis=anchors.length?anchors.filter(g=>g.test.match(p.title)).length/anchors.length:title;
  p.topic=main?.id||'custom';p.topics=hits.map(t=>t.id);p.terms=main?.terms||matched;
  p.pdf=p.pdfs[0]||'';
  const review=/\breview\b|meta.analysis/i.test(p.kind)||/\b(a review|systematic review|meta.analysis)\b/i.test(p.title);
  p.type=p.preprint?'preprint':review?'review':/\b(article|journalarticle|research)\b/i.test(p.kind)?'article':'other';
  // Favor contiguous passages from the question, e.g. a tissue and its
  // expression specificity in the title rather than unrelated mentions.
  const normalized=' '+Q.normalize(p.title)+' ';
  let continuity=0;
  for(const fragment of c.phrases||[]){
   if(normalized.includes(fragment.key)){continuity=fragment.weight;break}
  }
  p.radar={coverage,title,emphasis,continuity,matched,evidence,neighbors:[]};
  return true;
 }
 const clamp=n=>Math.min(1,Math.max(0,n));
 function score(p,row){
  const r=p.radar;
  const relevant=clamp(((row?.query||0)-.72)/.17);
  const personal=clamp(((row?.personal||0)-.76)/.21);
  // Bounded bonuses: citation count, publication age and library proximity
  // cannot by themselves outweigh a strong thematic and lexical match.
  const cited=clamp(Math.log1p(p.citations||0)/Math.log(301));
  const year=Number(p.date.slice(0,4)),fresh=clamp(1-(new Date().getFullYear()-year)/20);
  r.query=row?.query||0;r.personal=row?.personal||0;r.neighbors=row?.neighbors||[];
  r.base=+(36*r.coverage+9*r.title+8*r.emphasis+7*r.continuity+22*relevant+3*cited+2*fresh).toFixed(3);
  p.score=+(r.base+13*personal).toFixed(3);
 }
 const compare=(a,b)=>b.score-a.score||b.date.localeCompare(a.date)||a.title.localeCompare(b.title);
 async function search(o,progress,prev){
  const report=msg=>{try{progress?.(msg)}catch{}};
  const c=context(o),warnings=[],topic=c.picks.map(t=>t.name).join(' + ');
  const continuing=c.page>1;
  if(continuing&&(!prev||!prev.more||prev.signature!==c.signature||prev.page+1!==c.page))throw Error('条件已变更，请重新开始检索。');
  if(continuing){c.cursors=prev.next;c.start=prev.from;c.end=prev.to}
  c.trace=o.trace;
  let plan=null;
  if(c.smart){
   if(continuing)plan=prev.plan;
   else plan=enhance(o.query,await expand(o.query,topic.slice(0,80),report));
   if(!plan?.ok)warnings.push((plan?.error||'本机词表已启用。')+' 已使用本地扩词。');
   if(plan?.noCache)warnings.push('扩词缓存写入失败，下次查询可能再次计费。');
   c.match=Q.smart(o.query,{groups:plan.groups.map(g=>({...g,terms:g.aliases||g.terms}))});
  }else if(o.query&&!c.doi&&!o.trace)c.match=Q.parse(o.query);
  c.groups=(plan?.groups||[]).map(g=>({...g,test:Q.smart('group',{groups:[{...g,terms:g.aliases||g.terms}]}),
   termsTest:new Map(g.terms.map(t=>[t,Q.smart('term',{groups:[{terms:[t]}]})]))}));
  const keywords=Q.normalize(plan?.english||'').split(' ');
  c.phrases=[];
  for(let n=Math.min(6,keywords.length);n>=2;n--)for(let j=0;j+n<=keywords.length;j++){
   const words=keywords.slice(j,j+n);
   if(words.some(w=>/^(of|the|in|a|for|and|or|to|by|with)$/.test(w)))continue;
   c.phrases.push({key:' '+words.join(' ')+' ',weight:n/6});
  }
  const text=o.trace?.seed.title||plan?.english||[o.query,topic,c.match?.clauses.map(g=>g[0]).join(' ')].filter(Boolean).join(' · ');
  c.deadline=Date.now()+47000;
  report(o.trace?'正在读取引用关系…':'正在检索公开数据库…');
  const raw=continuing&&!o.trace&&!Object.keys(c.cursors||{}).length?{items:[],sources:[],errors:[],more:false}:o.trace?await RadarGraph.trace(c,o.trace.seed,o.trace.direction,c.page):await RadarSources.fetch(c,report);
  if(continuing&&Object.keys(c.cursors||{}).length&&!raw.sources.length&&raw.errors.length)throw Error('下一批未取回，已保留当前结果。'+raw.errors.join('　'));
  const errors=[...warnings,...(continuing?prev.errors:[]),...raw.errors];
  report('正在去重并核对标题、摘要和主题…');
  // Merge new evidence before rechecking NOT, topic restrictions and dates.
  // Do not mutate the previous view in case this request fails.
  const old=continuing?[...prev.items,...(prev.pending||[])]:[];
  const byAlias=new Map(),kept=new Set(old);
  for(const p of old)for(const key of p.aliases)byAlias.set(key,p);
  const incoming=H.deduplicate(raw.items,c).map(p=>{
   for(const q of unique(p.aliases.map(id=>byAlias.get(id)))){
    if(kept.delete(q))p=H.merge({...q},p);
   }
   return p;
  });
  let papers=incoming.filter(p=>select(p,c));
  for(const p of papers)score(p);
  papers.sort(compare);
  const matched=papers.length;
  const extra=papers.slice(500,2000);
  papers=papers.slice(0,500);
  if(matched>500)errors.push('本批命中 '+matched+' 篇，已优先对前 500 篇做语义排序。可细分年份继续查找。');
  let libraryCount=0,model='';
  if(papers.length){
   const metrics=(async()=>{
    try{return await RadarGraph.metrics({...c,deadline:Date.now()+12500},papers)}
    catch{return ['期刊被引指标暂不可用。']}
   })();
   try{
    report('准备个人文库索引…');
    let library=[];
    try{library=await RadarLibrary.collect(text)}
    catch{errors.push('个人库读取失败，本次只按检索内容排序。')}
    report('本机语义排序　'+papers.length+' 篇候选 · '+library.length+' 篇个人文献，首次索引可能需要约一分钟');
    const items=papers.map(p=>({title:p.title,doi:p.doi,abstract:p.abstract.slice(0,450).replace(/[\ud800-\udbff]$/,'')}));
    const output=await LocalRuntime.radar('--radar-rank',{query:text,items,library});
    if(!output?.ok||output.rows?.length!==papers.length)throw Error();
    libraryCount=output.count;model=output.model;
    papers.forEach((p,i)=>score(p,output.rows[i]));
   }catch{errors.push('本机语义引擎未完成计算，已按概念命中和题名排序。')}
   report('正在核对期刊和被引信息…');
   errors.push(...await metrics);
  }
  papers.sort(compare);
  const all=[...kept,...papers,...extra].sort(compare);
  const cap=Math.min(2000,c.limit*c.page);
  // Already visible rows stay available even when stronger new hits arrive.
  const oldKeys=new Set(continuing?prev.items.flatMap(p=>p.aliases):[]);
  const visible=new Set(all.filter(p=>p.aliases.some(k=>oldKeys.has(k))));
  for(const p of all){if(visible.size>=cap)break;visible.add(p)}
  const items=all.filter(p=>visible.has(p)),pending=all.filter(p=>!visible.has(p)).slice(0,2000-items.length);
  if(all.length>2000)errors.push('当前检索限 2,000 条，请按年份拆分检索。');
  return {items,pending,errors:unique(errors),sources:unique([...(continuing?prev.sources:[]),...raw.sources]),
   query:o.query,topic,from:c.start,to:c.end,mode:o.trace?'trace':c.doi?'doi':c.smart?'smart':c.match?'precise':'topic',
   plan,model:model||(continuing?prev.model:''),libraryCount:libraryCount||(continuing?prev.libraryCount:0),page:c.page,
   fetched:(continuing?prev.fetched:0)+raw.items.length,signature:c.signature,next:raw.next||{},
   more:c.page<20&&items.length<2000&&(raw.more||pending.length>0)};
 }
 function identifiers(p){
  return [p.doi,p.pmid&&'pmid:'+p.pmid,p.pmcid,!p.doi&&!p.pmid&&!p.pmcid&&p.id].filter(Boolean);
 }
 function reselection(prior,items){
  const seen=new Set([...prior].flatMap(identifiers));
  return new Set(items.filter(p=>identifiers(p).some(k=>seen.has(k))));
 }
 return {search,expand,context,enhance,explicit,select,score,compare,reselection};
})();
