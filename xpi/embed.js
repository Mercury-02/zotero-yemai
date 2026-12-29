/* Loopback apps run in a separate Gecko content process, outside the chrome document. */
var Embed=(function(){
  'use strict';
  const Ci=Components.interfaces,Progress=Ci.nsIWebProgressListener;
  // Gecko nsSandboxFlags.h. Block auxiliary/top-level windows, custom protocols
  // and downloads. Keep the app's normal origin so its APIs and storage work.
  const restrictions=0x1|0x2|0x4|0x10000|0x20000|0x40000;
  const unavailable='内嵌页面加载失败，请检查本地组件是否运行。';
  function localURI(url,origin){
    if(typeof url==='string'&&/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}(?:[/?#]|$)/.test(url)
      && !/[\s\\\u0000-\u001f]/.test(url)){
      const uri=Services.io.newURI(url);
      if(uri.scheme==='http'&&uri.host==='127.0.0.1'&&uri.port>=1024&&uri.port<=65535
        &&!uri.userPass&&(!origin||uri.prePath===origin))return uri;
    }
    throw Error('只允许在此处打开当前本机组件的页面。');
  }
  async function mount(w,container,url,options={}){
    const origin=localURI(url).prePath,doc=w.document;
    if(!container?.isConnected||container.ownerDocument!==doc)throw Error('内嵌区域已关闭。');
    const b=doc.createXULElement('browser');
    b.setAttribute('type','content');
    b.setAttribute('remote','true');
    b.setAttribute('disableglobalhistory','true');
    b.setAttribute('aria-label','本地研究工具');
    b.style.cssText='display:block;flex:1 1 auto;width:100%;height:100%;min-width:0;min-height:0;border:0;background:white;';
    let progress,pending,observer,disposed=false;
    function settle(error){
      const op=pending;
      if(!op)return;
      pending=null;
      clearTimeout(op.timer);
      if(error)op.reject(error);else op.resolve();
    }
    function dispose(){
      if(disposed)return;
      disposed=true;
      settle(Error('内嵌区域已关闭。'));
      observer?.disconnect();
      w.removeEventListener('unload',dispose);
      try{progress?.removeProgressListener(listener)}catch{}
      try{b.stop()}catch{}
      b.remove();
    }
    function fail(message=unavailable){
      const isLoading=!!pending;
      settle(Error(message));
      dispose();
      if(!isLoading)options.failed?.(message);
      if(!isLoading&&container.isConnected&&!container.childElementCount)container.textContent=message;
    }
    function checkDocument(){
      const principal=b.contentPrincipal;
      if(!b.isRemoteBrowser||!principal||principal.isSystemPrincipal||principal.originNoSuffix!==origin){
        fail('本机应用的页面来源发生变化，已停止显示。');
        return false;
      }
      return true;
    }
    async function complete(op){
      // The parent process only receives nsIRequest. Read the status via Zotero's
      // PageData actor, without making a second request for the document.
      try{
        const actor=b.browsingContext.currentWindowGlobal.getActor('PageData');
        const info=await actor.sendQuery('channelInfo');
        if(pending!==op)return;
        if(info&&(info.responseStatus<200||info.responseStatus>=400)){
          fail('本机页面无法访问（HTTP '+info.responseStatus+'）。');return;
        }
      }catch{ /* An in-app navigation can replace the document while it is being checked. */ }
      if(pending===op&&checkDocument())settle();
    }
    const listener={
      QueryInterface:ChromeUtils.generateQI(['nsIWebProgressListener','nsISupportsWeakReference']),
      onLocationChange(p,request,location,flags){
        if(disposed||!p.isTopLevel||location.spec==='about:blank')return;
        if((flags&Progress.LOCATION_CHANGE_ERROR_PAGE)||location.prePath!==origin){fail();return}
        if(options.fixedPage&&location.spec.split('#')[0]!==url.split('#')[0]){fail();return}
        if(!checkDocument())return;
        try{options.location?.(location.spec,b)}catch(e){Zotero.logError(e)}
        if(!pending)return;
        pending.arrived=true;
        if(flags&Progress.LOCATION_CHANGE_SAME_DOCUMENT)settle();
      },
      onStateChange(p,request,flags,status){
        if(disposed||!p.isTopLevel||!(flags&Progress.STATE_STOP)||!(flags&Progress.STATE_IS_WINDOW))return;
        if(!pending?.arrived)return;
        if(!Components.isSuccessCode(status)){fail();return}
        if(checkDocument())complete(pending).catch(()=>{if(!disposed)fail()});
      }
    };
    async function navigate(next){
      const uri=localURI(next,origin);
      if(disposed||!b.isConnected)throw Error('内嵌区域已关闭。');
      if(!pending&&b.currentURI?.spec===uri.spec&&checkDocument())return;
      settle(Error('内嵌页面已切换。'));
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>fail('内嵌页面加载超时，请稍后重试。'),18000);
        pending={resolve,reject,timer,arrived:false};
        try{
          const same=options.fixedPage&&uri.spec.split('#')[0]===url.split('#')[0]&&b.currentURI?.spec.split('#')[0]===url.split('#')[0];
          b.loadURI(uri,{triggeringPrincipal:same&&b.contentPrincipal?.originNoSuffix===origin?
            b.contentPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});
        }catch{fail()}
      });
    }
    try{
      container.appendChild(b);
      if(!b.isRemoteBrowser||!b.browsingContext||!b.webProgress)throw Error('Zotero 未能创建隔离的网页视图。');
      b.browsingContext.sandboxFlags|=restrictions;
      if((b.browsingContext.sandboxFlags&restrictions)!==restrictions)throw Error('网页隔离设置不可用。');
      progress=b.webProgress;
      progress.addProgressListener(listener,Ci.nsIWebProgress.NOTIFY_STATE_ALL|Ci.nsIWebProgress.NOTIFY_LOCATION);
      w.addEventListener('unload',dispose,{once:true});
      observer=new w.MutationObserver(()=>{if(!b.isConnected)dispose()});
      observer.observe(doc.documentElement,{subtree:true,childList:true});
      await navigate(url);
      return {element:b,dispose,navigate};
    }catch(e){dispose();throw e}
  }
  return {mount};
})();