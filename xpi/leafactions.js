/* The content view can name an indexed figure, never a path or an endpoint. */
var LeafActions=(()=>{
'use strict';
const {classes:C,interfaces:I}=Components;
const busy=new WeakSet();
const controls=/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/;
const mime={md:'text/markdown',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
const reserved=/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9]|LPT[0-9])(?:[ .]|$)/i;
const own=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  keys.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).length===keys.length;
const plain=(s,n)=>typeof s==='string'&&s.length<=n&&!controls.test(s)&&!!s.trim();
const validID=s=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(s);
function requireOK(ok,message='叶脉操作参数无效。'){
  if(!ok)throw Error(message);
}
function fileOK(path,ext){
  return typeof path==='string'&&/^[A-Za-z]:[\\/]/.test(path)&&!controls.test(path)&&
    path.toLowerCase().endsWith('.'+ext)&&path.slice(3).split(/[\\/]/).every(part=>
      part&&!/[ .]$|[:*?"<>|]/.test(part)&&!reserved.test(part.normalize('NFKC')));
}
function suggested(name,ext){
  let stem=name.normalize('NFKC').trim().replace(/\.(?:md|docx|pptx|png|jpe?g|webp)$/i,'')
    .replace(/[.<>:"/\\|?*]/g,'_').replace(/\s+/g,' ').trim();
  stem=Array.from(stem).slice(0,86).join('').trim()||(ext==='docx'?'未命名草稿':ext==='png'?'叶脉图版':'叶脉图集');
  return (reserved.test(stem)?'_':'')+stem+'.'+ext;
}
async function choose(name,ext){
  const fp=C['@mozilla.org/filepicker;1'].createInstance(I.nsIFilePicker);
  fp.init(Zotero.getMainWindow().browsingContext,ext==='docx'?'拾页 · 导出 Word':'叶脉 · 另存为',I.nsIFilePicker.modeSave);
  fp.appendFilter(({docx:'Word 文档',md:'Markdown 笔记',pptx:'PowerPoint 演示文稿',png:'PNG 图片'})[ext],'*.'+ext);
  fp.defaultString=suggested(name,ext);fp.defaultExtension=ext;
  const rv=await new Promise(resolve=>fp.open(resolve));
  if(rv!==I.nsIFilePicker.returnOK&&rv!==I.nsIFilePicker.returnReplace)return null;
  const path=fp.file?.path;
  requireOK(fileOK(path,ext),'请在本机选择有效的 .'+ext+' 文件名。');
  return {path,replace:rv===I.nsIFilePicker.returnReplace};
}
async function save(target,bytes){
  const {path,replace}=target;
  const options=replace?{tmpPath:path+'.'+Services.uuid.generateUUID().toString().slice(1,-1)+'.tmp'}:{mode:'create'};
  await IOUtils.write(path,bytes,options);
}
// Only the native picker supplies the destination. A cancelled picker writes nothing.
async function saveWord({name,bytes},check){
  check();
  const target=await choose(name,'docx');
  if(!target)return false;
  check();
  await save(target,bytes);
  return true;
}
function originGuard(w,base){
  const m=typeof base==='string'&&/^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/[A-Za-z0-9_-]{20,64}\/$/.exec(base);
  requireOK(m&&+m[1]>=1024&&+m[1]<=65535,'叶脉本地会话无效。');
  const browser=w.document.querySelector('#embedHost browser');
  const current=browser?.browsingContext?.currentWindowGlobal;
  const check=()=>{
    const stage=w.document.getElementById('leafStage'),host=w.document.getElementById('embedHost');
    const principal=browser?.contentPrincipal;
    requireOK(!w.closed&&w.frameElement?.style?.display!=='none'&&w.document.getElementById('embedded')?.hidden!==false&&
      stage&&!stage.hidden&&host&&!host.hidden&&stage.contains(browser)&&
      browser===w.document.querySelector('#embedHost browser')&&browser?.isConnected&&browser.isRemoteBrowser&&
      current&&browser.browsingContext?.currentWindowGlobal===current&&principal&&!principal.isSystemPrincipal&&
      principal.originNoSuffix==='http://127.0.0.1:'+m[1]&&browser.currentURI?.spec.split('#')[0]===base+'?zotero=1',
      '叶脉页面已切换，操作已取消。');
  };
  check();
  return {browser,check};
}
async function figures(ids){
  requireOK(Array.isArray(ids)&&ids.length>=1&&ids.length<=80&&ids.every(validID)&&new Set(ids).size===ids.length);
  const available=new Map((await JR.lib()).figs.map(f=>[f.id,f]));
  requireOK(ids.every(id=>available.has(id)),'部分图版已变更，请刷新图库后重试。');
  return ids.map(id=>available.get(id));
}
async function request(base,path,body){
  const opts={anon:true,noCache:true,followRedirects:false,successCodes:false,responseType:'arraybuffer',
    timeout:120000,errorDelayMax:0,logBodyLength:0};
  if(body)Object.assign(opts,{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  let resp;
  try{resp=await Zotero.HTTP.request(body?'POST':'GET',base+path,opts)}
  catch{throw Error('叶脉本地组件未响应，请重试。')}
  requireOK(resp.status===200&&(!resp.responseURL||resp.responseURL===base+path),'叶脉未能生成文件，请刷新图版后重试。');
  const type=String(resp.getResponseHeader('Content-Type')||'').split(';')[0].trim().toLowerCase();
  const len=resp.response?.byteLength;
  requireOK(Number.isSafeInteger(len)&&len>0&&len<=(body?256:80)*1024*1024,'文件为空或过大，请减少所选图版。');
  return {bytes:new Uint8Array(resp.response),type};
}
function validateExport(w,kind,name,{bytes,type}){
  requireOK(type===mime[kind],'返回的文件类型不符。');
  if(kind==='md'){
    const content=new w.TextDecoder('utf-8',{fatal:true}).decode(bytes);
    requireOK(content.startsWith('# '+name+'\n')&&!content.includes('\x00'),'返回的 Markdown 不完整。');
  }else{
    const directory=new w.TextDecoder('latin1').decode(bytes.subarray(-131072));
    requireOK(bytes.length>22&&bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4&&
      directory.includes('[Content_Types].xml')&&directory.includes('ppt/presentation.xml')&&
      directory.includes('ppt/slides/slide1.xml')&&!directory.includes('vbaProject.bin'),'返回的演示文稿无效。');
  }
  return bytes;
}
function imageData({bytes,type},copy){
  requireOK(['image/png','image/jpeg','image/webp'].includes(type),'不支持这种图版格式。');
  const tools=C['@mozilla.org/image/tools;1'].getService(I.imgITools);
  const image=tools.decodeImageFromArrayBuffer(bytes.buffer,type);
  requireOK(image.width>0&&image.height>0&&image.width*image.height<=64000000,'图片过大或无效，请缩小选区。');
  if(copy){
    const item=C['@mozilla.org/widget/transferable;1'].createInstance(I.nsITransferable);
    item.init(null);
    const flavor='application/x-moz-nativeimage';
    item.addDataFlavor(flavor);item.setTransferData(flavor,image);
    C['@mozilla.org/widget/clipboard;1'].getService(I.nsIClipboard).setData(item,null,I.nsIClipboard.kGlobalClipboard);
    return;
  }
  if(type==='image/png')return bytes;
  const stream=C['@mozilla.org/binaryinputstream;1'].createInstance(I.nsIBinaryInputStream);
  stream.setInputStream(tools.encodeImage(image,'image/png'));
  try{
    const size=stream.available();
    requireOK(size>8&&size<=128*1024*1024,'PNG 图片过大，请缩小选区。');
    const data=new ArrayBuffer(size);
    requireOK(stream.readArrayBuffer(size,data)===size,'PNG 图片转换失败。');
    return new Uint8Array(data);
  }finally{stream.close()}
}
async function pdf(f,check){
  const p=f.p,page=Number(f.page||1);
  requireOK(p&&fileOK(p.pdf,'pdf')&&Number.isSafeInteger(page)&&page>0&&page<=999999,'没有有效的本机原文或页码。');
  const stat=await IOUtils.stat(p.pdf).catch(()=>null);
  requireOK(stat?.type==='regular'&&stat.size>5,'原文文件已移走，请刷新图库。');
  if(p.versionStamp)requireOK(stat.size===p.versionStamp[0]&&Math.abs(stat.lastModified-p.versionStamp[1]/1e6)<=2,'图版对应的 PDF 已更新，请刷新图库。');
  const head=await IOUtils.read(p.pdf,{maxBytes:32});
  requireOK(String.fromCharCode(...head).trimStart().startsWith('%PDF-'),'原文文件不是有效的 PDF。');
  if(p.fromZotero)requireOK(Number.isSafeInteger(p.libraryID)&&/^[A-Z0-9]{8}$/.test(p.key));
  check();
  const att=await JR.galleryAttachment(p,stat,check);
  check();
  await JR.openPage(att,page);
}
async function run(w,base,msg,notify=()=>{},related){
  const {browser,check}=originGuard(w,base);
  requireOK(!busy.has(browser),'上一项叶脉操作尚未完成。');
  busy.add(browser);
  try{
    const op=msg?.action;
    if(op==='link'){
      requireOK(own(msg,['action','url'])&&plain(msg.url,2048)&&
        /^https:\/\/(?:doi\.org|arxiv\.org|europepmc\.org|pubmed\.ncbi\.nlm\.nih\.gov)\/[^\s\\]+$/i.test(msg.url)&&
        !/%(?:00|0a|0d|5c)/i.test(msg.url)&&JR.validURL(msg.url),'仅可打开受支持的论文来源链接。');
      JR.visit({url:msg.url});return true;
    }
    if(op==='cite'){
      requireOK(own(msg,['action','text'])&&plain(msg.text,2000),'出处为空、过长或含无效字符。');
      JR.copy(msg.text.trim());notify('出处已复制。');return true;
    }
    if(op==='related'){
      requireOK(own(msg,['action','id'])&&typeof related==='function');
      const [figure]=await figures([msg.id]);check();
      await related(figure,check);return true;
    }
    if(op==='pdf'){
      requireOK(own(msg,['action','id']));
      const [figure]=await figures([msg.id]);check();
      await pdf(figure,check);return true;
    }
    const exporting=op==='export';
    requireOK((exporting||op==='image')&&plain(msg.name,145));
    let data=null;
    const id=msg.id,copy=!exporting&&msg.copy,kind=exporting?msg.kind:'png',name=msg.name;
    if(exporting){
      requireOK(own(msg,['action','kind','data','name'])&&['md','pptx'].includes(msg.kind)&&
        own(msg.data,['ids','name'])&&plain(msg.data.name,70)&&Array.isArray(msg.data.ids)&&msg.data.ids.length<=80);
      data={ids:Array.from(msg.data.ids),name:msg.data.name};
      await figures(data.ids);
    }else{
      requireOK(own(msg,['action','id','copy','name'])&&typeof msg.copy==='boolean');
      await figures([id]);
    }
    check();
    const target=copy?null:await choose(name,kind);
    if(!copy&&!target)return false;
    check();
    const file=await request(base,exporting?'api/'+kind:'clip/'+id,data);
    check();
    const bytes=exporting?validateExport(w,kind,data.name,file):imageData(file,copy);
    if(!copy){check();await save(target,bytes)}
    notify(copy?'图片已复制。':'文件已保存。');return true;
  }finally{busy.delete(browser)}
}
return {run,pdf,saveWord};
})();
