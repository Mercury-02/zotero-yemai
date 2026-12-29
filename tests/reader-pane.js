async function test({OPTIONS,win,doc,report,record,sleep}){
 if(OPTIONS.profile!==PathUtils.profileDir||OPTIONS.data!==Zotero.DataDirectory.dir||
  !/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/.test(OPTIONS.profile))throw Error('Lab only');
 await Zotero.Libraries.get(Zotero.Libraries.userLibraryID).waitForDataLoad('item');
 const pdf=PathUtils.join(OPTIONS.profile,'reader-text-test.pdf');
 const line=(x,y,s)=>'BT /F1 11 Tf '+x+' '+y+' Td ('+s+') Tj ET\n';
 const first=line(50,730,'Introduction')+
  line(50,690,'Left side sample. This is the beginning of a')+
  line(321,690,'Right side sample. In the second column,')+
  line(50,675,'carefully formatted paragraph split into sev-')+
  line(321,675,'there is a note about printing and reading.')+
  line(50,660,'eral lines of text.')+
  line(321,630,'Right end.')+line(50,630,'Left end.');
 const second=line(40,705,'Results')+line(40,670,'A local test for the next page.')+line(40,630,'Expression of H2B-')+line(40,615,'YFP signals.');
 const page=id=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 780] /Resources << /Font << /F1 9 0 R >> >> /Contents '+id+' 0 R >>';
 const stream=s=>'<< /Length '+s.length+' >>\nstream\n'+s+'endstream';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>',
  page(4),stream(first),page(6),stream(second),page(8),stream(''), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let content='%PDF-1.4\n',offsets='xref\n0 10\n0000000000 65535 f \n';
 for(let i=0;i<objects.length;i++){
  offsets+=String(content.length).padStart(10,'0')+' 00000 n \n';
  content+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';
 }
 await IOUtils.writeUTF8(pdf,content+offsets+'trailer\n<< /Root 1 0 R /Size 10 >>\nstartxref\n'+content.length+'\n%%EOF\n');
 const addon=Zotero.JunResearch;
 if(!addon||Services.prefs.getIntPref('network.proxy.type')!==1||
    Services.prefs.getIntPref('network.proxy.ssl_port')!==1||
    Services.prefs.getIntPref('network.proxy.http_port')!==1)throw Error('Run offline hostlab with the packed add-on');
 win.resizeTo(1480,960);
 addon.hide();
 report.tests=[];
 let reader;
 const child=sel=>reader?._iframe?.parentElement?.querySelector(sel);
 const frame=()=>child('iframe.jr-reader-pane');
 const translation=()=>child('iframe.jr-reader-translation');
 const leftBar=()=>child('.jr-reader-left-split'),rightBar=()=>child('.jr-reader-right-split');
 const q=sel=>frame()?.contentDocument?.querySelector(sel)??translation()?.contentDocument?.querySelector(sel);
 const shown=el=>!!(el?.getBoundingClientRect().width&&el.getBoundingClientRect().height)&&
   el.ownerDocument.defaultView.getComputedStyle(el).visibility!=='hidden';
 const currentPage=()=>reader._internalReader._primaryView._iframeWindow.PDFViewerApplication.pdfViewer.currentPageNumber;
 const text=sel=>q(sel)?.textContent.trim()||'';
 const status=()=>text('#status');
 async function check(name,fn){
  for(let i=0;i<80;i++){
   if(fn()){report.tests.push(name);await record('testing');return}
   await sleep(100);
  }
  report.lastPane=frame()?.contentDocument?.body?.innerText?.slice(0,800);
  report.lastTranslation=translation()?.contentDocument?.body?.innerText?.slice(0,400);
  report.lastGeometry=[translation(),leftBar(),reader?._iframe,rightBar(),frame()].map(el=>{
   const r=el?.getBoundingClientRect();return r&&[r.x,r.y,r.width,r.height];
  });
  throw Error(name+' '+status());
 }
 async function click(sel){
  await check(sel+' available',()=>shown(q(sel))&&!q(sel).disabled);
  q(sel).click();
 }
 async function snap(name){
  await sleep(280);
  const canvas=doc.createElementNS('http://www.w3.org/1999/xhtml','canvas');
  canvas.width=win.innerWidth;canvas.height=win.innerHeight;
  canvas.getContext('2d').drawWindow(win,0,0,canvas.width,canvas.height,'#fff');
  await IOUtils.write(PathUtils.join(OPTIONS.profile,name+'.png'),
    Uint8Array.from(win.atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0)));
 }
 async function create(title){
  const paper=new Zotero.Item('journalArticle');
  paper.libraryID=Zotero.Libraries.userLibraryID;
  paper.setField('title',title);
  await paper.saveTx();
  const file=await Zotero.Attachments.importFromFile({file:pdf,parentItemID:paper.id});
  return {paper,file};
 }
 async function open(file){
  reader=await Zotero.Reader.open(file.id);
  addon.hide();
  await reader._initPromise;
  await reader._internalReader._primaryView.initializedPromise;
  await check('visible reader pane '+file.key,()=>!addon.visible&&win.Zotero_Tabs.selectedID===reader.tabID&&
    shown(reader._iframe)&&shown(frame())&&q('#article'));
  return reader;
 }
 const {paper,file}=await create('双栏排版与图文对照示例');
 const note=new Zotero.Item('note');
 note.libraryID=paper.libraryID;
 note.parentID=paper.id;
 async function update(body){
  note.setNote('<h2>文献解读 · 双栏排版与图文对照示例</h2><p>叶脉解读 daily-'+paper.key+'</p>'+
    '<h3>核心发现</h3><p>'+body+'</p><h3>Figure 1</h3><p><a href="zotero://open-pdf/library/items/'+
    file.key+'?page=2">PDF 第 2 页</a></p>'+
    '<h3>a</h3><p>- 为什么做　确认图例位置</p><p>- 怎么做　比较行宽</p><p>结果解读：两栏配对正确</p><p>结论　可切换布局</p><p>结论尚未公布</p>');
  await note.saveTx();
 }
 const initial='第二页保留了跨行的标记名称。',edited='跨行标记 H2B-YFP 的连字符应保留。';
 await update(initial);
 // Supply exact page-two translations. Never activate a billable action.
 const pairs=[
  ['Results','结果'],
  ['A local test for the next page.','下一页的本地测试。'],
  ['Expression of H2B-YFP signals.','H2B-YFP 信号的表达。']
 ];
 const rows={};
 for(const [source,target] of pairs){
  const digest=await win.crypto.subtle.digest('SHA-256',new win.TextEncoder().encode(source.trim()));
  rows[Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')]=target;
 }
 const directory=PathUtils.join(OPTIONS.profile,'jun-reader-translations');
 await IOUtils.makeDirectory(directory,{ignoreExisting:true});
 const cache=PathUtils.join(directory,'zh-v1-'+file.libraryID+'-'+file.key+'.json');
 const seeded=JSON.stringify({version:1,rows});
 await IOUtils.writeUTF8(cache,seeded);
 const original=await open(file);
 const native=reader._iframe,nativeDoc=native.contentDocument;
 // Frame-local DOM coordinates are unrelated. Measure sibling elements
 // in their common chrome document, including both resize handles.
 const aligned=(...parts)=>{
  if(!parts.every(shown))return false;
  const middle=reader._iframe.getBoundingClientRect();
  const boxes=parts.map(el=>el.getBoundingClientRect());
  return middle.height>240&&middle.width>=200&&boxes.every((r,i)=>
   Math.abs(r.top-middle.top)<3&&Math.abs(r.bottom-middle.bottom)<3&&
   (!i||boxes[i-1].right<=r.left+1));
 };
 const split=()=>!shown(translation())&&!shown(leftBar())&&
  aligned(reader._iframe,rightBar(),frame())&&frame().clientWidth>=200;
 const triple=()=>aligned(translation(),leftBar(),reader._iframe,rightBar(),frame())&&
  translation().clientWidth>=140&&frame().clientWidth>=140&&shown(q('#pairs'))&&shown(q('#article'))&&
  q('#pairs').ownerDocument===translation().contentDocument&&q('#article').ownerDocument===frame().contentDocument;
 const widths=()=>[translation().clientWidth,reader._iframe.clientWidth,frame().clientWidth];
 async function adjust(side){
  const left=side==='left',bar=left?leftBar():rightBar(),idx=left?0:2;
  const before=widths();
  const shrink=before[idx]-Number(bar.getAttribute('aria-valuemin'))>=20;
  const key=left===shrink?'ArrowLeft':'ArrowRight';
  const press=key=>bar.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  press(key);
  await check(side+' separator adjusts only its side and PDF',()=>{
   const now=widths();
   return triple()&&(now[idx]-before[idx])*(shrink?-1:1)>0&&
    Math.abs(now[2-idx]-before[2-idx])<=1&&Math.abs(now[1]-before[1])>0;
  });
  press(key==='ArrowLeft'?'ArrowRight':'ArrowLeft');
  await check(side+' separator restores width',()=>triple()&&widths().every((v,i)=>Math.abs(v-before[i])<=1));
 }
 await check('PDF left and matching note right',()=>split()&&shown(q('#article'))&&
  text('#article').includes(initial)&&text('#article').includes('核心发现'));
 report.widths=[reader._iframe.clientWidth,frame().clientWidth];
 await check('four figure labels and unchanged prose',()=>text('.points').includes('结果解读')&&q('.points').children.length===4&&
  text('.point[data-kind="how"] dd')==='比较行宽'&&text('#article').includes('结论尚未公布'));
 const theme=doc.getElementById('jun-research-theme');
 const startTheme=theme.dataset.theme;
 const topNote=q('#article');
 theme.click();
 await check('PDF and note change together without remount',()=>theme.dataset.theme!==startTheme&&
  q('#article')===topNote&&frame().contentWindow.matchMedia('(prefers-color-scheme:dark)').matches===(theme.dataset.theme==='dark')&&
  reader._iframe.contentWindow.matchMedia('(prefers-color-scheme:dark)').matches===(theme.dataset.theme==='dark'));
 await snap('reader-note');
 await click('button.page-link');
 await check('report link opens page two',()=>currentPage()===2);
 await update(edited);
 await check('note changed without reopening',()=>text('#article').includes(edited)&&!text('#article').includes(initial));
 await click('#collapse');
 await check('collapse gives space back to PDF',()=>shown(q('#expand'))&&reader._iframe.clientWidth>report.widths[0]+80);
 await click('#expand');
 await check('reopen retains report',()=>split()&&shown(q('#article'))&&text('#article').includes(edited));
 const other=await create('另一篇没有解读的文章');
 const secondReader=await open(other.file);
 await check('unrelated article has no leaked report',()=>secondReader.tabID!==original.tabID&&
  split()&&shown(q('#bilingual'))&&!text('#article').includes(edited)&&!q('button.page-link'));
 report.emptyReport=frame().contentDocument.body.innerText.slice(0,240);
 win.Zotero_Tabs.select(original.tabID);reader=original;
 await check('switch back retains report and position',()=>win.Zotero_Tabs.selectedID===original.tabID&&
  shown(frame())&&shown(q('#article'))&&text('#article').includes(edited)&&currentPage()===2&&
  reader._iframe.parentElement.querySelectorAll('iframe.jr-reader-pane').length===1);
 await click('#bilingual');
 await check('translation left, original PDF in middle, note right',()=>triple()&&
  reader._iframe===native&&native.contentDocument===nativeDoc&&currentPage()===2&&
  translation().contentWindow.matchMedia('(prefers-color-scheme:dark)').matches===(theme.dataset.theme==='dark'));
 report.tripleWidths=widths();
 await check('translation preview uses page two originals',()=>shown(q('#pairs'))&&pairs.every(([en])=>text('#pairs').includes(en)));
 await check('all cached translations displayed',()=>pairs.every(([,zh])=>text('#pairs').includes(zh)));
 report.cached=status();
 await snap('reader-bilingual');
 await adjust('left');
 await adjust('right');
 await click('#collapse');
 await check('collapsing notes keeps translation visible',()=>shown(q('#expand'))&&
  aligned(translation(),leftBar(),native)&&shown(q('#pairs'))&&
  pairs.every(([,zh])=>text('#pairs').includes(zh))&&native.clientWidth>report.tripleWidths[1]);
 await click('#expand');
 await check('reopening notes restores three columns',()=>triple()&&text('#article').includes(edited));
 await click('#language');
 await check('translation only',()=>!shown(q('.original'))&&shown(q('.zh')));
 await click('#language');
 await click('#close');
 await check('closing translation restores two columns',()=>split()&&shown(q('#article'))&&
  native.clientWidth>report.tripleWidths[1]&&native.contentDocument===nativeDoc&&currentPage()===2);
 let popup;
 Zotero.Reader._dispatchEvent({type:'renderTextSelectionPopup',reader,doc:reader._iframe.contentDocument,
  params:{annotation:{text:pairs[1][0],position:{pageIndex:1}}},append:el=>{popup=el}});
 const pick=Array.from(popup.querySelectorAll('button')).find(el=>el.textContent==='对照翻译');
 if(!pick)throw Error('Selection action missing');
 pick.click();
 await check('selection uses its exact cached paragraph',()=>triple()&&shown(q('#return'))&&
   text('#pairs').includes(pairs[1][1])&&!text('#pairs').includes(pairs[0][0]));
 await click('#return');
 await check('back to current page',()=>pairs.every(([,zh])=>text('#pairs').includes(zh)));
 win.resizeTo(1100,790);
 await check('narrow window keeps all three panes side by side',()=>win.innerWidth<=1110&&triple()&&
  currentPage()===2&&native.contentDocument===nativeDoc&&pairs.every(([,zh])=>text('#pairs').includes(zh)));
 report.narrowWidths=widths();
 await snap('reader-narrow');
 win.resizeTo(1480,960);
 await check('wide window recovers pane sizes',()=>win.innerWidth>1200&&triple()&&
  widths().every((v,i)=>Math.abs(v-report.tripleWidths[i])<=2));
 await reader.navigate({pageIndex:2});
 await check('blank page clears stale translation',()=>currentPage()===3&&q('#translate-all')?.disabled&&
  !pairs.some(([en,zh])=>text('#pairs').includes(zh)||text('#pairs').includes(en))&&status().includes('OCR'));
 report.blank=status();
 await reader.navigate({pageIndex:0});
 await check('uncached page previews separated columns',()=>{
  const p=text('#pairs');
  return currentPage()===1&&p.includes('several lines of text.')&&p.indexOf('Left end.')>=0&&
   p.indexOf('Left end.')<p.indexOf('Right side sample.')&&!p.includes(pairs[1][1]);
 });
 report.preview=status();
 if((await IOUtils.readUTF8(cache))!==seeded)throw Error('Cache changed on preview');
 reader=await Zotero.Reader.open(file.id,null,{openInWindow:true,allowDuplicate:true});
 await reader._initPromise;
 await reader._internalReader._primaryView.initializedPromise;
 await check('separate reader window has matching note',()=>split()&&shown(q('#article'))&&text('#article').includes(edited));
 await click('#bilingual');
 await check('separate reader window supports independent three-column view',()=>triple()&&
  translation().ownerDocument===reader._iframe.ownerDocument&&translation().ownerDocument!==doc);
 await click('#window-theme');
 await check('standalone theme button affects primary window and translation',()=>theme.dataset.theme===startTheme&&
  translation().contentWindow.matchMedia('(prefers-color-scheme:dark)').matches===(startTheme==='dark'));
 await click('#close');
 await check('standalone close does not affect main reader',()=>split()&&
  shown(native.parentElement.querySelector('iframe.jr-reader-translation'))&&native.contentDocument===nativeDoc);
 reader._iframe.ownerDocument.defaultView.close();
}
