// Exercise the packaged editor, Shiye export service, remote browser and native save.
// The only stub is the OS file dialog, redirected to the disposable profile.
async function test({win,doc,plugin,OPTIONS,sleep,record,report}){
 const a=Zotero.JunResearch;
 const local=PathUtils.join(PathUtils.parent(Services.dirsvc.get('TmpD',Components.interfaces.nsIFile).path),'local');
 if(OPTIONS.profile!==PathUtils.profileDir||OPTIONS.data!==Zotero.DataDirectory.dir||
   !/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/.test(OPTIONS.profile)||PathUtils.parent(local)!==PathUtils.parent(OPTIONS.profile))throw Error('Lab only');
 report.tests=[];
 const q=s=>a.window?.document.querySelector(s);
 const status=()=>q('#writerStatus')?.textContent;
 async function check(msg,fn,ms=12000){
  for(let i=0;i<ms/100;i++){if(await fn()){report.tests.push(msg);await record('testing');return}await sleep(100)}
  throw Error(msg+' '+status())
 }
 await check('home ready',()=>a.visible&&a.current?.atHome()&&q('#leafStage[data-state="ready"]'),65000);
 const scope=Components.utils.getGlobalForObject(a.open);
 if(!scope.LeafActions||scope.JunAddon!==a)throw Error('No bootstrap scope');
 const dest=PathUtils.join(OPTIONS.profile,'word-test.docx');
 const I=Components.interfaces,FP=I.nsIFilePicker;
 const picks=[];let rv=FP.returnOK;
 const classes={'@mozilla.org/filepicker;1':{createInstance:()=>({
    init(b,title,mode){this.title=title;this.mode=mode},appendFilter(label,pattern){this.pattern=pattern},
    open(cb){picks.push(this);this.file={path:dest};cb(rv)}
 })}};
 const fx={Zotero,Components:{classes,interfaces:I},IOUtils,Services};
 Services.scriptloader.loadSubScriptWithOptions(a.root+'leafactions.js',{target:fx,ignoreCache:true});
 const real=scope.LeafActions.saveWord;
 scope.LeafActions.saveWord=fx.LeafActions.saveWord;
 if(scope.LeafActions.saveWord!==fx.LeafActions.saveWord)throw Error('No isolated picker');
 try{
  // hostlab disables Zotero's initial data installation. Seed two official styles in the lab only.
  const styleDir=Zotero.getStylesDirectory().path;
  if(PathUtils.parent(styleDir)!==OPTIONS.data)throw Error('Not the lab data folder');
  const jar=Components.classes['@mozilla.org/libjar/zip-reader;1'].createInstance(I.nsIZipReader);
  const exe=Services.dirsvc.get('XREExeF',I.nsIFile);
  jar.open(Zotero.File.pathToFile(PathUtils.join(exe.parent.path,'app','omni.ja')));
  try{
   for(const styleName of ['nature.csl','apa.csl']){
    const path=PathUtils.join(styleDir,styleName);
    if(!await IOUtils.exists(path))jar.extract('styles/'+styleName,Zotero.File.pathToFile(path));
   }
  }finally{jar.close()}
  await Zotero.Styles.reinit();
  const item=new Zotero.Item('journalArticle');
  for(const [k,v] of Object.entries({title:'Comparative atlas example',publicationTitle:'Example Journal',volume:'12',issue:'3',pages:'100-112',date:'2026',DOI:'10.1234/example',abstractNote:'EXCLUDE ABSTRACT'}))item.setField(k,v);
  item.setCreators([{lastName:'Chen',firstName:'Jin',creatorType:'author'}]);
  await item.saveTx();
  const path=PathUtils.join(OPTIONS.profile,'fixture.pdf');
  let pdf='%PDF-1.4\n',index='xref\n0 4\n0000000000 65535 f \n';
  ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> >>'].forEach((s,i)=>{
    index+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+s+'\nendobj\n';
  });
  await IOUtils.writeUTF8(path,pdf+index+'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n');
  const att=await Zotero.Attachments.linkFromFile({file:Zotero.File.pathToFile(path),parentItemID:item.id,contentType:'application/pdf'});
  await a.open('write');
  await check('writer ready',()=>!q('.working')&&!q('#embedded').hidden&&q('#writerHost browser')?.currentURI?.spec.endsWith('/?zotero=1'),50000);
  const b=q('#writerHost browser'),page=b.currentURI.spec;
  const url=(await IOUtils.readUTF8(PathUtils.join(local,'Shiye','session.url.txt'))).trim();
  if(page!==url+'/?zotero=1'||!b.isRemoteBrowser||b.contentPrincipal?.originNoSuffix!==url)throw Error('Lab session');
  const html=(await Zotero.HTTP.request('GET',url+'/',{anon:true})).responseText;
  const token=/<meta name="session" content="([A-Za-z0-9_-]{42,48})">/.exec(html)[1];
  await check('current editor has Word controls',()=>!status()&&html.includes('data-act="docx"')&&html.includes('zotero-word'));
  const post=async(action,data)=>Zotero.HTTP.request('POST',url+'/api/'+action,{anon:true,successCodes:false,
    headers:{'X-Shiye':token,'Content-Type':'application/json'},body:JSON.stringify(data),logBodyLength:0});
  const catalog=JSON.parse((await post('styles',{})).responseText);
  const ck=item.libraryID+'/'+item.key;
  const cache=JSON.parse(await IOUtils.readUTF8(PathUtils.join(local,'Shiye','writer-csl.json')));
  if(!cache.styles.length)throw Error('No native CSL styles');
  await check('Zotero style discovery and default Nature',()=>catalog[0]?.id==='nature'&&catalog.some(row=>row.id==='apa')&&cache.styles.length===catalog.length);
  const style=JSON.parse((await post('style-data',{id:'nature',keys:[ck]})).responseText);
  const rec=style.items?.[ck];
  if(!rec)throw Error('Missing native CSL record '+Object.keys(cache.items||{}).length);
  await check('full Zotero journal metadata',()=>rec.author[0].family==='Chen'&&rec.issued['date-parts'][0][0]==2026&&rec.volume==12&&rec.issue==3&&rec.page.includes('112')&&rec.DOI==='10.1234/example');
  await check('no abstract or path copied',()=>!JSON.stringify(rec).includes('EXCLUDE ABSTRACT')&&!JSON.stringify(rec).includes('fixture.pdf'));
  const draft={title:'跨物种单细胞图谱的比较',body:'## 研究背景\n不同物种的数据如何放在同一坐标系中比较？\n## 证据与讨论\n图中展示了三种物种的细胞分布 [1]。后续可按细胞类型核对相邻区域。',
   refs:[{number:1,id:1,docId:1,name:'example.pdf',location:'第 3 页',text:'The example illustrates the distribution of cells across three species.',
    source:{libraryID:1,key:'ABCDEFGH',itemKey:'BCDEFGHJ',authors:'Chen J',date:'2026',title:'Comparative atlas example',journal:'Example',doi:'10.1234/example'}},
    {number:2,id:2,docId:2,name:'unused.pdf',location:'第 5 页',text:'UNUSED'}]};
  draft.refs[0].source.itemKey=item.key;
  draft.refs[0].source.key=att.key;
  draft.refs[0].source.libraryID=item.libraryID;
  const load=async file=>(await Zotero.HTTP.request('GET',url+'/'+file,{anon:true})).responseText;
  // Only the isolated test host uses the actual writer's JS on a synthetic draft.
  const sb=Components.utils.Sandbox(Services.scriptSecurityManager.createNullPrincipal({}),{wantXrays:false});
  const code=await load('citeproc.js');
  const refcode=await load('references.js');
  const langs=JSON.parse((await post('style-languages',{})).responseText);
  const expr='const fixture='+JSON.stringify({style,langs,draft})+';const api=async key=>key==="style-languages"?fixture.langs:fixture.style;const structuredClone=x=>JSON.parse(JSON.stringify(x));';
  const formatted=await Components.utils.evalInSandbox(code+'\n'+refcode+'\n'+expr+'\nReferences.format("nature",fixture.draft.body,fixture.draft.refs).then(x=>JSON.stringify(x))',sb);
  draft.formatted=JSON.parse(formatted);
  await check('Nature citation and sorted bibliography',()=>draft.formatted.citations[0].html.includes('<sup>1</sup>')&&draft.formatted.bibliography.length===1&&draft.formatted.bibliography[0].html.includes('112'));
  async function send(){
   const resp=await post('word-ticket',draft);
   const {ticket}=JSON.parse(resp.responseText);
   if(resp.status!==200||!/^[0-9a-f]{32}$/.test(ticket))throw Error('Ticket failed');
   b.loadURI(Services.io.newURI(page+'#word='+ticket),{triggeringPrincipal:b.contentPrincipal});
   return ticket;
  }
  const ticket=await send();
  await check('DOCX saved through embedded editor',async()=>status()==='已保存 Word 文稿'&&await IOUtils.exists(dest));
  const bytes=await IOUtils.read(dest);
  await check('DOCX bytes and filename',()=>bytes.length>1000&&bytes[0]===80&&bytes[1]===75&&picks.length===1&&picks[0].defaultString===draft.title+'.docx'&&picks[0].pattern==='*.docx'&&picks[0].mode===FP.modeSave);
  const replay=await post('word-file',{ticket});
  await check('single use export',()=>replay.status!==200);
  rv=FP.returnCancel;
  delete draft.formatted;draft.title='取消导出';draft.body='不应写入';
  await send();
  await check('cancel export',()=>status()==='已取消导出'&&picks.length===2);
  const still=await IOUtils.read(dest);
  await check('cancel leaves saved file untouched',()=>still.length===bytes.length&&still.every((x,i)=>x===bytes[i]));
 }finally{scope.LeafActions.saveWord=real}
 await plugin.disable();return true;
}
