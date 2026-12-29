/**
 * Local metadata adapters for 叶脉. No API keys, account cookies, PDF
 * downloads, library writes, or model calls in this file.
 */
var Harvest = (function () {
  "use strict";
  const presets = [
    {"id": "T01", "name": "C4 光合作用演化", "plant": false, "terms": ["C4 photosynthesis", "C4 evolution", "Kranz anatomy", "bundle sheath", "C4 photosynthetic", "C4 pathway", "C3-C4 intermediates", "C4 plant", "C4 grasses", "C4 cycle", "C4 leaf", "C4 biochemistry"], "weight": 10},
    {"id": "T02", "name": "植物顺式调控", "plant": true, "terms": ["cis-regulatory element", "enhancer", "cell-type-specific expression", "cis-regulatory", "cis regulation", "promoter architecture", "regulatory element", "chromatin accessibility", "cis element", "cis-regulation", "regulatory DNA"], "weight": 10},
    {"id": "T03", "name": "植物单细胞多组学", "plant": true, "terms": ["plant single-cell", "snRNA-seq", "scATAC-seq", "multiome", "scRNA-seq", "single-nucleus", "single-cell", "single cell multiomics", "single-nuclei", "spatial transcriptomics", "snATAC-seq", "cell atlas"], "weight": 10},
    {"id": "T04", "name": "CAM 与肉质叶", "plant": false, "terms": ["CAM photosynthesis", "Kalanchoe", "succulence", "Crassulacean acid metabolism", "succulent leaf", "succulent leaves", "CAM plant", "CAM cycle", "facultative CAM", "leaf succulence", "Kalanchoë"], "weight": 10},
    {"id": "T05", "name": "黄酮及光保护", "plant": true, "terms": ["flavonol", "myricetin", "photoprotection", "UV screening", "phenolic idioblast", "flavonoid", "photoprotective", "UV protection", "epidermal flavonoids", "non-photochemical quenching", "xanthophyll cycle"], "weight": 10},
    {"id": "T06", "name": "AI 与虚拟细胞", "plant": false, "terms": ["virtual cell", "perturbation prediction", "single-cell foundation model", "predicting perturbation", "cellular perturbation", "single cell language model", "cell foundation model", "in silico cell", "perturbation response prediction", "cell state prediction", "AI virtual cell"], "weight": 9},
    {"id": "T07", "name": "DNA 序列深度学习", "plant": false, "terms": ["DNA language model", "regulatory sequence", "sequence-to-function", "genomic language model", "genome language model", "DNA foundation model", "genomic foundation model", "sequence to expression", "sequence-based prediction", "regulatory code", "DNA sequence model", "deep learning for DNA"], "weight": 9},
    {"id": "T08", "name": "基因组组装与进化", "plant": false, "terms": ["polyploid assembly", "haplotype-resolved", "chromosome evolution", "synteny", "polyploid genome", "haplotype phased", "haplotype-resolved assembly", "chromosome-scale genome", "telomere-to-telomere assembly", "genome evolution", "chromosome-level genome", "phased genome assembly"], "weight": 8}
  ];
  const feeds = {"New Phytologist": "https://onlinelibrary.wiley.com/feed/14698137/most-recent", "The Plant Journal": "https://onlinelibrary.wiley.com/feed/1365313x/most-recent", "Frontiers in Plant Science": "https://www.frontiersin.org/journals/plant-science/rss"};
  const feedID=name=>"rss-"+name.toLowerCase().replace(/ /g,"-");
  const sources = [
    {id:"europe",name:"Europe PMC",description:"生命科学论文、预印本和开放全文，支持 DOI。"},
    {id:"crossref",name:"Crossref",description:"跨学科出版记录，可按标题或 DOI 检索。"},
    {id:"pubmed",name:"PubMed",description:"医学与生命科学题录，支持 DOI。"},
    {id:"openalex",name:"OpenAlex",description:"跨学科论文和开放获取链接，支持 DOI。"},
    {id:"biorxiv",name:"bioRxiv",description:"从近期生物学预印本中筛选相关研究。"},
    {id:"scholar",name:"Semantic Scholar",description:"跨学科论文、摘要和公开 PDF，支持 DOI。"},
    {id:"arxiv",name:"arXiv",description:"计算科学、数学、物理等领域的预印本。"},
    ...Object.keys(feeds).map(name=>({id:feedID(name),
      name:"RSS · "+name,description:"在期刊最近发布的文章中匹配关键词。"}))
  ];
  const prefKey="harvest.settings";
  const sourceIDs=sources.map(s=>s.id);
  const presetIDs=presets.map(t=>t.id);
  const cloneTopics=rows=>rows.map(t=>({...t,terms:t.terms.slice()}));
  const defaults=()=>({sources:sourceIDs.slice(),topics:cloneTopics(presets),enabled:presetIDs.slice()});

  function sensitive(value) {
    return /(?:sk-[a-z0-9_.-]{8,}|bearer\s+\S+|(?:api[_ -]?key|password|access[_ -]?token)\s*[:=]|(?:^|\s)[a-z]:[\\/]|\\\\|[^\s@]+@[^\s@]+\.\w+|\w+:\/\/)/i.test(value.normalize("NFKC"));
  }
  function validate(value) {
    if(!value||typeof value!=="object"||Array.isArray(value))throw Error("检索设置格式有误。");
    function selection(ids,known,empty,invalid) {
      if(!Array.isArray(ids)||!ids.length)throw Error(empty);
      if(ids.some(id=>!known.includes(id)))throw Error(invalid);
      return known.filter(id=>ids.includes(id));
    }
    const selected=selection(value.sources,sourceIDs,"请至少选择一个检索来源。","检索来源无效，请重新选择。");
    if(!Array.isArray(value.topics))throw Error("请设置研究主题。");
    const entries=new Map();
    for(const row of value.topics) {
      const id=row?.id;
      const base=presets.find(t=>t.id===id);
      if(!base&&(typeof id!=="string"||!/^U[0-9]{1,20}$/.test(id)))throw Error("自定义主题编号无效。");
      if(entries.has(id))throw Error("研究主题编号重复。");
      const name=typeof row.name==="string"?row.name.trim().replace(/\s+/g," "):"";
      if(sensitive(name))throw Error("主题名称不能包含密钥、邮箱、网址或文件路径。");
      if(!name||name.length>60||/[<>\x00-\x1f]/.test(name))throw Error("主题名称应为 1 至 60 个字，不能包含尖括号。");
      const raw=typeof row.terms==="string"?row.terms.split(/[,，、;；\r\n]+/):row.terms;
      if(!Array.isArray(raw))throw Error(name+" 需要关键词。");
      const terms=[],keys=new Set();
      for(const term of raw) {
        if(typeof term!=="string")throw Error(name+" 的关键词格式有误。");
        const text=term.trim().replace(/\s+/g," ");
        if(!text)continue;
        if(sensitive(text))throw Error("关键词不能包含密钥、邮箱、网址或文件路径。");
        if(text.length>80||/["<>\\\x00-\x1f]/.test(text)||!norm(text))
          throw Error(name+" 的关键词需包含文字或数字，最长 80 字，不能包含双引号、尖括号或反斜杠。");
        const key=text.normalize("NFKC").toLowerCase();
        if(!keys.has(key)){terms.push(text);keys.add(key)}
      }
      if(!terms.length||terms.length>32)throw Error(name+" 需要 1 至 32 个关键词。");
      const score=row.weight??base?.weight??10;
      const weight=typeof score==="string"?Number(score):score;
      if(!Number.isInteger(weight)||weight<1||weight>10)throw Error(name+" 的权重应为 1 至 10 的整数。");
      const plant=row.plant??base?.plant??false;
      if(typeof plant!=="boolean")throw Error(name+" 的植物范围设置有误。");
      entries.set(id,{id,name,plant,terms,weight});
    }
    // The eight original IDs are also used by existing papers and collections.
    const topics=cloneTopics(presets).map(t=>entries.get(t.id)||t)
      .concat([...entries.values()].filter(t=>!presetIDs.includes(t.id)));
    const enabled=selection(value.enabled,topics.map(t=>t.id),"请至少启用一个研究主题。","启用的主题不存在，请重新选择。");
    return {sources:selected,topics,enabled};
  }
  // The queue and list views resolve many topic names per render. Revalidate
  // only when the preference changes, and never hand the UI our cached arrays.
  let lastRaw,lastSettings;
  function config(strict=false) {
    try {
      const raw=typeof JR!=="undefined"&&JR.readPref?.(prefKey,"");
      if(!raw)return defaults();
      if(raw!==lastRaw){
        lastSettings=validate(JSON.parse(raw));
        lastRaw=raw;
      }
      return {sources:lastSettings.sources.slice(),topics:cloneTopics(lastSettings.topics),enabled:lastSettings.enabled.slice()};
    }catch(e){
      // Keep the settings editor usable, but never silently query disabled
      // databases if the stored preference is incomplete or unreadable.
      if(strict)throw Error("无法读取检索设置，请在「设置与备份」中重新保存。");
      return defaults();
    }
  }
  function save(value) {
    const next=validate(value);
    JR.configure(prefKey,JSON.stringify(next));
    Services.prefs.savePrefFile(null);
    return next;
  }
  const trusted = ["ebi.ac.uk", "europepmc.org", "ncbi.nlm.nih.gov", "biorxiv.org", "arxiv.org", "api.crossref.org", "api.openalex.org", "api.semanticscholar.org", "api.unpaywall.org", "wiley.com", "oup.com", "silverchair-cdn.com", "frontiersin.org", "plos.org", "biomedcentral.com", "springer.com", "springeropen.com", "springernature.com", "nature.com", "mdpi.com", "mdpi-res.com", "elifesciences.org", "e-life.org", "science.org", "pnas.org", "cell.com", "sciencedirect.com", "elsevier.com", "f1000research.com", "zenodo.org", "pmc-oa-opendata.s3.amazonaws.com", "pmc-oa-opendata.s3.us-east-1.amazonaws.com", "watermark02.silverchair.com", "embopress.org", "genome.org", "plantphysiol.org", "peerj.com", "tandfonline.com", "cambridge.org", "cdnsciencepub.com", "jstage.jst.go.jp", "openalex.org"].concat(["pubmed.ncbi.nlm.nih.gov", "semanticscholar.org", "doi.org", "medrxiv.org", "pmc.ncbi.nlm.nih.gov"]);
  const plantTerms = ["plant", "plants", "Arabidopsis", "maize", "rice", "Zea mays", "leaf", "leaves",
    "chloroplast", "seedling", "sorghum", "wheat", "soybean", "tomato", "photosynthesis"];
  const plantRE = /\b(plants?|planta|chloroplasts?|photosynth\w*|phloem|xylem|stomata\w*|mesophyll|angiosperms?|leaves|leaf|seedlings?|arabidopsis|maize|zea mays|rice|oryza|wheat|soybean|glycine max|tomato|solanum|sorghum|sugarcane|millet|setaria|barley|nicotiana|brassica|cotton|grass(?:es)?|alga[el]?|algal|bryophytes?|moss|crops?|floral|flowering|populus|poplar|gossypium|tobacco|fruit|roots?|seed coat|petals?|vine|grapevine|citrus|orchid|apple|camellia|medicago|legumes?|cellulose synthase|arabidopsis thaliana|phyto\w+|kalanchoe|plantarum|embryophyte\w*|trees?|botany|botanical|cassava|manihot|flaveria|poaceae)\b/;
  const unrelatedRE = /\b(clinical|patients?|cancer|mice|mouse|rats?|humans?|liver|gut|neuro\w*|oral disease\w*|obesity|therapeutic\w*|toxicity in|pharmacolog\w*|carcinoma|dental|diabetic|diabetes|cardiovascular|skin|tumou?rs?|inflammation|antibacterial|food packaging|solvent extraction)\b/;
  const aiRE = /\b(ai|deep learning|machine learning|models?|neural|transformers?|predict\w*|generative|embedding\w*|training|benchmarks?|pretrained)\b/;
  const excludedRE = /^(retracted|retraction|expression of concern|correction|corrigendum|erratum|author correction|withdrawn|publisher correction)\b/;
  const dayMS = 86400000;
  const unique = a => [...new Set(a.filter(Boolean))];
  const list = a => Array.isArray(a) ? a : [];
  function clean(s) {
    return String(s || "").replace(/&(lt|gt|quot|amp|apos|nbsp|#\d+|#x[a-f0-9]+);/ig, function (whole, key) {
      const map = {lt:"<",gt:">",amp:"&",quot:'"',apos:"'",nbsp:" "};
      if (key[0] !== "#") return map[key.toLowerCase()] || "";
      const code = key[1].toLowerCase()==="x" ? parseInt(key.slice(2),16) : Number(key.slice(1));
      return code>0 && code<=0x10ffff && (code<0xd800||code>0xdfff) ? String.fromCodePoint(code) : "";
    }).replace(/<\/?[a-zA-Z][^>]{0,1500}>/g,"").replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/g, " ").trim();
  }
  function norm(text) {
    return clean(text).normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"").replace(/\bc[\s-]+([34])\b/g,"c$1").replace(/[^\p{L}\p{N}]+/gu," ").trim();
  }
  function doiOf(s) {
    let id = String(s || "").trim();
    try {id = decodeURIComponent(id)} catch (_) {}
    const m = id.match(/10\.\d{4,9}\/[^\s"'<>?#\\]+/i);
    return m ? m[0].replace(/[.,;]+$/,"").toLowerCase() : "";
  }
  function validURL(raw) {
    const url = String(raw || "").trim().replace(/^http:\/\//i,"https://");
    const m = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#]|$)/i.exec(url);
    if (!m || /[\s\\\x00-\x1f"'<>]/.test(url) || url.length>2500) return "";
    const host=m[1].toLowerCase();
    return trusted.some(t=>host===t || host.endsWith("."+t)) ? url : "";
  }
  function isoDate(v) {
    if (Array.isArray(v)) {
      if (v.length!==3) return "";
      v = v.map(n=>String(n).padStart(2,'0')).join("-");
    }
    let date = String(v || "").slice(0,10);
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) return "";
    const time = Date.parse(date+"T00:00:00Z");
    return Number.isFinite(time) && new Date(time).toISOString().startsWith(date) ? date : "";
  }
  const iso = ts => new Date(ts).toISOString().slice(0,10);
  function today() {
    const now=new Date();
    return iso(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()));
  }
  function person(given,family,otherwise) {
    return family ? clean(family)+(given?", "+clean(given):"") : clean(otherwise);
  }
  const pmcidOf = s => (String(s || "").match(/PMC\d+/i)||[""])[0].toUpperCase();
  const pmidOf = s => (String(s || "").match(/(\d+)\/?$/)||[])[1]||"";
  function paper(data) {
    const doi=doiOf(data.doi), title=clean(data.title).slice(0,1000), key=norm(title);
    const date=isoDate(data.date), journal=clean(data.journal).slice(0,300);
    const pmid=pmidOf(data.pmid), pmcid=pmcidOf(data.pmcid);
    const url=doi ? "https://doi.org/"+encodeURI(doi) : pmid ? "https://pubmed.ncbi.nlm.nih.gov/"+pmid+"/" : validURL(data.url);
    if (!url || !date || key.length<6 || excludedRE.test(key) || /^(10\.6084\/|10\.5281\/zenodo\.|10\.5061\/dryad\.|10\.17632\/|10\.5524\/)/.test(doi)) return null;
    const preprint=Boolean(data.preprint || /^(10\.1101\/|10\.64898\/|10\.21203\/rs\.|10\.20944\/preprints|10\.48550\/arxiv\.)/.test(doi) || /^(medrxiv|biorxiv|arxiv|research square)\b/i.test(journal));
    let pdfs=unique(list(data.pdfs).map(validURL));
    if (data.oa && pmcid) pdfs.push("https://europepmc.org/articles/"+pmcid+"?pdf=render");
    if (doi.startsWith("10.3389/")) pdfs.push("https://www.frontiersin.org/articles/"+doi+"/pdf");
    if (!preprint) pdfs=pdfs.filter(u=>!/^https:\/\/(?:www\.)?(?:bio|med|a)rxiv\.org\//i.test(u));
    const id=doi|| (pmid?"pmid:"+pmid:pmcid||url);
    return {id,title,doi,date,pmid,pmcid,url,journal,preprint,
      citations:Number.isSafeInteger(data.citations)&&data.citations>=0?data.citations:null,
      workID:/^W\d+$/.test(data.workID)?data.workID:"",sourceID:/^S\d+$/.test(data.sourceID)?data.sourceID:"",
      kind:clean(data.kind).slice(0,150),
      authors:list(data.authors).slice(0,200).map(n=>clean(n).slice(0,220)).filter(Boolean),
      abstract:clean(data.abstract).slice(0,16000),source:data.source,
      volume:clean(data.volume),issue:clean(data.issue),pages:clean(data.pages),
      pdfs:unique(pdfs).slice(0,6),language:clean(data.language),issn:clean(data.issn),
      aliases:unique([doi, pmid && "pmid:"+pmid, pmcid, "title:"+key.replace(/\s/g,""), url])};
  }
  function merge(a,b) {
    const aliases=unique([...a.aliases,...b.aliases]);
    if ((a.doi && b.doi && a.doi!==b.doi) || a.preprint!==b.preprint) {
      // A published DOI and a same-title preprint can point to different documents.
      const chosen=a.preprint!==b.preprint?(a.preprint?b:a):a;
      chosen.aliases=aliases;
      return chosen;
    }
    if (!a.doi && b.doi) [a,b]=[b,a];
    a.source=unique([...a.source.split(" / "),...b.source.split(" / ")]).join(" / ");
    a.aliases=aliases;
    a.pdfs=unique([...a.pdfs,...b.pdfs]).slice(0,6);
    if(b.citations!==null&&(a.citations===null||a.citations<b.citations))a.citations=b.citations;
    if(/review/i.test(b.kind))a.kind=b.kind;
    for(const key of ["workID","sourceID","kind","pmid","pmcid","journal","volume","issue","pages","issn","language"]) if(!a[key]) a[key]=b[key];
    if (b.abstract.length>a.abstract.length) a.abstract=b.abstract;
    if (b.authors.length>a.authors.length || b.authors.length===a.authors.length&&b.authors.join('').length>a.authors.join('').length) a.authors=b.authors;
    if (b.date<a.date) a.date=b.date;
    return a;
  }
  function deduplicate(raw,c) {
    const seen=new Map(), merged=new Set();
    for(const data of raw) {
      let p;
      try {p=paper(data)} catch (_) {continue}
      if (!p || p.date<c.start || p.date>c.end) continue;
      const matches=unique(p.aliases.map(key=>seen.get(key)));
      for(const existing of matches) {
        merged.delete(existing);
        p=merge(existing,p);
      }
      merged.add(p);
      for(const key of p.aliases) seen.set(key,p);
    }
    return Array.from(merged);
  }
  function topicRule(t) {
    const original=presets.find(p=>p.id===t.id);
    // Category-specific heuristics are only meaningful for the original terms.
    const preset=original&&original.plant===t.plant&&original.terms.length===t.terms.length&&
      original.terms.every((k,i)=>t.terms[i]===k)?t.id:"";
    const terms=unique(t.terms.flatMap(k=>{
      const english=chinese.find(([zh])=>k===zh)?.[1];
      return english?[k,english]:[k];
    }));
    const patterns=unique(terms.map(norm)).map(key=>[key,
      /\p{Script=Han}/u.test(key)?new RegExp(key,"u"):new RegExp("\\b"+key+"s?\\b")]);
    return {...t,preset,terms,patterns};
  }
  function classify(p,c) {
    const title=norm(p.title), body=title+" "+norm(p.abstract), all=body+" "+norm(p.journal);
    const plant=plantRE.test(all)||/植物|光合作用|叶绿体|叶肉|叶片|维管束|拟南芥|水稻|玉米|小麦|大豆|高粱|番茄|禾本科/.test(all), matches=[];
    if(c.custom) {
      if(c.doi) {
        if(p.doi!==c.doi) return [];
      } else if (!c.queries.some(words=>words.every(word=>all.includes(word)))) return [];
    }
    for(const t of c.rules) {
      if(c.selected && t.id!==c.selected.id && !c.custom) continue;
      if(t.plant && (!plant||unrelatedRE.test(title))) continue;
      const hits=t.patterns.filter(([,test])=>test.test(body));
      if(!hits.length) continue;
      if((t.preset==="T06"||t.preset==="T07")&&!aiRE.test(body)&&!hits.some(([k])=>k==="sequence to function")) continue;
      if(t.preset==="T01"&&/\b(meat|carcass|lambs?|grazing|fodder|pasture raised|pasture fed|cattle|dairy|slaughter|livestock|rumen|ruminants?)\b/.test(title)&&!/\b(kranz|photosynth\w*|bundle sheath|mesophyll)\b/.test(title)) continue;
      if(t.preset==="T08"&&!plant&&!/\b(assembly|assemblies|genomes?|chromosom\w*|polyploid\w*)\b/.test(title)) continue;
      if(t.preset==="T05"&&!/\b(leaf|leaves|plants?|light|uv|photo\w*|flavonol\w*|myricetin|metabolom\w*|biosynth\w*|transcriptom\w*|pigment\w*|phenolic\w*|anthocyan\w*|chloroplast\w*|plastids?|sunlight|seedling\w*|pathway\w*|epiderm\w*)\b/.test(title)) continue;
      const inTitle=hits.some(([,test])=>test.test(title));
      let score=4*t.weight+12*Number(inTitle)+3*Math.min(3,hits.length-1)+4*Number(plant);
      if(t.preset==="T05"&&hits.length===1&&hits[0][0]==="flavonoid") score-=7;
      matches.push({id:t.id,terms:hits.map(([k])=>k),score});
    }
    matches.sort((a,b)=>b.score-a.score);
    if(c.custom) {
      const id=c.selected?.id||matches[0]?.id||'custom';
      const score=40+12*Number(c.queries.some(words=>words.every(x=>title.includes(x))))+4*Number(plant);
      return [{id,terms:[c.query],score},...matches.filter(t=>t.id!==id)];
    }
    return matches;
  }
  function rank(rows,c) {
    const out=[];
    for(const p of deduplicate(rows,c)) {
      const hits=classify(p,c);
      if (!hits.length) continue;
      const main=hits[0], age=(Date.parse(c.end)-Date.parse(p.date))/dayMS;
      const repeats=c.recent.filter(t=>t===main.id).length;
      const bonus=4*Math.min(2,hits.length-1)+4*Number(p.pdfs.length>0||!!p.pmcid)+2*Number(p.abstract.length>=250);
      p.score=c.doi ? 100 : Math.round((main.score+bonus-1.6*age*Math.min(1,21/c.days)-7*repeats)*100)/100;
      p.topics=hits.map(t=>t.id);
      p.topic=main.id;
      p.terms=main.terms;
      p.pdf=p.pdfs[0]||"";
      out.push(p);
    }
    out.sort((a,b)=>b.score-a.score||b.date.localeCompare(a.date)||a.title.localeCompare(b.title));
    if (!c.custom && !c.selected && c.limit>=c.rules.length) {
      // Reserve a slot for each represented topic before filling by overall score.
      const first=new Map();
      for(const item of out) if(!first.has(item.topic)) first.set(item.topic,item);
      const picked=new Set();
      for (const item of first.values()) picked.add(item);
      for (const item of out) {if(picked.size>=c.limit) break; picked.add(item)}
      return out.filter(p=>picked.has(p)).slice(0,c.limit);
    }
    return out.slice(0,c.limit);
  }

  // Fetch only these explicit public API endpoints. Requests never share the
  // Zotero cookie jar, perform hidden throttle retries, or follow a redirect.
  const europeURL="https://www.ebi.ac.uk/europepmc/webservices/rest/search";
  const ncbiURL="https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
  const params=obj=>Object.entries(obj).map(([k,v])=>encodeURIComponent(k)+"="+encodeURIComponent(v)).join("&");
  const delay=ms=>Zotero.Promise.delay(ms);
  const rotate=(a,r)=>a.length ? [...a.slice(r%a.length), ...a.slice(0,r%a.length)] : [];
  const expr=(words,prefix="",suffix="")=>"("+words.map(k=>prefix+'"'+k+'"'+suffix).join(" OR ")+")";
  function keywordQuery(c,prefix="",suffix="") {
    const variants=c.queries.map(words=>words.map(w=>prefix+'"'+w+'"'+suffix).join(" AND "));
    return variants.length===1?variants[0]:"(("+variants.join(") OR (")+"))";
  }
  const namedError=msg=>Object.assign(new Error(msg),{harvestLabel:msg});
  function labelError(e) {
    const code=e?.status||e?.xmlhttp?.status;
    if (code===429) return "请求过多，请稍后重试";
    if (code===403||code===401) return "暂不允许匿名访问";
    if (code>0) return "HTTP "+code;
    if (e?.harvestLabel) return e.harvestLabel;
    return /timeout|timed out/i.test(String(e?.message||e)) ? "请求超时" : "暂时无法访问";
  }
  async function get(c,url,args={},xml=false) {
    const left=c.deadline-Date.now();
    if(left<300) throw namedError("本轮已到时限");
    const qs=params(args);
    const r=await Zotero.HTTP.request("GET",url+(qs?"?"+qs:""),{
      timeout:Math.min(/api\.(biorxiv|crossref)\.org/.test(url)?13500:9700,left),anon:true,followRedirects:false,errorDelayMax:0,noRetryOnThrottle:true,
      responseType:"text",headers:{Accept:xml?"application/xml, application/atom+xml, application/rss+xml, text/xml, */*;q=0.1":"application/json, */*;q=0.1"}
    });
    if(r.status<200 || r.status>=300) throw {status:r.status};
    let raw=r.responseText ?? r.response;
    if(raw && typeof raw==="object"&&!xml)return raw;
    if(!raw || typeof raw!=="string" || raw.length>14*1024*1024) throw namedError("响应为空或过大");
    if(xml) {
      // Never load external XML entities, styles, or attached files.
      raw=raw.replace(/<!DOCTYPE[^>\[]+>/ig,"");
      if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(raw))throw namedError("不支持的 XML 内容");
      const Parser=typeof DOMParser!=="undefined" ? DOMParser : Zotero.getMainWindow().DOMParser;
      const doc=new Parser().parseFromString(raw,"application/xml");
      if(!doc?.documentElement||doc.documentElement.localName==="parsererror")throw namedError("XML 数据不可读");
      return doc;
    }
    try{return JSON.parse(raw)}catch(_){throw namedError("服务未返回有效数据")}
  }
  const required = a=>{if(!Array.isArray(a))throw namedError("数据格式有变");return a};
  const xmlNodes=(node,k)=>node?Array.from(node.getElementsByTagNameNS("*",k)):[];
  const xmlText=(node,k)=>clean(xmlNodes(node,k)[0]?.textContent);
  async function europe(c,q,source="Europe PMC") {
    const res=await get(c,europeURL,{query:q+" AND FIRST_PDATE:["+c.start+" TO "+c.end+"] sort_date:y",format:"json",resultType:"core",pageSize:Math.min(75,Math.max(30,c.limit))});
    return europeRows(res,source);
  }
  function europeRows(res,source="Europe PMC") {
    return required(res.resultList?.result).filter(x=>x.isRetracted!=="Y").map(x=>{
      const authors=list(x.authorList?.author).map(a=>person(a.firstName||a.initials,a.lastName,a.fullName||a.collectiveName));
      const journal=x.journalInfo?.journal||{};
      const pdfs=list(x.fullTextUrlList?.fullTextUrl).filter(u=>/^pdf$/i.test(u.documentStyle)&&/^(OA|F)$/i.test(u.availabilityCode)).map(u=>u.url);
      return {source,title:x.title,citations:x.citedByCount,kind:list(x.pubTypeList?.pubType).join(" "),date:x.firstPublicationDate,pmcid:x.pmcid,pmid:x.pmid,doi:x.doi,
        journal:journal.title||x.bookOrReportDetails?.publisher,abstract:x.abstractText,pdfs,oa:x.isOpenAccess==="Y",
        authors:authors.length?authors:clean(x.authorString).replace(/\.$/,"").split(/,\s*/),
        preprint:x.source==="PPR"||list(x.pubTypeList?.pubType).some(k=>/preprint/i.test(k)),
        url:"https://europepmc.org/article/"+encodeURIComponent(x.source)+"/"+encodeURIComponent(x.id),
        volume:x.journalInfo?.volume,issue:x.journalInfo?.issue,pages:x.pageInfo,issn:journal.issn,language:x.language};
    });
  }
  function europeQuery(c,t) {
    if (c.doi) return 'DOI:"'+c.doi+'"';
    if (c.custom) return keywordQuery(c,"TITLE_ABS:");
    return expr(t.terms,"TITLE_ABS:")+(t.plant?" AND "+expr(plantTerms,"TITLE_ABS:"):"");
  }
  async function crossref(c,t,index) {
    const turn=rotate(t.terms,c.round+index)[0];
    const kw=c.custom?c.query:(t.plant?"plant ":"")+turn;
    const base="https://api.crossref.org/works";
    const obj=c.doi ? await get(c,base+"/"+encodeURIComponent(c.doi)) :
      await get(c,base,{filter:"from-pub-date:"+c.start+",until-pub-date:"+c.end+",type:journal-article","query.title":kw,rows:18,
         select:"title,published-online,published,container-title,author,abstract,DOI,volume,issue,page,ISSN"});
    return crossRows(obj,c.doi);
  }
  function crossRows(obj,doi) {
    return (doi?[obj.message]:required(obj.message?.items)).filter(x=>x?.title?.length).map(x=>({
      source:"Crossref",citations:x["is-referenced-by-count"],kind:x.type,title:x.title[0],date:isoDate(x["published-online"]?.["date-parts"]?.[0]) || isoDate(x.published?.["date-parts"]?.[0]),
      journal:x["container-title"]?.[0],authors:list(x.author).map(a=>person(a.given,a.family,a.name)),abstract:x.abstract,doi:x.DOI,
      pages:x.page,issue:x.issue,volume:x.volume,issn:x.ISSN?.[0],language:x.language,preprint:x.type==="posted-content"
    }));
  }
  async function biorxiv(c,category,emit) {
    const base="https://api.biorxiv.org/details/biorxiv/";
    const ago=iso(Date.parse(c.end)-(category==="plant_biology"?6:1)*dayMS);
    const start=ago>c.start?ago:c.start;
    let cursor=0;
    for(let page=0;page<3;page++) {
      if(page)await delay(1000);
      const obj=await get(c,base+start+"/"+c.end+"/"+cursor+"/json",category?{category}:{});
      const records=required(obj.collection);
      emit(records.filter(x=>!doiOf(x.published)).map(x=>{
        let link="https://www.biorxiv.org/content/"+doiOf(x.doi)+"v"+(Number(x.version)||1);
        return {source:"bioRxiv",title:x.title,date:x.date,doi:x.doi,journal:"bioRxiv",abstract:x.abstract,preprint:true,
          authors:clean(x.authors).split(/\s*;\s*/),pdfs:[link+".full.pdf"],url:link};
      }));
      cursor+=records.length;
      if(records.length===0||cursor>=Number(obj.messages?.[0]?.total||0))break;
    }
  }
  function decodeAbstract(index) {
    const words=[];
    for(const [word,positions] of Object.entries(index||{})) for(const pos of list(positions)) if(Number.isInteger(pos)&&pos>=0&&pos<6000) words[pos]=word;
    return words.join(" ");
  }
  async function openalex(c) {
    const t=c.topicOrder[0];
    const term=c.custom?(c.queries.length>1?keywordQuery(c):c.query):
      expr(rotate(t.terms,c.round).slice(0,6))+(t.plant?" AND (plant OR Arabidopsis OR maize OR rice OR leaf)":"");
    const criteria=c.doi?{filter:"doi:"+c.doi+",is_retracted:false"}:{
      search:term,sort:"publication_date:desc",per_page:35,
      filter:"from_publication_date:"+c.start+",to_publication_date:"+c.end+",is_retracted:false"};
    const obj=await get(c,"https://api.openalex.org/works",{...criteria,
      select:"id,title,publication_date,doi,ids,type,authorships,abstract_inverted_index,primary_location,best_oa_location,biblio,language"});
    return openRows(obj);
  }
  function openRows(obj) {
    return required(obj.results).filter(x=>!x.is_retracted).map(x=>{
      const loc=x.primary_location?.source||{}, b=x.biblio||{}, oa=x.best_oa_location||{};
      const pre=x.type==="preprint"||/^(arxiv|biorxiv|medrxiv)\b/i.test(loc.display_name);
      return {source:"OpenAlex",citations:x.cited_by_count,kind:x.type,workID:String(x.id).split("/").pop(),sourceID:String(loc.id).split("/").pop(),title:x.title,date:x.publication_date,doi:x.doi,pmid:x.ids?.pmid,pmcid:x.ids?.pmcid,url:x.id,
        authors:list(x.authorships).map(a=>a.author?.display_name),journal:loc.display_name,issn:loc.issn_l,
        abstract:decodeAbstract(x.abstract_inverted_index),preprint:pre,
        pdfs:(pre||oa.version!=="submittedVersion")?[oa.pdf_url]:[],language:x.language,
        pages:unique([b.first_page,b.last_page]).join("-"),volume:b.volume,issue:b.issue};
    });
  }
  async function scholar(c) {
    const query=c.custom?c.queries.map(words=>words.join(" ")).join(" | "):
      c.topicOrder.flatMap(t=>rotate(t.terms,c.round).slice(0,c.selected?6:2)).map(w=>'"'+w+'"').join(" | ");
    const base="https://api.semanticscholar.org/graph/v1/paper/";
    const fields="title,externalIds,publicationDate,authors,abstract,openAccessPdf,url,venue";
    const rows=c.doi?[await get(c,base+"DOI:"+encodeURIComponent(c.doi),{fields})]:
      required((await get(c,base+"search/bulk",{query,publicationDateOrYear:c.start+":"+c.end,sort:"publicationDate:desc",fields})).data);
    return rows.slice(0,220).map(x=>({source:"Semantic Scholar",title:x.title,date:x.publicationDate,doi:x.externalIds?.DOI,
      pmid:x.externalIds?.PubMed,pmcid:x.externalIds?.PubMedCentral,journal:x.venue,url:x.url,
      abstract:x.abstract,authors:list(x.authors).map(a=>a.name),pdfs:[x.openAccessPdf?.url]}));
  }
  async function pubmed(c) {
    const common={db:"pubmed",tool:"YeMaiZotero",retmode:"json"};
    const term=c.pubTerm|| (c.doi?'"'+c.doi+'"[aid]':c.custom ? keywordQuery(c,"","[tiab]") :
      c.topicOrder.map(t=>"("+expr(rotate(t.terms,c.round).slice(0,c.selected?8:3),"","[tiab]")+(t.plant?" AND (plants[MeSH] OR plant*[tiab] OR Arabidopsis[tiab] OR leaves[tiab])":"")+")").join(" OR "));
    const result=await get(c,ncbiURL+"esearch.fcgi",{...common,term,datetype:"pdat",sort:c.pubTerm?"relevance":"pub date",...(c.pubTerm?{retstart:c.pubStart}:{}),
      mindate:c.start.replace(/-/g,"/"),maxdate:c.end.replace(/-/g,"/"),retmax:50});
    const ids=required(result.esearchresult?.idlist).filter(id=>/^\d+$/.test(id));
    if(!ids.length)return [];
    await delay(490);
    const obj=await get(c,ncbiURL+"esummary.fcgi",{...common,id:ids.join(",")});
    if(!obj.result)throw namedError("摘要列表暂不可用");
    return ids.map(id=>obj.result[id]).filter(x=>x&&!list(x.pubtype).some(t=>/retract/i.test(t))).map(x=>{
      const ids=Object.fromEntries(list(x.articleids).map(a=>[a.idtype,a.value]));
      const dt=[x.epubdate,x.pubdate].map(v=>{
        if(isoDate(v))return isoDate(v);
        const match=String(v).match(/^(\d{4}) ([A-Za-z]{3}) (\d{1,2})$/);
        if(!match)return "";
        const mo="Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").indexOf(match[2])+1;
        return isoDate([match[1],mo,match[3]]);
      }).find(Boolean);
      return {source:"PubMed",kind:list(x.pubtype).join(" "),title:x.title,date:dt,doi:ids.doi,pmid:x.uid,pmcid:ids.pmc,
        journal:x.fulljournalname||x.source,authors:list(x.authors).map(a=>a.name),
        preprint:list(x.pubtype).includes("Preprint"),issue:x.issue,volume:x.volume,pages:x.pages,issn:x.issn};
    });
  }
  async function arxiv(c) {
    const kws=c.arxivTopics.flatMap(t=>rotate(t.terms,c.round).slice(0,5));
    const q=(c.arxivTerm||(c.custom?keywordQuery(c,"all:"):expr(kws,"all:")))+
      " AND submittedDate:["+c.start.replace(/-/g,"")+"0000 TO "+c.end.replace(/-/g,"")+"2359]";
    const doc=await get(c,"https://export.arxiv.org/api/query",{search_query:q,...(c.arxivTerm?{start:c.arxivStart}:{}),sortBy:c.arxivTerm?"relevance":"submittedDate",sortOrder:"descending",max_results:45},true);
    const records=[];
    for(const x of xmlNodes(doc,"entry")) {
      const id=xmlText(x,"id").split("/abs/").pop();
      if(!/^\d{4}\.\d{4,6}(v\d+)?$/.test(id))continue;
      records.push({source:"arXiv",title:xmlText(x,"title"),date:xmlText(x,"published"),preprint:true,
        url:"https://arxiv.org/abs/"+id,journal:"arXiv",abstract:xmlText(x,"summary"),
        authors:xmlNodes(x,"author").map(a=>xmlText(a,"name")),pdfs:["https://arxiv.org/pdf/"+id]});
    }
    return records;
  }
  async function rss(c,journal,url) {
    const doc=await get(c,url,{},true);
    if(!/^(rss|rdf|feed)$/i.test(doc.documentElement.localName))throw namedError("订阅源暂不可用");
    return [...xmlNodes(doc,"item"),...xmlNodes(doc,"entry")].slice(0,100).map(x=>{
      const link=xmlNodes(x,"link")[0];
      const u=link?.getAttribute("href")||clean(link?.textContent);
      const dt=xmlText(x,"date")||xmlText(x,"pubDate")||xmlText(x,"published")||xmlText(x,"updated");
      return {source:"RSS · "+journal,title:xmlText(x,"title"),journal,
        date:isoDate(dt)||(Number.isFinite(Date.parse(dt))?iso(Date.parse(dt)):""),
        url:u,doi:doiOf(xmlText(x,"doi"))||doiOf(xmlText(x,"guid"))||doiOf(u).replace(/\/(?:full|abstract|pdf)$/,""),
        abstract:["description","encoded","summary","content"].map(k=>xmlText(x,k)).sort((a,b)=>b.length-a.length)[0],
        authors:unique([...xmlNodes(x,"creator").map(a=>clean(a.textContent)),...xmlNodes(x,"author").map(a=>xmlText(a,"name")||clean(a.textContent))])};
    });
  }

  // Translate only familiar terms. The original typed string stays available
  // to the UI. Query text is encoded as data, not as a raw API expression.
  const chinese=[
    ["维管束鞘细胞","bundle sheath"],["维管束鞘","bundle sheath"],["束鞘细胞","bundle sheath"],["束鞘","bundle sheath"],
    ["叶肉细胞","mesophyll"],["叶肉","mesophyll"],["光合作用","photosynthesis"],["光合","photosynthesis"],
    ["顺式调控元件","cis regulatory element"],["顺式元件","cis element"],["顺式调控","cis regulatory"],
    ["染色质可及性","chromatin accessibility"],["转录因子","transcription factor"],["空间转录组","spatial transcriptomics"],
    ["单细胞","single cell"],["单核","single nucleus"],["多组学","multiomics"],["组装","assembly"],["基因组","genome"],
    ["趋同演化","convergent evolution"],["演化","evolution"],["进化","evolution"],["共线性","synteny"],["光保护","photoprotection"],
    ["黄酮醇","flavonol"],["黄酮","flavonoid"],["叶绿体","chloroplast"],["虚拟细胞","virtual cell"],["深度学习","deep learning"],
    ["木薯","cassava"],["水稻","rice"],["玉米","maize"],["拟南芥","Arabidopsis"],["高粱","sorghum"],["禾本科","Poaceae"],["植物","plant"]
  ];
  function searchContext(opts) {
    // One immutable choice of sources and rules for this entire request,
    // shared by the daily runner, DOI lookup and interactive radar.
    const settings=config(true);
    const rules=settings.topics.filter(t=>settings.enabled.includes(t.id)).map(topicRule);
    const wanted=opts.topic||"all";
    const selected=rules.find(t=>t.id===wanted);
    if(!selected&&wanted!=="all")throw namedError("所选主题已停用或删除，请在文献雷达启用该主题或改选其他主题。");
    const enabled=new Set(settings.sources), restricted=enabled.size!==sources.length;
    const query=clean(opts.query).slice(0,180);
    const custom=Boolean(query), doi=doiOf(query);
    let translated=query;
    for(const [zh,en] of chinese) translated=translated.split(zh).join(" "+en+" ");
    const tokens=s=>unique(norm(s).split(/\s+/)).slice(0,16);
    const words=tokens(translated),queries=[words];
    if(!doi&&translated!==query)queries.push(tokens(query));
    if(custom&&!words.length)throw namedError("请填写有效关键词");
    const days=Math.max(1,Math.min(3650,Math.trunc(Number(opts.days)||21)));
    const end=today(),start=doi?"1800-01-01":iso(Date.parse(end)-(days-1)*dayMS);
    const round=Math.max(0,Math.trunc(Number(opts.round)||0));
    const topicOrder=selected?[selected]:rotate(rules,round);
    const arxivTopics=topicOrder.filter(t=>restricted||!t.preset||t.preset>="T06");
    return {custom,doi,query:words.join(" "),queries,days,end,start,selected,round,topicOrder,
      rules,enabled,restricted,arxivTopics,
      limit:Math.max(1,Math.min(150,Math.trunc(Number(opts.limit)||30))),recent:list(opts.recent).slice(-5),
      deadline:Date.now()+42000};
  }
  async function search(opts={},progressFunction) {
    const c=searchContext(opts);
    const raw=[],completed=[],errors=[],jobs=[];
    const job=(id,run)=>{
      if(c.enabled.has(id))jobs.push({label:sources.find(s=>s.id===id).name,run});
    };
    const emit=a=>{if(Array.isArray(a))raw.push(...a)};
    const err=(source,e)=>errors.push(source+" · "+labelError(e));
    const count=c.custom?1:c.topicOrder.length;
    let done=0;
    function progress(label) {
      if(typeof progressFunction!=="function")return;
      try{
        progressFunction("正在检索 "+label+"（"+done+"/"+jobs.length+"）",{done,total:jobs.length,source:label,count:raw.length});
      }catch(_) {}
    }
    job("europe",async()=>{
      for(let i=0;i<count;i++){
        if(i)await delay(330);
        const t=c.topicOrder[i];
        emit(await europe(c,europeQuery(c,t)));
      }
    });
    job("crossref",async()=>{
      const n=c.custom||c.selected?1:Math.min(count,3);
      for(let i=0;i<n;i++) {
        if(i)await delay(1100);
        emit(await crossref(c,c.topicOrder[i],i));
      }
    });
    // Preserve the two-source DOI lookup by default. A narrower source
    // selection may require looking up the DOI in another index instead.
    if(!c.doi||c.restricted) {
      job("pubmed",async()=>emit(await pubmed(c)));
      job("openalex",async()=>emit(await openalex(c)));
      job("scholar",async()=>emit(await scholar(c)));
    }
    if(!c.doi) {
      if(!c.custom||c.restricted)job("biorxiv",async()=>{
        const categories=c.custom?[""]:Array.from(new Set(c.topicOrder.map(t=>
          ["T06","T07"].includes(t.preset)?"bioinformatics":t.preset||t.plant?"plant_biology":"")));
        // An empty category requests the general stream. Do not impose a
        // botanical category on a custom topic outside plant science.
        for(const [i,category] of categories.entries()){
          if(i)await delay(1000);
          await biorxiv(c,category,emit);
        }
      });
      if(c.custom||c.arxivTopics.length)job("arxiv",async()=>emit(await arxiv(c)));
      if(c.restricted||(!c.custom&&c.topicOrder.some(t=>!["T06","T07"].includes(t.preset)))) {
        for(const [name,url] of Object.entries(feeds))job(feedID(name),async()=>emit(await rss(c,name,url)));
      }
    }
    if(!jobs.length)throw namedError("所选来源不支持 DOI 精确检索，请启用 Europe PMC、Crossref、PubMed、OpenAlex 或 Semantic Scholar。");
    let next=0;
    async function worker() {
      while(next<jobs.length) {
        const {label,run}=jobs[next++];
        progress(label);
        try {
          await run();
          completed.push(label);
        } catch(e) {err(label,e)}
        ++done;
      }
    }
    await Promise.all(Array.from({length:Math.min(3,jobs.length)},worker));
    if (!c.doi && c.enabled.has("europe") && c.enabled.has("pubmed") && !completed.includes("PubMed") &&
        !raw.some(x=>x.source==="Europe PMC"&&x.pmid) && Date.now()+1000<c.deadline) {
      try {
        const q=c.custom||c.selected?europeQuery(c,c.topicOrder[0]):expr(c.topicOrder.flatMap(t=>rotate(t.terms,c.round).slice(0,2)),"TITLE_ABS:");
        emit(await europe(c,"SRC:MED AND "+q,"PubMed (Europe PMC MED)"));
        completed.push("PubMed (Europe PMC MED)");
      }catch(e){err("PubMed (Europe PMC MED)",e)}
    }
    const items=rank(raw,c);
    if(typeof progressFunction==="function") {
      try{progressFunction("检索完成，筛得 "+items.length+" 篇",{done,total:jobs.length,source:"",count:items.length})}catch(_){}
    }
    return {items,errors,sources:completed,query:c.query,from:c.start,to:c.end};
  }
  return {
    get sources(){return sources.map(s=>({...s}))},
    get presets(){return cloneTopics(presets)},
    get topics(){return config().topics},
    kit:{sensitive,searchContext,classify,deduplicate,merge,doiOf,clean,norm,expr,get,labelError,openRows,europeRows,crossRows,
      pubmed,biorxiv,arxiv,rss,feeds,feedID,today,iso,delay,europeURL,required},
    config:()=>config(),validate,save,search
  };
})();
