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
 async function invoke(args,data,limit,writer=false){
  const {Subprocess}=ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs');
  const exe=writer?await JR.engine('Shiye'):await engine();
  let child,timer,expired=false;
  try{
   child=await Subprocess.call({command:exe,arguments:writer?args:['--root',root(),...args],stderr:'pipe'});
   // Drain stderr concurrently and discard it. A desktop launch may have
   // no valid standard error handle, even though a test host has one.
   const drain=async()=>{try{while((await child.stderr.readString()).length){}}catch{}};
   void drain();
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
 async function radar(op,data){
  const writer=op==='--radar-rank';
  if(!writer){
   if(op!=='--radar-expand')throw Error('未知的文献雷达操作。');
   if(lab())return {ok:false,error:'隔离环境未启用在线扩词。'};
   let status;
   try{status=await ReviewConfig.status({...ReviewConfig.vendors.openai,vendor:'openai'})}
   catch{return {ok:false,error:'无法读取 OpenAI 解读密钥，未提交扩词。'}}
   if(!status.configured)return {ok:false,error:'未配置 OpenAI 解读密钥。'};
   const note='将使用'+(status.legacy?'旧版 OpenAI 密钥':'已保存的 OpenAI 解读密钥')+
    '调用 GPT-5.4 mini，按用量单独计费，不计入每日解读预算。仅向模型发送以下检索词和主题。'+
    '\n\n'+data.query+(data.topic?'\n主题　'+data.topic:'')+
    '\n\n取消将改用本地词表继续检索，关键词仍会发送到已启用的文献数据库。';
   if(!Services.prompt.confirm(Zotero.getMainWindow(),'文献雷达 · 确认在线扩词',note))
    return {ok:false,error:'已取消在线扩词。'};
  }
  const dir=join(PathUtils.profileDir,'jun-radar');
  await IOUtils.makeDirectory(dir,{ignoreExisting:true});
  const base=join(dir,'jr-radar-'+Services.uuid.generateUUID().toString().slice(1,-1));
  const input=base+'.json',output=base+'.result';
  try{
   await IOUtils.writeUTF8(input,JSON.stringify(data),{mode:'create'});
   await invoke([op,input],undefined,writer?300000:155000,writer);
   if(!await IOUtils.exists(output))throw Error('检索组件未返回结果。');
   return JSON.parse(await IOUtils.readUTF8(output));
  }finally{
   for(const file of [input,output])try{await IOUtils.remove(file,{ignoreAbsent:true})}catch{}
  }
 }
 return {radar,appData,local,root,papers,legacy,engine,json,review,translate};
})();
