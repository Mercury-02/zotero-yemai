// Assert a new profile never touches a second drive, even after first setup.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path').win32;
const script = fs.readFileSync(require.resolve('../xpi/localruntime.js'), 'utf8');
const local = String.raw`C:\Users\小叶 甲\AppData\Local`, root = path.join(local, 'JunResearch');
const old = String.raw`D:\ZoteroResearch`;
function inspect(prefs, drive='absent', native=true) {
  const checks = [];
  const context = {
    JR: { readPref: (name, fallback) => prefs[name] ?? fallback,
          configure: (name, value) => { prefs[name] = value } },
    Services: { dirsvc: { get: () => {
      if(!native) throw Error('Native folder missing');
      return {path:local};
    } }, env: { get: () => local.replace('小叶 甲','?? ?') } },
    Components: { interfaces: {} },
    PathUtils: {join:path.join,profileDir:path.join(local,'profile'),localProfileDir:path.join(local,'fallback')},
    Zotero: { File: { pathToFile: name => {
      checks.push(name);
      if(drive==='absent') throw Error('No such drive');
      return { exists:()=>name===old||name===path.join(old,drive),isDirectory:()=>true,isWritable:()=>drive!=='readonly' };
    } } }
  };
  vm.runInNewContext(script, context);
  const rt=context.LocalRuntime;
  const dir=rt.root();
  assert.equal(rt.papers(),path.join(dir,'Papers'));
  assert.equal(rt.legacy(),dir===old);
  return {dir,checks};
}
const fresh={};
assert.deepEqual(inspect(fresh),{dir:root,checks:[]});
fresh['daily.settings']='{}';
assert.deepEqual(inspect(fresh,'Private'),{dir:root,checks:[]});
for(const folder of ['Papers','Private','ReviewCache']) {
  const existing={'review.profile.v1':'{}'};
  assert.equal(inspect(existing,folder).dir,old);
  assert.equal(inspect(existing).dir,root);
  assert.equal(inspect(existing,folder).dir,old);
}
for(const missing of ['absent','readonly','other']) {
  assert.equal(inspect({'daily.records':'[]'},missing).dir,root);
}
assert.equal(inspect({},'absent',false).dir,path.join(local,'fallback','JunResearch'));
console.log('OK: fresh, upgrade, missing drive, permissions, Unicode and preference persistence');
