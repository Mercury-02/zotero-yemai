async function test({win,doc,plugin,OPTIONS,sleep,record,report}){
 const a=Zotero.JunResearch;
 const local=PathUtils.join(PathUtils.parent(Services.dirsvc.get('TmpD',Components.interfaces.nsIFile).path),'local');
 if(OPTIONS.profile!==PathUtils.profileDir||OPTIONS.data!==Zotero.DataDirectory.dir||
   !/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/.test(OPTIONS.profile)||PathUtils.parent(local)!==PathUtils.parent(OPTIONS.profile))throw Error('Lab only');
 report.tests=[];
 async function check(msg,fn,ms=15000){
  for(let i=0;i<ms/100;i++){if(fn()){report.tests.push(msg);await record('testing');return}await sleep(100)}
  let m=a.window?.document.querySelector('#view')?.innerText;
  throw Error(msg+' '+String(m||'-').slice(0,130)+' '+a.window?.document.querySelector('#status')?.innerText)
 }
 await check('auto',()=>a.visible&&a.current?.atHome()&&a.window?.document.querySelector('#app.leafHome #leafStage[data-state="ready"]:not([hidden]) #embedHost browser'),65000);
 const w=a.window,q=s=>w.document.querySelector(s);
 const leaf=q('#embedHost browser'),top=id=>doc.getElementById('jun-research-'+id);
 report.leafRemote=leaf.isRemoteBrowser;
 const uri=leaf.currentURI;
 if(!report.leafRemote||leaf.contentPrincipal?.isSystemPrincipal||leaf.contentPrincipal?.originNoSuffix!==uri.prePath||
    !/^http:\/\/127\.0\.0\.1:\d{4,5}\/[A-Za-z0-9_-]{20,64}\/\?zotero=1#jr=/.test(uri.spec))throw Error('Unexpected Leaf browser');
 const ready=JSON.parse(decodeURIComponent(uri.spec.split('#jr=')[1]));
 report.figureCount=Number(q('#leafStage').dataset.count);
 if(ready.action!=='ready'||ready.count!==report.figureCount||!Number.isSafeInteger(ready.count)||ready.count<0)throw Error('Leaf did not confirm the library');
 await check('leaf embedded',()=>q('#leafWaiting').hidden&&q('#embedded').hidden&&!q('#writerHost browser'));
 const act=s=>{const el=q(s);if(!el||el.disabled)throw Error('Missing '+s);el.click()};
 const btn=n=>act('[data-a="'+n+'"]');
 async function page(n,s){
  if(a.current.atHome()||!q('#n-'+n))await a.open(n);else act('#n-'+n);
  await check(n,()=>!a.current.atHome()&&!q('.loader')&&(!q('#n-'+n)||q('#n-'+n+'.on'))&&!!q(s),14000)
 }
 async function tool(n){
  const toggle=top('tools'),popup=top('tools-popup'),item=top('tool-'+n);
  toggle.click();
  await check('tools '+n,()=>popup.state==='open'&&toggle.getAttribute('aria-expanded')==='true');
  item.dispatchEvent(new win.Event('command',{bubbles:true}));
  await check('tools dismissed '+n,()=>toggle.getAttribute('aria-expanded')==='false');
 }
 const set=(id,v)=>{let el=q('#'+id);el.value=v;el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}))};
 async function snap(n){
  await sleep(500);
  let c=w.document.createElementNS('http://www.w3.org/1999/xhtml','canvas');
  c.width=w.innerWidth;c.height=w.innerHeight;
  const ctx=c.getContext('2d');ctx.drawWindow(w,0,0,c.width,c.height,'#fff');
  if(n==='desk'||n==='desk-night'||n.startsWith('writer-')){
   // Chrome's drawWindow alone cannot paint out-of-process content.
   const remote=n.startsWith('writer-')?q('#writerHost browser'):leaf;
   const bounds=remote.getBoundingClientRect();
   const bitmap=await remote.browsingContext.currentWindowGlobal.drawSnapshot(null,1,'#ffffff');
   try{ctx.drawImage(bitmap,bounds.left,bounds.top,bounds.width,bounds.height)}finally{bitmap.close()}
  }
  await IOUtils.write(PathUtils.join(OPTIONS.profile,n+'.png'),Uint8Array.from(win.atob(c.toDataURL().split(',')[1]),c=>c.charCodeAt(0)));
 }
 win.resizeTo(1460,968);await sleep(600);report.layout=[w.innerWidth,w.innerHeight,leaf.clientWidth,leaf.clientHeight];
 const entries=['daily','queue','radar','write','protocols','inbox','settings','library'];
 await check('tab bar tools',()=>top('home')&&top('tools')&&top('tools-popup')?.querySelectorAll('menuitem').length===entries.length&&
   entries.every(n=>top('tool-'+n)?.getAttribute('data-tab')===n));
 report.writerLabel=q('#n-write')?.textContent.trim();
 if(report.writerLabel!=='拾页写作'||q('#n-desk,#n-selected,#n-fig,#n-inbox,#n-translate,#n-clips,#n-writing,#n-capture,[data-i="capture"],[data-a="capture"]')||
   q('[data-a="nav"][data-i="translate"],[data-a="nav"][data-i="clips"],[data-a="nav"][data-i="writing"]')||
   /写作与引用|批注摘录|翻译|收录图页/.test(q('aside nav').textContent))throw Error('Unexpected navigation');
 const retired=()=>q('#n-logbook,#n-ideas,[data-i="logbook"],[data-i="ideas"],[data-k="toLog"],[data-lab],#jr-archive-ready')||top('tool-logbook')||top('tool-ideas');
 await check('no retired menu or sidebar entries',()=>!retired()&&!/科研 Idea|实验记录|研究笔记/.test(q('aside').textContent));
 const nativeTheme='browser.theme.toolbar-theme';
 const theme=top('theme');
 const setTheme=async night=>{
  if(win.matchMedia('(prefers-color-scheme: dark)').matches!==night)theme.click();
  const name=night?'dark':'light';
  await check(name+' mode live',()=>w.document.documentElement.dataset.theme===name&&theme.dataset.theme===name&&
   win.matchMedia('(prefers-color-scheme: dark)').matches===night&&w.getComputedStyle(w.document.documentElement).colorScheme===name);
 };
 const before=leaf.browsingContext.currentWindowGlobal.innerWindowId;
 await setTheme(false);
 await snap('desk');
 await setTheme(true);
 await snap('desk-night');
 await check('gallery stays mounted',()=>leaf.browsingContext.currentWindowGlobal.innerWindowId===before&&Services.prefs.getIntPref(nativeTheme)===0);
 Services.prefs.setIntPref(nativeTheme,1);
 await check('native prefs update button',()=>theme.title.includes('黑夜')&&w.document.documentElement.dataset.theme==='light');
 await setTheme(true);
 await a.open('fig','C4');
 await check('C4 search',()=>q('#embedHost browser')===leaf&&leaf.currentURI.spec.includes('#q=C4'));
 await tool('inbox');
 await check('archive without queue',()=>q('#inbox')&&!q('#intakeSummary,#queueHome,.intake-box')&&!a.current.atHome());
 let it;
 if(q('[data-a="single"]')){
  btn('single');btn('commit');await check('added',()=>!q('.working')&&q('.paper [data-a="show"]'));
  it=Zotero.Items.get(+q('.paper [data-a="show"]').dataset.i);
 }else{
  if(report.figureCount)throw Error('Missing local paper import');
  // An empty fixture must still exercise note indexing and native selection.
  it=new Zotero.Item('journalArticle');it.libraryID=Zotero.Libraries.userLibraryID;
  it.setField('title','Synthetic report fixture');await it.saveTx();
  report.tests.push('added to empty fixture');
 }
 const note=new Zotero.Item('note');note.libraryID=it.libraryID;note.parentID=it.id;note.setNote('<h2>文献解读 · test</h2><p>叶脉解读 daily-Z123TEST</p><p>原标题　Mock article</p><h3>核心发现</h3><p>测试检索正文</p>');await note.saveTx();
 await a.open('inbox');set('inbox','测试检索正文');btn('filter');
 await check('full note',()=>q('.readingCard [data-a="show"]')?.dataset.i==note.id);
 btn('show');await check('switch',()=>!a.visible);await sleep(350);
 report.select=win.ZoteroPane.getSelectedItems().map(i=>i.id);
 await a.open('selected','',[it]);
 await check('selected',()=>q('.selection [data-i="write"]')&&q('.readingCard [data-a="show"]')?.dataset.i==note.id);
 if(retired())throw Error('Retired action in paper view');
 if(q('#page,[data-i="capture"],[data-a="capture"]'))throw Error('Manual capture in selection');
 if(report.figureCount){
  await check('linked figure',()=>q('.tile img')?.naturalWidth>0);
  btn('detail');await check('detail',()=>q('.large')?.naturalWidth>0);
  btn('big');await check('figure hand-off',()=>a.current.atHome()&&q('#embedHost browser')===leaf&&leaf.currentURI.spec.includes('#figure='));
 }
 await page('inbox','#inbox');
 await check('notes first',()=>q('.excerpt')&&!q('#intakeSummary,#queueHome,.intake-box'));
 if(q('.readingCard .excerpt')?.innerText!=='测试检索正文'||q('#view').innerText.includes('daily-Z123TEST'))throw Error('Duplicate metadata in report excerpt');
 await snap('notes');
 await tool('queue');
 await check('direct queue',()=>q('#n-daily.on')&&q('#intakeSummary')&&!q('#intakeSummary').hidden&&q('#weeklySection').hidden);
 act('#mode-week');await check('week only',()=>q('#intakeSummary').hidden&&!q('#weeklySection').hidden);
 if(q('#pipeline,#projectKey,#ownInfo,[data-a="forget"]')||/独立密钥|解读方式/.test(q('#view').textContent))throw Error('Old API controls');
 act('#planEditor summary');act('#ai');set('count','4');set('budget','11');
 await check('plan dirty',()=>q('#runSelection').disabled&&!q('#savePlan').disabled&&!q('#planChanged').hidden);
 const budget=q('#budget');act('#mode-queue');await sleep(2500);
 await check('draft survives tick',()=>q('#budget')===budget&&budget.value==='11'&&q('#count').value==='4'&&q('#planEditor').open);
 await snap('daily');report.settings=[q('#enabled').checked,q('#weekly').checked,!q('#paid').hidden];
 await page('radar','#query');
 if(q('#queueHome,#intakeSummary,.intake-box'))throw Error('Radar repeats queue');
 btn('openQueue');
 await check('radar to queue and draft retained',()=>q('#n-daily.on')&&!q('#intakeSummary')?.hidden&&q('#budget')?.value==='11'&&q('#count').value==='4');
 act('#discardPlan');await check('discard unpaid draft',()=>!q('#ai').checked&&q('#paid').hidden&&q('#planChanged').hidden);
 act('#planEditor summary');act('#enabled');act('#savePlan');
 await check('save local settings',()=>!q('.working')&&!q('#enabled').checked&&q('#planChanged').hidden);
 await page('radar','#query');
 // Inspect only the host browser. Never focus, type into, or save a writing draft.
 const writerReady=()=>{
  const browser=q('#writerHost browser');
  return !q('.working')&&!q('#embedded').hidden&&!q('#writerHost').hidden&&q('#leafStage').hidden&&q('#embedHost browser')===leaf&&
    q('#embedName')?.textContent==='拾页写作'&&browser?.isRemoteBrowser&&
    /^http:\/\/127\.0\.0\.1:\d{4,5}\/\?zotero=1$/.test(browser.currentURI?.spec)&&
    browser.contentPrincipal?.originNoSuffix===browser.currentURI.prePath;
 };
 await a.open('write');await check('writer embedded',writerReady,45000);
 const writer=q('#writerHost browser');
 const id=writer.browsingContext.currentWindowGlobal.innerWindowId;
 await snap('writer-night');
 await setTheme(false);await snap('writer-day');
 await check('theme retains writer and gallery',()=>writerReady()&&writer.browsingContext.currentWindowGlobal.innerWindowId===id&&leaf===q('#embedHost browser'));
 await setTheme(true);
 report.writerURI=writer.currentURI.spec;
 const origin=(await IOUtils.readUTF8(PathUtils.join(local,'Shiye','session.url.txt'))).trim();
 if(report.writerURI!==origin+'/?zotero=1')throw Error('Unexpected Shiye session');
 btn('unembed');
 await check('writer retained',()=>q('#embedded').hidden&&q('#writerHost').hidden&&q('#writerHost browser')===writer&&q('#n-radar.on'));
 act('#n-write');
 await check('writer reused',()=>writerReady()&&q('#writerHost browser')===writer&&writer.currentURI.spec===report.writerURI);
 btn('unembed');
 await page('protocols','#knowledge .kb-layout');
 await check('SOP without retired actions',()=>!retired()&&!!q('#knowledge [data-k="import"]')&&!!q('#knowledge [data-k="web"]')&&!/实验记录|科研 Idea|带入实验/.test(q('#knowledge').innerText));
 await snap('protocols');
 await page('settings','#syncSummary');if(q('[data-a="index"],[data-a="writer"],[data-i="capture"]'))throw Error('Duplicate settings actions');
 if(retired()||/实验记录|科研 Idea/.test(q('#view').innerText))throw Error('Obsolete settings');
 await check('Shiye integration',()=>q('#syncSummary [data-a="shiyeRun"]')&&q('#syncSummary [data-a="shiyeSwitch"]'));
 top('home').click();
 await check('tools to Leaf',()=>a.visible&&a.current.atHome()&&q('#app.leafHome #embedHost browser')===leaf);
 top('home').click();await check('Leaf to native tab',()=>!a.visible);
 top('home').click();await check('native tab to Leaf',()=>a.visible&&a.current.atHome()&&q('#embedHost browser')===leaf);
 for(const name of ['logbook','ideas']){
  await a.open(name);
  await check('invalid route falls back to gallery: '+name,()=>a.current.atHome()&&leaf===q('#embedHost browser')&&!retired());
 }
 report.errors=Services.console.getMessageArray().map(m=>m.message).filter(x=>x&&/jun-research|junresearch/i.test(x)&&/error|exception/i.test(x)).map(x=>x.slice(0,265)).slice(-6);
 await plugin.disable();await sleep(250);report.disabled=!['frame','home','tools','tools-popup','button','theme'].some(top);
 return report.disabled
}
