// Offline guide or local review worker. This scheduler only sees public settings.
var Daily=(function(){
'use strict';
const MODEL="gpt-5.4-mini-2026-03-17",UNIT=1000000,RESERVE=390000;
const defaults={enabled:true,weekly:true,ai:false,pipeline:true,intake:true,topic:"all",hour:8,count:1,budget:0};
const isLab=()=>/[\\/]hostlab[\\/]lab-/i.test(PathUtils.profileDir);
const join=(...xs)=>PathUtils.join(...xs);
const pad=n=>String(n).padStart(2,"0");
function date(n=0){
  const d=new Date();d.setDate(d.getDate()+n);
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
}
const month=()=>date().slice(0,7);
const topicName=id=>Harvest.topics.find(t=>t.id===id)?.name||id||"未分类";
function topicEnabled(id){
  const enabled=Harvest.config?.()?.enabled;
  if(id==='all')return !Array.isArray(enabled)||enabled.length>0;
  return Harvest.topics.some(t=>t.id===id)&&
    (!Array.isArray(enabled)||enabled.some(t=>(t?.id||t)===id));
}
const changingProfile=()=>typeof ReviewConfig!=='undefined'&&ReviewConfig.busy===true;
// Only the worker's public routing and pricing fields may cross this boundary.
// Copy them before any asynchronous work. Pending jobs never consult live rates.
function profileSnapshot(profile){
  if(profile==null)return null;
  const {vendor,base,model,input,output,reserve}=profile;
  if(!['openai','deepseek','qwen','custom'].includes(vendor)||typeof base!=='string'||
     typeof model!=='string'||!model.trim()||
     ![input,output].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=1000000)||
     reserve!==input*400+output*20)throw Error('解读服务或预扣金额异常，请核对模型设置。');
  return Object.freeze({vendor,base,model,input,output,reserve});
}
const activeProfile=()=>typeof ReviewConfig==='undefined'?null:profileSnapshot(ReviewConfig.current());
const sameProfile=profile=>!changingProfile()&&JSON.stringify(profile)===JSON.stringify(activeProfile());
const reservation=profile=>profile?.reserve??RESERVE;
const clean=s=>String(s||"").replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/g," ").trim();
const uniq=a=>[...new Set(a.filter(Boolean))];
const get=(key,fallback="")=>JR.readPref("daily."+key,fallback);
function set(key,value,flush=false){
  JR.configure("daily."+key,value);
  if(flush)Services.prefs.savePrefFile(null);
}
function read(key,fallback){
  try{return JSON.parse(get(key,JSON.stringify(fallback)))}catch{throw Error("每日解读的本地记录无法读取，已停止运行。")}
}
let running=false,stopped=false,configuring=false,startupTimer,timer;
function prefs(){
  const saved=read("settings",{})||{},c={...defaults};
  for(const key of Object.keys(defaults))if(Object.hasOwn(saved,key))c[key]=saved[key];
  // Earlier releases could authorize only extracted text. Never turn that into
  // permission to submit the PDF. Leave the original settings alone on load.
  c.pipeline=true;
  c.ai=saved.ai===true&&saved.pipeline===true;
  return c;
}
function history(){return read("records",[])}
function week(){const since=date(-6),today=date();return history().filter(r=>r.date>=since&&r.date<=today)}
function spent(m=month()){
  const n=Number(get("usd."+m,"0"));
  if(!Number.isSafeInteger(n)||n<0)throw Error("本月费用记录异常，已暂停付费。");
  return n;
}
function state(light=false){
  const c=prefs(),used=spent(),profile=activeProfile();
  const display=row=>row?.retryable&&!retryCandidate(row)?{...row,retryable:false}:row;
  const needsApproval=!c.ai&&read("settings",{})?.ai===true;
  return {...c,needsApproval,model:profile?.model??MODEL,running,pending:!!pending(),status:get("status"),
    used:used/UNIT,remaining:Math.max(0,Math.round(c.budget*UNIT)-used)/UNIT,reserve:reservation(profile)/UNIT,
    week:light?[]:week().map(display),last:light?null:display(history()[0])||null,
    queue:typeof Intake!=='undefined'?Intake.state():null};
}
async function configure(change={}){
  if(configuring)throw Error("正在保存设置。");
  configuring=true;
  try{
    if(Object.keys(change).some(k=>!Object.hasOwn(defaults,k))||
       ("pipeline" in change&&change.pipeline!==true))throw Error("解读设置已更新，请重新打开设置后确认。");
    const c=prefs(),wasPaid=c.ai;
    for(const k of ["enabled","weekly","ai","intake"])if(k in change)c[k]=change[k]===true;
    for(const [k,lo,hi] of [["count",1,10],["hour",0,23]]){
      if(!(k in change))continue;
      const n=Number(change[k]);
      if(!Number.isInteger(n)||n<lo||n>hi)throw Error((k==="count"?"每日篇数":"执行时间")+"应在 "+lo+" 至 "+hi+" 之间。");
      c[k]=n;
    }
    if("budget" in change){
      const n=Number(change.budget);
      if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*UNIT)))throw Error("请输入有效的每月美元上限。");
      c.budget=Math.floor(n*UNIT+1e-7)/UNIT;
    }
    if("topic" in change){
      if(!topicEnabled(change.topic))throw Error("请选择已启用的有效主题。");
      c.topic=change.topic;
    }
    if(c.ai){
      const profile=activeProfile(),minimum=reservation(profile)/UNIT;
      if(c.budget<minimum)throw Error("单次需预留 "+minimum+" 美元，请设置月上限或关闭付费。");
      await checkLocal(profile);
      if(wasPaid&&!prefs().ai)throw Error("自动付费已暂停，请核对最新回执后再确认。");
      if(!wasPaid&&pending())throw Error("请先等待上次解读的回执。");
    }
    set("settings",JSON.stringify(c),true);
    if(typeof Intake!=='undefined')Intake.wake();
    return state();
  }finally{configuring=false}
}

// Budget figures are integer microdollars. Commit a full reservation before
// issuing one request, including across a crash. Uncertain use stays reserved.
function enough(profile=activeProfile()){return Math.round(prefs().budget*UNIT)-spent()>=reservation(profile)}
// Reject article pages, challenge screens, unreadable scans, and unrelated PDFs
// before creating an item. The extractor is the Zotero 10 worker used by
// PDFWorker.getFullText(), fed from memory to keep failed attempts out of Zotero.
const domains=("europepmc.org ebi.ac.uk ncbi.nlm.nih.gov pmc-oa-opendata.s3.amazonaws.com pmc-oa-opendata.s3.us-east-1.amazonaws.com biorxiv.org medrxiv.org arxiv.org wiley.com oup.com silverchair-cdn.com watermark02.silverchair.com frontiersin.org plos.org biomedcentral.com springer.com springeropen.com springernature.com nature.com mdpi.com mdpi-res.com elifesciences.org e-life.org science.org pnas.org cell.com sciencedirect.com elsevier.com f1000research.com embopress.org genome.org plantphysiol.org peerj.com tandfonline.com cambridge.org cdnsciencepub.com jstage.jst.go.jp zenodo.org").split(" ");
function openURL(s){
  const v=JR.validURL(s);
  if(!v)return "";
  const h=new URL(v).hostname;
  return domains.some(d=>h===d||h.endsWith("."+d))?v:"";
}
function links(p){
  const a=[p.pdf,...(p.pdfs||[])];
  if(/^PMC\d+$/.test(p.pmcid||"")){
    const k=p.pmcid+".1";
    a.unshift("https://pmc-oa-opendata.s3.amazonaws.com/"+k+"/"+k+".pdf");
  }
  if(/^10\.1371\/journal\.[a-z]+\.\d+$/.test(p.doi)){
    const journal={pcbi:"ploscompbiol",pgen:"plosgenetics",pbio:"plosbiology",pone:"plosone"}[p.doi.split(".")[2]];
    if(journal)a.push("https://journals.plos.org/"+journal+"/article/file?id="+p.doi+"&type=printable");
  }
  return uniq(a.map(openURL)).slice(0,3);
}
async function download(url,deadline,blocked){
  for(let n=0;n<4;n++){
    if(!openURL(url)||blocked.has(new URL(url).hostname)||Date.now()+500>=deadline||stopped)return;
    const r=await Zotero.HTTP.request("GET",url,{anon:true,timeout:Math.min(16000,deadline-Date.now()),
      responseType:"arraybuffer",successCodes:false,errorDelayMax:0,noRetryOnThrottle:true,followRedirects:false,
      requestObserver:x=>{x.onprogress=e=>{if(e.loaded>30*1024*1024||e.total>30*1024*1024)x.abort()}}
    });
    if([301,302,303,307,308].includes(r.status)){
      const next=r.getResponseHeader("Location");if(!next)return;
      url=new URL(next,url).href;
      continue;
    }
    if(r.status===403||r.status===429)blocked.add(new URL(url).hostname);
    if(r.status!==200||!r.response?.byteLength||r.response.byteLength>30*1024*1024)return;
    const pdf=new Uint8Array(r.response);
    const text=a=>String.fromCharCode(...a);
    if(!text(pdf.slice(0,24)).trimStart().startsWith("%PDF-")||!text(pdf.slice(-4096)).includes("%%EOF"))return;
    return pdf;
  }
}
async function inspect(p,pdf,local=false){
  const maxPages=local===true?180:90;
  const q=Zotero.PDFWorker,buf=pdf.slice().buffer;
  const result=await q._enqueue(()=>q._query("pdf.getFulltext",{buf,maxPages},[buf]),false);
  const pages=result.text.split("\f").map(clean);
  // Zotero can omit a run of illustration-only pages at the end of the
  // extracted text. The local worker always reads the actual PDF pages.
  if(!Number.isSafeInteger(result.totalPages)||result.totalPages<1||result.totalPages>maxPages||
     pages.length>result.totalPages||(!local&&pages.length!==result.totalPages)||pages.join("").length<450)return;
  while(pages.length<result.totalPages)pages.push('');
  const front=pages.slice(0,2).join(" ").slice(0,12000);
  // A shared title alone cannot turn a thesis cover into a journal article.
  if(/\b(?:a dissertation presented|a thesis (?:submitted|presented)|doctoral dissertation,|in partial fulfillment of the requirements for the degree)\b|(?:硕士|博士)学位论文/i.test(front.slice(0,1600)))return;
  const words=uniq(clean(p.title).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>3));
  const ok=JR.norm(front).includes(JR.norm(p.title))||
    (p.doi&&front.toLowerCase().replace(/\s+/g,"").includes(p.doi.toLowerCase()))||
    (words.length>=5&&words.filter(w=>front.toLowerCase().includes(w)).length>=words.length*.78);
  if(!ok)return;
  return {pages,pdf};
}
async function choose(pool,valid,progress,blocked){
  const end=Date.now()+78000;
  let attempts=0;
  for(const p of pool.slice(0,40)){
    if(!valid()||Date.now()>=end||attempts>=12)break;
    for(const link of links(p)){
      if(blocked.has(new URL(link).hostname))continue;
      if(!valid()||Date.now()>=end||attempts>=12)break;
      progress("正在核实开放 PDF · 第 "+(++attempts)+" 个链接");
      try{
        const bytes=await download(link,end,blocked);
        if(!bytes)continue;
        const doc=await inspect(p,bytes);
        if(doc&&(!prefs().ai||(bytes.length<=18*1024*1024&&doc.pages.length<=65)))return {p,doc};
      }catch{}
    }
  }
  if(prefs().ai)return null;
  const p=pool.find(p=>clean(p.abstract).length>=140);
  return p&&{p,doc:{pages:[],pdf:null}};
}
function withinScope(p){
  // Require a botanical cue for automatic selection. Terms like "leaves"
  // or "tree" by themselves also match text about non-botanical methods.
  if(!Harvest.topics.find(t=>t.id===p.topic)?.plant)return true;
  const s=clean([p.title,p.abstract,p.journal].join(" "));
  if(/植物|作物|光合(?:作用|途径|效率|速率|系统)|叶绿体|叶肉|叶片|维管束|拟南芥|水稻|玉米|小麦|大麦|高粱|大豆|番茄|烟草|棉花|油菜|木薯|马铃薯|甘蔗|向日葵|禾本科|苔藓|藻类|幼苗|根尖|根毛|胚乳|种子萌发/u.test(s))return true;
  return /\b(?:plants?|planta|phytologist|photosynth\w*|vegetative|plantarum|chloroplasts?|angiosperms?|mesophyll|phloem|xylem|leaf|seedlings?|root (?:tips?|meristem|hairs?|cells?)|arabidopsis|maize|rice|zea mays|oryza|wheat|barley|sorghum|soybean|tomato|tobacco|solanum|nicotiana|populus|poplar|crops?|alga[el]?|grass(?:es)?|brassica|cotton|grapevine|vineyard|bryophytes?|botan\w*|cassava|manihot|sugarcane|kalancho\w*|sunflower|cultivars?|germinat\w*|flowering|seed coat|fruit|petals?|roots and shoots)\b/i.test(s);
}

// Evidence-first, deterministic local reading notes. All quotations are
// retained in the original language and point to the corresponding PDF page.
const focus={
  T01:["先核对物种、叶片解剖和光合类型。","束鞘和叶肉细胞的差异，能否区分祖先已有的调控程序与 C4 谱系的新变化？"],
  T02:["先分清候选调控序列、细胞表达和功能验证三层证据。","调控效应有独立的功能证据，还是仅由可及性或表达相关推断？"],
  T03:["先核对样本、细胞类型和测序层次。","重复之间能否复现细胞类型差异？细胞数量与生物学重复是否分开统计？"],
  T04:["先找取样时间、含水状态和叶片结构。","哪些读数直接支持夜间固定碳？哪些证据只描述叶片肉质化？"],
  T05:["先找代谢物名称、光照条件和组织位置。","黄酮含量变化与光损伤减轻之间，是否有能排除其他解释的比较？"],
  T06:["优先检查任务定义、测试集和基线。","模型能否预测未见过的细胞状态，还是只在相近样本上表现良好？"],
  T07:["先核对模型输入、预测目标和评价单位。","同源片段是否跨越训练集与测试集？模型在独立物种或染色体上的表现如何？"],
  T08:["先区分组装质量、结构差异与演化解释。","作者如何排除组装错误、单倍型混合或注释差异导致的表观变化？"]
};
const terms=[
 ["bundle sheath","维管束鞘"],["mesophyll","叶肉细胞"],["C4 photosynth","C4 光合作用"],["Kranz anatomy","花环结构"],
 ["carbon assimilation","碳同化"],["light intensity","光照强度"],["stomatal","气孔"],["gas exchange","气体交换"],
 ["maize","玉米"],["rice","水稻"],["Arabidopsis","拟南芥"],["sorghum","高粱"],["cassava","木薯"],
 ["cis-regulatory","顺式调控"],["enhancer","增强子"],["promoter","启动子"],["transcription factor","转录因子"],
 ["chromatin accessibility","染色质可及性"],["single-cell","单细胞"],["single-nucleus","单核"],["spatial transcriptom","空间转录组"],
 ["cell atlas","细胞图谱"],["CAM photosynthesis","CAM 光合作用"],["succulen","肉质化"],["photoprotection","光保护"],
 ["flavonoid","黄酮类化合物"],["flavonol","黄酮醇"],["myricetin","杨梅素"],["virtual cell","虚拟细胞"],
 ["foundation model","基础模型"],["language model","语言模型"],["prediction","预测"],["deep learning","深度学习"],
 ["genome assembly","基因组组装"],["haplotype","单倍型"],["synteny","共线性"],["polyploid","多倍体"],["evolution","演化"]
];
// These labels describe explicit wording only. They deliberately keep exact
// numbers beside the source sentence instead of inferring a missing comparator.
const readingCues=[
 [/\bindependent (?:validation|cohort|dataset)/i,"独立验证"],[/\bcross[- ]validation\b/i,"交叉验证"],
 [/\b(?:held[- ]out|test set)\b/i,"留出测试集"],[/\bzero[- ]shot\b/i,"零样本预测"],
 [/\bsingle[- ]cell\b/i,"单细胞分析"],[/\bspatial transcriptom/i,"空间转录组"],
 [/\b(?:transcriptomic|RNA[- ]?seq)/i,"转录组测量"],[/\b(?:ATAC[- ]?seq|chromatin accessibility)\b/i,"染色质可及性"],
 [/\b(?:metabolomic|metabolite profiling)/i,"代谢物分析"],[/\bfluorescence\b/i,"荧光信号"],
 [/\b(?:photosynthetic rate|gas exchange)\b/i,"光合速率或气体交换"],
 [/\b(?:genome assembly|chromosome[- ]scale)\b/i,"基因组组装"],[/\bcomparative genomic/i,"比较基因组分析"],
 [/\b(?:phylogeny|phylogenetic)\b/i,"系统发育分析"],[/\b(?:coexpression|co-expression)\b/i,"共表达分析"],
 [/\b(?:regression|linear model)/i,"回归或线性模型"],[/\b(?:correlation|correlated)\b/i,"相关性"],
 [/\b(?:sample size|replicates?)\b/i,"样本量或重复"],[/\b(?:accuracy|precision|recall)\b/i,"模型评估指标"]
];
function readingGuide(p,doc,evi){
  const abstract=clean(p.abstract);
  const sample=abstract||doc.pages.slice(0,2).join(" ");
  const cues=readingCues.filter(([re])=>re.test(sample)).map(([,zh])=>zh).slice(0,5);
  const guides=[];
  if(cues.length)guides.push((abstract?"摘要":"正文开头")+"提到"+cues.join("、")+"。");
  if(abstract&&/\b(?:associate[ds]? with|correlat(?:ed|ion|es))\b/i.test(abstract))guides.push("摘要中有相关性表述，引用时请保留“相关”这一限定。");
  if(abstract&&/\b(?:hypothesi[sz]e|we speculate|we propose|might|may contribute)\b/i.test(abstract))guides.push("摘要中含有作者的假设或可能性判断，请与直接测量结果分开记录。");
  if(doc.pdf){
    const route=evi.filter(e=>["设计与比较","结果表述","定量线索"].includes(e.label)).map(e=>e.label+"在第 "+e.page+" 页");
    if(route.length)guides.push("建议先核对以下原句，"+route.join("，")+"。");
  }
  return guides;
}
function evidence(p,doc){
  const rows=[];
  let references=false;
  (doc.pdf?doc.pages:[p.abstract]).forEach((page,i)=>{
    if(references)return;
    const parts=clean(page).split(/\b(?:References|Literature Cited|Bibliography)\b(?=\s+(?:\[\d+\]|\d{1,3}[. )]|[A-Z][a-z]))/);
    if(i>0&&parts.length>1)references=true;
    const text=parts[0];
    for(const sentence of text.split(/(?<=[.?!。？！])\s+(?=[A-Z0-9\u3400-\u9fff])/u)){
      if(sentence.length<45||sentence.length>640||/\b(?:Creative Commons|Copyright|Author contributions|All rights reserved)\b/i.test(sentence))continue;
      const score=(p.terms||[]).filter(t=>sentence.toLowerCase().includes(t)).length+2*Number(/\b(?:we|our)\b/i.test(sentence));
      rows.push({sentence,page:doc.pdf?i+1:0,score});
    }
  });
  const picked=[],seen=new Set();
  for(const [label,re] of [
    ["研究问题",/\b(?:unknown|unclear|poorly understood|remains? (?:unclear|unknown|unresolved|elusive)|hypothes\w+|uncertain|sought|investigated|whether)\b/i],
    ["设计与比较",/\b(?:using|by comparing|compar(?:e|ed|ing)|measured|quantified|analyzed|analysed|sampled|sequenced|profil\w+|trained|dataset|cohort)\b/i],
    ["结果表述",/\b(?:we (?:found|show|report|observed|identified|demonstrate)|revealed|results (?:show|demonstrate)|associated with|higher than|lower than|increased|decreased)\b/i],
    ["定量线索",/(?:\d\s*%|\bp\s*(?:=|<|>)\s*0\.|\b\d+(?:\.\d+)?[- ]fold\b|±|\bn\s*=\s*\d)/i],
    ["图表线索",/\b(?:Fig(?:ure)?s?\.?|Table)\s*\d/i],
    ["作者解释",/\b(?:results? (?:suggest|support|indicate)|we (?:propose|conclude|suggest|hypothesize)|these (?:findings|observations|results)|taken together|in summary|our study)\b/i],
    ["局限线索",/\b(?:limitation|however|nevertheless|caution|cannot|future|unclear|further stud|remain|still)\w*\b/i],
    ["原文片段",/./]
  ]){
    const row=rows.filter(r=>!seen.has(r.sentence)&&re.test(r.sentence)).sort((a,b)=>b.score-a.score)[0];
    if(row&&(label!=="原文片段"||!picked.length)){
      picked.push({...row,label});seen.add(row.sentence);
    }
  }
  return picked;
}


function render(p,doc,row){
  const blocks=[];
  const h=s=>blocks.push({level:2,s});
  const text=s=>blocks.push({s});
  const evi=evidence(p,doc);
  const name=topicName(p.topic);
  const lead=clean([p.title,p.abstract,...doc.pages.slice(0,2)].join(" ")).normalize("NFKC").toLowerCase();
  const hits=uniq(terms.filter(([a])=>new RegExp("\\b"+a.replace(/[- ]/g,"[- ]?"),"i").test(lead)).map(([,v])=>v)).slice(0,8);
  const [hint,check]=focus[p.topic]||["先核对研究对象、测量指标和比较组。","作者的解释是否有独立证据支持？"];
  blocks.push({level:1,s:"每日一篇 · "+row.date+" · "+p.title});
  text([name,p.journal,p.date,p.preprint?"预印本，尚需核实后续版本":"期刊记录",row.mode].filter(Boolean).join(" ｜ "));
  if(p.authors?.length)text(p.authors.slice(0,6).join(" · ")+(p.authors.length>6?" 等":""));
  if(JR.validURL(p.url))blocks.push({s:p.doi?"DOI "+p.doi:"查看来源",url:p.url});
  text("检索来源　"+p.source);
  text(doc.pdf?"核验了开放 PDF 的题名或 DOI，共 "+doc.pages.length+" 页。依据逐页提取的文字，未读取图像；双栏、上下标和图注可能错位。":"仅有摘要。未能核实可读的开放 PDF，以下内容不能代替全文，未发起付费请求。");
  text("本地导读按关键词定位原句。以下中文提示供精读时参考，原文保留原语言。");
  h("为什么选这篇");
  text("这篇文章命中「"+name+"」"+(p.terms?.length?"，匹配词包括 "+p.terms.slice(0,5).join("、"):"")+"。"+hint);
  if(hits.length)text("题名、摘要或前两页提到"+hits.join("、")+"。");
  for(const line of readingGuide(p,doc,evi))text(line);
  h(doc.pdf?"原文证据与页码":"摘要原文");
  if(doc.pdf&&evi.length){
    for(const e of evi){
      blocks.push({s:e.label+" · PDF 第 "+e.page+" 页",url:"zotero://open-pdf/library/items/"+row.pdfKey+"?page="+e.page});
      blocks.push({s:e.sentence,quote:true});
    }
  }else if(doc.pdf){
    text("未能可靠分句，请直接查看原文。");
    blocks.push({s:"查看 PDF 首页",url:"zotero://open-pdf/library/items/"+row.pdfKey+"?page=1"});
  }
  if(p.abstract){
    if(doc.pdf)h("摘要原文");
    blocks.push({s:p.abstract,quote:true});
  }
  h("读完后核对");
  text(check);
  if(doc.pdf){
    const quantitative=evi.find(e=>e.label==="定量线索");
    text(quantitative?"第 "+quantitative.page+" 页包含数值线索。请确认样本数、统计单位、效应大小和检验条件，再决定是否引用。":"回到原文核实比较组、样本量与统计检验。未摘录到数值不代表文章没有报告。");
  }else text("拿到全文后，优先检查研究设计、原始图表和定量证据。摘要未交代的细节暂不作判断。");
  const md=s=>clean(s).replace(/\\/g,"\\\\").replace(/([<>&\x60*_{}\[\]()#!|~])/g,"\\$1");
  const html=JR.escape;
  const markdown=blocks.map(b=>{
    const s=md(b.s);
    return b.url?"["+s+"](<"+b.url+">)":(b.quote?"> ":b.level?"#".repeat(b.level)+" ":"")+s;
  }).join("\n\n")+"\n";
  const note=blocks.map(b=>{
    const tag=b.level?"h"+b.level:"p",s=html(clean(b.s));
    return b.quote?"<blockquote><p>"+s+"</p></blockquote>":"<"+tag+">"+(b.url?'<a href="'+html(b.url)+'">'+s+"</a>":s)+"</"+tag+">";
  }).join("\n");
  return {markdown,note};
}
async function archive(key){
  const bases=isLab()?[join(PathUtils.profileDir,"Papers")]:["D:\\ZoteroResearch\\Papers",join(Services.env.get("LOCALAPPDATA"),"JunResearch","Papers")];
  for(const base of bases){
    try{
      const dir=join(base,key);
      await IOUtils.makeDirectory(dir,{ignoreExisting:true,createAncestors:true});
      return dir;
    }catch{}
  }
  throw Error("无法创建论文归档目录，请检查可用空间和写入权限。");
}
async function addFile(path,title,contentType,id){
  return Zotero.Attachments.linkFromFile({file:path,parentItemID:id,contentType,title});
}
function track(row){
  if(row.intake)return; // A user import never consumes a daily discovery slot.
  const keep=history().filter(r=>r.id!==row.id).slice(0,89);
  set("records",JSON.stringify([row,...keep]),true);
}

// The local worker reads the current user's encrypted credential.
// Commit the reservation and recovery marker before starting the worker.
// Recovery reads its result; it never makes a second paid request.
const interpreter='D:\\python3.12\\pythonw.exe';
async function checkLocal(profile=activeProfile()){
  if(!sameProfile(profile))throw Error('解读服务正在更新，请稍后再试。');
  if(!await IOUtils.exists(interpreter))throw Error("找不到本机 Python。");
  if(!isLab()){
    if(typeof ReviewConfig!=='undefined'&&ReviewConfig.read?.()?.invalid)
      throw Error('模型设置异常，请重新保存后再启用解读。');
    if(profile)await ReviewConfig.ready();
    else if(!await IOUtils.exists('D:\\ZoteroResearch\\Private\\openai.dpapi'))throw Error('未找到本机加密凭据。');
  }
  if(!sameProfile(profile))throw Error('解读服务已变化，请重新确认。');
}
function pending(){return read('pending',null)}
function endReview(job,cost,status,halt=false){
  const reserve=reservation(profileSnapshot(job.profile));
  if(!Number.isSafeInteger(cost)||cost<0||cost>reserve)throw Error('解读费用异常，预扣保留。');
  if(spent(job.month)!==job.base+reserve)throw Error('解读预扣记录有变化，请核对后处理。');
  if(halt)set('settings',JSON.stringify({...prefs(),enabled:false,ai:false}));
  set('usd.'+job.month,job.base+cost);
  if(!job.intake||halt)set('status',status);
  set('pending','null',true);
}
function reviewedText(md){
  // Keep the API receipt verbatim. Target only the scientific context.
  if(!/CRISPR/i.test(md)||!/参考屏幕|单细胞屏幕|扰动屏幕/.test(md))return md;
  return md.replace(/相同\s*(\d+)\s*屏幕/g,"相同的 $1 个筛选数据集")
    .replace(/库从\s*(\d+)\s*到\s*(\d+)\s*屏幕的扩展/g,"参考库从 $1 个扩展到 $2 个筛选数据集的影响")
    .replace(/留研究交叉验证/g,"按研究留一交叉验证")
    .replaceAll("同一屏幕中细胞","同一筛选数据集中的细胞")
    .replaceAll("各屏幕测量噪声","各次筛选的测量噪声")
    .replaceAll("屏幕平均","筛选实验内平均")
    .replace(/(参考|目标|公开|单细胞|扰动|核心|新增|不同|每个|其他|多数|CRISPRi\s*)屏幕/g,"$1筛选数据集");
}
async function collectPages(row,receipt=null,pages){
  if(stopped||!row.pdfID)return;
  try{
    if(typeof Intake!=='undefined'&&typeof Intake.collectPages==='function'){
      const {count}=await Intake.collectPages(row,receipt,pages);
      if(Number.isSafeInteger(count)&&count>0){
        row.figures=(receipt?.figures?.length||0)+count;
        row.status+=' 已另收录 '+count+' 张 PDF 原页。';
        track(row);
      }
      return;
    }
    if(receipt?.figures?.length||row.figures||typeof JR.capture!=='function')return;
    const att=Zotero.Items.get(row.pdfID);
    if(!att||att.parentItemID!==row.id||att.key!==row.pdfKey||att.deleted)return;
    const source=(await JR.docs([att])).find(d=>d.key===row.pdfKey&&d.path);
    if(!source)return;
    const n=row.captured||(await JR.capture({...source,url:''},0)).count;
    row.figures=n;
    row.status+=' 已另收录 '+n+' 张含图注的 PDF 原页。';
    track(row);
  }catch(e){Zotero.logError(e)}
}
function rejectedWithoutCharge(r,digest){
  return r?.ok===false&&r.mode==='review'&&r.retryable===true&&r.uncertain===false&&
    r.micro===0&&!r.reused&&!r.duplicate&&r.digest===digest;
}
function retryCandidate(row){
  return row.retryable===true&&!!row.pdfID&&!row.cost&&!row.uncertain&&!/AI/.test(row.mode||'');
}
function validUsage(r,profile){
  const a=r.usage?.input_tokens,b=r.usage?.output_tokens,c=r.usage?.input_tokens_details?.cached_tokens;
  if(profile&&r.vendor!==undefined&&r.vendor!==profile.vendor)return false;
  if(r.model!==(profile?.model??MODEL)||![a,b,c,r.micro].every(n=>Number.isSafeInteger(n)&&n>=0)||
     !a||c>a||a>400000||b>20000)return false;
  const cost=profile?a*profile.input+b*profile.output:750*(a-c)+75*c+4500*b;
  return Math.ceil(cost/1000)===r.micro;
}
async function finishReview(job,ended=false){
  const profile=profileSnapshot(job.profile),reserve=reservation(profile);
  const row=job.intake||history().find(r=>r.key===job.key&&r.date===job.day);
  const it=row&&Zotero.Items.get(row.id);
  if(!it||it.key!==row.key||it.libraryID!==JR.user()||it.deleted||row.key!==job.key||row.date!==job.day){
    if(job.intake){
      endReview(job,reserve,'任务原条目已移除，已保留预扣并暂停新提交。',true);
      if(typeof Intake!=='undefined')Intake.exclude(job.key);
      return row;
    }
    throw Error('待归档的文献已移动，保留结果与预扣。');
  }
  const dir=await archive(row.key);
  const result=join(dir,'result.json');
  if(!await IOUtils.exists(result)){
    if(!ended&&Date.now()-job.started<21*60000)return null;
    // Only read the completed local cache. Never start another model request here.
    try{
      const script=await JR.engine('review');
      await Zotero.Utilities.Internal.exec(interpreter,['-I','-S','-B',script,dir,'--restore']);
    }catch{}
    if(!await IOUtils.exists(result)){
      row.status='解读用量未确认，自动解读已暂停，未重复提交。';
      row.retryable=false;row.uncertain=true;row.cost=reserve/UNIT;
      track(row);
      endReview(job,reserve,row.status,true);
      await collectPages(row);
      if(job.intake&&typeof Intake!=='undefined')Intake.finish(row,false);
      return row;
    }
  }
  const r=JSON.parse(await IOUtils.readUTF8(result));
  const pdf=join(dir,'reading.pdf');
  if(row.dir!==dir||row.pdfPath!==pdf||JR.sha256(pdf)!==job.digest||row.mdPath!==join(dir,'reading.md'))throw Error('原文已变化，解读待核对。');
  if(!r.ok){
    const uncertain=r.uncertain!==false||!Number.isSafeInteger(r.micro);
    const cost=uncertain?reserve:(r.reused===true&&r.chargedMicro===0&&r.jobDay===job.day&&r.digest===job.digest?0:r.micro);
    // The worker can fail to parse a paid response after receiving usage.
    // Validate that receipt before replacing a reservation with its actual cost.
    if(profile&&!uncertain&&cost&&(r.digest!==job.digest||r.mode!=='review'||
       (r.day!==job.day&&!(r.reused===true&&r.jobDay===job.day))||!validUsage(r,profile)))
      throw Error('解读用量与本次请求不符，预扣保留。');
    row.status=clean(r.error).slice(0,150)+(uncertain?' 费用未确认，已保留预扣并暂停。':cost?' 已按本次用量计费，自动任务已暂停。':row.intake?' 未产生费用。':' 未产生费用，已保留本地导读。');
    row.cost=cost/UNIT;
    row.retryable=rejectedWithoutCharge(r,job.digest)&&r.day===job.day;
    track(row);
    // An ineligible document must not stop other articles in the queue.
    const halt=uncertain||cost>0||(!row.retryable&&r.duplicate!==true&&
      (!job.intake||/HTTP (?:401|402|403)|解密解读凭据/.test(row.status)));
    endReview(job,cost,row.status,halt);
    if(!row.retryable)await collectPages(row);
    if(job.intake&&typeof Intake!=='undefined')Intake.finish(row,false);
    return row;
  }
  const reused=r.reused===true&&r.jobDay===job.day&&r.chargedMicro===0;
  if(r.ok!==true||r.uncertain===true||r.mode!=='review'||r.digest!==job.digest||(!reused&&r.day!==job.day)||
     !validUsage(r,profile)||
     !r.markdown?.startsWith('# ')||r.markdown.length>1000000||!Array.isArray(r.figures)){
    throw Error('解读输出或用量校验未通过，未覆盖原有资料。');
  }
  const file=join(dir,'reading.ai.md');
  if(await IOUtils.readUTF8(file)!==r.markdown)throw Error('解读文件与计费回执不一致。');
  const hasReport=await IOUtils.exists(row.mdPath);
  const old=hasReport?await IOUtils.readUTF8(row.mdPath):'';
  const text=reviewedText(r.markdown);
  const changed=hasReport&&job.guideHash!==JR.sha256(row.mdPath)&&old!==text;
  if(!changed&&old!==text){
    const backup=join(dir,'reading.local.md');
    if(hasReport&&!await IOUtils.exists(backup))await IOUtils.copy(row.mdPath,backup,{noOverwrite:true});
    await IOUtils.writeUTF8(row.mdPath,text,hasReport?{tmpPath:row.mdPath+'.next'}:{mode:'create'});
  }
  const att=Zotero.Items.get(row.pdfID);
  if(att?.parentItemID!==it.id||att.key!==row.pdfKey||att.deleted)throw Error('原文附件已移动。');
  let note=Organize.report(it,{id:'daily-'+it.key});
  if(!note||(job.reformat&&note.dateModified===job.modified&&note.id===row.noteID)){
    const prev=row.noteID?Zotero.Items.get(row.noteID):null;
    if(!note){
      if(prev&&!prev.deleted&&prev.parentItemID===it.id&&prev.dateModified===job.modified&&prev.getNoteTitle().includes('每日一篇'))note=prev;
      else{note=new Zotero.Item('note');note.libraryID=JR.user();note.parentID=it.id}
    }
    const body=Organize.noteBody(text,{title:r.title||row.title,id:'daily-'+it.key,doi:row.doi},att);
    note.setNote(body);
    await note.saveTx();
  }
  if(changed||job.intake){
    const files=await Promise.all(it.getAttachments().map(async id=>[id,await Zotero.Items.get(id).getFilePathAsync()]));
    const target=changed?file:row.mdPath;
    row.mdID=files.find(([,path])=>path===target)?.[0]||(await addFile(target,'AI 深度解读 · Markdown','text/markdown',it.id)).id;
  }
  row.noteID=note.id;const charged=reused?0:r.micro;
  row.cost=charged/UNIT;row.retryable=false;
  row.mode=profile&&profile.vendor!=='openai'?'AI 深度解读 · PDF 文字与图注':'AI 深度解读 · PDF 全文';
  row.status=(reused?'已复用本机解读，本次未付费。共 ':'本机已完成解读，共 ')+r.mainFigures+' 张主图、'+r.panels+' 个分面，关联 '+r.figures.length+' 张图版。'+(changed?' 原 Markdown 已修改，深度解读另存。':'');
  row.figures=r.figures.length;row.panels=r.panels;
  track(row);
  if(job.reformat){set('status',row.status);set('pending','null',true)}
  else endReview(job,charged,row.status);
  await collectPages(row,r);
  if(job.intake&&typeof Intake!=='undefined')Intake.finish(row,true);
  if(!stopped)try{await JR.lib(true)}catch(e){Zotero.logError(e)}
  if(!stopped&&typeof JunAddon!=='undefined')JunAddon.current?.dailyUpdated?.();
  return row;
}
async function originalReview(row,p,progress,valid=()=>true){
  const profile=activeProfile();
  const canSubmit=()=>!stopped&&!configuring&&!pending()&&prefs().ai&&
    sameProfile(profile)&&enough(profile)&&valid();
  if(!canSubmit())throw Error('已暂停新的付费请求。');
  const script=await JR.engine('review');
  await checkLocal(profile);
  const paper={};
  for(const field of ['title','doi','date','url','journal','authors','preprint','source','topic','abstract'])paper[field]=p[field];
  paper.topicName=topicName(p.topic);
  const request=join(row.dir,'request.json'), result=join(row.dir,'result.json');
  const hasReceipt=await IOUtils.exists(result);
  function blockRetry(message){
    if(!row.intake&&row.retryable){
      row.retryable=false;row.status=message;track(row);
    }
    throw Error(message);
  }
  let previous;
  if(hasReceipt){
    previous=JSON.parse(await IOUtils.readUTF8(result));
    if(!retryCandidate(row)||!rejectedWithoutCharge(previous,JR.sha256(row.pdfPath))||
       (!row.intake&&previous.day!==row.date)||await IOUtils.exists(join(row.dir,'reading.ai.md')))
      blockRetry('已有解读回执，未重复提交。');
  }else if(row.retryable)blockRetry('缺少可核验的零费用回执，未重复提交。');
  if(!canSubmit())return row;
  const payload={day:row.date,mode:'review',paper,verifiedLocal:row.intake===true&&row.verifiedLocal===true};
  if(profile)payload.profile=profile;
  await IOUtils.writeUTF8(request,JSON.stringify(payload),{tmpPath:request+'.tmp'});
  if(!canSubmit())return row;
  const digest=JR.sha256(row.pdfPath);
  if(previous&&previous.digest!==digest)blockRetry('原文已变更，未重复提交。');
  if(hasReceipt)await IOUtils.remove(result);
  const job={key:row.key,day:row.date,digest,guideHash:row.intake?null:JR.sha256(row.mdPath),
    modified:row.noteID?Zotero.Items.get(row.noteID).dateModified:'',started:Date.now(),month:month(),base:spent()};
  if(row.intake)job.intake={...row};
  if(profile)job.profile=profile;
  if(row.date!==date()||!canSubmit()){
    if(previous)await IOUtils.writeUTF8(result,JSON.stringify(previous),{mode:'create'});
    return row;
  }
  set('pending',JSON.stringify(job));set('usd.'+job.month,job.base+reservation(profile),true);
  progress(profile?'本机正在调用 '+profile.model+' 解读论文，完成后自动关联到文献':'本机正在调用 OpenAI 逐图解读 PDF，完成后自动关联到文献');
  try{await Zotero.Utilities.Internal.exec(interpreter,['-I','-S','-B',script,row.dir])}catch(e){Zotero.logError(e)}
  if(stopped)return row;
  return await finishReview(job,true);
}
async function recover(){
  if(!pending()||running||stopped)return;
  running=true;
  try{
    const row=await finishReview(pending());
    if(!row)set('status','正在等待本机任务完成，未发起重复请求。');
  }catch(e){set('status','解读任务待核对。'+String(e.message).slice(0,140));Zotero.logError(e)}
  finally{running=false}
}


async function publish(p,doc,valid,progress,allowCharge){
  if(!valid())throw Error("已停止，未导入新论文。");
  progress("加入 Zotero 个人库");
  const result=await JR.importMany([p],"auto",false);
  if(!result.added)throw Error(result.duplicate?"论文刚刚已入库，请稍后重试。":"入库失败，请检查个人库是否可写。");
  const id=result.items[0],item=Zotero.Items.get(id);
  if(typeof Intake!=='undefined')Intake.exclude(item.key);
  const dir=await archive(item.key);
  const row={date:date(),id,key:item.key,title:p.title.slice(0,420),doi:p.doi||"",topic:p.topic,
    source:p.source,dir,noteID:null,mdID:null,pdfID:null,pdfPath:"",pdfKey:"",
    mdPath:join(dir,"reading.md"),mode:doc.pdf?"本地 PDF 导读":"仅摘要 · 本地导读",cost:0,status:""};
  if(doc.pdf){
    row.pdfPath=join(dir,"reading.pdf");
    await IOUtils.write(row.pdfPath,doc.pdf,{mode:"create"});
    const a=await addFile(row.pdfPath,"开放全文","application/pdf",id);
    row.pdfKey=a.key;row.pdfID=a.id;
  }
  row.status=row.mode+"已生成。";
  progress("保存 Markdown 与 Zotero 子笔记");
  const report=render(p,doc,row);
  await IOUtils.writeUTF8(row.mdPath,report.markdown,{mode:"create"});
  const note=new Zotero.Item("note");
  note.libraryID=JR.user();note.parentID=id;note.setNote(report.note);
  await note.saveTx();row.noteID=note.id;
  try{
    const a=await addFile(row.mdPath,"解读 · Markdown","text/markdown",id);
    row.mdID=a.id;
  }catch{row.status+="附件链接未建成，Markdown 已保留在归档目录。"}
  track(row);
  if(allowCharge&&doc.pdf&&prefs().ai&&valid())return originalReview(row,p,progress,valid);
  if(row.pdfID&&valid())await collectPages(row,null,doc.pages);
  return row;
}
function message(s){
  if(typeof JunAddon!=="undefined")JunAddon?.current?.notify?.(s,true);
}
function reminder(){
  if(!prefs().weekly||new Date().getHours()<8)return;
  const d=new Date().getDay(),monday=date(-((d+6)%7)),rows=week();
  if(get("reminder")===monday||!rows.length)return;
  // The first reminder belongs to the Monday after the first available paper.
  // Catch up later in the week when Zotero was not open on Monday.
  if(!rows.some(r=>r.date<monday))return;
  const s="最近七天已整理 "+rows.length+" 篇论文。打开叶脉工作台，回看本周解读。";
  try{
    const win=new Zotero.ProgressWindow({window:Zotero.getMainWindow()});
    win.show();win.changeHeadline("叶脉 · 每周阅读提醒");
    win.addDescription(s);win.startCloseTimer(16000);
    set("reminder",monday);message(s);
  }catch{}
}
async function run(progress,automatic=false){
  if(running||configuring||changingProfile())throw Error("每日解读正在运行或保存设置，请稍后再试。");
  const today=date(),c=prefs(),limit=c.ai?c.count:1;
  const done=week().filter(r=>r.date===today);
  if(pending())throw Error("有未完成的解读，等待回执期间不会重复调用。");
  const retry=c.ai&&done.find(retryCandidate);
  if(!retry&&done.length>=limit)return done[0];
  const profile=c.ai?activeProfile():null;
  const valid=()=>!stopped&&!changingProfile()&&date()===today&&(!automatic||prefs().enabled)&&
    (!c.ai||sameProfile(profile))&&topicEnabled(c.topic);
  const show=s=>{try{progress?.(s)}catch{}};
  const report=s=>{set("status",s);show(s)};
  running=true;
  try{
    if(!topicEnabled(c.topic))throw Error("每日解读所选主题已停用，请重新选择已启用的主题。");
    if(!valid())throw Error("每日任务已暂停。");
    if(c.ai&&!enough(profile))throw Error("本月剩余额度不足 "+reservation(profile)/UNIT+" 美元，已停止付费任务。关闭付费可继续使用本地导读。");
    if(c.ai)await checkLocal(profile);
    if(retry){
      const request=JSON.parse(await IOUtils.readUTF8(join(retry.dir,'request.json')));
      if(request.day!==today||(request.paper?.doi||'')!==(retry.doi||''))throw Error('解读元数据不一致，请核对。');
      return await originalReview(retry,request.paper,show,valid);
    }
    const result=await Harvest.search({topic:c.topic,days:21,limit:Math.max(60,limit*12),
        round:Math.floor(Date.now()/86400000),recent:history().slice(0,5).map(p=>p.topic)},show);
    if(!result.sources.length&&!result.items.length)throw Error("检索源暂不可用，请稍后重试。");
    const find=await JR.lookup();
    const existing=new Set(history().map(r=>r.doi).filter(Boolean));
    let pool=result.items.filter(p=>withinScope(p)&&!find(p)&&!existing.has(p.doi));
    let last=done[0],reason="";
    const blocked=new Set();
    for(let i=done.length;i<limit&&valid();i++){
      if(c.ai&&(!prefs().ai||!enough(profile)||prefs().count<=i)){
        reason=!enough(profile)?"本月额度已不足单次预留，批次停止。":"已暂停批次。";break;
      }
      const notice=s=>show("今日 "+(i+1)+" / "+limit+" · "+s);
      const chosen=await choose(pool,valid,notice,blocked);
      if(!chosen){reason="暂未找到未入库且有可核实材料的新论文。";break}
      if(!valid())break;
      if(c.ai&&!chosen.doc.pdf&&i>0){reason="余下候选未找到可核实的开放 PDF，停止批次。";break}
      if(c.ai&&(!prefs().ai||!enough(profile)||prefs().count<=i)){
        reason="付费设置或剩余额度已变化，停止本批。";break;
      }
      last=await publish(chosen.p,chosen.doc,valid,notice,c.ai);
      if(!chosen.doc.pdf||!prefs().ai||!c.ai||!last.mode.includes("AI"))break;
      pool=pool.filter(p=>p!==chosen.p);
    }
    if(!last)throw Error(reason||"本次任务已停止。");
    report("今日共 "+week().filter(r=>r.date===today).length+" 篇。"+last.status+reason);
    return last;
  }catch(e){
    const msg=String(e.message||"每日任务未完成。").slice(0,220);
    report(msg);throw Error(msg);
  }finally{running=false}
}
async function tick(){
  if(stopped||running||configuring||changingProfile()||isLab())return;
  if(pending()){await recover();return}
  reminder();
  const c=prefs();
  if(!c.enabled||new Date().getHours()<c.hour||JR.running)return;
  if(get("attempt")===date()){
    if(!c.ai||!enough())return;
    const today=week().filter(row=>row.date===date());
    // Retry a failed search while no paper was saved. Never resubmit an
    // existing paper unless its previous request was explicitly rejected.
    if(today.length?!today.some(retryCandidate):Number(get('searchAttempts',0))>=3)return;
    if(Date.now()-Number(get('lastRetry',0))<3600000)return;
  }
  if(c.ai){
    set('lastRetry',Date.now());
    set('searchAttempts',get("attempt")===date()?Number(get('searchAttempts',0))+1:1);
  }
  set("attempt",date());
  try{await run(null,true);message(get("status"))}catch(e){message(e.message)}
}
function start(){
  stop();stopped=false;
  if(isLab())return;
  if(/^已有一批文献正在入库[。.]?$/.test(get('status').trim()))set('status','',true);
  if(typeof Intake!=='undefined'){
    Intake.start({
      prefs,pending,recover,enough,history,date,archive,inspect,links,download,addFile,checkLocal,
      review:originalReview,read,set,
      busy:()=>stopped||running||configuring||changingProfile()||!!pending(),
      async exclusive(callback){
        if(this.busy())return;
        running=true;
        try{return await callback()}finally{running=false}
      },
      async priority(){
        const c=prefs();
        if(c.enabled&&new Date().getHours()>=c.hour&&get('attempt')!==date())await tick();
      }
    }).catch(e=>Zotero.logError(e));
  }
  if(pending())recover().catch(e=>Zotero.logError(e));
  const check=()=>tick().catch(()=>set("status","每日任务未完成，请检查设置和本地存储。"));
  startupTimer=setTimeout(check,45000);
  timer=setInterval(check,15*60000);
}
function stop(){
  stopped=true;
  if(typeof Intake!=='undefined')Intake.stop();
  clearTimeout(startupTimer);clearInterval(timer);
}
return {state,configure,run,start,stop,recover,
  get changing(){return configuring},
  retryIntake:key=>Intake.retry(key),skipIntake:key=>Intake.skip(key)};
})();
