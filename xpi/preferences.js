/* The settings view owns unsaved fields. Secrets are never part of a
 * template, the navigation state, Zotero preferences, or status messages. */
var ResearchSettings=(()=>{
'use strict';
function create({w,E,put,b,opt,badge,syncView,notify,copy,plan,onSearch,undo,initial}){
 const d=w.document,$=id=>d.getElementById(id),RC=ReviewConfig;
 const tabs=[['model','解读模型'],['search','数据库与主题'],['files','文库与备份']];
 const form=()=>d.querySelector('#researchSettings');
 const money=x=>'$'+Number(x||0).toFixed(6).replace(/(\.\d{2,}?)0+$/,'$1');
 const button=(action,label,cls='',id='',disabled=false)=>`<button type="button" data-pref="${action}" class="${cls}" ${id?'id="'+id+'"':''} ${disabled?'disabled':''}>${E(label)}</button>`;
 const text=(id,label,type='text',extra='')=>`<label class="prefField">${label}<input type="${type}" id="${id}" autocomplete="off" spellcheck="false" ${extra}/></label>`;
 const small=s=>`<div class="prefHint">${E(s)}</div>`;
 const check=(id,label)=>`<label class="prefCheck"><input type="checkbox" id="${id}"/>${label}</label>`;
 let pane=initial||'model',paths=[],cfg=null,edited='',focusTopic='',generation=0,working=false;
 let translationGeneration=0;
 function budget(){
  const daily=Daily.state(true),p=RC.current(),used=daily.used;
  return `<article class="prefOverview">
   <div class="prefHeading"><h2>当前解读方案</h2>${badge(daily.ai?'已启用 API':'本机导读',daily.ai?'':'gray')}</div>
   <strong>${E(RC.name(p))}</strong><code>${E(daily.model)}</code>
   ${small(daily.ai?'提交'+RC.material(p)+'。':'当前不会提交论文。保存模型不会自动开启付费。')}
   <div class="prefRule"></div>
   <div class="prefHeading"><b>本月预算</b><small>美元</small></div>
   <div class="prefUsage">${money(used)} <small>/ ${money(daily.budget)}</small></div>
   <progress max="100" value="${Math.min(100,daily.budget?100*used/daily.budget:0)}" aria-label="预算使用比例"></progress>
   ${small('每日选读和入库解读共用。每篇先预留 '+money(daily.reserve)+'，'+(p?'按所填单价估算用量。':'按使用量结算。')+(daily.pending?'有一篇等待回执。':''))}
   <div class="prefRule"></div>
   <p>${E(daily.enabled?'每日 '+String(daily.hour).padStart(2,'0')+':00 起选读 '+(daily.ai?daily.count:1)+' 篇':'定时选读已关闭')}</p>
   <p>${E(daily.intake?'新入库论文自动处理':'入库自动处理已关闭')}</p>
   ${button('plan','调整计划与预算 →','text')}
  </article>`
 }
 function translationCard(){
  return `<article id="prefTranslationCard">
   <div class="prefHeading"><h2>PDF 与 SOP 翻译</h2><span class="prefMark" id="translationStatus" role="status">检查本机配置…</span></div>
   <div class="prefHint" id="translationSource"></div>
   ${small('翻译调用 OpenAI，发送前会请你确认。用量单独计费，不占解读预算。')}
   <div id="translationEditor">
    <label class="prefField">翻译专用密钥<input id="translationKey" type="password" maxlength="1024" autocomplete="new-password" spellcheck="false" placeholder="输入 OpenAI API 密钥"/></label>
    <div class="prefActions">
     ${button('forgetTranslation','移除专用密钥','text','forgetTranslationKey',true)}
     ${button('saveTranslation','保存专用密钥','','saveTranslationKey',true)}
    </div>
   </div>
   <div id="translationRemoval" class="prefCallout" hidden>
    只移除翻译专用密钥。移除后将依次尝试原 OpenAI 密钥和 OpenAI 解读密钥。
    <div class="prefActions">${button('cancelTranslation','取消','text','cancelTranslationKey')}${button('clearTranslation','确认移除','','clearTranslationKey')}</div>
   </div>
   <div id="translationFeedback" class="prefFeedback" role="status"></div>
  </article>`
 }
 function modelView(){
  const state=RC.read();
  return `<div class="prefLayout">
   <article id="prefModelCard">
    <div class="prefHeading"><h2>深度解读</h2><span class="prefMark" id="providerStatus" role="status">检查本机配置…</span></div>
    ${state.invalid?small('模型配置异常，已阻止自动调用。请重新保存。'):''}
    <label class="prefField">模型厂商<select id="providerVendor">${Object.entries(RC.vendors).map(([k,v])=>opt(k,v.name,state.active)).join('')}</select></label>
    <div class="prefEndpoint" id="providerAddress"></div>
    <div id="providerBaseWrap">${text('providerBase','API 根地址','url','placeholder="https://example.org/v1" maxlength="500"')}</div>
    ${text('providerModel','模型 ID','text','maxlength="150" placeholder="填写服务商提供的模型 ID"')}
    <div id="providerKeyWrap">
     <label class="prefField">API 密钥<input type="password" id="providerKey" maxlength="1024" autocomplete="new-password" spellcheck="false" placeholder="粘贴密钥，已保存时可留空"/></label>
     <div class="prefBetween"><small id="keyHelp"></small>${button('clearKey','移除密钥','text','clearProviderKey',true)}</div>
    </div>
    <div id="providerPricing">
     <div class="prefTwo">
      ${text('providerInput','输入单价','number','step="0.001" min="0.001" max="1000" placeholder="美元 / 百万 tokens"')}
      ${text('providerOutput','输出单价','number','step="0.001" min="0.001" max="1000" placeholder="美元 / 百万 tokens"')}
     </div>
     ${small('单位为美元 / 百万 tokens。请按服务商的适用最高单价填写，计入预算的金额为本机估算，实际费用以服务商账单为准。')}
     <div id="reserveEstimate"></div>
    </div>
    <div id="sendScope" class="prefCallout"></div>
    <div class="prefFeedback" id="providerFeedback" role="status"></div>
    <div class="prefActions">${button('verify','测试连接','','verifyProvider')}${button('apply','保存并使用','primary','applyProvider')}</div>
    ${small('测试连接仅查询模型接口，不提交论文。保存后对接下来的解读生效。密钥由当前 Windows 账户加密保存在本机。')}
   </article>
   <div class="prefSide"><div id="prefBudget">${budget()}</div>${translationCard()}</div>
  </div>`
 }
 function searchView(){
  return `<article>
   <div class="prefHeading"><h2>检索来源</h2><span class="prefMark" id="sourceCount"></span></div>
   ${small('文献雷达和每日选读共用这些来源。检索词会发送给所选平台，获取全文时还会访问论文的开放下载地址。')}
   <div class="prefSources" id="sourceChoices"></div>
   <div class="prefBetween"><small>至少选择一个来源。部分来源不支持按 DOI 精确检索。</small>${button('allSources','选择全部','text')}</div>
  </article>
  <article>
   <div class="prefHeading"><h2>研究主题</h2>${button('newTopic','＋ 新建主题','small','newTopic')}</div>
   ${small('勾选要追踪的方向。点击名称编辑关键词，修改只影响之后的检索。')}
   <div class="prefTopicGrid"><div id="topicList"></div>
    <div id="topicDetail">
     ${text('topicTitle','主题名称','text','maxlength="60" placeholder="例如　作物耐旱性"')}
     <label class="prefField">检索关键词<textarea id="topicTerms" rows="5" spellcheck="false" placeholder="每行一个，或用逗号分隔"></textarea></label>
     ${small('每个主题 1 至 32 个词或短语。可输入中英文，建议同时填写常用英文术语。')}
     <div class="prefTwo topicScope"><label class="prefField">优先级<select id="topicWeight">${Array.from({length:10},(_,i)=>opt(10-i,(10-i)+(i===0?' · 最高':i===9?' · 最低':''),10)).join('')}</select></label>
     ${check('topicPlant','限植物相关研究')}</div>
     <div class="prefBetween"><small id="topicKind"></small>${button('resetTopic','恢复内置内容','text','resetTopic')}${button('removeTopic','删除主题','text','removeTopic')}</div>
    </div>
   </div>
   <label class="prefField">每日选读范围<select id="topicPlan"></select></label>
   ${small('选读时间、篇数与预算在「每日选读」中调整。资料库里的论文、分类和批注不会随主题设置变化。')}
  </article>
  <div class="prefSaveBox"><div id="searchFeedback" class="prefFeedback" role="status"></div>
   ${button('revertSearch','撤销更改','text')}${button('saveSearch','保存检索设置','primary','saveSearch')}</div>`
 }
 function filesView(){
  return `<article><div class="prefHeading"><h2>资料位置</h2>${button('refreshPaths','重新检查','text')}</div>
   ${small('运行组件随插件提供，无需另装 Python。下方显示此电脑上的实际目录，外部链接的附件可在对应条目中定位。')}
   <div id="dataPaths" role="status">正在读取目录…</div></article>
   <article id="syncSummary">${syncView()}</article>
   <article>
    <div class="prefHeading"><h2>本机与备份</h2><small>叶脉 ${E(JunAddon.version)}</small></div>
    ${small('Zotero 同步不能代替本机备份。备份前先退出 Zotero，分别复制数据目录、附件存储、论文归档、图库和拾页目录。通过目录联接存放的附件要核对实际路径。')}
    ${undo?b('undo','还原 '+undo+' 个条目的原分类','text'):''}
   </article>`
 }
 function html(){
  return `<div id="researchSettings"><div class="prefTabs" aria-label="设置分类">${tabs.map(([k,n])=>`<button type="button" data-pagepref="${k}">${n}</button>`).join('')}</div>
    <div id="prefModel" data-pane="model">${modelView()}</div>
    <div id="prefSearch" data-pane="search">${searchView()}</div>
    <div id="prefFiles" data-pane="files">${filesView()}</div></div>`
 }
 function feedback(id,msg,error=false){
  if(!$(id))return;
  $(id).textContent=msg;$(id).classList.toggle('prefError',error)
 }
 function confirmRemoval(show){
  $('translationEditor').hidden=show;
  $('translationRemoval').hidden=!show;
  $('translationKey').value='';
  $('saveTranslationKey').disabled=true;
  feedback('translationFeedback','')
 }
 function translationState({configured,legacy,dedicated}){
  $('translationStatus').textContent=!configured?'未配置密钥':dedicated?'专用密钥':legacy?'原 OpenAI 密钥':'OpenAI 解读密钥';
  $('translationSource').textContent=!configured?'只需填写下方密钥即可使用翻译，无需开启深度解读。':
   dedicated?'当前使用翻译专用密钥。更换此密钥不会更改解读设置。':
   legacy?'沿用原 OpenAI 密钥。也可以在下方指定翻译专用密钥。':
   '使用已保存的 OpenAI 解读密钥。也可以单独指定翻译密钥。';
  $('forgetTranslationKey').disabled=!dedicated;
  $('saveTranslationKey').textContent=dedicated?'替换专用密钥':'保存专用密钥'
 }
 async function checkTranslation(){
  const id=++translationGeneration,host=form();
  try{
   const status=await RC.translationStatus();
   if(id===translationGeneration&&host===form())translationState(status)
  }catch{
   if(id!==translationGeneration||host!==form())return;
   $('translationStatus').textContent='配置暂不可用';
   $('translationSource').textContent='无法读取密钥。请检查内置组件或重新填写翻译专用密钥。';
   $('forgetTranslationKey').disabled=true
  }
 }
 async function changeTranslation(clear){
  const host=form(),key=clear?'':$('translationKey').value.trim();
  if(!clear&&!key)throw Error('请填写 OpenAI API 密钥。');
  ++translationGeneration;
  working=true;
  $('prefTranslationCard').inert=true;
  feedback('translationFeedback',clear?'正在移除…':'正在本机保存…');
  try{
   const status=await RC.updateTranslation(clear?'clear':'save',key);
   if(host!==form())return;
   confirmRemoval(false);translationState(status);
   feedback('translationFeedback',clear?'已移除翻译专用密钥。':'已加密保存，仅用于翻译。未发起 API 请求。')
  }finally{
   working=false;
   if(host===form()){
    $('translationKey').value='';$('saveTranslationKey').disabled=true;
    $('prefTranslationCard').inert=false
   }
  }
 }
 const profileId=()=>$('providerVendor').value;
 function rate(id){
  const value=Number($(id).value)*1000;
  return Math.abs(value-Math.round(value))<1e-7?Math.round(value):NaN
 }
 function profile(check=false){
  const vendor=profileId();
  if(vendor==='original')return null;
  return RC.normalize({vendor,base:$('providerBase').value,model:$('providerModel').value.trim(),
    input:check?1:rate('providerInput'),output:check?1:rate('providerOutput')})
 }
 function estimate(){
  let msg='';
  try{
   const p=profile();
   if(p)msg='每篇预留 '+money(p.reserve/1e6);
  }catch{}
  $('reserveEstimate').textContent=msg
 }
 async function keyStatus(){
  const id=++generation,host=form();
  $('clearProviderKey').disabled=true;
  $('providerStatus').textContent='检查本机配置…';
  $('keyHelp').textContent='密钥不会在此处回显。';
  try{
   const p=profile(true),status=await RC.status(p);
   if(id!==generation||host!==form())return;
   $('providerStatus').textContent=status.configured?'已配置密钥':'未配置密钥';
   if(!p&&!status.configured){
    $('sendScope').textContent='未找到旧版密钥。可以在上方选择模型厂商，或直接设置 OpenAI。仅使用本机导读时无需配置。';
    $('verifyProvider').hidden=true;
    $('applyProvider').dataset.pref='setupOpenAI';
    $('applyProvider').textContent='设置 OpenAI 解读密钥'
   }
   $('keyHelp').textContent=status.configured?(status.legacy?'留空沿用原 OpenAI 密钥，也可单独设置新密钥。':'留空继续使用已保存的密钥。'):'请填写该服务的 API 密钥。';
   $('clearProviderKey').disabled=!status.configured||status.legacy||!p
  }catch(e){
   if(id===generation&&host===form())$('providerStatus').textContent=profileId()==='custom'?'请核对地址与模型':'配置暂不可用'
  }
 }
 function provider(){
  const id=profileId(),v=RC.vendors[id],chosen=RC.read().saved[id]||v;
  const original=id==='original',custom=id==='custom';
  $('verifyProvider').hidden=false;
  $('applyProvider').dataset.pref='apply';
  $('applyProvider').textContent='保存并使用';
  $('providerKey').value='';
  $('providerAddress').textContent=custom?'适用于支持 Chat Completions 的服务。':v.base;
  $('providerBaseWrap').hidden=!custom;
  $('providerBase').value=custom?chosen.base:'';
  $('providerModel').value=chosen.model;
  $('providerModel').readOnly=original;
  $('providerPricing').hidden=$('providerKeyWrap').hidden=original;
  $('providerInput').value=chosen.input?String(chosen.input/1000):'';
  $('providerOutput').value=chosen.output?String(chosen.output/1000):'';
  $('sendScope').textContent=original?'沿用已有的 OpenAI 模型、密钥和计费设置。首次设置或更换密钥时，请在厂商中选择「OpenAI」。':
   id==='openai'?'发送论文 PDF 和书目信息。模型需支持 Responses、PDF 输入与结构化输出。':'只发送提取的全文文字、图注和书目信息。此模式不发送图像。模型需支持长文本和 JSON 输出。';
  feedback('providerFeedback','');
  estimate();keyStatus()
 }
 async function changeModel(action){
  const msg='providerFeedback',p=profile(action!=='apply'),host=form();
  const typed=p?$('providerKey').value.trim():'';
  const now=Daily.state(true);
  if(action==='apply'&&now.ai&&!Services.prompt.confirm(w,'确认深度解读服务',
    '后续深度解读将向 '+RC.target(p)+' 发送'+RC.material(p)+'，使用 '+RC.describes(p)+'。'+
    '本月已计入 '+money(now.used)+'，更换服务不会重置预算。继续吗？'))return;
  if(action==='clearKey'&&!Services.prompt.confirm(w,'移除本机密钥','仅移除此服务地址单独保存的解读密钥。确定移除吗？'))return;
  if(action==='verify'&&p?.vendor==='custom'&&!Services.prompt.confirm(w,'测试自定义接口','将向 '+RC.target(p)+' 发送密钥以查询模型。请确认该地址属于你信任的服务。'))return;
  working=true;
  $('prefModelCard').inert=true;
  feedback(msg,action==='verify'?'正在查询模型接口…':'正在保存…');
  try{
   if(action==='verify'){
    await RC.verify(p,typed);
    if(host===form())feedback(msg,'已在服务中找到所选模型。未提交论文，未更改当前配置。');
   }else{
    await RC.update(action==='clearKey'?'clear':'save',p,typed);
    if(host!==form())return;
    $('providerKey').value='';
    put($('prefBudget'),budget());keyStatus();
    if(p?.vendor==='openai')checkTranslation();
    feedback(msg,action==='clearKey'?'已移除单独保存的密钥。':'已保存。'+(now.ai?'下一篇解读将使用所选模型。':'若要启用解读，请在计划与预算中开启 API。'))
   }
  }finally{working=false;if(host===form())$('prefModelCard').inert=false}
 }


 function sourceCount(){
  $('sourceCount').textContent='已选 '+cfg.sources.length+' / '+Harvest.sources.length;
  $('prefSearch').dataset.changed='true'
 }
 function initSearch(id){
  cfg=Harvest.config();focusTopic=Daily.state(true).topic;
  put($('sourceChoices'),Harvest.sources.map(s=>`<label class="prefSource"><input type="checkbox" data-source="${E(s.id)}" ${cfg.sources.includes(s.id)?'checked':''}/><span><b>${E(s.name)}</b><small>${E(s.description)}</small></span></label>`).join(''));
  sourceCount();
  loadTopic(cfg.topics.find(t=>t.id===id)?.id||cfg.topics.find(t=>t.id===focusTopic)?.id||cfg.topics[0].id);
  feedback('searchFeedback','');
  $('prefSearch').dataset.changed='false'
 }
 const topic=()=>cfg.topics.find(t=>t.id===edited);
 function list(){
  let scroll=$('topicList').scrollTop;
  put($('topicList'),cfg.topics.map(t=>`<div class="prefTopic ${edited===t.id?'current':''}">
   <input type="checkbox" data-topiccheck="${E(t.id)}" aria-label="追踪 ${E(t.name)}" ${cfg.enabled.includes(t.id)?'checked':''}/>
   <button data-edit="${E(t.id)}" aria-pressed="${edited===t.id}">${E(t.name||'新主题')}</button></div>`).join(''));
  $('topicList').scrollTop=scroll;
  options()
 }
 function options(){
  const selected=focusTopic==='all'||cfg.enabled.includes(focusTopic);
  put($('topicPlan'),(selected?'':opt('','原订阅已停用，请选择范围',''))+opt('all','全部已启用主题',focusTopic)+cfg.topics.filter(t=>cfg.enabled.includes(t.id)).map(t=>opt(t.id,t.name||'新主题',focusTopic)).join(''));
  if(!selected)$('topicPlan').value='';
 }
 function loadTopic(id){
  edited=id;const row=topic(),preset=Harvest.presets.some(t=>t.id===id);
  $('topicTitle').value=row.name;
  $('topicTerms').value=Array.isArray(row.terms)?row.terms.join('\n'):row.terms;
  $('topicWeight').value=String(row.weight);
  $('topicPlant').checked=row.plant;
  $('topicKind').textContent=preset?'内置主题，可取消追踪':'自定义主题';
  $('removeTopic').hidden=preset;$('resetTopic').hidden=!preset;
  list()
 }
 function changed(){
  $('prefSearch').dataset.changed='true';feedback('searchFeedback','更改尚未保存。')
 }
 function edit(){
  const row=topic();
  row.name=$('topicTitle').value;row.terms=$('topicTerms').value;
  row.weight=Number($('topicWeight').value);row.plant=$('topicPlant').checked;
  const active=$('topicList').querySelector('[aria-pressed="true"]');
  active.textContent=row.name||'新主题';
  active.previousElementSibling.setAttribute('aria-label','追踪 '+(row.name||'新主题'));
  options();changed()
 }
 function switchCheck(group,id,checked){
  const set=new Set(cfg[group]);
  checked?set.add(id):set.delete(id);cfg[group]=[...set];
  if(group==='enabled')options();else sourceCount();
  changed()
 }
 async function saveSearch(){
  const next=Harvest.validate(cfg),prev=Harvest.config(),range=$('topicPlan').value;
  if(!range||range!=='all'&&!next.enabled.includes(range))throw Error('请明确选择新的每日选读范围。');
  const before=Daily.state(true);
  if(before.running||Daily.changing||JR.running)throw Error('正在检索或保存计划，请稍后再试。');
  working=true;
  const host=form();$('prefSearch').inert=true;
  try{
   Harvest.save(next);
   try{if(before.topic!==range)await Daily.configure({topic:range})}
   catch(e){Harvest.save(prev);throw e}
   onSearch(range);
   if(host!==form())return;
   initSearch(edited);
   feedback('searchFeedback','已保存 '+next.sources.length+' 个来源和 '+next.enabled.length+' 个启用主题，下次检索生效。')
  }finally{working=false;if(host===form())$('prefSearch').inert=false}
 }
 async function directories(){
  const host=form(),rows=await RC.locations();
  if(host!==form())return;
  paths=rows;
  put($('dataPaths'),rows.map((row,i)=>`<div class="prefPath"><div><b>${E(row.label)}</b><small>${E(row.help)}</small></div>
   <div><code>${E(row.path)}</code>${row.link?'<small>目录联接　'+E(row.link)+'</small>':''}</div>
   <div><button type="button" class="text" data-pathcopy="${i}">复制路径</button><button type="button" class="small" data-pathopen="${i}" ${row.exists?'':'disabled'}>${row.exists?'打开':'未找到'}</button></div></div>`).join(''))
 }
 function select(name){
  if(pane==='model'&&name!=='model'){
   $('providerKey').value='';
   confirmRemoval(false)
  }
  pane=name;
  for(const el of form().querySelectorAll('[data-pane]'))el.hidden=el.dataset.pane!==name;
  for(const el of form().querySelectorAll('[data-pagepref]'))el.setAttribute('aria-pressed',String(el.dataset.pagepref===name));
  if(name==='files'&&!paths.length)directories().catch(e=>notify(e.message));
  if(name==='model'){put($('prefBudget'),budget());checkTranslation()}
  $('scroll').scrollTop=0
 }
 async function clicked(buttonEl){
  if(working||buttonEl.disabled)return;
  const {pagepref,edit:id,pref,pathcopy,pathopen}=buttonEl.dataset;
  if(pagepref)return select(pagepref);
  if(id)return loadTopic(id);
  if(pathcopy!==undefined)return copy(paths[Number(pathcopy)]?.path||'');
  if(pathopen!==undefined){
   const dir=paths[Number(pathopen)];
   if(!dir?.exists)throw Error('目录不存在，请重新检查。');
   const f=Zotero.File.pathToFile(dir.path);
   if(!f.exists()||!f.isDirectory())throw Error('目录已移动，请重新检查。');
   f.launch();return
  }
  if(['apply','verify','clearKey'].includes(pref))return changeModel(pref);
  if(pref==='setupOpenAI'){
   $('providerVendor').value='openai';provider();$('providerKey').focus();return
  }
  if(pref==='forgetTranslation'||pref==='cancelTranslation')return confirmRemoval(pref==='forgetTranslation');
  if(pref==='saveTranslation'||pref==='clearTranslation')return changeTranslation(pref==='clearTranslation');
  if(pref==='plan')return plan();
  if(pref==='refreshPaths')return directories();
  if(pref==='allSources'){
   cfg.sources=Harvest.sources.map(s=>s.id);
   for(const cb of $('sourceChoices').querySelectorAll('input'))cb.checked=true;
   sourceCount();changed()
  }
  if(pref==='newTopic'){
   const key='U'+Date.now();
   cfg.topics.push({id:key,name:'',terms:[],plant:false,weight:10});cfg.enabled.push(key);
   loadTopic(key);$('topicList').scrollTop=$('topicList').scrollHeight;
   $('topicTitle').focus();changed()
  }
  if(pref==='resetTopic'){
   const preset=Harvest.presets.find(t=>t.id===edited);
   if(!preset)return;
   Object.assign(topic(),{...preset,terms:preset.terms.slice()});loadTopic(edited);changed()
  }
  if(pref==='removeTopic'){
   if(Harvest.presets.some(t=>t.id===edited))return;
   cfg.topics=cfg.topics.filter(t=>t.id!==edited);
   cfg.enabled=cfg.enabled.filter(id=>id!==edited);
   loadTopic(cfg.topics[0].id);
   changed();feedback('searchFeedback','保存后将删除该主题。已有文献和分类不受影响。')
  }
  if(pref==='saveSearch')return saveSearch();
  if(pref==='revertSearch')return initSearch(edited)
 }
 function mount(){
  const root=form();
  if(!root)return;
  root.addEventListener('click',ev=>{
   const el=ev.target.closest?.('button');
   if(!el||el.dataset.a)return;
   clicked(el).catch(e=>{
    if(root!==form())return;
    if(pane==='files')return notify(e.message,true);
    if(el.closest('#prefTranslationCard'))return feedback('translationFeedback',e.message||'翻译设置未保存。',true);
    feedback(pane==='model'?'providerFeedback':'searchFeedback',e.message||'保存未完成。',true)
   })
  });
  root.addEventListener('change',ev=>{
   const field=ev.target;
   if(field.id==='providerVendor')provider();
   if(field.id==='providerBase'||field.id==='providerModel')keyStatus();
   if(field.dataset.source)switchCheck('sources',field.dataset.source,field.checked);
   if(field.dataset.topiccheck)switchCheck('enabled',field.dataset.topiccheck,field.checked);
   if(field.id==='topicPlan'){focusTopic=field.value;changed()}
   if(['topicWeight','topicPlant'].includes(field.id))edit()
  });
  root.addEventListener('input',ev=>{
   if(['topicTitle','topicTerms'].includes(ev.target.id))edit();
   if(ev.target.id==='translationKey'){
    $('saveTranslationKey').disabled=!ev.target.value.trim();
    feedback('translationFeedback','')
   }
   if(ev.target.id.startsWith('provider')){
    feedback('providerFeedback','');
    if(ev.target.id==='providerBase'){
     ++generation;$('providerKey').value='';$('clearProviderKey').disabled=true;
     $('providerStatus').textContent='请核对地址';
    }
    if(ev.target.id==='providerModel'){
     const v=RC.vendors[profileId()];
     const defaults=v.model===ev.target.value?v:RC.read().saved[profileId()];
     for(const [k,id] of [['input','providerInput'],['output','providerOutput']]){
      $(id).value=defaults?.model===ev.target.value&&defaults[k]?String(defaults[k]/1000):''
     }
    }
    estimate()
   }
  });
  initSearch();provider();select(pane)
 }
 return {html,mount};
}
return {create}
})();
