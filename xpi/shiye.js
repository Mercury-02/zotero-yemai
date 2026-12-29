/* 拾页 v1 local companion adapter, loaded in Zotero's bootstrap scope.
 * Calls only the local service found via the companion's session marker.
 * No APIs for loading, changing, or enumerating drafts are used here. */
var Shiye = (function () {
  'use strict';
  const cap = 192 * 1024 * 1024;
  const idleLimit = 60 * 60 * 1000;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const localFile = s => typeof s === 'string' && /^[A-Za-z]:[\\/]/.test(s) && !s.includes('\0');
  let settings = {}, owned = null, idle = null, queue = Promise.resolve();
  let stopping = false, abortBatch = false, importing = false;

  function configure(opts = {}) {
    settings = {exe: opts.exe || '', dataDir: opts.dataDir || ''};
    stopping = false;
  }

  function paths() {
    const dataDir = settings.dataDir || PathUtils.join(Services.env.get('LOCALAPPDATA'), 'Shiye');
    const exe = settings.exe;
    if (!localFile(dataDir) || (exe && !localFile(exe))) throw Error('拾页程序和资料库必须位于本机。');
    return {
      dataDir, exe, marker: PathUtils.join(dataDir, 'session.url.txt'),
      links: PathUtils.join(dataDir, 'zotero-links.v1.json')
    };
  }

  async function baseURL(marker) {
    try {
      const s = (await IOUtils.readUTF8(marker)).trim();
      const m = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(s);
      if (m && Number(m[1]) <= 65535) return s;
    } catch (_) {}
    return '';
  }

  // The API key is a fresh per-session token embedded by Shiye on its own home page.
  // Redirects, cookie sharing, query/body logging and automatic retries are disabled.
  async function request(url, method, options = {}) {
    try {
      return await Zotero.HTTP.request(method, url, {
        noCache:true, anon:true, followRedirects:false, successCodes:false,
        errorDelayMax:0, logBodyLength:0, timeout:20000,
        ...options
      });
    } catch (_) {
      throw Error('拾页本地连接中断。请确认拾页已启动后重试。');
    }
  }

  async function probe(marker) {
    const url = await baseURL(marker);
    if (!url) return null;
    try {
      const xhr = await request(url + '/', 'GET', {timeout:1800});
      const html = xhr.responseText || '';
      const token = /<meta name="session" content="([A-Za-z0-9_-]{42,48})">/.exec(html);
      if (xhr.status === 200 && token && html.includes('<title>拾页')) {
        const version=Number(/<meta name="zotero-sync" content="(\d+)">/.exec(html)?.[1]||1);
        return {url,token:token[1],version,word:html.includes('<meta name="zotero-word" content="1">')};
      }
    } catch (_) {}
    return null;
  }

  async function api(session, action, data = {}, filename = '', managed = false) {
    const headers = {
      'X-Shiye': session.token,
      'Content-Type':filename ? 'application/octet-stream' : 'application/json'
    };
    if (filename) headers['X-Name'] = encodeURIComponent(filename);
    if (managed) headers['X-Zotero-Sync'] = '1';
    const xhr = await request(session.url + '/api/' + action, 'POST', {
      headers, body: filename ? data : JSON.stringify(data),
      timeout: action === 'exit' ? 2800 : action==='import' ? 200000 : 90000
    });
    let payload;
    try { payload = JSON.parse(xhr.responseText); } catch (_) {}
    if (!payload || xhr.status !== 200) {
      throw Error(payload && payload.error || ('拾页本地请求失败（' + xhr.status + '）。'));
    }
    return payload;
  }

  // Only take a completed export from the service that owns this editor.
  // Neither page content nor a file path is passed through the navigation URL.
  async function wordFile(session,ticket) {
    const type='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if(!session?.word||stopping||!/^[0-9a-f]{32}$/.test(ticket)||
       session.url!==await baseURL(paths().marker))throw Error('拾页连接已变更，请重新打开写作页。');
    const endpoint=session.url+'/api/word-file';
    const xhr=await request(endpoint,'POST',{
      headers:{'X-Shiye':session.token,'Content-Type':'application/json'},
      body:JSON.stringify({ticket}),responseType:'arraybuffer'
    });
    if(xhr.status!==200||xhr.responseURL&&xhr.responseURL!==endpoint||
       xhr.getResponseHeader('Content-Type')!==type)throw Error('Word 文稿已失效，请重新导出。');
    const bytes=new Uint8Array(xhr.response);
    const directory=new (Zotero.getMainWindow().TextDecoder)('latin1').decode(bytes.subarray(-65557));
    if(bytes.length<100||bytes.length>16*1024*1024||bytes[0]!==80||bytes[1]!==75||
       !directory.includes('[Content_Types].xml')||!directory.includes('word/document.xml')||
       directory.includes('vbaProject.bin'))throw Error('Word 文件不完整，请重新导出。');
    return {bytes,name:decodeURIComponent(xhr.getResponseHeader('X-Shiye-Title')||'未命名草稿').slice(0,250)};
  }

  function ownedSession(session) {
    if (!owned || owned.url !== session.url || owned.token !== session.token) return false;
    try { return owned.proc.isRunning; } catch (_) { return false; }
  }

  async function release() {
    if (!owned) return;
    const old = owned;
    if (!ownedSession(old)) { owned = null; return; }
    try {
      if (await baseURL(old.marker) !== old.url) { owned = null; return; }
      const response=await api(old, 'exit',{background:true});
      if(response.inUse){owned=null;return}
      owned = null;
      for (let i = 0; i < 25 && (await baseURL(old.marker)) === old.url; i++) await sleep(100);
    } catch (_) {
      // Never kill the companion. An unfinished document may still be indexing.
    }
  }

  async function connect(show = false) {
    const cfg = paths();
    let session = await probe(cfg.marker);
    if (show && session && ownedSession(session)) {
      // Start the regular GUI version with Shiye's normal browser-aware watchdog.
      await release();
      session = await probe(cfg.marker);
    }
    if (session) {
      if (show) {
        Zotero.launchURL(session.url + '/');
        if (ownedSession(session)) owned = null;
      }
      return session;
    }
    if (!cfg.exe || !await IOUtils.exists(cfg.exe)) throw Error('拾页组件未就绪，请重新打开拾页写作或检查安装包。');
    const file = Zotero.File.pathToFile(cfg.exe);
    if (!file.isFile() || !/\.exe$/i.test(cfg.exe)) throw Error('拾页路径应指向本机可执行文件。');
    const args = settings.dataDir ? ['--data-dir',cfg.dataDir] : [];
    try {
      const folder=Services.dirsvc.get('XREExeF',Components.interfaces.nsIFile).parent.path;
      if(localFile(folder))args.push('--zotero-dir',folder);
    }catch{}
    if (!show) args.push('--no-browser');
    const proc = Components.classes['@mozilla.org/process/util;1'].createInstance(Components.interfaces.nsIProcess);
    proc.init(file);
    proc.runwAsync(args, args.length, {observe() {}});
    const end = Date.now() + 45000;
    let exited = 0;
    while (Date.now() < end) {
      await sleep(240);
      session = await probe(cfg.marker);
      if (session) {
        if (!show && proc.isRunning) owned = { ...session, proc, marker:cfg.marker };
        return session;
      }
      if (!proc.isRunning && ++exited > 4) break;
    }
    throw Error('拾页未能启动。请检查程序位置，或手动打开拾页后重试。');
  }

  function serial(fn) {
    clearTimeout(idle);
    const work = queue.then(async () => {
      clearTimeout(idle);
      if (stopping) throw Error('插件正在退出。');
      try { return await fn(); }
      finally {
        if (owned && !stopping) {
          idle = setTimeout(() => {
            queue = queue.then(() => release()).catch(() => {});
          }, 120000);
        }
      }
    });
    queue = work.catch(() => {});
    return work;
  }

  async function readLinks() {
    const file = paths().links;
    if (!await IOUtils.exists(file)) return Object.create(null);
    try {
      const data = JSON.parse(await IOUtils.readUTF8(file));
      if (!data || Array.isArray(data) || typeof data !== 'object') throw Error();
      return Object.assign(Object.create(null), data);
    } catch (_) {
      throw Error('拾页的 Zotero 来源映射无法读取，请检查 zotero-links.v1.json。');
    }
  }

  async function writeLinks(links) {
    const dest = paths().links;
    const content = JSON.stringify(links);
    try {
      await IOUtils.writeUTF8(dest, content, {tmpPath:dest + '.new'});
    } catch (_) {
      // Some Windows folders reject a same-directory rename (WinError 17).
      await IOUtils.writeUTF8(dest, content);
      if (await IOUtils.readUTF8(dest) !== content) throw Error('拾页与 Zotero 的关联记录未完整写入。');
      try { await IOUtils.remove(dest + '.new', {ignoreAbsent:true}); } catch (_) {}
    }
  }

  function prettyFilename(entry) {
    const file = PathUtils.filename(entry.path);
    let base = String(entry.title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!base) return file;
    const suffix = /\.[A-Za-z0-9]+$/.exec(file)?.[0].toLowerCase() || '.pdf';
    base = base.replace(/\.(pdf|docx|pptx|md|txt)$/i, '');
    return Array.from(base).slice(0, 206).join('') + suffix;
  }

  function linkOf(entry, docId) {
    return {
      docId: Number(docId) || 0,
      key:String(entry.key || entry.attachmentKey || ''),
      itemKey:String(entry.itemKey || ''),
      libraryID:Number(entry.libraryID) || 0
    };
  }

  async function importFiles(files, onProgress) {
    if (!Array.isArray(files) || !files.length) throw Error('请选择已有本地 PDF 的文献。');
    if (importing) throw Error('上一批资料尚未处理完，请稍后重试。');
    importing = true;
    abortBatch = false;
    try {
      return await serial(async () => {
        const session = await connect();
        const links = await readLinks();
        const result = {added:0,duplicate:0,failed:0,results:[],cancelled:false};
        const report = data => { try { if (onProgress) onProgress(data); } catch (_) {} };
        for (const [n, candidate] of files.entries()) {
          if (abortBatch || stopping) { result.cancelled = true; break; }
          const entry = typeof candidate === 'string' ? {path:candidate} : candidate;
          let name = String(entry?.title || entry?.path || '文献');
          let saved = null;
          try {
            if (!localFile(entry.path) || !/\.(?:pdf|docx|pptx|md|txt)$/i.test(entry.path)) {
              throw Error('仅支持本地 PDF、DOCX、PPTX、Markdown 和 TXT。');
            }
            name = prettyFilename(entry);
            const info = {index:n + 1,total:files.length,name};
            report({...info,current:0,parts:0});
            const stat = await IOUtils.stat(entry.path);
            if (stat.size > cap) throw Error('单个文件超过拾页的 192 MB 限制。');
            if(session.version<2)throw Error('旧版拾页仍在运行，保存并退出后再导入。');
            if (stat.type !== 'regular' || !stat.size) throw Error('附件为空或不可读取。');
            const bytes = await IOUtils.read(entry.path, {maxBytes:cap+1});
            if (bytes.length !== stat.size) throw Error('附件已改变，稍后请重新选择。');
            const {job} = await api(session,'import',bytes,name);
            let complete = false, previous=-1, deadline=Date.now()+idleLimit;
            for (let step=0; Date.now()<deadline; step++) {
              await sleep(step < 3 ? 200 : 500);
              const status = await api(session,'progress',{job});
              if (!status.done) {
                if(status.current!==previous){previous=status.current;deadline=Date.now()+idleLimit}
                report({...info,current:status.current || 0,parts:status.total || 0});
                continue;
              }
              const same = /^相同内容已导入为「(.+)」。$/.exec(status.error || '');
              if (status.error && !same) throw Error(status.error);
              const doc = status.document;
              const actual = same ? same[1] : doc.name;
              const type = same ? 'duplicate' : 'added';
              saved = {name:actual,status:type,docId:doc?.id || links[actual]?.docId || 0,count:doc?.count || 0};
              if (entry.key || entry.attachmentKey || entry.itemKey) {
                links[actual] = linkOf(entry, saved.docId);
                await writeLinks(links);
              }
              result[type]++;
              result.results.push(saved);
              report({...info,current:saved.count,parts:saved.count,status:type});
              complete = true;
              break;
            }
            if (!complete) throw Error('拾页索引耗时过长，请到拾页核对进度。');
          } catch (err) {
            const reason = saved ? '资料已收录，但 Zotero 来源映射未写入。' :
              (err?.name === 'NotFoundError' ? '未找到本地附件，请先下载。' : (err.message || '附件读取失败。'));
            result.failed++;
            result.results.push({name,status:'failed',error:reason});
          }
        }
        return result;
      });
    } finally {
      importing = false;
    }
  }

  // Sync does not use state/new/save. Working on a paper should never replace an
  // editor's active draft. The long-running job is polled outside the queue so
  // requests for existing evidence can proceed while the next file is indexed.
  async function catalog() {
    return serial(async () => {
      const session=await connect();
      // A previous installation may own an open writer or an active import.
      // Never send exit to an unfamiliar instance. GET alone won't reset the
      // old helper's idle watchdog, so an unused writer can expire normally.
      if(session.version<2)throw Error('旧版拾页仍在运行。空闲退出后将自动重试，若正在写作请保存后退出拾页。');
      let response;
      try { response=await api(session,'catalog'); }
      catch(e){
        if(/未知操作/.test(e.message))throw Error('请保存并退出已打开的旧版拾页，再点重新同步。');
        throw e;
      }
      if(!Array.isArray(response.docs)) throw Error('拾页目录异常，未修改任何来源。');
      if(response.importing)throw Error('上一份资料正在处理，完成后将自动继续同步。');
      return response.docs;
    });
  }
  async function associate(entries){
    if(!entries.length)return {changed:0};
    return serial(async()=>api(await connect(),'associate',{entries}));
  }
  async function syncFile(entry,progress,paused){
    if(!localFile(entry.path)||!/\.pdf$/i.test(entry.path))throw Error('只收录本机 PDF。');
    const {session,job}=await serial(async()=>{
      const session=await connect();
      if(paused())throw Error('已暂停同步。');
      if(session.version<2)throw Error('旧版拾页仍在运行，稍后将自动重试。');
      const bytes=await IOUtils.read(entry.path,{maxBytes:cap+1});
      if(!bytes.length||bytes.length>cap)throw Error('文件为空或超过 192 MB。');
      const data=await api(session,'import',bytes,prettyFilename(entry),true);
      return {session,job:data.job};
    });
    let shown=-1;
    let deadline=Date.now()+idleLimit;
    while(Date.now()<deadline){
      if(stopping||paused())throw Error('已暂停同步。');
      await sleep(shown<0?80:220);
      const item=await api(session,'progress',{job});
      if(item.done){
        if(item.error)throw Error(item.error);
        if(!item.document?.fp)throw Error('请退出旧版拾页后重试。');
        return item.document;
      }
      if(item.current!==shown){
        deadline=Date.now()+idleLimit;
        shown=item.current||0;
        progress(item.current||0,item.total||0);
      }
    }
    throw Error('这份资料索引耗时过长，请稍后重试。');
  }

  async function search(query, limit = 12, manual = true) {
    const q = String(query || '').trim().slice(0,1100);
    if (!q) return [];
    return serial(async () => {
      const session = await connect();
      const rows = await api(session,'search',{query:q,manual:!!manual,demo:false});
      let links = Object.create(null);
      try { links = await readLinks(); } catch (_) {}
      return rows.slice(0,Math.min(20,Math.max(1,Number(limit) || 12))).map(row => {
        const entry = links[row.name];
        const matched = entry && (!entry.docId || entry.docId === row.docId);
        const ref = row.source || (matched ? entry : {});
        const pg = /第\s*(\d+)\s*页/.exec(row.location || '');
        const page=pg?+pg[1]:0;
        let source=ref;
        if(row.source){
          // Never point a citation at a trashed item or at the wrong profile.
          const a=Zotero.Items.getByLibraryAndKey(ref.libraryID,ref.key);
          const parent=Zotero.Items.getByLibraryAndKey(ref.libraryID,ref.itemKey);
          if(!a||a.deleted||!parent||parent.deleted||!a.isPDFAttachment()||
             (a.parentItemID||a.id)!==parent.id)source={};
        }
        return {...row, page, title:source.title||row.name, authors:source.authors||'',
          date:source.date||'',journal:source.journal||'',doi:source.doi||'',
          sourceURL:page&&source.key&&source.libraryID===Zotero.Libraries.userLibraryID?
            'zotero://open-pdf/library/items/'+source.key+'?page='+page:'',
          libraryID:Number(source.libraryID) || 0, key:String(source.key || ''), itemKey:String(source.itemKey || '')};
      });
    });
  }

  function shutdown() {
    stopping = true;
    abortBatch = true;
    clearTimeout(idle);
    return queue.then(() => release());
  }

  async function refreshStyles(){
    if(!stopping&&typeof WriterCSL!=='undefined'){
      try{await WriterCSL.refresh(paths().dataDir)}
      catch(e){Zotero.logError(e)}
    }
  }

  return {
    refreshStyles, configure, importFiles, search, shutdown, catalog, associate, syncFile, wordFile,
    hasIndex:()=>IOUtils.exists(PathUtils.join(paths().dataDir,'library.sqlite3')),
    open: (host=null) => serial(async () => {
      await refreshStyles();
      if(host){
        if(typeof JunAddon==='undefined'||host!==JunAddon.current||!host.embedded)throw Error('请先返回叶脉。');
        const session=await connect();
        if(stopping||host!==JunAddon.current)return false;
        if(ownedSession(session))owned=null;
        await host.embedded('writer',session.url+'/',session);
        return true;
      }
      if(typeof JunAddon!=='undefined'&&JunAddon?.current?.embedded){
        const session=await connect();
        if(ownedSession(session))owned=null;
        await JunAddon.current.embedded('writer',session.url+'/',session);
      }else await connect(true);
      return true;
    }),
    cancel: () => { abortBatch = true; },
    get busy() { return importing; }
  };
})();
