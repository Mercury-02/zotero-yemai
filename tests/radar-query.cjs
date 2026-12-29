// Run with node tests/radar-query.cjs. No HTTP, files other than source, or model calls.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const scope = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../xpi/radarquery.js"), "utf8"), scope);
const Q = scope.RadarQuery, plain = value => JSON.parse(JSON.stringify(value));

assert.equal(Q.normalize("C₄, C-4; C₃, Kalanchoë, cell-type"), "c4 c4 c3 kalanchoe cell type");
assert.equal(Q.normalize("叶肉C₄植物"), "叶肉 c4 植物");
assert.equal(Q.parse("C4").match("C₄植物"), true);
assert.equal(Q.parse("c4").match("C4H enzyme"), false);
assert.equal(Q.parse("rice").match("price change"), false);
assert.equal(Q.parse("rice").match("ricefield"), false);
assert.equal(Q.parse("rice").match("Oryza (rice)."), true);
assert.equal(Q.parse("α").match("α-tubulin"), true);
assert.equal(Q.parse("光合作用").match("Comparative photosynthesis"), true);
assert.equal(Q.parse("光合作用").match("研究光合作用机制"), true);
assert.equal(Q.parse("束鞘 玉米").match("Maize and bundle sheath"), true);
assert.equal(Q.parse("水稻单细胞").match("A single-cell atlas of rice"), true);

const phrase = Q.parse('“bundle sheath” AND C₄');
assert.equal(phrase.match("C4 and bundle-sheath cells"), true);
assert.equal(phrase.match("C4 sheath and bundle"), false);
assert.equal(phrase.match("Bundles of C4 sheath"), false);
assert.equal(Q.parse("bundle sheath C4").match("C4 sheath and bundle"), true);
assert.equal(Q.parse('"growth and development"').match("Growth, development"), false);
assert.equal(Q.parse('"growth and development"').match("Growth and development"), true);
assert.equal(Q.parse('"and"').match("maize and sorghum"), true);

const q = Q.parse('C4 (rice or 玉米) not (wheat OR "root tip")');
assert.equal(q.match("C-4 and maize"), true);
assert.equal(q.match("C₄玉米"), true);
assert.equal(q.match("C4 rice root TIP"), false);
assert.equal(q.match("C4 rice root and tip"), true);
assert.equal(q.match("C4 price"), false);
assert.equal(q.match("Rice and maize"), false);
assert.equal(q.coverage("rice"), 0.5);
assert.equal(q.titleScore("C4 rice"), 1);
assert.deepEqual(plain(q.clauses), [["c4"], ["rice", "maize"]]);
assert.match(q.expression("TITLE_ABS:"), /AND NOT \(TITLE_ABS:"wheat" OR TITLE_ABS:"root tip"\)/);
assert.match(q.expression("", "[tiab]"), / NOT \("wheat"\[tiab\] OR "root tip"\[tiab\]\)/);
assert.doesNotMatch(q.expression("", "[tiab]"), /AND NOT/);
assert.equal(Q.parse("NOT rice AND maize").expression("", "[tiab]"), '("maize"[tiab] NOT "rice"[tiab])');
assert.equal(Q.parse("corn OR rice AND maize").match("corn"), true);
assert.equal(Q.parse("(corn OR rice) AND maize").match("corn"), false);
assert.equal(Q.parse("（corn OR rice）AND maize").match("Rice in maize"), true);
assert.equal(Q.parse("NOT NOT maize").match("maize"), true);
assert.equal(Q.parse("rice AND NOT (maize AND wheat)").match("rice and maize"), true);
assert.equal(Q.parse("rice AND NOT (maize AND wheat)").match("rice maize wheat"), false);

const wildcard = Q.parse("photosynth*");
assert.equal(wildcard.match("photosynthesis"), true);
assert.equal(wildcard.match("photosynthetic"), true);
assert.equal(wildcard.match("microphotosynthetic"), false);
assert.equal(Q.parse("photo*tion").match("photoprotection"), true);
assert.equal(Q.parse("photo*tion").match("photo and protection"), false);
assert.equal(Q.parse('"C4 photosynth*"').match("C₄ photosynthesis"), true);
assert.equal(Q.parse('"C4 photosynth*"').match("C4 leaf photosynthesis"), false);

const question = "C4植物束鞘细胞基因表达与顺式调控";
const local = Q.smart(question, null);
assert.equal(local.clauses.length, 4);
for (const key of ["c4", "bundle sheath", "gene expression", "cis regulatory"])
  assert.ok(local.clauses.some(aliases => aliases.includes(key)));
assert.equal(local.coverage("C4 bundle sheath"), 0.5);
assert.equal(local.match("C4 bundle-sheath cells"), true);
assert.equal(local.coverage("C₄ plants, gene expression and cis-regulatory regions in bundle sheath cells"), 1);
assert.equal(local.coverage(question), 1);
assert.equal(local.match("Single cell analysis of sorghum"), false);
assert.equal(Q.smart("水稻叶肉细胞的光合作用研究").coverage("Rice mesophyll photosynthesis"), 1);
assert.equal(Q.smart("引力波").match("引力波探测器"), true);

const plan = {
  english:"C4 plant expression",
  groups:[
    {label:"C4植物",terms:["C₄", "c4", "C4 plants"]},
    {label:"特异性表达",terms:["cell-type specific expression", "specific gene expression"]},
    {label:"顺式调控",terms:["cis-regulation", "promoter"]},
    {terms:["promoter", "cis-regulation"]},
    {terms:[{}, ""]}, null
  ]
};
const smart = Q.smart(question, plan);
assert.equal(smart.clauses.length, 3);
assert.equal(smart.coverage("C4: cis-regulation"), 2 / 3);
assert.equal(smart.match("C4 plants"), false);
assert.equal(smart.match("C4 promoter"), true);
assert.equal(smart.match("C4植物的顺式调控"), true);
assert.equal(smart.titleScore("Promoters and cell type specific expression in C4 plants"), 1);
assert.equal(Q.smart("C4 AND NOT rice", plan).match("C4 rice promoter"), false);
assert.equal(Q.smart('"bundle sheath"', plan).match("bundle in sheath"), false);

const topic = Q.topic({id:"T01", name:"C4", terms:["C4 plant", "bundle sheath", "Kranz anatomy"]});
assert.equal(topic.match("Physiology of C₄ plants"), true);
assert.equal(topic.match("On Kranz anatomy"), true);
assert.equal(topic.match("On Kranz research"), false);
assert.equal(topic.match("iceplant examples"), false);
assert.equal(topic.match("bundle of sheaths"), false);
assert.equal(topic.match("rice"), false);
assert.equal(topic.coverage("bundle sheath"), 1);
const both = text => topic.match(text) && Q.parse("rice").match(text);
assert.equal(both("Rice field trends"), false);
assert.equal(both("bundle sheath cells in rice"), true);
assert.equal(both("C4 in maize"), false);
assert.equal(Q.topic({terms:"水稻，玉米"}).match("maize hybrids"), true);
assert.equal(Q.topic({terms:["引力波"]}).match("新型引力波研究"), true);

for (const text of ["", " ", "()", "(rice", "rice)", '""', '"bundle sheath',
  "AND maize", "rice OR", "maize AND OR rice", "*", "NOT rice", "rice NOT", "OR",
  "(".repeat(22)+"maize"+")".repeat(22), "a".repeat(601)]) {
  assert.throws(() => Q.parse(text), /检索|关键词|括号|双引号|短语|NOT/, text);
}
assert.throws(() => Q.topic({terms:[]}), /主题/);
console.log("PASS Boolean precedence, multilingual terms, quotes, wildcard, concept coverage, topic intersection and invalid syntax.");
