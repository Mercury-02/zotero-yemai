// Only public preferences cross the Zotero preference boundary. Credentials
// travel through a private subprocess pipe, never files, command lines or URLs.
var ReviewConfig=(()=>{
'use strict';
const vendors={
 original:{name:'OpenAI · 沿用原配置',model:'gpt-5.4-mini-2026-03-17',base:'https://api.openai.com/v1'},
 openai:{name:'OpenAI',model:'gpt-5.4-mini-2026-03-17',base:'https://api.openai.com/v1',input:750,output:4500},
 deepseek:{name:'DeepSeek',model:'deepseek-flash',base:'https://api.deepseek.com/v1',input:300,output:1200},
 qwen:{name:'通义千问 · 百炼',model:'qwen-plus',base:'https://dashscope.aliyuncs.com/compatible-mode/v1'},
 custom:{name:'自定义 · OpenAI 兼容',model:'',base:''}
};
const pref='review.profile.v1';
const lab=()=>/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/i.test(PathUtils.profileDir);
const python='D:\\python3.12\\python.exe';
let changing=false;
function normalize(raw){
 if(raw===null)return null;
 const {vendor,model,input,output}=raw||{};
 if(!Object.hasOwn(vendors,vendor)||vendor==='original')throw Error('请选择解读厂商。');
 if(typeof model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/.test(model)||/^sk-/i.test(model))
  throw Error('请填写服务商提供的模型 ID，请勿在这里输入密钥。');
 let base='';
 if(vendor==='custom'){
  const value=String(raw.base||'').trim().replace(/\/+$/,'');
  let u;
  try{u=new URL(value)}catch{}
  if(!u||u.protocol!=='https:'||!u.hostname.includes('.')||u.search||u.hash||u.password||u.username||
     !/^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._~-]+)*$/.test(value)||
     /(?:\/\.\.?\/|\/\.\.?$|\/sk-|\/api[_-]?key)/i.test(value)||/(?:^|\.)localhost$/i.test(u.hostname))
    throw Error('请填写公共 HTTPS 接口根地址，不含密钥、参数或片段。');
  base=u.origin+u.pathname.replace(/\/+$/,'');
  if(/\/(?:chat\/completions|responses|models)$/i.test(base))throw Error('请填接口根地址，如 https://example.org/v1，去掉末尾的具体请求路径。');
 }
 if(![input,output].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=1000000))
  throw Error('输入和输出单价需在 0.001 至 1000 美元之间，最多三位小数。');
 return {vendor,model,base,input,output,reserve:input*400+output*20};
}
function read(){
 const raw=JR.readPref(pref,'');
 if(!raw)return {active:'original',saved:{}};
 try{
  const {active,saved}=JSON.parse(raw);
  if(!Object.hasOwn(vendors,active))throw Error();
  const profiles={};
  for(const key of Object.keys(vendors)){
   if(key==='original'||!Object.hasOwn(saved,key))continue;
   const entry=normalize(saved[key]);
   if(!entry||entry.vendor!==key)throw Error();
   profiles[key]=entry;
  }
  if(active!=='original'&&!profiles[active])throw Error();
  return {active,saved:profiles};
 }catch{return {active:'original',saved:{},invalid:true}}
}
const current=()=>{const cfg=read();return cfg.saved[cfg.active]||null};
const vendor=p=>vendors[p?.vendor||'original'];
const target=p=>p?.base||vendor(p).base;
const material=p=>!p||p.vendor==='openai'?'论文 PDF 与书目信息':'提取的全文文字、图注与书目信息';
const name=p=>p?vendor(p).name:'OpenAI';
const describes=p=>name(p)+' · '+(p?.model||vendor(p).model);
async function invoke(args,data,limit=42000){
 // No shell and no user-provided arguments. Python -I -S isolates imports.
 const {Subprocess}=ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs');
 let child,timer;
 try{
  child=await Subprocess.call({command:python,arguments:['-I','-S','-B','-X','utf8',...args],stderr:'ignore'});
  timer=setTimeout(()=>{try{child.kill()}catch{}},limit);
  await child.stdin.write(JSON.stringify(data));
  await child.stdin.close();
  let buf='';
  while(buf.length<65536){
   const part=await child.stdout.readString();
   if(!part)break;
   buf+=part;
  }
  const result=await child.wait();
  if(result.exitCode!==0||!buf||buf.length>=65536)throw Error();
  return JSON.parse(buf);
 }catch{
  try{child?.kill()}catch{}
  throw Error('无法连接本机配置组件，请检查本机 Python 和解读程序。');
 }finally{clearTimeout(timer)}
}
async function call(op,profile,key=''){
 const p=normalize(profile);
 if(!['status','verify','save','clear'].includes(op))throw Error('无效的操作。');
 if(typeof key!=='string'||key.length>1024||/[\s\x00-\x1f\x7f]/.test(key))throw Error('请检查 API 密钥格式。');
 if(key&&(p?.model===key||p?.base?.includes(key)))throw Error('密钥不能用作模型或接口地址。');
 const args=[await JR.engine('review'),'--provider'];
 if(lab())args.push('--lab-dir',PathUtils.profileDir);
 const resp=await invoke(args,{op,profile:p,...(key?{key}:{})});
 if(resp?.ok!==true){
  const msg=String(resp?.error||'请检查凭据和模型设置。').slice(0,220);
  throw Error(key&&msg.includes(key)||/sk-[A-Za-z0-9]/i.test(msg)?'服务未通过验证，请检查密钥。':msg);
 }
 return {configured:resp.configured===true,legacy:resp.legacy===true};
}
async function ready(){
 if(changing)throw Error('正在切换解读配置，请稍后再试。');
 if(read().invalid)throw Error('模型设置异常，请在设置与备份中重新保存。');
 const p=current();
 if(!(await call('status',p)).configured)throw Error('未找到可用的解读密钥，请在设置与备份中配置。');
}
async function update(op,profile,key=''){
 if(changing||Daily.changing)throw Error('配置正在保存，请稍后再试。');
 const daily=Daily.state(true);
 if(daily.pending||daily.running||daily.queue?.working)throw Error('正在处理论文，请在本次解读完成后再切换。');
 if(!['save','clear'].includes(op))throw Error('不支持的配置操作。');
 const p=normalize(profile),id=p?.vendor||'original',cfg=read();
 const cost=(p?.reserve??390000)/1e6;
 if(op==='save'&&daily.ai&&daily.budget<cost)throw Error('月预算不足以预留一篇解读。请先调整计划与预算。');
 if(op==='clear'&&(!p||daily.ai&&current()?.vendor===id&&target(current())===target(p)))
  throw Error('请先关闭 API 深度解读或切换其他服务，然后再移除使用中的密钥。');
 changing=true;
 try{
  if(op==='clear')return await call('clear',p);
  const status=await call(key?'save':'status',p,key);
  if(!status.configured)throw Error('请先填写此服务的 API 密钥。');
  if(p)cfg.saved[id]=p;
  JR.configure(pref,JSON.stringify({active:id,saved:cfg.saved}));
  Services.prefs.savePrefFile(null);
  return status;
 }finally{changing=false}
}
async function locations(){
 const path=PathUtils.join.bind(PathUtils),dir=Zotero.DataDirectory.dir,local=Services.env.get('LOCALAPPDATA');
 const root=lab()?PathUtils.profileDir:'D:\\ZoteroResearch';
 const fallback=path(local,'JunResearch','Papers');
 const papers=path(root,'Papers');
 const rows=[
  ['Zotero 数据目录','条目、笔记、分类与期刊样式',dir],
  ['附件存储','Zotero 管理的 PDF 和附件',path(dir,'storage')],
  ['论文归档','选读原文、解读报告与图版',!lab()&&!await IOUtils.exists(papers)&&await IOUtils.exists(fallback)?fallback:papers],
  ['叶脉图库','本机图版索引、图集与收藏',path(local,'YeMai')],
  ['拾页写作','草稿、引用记录与原文索引',path(local,'Shiye')],
  ['迁移备份','迁移时保留的文件，不会自动更新',path(root,'Backups')]
 ];
 // Read final targets, including NTFS directory junctions, rather than
 // guessing where the user stores Zotero or following arbitrary page input.
 const resolved=await invoke(['-c','import json,sys,os;print(json.dumps([os.path.realpath(p) for p in json.load(sys.stdin)]))'],rows.map(r=>r[2]),6000).catch(()=>[]);
 return Promise.all(rows.map(async([label,help,original],i)=>{
  const target=typeof resolved[i]==='string'&&/^[A-Za-z]:[\\/]/.test(resolved[i])?resolved[i]:original;
  const exists=await IOUtils.stat(target).then(s=>s.type==='directory',()=>false);
  return {label,help,path:target,exists,link:original.toLowerCase()!==target.toLowerCase()?original:''};
 }));
}
return {vendors,read,current,name,describes,target,material,normalize,ready,update,locations,
 status:p=>call('status',p),verify:(p,k)=>call('verify',p,k),get busy(){return changing}};
})();
