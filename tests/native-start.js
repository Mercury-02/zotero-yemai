// hostlab/native-start.py supplies a new offline profile. Only a synthetic Leaf library is visible to the packaged helper.
async function test({win,doc,OPTIONS,sleep,report,record}){
 const cfg=OPTIONS.args;
 const check=(value,msg)=>{if(!value)throw Error(msg)};
 check(OPTIONS.profile===PathUtils.profileDir&&OPTIONS.data===Zotero.DataDirectory.dir&&
   /[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/.test(OPTIONS.profile)&&
   ['image','empty','noindex','rebuild'].includes(cfg.scenario),'Not an isolated native startup lab');
 const seedPath=PathUtils.join(OPTIONS.profile,'native-seed.json');
 const title='Sample publication GardenAtlas';
 const body='人工测试用笔记全文 PhotoNoteToken';
 if(!await IOUtils.exists(seedPath)){
   check(!Zotero.JunResearch,'Unexpected add-on installed before seeding');
   await Zotero.Libraries.get(Zotero.Libraries.userLibraryID).waitForDataLoad('item');
   await sleep(1000);
   const it=new Zotero.Item('journalArticle');it.libraryID=Zotero.Libraries.userLibraryID;
   it.setField('title',title);it.setField('date','2026');it.setField('publicationTitle','Offline test');
   await it.saveTx();
   const note=new Zotero.Item('note');note.libraryID=it.libraryID;note.parentID=it.id;
   note.setNote('<h2>文献解读 · 测试</h2><p>'+body+'</p>');await note.saveTx();
   const seed={paper:it.id,note:note.id};
   if(cfg.reader){
     const pdf=PathUtils.join(OPTIONS.profile,'native-test.pdf');
     const obj=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
       '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 500] /Resources << >> /Contents 4 0 R >>',
       '<< /Length 0 >>\nstream\n\nendstream'];
     let content='%PDF-1.4\n',offsets='xref\n0 5\n0000000000 65535 f \n';
     for(let i=0;i<obj.length;i++){
       offsets+=String(content.length).padStart(10,'0')+' 00000 n \n';
       content+=(i+1)+' 0 obj\n'+obj[i]+'\nendobj\n';
     }
     await IOUtils.writeUTF8(pdf,content+offsets+'trailer\n<< /Root 1 0 R /Size 5 >>\nstartxref\n'+content.length+'\n%%EOF\n');
     const item=await Zotero.Attachments.importFromFile({file:pdf,parentItemID:it.id});
     seed.reader=item.id;
     const reader=await Zotero.Reader.open(item.id);await reader._initPromise;await sleep(350);
     await Zotero.Session.save();
   }
   // Install via Zotero's add-on manager before shutting down. All measured boots
   // run with the normal, persisted installation and existing Zotero data.
   const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
   const xpi=PathUtils.join(PathUtils.parent(OPTIONS.profile),'jun-research@local.zotero.xpi');
   const install=await AddonManager.getInstallForFile(Zotero.File.pathToFile(xpi));
   check(install.addon.id==='jun-research@local.zotero'&&install.addon.version===cfg.version,'Package mismatch');
   await install.install();
   const deadline=Date.now()+65000;
   const ready=cfg.scenario==='noindex'?'#fallbackNotice':'#leafStage[data-state="ready"]';
   while(Date.now()<deadline&&!Zotero.JunResearch?.window?.document.querySelector(ready))await sleep(100);
   check(Zotero.JunResearch?.version===cfg.version&&Zotero.JunResearch.window?.document.querySelector(ready),'Seed install failed');
   await IOUtils.writeUTF8(seedPath,JSON.stringify(seed));
   return {seed:true};
 }
 const seed=JSON.parse(await IOUtils.readUTF8(seedPath));
 const checks=report.tests=[],errors=report.errors=[];
 const started=Date.now();
 let a,w,d;
 const q=s=>d?.querySelector(s);
 function capture(e){
   if(e.type==='unhandledrejection'||e.message)errors.push(String(e.reason||e.message).slice(0,220));
 }
 const wait=async (name,fn,limit=8000)=>{
   let end=Date.now()+limit;
   while(Date.now()<end){
     if(fn()){checks.push(name);return}
     if(!q('#fallbackNotice')&&q('#view .blank [data-a="retry"]'))throw Error('Unexpected failure page '+q('#view').innerText.slice(0,180));
     await sleep(60);
   }
   throw Error('Timeout '+name+' '+(q('#view')?.innerText||'').slice(0,130));
 };
 const click=s=>{let el=q(s);check(el&&!el.disabled,'Missing '+s);el.click()};
 const fill=(id,value)=>{
   const el=q('#'+id);check(el,'Missing input '+id);el.value=value;
   for(const event of ['input','change'])el.dispatchEvent(new w.Event(event,{bubbles:true}));
 };
 const page=async (name,selector)=>{
   await a.open(name);
   await wait('tab '+name,()=>!a.current.atHome()&&!q('.loader')&&q(selector));
 };
 const leaf=()=>q('#app.leafHome #leafStage[data-state="ready"]:not([hidden]) #embedHost browser');
 const fallback=()=>q('#fallbackNotice')&&q('#fig')&&!q('.loader');
 const broken=cfg.scenario==='noindex';
 const home=()=>a.visible&&(broken?fallback():a.current?.atHome()&&leaf());
 await wait('add-on started',()=>a=Zotero.JunResearch);
 check(a.version===cfg.version,'Unexpected add-on version');
 await wait('frame mounted',()=>w=a.window);
 d=w.document;
 w.addEventListener('error',capture,true);w.addEventListener('unhandledrejection',capture);
 try{
   await wait('automatic homepage',home,65000);
   report.homeAfterUI=Date.now()-started;
   const original=leaf();
   const homeButton=doc.getElementById('jun-research-home');
   check(doc.querySelectorAll('#jun-research-frame').length===1&&doc.elementFromPoint(220,225)===a.frame,'Unexpected or obscured workbench');
   check(homeButton&&doc.getElementById('jun-research-tools')&&doc.getElementById('jun-research-tool-queue'),'Missing tab bar navigation');
   check(!q('#n-desk,#n-selected,#n-fig,#n-inbox,#n-capture,#n-translate,#n-clips,#n-writing,[data-i="capture"]'),'Unexpected old navigation');
   check(!q('#writerHost browser'),'Writing service opened at startup');
   const theme=doc.getElementById('jun-research-theme'),setting='browser.theme.toolbar-theme';
   const marker=PathUtils.join(OPTIONS.profile,'tested-theme.txt');
   check(theme&&theme.dataset.theme===d.documentElement.dataset.theme,'Unknown workbench theme');
   if(await IOUtils.exists(marker)){
     const saved=await IOUtils.readUTF8(marker);
     check(theme.dataset.theme===saved&&Services.prefs.getIntPref(setting,-1)===(saved==='dark'?0:1),'Theme not restored');
     checks.push('theme restored after restart');
   }
   const target=theme.dataset.theme==='dark'?'light':'dark';
   theme.click();
   await wait('theme toggle without navigation',()=>theme.dataset.theme===target&&d.documentElement.dataset.theme===target&&home()&&original===leaf());
   await IOUtils.writeUTF8(marker,target);
   report.reader=cfg.reader;
   report.leafRemote=!!original?.isRemoteBrowser;
   if(broken){
     report.recoveryMessage=q('#fallbackNotice').textContent.trim().slice(0,150);
     check(report.recoveryMessage&&!q('#embedHost browser')&&!q('.tile'),'Missing local fallback after engine failure');
     checks.push('handled corrupt engine');
   }else{
     const uri=original.currentURI;
     check(report.leafRemote&&!original.contentPrincipal?.isSystemPrincipal&&original.contentPrincipal?.originNoSuffix===uri.prePath&&
       /^http:\/\/127\.0\.0\.1:\d{4,5}\/[A-Za-z0-9_-]{20,64}\/\?zotero=1#jr=/.test(uri.spec),'Unexpected Leaf origin or handshake');
     const ready=JSON.parse(decodeURIComponent(uri.spec.split('#jr=')[1]));
     report.figureCount=Number(q('#leafStage').dataset.count);
     check(ready.action==='ready'&&ready.count===report.figureCount&&report.figureCount===(cfg.scenario==='image'?1:0),'Unexpected Leaf library');
     checks.push('remote Leaf ready');
     if(cfg.scenario==='image'){
       // Fetch only from the validated, isolated process, never the public web.
       const base=uri.spec.split('?')[0];
       const get=(path,kind='text')=>Zotero.HTTP.request('GET',base+path,{responseType:kind,anon:true,followRedirects:false,errorDelayMax:0,timeout:5000});
       const data=JSON.parse((await get('api/library')).responseText);
       const fig=data.papers[0]?.figures[0];
       check(data.papers.length===1&&fig?.caption==='MarkerPlotToken'&&/^[\da-f]{16}-1$/.test(fig.id),'Synthetic fixture not found');
       const thumb=new Uint8Array((await get('thumb/'+fig.id,'arraybuffer')).response);
       check(thumb.length>100&&thumb[0]===255&&thumb[1]===216,'Missing local thumbnail');
       const png=new DataView((await get('image/'+fig.id,'arraybuffer')).response);
       check(png.getUint32(0)===0x89504e47&&png.getUint32(16)===24&&png.getUint32(20)===16,'Invalid full image');
       checks.push('local thumbnail','local figure');
     }
   }
   if(cfg.reader){
     await wait('saved PDF tab',()=>win.Zotero_Tabs.selectedType==='reader'&&win.Zotero_Tabs.numTabs===2);
     await sleep(950);
     check(home(),'Reader restore hid the dashboard');
     await wait('restored companion',()=>doc.querySelector('iframe.jr-reader-pane')?.contentDocument?.getElementById('article'));
     checks.push('restored PDF pane');
   }
   await record('checking');
   await page('inbox','#inbox');
   await wait('native report list',()=>q('[data-a="show"][data-i="'+seed.note+'"]')&&q('.excerpt')?.textContent.includes(body));
   check(!q('#intakeSummary,.intake-box'),'Reading library should not render the intake queue');
   for(const [term,name] of [['PhotoNoteToken','native note search'],['GardenAtlas','native paper search']]){
     fill('inbox',term);click('[data-a="filter"]');
     await wait(name,()=>q('[data-a="show"][data-i="'+seed.note+'"]')&&q('.excerpt')?.textContent.includes(body));
   }
   await page('daily','#planEditor');
   check(!q('#pipeline,#projectKey,#ownInfo')&&q('#intakeSummary')?.hidden,'Daily plan legacy UI');
   click('#mode-queue');
   await wait('intake progress',()=>!q('#intakeSummary').hidden&&q('#weeklySection').hidden);
   click('#mode-week');
   await page('queue','#mode-queue.on');
   check(q('#weeklySection').hidden&&!q('#intakeSummary').hidden,'Direct queue route failed');
   if(!broken){
     check(q('#embedHost browser')===original,'Leaf was destroyed by utility navigation');
     homeButton.click();
     await wait('return from tools',()=>home()&&leaf()===original);
     homeButton.click();
     await wait('return to native tab',()=>!a.visible);
     homeButton.click();
     await wait('reuse Leaf',()=>home()&&leaf()===original);
     await a.open('fig','MarkerPlotToken');
     await wait('figure search route',()=>leaf()===original&&original.currentURI.spec.includes('#q=MarkerPlotToken'));
   }
   await a.open('desk');
   await wait('tab desk',home,15000);
   if(cfg.scenario==='rebuild'){
     const dir=PathUtils.join(PathUtils.join(PathUtils.parent(Services.dirsvc.get('TmpD',Components.interfaces.nsIFile).path),'local'),'YeMai');
     const index=JSON.parse(await IOUtils.readUTF8(PathUtils.join(dir,'zotero-index-v1.json')));
     check(index.schema===1&&Array.isArray(index.papers),'Missing rebuilt index');
     checks.push('rebuild completed');
   }
   await sleep(350);
   check(home()&&(broken||leaf()===original),'Home not restored after navigation');
   for(const m of Services.console.getMessageArray()){
     const text=String(m.message??m);
     if(!/jun-research|junresearch/i.test(text))continue;
     if(/uncaught|unhandled|ReferenceError|TypeError|SyntaxError/i.test(text))errors.push(text.slice(0,225));
     else if(report.recoveryMessage&&/NS_ERROR_FILE_NOT_FOUND.+nsIZipReader\.extract|组件解包校验失败/.test(text))report.handledEngineError=true;
     else if(/JavaScript Error/i.test(text))errors.push(text.slice(0,225));
   }
   check(!errors.length,'Page errors '+errors.join(' '));
   return {version:a.version,auto:true,case:cfg.scenario,summary:checks.length,reader:cfg.reader};
 }finally{
   w.removeEventListener('error',capture,true);w.removeEventListener('unhandledrejection',capture);
 }
}
