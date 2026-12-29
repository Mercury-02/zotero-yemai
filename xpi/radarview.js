/* Presentation only. Rendered inside the existing panel and its import flow. */
var RadarView=({E,b,opt,flag,input,badge,hint,join,topics,enabledTopics,state:s})=>{
 const year=new Date().getFullYear();
 const clean={rKind:'all',rStrict:false,rOA:false,rJournal:'',rCites:'',rMean:'',rSort:'personal'};
 const menu=(id,label,rows)=>`<select id="${id}" aria-label="${label}">${rows.map(([v,t])=>opt(v,t,s[id])).join('')}</select>`;
 const field=(id,label,min,max,step='1')=>`<label>${label}<input type="number" id="${id}" min="${min}" max="${max}" step="${step}" value="${E(s[id])}" placeholder="不限"/></label>`;
 const dates=[[0,'不限年份'],[7,'近 7 天'],[14,'近 14 天'],[21,'近 21 天'],[30,'近 30 天'],[60,'近 60 天'],[90,'近 90 天'],[365,'近 1 年'],[1825,'近 5 年'],[3650,'近 10 年'],['years','自定年份']];
 const modes={smart:'智能扩词',precise:'精确检索',doi:'DOI 定位',topic:'按主题',trace:'引用追踪'};
 const numbers=(x,k)=>Number.isFinite(x[k])?x[k]:-1;
 function restore(o={}){
  Object.assign(s,{days:'0',rt:o.topic||'all',query:o.query||'',also:'all',rMode:'smart',rLimit:'100',since:String(year-10),until:String(year)},clean);
  if(o.v===2)Object.assign(s,{days:String(o.days),rMode:o.mode,rLimit:String(o.limit),also:o.also||'all',since:o.since||s.since,until:o.until||s.until});
 }
 function options(){
  return {v:2,query:s.query.trim(),topic:s.rt,also:s.rt==='all'?'all':s.also,days:s.days,since:s.since,until:s.until,mode:s.rMode,limit:Number(s.rLimit),page:1};
 }
 function bar(r,running){
  const extra=enabledTopics().filter(t=>t.id!==s.rt).map(t=>[t.id,'∩ '+t.name]);
  const joints=s.rt!=='all'?menu('also','同时命中的第二主题',[['all','＋ 联合主题'],...extra]):'';
  const years=s.days==='years'?field('since','从',1800,year)+field('until','至',1800,year):'';
  return `<div class="radarBar">
   <div class="row rdSearch">${input('query',s.query,'输入研究问题、布尔表达式或 DOI，也可留空按主题检索')}${menu('rMode','检索模式',[['smart','智能扩词'],['precise','精确检索']])}${b('harvest',running?'检索中…':'开始检索','primary','',running)}</div>
   <div class="row rdControls">${topics('rt',s.rt)}${joints}${menu('days','时间范围',dates)}${years}${menu('rLimit','每批显示篇数',[50,100,200,500].map(n=>[n,'每批 '+n+' 篇']))}
    <span class="push"></span>${b('preferences','来源与主题 · '+Harvest.config().sources.length,'text','search')}${b('openQueue','入库进度 →','text')}</div>
   <details class="rdGuide"><summary>${s.rMode==='smart'?'在线扩词需确认，按 API 用量计费。无密钥或取消时用本地词表。':'精确检索不调用扩词 API。支持 AND、OR、NOT、双引号、括号和 *。'}</summary>
    ${hint('所选主题须同时命中题名或摘要，主题内的关键词互为备选。智能检索默认保留命中至少一半概念的论文，可在结果中限定全部概念。')}
    ${hint('智能扩词只发送检索词和主题名。相同组合缓存 30 天，扩词费用独立于每日解读额度。留空、DOI 和显式检索式跳过模型。DOI 不限年份。')}
    ${hint('试试 ("bundle sheath" OR "Kranz anatomy") AND promoter* NOT review。使用 AND、OR、NOT 会自动切换到精确匹配。')}
   </details></div>`;
 }
 function filter(ps){
  const journal=JR.norm(s.rJournal);
  const out=ps.filter(p=>(!s.rStrict||p.radar?.coverage===1)&&(!s.rOA||p.pdf)&&
   (s.rKind==='all'||s.rKind===p.type)&&(!journal||JR.norm(p.journal).includes(journal))&&
   (!s.rCites||numbers(p,'citations')>=Number(s.rCites))&&(!s.rMean||numbers(p,'journalMean')>=Number(s.rMean)));
  const sort={personal:(a,b)=>(b.score||0)-(a.score||0),query:(a,b)=>(b.radar?.base||0)-(a.radar?.base||0),
   related:(a,b)=>(b.radar?.personal||0)-(a.radar?.personal||0),date:(a,b)=>String(b.date).localeCompare(String(a.date)),
   citations:(a,b)=>numbers(b,'citations')-numbers(a,'citations'),mean:(a,b)=>numbers(b,'journalMean')-numbers(a,'journalMean')};
  return out.sort(sort[s.rSort]||sort.personal);
 }
 function info(r){
  const plan=r.plan,trace=r.options.trace,mode=modes[r.mode]||'上次检索';
  const dates=r.from?(r.from==='1800-01-01'?'不限年份':r.from+' 至 '+r.to):'';
  const title=trace?(trace.direction==='citations'?'引用了这篇论文':'这篇论文的参考文献')+' · '+trace.seed.title:
   join([r.topic||enabledTopics().find(t=>t.id===r.options.topic)?.name,r.options.query||(!r.topic?'全部主题':'')]);
  const desc=join([mode,dates,r.model?'本机 E5 · 个人库 '+r.libraryCount+' 篇':'',r.fetched?'取回 '+r.fetched+' 条题录':'',new Date(r.time).toLocaleString('zh-CN')]);
  const price=plan?.cached?'复用缓存，未再次调用':Number.isFinite(plan?.micro)?'估算 $'+(plan.micro/1e6).toFixed(5):'请核对实际用量';
  const detail=plan?`<p>${E(plan.english)}</p>${plan.groups.map(g=>`<div class="rdTerms"><strong>${E(g.label)}</strong><span>${E(g.terms.join('  /  '))}</span></div>`).join('')}
   ${hint(plan.ok?join([plan.model,price,'含本地同义词']):'本地词表')}`:'';
  return `<div class="rdMeta">${trace?b('radarBack','← 返回上一组','small'):''}<strong>${E(title)}</strong>
   <small>${E(desc)}</small>
   <details class="rdReport" ${!r.sources.length?'open':''}><summary>${plan?plan.groups.length+' 组检索词　·　':''}${r.sources.length} 个来源响应${r.errors.length?'　·　'+r.errors.length+' 条提示':''}</summary>
    ${detail}${hint(r.sources.join('　'))}${r.errors.map(x=>hint(x)).join('')}
    ${hint('被引次数取已响应来源报告的最大值。期刊两年平均被引来自 OpenAlex，不等同于 JCR 影响因子。缺失指标不参与相应的下限筛选。')}
   </details></div>`;
 }
 function filters(r,count,running){
  const strict=r.mode==='smart'?flag('rStrict','命中全部概念',s.rStrict):'';
  return `<div class="row rdFilter">
   ${menu('rSort','排序方式',[['personal','综合 · 个人文库'],['query','检索相关性'],['related','与文库最相似'],['date','最新发表'],['citations','被引次数'],['mean','期刊两年平均被引']])}
   ${menu('rKind','文献类型',[['all','全部类型'],['article','期刊论文'],['review','综述'],['preprint','预印本'],['other','其他 / 未标注']])}
   ${strict}${flag('rOA','有全文链接',s.rOA)}
   ${b('radarFilters',s.rAdvanced?'收起筛选':'更多筛选','text')}${b('radarClear','重置','text')}
   <span class="push"></span><strong>${count} / ${r.items.length} 篇</strong>${r.more?b('radarMore','再检索一批','small','',running):''}
  </div>${s.rAdvanced?`<div class="row rdAdvanced">${input('rJournal',s.rJournal,'期刊名称')}${field('rCites','被引 ≥',0,1e9)}${field('rMean','期刊两年平均被引 ≥',0,1e5,'any')}${b('filter','应用筛选','small')}</div>`:''}`;
 }
 function evidence(p){
  const r=p.radar;if(!r)return '';
  const info=join([p.type==='review'?'综述':'',Number.isFinite(p.citations)?'被引 '+p.citations:'',Number.isFinite(p.journalMean)?'期刊两年平均被引 '+p.journalMean.toFixed(2):'']);
  const near=(r.neighbors||[]).map(n=>{try{
   const it=JR.fromKey(n);return it&&!it.deleted?b('show',JR.field(it,'title'),'text',it.id):'';
  }catch{return ''}}).filter(Boolean);
  const why=r.evidence?.map(x=>x.label+' · '+x.term+'（'+(x.inTitle?'题名':'摘要')+'）').join('　')||'';
  return `<div class="rdEvidence">${r.matched.length?`<span title="${E(why)}">命中　${E(r.matched.join(' · '))}</span>`:''}<small>${E(info)}</small></div>
   ${near.length?`<details class="rdRelated"><summary>文库相近论文 · ${near.length}</summary>${near.join('')}</details>`:''}`;
 }
 function graph(i){
  return Harvest.config().sources.some(id=>['openalex','scholar'].includes(id))?
   b('references','参考文献','text',i)+b('citations','引用它的论文','text',i):'';
 }
 return {restore,bar,options,info,filter,filters,evidence,graph,reset:()=>Object.assign(s,clean)};
};
