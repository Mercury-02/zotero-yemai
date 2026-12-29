/* One live copy of the original figure UI per Zotero window. The surrounding
 * chrome owns navigation and file dialogs, never the contents of the library. */
var LeafHome=(function(){
 'use strict';
 function create(w,notify,failed,related){
  const el=id=>w.document.getElementById(id),stage=el('leafStage'),host=el('embedHost');
  let session=null,disposed=false,routeNumber=0;
  function current(s){return !disposed&&s===session}
  function stop(){
   const s=session;session=null;
   if(!s)return;
   clearInterval(s.poll);clearTimeout(s.deadline);
   s.view?.dispose();host.replaceChildren()
  }
  function unavailable(s){
   if(!current(s))return;
   stop();stage.dataset.state='failed';
   if(!stage.hidden)failed()
  }
  function reveal(s){
   if(!current(s)||!s.view||s.count===undefined)return;
   clearTimeout(s.deadline);
   stage.dataset.count=String(s.count);stage.dataset.state='ready';
   el('leafWaiting').hidden=true;
   if(!stage.hidden&&!el('embedded').hidden)return;
   if(!stage.hidden&&JunAddon.visible)s.view.element.focus();
   dispatch(s)
  }
  function receive(s,url,b){
   if(!current(s)||b!==host.firstElementChild||!url.startsWith(s.page+'#jr=')||url.length>60000)return;
   let msg;
   try{msg=JSON.parse(decodeURIComponent(url.slice(s.page.length+4)))}catch{return}
   if(!msg||typeof msg.nonce!=='string'||!/^([a-z0-9]+)-([a-z0-9]+)$/.test(msg.nonce)||s.seen.has(msg.nonce))return;
   s.seen.add(msg.nonce);delete msg.nonce;
   if(msg.action==='failed'){unavailable(s);return}
   if(msg.action==='ready'){
    if(Number.isSafeInteger(msg.count)&&msg.count>=0){s.count=msg.count;reveal(s)}
    return
   }
   if(!s.view||s.count===undefined||stage.hidden||!JunAddon.visible||!el('embedded').hidden)return;
   LeafActions.run(w,s.base,msg,notify,related).catch(e=>{if(current(s))notify(e.message||'未完成这次操作。',true)})
  }
  async function dispatch(s){
   if(!current(s)||!s.view||s.count===undefined||s.busy||!s.hash)return;
   s.busy=true;
   try{
    while(current(s)&&s.hash){
     const hash=s.hash;s.hash='';
     await s.view.navigate(s.page+hash+'&nonce='+(++routeNumber))
    }
   }catch{unavailable(s)}finally{s.busy=false}
  }
  async function start(s){
   try{
    const source=await JR.connect();
    if(!current(s))return;
    s.base=source.url;s.page=s.base+'?zotero=1';
    s.deadline=setTimeout(()=>unavailable(s),35000);
    const view=await Embed.mount(w,host,s.page,{
     fixedPage:true,failed:()=>unavailable(s),location:(url,b)=>receive(s,url,b)
    });
    if(!current(s)){view.dispose();return}
    s.view=view;
    const check=()=>{
     if(!current(s))return;
     const b=view.element;
     if(!b.isConnected)return unavailable(s);
     const url=b.currentURI?.spec;
     if(url&&url!==s.last){s.last=url;receive(s,url,b)}
    };
    if(s.count!==undefined)reveal(s);
    s.poll=setInterval(check,1250);check()
   }catch{unavailable(s)}
  }
  function show(hash=''){
   if(disposed)return;
   el('app').classList.add('leafHome');stage.hidden=false;
   if(!/^#(?:q|figure|board)=[^&#]*$/.test(hash))hash='';
   if(session&&session.view&&!session.view.element.isConnected)stop();
   if(!session){
    host.replaceChildren();stage.dataset.state='loading';delete stage.dataset.count;
    el('leafWaiting').hidden=false;
    session={hash,seen:new Set()};start(session)
   }else{
    if(hash)session.hash=hash;
    if(session.view&&session.count!==undefined){session.view.element.focus();dispatch(session)}
   }
  }
  async function refresh(){
   const s=session;if(!s)return;
   try{
    await JR.refreshLeaf();
    if(!current(s))return;
    s.hash=(s.hash||'#')+(s.hash?'&':'')+'refresh='+Date.now();
    dispatch(s)
   }catch{if(current(s)&&!stage.hidden)notify('图库暂未更新，可用上方刷新按钮重试。')}
  }
  return {show,refresh,hide(){stage.hidden=true;el('app').classList.remove('leafHome')},
    dispose(){disposed=true;stop()}};
 }
 return {create};
})();
