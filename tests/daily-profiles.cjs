// Standalone synthetic checks. Only daily.js is read. All Zotero, worker, key,
// attachment, preference, clock and HTTP activity happens in this VM's memory.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../xpi/daily.js'),'utf8');
const defaults={vendor:'qwen',model:'sample-plus',base:'',input:1451,output:6503};
function profile(values={}){
  const p={...defaults,...values};
  return {...p,reserve:p.input*400+p.output*20};
}
const model='gpt-5.4-mini-2026-03-17';
const cash=(p,a=1000,b=100,c=200)=>Math.ceil((p?a*p.input+b*p.output:750*(a-c)+75*c+4500*b)/1000);
const today='2026-02-03',topic='U09',topicName='自定义作物观测';

function harness(initial=profile(),lab=false){
  const records=new Map(),files=new Map(),items=new Map(),jobs=[],logs=[],done=[];
  const s={profile:initial,busy:false,credential:true,ready:0,oldKeys:0,searches:0,restores:0,
           enabled:[topic],plant:true,requests:[],afterStart:null,day:new Date(2026,1,3,9)};
  class Clock extends Date{
    constructor(...a){super(...(a.length?a:[s.day]))}
    static now(){return s.day.valueOf()}
  }
  const join=path.posix.join;
  let counter=0;
  function item(parentItemID=null){
    const id=++counter;
    const value={id,key:'ITEM'+id,parentItemID,libraryID:5,dateModified:'v1',
      setNote(x){this.text=x},getNoteTitle(){return '每日一篇'},async saveTx(){},
      getAttachments(){return [...items.values()].filter(x=>x.file&&x.parentItemID===this.id).map(x=>x.id)},
      async getFilePathAsync(){return this.file}};
    items.set(id,value);
    return value;
  }
  const docs=[{title:'Mouse cell sampling in a regional hospital',doi:'10.0000/mouse',topic},
              {title:'水稻的生长记录与观测结果',doi:'10.0000/crop',topic}];
  const api={
    Date:Clock,URL,setInterval(){},setTimeout(){},clearInterval(){},clearTimeout(){},
    PathUtils:{profileDir:lab?'/hostlab/lab-demo/profile':'/fake/profile',join},
    Services:{prefs:{savePrefFile(){}},env:{get:()=>'/fake/appdata'}},
    JR:{
      readPref:(k,v)=>records.get(k)??v,configure:(k,v)=>records.set(k,String(v)),
      escape:v=>v,validURL:x=>x||'',norm:v=>v.toLowerCase(),lookup:async()=>()=>false,
      user:()=>5,lib:async()=>{},sha256:k=>files.get(k)===undefined?'missing':'fixture',
      importMany:async()=>({added:1,items:[item().id]})
    },
    IOUtils:{
      async exists(k){
        if(k.endsWith('openai.dpapi')){s.oldKeys++;return true}
        return files.has(k);
      },
      async makeDirectory(){},async readUTF8(k){assert.ok(files.has(k),k);return files.get(k)},
      async writeUTF8(k,v,o){
        if(o?.mode==='create')assert.ok(!files.has(k),k);
        files.set(k,v);
        if(k.endsWith('/request.json'))s.onRequest?.();
      },
      async write(k,v){files.set(k,v)},async remove(k){files.delete(k)},async copy(a,b){files.set(b,files.get(a))}
    },
    Harvest:{
      get topics(){return [{id:topic,name:topicName,plant:s.plant},{id:'T03',name:'其他',plant:false}]},
      config:()=>({enabled:s.enabled}),
      search:async opts=>{
        s.searches++;
        return {items:docs.map((d,i)=>({...d,topic:opts.topic,source:'mock',
          pdf:'https://www.nature.com/synthetic-'+i+'.pdf'})),sources:['fixture']};
      }
    },
    Organize:{report:()=>null,noteBody:text=>text},
    Intake:{async start(h){s.hooks=h},stop(){},state:()=>null,wake(){},exclude(){},
            async collectPages(){return {count:0}},finish(row,ok){done.push({row,ok})}},
    LocalRuntime:{
      root:()=>'/fake/appdata/JunResearch',
      papers:()=>join(lab?'/hostlab/lab-demo/profile':'/fake/appdata/JunResearch','Papers'),
      engine:async()=>'YeMaiReview.exe',
      review:(dir,restore)=>api.Zotero.Utilities.Internal.exec('YeMaiReview.exe',['--review',dir,...(restore?['--restore']:[])])
    },
    Zotero:{
      logError:e=>logs.push(e),Items:{get:id=>items.get(id)},Item:class {constructor(){return item()}},
      Attachments:{async linkFromFile({file,parentItemID}){return Object.assign(item(parentItemID),{file})}},
      PDFWorker:{_enqueue:fn=>fn(),_query:async()=>({totalPages:1,
        text:docs.map(d=>d.title).join(' ')+'. Synthetic observation data. '.repeat(35)})},
      HTTP:{async request(method,url){
        assert.equal(method,'GET');s.requests.push(url);
        return {status:200,response:new TextEncoder().encode('%PDF-1.4 mock %%EOF').buffer};
      }},
      Utilities:{Internal:{async exec(_,args){
        const dir=args[1],job=JSON.parse(records.get('daily.pending'));
        if(args[2]==='--restore'){s.restores++;return}
        const request=JSON.parse(files.get(join(dir,'request.json')));
        jobs.push({job,request,reserved:+records.get('daily.usd.'+job.month)-job.base});
        const p=job.profile,markdown='# 合成报告\n\n仅用于测试。';
        const receipt={ok:true,mode:'review',day:job.day,digest:job.digest,uncertain:false,
          model:p?.model||model,usage:{input_tokens:1000,output_tokens:100,input_tokens_details:{cached_tokens:200}},
          micro:cash(p),markdown,mainFigures:0,panels:0,figures:[]};
        s.afterStart?.(receipt,job);
        if(s.missing)return;
        if(receipt.ok)files.set(join(dir,'reading.ai.md'),markdown);
        files.set(join(dir,'result.json'),JSON.stringify(receipt));
      }}}
    }
  };
  if(initial!=='absent')api.ReviewConfig={
    current:()=>s.profile,get busy(){return s.busy},read:()=>({invalid:!!s.invalid}),
    async ready(){
      s.ready++;s.observedChanging=api.Daily.changing;
      if(!s.credential)throw Error('模拟缺少凭据');
    }
  };
  vm.runInNewContext(code,api);
  const d=api.Daily;
  d.start();
  async function intake(){
    const it=item(),att=item(it.id),dir=await s.hooks.archive(it.key);
    const pdfPath=att.file=join(dir,'reading.pdf');
    files.set(pdfPath,'fake');
    const row={intake:true,verifiedLocal:true,date:today,id:it.id,key:it.key,title:docs[1].title,
      doi:docs[1].doi,dir,pdfID:att.id,pdfKey:att.key,pdfPath,mdPath:join(dir,'reading.md')};
    return s.hooks.exclusive(()=>s.hooks.review(row,docs[1],()=>{},()=>true));
  }
  return {s,d,records,jobs,logs,done,intake,files};
}

async function main(){
  {
    const {s,d,jobs,logs}=harness({...profile(),unused:'must not be saved'});
    const terms=profile(),amount=terms.reserve/1e6;
    assert.equal(d.state().reserve,amount);
    assert.equal(d.state().model,terms.model);
    await assert.rejects(d.configure({topic:'T03'}),/主题/);
    await assert.rejects(d.configure({ai:true,budget:amount-.000001}),/预留/);
    s.credential=false;
    await assert.rejects(d.configure({ai:true,budget:1}),/缺少凭据/);
    assert.ok(!d.changing&&!d.state().ai);
    s.credential=true;
    await d.configure({ai:true,budget:1,topic});
    assert.ok(s.observedChanging&&!d.changing);
    s.busy=true;
    await assert.rejects(d.run(),/保存/);
    assert.equal(s.hooks.busy(),true);
    s.busy=false;
    s.enabled=['T03'];
    await assert.rejects(d.run(),/停用/);
    assert.equal(s.searches,0);
    s.enabled=[topic];
    s.afterStart=()=>{s.profile=profile({vendor:'deepseek',input:100,output:200,model:'second'})};
    const result=await d.run();
    assert.equal(logs.length,0);
    assert.equal(jobs.length,1);
    const {job,request,reserved}=jobs[0];
    assert.deepEqual(job.profile,terms);
    assert.deepEqual(request.profile,terms);
    assert.equal(request.paper.topicName,topicName);
    assert.equal(request.paper.doi,'10.0000/crop');
    assert.equal(s.requests.length,1);
    assert.equal(reserved,terms.reserve);
    assert.equal(s.oldKeys,0);
    assert.ok(s.ready>=3);
    assert.equal(result.cost,cash(terms)/1e6);
    assert.match(result.mode,/文字与图注/);
    assert.equal(d.state().model,'second');
    assert.equal(d.state().used,result.cost);
    assert.equal(d.state().pending,false);
    console.log('PASS active topics, Chinese plant scope, live credentials, budget, busy guard, model and rate snapshots');
  }
  for(const source of ['absent',null,profile({vendor:'openai',model})]){
    const {s,d,jobs}=harness(source,source!==null);
    s.plant=false;s.credential=false;
    await d.configure({ai:true,budget:1,topic});
    const result=await d.run();
    const {job,request,reserved}=jobs[0];
    const p=source==='absent'?null:source;
    assert.equal(request.paper.doi,'10.0000/mouse');
    assert.equal(Object.hasOwn(request,'profile'),!!p);
    assert.equal(Object.hasOwn(job,'profile'),!!p);
    assert.equal(reserved,p?.reserve??390000);
    assert.equal(result.cost,cash(p)/1e6);
    assert.equal(s.ready,0);
    assert.equal(s.oldKeys>0,source===null);
  }
  console.log('PASS absent/null legacy profiles, cached-token discount, explicit OpenAI, credentials bypass in hostlab');
  {
    const p=profile({vendor:'deepseek',input:300,output:1200,model:'synthetic-deepseek'});
    const {s,d,jobs}=harness(p);
    assert.equal(d.state().reserve,0.144);
    await d.configure({ai:true,budget:0.144,topic,count:2});
    await d.run();
    assert.equal(d.state().used,cash(p)/1e6);
    assert.equal(jobs.length,1);
    s.profile=null;s.invalid=true;
    await assert.rejects(d.configure({ai:true,budget:1}),/异常/);
    assert.equal(s.oldKeys,0);
    s.invalid=false;s.profile={...p,reserve:1};
    await assert.rejects(d.configure({ai:true,budget:1}),/预扣/);
    console.log('PASS lower-than-legacy reserve and malformed profiles blocked before credential lookup');
  }
  {
    const terms=profile({vendor:'custom',base:'https://example.org/v1',input:1000000,output:1000000});
    const {s,d,jobs,done,intake,records}=harness(terms);
    await d.configure({ai:true,budget:420});
    s.afterStart=()=>d.stop();
    await intake();
    assert.equal(jobs.length,1);
    assert.ok(jobs[0].request.verifiedLocal&&jobs[0].job.intake);
    assert.equal(jobs[0].request.paper.topicName,topicName);
    assert.equal(jobs[0].reserved,420000000);
    assert.ok(d.state().pending);
    s.profile=null;s.day.setMonth(2);
    d.start();
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(!d.state().pending);
    assert.equal(d.state().used,0);
    assert.equal(+records.get('daily.usd.2026-02'),cash(terms));
    assert.equal(done[0].row.cost,1.1);
    assert.equal(d.state().week.length,0);
    assert.equal(jobs.length,1);
    console.log('PASS intake, high reserve and cost, crash recovery with changed month and model, no resubmission');
  }
  for(const scenario of ['reused','missing','unknown','wrong-model','wrong-vendor','wrong-cost','paid-error','retry','changed']){
    const {s,d,jobs}=harness();
    const p=s.profile;
    await d.configure({ai:true,budget:1,topic});
    if(scenario==='changed')s.onRequest=()=>{s.profile=null};
    s.afterStart=r=>{
      if(scenario==='reused')Object.assign(r,{chargedMicro:0,reused:true,jobDay:r.day,day:'2026-01-01'});
      if(scenario==='missing')s.missing=true;
      if(scenario==='unknown')Object.assign(r,{ok:false,uncertain:true,micro:0,error:'模拟超时'});
      if(scenario==='wrong-model')r.model='unrelated';
      if(scenario==='wrong-vendor')r.vendor='custom';
      if(scenario==='wrong-cost')r.micro--;
      if(scenario==='paid-error')Object.assign(r,{ok:false,error:'模拟解析失败'});
      if(scenario==='retry')Object.assign(r,{ok:false,retryable:true,micro:0,error:'模拟拒绝'});
    };
    if(scenario.startsWith('wrong')){
      await assert.rejects(d.run(),/校验/);
      assert.ok(d.state().pending);
      assert.equal(d.state().used,p.reserve/1e6);
      await assert.rejects(d.run(),/回执/);
      assert.equal(jobs.length,1);
      continue;
    }
    await d.run();
    assert.equal(jobs.length,scenario==='changed'?0:1);
    assert.ok(!d.state().pending);
    if(scenario==='missing'||scenario==='unknown'){
      assert.equal(d.state().used,p.reserve/1e6);
      assert.ok(!d.state().ai);
      assert.equal(s.restores,scenario==='missing'?1:0);
    }else if(scenario==='paid-error'){
      assert.equal(d.state().used,cash(p)/1e6);
      assert.ok(!d.state().ai);
    }else{
      assert.equal(d.state().used,0);
      if(scenario==='retry'){
        assert.ok(d.state().last.retryable);
        s.afterStart=null;
        await d.run();
        assert.equal(jobs.length,2);
        assert.equal(d.state().used,cash(p)/1e6);
      }
    }
  }
  console.log('PASS cache, no receipt, unconfirmed charge, invalid model/rate, paid error, verified retry, in-flight settings race');
}
main().catch(error=>{console.error(error);process.exitCode=1});
