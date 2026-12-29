// Offline tests of the manual controller including native worker boundaries.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
let used=0,cache='',request,results,more,sourceFail=false,offline=false;
const question='C4植物束鞘细胞基因表达与顺式调控';
const ctx={
 JR:{readPref(){return ''}},PathUtils:{profileDir:'lab',join:path.join},IOUtils:{
  async readUTF8(){return cache},async writeUTF8(_,value){cache=value}
 },
 RadarLibrary:{async collect(){return [{title:'PRIVATE',key:'KEY00001',doi:'',abstract:'private note',boost:2}]}},
 RadarGraph:{async metrics(){return []}},
 LocalRuntime:{async radar(op,data){
  if(op==='--radar-expand'){
   used++;assert.deepEqual(Object.keys(data).sort(),['query','topic']);
   assert.ok(!JSON.stringify(data).includes('PRIVATE'));
   if(offline)return {ok:false,error:'offline'};
   return {ok:true,english:'cell specific gene expression in C4 plants',groups:[
    {label:'C4植物',terms:['C4 plants']},{label:'束鞘细胞',terms:['bundle sheath cells']},
    {label:'基因表达',terms:['gene expression']},{label:'顺式调控',terms:['cis regulation']}
   ]};
  }
  assert.equal(op,'--radar-rank');assert.equal(data.library[0].title,'PRIVATE');
  return {ok:true,model:'test',count:1,rows:data.items.map(p=>({query:.82,personal:p.title.includes('maize')?.96:.81,neighbors:[{key:'KEY00001',score:.9}]}))};
 }}
};
for(const name of ['harvest','radarquery','radarsources','radar'])
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'..','xpi',name+'.js'),'utf8'),ctx);
const {Radar:R,RadarSources:S}=ctx;
S.fetch=async c=>{
 request=c;
 if(sourceFail)return {items:[],sources:[],errors:['offline'],more:false};
 for(const style of ['pm','ep','ar','oa']){
  const wire=S.terms(c,style);
  assert.ok(wire&&!wire.includes('PRIVATE')&&!wire.includes('KEY00001'));
 }
 return {items:results,sources:['mock'],errors:[],next:more?{europe:['*']}:{},more};
};
const opt={v:2,topic:'T01',also:'T02',days:'0',query:question,mode:'smart',limit:50};
const row=(title,i,abstract='')=>({title,date:'2020-04-30',doi:'10.1111/test'+i,abstract,source:'mock',journal:'Plant Journal'});
(async()=>{
 results=[row('C4 photosynthesis and bundle sheath cell specific gene expression in maize',1,'cis-regulatory elements'),
  row('C4 photosynthesis and bundle sheath cell specific gene expression',2),
  row('A maize enhancer affects gene expression in leaves',3),
  row('C4 photosynthesis and bundle sheath cell specific gene expression in plants',4,'cis regulatory elements')];
 let a=await R.search(opt);
 assert.equal(used,1);assert.equal(a.items.length,2);assert.equal(a.libraryCount,1);
 assert.ok(a.items.every(p=>p.topics.includes('T01')&&p.topics.includes('T02')&&p.radar.coverage===1));
 assert.equal(a.items[0].doi,'10.1111/test1');assert.equal(a.items[0].radar.neighbors[0].key,'KEY00001');
 // The oldest valid entry in a full cache must not trigger a paid request.
 const [first]=JSON.parse(cache);
 cache=JSON.stringify([...Array.from({length:31},(_,i)=>({...first,query:'query '+i})),first]);
 const b=await R.search({...opt,days:'years',since:'2021',until:'2022'});
 assert.equal(b.items.length,0);assert.ok(b.plan.cached);assert.equal(used,1);
 assert.throws(()=>R.context({...opt,since:'2022',until:'2000',days:'years'}),/年份/);
 for(const q of ['Ｃ４ ＮＯＴ review','photosynthesis Not review','"bundle sheath"','maize OR rice','(leaf AND vein)','gene*','10.1101/01234','']){
  assert.equal(R.context({...opt,query:q}).smart,false,q);
 }
 assert.equal(R.context({...opt,query:'https://doi.org/10.1111/example'}).doi,'10.1111/example');
 const invalid=ctx.Harvest.config();
 invalid.topics[0].terms=['https://example.org?token=private'];
 assert.throws(()=>ctx.Harvest.validate(invalid),/网址/);
 for(const q of ['https://example.org?token=private','https://doi.org/10.1111/foo?key=value','leaf NOT 10.1111/example','a@example.org','Bearer fake-value','C:\\fake\\paper.pdf']){
  await assert.rejects(R.search({...opt,query:q}),/DOI|邮箱/);
 }
 assert.equal(used,1);
 offline=true;
 results=[row(question,4)];
 a=await R.search({...opt,topic:'all',also:'all'});
 assert.equal(a.items.length,1);assert.equal(a.items[0].radar.coverage,1);assert.match(a.errors.join(' '),/offline/);
 const basic={...opt,topic:'all',also:'all',query:'leaf NOT review'};
 more=true;results=Array.from({length:50},(_,i)=>row('A leaf sample from plants '+i,i));
 results[1].doi='';results[1].pmid='12345678';
 a=await R.search(basic);
 assert.equal(a.items.length,50);assert.equal(a.mode,'precise');
 sourceFail=true;
 await assert.rejects(R.search({...basic,page:2},null,a),/offline/);
 sourceFail=false;
 results=Array.from({length:150},(_,i)=>row('A maize leaf sample number '+i,100+i));
 results.push(row('A leaf sample from plants 0',0,'A new review of this topic.'));
 results.push({...row('A leaf sample from plants 1',1),pmid:'12345678'});
 const page=await R.search({...basic,page:2},null,a);
 assert.equal(page.items.length,100);assert.equal(page.pending.length,99);
 assert.equal(R.reselection(a.items,page.items).size,49);
 assert.ok(page.items.some(p=>p.doi==='10.1111/test1'));
 assert.ok(!page.items.some(p=>p.doi==='10.1111/test0'));
 assert.equal(a.items.length,50);
 await assert.rejects(R.search({...basic,query:'changed',page:2},null,a),/条件已变更/);
 assert.equal(used,2);console.log('PASS radar privacy, cache, topic intersection, local ranking, bilingual fallback, filters, paging and revalidation');
})().catch(e=>{console.error(e);process.exitCode=1});
