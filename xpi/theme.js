/* Use Zotero's own appearance preference. Gecko propagates it to chrome,
   the native PDF reader and remote gallery / writing documents. */
var JunTheme=(()=>{
 'use strict';
 const ns='http://www.w3.org/2000/svg';
 const scheme='(prefers-color-scheme: dark)';
 const pref='browser.theme.toolbar-theme';
 const main=new Map();
 const dark=win=>win.matchMedia(scheme).matches;
 function tint(button,active){
  if(!button)return;
  const night=dark(button.ownerDocument.defaultView);
  button.style.background=active?(night?'#264c3e':'#d5ebdd'):'transparent';
  button.style.color=active?(night?'#c2f1d7':'#155641'):'var(--fill-primary,currentColor)';
 }
 function surface(win){
  if(!win||win.closed)return;
  const doc=win.document;
  const frame=doc.getElementById('jun-research-frame');
  if(frame){
   frame.style.background=dark(win)?'#151d1a':'#f5f6f2';
   const root=frame.contentDocument?.documentElement;
   if(root)root.dataset.theme=dark(win)?'dark':'light';
  }
  tint(doc.getElementById('jun-research-home'),JunAddon.win===win&&JunAddon.visible);
 }
 function bind(win,button,compact=false){
  const doc=button.ownerDocument,mq=win.matchMedia(scheme);
  function render(){
   if(win.closed)return;
   const night=mq.matches;
   const target=night?'白天':'黑夜';
   const label='切换到'+target+'主题';
   button.title=label;
   button.setAttribute('aria-label',label);
   button.dataset.theme=night?'dark':'light';
   const svg=doc.createElementNS(ns,'svg');
   for(const [key,value] of Object.entries({viewBox:'0 0 24 24',width:'16',height:'16',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(key,value);
   const path=doc.createElementNS(ns,'path');
   path.setAttribute('d',night?'M12 7a5 5 0 1 1 0 10 5 5 0 1 1 0-10M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5':'M20.6 13.4A8.8 8.8 0 0 1 10.6 3.3 8.9 8.9 0 1 0 20.6 13.4Z');
   svg.append(path);
   button.replaceChildren(svg);
   if(!compact){
    button.append(doc.createTextNode(target));
    surface(win);
   }
  }
  function toggle(){
   if(!JunAddon.closed)Services.prefs.setIntPref(pref,mq.matches?1:0);
  }
  button.addEventListener('click',toggle);
  mq.addEventListener('change',render);
  render();
  return ()=>{mq.removeEventListener('change',render);button.removeEventListener('click',toggle)}
 }
 function attach(win,button){
  detach(win);
  main.set(win,bind(win,button));
 }
 function detach(win){
  main.get(win)?.();main.delete(win);
 }
 return {attach,detach,bind,surface,tint,dark};
})();
