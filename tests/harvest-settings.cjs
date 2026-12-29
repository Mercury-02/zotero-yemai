// node tests/harvest-settings.cjs — synthetic preferences, fixtures and transport only.
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const code=fs.readFileSync(path.join(__dirname,"../xpi/harvest.js"),"utf8");
const plain=x=>JSON.parse(JSON.stringify(x));
const key="harvest.settings", now=new Date();
const date=new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())).toISOString().slice(0,10);
const id="U1777777777000", doi="10.1234/wave", title="Detection of gravitational waves";
const extra={id,name:"  天体物理  ",terms:" gravitational waves， 引力波；Gravitational waves\n "};
const requests=[],prefs=new Map(),blocked=new Set();
let saves=0;
const JR={
  configure(k,v){assert.equal(k,key);prefs.set(k,v)},
  readPref(k,d){assert.equal(k,key);return prefs.get(k)??d}
};
const Services={prefs:{savePrefFile(file){assert.equal(file,null);saves++}}};
const article=(name=title,d=doi)=>({title:name,firstPublicationDate:date,doi:d,id:"123",source:"MED"});
let europe=[article()];
const xml=(text="",children={})=>({textContent:text,getElementsByTagNameNS:(_,k)=>children[k]||[]});
class DOMParser {
  parseFromString(tag) {
    const atom=tag==="feed";
    const entry=xml("",{title:[xml(title)],date:[xml(date)],published:[xml(date)],doi:[xml(doi)],
      id:[xml("https://arxiv.org/abs/2411.12345v1")]});
    return {...xml("",{[atom?"entry":"item"]:[entry]}),documentElement:{localName:tag}};
  }
}
const Zotero={Promise:{delay:async()=>{}},HTTP:{async request(method,url,opt){
  const u=new URL(url);
  requests.push(u);
  assert.equal(method,"GET");assert.equal(opt.anon,true);assert.equal(opt.followRedirects,false);
  if(blocked.has(u.hostname))throw {status:429};
  const json=obj=>({status:200,responseText:JSON.stringify(obj)});
  switch(u.hostname){
    case "www.ebi.ac.uk":return json({resultList:{result:europe}});
    case "api.crossref.org":{
      const item={title:[title],DOI:doi,published:{"date-parts":[date.split("-").map(Number)]}};
      return json({message:u.pathname==="/works"?{items:[item]}:item});
    }
    case "eutils.ncbi.nlm.nih.gov":
      if(u.pathname.endsWith("esearch.fcgi"))return json({esearchresult:{idlist:["123"]}});
      return json({result:{"123":{uid:"123",title,epubdate:date,articleids:[{idtype:"doi",value:doi}]}}});
    case "api.openalex.org":return json({results:[{title,publication_date:date,doi}]});
    case "api.semanticscholar.org":{
      const item={title,publicationDate:date,externalIds:{DOI:doi}};
      return json(u.pathname.endsWith("/bulk")?{data:[item]}:item);
    }
    case "api.biorxiv.org":return json({collection:[{title,date,doi:"10.1101/fixture"}]});
    case "export.arxiv.org":return {status:200,responseText:"feed"};
    case "onlinelibrary.wiley.com":case "www.frontiersin.org":return {status:200,responseText:"rss"};
    default:throw Error("Unexpected host "+u.hostname);
  }
}}};
function boot(){
  const env={JR,Services,Zotero,DOMParser};
  vm.runInNewContext(code,env);
  return env.Harvest;
}
const H=boot();
const hosts={
  europe:"www.ebi.ac.uk",crossref:"api.crossref.org",pubmed:"eutils.ncbi.nlm.nih.gov",
  openalex:"api.openalex.org",scholar:"api.semanticscholar.org",biorxiv:"api.biorxiv.org",
  arxiv:"export.arxiv.org","rss-new-phytologist":"onlinelibrary.wiley.com",
  "rss-the-plant-journal":"onlinelibrary.wiley.com","rss-frontiers-in-plant-science":"www.frontiersin.org"
};
const expectOnly=source=>{
  assert.ok(requests.length>0);
  assert.ok(requests.every(u=>u.hostname===hosts[source]),requests.map(String).join(", "));
  if(source.startsWith("rss-"))assert.equal(requests.length,1);
  if(source==="rss-new-phytologist")assert.ok(requests[0].pathname.includes("14698137"));
  if(source==="rss-the-plant-journal")assert.ok(requests[0].pathname.includes("1365313x"));
};
async function search(opts) {
  requests.length=0;
  return H.search(opts);
}
(async()=>{
  const first=H.config();
  assert.equal(H.sources.length,10);
  assert.deepEqual(plain(first.sources),Array.from(H.sources,s=>s.id));
  assert.deepEqual(plain(first.topics),plain(H.presets));
  assert.deepEqual(plain(first.enabled),Array.from(H.presets,t=>t.id));
  first.topics[0].terms[0]="mutated";
  assert.equal(H.presets[0].terms[0],"C4 photosynthesis");
  assert.equal(H.topics[0].terms[0],"C4 photosynthesis");
  await search({query:doi});
  assert.deepEqual(requests.map(u=>u.hostname).sort(),[hosts.europe,hosts.crossref].sort());
  assert.equal(saves,0);
  const value={sources:["europe","europe"],topics:[...H.presets,extra],enabled:[id]};
  const normalized=H.validate(value);
  assert.deepEqual(plain(normalized.topics.at(-1)),
    {id,name:"天体物理",plant:false,terms:["gravitational waves","引力波"],weight:10});
  assert.deepEqual(plain(normalized.sources),["europe"]);
  assert.equal(saves,0);
  for(const change of [
    {sources:[]},{sources:["https://example.org"]},{enabled:[]},{enabled:["U999"]},
    {topics:[extra,extra]},...[
      {name:""},{id:"bad"},{terms:[]},{terms:['term" OR junk']},{plant:"false"},{weight:11}
    ].map(error=>({topics:[...H.presets,{...extra,...error}]}))
  ])assert.throws(()=>H.save({...value,...change}));
  assert.equal(saves,0);
  H.save(value);
  assert.equal(saves,1);
  assert.deepEqual(plain(boot().config()),plain(normalized));
  assert.equal(H.topics.length,9);
  H.config().topics.at(-1).terms.pop();
  assert.equal(H.topics.at(-1).terms.length,2);
  await assert.rejects(search({topic:"T01"}),/停用/);
  assert.equal(requests.length,0);
  europe=[article(),article("新的引力波观测研究","10.1234/zh"),article("C4 photosynthesis in maize plants","10.1234/plant")];
  const result=await search({topic:"all",round:20000,days:21,limit:60,recent:["T01"]});
  expectOnly("europe");
  assert.deepEqual(Array.from(result.items,x=>x.doi).sort(),[doi,"10.1234/zh"]);
  assert.ok(result.items.every(x=>x.topic===id&&x.topics.length===1));
  const query=requests[0].searchParams.get("query");
  assert.match(query,/引力波/);assert.match(query,/gravitational waves/);assert.doesNotMatch(query,/plant|photosynthesis/);
  assert.equal((await search({query:"引力波"})).items[0].doi,"10.1234/zh");
  const edited=H.config();
  Object.assign(edited.topics.find(t=>t.id==="T06"),{name:"物理",terms:["引力波"]});
  edited.enabled=["T06"];
  H.save(edited);
  assert.equal((await search({topic:"T06"})).items[0].doi,"10.1234/zh");
  assert.equal(H.presets.find(t=>t.id==="T06").name,"AI 与虚拟细胞");
  europe=[article("光合作用的最新发现","10.1234/cn"),article("Understanding photosynthesis","10.1234/en")];
  assert.equal((await search({query:"光合作用"})).items.length,2);
  assert.match(requests[0].searchParams.get("query"),/photosynthesis.* OR .*光合作用/);
  europe=[article()];
  for(const {id:source,name} of H.sources){
    H.save({...value,sources:[source]});
    for(const opts of [{topic:id},{query:"gravitational waves"}]){
      const r=await search(opts);
      expectOnly(source);
      assert.deepEqual(plain(r.sources),[name],JSON.stringify(r.errors));
      assert.equal(r.items[0]?.topic,id,name);
      if(source==="biorxiv")assert.equal(requests[0].searchParams.has("category"),false);
    }
    if(["crossref","europe","pubmed","openalex","scholar"].includes(source)){
      const r=await search({query:"https://doi.org/"+doi});
      expectOnly(source);
      assert.ok(decodeURIComponent(requests[0].href).includes(doi));
      assert.equal(r.items[0]?.doi,doi);
      assert.equal((await search({query:"10.1234/other"})).items.length,0);
    }else{
      await assert.rejects(search({query:doi}),/DOI/);
      assert.equal(requests.length,0);
    }
  }
  blocked.add(hosts.pubmed);
  H.save({...value,sources:["pubmed"]});
  assert.equal((await search({topic:id})).errors.length,1);
  expectOnly("pubmed");
  H.save({...value,sources:["europe","pubmed"]});
  await search({topic:id});
  assert.ok(requests.some(u=>u.hostname===hosts.europe&&u.searchParams.get("query").includes("SRC:MED")));
  H.save({topics:H.presets,enabled:["T01"],sources:["crossref"]});
  await assert.rejects(search({topic:id}),/删除/);
  assert.equal(requests.length,0);
  prefs.set(key,"broken");
  await assert.rejects(search({topic:"all"}),/重新保存/);
  assert.equal(requests.length,0);
  assert.equal(H.config().topics.length,8);
  console.log("PASS source isolation (10), DOI routing, fallback, topic editing, bilingual matching, daily selection and persisted settings.");
})().catch(e=>{console.error(e);process.exitCode=1});
