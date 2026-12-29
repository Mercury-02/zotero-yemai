// node tests/radar-graph.cjs — mock HTTP transport, no network or local profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const calls = [];
let reply, active = 0, peak = 0;
const env = {Zotero:{HTTP:{async request(method, uri, options) {
  assert.equal(method, "GET");
  assert.equal(options.anon, true);
  assert.equal(options.followRedirects, false);
  const url = new URL(uri);
  calls.push(url);
  peak = Math.max(peak, ++active);
  try {
    await new Promise(resolve => setImmediate(resolve));
    const response = await reply(url);
    return {status:200, responseText:JSON.stringify(response)};
  } finally {
    active--;
  }
}}}};
for (const file of ["harvest.js", "radargraph.js"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../xpi", file), "utf8"), env);
}
const {trace, metrics} = env.RadarGraph;
const context = (...ids) => ({enabled:new Set(ids), deadline:Date.now() + 15000});
const oa = context("openalex"), s2 = context("scholar"), both = context("openalex", "scholar");
const doi = "10.1234/example";
const work = {id:"https://openalex.org/W42", title:"C₄ photosynthesis in grasses", doi};
const related = {
  id:"https://openalex.org/W123", title:"Evolution of C4 photosynthesis", cited_by_count:12, type:"article",
  primary_location:{source:{id:"https://openalex.org/S55", issn_l:"1234-567X"}}
};
const paper = {title:"An earlier study", externalIds:{DOI:"10.1234/earlier", PubMed:"123"}, authors:[{name:"Lee"}],
  journal:{name:"Example Journal"}, publicationDate:"2010-04-07", citationCount:0, publicationTypes:["Review"]};

(async () => {
  assert.match((await trace(context(), work, "references")).errors[0], /启用/);
  assert.ok((await trace(both, {}, "references")).errors.length);
  assert.ok((await trace(both, work, "other")).errors.length);
  assert.ok((await trace(both, work, "citations", -1)).errors.length);
  assert.equal(calls.length, 0);

  reply = url => url.searchParams.get("filter") === "doi:" + doi
    ? {results:[work]} : {meta:{count:40}, results:[related, related]};
  const first = await trace(both, {doi:"https://doi.org/10.1234/Example"}, "references", 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].searchParams.get("filter"), "cited_by:W42,is_retracted:false");
  assert.equal(calls[1].searchParams.get("page"), "1");
  assert.match(calls[1].searchParams.get("select"), /cited_by_count/);
  assert.equal(first.sources.join(), "OpenAlex");
  assert.equal(first.items.length, 2); // keep raw duplicates
  assert.equal(first.items[0].sourceID, "S55");
  assert.equal(first.items[0].workID, "W123");
  assert.equal(first.items[0].citations, 12);
  assert.equal(first.more, true);
  const last = await trace({...both, cursors:first.next}, {doi}, "references", 2);
  assert.equal(calls.length, 3); // no second DOI lookup
  assert.equal(calls[2].searchParams.get("page"), "2");
  assert.equal(last.more, false);
  const drained = await trace({...both, cursors:last.next}, {doi}, "references", 3);
  assert.equal(calls.length, 3);
  assert.equal(drained.items.length, 0);
  assert.equal(drained.next.graph.done, true);

  await trace(oa, {workID:work.id}, "citations", 2);
  assert.equal(calls.at(-1).searchParams.get("filter"), "cites:W42,is_retracted:false");
  reply = url => url.searchParams.has("search") ? {results:[related, work]} : {results:[related]};
  assert.equal((await trace(oa, {title:"C4 photosynthesis in grasses"}, "citations")).items.length, 1);
  assert.equal(calls.at(-1).searchParams.get("filter"), "cites:W42,is_retracted:false");
  assert.match((await trace(oa, {title:"No exact match"}, "citations")).errors[0], /没有找到/);
  reply = () => ({results:[work, work]});
  assert.match((await trace(oa, {title:work.title}, "citations")).errors[0], /同名/);

  calls.length = 0;
  reply = url => {
    if (url.hostname === "api.openalex.org") throw {status:429};
    return {data:[null, {citingPaper:null}, {citingPaper:paper}], next:24};
  };
  const fallback = await trace(both, work, "citations");
  assert.equal(calls.length, 2);
  assert.equal(fallback.sources.join(), "Semantic Scholar");
  assert.match(fallback.errors[0], /OpenAlex.*请求过多/);
  assert.equal(calls[1].pathname, "/graph/v1/paper/DOI:10.1234%2Fexample/citations");
  assert.equal(fallback.items.length, 1);
  assert.equal(fallback.items[0].doi, paper.externalIds.DOI);
  assert.equal(fallback.items[0].citations, 0);
  assert.equal(fallback.items[0].kind, "Review");
  assert.equal(fallback.items[0].journal, "Example Journal");
  assert.equal(fallback.more, true);
  const next = await trace({...both, cursors:fallback.next}, work, "citations", 2);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].searchParams.get("offset"), "24");
  assert.equal(next.more, false);

  const id = "abcdef0123456789abcd".repeat(2);
  reply = url => url.pathname.endsWith("/search") ? {data:[{title:work.title, paperId:id}]} : {data:[{citedPaper:paper}]};
  const refs = await trace(s2, {title:work.title}, "references", 2);
  assert.equal(refs.items.length, 1);
  assert.equal(calls.at(-1).pathname, "/graph/v1/paper/" + id + "/references");
  assert.equal(calls.at(-1).searchParams.get("offset"), "30");
  reply = url => url.hostname === "api.openalex.org" ? {results:[]} : {data:[{citedPaper:paper}]};
  assert.equal((await trace(both, {...work, workID:"W42"}, "references")).sources.join(), "OpenAlex,Semantic Scholar");
  reply = () => ({bad:true});
  assert.match((await trace(oa, work, "references")).errors[0], /格式异常/);
  reply = () => {throw new Error("private URL")};
  const failed = await trace(both, work, "references");
  assert.equal(failed.items.length, 0);
  assert.equal(failed.errors.length, 2);
  assert.doesNotMatch(failed.errors.join(), /private/);

  calls.length = 0;
  const papers = [
    {sourceID:"S55"}, {sourceID:"https://openalex.org/S55"}, {issn:"1234-567x"}, {issn:"1234567X"},
    {sourceID:"S56"}, {issn:"1111-0000"}, {sourceID:"S57"}, {journalMean:100}, {sourceID:"S58"},
    {issn:"unknown"}, {sourceID:"S42|S55"}
  ];
  assert.equal((await metrics(s2, papers)).length, 0);
  assert.ok(papers.every(p => p.journalMean === null));
  assert.equal(calls.length, 0);
  const source = (id, mean, type = "journal") => ({
    id:"https://openalex.org/" + id, type, summary_stats:{"2yr_mean_citedness":mean}
  });
  reply = () => ({results:[
    {...source("S55", 4.2), issn:["1234-567X", "0000-0000"]},
    {...source("S56", 0), issn_l:"1111-0000"}, source("S57", 3.4, "repository"),
    source("S58", -1), source("S59", null), {}
  ]});
  assert.equal((await metrics(oa, papers)).length, 0);
  assert.deepEqual(papers.map(p => p.journalMean), [4.2,4.2,4.2,4.2,0,0,null,null,null,null,null]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(u => u.pathname === "/sources"));
  assert.equal(calls[0].searchParams.get("filter"), "ids.openalex:S55|S56|S57|S58");
  assert.equal(calls[1].searchParams.get("filter"), "issn:1234-567X|1111-0000");
  calls.length = 0;
  const large = Array.from({length:181}, (_,i) => ({sourceID:"S" + (i + 1)}));
  await metrics(oa, large);
  assert.equal(calls.length, 5);
  assert.equal(peak, 2);
  calls.length = 0;
  reply = () => {throw {status:429}};
  const errors = await metrics(oa, large);
  assert.match(errors.join(), /请求过多/);
  assert.equal(errors.length, 1);
  assert.equal(calls.length, 2);
  assert.ok(large.every(p => p.journalMean === null));
  console.log("Radar graph mock tests passed");
})().catch(error => {console.error(error); process.exitCode = 1});
