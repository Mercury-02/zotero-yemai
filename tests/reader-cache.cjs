// Offline verification of receipt validation and attachment-local cache repair.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const source=fs.readFileSync(path.resolve(__dirname,'../xpi/readtranslate.js'),'utf8');
function fixture(){
 const storage=new Map(),sent=[],replies=[];
 const scope={PathUtils:{profileDir:'profile',join:path.join},Zotero:{getMainWindow:()=>({TextEncoder})},
  Components:{interfaces:{nsICryptoHash:{}},classes:{'@mozilla.org/security/hash;1':{createInstance:()=>{
   const hash=crypto.createHash('sha256');
   return {init(){},update(bytes){hash.update(bytes)},finish(){return hash.digest('latin1')}};
  }}}},Services:{uuid:{generateUUID:()=>'{abc}'}},
  IOUtils:{exists:async p=>storage.has(p),readUTF8:async p=>storage.get(p),writeUTF8:async(p,v)=>storage.set(p,v),
   makeDirectory:async()=>{},stat:async p=>({size:storage.get(p).length}),remove:async p=>storage.delete(p)},
  LocalRuntime:{async translate(p){
   const {paragraphs}=JSON.parse(storage.get(p));sent.push(paragraphs);
   storage.set(p.replace(/\.json$/,'.result'),JSON.stringify({translations:replies.shift(),micro:11}));
  }}};
 vm.runInNewContext(source,scope);
 return {reader:scope.ReadTranslate,storage,sent,replies};
}
test('digit-only prose receipts never mask gaps or invalidate neighboring translations',async()=>{
 const {reader,storage,sent,replies}=fixture();
 const paragraphs=['Abstract','Cell differentiation depends on gene expression.','2024'];
 const opts={paragraphs,attachment:{libraryID:1,key:'ABCD1234'},confirm:()=>true};
 replies.push(['摘要','37','2024']);
 await assert.rejects(reader.translate(opts),/数字或符号/);
 assert.equal(await reader.cached(opts),null);
 assert.deepEqual(Array.from(await reader.cachedRows(opts)),['摘要','','2024']);
 const cache=path.join('profile','jun-reader-translations','zh-v1-1-ABCD1234.json');
 const doc=JSON.parse(storage.get(cache));
 doc.rows[crypto.createHash('sha256').update(paragraphs[1]).digest('hex')]='37';
 storage.set(cache,JSON.stringify(doc));
 assert.deepEqual(Array.from(await reader.cachedRows(opts)),['摘要','','2024']);
 replies.push(['细胞分化取决于基因表达。']);
 const result=Array.from(await reader.translate(opts));
 assert.deepEqual(result,['摘要','细胞分化取决于基因表达。','2024']);
 assert.deepEqual(sent,[paragraphs,[paragraphs[1]]]);
 assert.deepEqual(Array.from(await reader.translate({...opts,confirm:()=>assert.fail('already cached')})),result);
 assert.equal(sent.length,2);
});
