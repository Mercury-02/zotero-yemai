// Run node tests/harvest-mock.cjs. No external traffic.
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),assert=require("node:assert/strict");
const requests=[],today=new Date(),stamp=new Date(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())),date=stamp.toISOString().slice(0,10);
const day=d=>new Date(stamp-86400000*d).toISOString().slice(0,10);
const record=(title,doi,opt={})=>({title,doi,firstPublicationDate:date,abstractText:"A plant model study.",source:"MED",id:7000, ...opt});
const abstract="C₄ photosynthesis and the evolution of bundle sheath in maize plants";
let records=[],cross=[],scholar=[],bio=[];
let active=0,peak=0;
const Zotero={Promise:{delay:()=>Promise.resolve()},HTTP:{request:async(method,url,opt)=>{
 assert.equal(method,'GET');assert.ok(url.startsWith('https://'));assert.equal(opt.anon,true);assert.equal(opt.errorDelayMax,0);assert.equal(opt.followRedirects,false);assert.ok(!('responseCharset' in opt));assert.ok(opt.timeout<=13500);
 const u=new URL(url);
 requests.push(u);
 peak=Math.max(++active,peak);
 await new Promise(r=>setTimeout(r,2));active--;
 const payload=obj=>({status:200,responseText:JSON.stringify(obj)});
 if(u.hostname==='www.ebi.ac.uk')return payload({resultList:{result:records}});
 if(u.hostname==='api.crossref.org')return payload({message:u.pathname==='/works'?{items:cross}:cross[0]});
 if(u.hostname==='api.biorxiv.org')return payload({collection:bio,messages:[{total:bio.length}]});
 if(u.hostname==='api.openalex.org')return payload({results:[]});
 if(u.hostname==='api.semanticscholar.org')return payload({data:scholar});
 if(u.hostname==='eutils.ncbi.nlm.nih.gov')return payload({esearchresult:{idlist:[]}});
 throw {status:429};
}}};
const env={Zotero};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../xpi/harvest.js'),'utf8'),env);
const H=env.Harvest;
(async()=>{
 assert.equal(H.topics.length,8);
 assert.deepEqual(Array.from(H.topics,t=>t.weight),[10,10,10,10,10,9,9,8]);
 records=[record(abstract,'10.1234/journal',{pmid:'1234567',firstPublicationDate:day(2),authorList:{author:[{lastName:"Liu",firstName:"Jun"}]}}),
   record(abstract.toUpperCase(),'10.1101/2026.01.02.101010',{source:'PPR',fullTextUrlList:{fullTextUrl:[{url:'https://www.biorxiv.org/content/test.full.pdf',documentStyle:"pdf",availabilityCode:"OA"}]}}),
   record("C4 photosynthesis and bundle sheath in maize plants",'10.2222/second',{isOpenAccess:'Y',pmcid:'PMC998877',fullTextUrlList:{fullTextUrl:[
    {url:'https://127.0.0.1/test.pdf',documentStyle:"pdf",availabilityCode:"OA"},{url:'https://evil.example/test.pdf',documentStyle:"pdf",availabilityCode:"OA"},
    {url:'https://example.org@www.ebi.ac.uk/test.pdf',documentStyle:"pdf",availabilityCode:"OA"},{url:"https://www.nature.com/test.pdf",documentStyle:"pdf",availabilityCode:"OA"}]}}),
   record("C4 photosynthesis in the distant past",'10.1234/old',{firstPublicationDate:day(21)}),
   record("C4 photosynthesis for next month",'10.1234/future',{firstPublicationDate:day(-1)}),
   record("C4 photosynthesis retracted paper description",'10.1234/retraction',{isRetracted:"Y"}),
   record("Author Correction: C4 photosynthesis study",'10.1234/corr'),
   record("C4 grasses and protein abundance in grazing cattle",'10.1234/off'),
   record("Genome wide studies in maize plants",'10.1234/off-topic')];
 cross=[{title:[abstract],DOI:"10.1234/journal",published:{"date-parts":[date.split("-").map(Number)]},"container-title":["Test Journal"]}];
 bio=[{title:"New C4 photosynthesis methods in plants",doi:"10.1101/test",version:"3",date,authors:"Smith, Jane; Doe, John"}];
 let events=[];
 const result=await H.search({topic:'T01',days:21},(s,p)=>events.push(p));
 const item=d=>result.items.find(p=>p.doi===d);
 assert.equal(result.items.length,3,JSON.stringify(result.items));
 assert.equal(item("10.1234/journal").pdf,'');
 assert.equal(item("10.1234/journal").authors[0],"Liu, Jun");
 assert.equal(item("10.1234/journal").preprint,false);
 assert.equal(item("10.1234/journal").journal,'Test Journal');
 assert.equal(item("10.2222/second").pdfs.length,2);
 assert.ok(item("10.2222/second").pdfs.every(x=>x.includes("www.nature.com/")||x.includes("europepmc.org/")));
 assert.equal(item("10.1101/test").preprint,true);
 assert.ok(item("10.1101/test").pdf.endsWith('v3.full.pdf'));
 assert.deepEqual(Array.from(item("10.1101/test").authors),["Smith, Jane","Doe, John"]);
 assert.ok(result.errors.length===3);
 assert.ok(peak<=3&&peak>1);
 assert.equal(events.at(-1).total,events.at(-1).done);
 assert.ok((await H.search({query:"束鞘 玉米",days:21})).items.length===2);
 assert.equal((await H.search({query:"束鞘 玉米",limit:1})).items.length,1);
 const exact=(await H.search({query:"10.1234/journal"})).items[0];
 assert.equal(exact.doi,"10.1234/journal");
 assert.equal(exact.score,100);
 records=H.topics.map((t,i)=>record(t.terms[0]+" in a photosynthetic plant genome model",'10.1122/'+i));
 bio=[];cross=[];
 const a=await H.search({topic:"all",limit:8,days:21,round:2});
 assert.equal(a.items.length,8);
 assert.equal(new Set(a.items.map(x=>x.topic)).size,8);
 const prev=requests.filter(r=>r.hostname==='api.openalex.org').at(-1).searchParams.get('search');
 await H.search({topic:'all',round:3});
 const recent=requests.filter(r=>r.hostname==='api.openalex.org').at(-1).searchParams.get('search');
 assert.notEqual(prev,recent);
 console.log("PASS 8 topics, version-aware deduplication, authors, dates, preprints, OA link validation, topic rotation, Chinese terms, DOI, concurrency and graceful source failures.");
})().catch(e=>{console.error(e);process.exitCode=1});

