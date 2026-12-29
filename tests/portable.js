// Isolated Zotero: exercise the XPI worker with no Python on PATH, no
// user credentials and no network. No real data directory may be used.
async function test({plugin,OPTIONS,report,record}){
 const a=Zotero.JunResearch,profile=PathUtils.profileDir,local=PathUtils.join(PathUtils.parent(Services.dirsvc.get('TmpD',Components.interfaces.nsIFile).path),'local');
 const join=(...parts)=>PathUtils.join(...parts);
 if(!plugin?.isActive||!a||OPTIONS.profile!==profile||
   !/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/i.test(profile)||
   join(PathUtils.parent(profile),'local')!==local||
   Services.prefs.getIntPref('network.proxy.type')!==1||
   await IOUtils.exists(join(profile,'Private')))throw Error('Empty isolated offline lab required');
 const scope=Components.utils.getGlobalForObject(a.open),runtime=scope.LocalRuntime;
 report.tests=[];
 async function check(name,value){
  if(!value)throw Error(name);
  report.tests.push(name);await record('testing')
 }
 await check('no inherited Python environment',!Services.env.get('PYTHONPATH')&&!Services.env.get('PYTHONHOME')&&
    !/python/i.test(Services.env.get('PATH')));
 await check('isolated data root',runtime.root()===profile&&!runtime.legacy()&&runtime.papers()===join(profile,'Papers'));
 const exe=await runtime.engine();
 await check('review worker extracted under the local account',exe.startsWith(join(local,'JunResearch','engines'))&&
    PathUtils.filename(exe)==='YeMaiReview.exe'&&await IOUtils.exists(exe));
 const probe=await runtime.json(['--self-test']);
 await check('embedded runtime started',probe.ok&&probe.frozen);
 await check('PDFium and synthetic figure',probe.pages===1&&probe.figures===1);
 await check('review, translation and TLS loaded',probe.review&&probe.translation&&probe.tls);
 const canonical=await runtime.json(['--realpaths'],[profile,join(profile,'目录 名')]);
 await check('Unicode folders and spaces',canonical[0]===profile&&canonical[1]===join(profile,'目录 名'));
 for(const job of [{text:'Local test',langto:'zh-CN'},{paragraphs:['Title','Sample text'],langto:'zh-CN'}]){
  const name='jr-translate-'+Services.uuid.generateUUID().toString().slice(1,-1);
  const path=join(profile,name+'.json'),out=join(profile,name+'.result');
  await IOUtils.writeUTF8(path,JSON.stringify(job),{mode:'create'});
  await runtime.translate(path);
  const result=JSON.parse(await IOUtils.readUTF8(out));
  await check((job.text?'selection':'paragraphs')+' translation stops locally without a key',
   result.error?.includes('翻译密钥')&&!result.translation&&!result.translations);
 }
 const dir=join(profile,'Papers','TEST1234');
 await IOUtils.makeDirectory(dir,{createAncestors:true,ignoreExisting:true});
 await IOUtils.writeUTF8(join(dir,'request.json'),JSON.stringify({mode:'review'}),{mode:'create'});
 const status=await runtime.review(dir);
 const r=JSON.parse(await IOUtils.readUTF8(join(dir,'result.json')));
 await check('no PDF results in an unbilled receipt',status===1&&!r.ok&&!r.uncertain&&r.micro===0);
 const another=join(profile,'Papers','TEST5678');
 await IOUtils.makeDirectory(another,{ignoreExisting:true});
 await check('restore never submits unfinished work',await runtime.review(another,true)===1&&!await IOUtils.exists(join(another,'result.json')));
 await check('paid plan still off',!scope.Daily.state(true).ai&&!scope.Daily.state(true).pending);
 return true
}
