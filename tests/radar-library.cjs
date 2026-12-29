/* Run with node tests/radar-library.cjs. No Zotero profile, network or model required. */
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const user = 10, notes = new Map(), files = new Map(), accesses = [];
let items = [];
const context = {
  setTimeout,
  JR: {
    user: () => user,
    field: (it, name) => String(it[name] || ""),
    norm: s => String(s || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""),
    doi: s => String(s || "").toLowerCase().replace(/^https:\/\/doi\.org\//, "")
  },
  LocalRuntime: {appData: () => "local"},
  PathUtils: {join: (...parts) => parts.join("/")},
  IOUtils: {
    async stat(name) {
      accesses.push(name);
      if (!files.has(name)) throw Error("File missing");
      return {size: files.get(name).length, type: "regular"};
    },
    async readUTF8(name) { return files.get(name); }
  },
  Zotero: {
    Libraries: {get(uid) {
      assert.equal(uid, user);
      return {async waitForDataLoad(kind) { assert.equal(kind, "item"); }};
    }},
    Items: {
      async getAll(...args) { assert.deepEqual(args, [user, true, false]); return items; },
      get: id => notes.get(id)
    },
    ItemTypes: {getName: () => "preprint"}
  }
};
for (const file of ["radarquery", "radarlibrary"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../xpi/" + file + ".js"), "utf8"), context);
}
const paper = (key, title, extras = {}) => ({
  key, libraryID: user, itemType: "journalArticle", title, dateAdded: "2023-01-01",
  isRegularItem: () => true, getNotes: () => [], ...extras
});
const collect = async text => JSON.parse(JSON.stringify(await context.RadarLibrary.collect(text)));
const gallery = data => files.set("local/YeMai/library.json", JSON.stringify(data));
const snapshot = papers => files.set("local/YeMai/zotero-index-v1.json", JSON.stringify({schema: 1, papers}));

(async () => {
  assert.deepEqual(await collect("test"), []);
  items = [
    paper("ABCDEFGH", "C₄-plant", {DOI: "https://doi.org/10.1000/TEST", getNotes: () => [1]}),
    paper("ABCD1234", "Unrelated term", {getNotes: () => [2]}),
    paper("ABCD5678", "Unknown topic", {getNotes: () => [3]}),
    paper("ABCD9012", "No title", {title: ""}),
    paper("ABCD9013", "Deleted", {deleted: true}),
    paper("ABCD9014", "Group", {libraryID: 2}),
    paper("ABCD9015", "Note", {isRegularItem: () => false}),
    paper("ABCD9016", "Excluded", {itemType: "computerProgram"}),
    paper("broken", "Unusable key"),
    paper("ABCD9017", "Second article", {itemType: null, getExtraField: () => "10.2440/test"})
  ];
  notes.set(1, {getNoteTitle: () => "文献解读 · C4", getNote() { throw Error("Do not read body"); }});
  notes.set(2, {getNoteTitle: () => "Private note title"});
  notes.set(3, {deleted: true, getNoteTitle() { throw Error("Deleted note"); }});
  let rows = await collect("C4");
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], {key: "ABCDEFGH", title: "C₄-plant", abstract: "", doi: "10.1000/test", boost: .3});
  assert(rows[1].boost > rows[0].boost);
  assert.equal(rows[2].boost, 0);
  assert.equal(rows[3].doi, "10.2440/test");
  assert(!JSON.stringify(rows).includes("Private"));

  gallery({stars: ["f1", "fX"], history: ["f2", "f3"], boards: [{ids: ["f1"]}],
    marks: {f1: {note: "Private mark"}, f4: {note: "Private figure note"}}});
  snapshot([
    {doi: "10.1000/test", figures: [{id: "f1"}]},
    {en: "Unrelated term!", figures: [{id: "f2"}]},
    {dailyKey: "ABCD5678", figures: [{id: "f3"}]},
    {itemKey: "ABCD9017", libraryID: user, figures: [{id: "f4"}]},
    {itemKey: "ABCD5678", libraryID: 3, figures: [{id: "fX"}]}
  ]);
  rows = await collect();
  assert.equal(rows[0].boost, 3);
  assert.equal(rows[1].boost, 2);
  assert(rows[2].boost > 0 && rows[2].boost < .6);
  assert.equal(rows[3].boost, 1.5);
  assert(!JSON.stringify(rows).includes("Private"));
  assert.deepEqual([...new Set(accesses)], ["local/YeMai/library.json", "local/YeMai/zotero-index-v1.json"]);

  context.JR.cache = {papers: [{core: 12, title: "Unknown topic", figures: []}]};
  accesses.length = 0;
  assert.equal((await collect())[2].boost, .8);
  assert.deepEqual(accesses, ["local/YeMai/library.json"]);
  delete context.JR.cache;
  files.set("local/YeMai/library.json", "{");
  files.set("local/YeMai/zotero-index-v1.json", "{");
  assert.equal((await collect())[2].boost, 0);

  // A late copy can join two groups through distinct normalized aliases.
  const abstract = "A".repeat(299) + "📝";
  items = [
    paper("ABCDEFGH", "C₄ plant", {getNotes: () => [2]}),
    paper("ABCDE123", "Translation", {DOI: "10.1234/test", abstractNote: abstract}),
    paper("ABCDE234", "C4-plant!", {DOI: "10.1234/TEST"})
  ];
  rows = await collect("C4");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, "ABCDEFGH");
  assert.equal(rows[0].doi, "10.1234/test");
  assert.equal(rows[0].abstract, "A".repeat(299));
  assert.equal(rows[0].title, "C₄ plant");

  items = Array.from({length: 2400}, (_, i) => paper(String(i).padStart(8, "0"), "Paper " + i));
  items.push(paper("C4PLANTS", "Cell-specific expression in C₄ bundle sheath", {dateAdded: "2000-01-01"}));
  items.push(paper("DIFFNAME", "Unrelated paper", {getNotes: () => [2]}));
  rows = await collect("束鞘 C4 bundle sheath");
  assert.equal(rows.length, 2000);
  assert(rows.some(r => r.key === "C4PLANTS"));
  assert(rows.some(r => r.key === "DIFFNAME"));
  assert(rows.every(r => Object.keys(r).length === 5));
  assert.equal((await collect("")).length, 2000);

  console.log("radar-library OK");
})().catch(e => { console.error(e); process.exitCode = 1; });
