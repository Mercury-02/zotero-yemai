// One data root for the gallery, review worker, receipts and credentials.
// Version 2.9.6 and earlier could already have linked attachments outside
// LocalAppData. Keep existing links intact, never create that legacy drive.
var LocalRuntime = (() => {
 'use strict';
 const join=(...parts)=>PathUtils.join(...parts);
 const lab=()=>/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/i.test(PathUtils.profileDir);
 const pref='storage.layout.v1';
 // Windows environment strings can lose characters outside the active code page.
 function appData(){
  if(lab())return join(PathUtils.parent(PathUtils.profileDir),'local');
  try{return Services.dirsvc.get('LocalAppData',Components.interfaces.nsIFile).path}
  catch{
   const dir=Services.env.get('LOCALAPPDATA');
   return dir&&!dir.includes('?')?dir:PathUtils.localProfileDir;
  }
 }
 const local=()=>join(appData(),'JunResearch');
 let chosen;
 function location(){
  if(chosen)return chosen;
  if(lab())return chosen={path:PathUtils.profileDir,legacy:false};
  const mode=JR.readPref(pref,'');
  const prior=mode==='legacy'||(!mode&&['daily.settings','daily.records','daily.inbox.v1','review.profile.v1','daily.pending']
    .some(name=>!!JR.readPref(name,'')));
  if(prior){
   // Only check the old fixed location for profiles with an earlier setup.
   const old='D:\\ZoteroResearch';
   try{
    const f=Zotero.File.pathToFile(old);
    if(f.exists()&&f.isDirectory()&&f.isWritable()&&
       ['Papers','Private','ReviewCache'].some(name=>{
        const child=Zotero.File.pathToFile(join(old,name));
        return child.exists()&&child.isDirectory()
       })){
     if(!mode)JR.configure(pref,'legacy');
     return chosen={path:old,legacy:true};
    }
   }catch{}
  }
  // Never switch an existing new profile to a different drive on restart.
  if(!mode)JR.configure(pref,'local');
  return chosen={path:local(),legacy:false};
 }
 const root=()=>location().path;
 const papers=()=>join(root(),'Papers');
 const legacy=()=>location().legacy;
 const engine=()=>JR.engine('YeMaiReview');
 // Subprocess uses pipes and no shell. The worker accepts a fixed set of
 // operations, with secrets only in JSON on stdin and files for large jobs.
 async function invoke(args,data,limit){
  const {Subprocess}=ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs');
  const exe=await engine();
  let child,timer,expired=false;
  try{
   child=await Subprocess.call({command:exe,arguments:['--root',root(),...args],stderr:'ignore'});
   timer=setTimeout(()=>{expired=true;try{child.kill()}catch{}},limit);
   if(data!==undefined)await child.stdin.write(JSON.stringify(data));
   await child.stdin.close();
   let buf='';
   while(true){
    const chunk=await child.stdout.readString();
    if(!chunk)break;
    buf+=chunk;
    if(buf.length>65536)throw Error();
   }
   const {exitCode}=await child.wait();
   if(expired)throw Error();
   return {exitCode,buf};
  }catch{
   try{child?.kill()}catch{}
   throw Error(expired?'内置组件处理超时，请检查任务状态。':'内置处理组件无法运行，请检查安装包和本机执行权限。');
  }finally{clearTimeout(timer)}
 }
 async function json(args,data,limit=42000){
  if(!['--provider','--realpaths','--self-test'].includes(args[0]))throw Error('未知的本机操作。');
  const {exitCode,buf}=await invoke(args,data,limit);
  try{if(exitCode===0&&buf)return JSON.parse(buf)}catch{}
  throw Error('内置组件没有返回有效结果，请检查安装包是否完整。');
 }
 async function review(dir,restore=false){
  // Nonzero exit is also a valid negative receipt. Daily.finishReview reads
  // that receipt to reconcile usage and must not automatically resubmit.
  return (await invoke(['--review',dir,...(restore?['--restore']:[])],undefined,20*60*1000)).exitCode;
 }
 async function translate(job){
  if(PathUtils.parent(job)!==PathUtils.profileDir||!/^jr-translate-[a-zA-Z0-9-]+\.json$/.test(PathUtils.filename(job)))
    throw Error('翻译请求位置无效。');
  if((await invoke(['--translate',job],undefined,720000)).exitCode!==0)
    throw Error('翻译组件未能完成任务，请先检查本机配置与用量。');
 }
 return {appData,local,root,papers,legacy,engine,json,review,translate};
})();
