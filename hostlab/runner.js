// Executed only by this smoke test's isolated profile.
const OPTIONS = __OPTIONS__;
function install() {}
function uninstall() {}
function shutdown() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function startup({rootURI}){
  const report={version:Zotero.version, profile:PathUtils.profileDir, stage:'loaded', issues:[]};
  const target=PathUtils.join(PathUtils.profileDir,'result.json');
  const record=async(stage,patch={})=>{
    Object.assign(report,patch,{stage});
    await IOUtils.writeUTF8(target,JSON.stringify(report,null,2));
  };
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const self=this;
  async function smoke(){
    await record('loadingUI');
    await Zotero.uiReadyPromise;
    const win=Zotero.getMainWindow(), doc=win.document;
    await record('mainWindow',{winURL:win.location.href,dataDir:Zotero.DataDirectory.dir,apptitle:doc.title,services:typeof Services,locales:Services.locale.appLocalesAsBCP47});
    if (PathUtils.profileDir != OPTIONS.profile || Zotero.DataDirectory.dir != OPTIONS.data) throw new Error('Profile isolation failed, aborting');
    if(OPTIONS.seed && !(await IOUtils.exists(PathUtils.join(PathUtils.profileDir,'seed.json')))) {
      Services.prefs.clearUserPref('extensions.autoDisableScopes');
      await record('seeded',{autoDisableScopes:Services.prefs.getIntPref('extensions.autoDisableScopes',-1)});
      return;
    }
    report.autoDisableScopes=Services.prefs.getIntPref('extensions.autoDisableScopes',-1);
    const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
    let targetPlugin=null;
    if(OPTIONS.plugin){
      if(!OPTIONS.preplaced){
        const infile=Zotero.File.pathToFile(OPTIONS.plugin);
        const inst=await AddonManager.getInstallForFile(infile);
        if(!inst)throw new Error('No install object for package');
        await record('installing',{candidate:{id:inst.addon?.id,version:inst.addon?.version,name:inst.addon?.name,state:inst.state}});
        await inst.install();
      }
      await sleep(1200);
      targetPlugin=await AddonManager.getAddonByID(OPTIONS.pluginID);
      if(!targetPlugin)throw new Error('No addon object after installation');
      const out={};for(const key of ['id','name','version','isActive','userDisabled','appDisabled','foreignInstall','isCompatible'])out[key]=targetPlugin[key];
      await record('installed',{addon:out});
      if(!targetPlugin.isActive)throw new Error('Installed addon inactive');
    }
    const since=Services.console.getMessageArray();
    report.issues=since.map(m=>String(m.message??m)).filter(m=>/error|warn|exception|not defined|failed/i.test(m) && /jun-research|runner@lab|bootstrap\.js|junresearch/i.test(m)).map(m=>m.slice(0,500)).slice(-12);
    for (const module of OPTIONS.modules) Services.scriptloader.loadSubScriptWithOptions(rootURI+module,{target:self,ignoreCache:true});
    if(OPTIONS.script){
      Services.scriptloader.loadSubScriptWithOptions(rootURI+'hooks.js',{target:self,ignoreCache:true});
      if(typeof self[OPTIONS.entry]!=='function')throw new Error('Test entry not found: '+OPTIONS.entry);
      await record('testing');
      let returned=await self[OPTIONS.entry]({win,doc,rootURI,plugin:targetPlugin,OPTIONS,sleep,record,report});
      report.returned=returned??'ok';
    }
    report.menus=Array.from(doc.querySelectorAll("menuitem, menu, toolbarbutton, button")).map(el=>[el.id,el.getAttribute('label'),el.getAttribute('data-l10n-id'), el.className?.toString()]).filter(a=>/jun|ye-?mai|shiye|leaf|vein|叶脉|拾页|科研|文献雷达|研究台/.test(a.join(' '))).slice(0,30);
    await record('success');
  }
  smoke().catch(async e=>{await record('error',{error:String(e),stack:String(e?.stack)});}).finally(()=>{setTimeout(()=>Services.startup.quit(Components.interfaces.nsIAppStartup.eAttemptQuit),250)});
}
