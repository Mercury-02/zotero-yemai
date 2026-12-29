// Run with hostlab/run.py <package> --preplaced --script tests/preferences.js --timeout 180.
// The packaged add-on, its actual chrome UI and the Windows DPAPI helper are used.
async function test({win,doc,plugin,OPTIONS,sleep,record,report}){
 const a=Zotero.JunResearch,local=PathUtils.join(PathUtils.parent(Services.dirsvc.get('TmpD',Components.interfaces.nsIFile).path),'local');
 const join=(...args)=>PathUtils.join(...args);
 const {profile,data}=OPTIONS,root=PathUtils.parent(profile),fixture=join(profile,'provider-fixture');
 const lab=()=>profile===PathUtils.profileDir&&data===Zotero.DataDirectory.dir&&
  /[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/i.test(profile)&&
  data===join(root,'data')&&local===join(root,'local')&&
  Services.prefs.getIntPref('network.proxy.type')===1&&
  ['http','ssl'].every(p=>Services.prefs.getStringPref('network.proxy.'+p)==='127.0.0.1'&&
    Services.prefs.getIntPref('network.proxy.'+p+'_port')===1);
 if(!lab()||!a||!plugin?.isActive||await IOUtils.exists(fixture))throw Error('Fresh offline hostlab and packed add-on required');
 const scope=Components.utils.getGlobalForObject(a.open);
 const {Daily,ReviewConfig,Harvest,LocalRuntime}=scope;
 if(!LocalRuntime||LocalRuntime.legacy()||LocalRuntime.root()!==profile||LocalRuntime.papers()!==join(profile,'Papers'))
  throw Error('Expected isolated local runtime');
 if(scope.JunAddon!==a||!Daily||!ReviewConfig||!Harvest||ReviewConfig.current()||
    Services.prefs.prefHasUserValue('extensions.junresearch.review.profile.v1'))throw Error('Expected fresh packaged settings');
 const secret='sk-hostlab-'+Services.uuid.generateUUID().toString().slice(1,-1);
 const translationSecret='sk-translation-'+Services.uuid.generateUUID().toString().slice(1,-1);
 const hasSecret=s=>s.includes(secret)||s.includes(translationSecret);
 const redact=s=>String(s).replace(/sk-[\w-]{8,}/gi,'[redacted]');
 const q=s=>a.window?.document.querySelector(s),all=s=>Array.from(a.window.document.querySelectorAll(s));
 const text=s=>q(s)?.textContent||'';
 const value=s=>q(s)?.value;
 const offline=()=>{const d=Daily.state(true);return !d.ai&&!d.enabled&&!d.intake&&!d.running&&!d.pending};
 report.tests=[];report.screenshots=[];report.layout={};
 async function check(name,fn,ms=15000){
  const end=Date.now()+ms;
  do{
   if(fn()){report.tests.push(name);await record('testing');return}
   await sleep(100);
  }while(Date.now()<end);
  const status=['#providerFeedback','#providerStatus','#translationFeedback','#translationStatus','#searchFeedback','#status'].map(text).filter(Boolean);
  throw Error(name+' / '+redact(status.join(' · ')).slice(0,300))
 }
 const field=s=>{
  const el=q(s);
  if(!el||el.disabled||el.closest('[inert],[hidden]')||!el.getClientRects().length)throw Error('Unavailable control '+s);
  return el;
 };
 const act=s=>field(s).click();
 const set=(s,v)=>{
  const el=field(s);el.value=v;
  for(const type of ['input','change'])el.dispatchEvent(new a.window.Event(type,{bubbles:true}));
 };
 const noEcho=()=>!hasSecret(a.window.document.documentElement.outerHTML)&&
  !all('input,textarea,select').some(el=>el.type!=='password'&&hasSecret(el.value));
 const visible=p=>q('[data-pagepref="'+p+'"][aria-pressed=true]')&&q('[data-pane="'+p+'"]:not([hidden])')&&
  all('#researchSettings [data-pane]:not([hidden])').length===1;
 async function pane(p){
  act('[data-pagepref="'+p+'"]');
  await check('settings tab '+p,()=>visible(p))
 }
 async function theme(name){
  const toggle=doc.getElementById('jun-research-theme');
  if(win.matchMedia('(prefers-color-scheme: dark)').matches!==(name==='dark'))toggle.click();
  await check(name+' theme',()=>toggle.dataset.theme===name&&a.window.document.documentElement.dataset.theme===name&&
   a.window.getComputedStyle(a.window.document.documentElement).colorScheme===name)
 }
 async function snap(name){
  await sleep(400);
  if(!lab()||!noEcho()||value('#providerKey')||value('#translationKey'))throw Error('Unsafe screenshot state');
  const w=a.window,canvas=w.document.createElementNS('http://www.w3.org/1999/xhtml','canvas');
  canvas.width=w.innerWidth;canvas.height=w.innerHeight;
  canvas.getContext('2d').drawWindow(w,0,0,canvas.width,canvas.height,'#fff');
  const file='preferences-'+name+'.png';
  await IOUtils.write(join(profile,file),Uint8Array.from(win.atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0)));
  report.screenshots.push(file);
  const nodes=all('#app, #scroll, #view, #researchSettings, #researchSettings [data-pane]:not([hidden]), #researchSettings article, .prefPath, .prefSaveBox');
  const overflow=nodes.filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2)
   .map(el=>[el.id||el.className||el.localName,el.clientWidth,el.scrollWidth]);
  report.layout[name]={width:w.innerWidth,height:w.innerHeight,overflow};
  if(overflow.length)throw Error(name+' horizontal overflow '+JSON.stringify(overflow));
  await record('testing')
 }
 try{
  await Daily.configure({ai:false,enabled:false,intake:false,weekly:false});
  await check('automatic processing and paid API off',offline);
  await check('home ready',()=>a.visible&&a.current?.atHome()&&q('#leafStage[data-state="ready"]'),65000);
  win.resizeTo(1460,968);await sleep(500);
  await a.open('settings');
  await check('settings opens on model',()=>q('#n-settings.on')&&visible('model')&&value('#providerVendor')==='original'&&
   text('#prefBudget').includes('本机导读')&&text('#providerStatus').includes('未配置密钥'),50000);
  await theme('light');
  await check('translation visible before API setup',()=>text('#translationStatus')==='未配置密钥'&&
   field('#translationKey').type==='password'&&!value('#translationKey')&&
   q('#saveTranslationKey').disabled&&q('#forgetTranslationKey').disabled&&
   q('#prefTranslationCard').getBoundingClientRect().top<a.window.innerHeight&&offline(),50000);
  await snap('translation-setup');
  act('#applyProvider');
  await check('first-run OpenAI shortcut only edits the form',()=>value('#providerVendor')==='openai'&&
   !value('#providerKey')&&!q('#providerKeyWrap').hidden&&!q('#verifyProvider').hidden&&
   q('#applyProvider').dataset.pref==='apply'&&!ReviewConfig.current()&&offline());
  set('#providerVendor','deepseek');
  const vendor=ReviewConfig.vendors.deepseek,reserve=vendor.input*400+vendor.output*20;
  await check('DeepSeek model and per-million rates populated',()=>vendor.model&&vendor.input>0&&vendor.output>0&&
   value('#providerModel')===vendor.model&&!q('#providerModel').readOnly&&
   Number(value('#providerInput'))===vendor.input/1000&&Number(value('#providerOutput'))===vendor.output/1000&&
   text('#providerAddress').includes(vendor.base)&&text('#reserveEstimate').includes('$'+reserve/1e6)&&
   text('#providerStatus').includes('未配置密钥')&&!q('#providerPricing').hidden&&!q('#providerKeyWrap').hidden,50000);
  if(!lab()||!offline()||field('#providerKey').type!=='password')throw Error('Unsafe key field');
  set('#providerKey',secret);
  if(!noEcho())throw Error('Unmasked credential');
  act('#verifyProvider');
  await check('connection test blocked by offline helper',()=>!q('#prefModelCard').inert&&
   text('#providerFeedback').includes('隔离测试不连接服务')&&q('#providerFeedback.prefError'),50000);
  if(!lab()||!offline()||!noEcho()||ReviewConfig.current()||await IOUtils.exists(fixture))throw Error('Verify changed settings');
  if(!value('#providerKey'))set('#providerKey',secret);
  act('#applyProvider');
  await check('saved credential read back in host',()=>!q('#prefModelCard').inert&&!value('#providerKey')&&
   text('#providerFeedback').includes('已保存')&&text('#providerStatus').includes('已配置密钥')&&
   text('#prefBudget').includes(vendor.model)&&!q('#clearProviderKey').disabled,60000);
  const current=ReviewConfig.current(),state=Daily.state(true);
  await check('saved profile reflected in daily settings without enabling billing',()=>current?.vendor==='deepseek'&&
   current.model===vendor.model&&current.input===vendor.input&&current.output===vendor.output&&
   current.reserve===reserve&&state.model===vendor.model&&state.reserve===reserve/1e6&&offline()&&noEcho());
  Services.prefs.savePrefFile(null);
  const prefs=await IOUtils.readUTF8(join(profile,'prefs.js'));
  const saved=Services.prefs.getStringPref('extensions.junresearch.review.profile.v1','');
  const files=await IOUtils.getChildren(fixture);
  if(files.length!==1||!files[0].endsWith('.dpapi'))throw Error('Missing isolated DPAPI file');
  const bytes=await IOUtils.read(files[0]);
  if(!saved.includes('deepseek')||!prefs.includes('extensions.junresearch.review.profile.v1')||
     saved.includes(secret)||prefs.includes(secret)||bytes.length<=secret.length||bytes.length>16384||
     String.fromCharCode(...bytes).includes(secret))throw Error('Unexpected credential storage');
  report.tests.push('isolated DPAPI blob, no plaintext key in prefs or DOM');
  await snap('model-day');
  if(!lab()||!offline()||text('#translationStatus')!=='未配置密钥')throw Error('A non-OpenAI key was used for translation');
  set('#translationKey',translationSecret);
  if(!noEcho()||value('#providerKey'))throw Error('Unmasked or shared credential');
  act('#saveTranslationKey');
  await check('dedicated translation key without billing or changing review model',()=>
   !q('#prefTranslationCard').inert&&!value('#translationKey')&&q('#saveTranslationKey').disabled&&
   text('#translationStatus')==='专用密钥'&&!q('#forgetTranslationKey').disabled&&
   ReviewConfig.current()?.vendor==='deepseek'&&offline()&&noEcho(),50000);
  const dedicatedFile=join(fixture,'translation.dpapi');
  const encoded=await IOUtils.read(dedicatedFile);
  Services.prefs.savePrefFile(null);
  if(encoded.length<=translationSecret.length||encoded.length>16384||hasSecret(String.fromCharCode(...encoded))||
     hasSecret(await IOUtils.readUTF8(join(profile,'prefs.js'))))throw Error('Translation key stored in plaintext');
  const translated=await ReviewConfig.translationStatus();
  if(!translated.dedicated||!translated.configured||translated.legacy)throw Error('Dedicated key not selected');
  report.tests.push('translation key encrypted separately in lab');
  await snap('translation-day');
  await theme('dark');await snap('model-night');

  await pane('search');
  const before=Harvest.config(true),previous=Daily.state(true).topic;
  const first=before.enabled[0],source=before.sources[0];
  await check('editable search settings loaded',()=>before.enabled.length>1&&before.sources.length>1&&
   all('[data-source]:checked').length===before.sources.length&&all('[data-topiccheck]:checked').length===before.enabled.length&&
   value('#topicPlan')===previous);
  act('[data-source="'+source+'"]');act('[data-topiccheck="'+first+'"]');
  act('#newTopic');
  const id=q('#topicList [data-edit][aria-pressed=true]')?.dataset.edit;
  if(!/^U\d+$/.test(id))throw Error('New topic was not selected');
  const title='作物耐旱性',terms=['drought tolerance','作物耐旱性','water deficit'];
  const edit='[data-edit="'+id+'"]',tracked='[data-topiccheck="'+id+'"]';
  const option=s=>q(s+' option[value="'+id+'"]');
  set('#topicTitle',title);set('#topicTerms',terms.join('\n'));set('#topicWeight','7');
  await check('new topic tracked without changing subscription',()=>q(tracked)?.checked&&text(edit)===title&&
   value('#topicPlan')===previous&&option('#topicPlan')?.textContent===title&&Daily.state(true).topic===previous&&
   !Harvest.config(true).topics.some(t=>t.id===id));
  set('#topicPlan',id);act('#saveSearch');
  await check('new topic, source selection and subscription saved',()=>{
   const cfg=Harvest.config(true),row=cfg.topics.find(t=>t.id===id);
   return !q('#prefSearch').inert&&text('#searchFeedback').includes('已保存')&&row?.name===title&&row.weight===7&&
    row.terms.join('|')===terms.join('|')&&cfg.enabled.includes(id)&&!cfg.enabled.includes(first)&&
    !cfg.sources.includes(source)&&cfg.sources.length===before.sources.length-1&&value('#topicPlan')===id&&Daily.state(true).topic===id
  },30000);
  q('#scroll').scrollTop=q('#scroll').scrollHeight;await snap('topic-night');
  await theme('light');q('#scroll').scrollTop=0;await snap('search-day');
  await a.open('radar');
  await check('radar uses enabled topics',()=>option('#rt')?.textContent===title&&!q('#rt option[value="'+first+'"]'),30000);
  await a.open('daily');
  await check('daily subscription uses new topic',()=>value('#sub')===id&&option('#sub')?.textContent===title&&
   !q('#sub option[value="'+first+'"]')&&!q('#ai').checked&&offline());
  act('#n-settings');
  await check('sidebar reopens saved model without disclosing key',()=>q('#n-settings.on')&&visible('model')&&
   value('#providerVendor')==='deepseek'&&!value('#providerKey')&&text('#providerStatus').includes('已配置密钥')&&noEcho(),50000);
  await check('reopen shows translation key source only',()=>text('#translationStatus')==='专用密钥'&&
   !value('#translationKey')&&!q('#forgetTranslationKey').disabled&&offline()&&noEcho(),50000);
  act('#forgetTranslationKey');act('#cancelTranslationKey');
  if(!q('#translationRemoval').hidden||!await IOUtils.exists(dedicatedFile))throw Error('Cancel removed key');
  act('#forgetTranslationKey');act('#clearTranslationKey');
  await check('removal preserves review configuration and never selects DeepSeek for translation',()=>
   !q('#prefTranslationCard').inert&&text('#translationStatus')==='未配置密钥'&&q('#forgetTranslationKey').disabled&&
   !value('#translationKey')&&ReviewConfig.current()?.vendor==='deepseek'&&offline()&&noEcho(),50000);
  const retained=await IOUtils.read(files[0]);
  if(await IOUtils.exists(dedicatedFile)||retained.length!==bytes.length||
     !retained.every((b,i)=>b===bytes[i])||(await ReviewConfig.translationStatus()).configured)
   throw Error('Unexpected provider change when removing translation key');
  report.tests.push('translation removal checks credential separation on disk');
  await pane('search');
  act(edit);
  if(!q(tracked)?.checked||value('#topicTitle')!==title||value('#topicPlan')!==id)throw Error('Topic did not persist');
  act('#removeTopic');
  await check('removed subscription requires explicit replacement',()=>!q(edit)&&!option('#topicPlan')&&value('#topicPlan')==='');
  act('#saveSearch');
  await check('implicit subscription change rejected',()=>q('#searchFeedback.prefError')&&text('#searchFeedback').includes('选读范围')&&
   Harvest.config(true).enabled.includes(id)&&Daily.state(true).topic===id);
  act('[data-topiccheck="'+first+'"]');act('[data-source="'+source+'"]');
  set('#topicPlan','all');act('#saveSearch');
  await check('delete saved with explicit all and original sources restored',()=>text('#searchFeedback').includes('已保存')&&
   !q('#prefSearch').inert&&!q(edit)&&value('#topicPlan')==='all'&&Daily.state(true).topic==='all'&&
   JSON.stringify(Harvest.config(true))===JSON.stringify(before),30000);
  await a.open('radar');
  await check('deleted topic gone from radar',()=>q('#rt')&&!option('#rt')&&q('#rt option[value="'+first+'"]'),30000);
  await a.open('daily');
  await check('deleted topic gone from daily plan',()=>value('#sub')==='all'&&!option('#sub')&&offline());
  await a.open('settings');
  await check('return to settings',()=>visible('model')&&q('#n-settings.on'));
  await pane('files');
  const expected=[data,join(data,'storage'),join(profile,'Papers'),join(local,'YeMai'),join(local,'Shiye'),join(profile,'Backups'),
   profile,join(local,'JunResearch','engines')];
  await check('eight isolated data locations including bundled runtime and path actions',()=>all('#dataPaths [data-pathcopy]').length===expected.length&&
   all('#dataPaths .prefPath').length===expected.length&&q('#syncSummary')&&expected.every((path,i)=>{
    const row=q('#dataPaths [data-pathcopy="'+i+'"]')?.closest('.prefPath');
    return row?.querySelector('code')?.textContent.toLowerCase()===path.toLowerCase()&&
     row.querySelector('[data-pathopen="'+i+'"]')&&row.clientWidth>0
   }),35000);
  await theme('dark');await snap('files-night');
  win.resizeTo(890,780);
  await check('narrow viewport',()=>a.window.innerWidth>0&&a.window.innerWidth<=1020);
  await snap('files-narrow');
  await pane('search');await snap('search-narrow');
  await pane('model');await theme('light');await snap('model-narrow');
  if(!offline()||!noEcho())throw Error('Unexpected final API or credential state');
 }finally{
  const logs=Services.console.getMessageArray().map(m=>String(m.message??m));
  report.errors=logs.filter(m=>/jun-research|junresearch|preferences\.js|reviewconfig\.js/i.test(m)&&
   /error|exception|not defined|failed/i.test(m)).map(m=>redact(m).slice(0,360)).slice(-10);
  report.secretInLog=logs.some(hasSecret);
  await record('testing');
 }
 if(report.secretInLog)throw Error('Synthetic credential appeared in console');
 return true
}
