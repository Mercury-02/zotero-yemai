// Offline host integration. All fixtures are created inside hostlab.
async function test({win,doc,OPTIONS,sleep,report,record}){
 const local=PathUtils.join(PathUtils.parent(Services.dirsvc.get('TmpD',Components.interfaces.nsIFile).path),'local');
 if(OPTIONS.profile!==PathUtils.profileDir||OPTIONS.data!==Zotero.DataDirectory.dir||
  !/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/.test(OPTIONS.profile)||
  PathUtils.parent(local)!==PathUtils.parent(OPTIONS.profile))throw Error('Lab only');
 const a=Zotero.JunResearch,ui=s=>a.window?.document.querySelector(s),top=s=>doc.getElementById('jun-research-'+s);
 const act=s=>{const b=ui(s);if(!b||b.disabled)throw Error('Missing '+s);b.click()};
 const input=(sel,text)=>{const e=ui(sel);e.value=text;e.dispatchEvent(new a.window.Event('input',{bubbles:true}))};
 report.tests=[];
 async function check(k,test,n=130){
  for(let j=0;j<n;j++){
   if(test()){report.tests.push(k);await record('testing');return}
   await sleep(100)
  }
  throw Error(k+' '+ui('#paperCount')?.textContent+' '+ui('#status')?.textContent+' '+ui('#view')?.textContent.slice(0,60))
 }
 await check('gallery',()=>a.visible&&ui('#leafStage')?.dataset.state==='ready',650);
 const w=a.window,leaf=ui('#embedHost browser'),origin=leaf.currentURI.spec.split('#')[0];
 async function snap(name){
   await sleep(250);
   const c=w.document.createElementNS('http://www.w3.org/1999/xhtml','canvas');
   c.width=w.innerWidth;c.height=w.innerHeight;
   c.getContext('2d').drawWindow(w,0,0,c.width,c.height,'#fff');
   await IOUtils.write(PathUtils.join(OPTIONS.profile,name+'.png'),Uint8Array.from(win.atob(c.toDataURL().split(',')[1]),c=>c.charCodeAt(0)))
 }
 win.resizeTo(1520,940);
 const libraryID=Zotero.Libraries.userLibraryID;
 const sample=new Zotero.Item('journalArticle');sample.libraryID=libraryID;
 sample.setField('title','Comparative analysis of C4 photosynthesis in grasses');
 sample.setField('publicationTitle','Local test collection');sample.setField('DOI','10.1234/leaf-local1');
 await sample.saveTx();
 const note=new Zotero.Item('note');note.libraryID=libraryID;note.parentID=sample.id;
 note.setNote('<h2>文献解读 · 禾本科光合途径比较</h2><p>离线样本 核对图版信息与跨物种数据。检索标记 BundleToken。</p>');await note.saveTx();
 await a.open('daily');await snap('week');
 top('search').click();
 await check('finder opens',()=>ui('#paperFinder').open&&ui('#hit-0'));
 input('#paperQuery','C₄ BundleToken');
 await check('mixed metadata and note query',()=>ui('#hit-0 .tag')?.textContent==='命中解读');
 await snap('finder');
 ui('#paperQuery').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 await check('finder selects correct paper',()=>ui('.selection h3')?.textContent===sample.getField('title')&&ui('.readingCard'));
 act('#contextBack');await check('back to daily',()=>ui('#mode-week'));
 note.setNote('<h2>文献解读 · 禾本科光合途径比较</h2><p>中文正文验证用例，检索标记 CarbonToken。</p>');await note.saveTx();
 await a.open('inbox');input('#inbox','CarbonToken');
 await check('fresh note, live matching',()=>ui('.readingCard mark')?.textContent==='CarbonToken');
 act('[data-a="focusItem"]');await check('linked item',()=>ui('.selection'));
 act('#contextBack');await check('restore filtered search',()=>ui('#inbox')?.value==='CarbonToken'&&ui('.readingCard'));
 win.dispatchEvent(new win.KeyboardEvent('keydown',{code:'KeyK',ctrlKey:true,shiftKey:true,bubbles:true}));
 await check('keyboard shortcut',()=>ui('#paperFinder').open);
 input('#paperQuery','BundleToken');await check('old content invalidated',()=>ui('#paperCount').textContent.includes('找到 0 篇'));
 input('#paperQuery','10.1234/leaf-local1');await check('DOI exact',()=>ui('#hit-0')?.textContent.includes('photosynthesis'));
 act('#paperCancel');await check('cancel preserves page',()=>!ui('#paperFinder').open&&ui('#inbox'));
 const papers=Array.from({length:28},(_,i)=>({title:'Offline paper sample number '+i,doi:'10.1234/offline'+i,topic:'T01',source:'fixture',date:'2026-01-13'}));
 const path=PathUtils.join(local,'JunResearch');await IOUtils.makeDirectory(path,{ignoreExisting:true});
 await IOUtils.writeUTF8(PathUtils.join(path,'radar.json'),JSON.stringify({items:papers,options:{days:21,topic:'all',query:''},errors:[],sources:['fixture'],time:Date.now()}));
 await a.open('radar');
 act('[data-pick="1"]');act('[data-a="more"]');act('[data-pick="21"]');
 ui('#scroll').scrollTop=950;await sleep(200);
 const y=ui('#scroll').scrollTop;
 await a.open('queue');await a.open('radar');
 await check('retained picks and paging',()=>ui('[data-pick="1"]')?.checked&&ui('[data-pick="21"]')?.checked&&ui('[data-a="batch"]').textContent.includes('2'));
 await check('retained scroll',()=>y>0&&Math.abs(ui('#scroll').scrollTop-y)<4);
 ui('#scroll').scrollTop=0;await snap('radar');
 const idx=JSON.parse(await IOUtils.readUTF8(PathUtils.join(local,'YeMai','zotero-index-v1.json')));
 const f=idx.papers.find(p=>p.figures.length)?.figures[0];
 if(f){
   await a.open('desk');
   const message=JSON.stringify({action:'related',id:f.id,nonce:'relat-1'});
   leaf.loadURI(Services.io.newURI(origin+'#jr='+encodeURIComponent(message)),{triggeringPrincipal:leaf.contentPrincipal});
   await check('gallery to correct article',()=>ui('#contextBack')?.textContent.includes('图版')&&ui('.selection')?.textContent.includes(f.label)&&ui('.tile'));
   await snap('article');
   act('#contextBack');await check('back to same gallery',()=>a.current.atHome()&&leaf===ui('#embedHost browser'));
 }
 for(const width of [1280,830,585]){
  win.resizeTo(width,813);await sleep(300);
  for(const key of ['daily','queue','inbox','radar','settings']){
   await a.open(key);await sleep(120);
   const s=ui('#scroll');
   await check('no overflow '+width+' '+key,()=>s.scrollWidth<=s.clientWidth+1&&w.document.body.scrollWidth<=w.innerWidth+1,10);
  }
 }
 await a.open('desk');a.hide();top('search').click();
 await check('finder from native tab',()=>a.visible&&ui('#paperFinder').open);
 act('#paperCancel');await check('cancel to native tab',()=>!a.visible)
}
