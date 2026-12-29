/* Read-only input for local E5 ranking. No gallery process, PDF reads or
 * network calls. Only bibliographic fields and an aggregate weight leave here.
 */
var RadarLibrary = (() => {
  "use strict";
  const limit = 2000; // Matches MAX_LIBRARY in shiye/radar_rank.py.
  const types = new Set(["journalArticle", "conferencePaper", "preprint", "bookSection", "book", "thesis", "report"]);
  const list = value => Array.isArray(value) ? value : [];
  const clip = (str, n) => str.slice(0, n).replace(/[\ud800-\udbff]$/, "");
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));

  async function read(name, maxMB) {
    try {
      const path = PathUtils.join(LocalRuntime.appData(), "YeMai", name);
      const info = await IOUtils.stat(path);
      if (info.type === "regular" && info.size < maxMB * 1024 * 1024)
        return JSON.parse(await IOUtils.readUTF8(path));
    } catch {} // Optional on first run, or while the gallery updates its files.
    return null;
  }

  async function gallerySignals(uid) {
    const weights = new Map();
    const state = await read("library.json", 16);
    const stars = new Set(list(state?.stars)), boards = new Set(), recent = new Map();
    for (const board of list(state?.boards)) for (const id of list(board?.ids)) boards.add(id);
    list(state?.history).slice(0, 120).forEach((id, i) => recent.set(id, .6 / (1 + i / 30)));
    let papers = JR.cache?.papers;
    if (!list(papers).length) {
      const snapshot = await read("zotero-index-v1.json", 64);
      papers = snapshot?.schema === 1 ? snapshot.papers : [];
    }
    for (const p of list(papers)) {
      if (!p || (p.libraryID && p.libraryID !== uid)) continue;
      // Count each signal once per paper, independent of its figure count.
      let starred = false, saved = false, marked = false, viewed = 0;
      for (const f of list(p.figures)) {
        if (!f?.id) continue;
        starred ||= stars.has(f.id);
        saved ||= boards.has(f.id);
        marked ||= !!state?.marks?.[f.id]?.note?.trim?.();
        viewed = Math.max(viewed, recent.get(f.id) || 0);
      }
      const score = (starred ? 1.8 : 0) + (saved ? 1 : 0) + (marked ? 1.5 : 0)
        + (p.core ? .8 : 0) + viewed;
      if (!score) continue;
      const put = (kind, id) => {
        if (id) weights.set(kind + id, Math.max(score, weights.get(kind + id) || 0));
      };
      put("key:", p.dailyKey || p.itemKey);
      put("doi:", JR.doi(p.doi));
      put("title:", JR.norm(p.en));
      put("title:", JR.norm(p.title));
    }
    return weights;
  }

  function notes(item) {
    let reviewed = false, annotated = false;
    for (const id of item.getNotes()) {
      const n = Zotero.Items.get(id);
      if (!n || n.deleted) continue;
      const title = n.getNoteTitle() || "";
      if (/^(?:文献解读|每日一篇|AI\s*深度解读|本地解读|本地导读|中英对照|双语翻译)/.test(title)) reviewed = true;
      else annotated = true;
      if (reviewed && annotated) break;
    }
    // A user's own note is stronger evidence than an automatic review.
    return (reviewed ? .3 : 0) + (annotated ? 1.4 : 0);
  }

  // The model can compare every paper in a normal library. In very large
  // libraries reserve space for recently used papers outside lexical matches.
  async function shortlist(rows, text) {
    if (rows.length <= limit) return rows;
    const normalize = RadarQuery.normalize;
    const terms = [...new Set(normalize(String(text || "").slice(0, 4096)).split(" "))]
      .filter(t => t.length > 1 && !/^(and|or|not|the|of|in|to|for|on|with|by)$/.test(t)).slice(0, 64);
    const needles = terms.map(term => /\p{Script=Han}/u.test(term) ? term : " " + term + " ");
    const hits = str => {
      const field = " " + normalize(str) + " ";
      return needles.reduce((n, term) => n + Number(field.includes(term)), 0);
    };
    const recent = (a, b) => b.boost - a.boost || b.added.localeCompare(a.added) || a.key.localeCompare(b.key);
    if (!terms.length) return rows.sort(recent).slice(0, limit);
    let start = Date.now();
    for (const r of rows) {
      if (Date.now() - start >= 14) { await pause(); start = Date.now(); }
      r.score = 2 * hits(r.title) + hits(r.abstract);
    }
    rows.sort((a, b) => b.score - a.score || recent(a, b));
    const split = Math.floor(limit * .8);
    return rows.slice(0, split).concat(rows.slice(split).sort(recent).slice(0, limit - split));
  }

  async function collect(text) {
    const uid = JR.user();
    await Zotero.Libraries.get(uid).waitForDataLoad("item");
    const [items, weights] = await Promise.all([Zotero.Items.getAll(uid, true, false), gallerySignals(uid)]);
    const records = new Set(), aliases = new Map();
    let start = Date.now();
    for (const item of items) {
      if (Date.now() - start >= 14) { await pause(); start = Date.now(); }
      if (!item || item.deleted || item.libraryID !== uid || !item.isRegularItem() ||
          !/^[A-Z0-9]{8}$/.test(item.key) || !types.has(item.itemType || Zotero.ItemTypes.getName(item.itemTypeID))) continue;
      const title = clip(JR.field(item, "title"), 1200), normalized = JR.norm(title);
      if (!normalized) continue;
      const doi = clip(JR.doi(JR.field(item, "DOI") || item.getExtraField?.("DOI")), 512);
      const ids = new Set(["key:" + item.key, "title:" + normalized]);
      if (doi) ids.add("doi:" + doi);
      const gallery = Math.max(...Array.from(ids, id => weights.get(id) || 0));
      let noteWeight = 0;
      try { noteWeight = notes(item); } catch {} // Note may have been removed mid-scan.
      const row = {key: item.key, title, doi, abstract: clip(JR.field(item, "abstractNote"), 300),
        boost: Math.min(3, Math.round((gallery + noteWeight) * 100) / 100), added: String(item.dateAdded || ""), ids};
      // A DOI and a multilingual title may each point to a different copy.
      // Keep one Zotero target plus the richest available metadata.
      for (const id of ids) {
        const old = aliases.get(id);
        if (!old || !records.delete(old)) continue;
        if (old.boost > row.boost || old.boost === row.boost && old.added > row.added) {
          row.key = old.key;
          row.title = old.title;
          row.doi = old.doi || row.doi;
        }
        row.boost = Math.max(row.boost, old.boost);
        row.doi ||= old.doi;
        if (old.abstract.length > row.abstract.length) row.abstract = old.abstract;
        if (old.added > row.added) row.added = old.added;
        for (const alias of old.ids) ids.add(alias);
      }
      for (const id of ids) aliases.set(id, row);
      records.add(row);
    }
    const rows = await shortlist([...records], text);
    return rows.map(({key, title, abstract, doi, boost}) => ({key, title, abstract, doi, boost}));
  }

  return {collect};
})();
