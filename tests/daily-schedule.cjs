// Node-only clock simulation. No Zotero process, network, local settings or books.
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const code=fs.readFileSync(path.join(__dirname,"../xpi/daily.js"),"utf8");
let current=new Date(2026,11,28,7,30),timers=[],calls=0,popups=0;
class Clock extends Date {constructor(...a){super(...(a.length?a:[current]))}static now(){return current.valueOf()}}
const settings=new Map([
 ["daily.status","已有一批文献正在入库。"],
 ["daily.records",JSON.stringify([{date:"2026-12-26",doi:"10.1234/example"}])],
 ["daily.usd.2026-12","1200000"]
]);
const env={
 Date:Clock, LocalRuntime:{root:()=>'/fake',engine:async()=>{if(!await env.IOUtils.exists('YeMaiReview.exe'))throw Error('内置组件不可用')}},
 PathUtils:{join:(...p)=>p.join('/'),profileDir:"X:\\Fake\\Profile"},
 setTimeout:f=>timers.push(f),setInterval:f=>timers.push(f),clearTimeout(){},clearInterval(){},
 JR:{readPref:(k,v)=>settings.has(k)?settings.get(k):v,configure:(k,v)=>settings.set(k,String(v)),lookup:async()=>()=>false},
 Services:{prefs:{savePrefFile(){}}},
 Zotero:{getMainWindow:()=>({}),ProgressWindow:class {show(){popups++}changeHeadline(){}addDescription(){}startCloseTimer(){}}},
 Harvest:{topics:[],search:async()=>{calls++;return {items:[],sources:["mock"]}}}
};
vm.runInNewContext(code,env);
(async()=>{
 const d=env.Daily;
 d.start();
 assert.equal(d.state().status,"");
 assert.equal(d.state().used,1.2);
 assert.equal(timers.length,2);
 await timers[0]();assert.equal(calls,0);assert.equal(popups,0);
 current.setHours(8);
 await timers[1]();assert.equal(popups,1);assert.equal(calls,1);
 await timers[1]();assert.equal(popups,1);assert.equal(calls,1);
 current.setDate(29);
 await timers[1]();assert.equal(popups,1);assert.equal(calls,2);
 await d.configure({enabled:false});
 current.setDate(30);
 await timers[1]();assert.equal(calls,2);
 current=new Date(2027,0,1,10);
 assert.equal(d.state().used,0);
 current=new Date(2027,0,4,10);
 settings.set("daily.records",JSON.stringify([{date:"2027-01-02",doi:"10.1234/second"}]));
 await timers[1]();assert.equal(popups,2);assert.equal(calls,2);
 d.stop();
 current=new Date(2027,0,5,9);
 await timers[1]();assert.equal(calls,2);
 env.IOUtils={exists:async()=>true};
 settings.set("daily.settings",JSON.stringify({ai:true,pipeline:true,enabled:true,count:1,budget:15}));
 d.start();const check=timers.at(-1);
 await check();assert.equal(calls,3);
 current.setMinutes(45);await check();assert.equal(calls,3);
 current.setHours(10);await check();assert.equal(calls,4);
 current.setHours(11);await check();assert.equal(calls,5);
 current.setHours(12);await check();assert.equal(calls,5);
 current.setDate(6);await check();assert.equal(calls,6);
 settings.set("daily.records",JSON.stringify([{date:"2027-01-06",doi:"10.1234/already"}]));
 current.setHours(13);await check();assert.equal(calls,6);
 // A stale retry flag on a completed record must not cause another review.
 settings.set("daily.records",JSON.stringify([{date:"2027-01-06",doi:"10.1234/already",mode:"AI 深度解读 · PDF 全文",retryable:true,pdfID:3}]));
 current.setHours(14);await check();assert.equal(calls,6);
 assert.equal(d.state().week[0].retryable,false);
 assert.equal(d.state().last.retryable,false);
 assert.equal((await d.run()).doi,"10.1234/already");
 assert.equal(calls,6);
 d.stop();
 // Loading a historical text-only opt-in does not authorize PDF transmission.
 const old={ai:true,pipeline:false,enabled:true,intake:true,count:3,budget:15};
 let credentialReads=0;
 Object.defineProperty(env.Services,'logins',{get(){credentialReads++;throw Error("Credential access forbidden")}});
 settings.set("daily.usd.2027-01","1234000");
 for(const pipeline of [false,undefined,null,"true",0]){
   const raw=JSON.stringify({...old,pipeline});
   settings.set("daily.settings",raw);
   const migrated=d.state(true);
   assert.ok(migrated.needsApproval&&migrated.pipeline&&!migrated.ai&&!migrated.pending);
   assert.equal(migrated.remaining,13.766);assert.equal(migrated.count,3);
   assert.ok(!Object.hasOwn(migrated,"hasKey"));
   assert.equal(settings.get("daily.settings"),raw);
   await d.configure({weekly:false});
   const saved=JSON.parse(settings.get("daily.settings"));
   assert.equal(saved.ai,false);assert.equal(saved.pipeline,true);assert.equal(saved.budget,15);
 }
 await assert.rejects(d.configure({ai:true,pipeline:false}),/更新/);
 assert.equal(d.state().ai,false);
 settings.set("daily.pending",JSON.stringify({key:"PENDING1"}));
 await assert.rejects(d.configure({ai:true}),/回执/);
 assert.ok(d.state().pending&&!d.state().ai);
 settings.set("daily.pending","null");
 env.IOUtils.exists=async()=>false;
 await assert.rejects(d.configure({ai:true}),/内置组件/);
 assert.equal(d.state().ai,false);
 env.IOUtils.exists=async()=>true;
 await d.configure({ai:true});
 assert.ok(d.state().ai&&d.state().pipeline&&!d.state().needsApproval);
 assert.equal(d.state().used,1.234);
 await d.configure({ai:false});
 assert.ok(!d.state().ai&&d.state().pipeline);
 assert.equal(settings.get("daily.usd.2027-01"),"1234000");
 assert.equal(credentialReads,0);
 console.log("PASS explicit PDF authorization, old selections paused, credentials untouched, preserved ledger");
 console.log("PASS capped local retries with no paper, no duplicate after saving");
 console.log("PASS daily timing, once per day, weekly reminder, monthly usage rollover, disable and shutdown");
})().catch(e=>{console.error(e);process.exitCode=1});
