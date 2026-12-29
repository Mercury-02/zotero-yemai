// Zotero integration, anonymous database calls only. Pass --online.
// This script never imports results. Test fixtures live under hostlab.
async function test({OPTIONS,sleep,report,record}){
 if(OPTIONS.profile!==PathUtils.profileDir||OPTIONS.data!==Zotero.DataDirectory.dir||
  !/[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile$/.test(OPTIONS.profile))throw Error('Lab only');
 const a=Zotero.JunResearch,ui=s=>a.window?.document.querySelector(s);
 const wait=async test=>{for(let n=0;n<1000;n++){if(test())return;await sleep(150)}throw Error('Timeout '+ui('#radarProgress')?.textContent)};
 const input=(s,v)=>{const el=ui(s);el.value=v;for(const evt of ['input','change'])el.dispatchEvent(new a.window.Event(evt,{bubbles:true}))};
 const check=(name,ok)=>{if(!ok)throw Error(name);report.tests.push(name)};
 report.tests=[];
 await wait(()=>a.visible&&ui('#leafStage')?.dataset.state==='ready');
 const sample=new Zotero.Item('journalArticle');sample.libraryID=Zotero.Libraries.userLibraryID;
 sample.setField('title','C4 photosynthesis in grasses and promoter evolution');await sample.saveTx();
 await a.open('radar');
 const query='"bundle sheath" AND ("cis regulatory" OR "cis element" OR promoter*) NOT review';
 input('#rt','T01');input('#also','T02');input('#days','years');
 input('#since','1990');input('#until',String(new Date().getFullYear()));input('#query',query);
 ui('[data-a="harvest"]').click();await wait(()=>!ui('[data-a="harvest"]')?.disabled);
 const path=PathUtils.join(PathUtils.parent(OPTIONS.profile),'local','JunResearch','radar.json');
 check('query returned',await IOUtils.exists(path));
 const out=JSON.parse(await IOUtils.readUTF8(path));report.result=[out.sources,out.errors,out.fetched,out.items.length,out.libraryCount];
 await record('testing');
 check('precise bypasses API',out.mode==='precise'&&!out.plan);
 check('source handles wildcard',!out.errors.some(e=>e.includes('HTTP 400')));
 check('all rows match both topics',out.items.length>0&&out.items.every(p=>['T01','T02'].every(t=>p.topics.includes(t))));
 check('NOT applied on metadata',out.items.every(p=>!/\breview\b/i.test(p.title+' '+p.abstract)));
 check('local E5',!!out.model&&out.libraryCount===1&&!!ui('.rdRelated button'));
 ui('[data-pick="0"]').click();
 const selected=ui('.paper.checked h3')?.textContent;
 input('#rSort','citations');
 check('identity across sort',ui('.paper.checked h3')?.textContent===selected||out.items.length>18);
 ui('[data-a="radarFilters"]').click();
 input('#rJournal','a journal that cannot exist zzxx');
 ui('[data-a="allImport"]').click();await sleep(400);
 check('unapplied narrow filter never previews old results',ui('#layer').hidden&&!ui('.paper'));
 ui('[data-a="radarClear"]').click();
 check('reset restores candidates',!!ui('.paper'));
 ui('[data-pick="0"]').click();ui('[data-a="batch"]').click();
 check('review only',!ui('#layer').hidden&&ui('#layer').textContent.includes('核对 1 篇'));
 ui('#layer [data-a="close"]').click();
 await a.open('queue');await a.open('radar');
 check('navigation retains pick',!!ui('.paper.checked'));
 const total=(await Zotero.Items.getAll(sample.libraryID,true,false)).filter(p=>p.isRegularItem()).length;
 check('no import',total===1);
}
