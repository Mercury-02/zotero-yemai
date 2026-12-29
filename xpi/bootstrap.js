/* Zotero 10 native extension. */
var JRscope=this, JunAddon, JRhandle;
function install() {}
function uninstall() {}
function startup({id,rootURI,version}) {
  const manager=Components.classes['@mozilla.org/addons/addon-manager-startup;1'].getService(Components.interfaces.amIAddonManagerStartup);
  JRhandle=manager.registerChrome(Services.io.newURI(rootURI+'manifest.json'),[['content','junresearch',rootURI]]);
  for(const script of ['bundle.js','theme.js','writercsl.js','shiye.js','harvest.js','localruntime.js','radarquery.js','radargraph.js','radarlibrary.js','radarsources.js','radar.js','radarview.js','library.js','reviewconfig.js','daily.js','intake.js','sync.js','knowledge.js','organize.js','embed.js','leafactions.js','leafhome.js','navigation.js','papers.js','finder.js','preferences.js','panel.js','readertext.js','readtranslate.js','readerpane.js']){
    Services.scriptloader.loadSubScriptWithOptions(rootURI+script,{target:JRscope,ignoreCache:true});
  }
  JunAddon={
    id,version,root:rootURI,closed:false,window:null,menus:[],current:null,
    error(e){Zotero.logError(e);Services.prompt.alert(Zotero.getMainWindow(),'叶脉 · 科研工作台',String(e?.message||e))},
    // Keep Zotero's native tabs and session state intact. The workbench is a
    // sibling of the tab deck, below Zotero's own progress/error overlays.
    win:null,frame:null,visible:false,loading:null,observer:null,request:0,
    async open(tab='desk',query='',items=null){
      await Zotero.uiReadyPromise;
      if(this.closed)return;
      const win=Zotero.getMainWindow();
      if(!win||win.closed)throw Error('请先打开 Zotero 文库。');
      this.attach(win);
      const carry=this.visible&&tab==='protocols'&&this.current?.contextItems?.();
      const context={tab,query,items:items||carry||JR.librarySelection(win)};
      const request=++this.request;
      if(!this.frame?.isConnected||this.win!==win||this.window?.closed){
        this.unmount();
        this.mount(win);
      }
      this.show(true);
      const w=await this.loading;
      if(!w||this.closed||request!==this.request||w!==this.window)return w;
      // The gallery takes focus when ready. Focusing this intermediate frame
      // before the collection tree exists triggers an early native pane blur.
      if(this.visible&&tab!=='desk'&&typeof win.ZoteroPane?.collectionsView?.setHighlightedRows==='function')w.focus();
      await this.current.activate(context);
      return w;
    },
    mount(win){
      const doc=win.document,deck=doc.getElementById('tabs-deck'),row=deck?.parentElement;
      if(!row?.parentElement)throw Error('未找到 Zotero 主界面。');
      const frame=doc.createElementNS('http://www.w3.org/1999/xhtml','iframe');
      frame.id='jun-research-frame';
      frame.title='叶脉 · 科研工作台';
      frame.style.cssText='box-sizing:border-box;display:block;align-self:stretch;justify-self:stretch;min-width:0;min-height:0;width:100%;height:100%;border:0;background:#f5f6f2;';
      this.win=win;
      this.frame=frame;
      this.loading=new Promise((resolve,reject)=>{
        const finish=()=>{
          clearTimeout(timer);clearInterval(poll);
          frame.removeEventListener('load',ready,true);
          this.cancel=null;
        };
        const fail=e=>{finish();this.unmount();reject(e)};
        const ready=()=>{
          const w=frame.contentWindow;
          if(!w?.document?.getElementById('app'))return;
          finish();
          try{
            this.window=w;
            JunTheme.surface(win);
            this.current=JRPanel(w);
            resolve(w);
          }catch(e){fail(e)}
        };
        const timer=setTimeout(()=>fail(Error('工作台加载超时，请点标签栏的叶脉重试。')),12000);
        // Gecko may finish a chrome iframe before dispatching a load event to the outer XUL document.
        const poll=setInterval(ready,40);
        this.cancel=()=>{finish();resolve(null)};
        frame.addEventListener('load',ready,true);
      });
      frame.src='chrome://junresearch/content/panel.xhtml';
      row.after(frame);
      JunTheme.surface(win);
    },
    show(value){
      const frame=this.frame;
      if(!frame)return;
      this.visible=value;
      frame.style.display=value?'block':'none';
      const button=this.win.document.getElementById('jun-research-home');
      if(button){
        button.setAttribute('aria-pressed',String(value));
        JunTheme.tint(button,value);
        button.title=value?'返回叶脉主页，再点回到原标签页':'打开叶脉主页   Ctrl + Shift + J';
      }
    },
    hide(){
      if(!this.visible)return;
      this.current?.closeSearch?.();this.show(false);
      this.win?.focus();
    },
    library(){
      this.hide();
      const win=Zotero.getMainWindow();
      win?.Zotero_Tabs?.select('zotero-pane');
      win?.ZoteroPane?.itemsView?.focus?.();
    },
    unmount(){
      this.cancel?.();
      if(this.current)try{this.current.dispose()}catch(e){Zotero.logError(e)}
      this.frame?.remove();
      this.win=this.window=this.current=this.loading=this.frame=null;
      this.visible=false;
    },
    nativeTab(e){
      if(JunAddon.visible&&e.target.closest?.('.tab[data-id]'))JunAddon.hide();
    },
    launch(...args){this.open(...args).catch(e=>{if(!this.closed)this.error(e)})},
    async search(){
      if(this.closed)return;
      const native=!this.visible;
      if(!this.current)await this.open('desk');
      if(!this.current||this.closed)return;
      if(native)this.show(true);
      this.window.focus();
      this.current.search(native);
    },
    toggleHome(){
      if(this.visible&&this.current?.atHome?.())this.hide();
      else this.launch('desk');
    },
    attachTools(doc,button){
      // Use Zotero's native popupset for keyboard navigation, Esc and outside-click dismissal.
      const popup=doc.createXULElement('menupopup');
      popup.id='jun-research-tools-popup';
      button.setAttribute('aria-haspopup','menu');
      button.setAttribute('aria-controls',popup.id);
      button.setAttribute('aria-expanded','false');
      popup.addEventListener('popupshowing',()=>button.setAttribute('aria-expanded','true'));
      popup.addEventListener('popuphidden',()=>button.setAttribute('aria-expanded','false'));
      const entries=WorkNavigation.tools;
      for(const [tab,label] of entries){
        if(tab==='write'||tab==='settings')popup.appendChild(doc.createXULElement('menuseparator'));
        const item=doc.createXULElement('menuitem');
        item.id='jun-research-tool-'+tab;
        item.setAttribute('label',label);
        item.setAttribute('data-tab',tab);
        // Native selection produces command for both pointer and keyboard.
        item.addEventListener('command',()=>{
          if(popup.state==='open'||popup.state==='showing')popup.hidePopup();
          if(this.closed)return;
          if(tab==='library')this.library();
          else this.launch(tab);
        });
        popup.appendChild(item);
      }
      (doc.querySelector('popupset')||doc.documentElement).appendChild(popup);
      button.addEventListener('click',()=>{
        if(popup.state==='open'||popup.state==='showing')popup.hidePopup();
        else if(!this.closed&&popup.state!=='hiding')popup.openPopup(button,'after_start',0,0);
      });
    },
    attach(win){
      if(this.closed||!win?.document||win.closed)return;
      const doc=win.document,box=doc.getElementById('zotero-items-toolbar'),tabs=doc.getElementById('tab-bar-container');
      if(!box||!tabs||doc.getElementById('jun-research-button'))return;
      const button=(id,host,anchor,tools=false,search=false)=>{
        const b=doc.createElementNS('http://www.w3.org/1999/xhtml','button');
        b.id=id;b.type='button';
        b.title=tools?'打开科研工具菜单':'打开叶脉主页   Ctrl + Shift + J';
        b.style.cssText='-moz-window-dragging:no-drag;flex:0 0 auto;align-self:center;border:0;background:transparent;display:flex;align-items:center;gap:4px;color:var(--fill-primary,currentColor);border-radius:5px;padding:3px 6px;margin:0 3px;cursor:pointer;white-space:nowrap;font:500 12px "Microsoft YaHei UI",sans-serif;';
        const theme=id==='jun-research-theme';
        if(theme){
          JunTheme.attach(win,b);
        }else if(search){
          b.title='搜索个人库和解读正文   Ctrl + Shift + K';
          b.setAttribute('aria-keyshortcuts','Control+Shift+K');
          b.addEventListener('click',()=>this.search().catch(e=>this.error(e)));
        }else if(!tools){
          const img=doc.createElementNS('http://www.w3.org/1999/xhtml','img');
          img.src=rootURI+'leaf.svg';img.width=18;img.height=18;img.alt='';
          b.appendChild(img);
          b.addEventListener('click',()=>this.toggleHome());
        }
        if(!theme)b.appendChild(doc.createTextNode(search?'文献快查':tools?'科研工具 ▾':'叶脉'));
        b.addEventListener('mouseenter',()=>b.style.boxShadow='inset 0 0 0 1px #509b705e');
        b.addEventListener('mouseleave',()=>b.style.boxShadow='');
        host.insertBefore(b,anchor);
        return b;
      };
      button('jun-research-button',box,box.querySelector('spacer'));
      const home=button('jun-research-home',tabs.parentNode,tabs);
      home.setAttribute('aria-pressed','false');
      const hint=()=>home.title=this.visible&&this.current?.atHome?.()?'返回原标签页':'打开叶脉主页   Ctrl + Shift + J';
      home.addEventListener('mouseenter',hint);
      home.addEventListener('focus',hint);
      button('jun-research-search',tabs.parentNode,tabs,false,true);
      this.attachTools(doc,button('jun-research-tools',tabs.parentNode,tabs,true));
      button('jun-research-theme',tabs.parentNode,tabs);
      tabs.addEventListener('mousedown',this.nativeTab,true);
      tabs.addEventListener('click',this.nativeTab,true);
      win.addEventListener('keydown',this.hotkey,true);
      Zotero.uiReadyPromise.then(()=>win.setTimeout(()=>{
        if(!this.closed&&!win.closed&&Zotero.getMainWindow()===win&&!this.frame&&doc.getElementById('jun-research-home')){
          this.launch();
        }
      },0)).catch(e=>Zotero.logError(e));
    },
    hotkey(e){
      if(e.isComposing)return;
      if(e.ctrlKey&&e.shiftKey&&!e.altKey&&!e.metaKey&&e.code==='KeyK'){
        e.preventDefault();e.stopPropagation();JunAddon.search().catch(e=>JunAddon.error(e));
      }else if(e.ctrlKey&&e.shiftKey&&!e.altKey&&!e.metaKey&&e.code==='KeyJ'){
        e.preventDefault();e.stopPropagation();JunAddon.launch();
      }else if(JunAddon.visible&&(e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.code==='KeyW'){
        e.preventDefault();e.stopPropagation();JunAddon.hide();
      }
    },
    detach(win){
      if(this.win===win)this.unmount();
      const doc=win?.document,tabs=doc?.getElementById('tab-bar-container');
      doc?.getElementById('jun-research-button')?.remove();
      doc?.getElementById('jun-research-home')?.remove();
      const popup=doc?.getElementById('jun-research-tools-popup');
      if(popup?.state==='open'||popup?.state==='showing')popup.hidePopup();
      popup?.remove();
      doc?.getElementById('jun-research-tools')?.remove();
      doc?.getElementById('jun-research-search')?.remove();
      JunTheme.detach(win);
      doc?.getElementById('jun-research-theme')?.remove();
      tabs?.removeEventListener('mousedown',this.nativeTab,true);
      tabs?.removeEventListener('click',this.nativeTab,true);
      win?.removeEventListener('keydown',this.hotkey,true);
    },
    selection({reader,doc,params,append}){
      let q=params.annotation?.text?.trim();if(!q)return;
      const outer=doc.createElement('div');
      outer.style.cssText='display:flex;gap:4px;flex-wrap:wrap;justify-content:center;margin:5px 4px 2px';
      const actions=[['叶脉找图','fig'],['拾页写作','write']];
      if(reader.type==='pdf')actions.unshift(['对照翻译','translate']);
      for(let [t,tab] of actions){
        const el=doc.createElement('button');el.textContent=t;el.style.cssText='padding:4px 9px;border-radius:5px;color:#185840;background:#e8f2e9;cursor:pointer;font-size:12px;';
        JunTheme.tint(el,true);
        el.addEventListener('click',()=>{
          if(tab==='translate')ReaderPane.selection(reader,q,params.annotation?.position?.pageIndex);
          else JunAddon.launch(tab,tab==='fig'?q.slice(0,180):'',[Zotero.Items.get(reader.itemID)]);
        });
        outer.append(el);
      }
      append(outer);
    },
    register(){
      const m=(label,tab)=>({menuType:'menuitem',icon:rootURI+'leaf.svg',
        onShowing:(_,ctx)=>ctx.menuElem?.setAttribute('label',label),
        onCommand:()=>this.launch(tab)});
      const group=(label,menus)=>({menuType:'submenu',icon:rootURI+'leaf.svg',menus,
        onShowing:(_,ctx)=>ctx.menuElem?.setAttribute('label',label)});
      for(const [target,menus] of [
         ['main/menubar/tools',[m('叶脉 · 科研工作台','desk'),m('拾页写作','write')]],
         ['main/library/item',[group('叶脉 · 科研工作台',[
           m('查看关联图版与解读','selected'),m('拾页写作','write'),m('检索新文献','radar'),
           m('收录到 SOP 目录','protocols')
         ])]],
      ]){
        const k=Zotero.MenuManager.registerMenu({menuID:'jun-research-'+this.menus.length,pluginID:id,target,menus});
        if(k)this.menus.push(k);
      }
      this.observer=Zotero.Notifier.registerObserver({
        notify:(event,type)=>{
          if(this.visible&&type==='tab'&&event==='select')this.hide();
        }
      },['tab'],'junResearch');
      Zotero.Reader.registerEventListener('renderTextSelectionPopup',this.selection,id);
    }
  };
  Zotero.JunResearch=JunAddon;
  JR.init(rootURI);
  Zotero.uiReadyPromise.then(()=>{
    if(JunAddon.closed)return;
    for(const w of Zotero.getMainWindows())JunAddon.attach(w);
    JunAddon.register();
    try{ReaderPane.start(id)}catch(e){Zotero.logError(e)}
    try{ShiyeSync.start()}catch(e){Zotero.logError(e)}
    Organize.start().catch(e=>Zotero.logError(e)).finally(()=>{if(!JunAddon.closed)Daily.start()});
  }).catch(e=>Zotero.logError(e));
}
function onMainWindowLoad({window}){JunAddon?.attach(window)}
function onMainWindowUnload({window}){JunAddon?.detach(window)}
async function shutdown(data,reason){
  if(!JunAddon)return;
  JunAddon.closed=true;
  if(typeof ReaderPane!=='undefined')try{ReaderPane.stop()}catch(e){Zotero.logError(e)}
  if(typeof ShiyeSync!=='undefined')try{ShiyeSync.stop()}catch(e){Zotero.logError(e)}
  if(typeof Daily!=='undefined')Daily.stop();
  if(typeof JR!=='undefined')JR.stop();
  if(reason!==APP_SHUTDOWN){
    if(JunAddon.observer)Zotero.Notifier.unregisterObserver(JunAddon.observer);
    for(const w of Zotero.getMainWindows())JunAddon.detach(w);
    for(const k of JunAddon.menus)try{Zotero.MenuManager.unregisterMenu(k)}catch{}
    try{Zotero.Reader.unregisterEventListener('renderTextSelectionPopup',JunAddon.selection)}catch{}
    JRhandle?.destruct();JRhandle=null;
  }
  delete Zotero.JunResearch;
  if(typeof Shiye!=='undefined')await Promise.race([Shiye.shutdown(),new Promise(r=>setTimeout(r,2000))]);
}
