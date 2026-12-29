// node --unhandled-rejections=strict tests/batch-guard.cjs
// All storage, timeouts, HTTP and notifications are in-memory fixtures.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const vm=require('node:vm');
const src=require('node:fs').readFileSync(path.join(__dirname,'../xpi/library.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){
 let resolve,reject;
 const promise=new Promise((res,rej)=>{resolve=res;reject=rej});
 return {promise,resolve,reject};
}
function fixture(){
 const records=new Map(),timers=new Set(),warnings=[],removed=[],excluded=[],requested=[],observers=new Set();
 let seq=0,temp=0;
 const hooks={};
 class Item{
  constructor(itemType){
   this.itemType=itemType;this.itemTypeID=itemType;this.fields={};this.tags=[];this.children=[];
  }
  isRegularItem(){return this.itemType!=='attachment'}
  isAnnotation(){return false}
  isPDFAttachment(){return !this.isRegularItem()}
  getAttachments(){return this.children}
  setField(k,v){this.fields[k]=v}
  getField(k){return this.fields[k]||''}
  addTag(tag){this.tags.push(tag)}
  async saveTx(){
   if(hooks.save)await hooks.save(this);
   this.id=++seq;this.key='ID'+String(seq).padStart(6,'0');records.set(this.id,this);
   for(const observer of observers)observer.notify('add','item',[this.id]);
  }
 }
 function addPDF(it){
  const a=new Item('attachment');
  a.id=++seq;a.key='AT'+String(seq).padStart(6,'0');a.parentItemID=it.id;
  it.children.push(a.id);records.set(a.id,a);
  return a;
 }
 const Zotero={
  logError:e=>warnings.push(e),Item,
  Notifier:{registerObserver(o){observers.add(o);return o},unregisterObserver(o){observers.delete(o)}},
  Libraries:{userLibraryID:1,get:()=>({waitForDataLoad:async()=>{}})},
  Collections:{getByLibrary:()=>[]},ItemTypes:{getID:x=>x},
  Utilities:{cleanDOI:d=>d.replace(/^https:\/\/doi.org\//,'')},
  Items:{get:id=>records.get(id),async getAll(){
   if(hooks.lookup)await hooks.lookup();
   return [...records.values()];
  }},
  ItemFields:{getID:x=>x,isValidForType:()=>true},
  File:{pathToFile:path=>({path,isFile:()=>true,exists:()=>true}),rename:async(path,name)=>name},
  MIME:{getMIMETypeFromFile:async()=>hooks.mime||'application/pdf'},
  Attachments:{
   getFileResolvers:()=>[],
   createTemporaryStorageDirectory:async()=>({path:'/lab/tmp-'+ ++temp}),
   async downloadFirstAvailableFile(links,file,opts){
    const url=links[0].url;
    requested.push(url);opts.onBeforeRequest(url);
    if(hooks.download)await hooks.download(url,opts);
    return {url};
   },
   getFileBaseNameFromItem:()=> 'document',
   async createURLAttachmentFromTemporaryStorageDirectory(args){
    if(hooks.commit)await hooks.commit();
    return addPDF(records.get(args.parentItemID));
   },
   linkFromFile:async args=>addPDF(records.get(args.parentItemID))
  }
 };
 const app={Zotero,URL,Components:{classes:{},interfaces:{}},Services:{},PathUtils:{join:path.posix.join},
  IOUtils:{remove:async dir=>removed.push(dir)},
  Intake:{exclude:key=>excluded.push(key)},
  setTimeout(fn,ms){const t={fn,ms};timers.add(t);return t},
  clearTimeout:t=>timers.delete(t),clearInterval(){}};
 vm.runInNewContext(src,app);
 function expire(ms){
  const timer=[...timers].find(t=>t.ms===ms);
  assert.ok(timer,'expected a deadline of '+ms);
  timer.fn();
 }
 return {jr:app.JR,records,timers,hooks,expire,warnings,removed,excluded,requested,addPDF,Item,observers};
}
const paper=n=>({title:'A simulated transport study for route '+n,doi:'10.1234/TEST.'+n,pdf:'https://example.org/'+n+'.pdf'});
async function test(){
 {
  const {jr,hooks,records,Item,observers}=fixture();
  hooks.save=async()=>{
   hooks.save=null;
   const fromConnector=new Item('journalArticle');
   fromConnector.libraryID=1;
   fromConnector.setField('title',paper(18).title);
   fromConnector.setField('DOI',paper(18).doi);
   await fromConnector.saveTx();
  };
  const out=await jr.importMany([paper(17),paper(18)],0,false);
  assert.equal(out.added,1);assert.equal(out.duplicate,1);assert.equal(records.size,2);
  assert.equal(observers.size,0);
 }
 {
  const {jr,records,hooks,requested,warnings,timers}=fixture(),hold=deferred();
  hooks.download=url=>url.endsWith('1.pdf')?hold.promise:undefined;
  const first=jr.importMany([paper(1),paper(2)],0,true,()=>{throw Error('closed panel')});
  const second=jr.importMany([paper(1),paper(3)],0,false,async()=>{throw Error('old panel')});
  assert.equal(jr.importing,true);
  assert.equal(jr.batchStatus().queued,1);
  const r=await second;
  assert.equal(r.duplicate,1);assert.equal(r.added,1);
  await flush();
  const active=jr.batchStatus();
  assert.ok(Object.isFrozen(active));assert.equal(active.phase,'files');assert.equal(active.fileDone,1);
  assert.equal(jr.importing,false);assert.equal(jr.attachmentBusy(records.get(r.items[0]).key),true);
  hold.resolve();assert.equal((await first).files,2);
  assert.equal(requested.length,2);assert.ok(warnings.length>1);
  assert.equal(jr.batchStatus().active,false);assert.equal(timers.size,0);
  assert.equal((await jr.importMany([paper(1)],0,true)).duplicate,1);
  assert.equal(requested.length,2);
 }
 {
  const {jr,records,hooks,expire,removed,timers,addPDF}=fixture(),hold=deferred();
  hooks.download=()=>hold.promise;
  const job=jr.importMany([paper(4)],0,true);
  await flush();expire(35000);
  const out=await job,it=records.get(out.items[0]);
  assert.equal(out.missing,1);assert.equal(jr.attachmentBusy(it.key),false);
  addPDF(it); // the intake worker finished independently
  hold.resolve();await flush();
  assert.equal(it.children.length,1);assert.equal(removed.length,1);assert.equal(timers.size,0);
  assert.equal((await jr.importMany([paper(4)],0,true)).duplicate,1);
 }
 {
  const {jr,records,hooks,expire,timers}=fixture(),hold=deferred();
  hooks.commit=()=>hold.promise;
  const job=jr.importMany([paper(5)],0,true);
  await flush();expire(35000);
  const out=await job,it=records.get(out.items[0]);
  assert.equal(jr.attachmentBusy(it.key),true);assert.equal(jr.importing,false);
  assert.equal((await jr.importMany([paper(5),paper(6)],0,false)).added,1);
  hold.resolve();await flush();
  assert.equal(it.children.length,1);assert.equal(jr.attachmentBusy(it.key),false);assert.equal(timers.size,0);
 }
 {
  const {jr,hooks,expire,records}=fixture(),hold=deferred();
  hooks.save=()=>hold.promise;
  const first=jr.importMany([paper(7)],0,true);
  await flush();expire(30000);assert.equal((await first).errors.length,1);
  hooks.save=null;
  const next=await jr.importMany([paper(7),paper(8)],0,false);
  assert.equal(next.errors.length,1);assert.equal(next.added,1);
  hold.resolve();await flush();
  assert.equal(records.size,2);assert.equal((await jr.importMany([paper(7)],0,false)).duplicate,1);
 }
 {
  const {jr,hooks,expire,records,excluded,warnings}=fixture(),hold=deferred();
  hooks.lookup=()=>hold.promise;
  const failed=jr.importMany([paper(9)],0,false);
  await flush();expire(30000);await assert.rejects(failed,/超时/);hooks.lookup=null;
  assert.equal(jr.batchStatus().phase,'error');
  hooks.save=it=>{if(it.fields.title.endsWith('9'))throw Error('readonly item')};
  hooks.download=()=>{throw Error('unreachable')};
  const out=await jr.importMany([paper(9),{...paper(10),protocol:true},{...paper(11),local:true,pdf:'C:\\lab\\source.pdf'},null],0,true);
  assert.equal(out.errors.length,2);assert.equal(out.files,1);assert.equal(out.missing,1);
  assert.equal(excluded.length,2);assert.ok(records.get(out.items[0]).tags.includes('叶脉/Protocol'));
  assert.equal(jr.importing,false);assert.equal(jr.batchStatus().active,false);
  assert.equal(warnings.length,0);hold.resolve();await flush();
 }
 {
  const {jr,hooks,records,addPDF,removed}=fixture();
  hooks.download=()=>addPDF(records.get(1));
  const out=await jr.importMany([paper(12)],0,true);
  assert.equal(records.get(out.items[0]).children.length,1);assert.equal(removed.length,1);
  hooks.download=null;hooks.mime='text/html';
  assert.equal((await jr.importMany([paper(13)],0,true)).missing,1);
  assert.equal(removed.length,2);
 }
 {
  const {jr,hooks,records,requested,removed,timers}=fixture(),hold=deferred();
  hooks.download=()=>hold.promise;
  const job=jr.importMany([paper(14),paper(15),paper(16)],0,true);
  await flush();assert.equal(requested.length,2);
  jr.stop();await job;
  assert.equal(timers.size,0);assert.equal(removed.length,2);
  hold.resolve();await flush();
  assert.equal(records.size,3);assert.equal(requested.length,2);
  assert.equal(jr.batchStatus().active,false);
 }
 console.log('batch guard passed');
}
const watchdog=setTimeout(()=>{throw Error('Unresolved import promise')},5000);
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(watchdog));
