// Citation navigation and journal metadata use the same transport, deadline and
// source switches as a radar search. No credentials or local records are sent.
var RadarGraph = (() => {
  const works = "https://api.openalex.org/works";
  const sources = "https://api.openalex.org/sources";
  const scholar = "https://api.semanticscholar.org/graph/v1/paper/";
  const pageSize = 30;
  const workFields = "id,title,publication_date,doi,ids,type,authorships,abstract_inverted_index,primary_location,best_oa_location,biblio,language,cited_by_count,is_retracted";
  const scholarFields = "title,externalIds,publicationDate,authors,abstract,openAccessPdf,url,venue,citationCount,publicationTypes,journal";

  function invalid(message) {
    throw Object.assign(new Error(message), {harvestLabel:message});
  }
  function rows(value) {
    if (!Array.isArray(value)) invalid("返回的数据格式异常");
    return value;
  }
  function alexID(value, type) {
    const id = String(value || "").trim().replace(/^https?:\/\/(?:api\.)?openalex\.org\//i, "").toUpperCase();
    return id[0] === type && /^[WS]\d{1,20}$/.test(id) ? id : "";
  }

  // A title search is only a way to find a missing identifier. A fuzzy top
  // result (or an ambiguous exact title) must never become a different seed.
  function exactTitle(items, title) {
    const {norm} = Harvest.kit;
    const key = norm(title);
    const hits = items.filter(item => key && norm(item?.title) === key);
    if (hits.length > 1) invalid("有多篇同名论文，请使用 DOI 追踪");
    return hits[0];
  }
  async function openTrace(c, seed, direction, page) {
    const {get, openRows, doiOf} = Harvest.kit;
    let id = seed.workID || alexID(c.cursors?.graph?.workID, "W");
    if (!id) {
      if (!seed.doi && !seed.title) invalid("缺少 DOI 或题名");
      // Do not splice filter operators from unusual DOIs into a filter.
      const useDOI = seed.doi && !/[,|!]/.test(seed.doi);
      const lookup = await get(c, works, {
        ...(useDOI ? {filter:"doi:" + seed.doi} : {search:seed.title || seed.doi}),
        select:"id,title,doi", per_page:10
      });
      const candidates = rows(lookup?.results);
      const hit = seed.doi ? candidates.find(x => doiOf(x?.doi) === seed.doi) : exactTitle(candidates, seed.title);
      id = alexID(hit?.id, "W");
      if (!id) invalid("没有找到对应论文");
    }
    // "cites" returns papers that cite the seed; "cited_by" returns papers
    // cited by the seed. Both filters support server-side pagination.
    const key = direction === "citations" ? "cites" : "cited_by";
    const result = await get(c, works, {
      filter:key + ":" + id + ",is_retracted:false", select:workFields,
      sort:"cited_by_count:desc", page, per_page:pageSize
    });
    const n = rows(result?.results).length;
    const count = result?.meta?.count;
    const more = n > 0 && (Number.isFinite(count) ? count > page * pageSize : n === pageSize);
    return {items:openRows(result), more, cursor:{workID:id}};
  }

  async function scholarTrace(c, seed, direction, page) {
    const {get} = Harvest.kit;
    let id = c.cursors?.graph?.paperID;
    if (seed.doi) id = "DOI:" + encodeURIComponent(seed.doi);
    else if (!/^[a-f0-9]{40}$/i.test(id)) {
      if (!seed.title) invalid("缺少 DOI 或题名");
      const lookup = await get(c, scholar + "search", {query:seed.title, fields:"title", limit:10});
      id = exactTitle(rows(lookup?.data), seed.title)?.paperId;
      if (!/^[a-f0-9]{40}$/i.test(id)) invalid("没有找到对应论文");
    }
    const position = c.cursors?.graph?.offset;
    const offset = Number.isSafeInteger(position) && position >= 0 ? position : (page - 1) * pageSize;
    const result = await get(c, scholar + id + "/" + direction, {
      fields:scholarFields, offset, limit:pageSize
    });
    const field = direction === "citations" ? "citingPaper" : "citedPaper";
    const items = rows(result?.data).map(edge => edge?.[field]).filter(x => x?.title).map(x => ({
      source:"Semantic Scholar", title:x.title, date:x.publicationDate, doi:x.externalIds?.DOI,
      pmid:x.externalIds?.PubMed, pmcid:x.externalIds?.PubMedCentral, url:x.url,
      journal:x.journal?.name || x.venue, volume:x.journal?.volume, pages:x.journal?.pages,
      citations:x.citationCount, abstract:x.abstract, pdfs:x.openAccessPdf?.url ? [x.openAccessPdf.url] : [],
      authors:Array.isArray(x.authors) ? x.authors.map(a => a?.name).filter(Boolean) : [],
      kind:Array.isArray(x.publicationTypes) ? x.publicationTypes.join(" ") : ""
    }));
    return {items, more:Number.isSafeInteger(result.next) && result.next > offset,
      cursor:{offset:result.next, paperID:seed.doi ? "" : id}};
  }

  async function trace(c, seed, direction, page = 1) {
    const out = {items:[], sources:[], errors:[], more:false};
    const {clean, doiOf, labelError} = Harvest.kit;
    const target = {
      title:clean(seed?.title).slice(0, 1000), doi:doiOf(seed?.doi), workID:alexID(seed?.workID, "W")
    };
    if (direction !== "references" && direction !== "citations") out.errors.push("请选择参考文献或引用本文的论文");
    if (!Number.isSafeInteger(page) || page < 1) out.errors.push("页码应为正整数");
    if (!target.workID && !target.doi && !target.title) out.errors.push("请选择一篇有题名或 DOI 的论文");
    if (out.errors.length) return out;
    // A fallback provider may have a different order or return partial pages.
    // Never mix offsets across providers, or refetch pages while draining overflow.
    const resume = page > 1 ? c.cursors?.graph : null;
    if (resume?.done) return {...out, next:c.cursors};
    const providers = [["openalex", "OpenAlex", openTrace], ["scholar", "Semantic Scholar", scholarTrace]];
    for (const [id, name, lookup] of providers) {
      if (!c.enabled.has(id) || (resume && resume.provider !== id)) continue;
      try {
        const result = await lookup(c, target, direction, page);
        out.sources.push(name);
        out.items = result.items;
        out.more = result.more;
        out.next = {graph:{provider:id, done:!result.more, ...result.cursor}};
        if (out.items.length || out.more || page > 1) break;
      } catch (e) {
        out.errors.push(name + " · " + labelError(e));
      }
    }
    if (!out.sources.length && !out.errors.length) out.errors.push(resume ? "引用来源已停用，请重新追踪" : "请在检索来源中启用 OpenAlex 或 Semantic Scholar");
    if (!out.next) out.next = {graph:{done:true}};
    return out;
  }

  function issns(value) {
    const numbers = String(value || "").toUpperCase().match(/\b\d{4}[- ]?\d{3}[\dX]\b/g) || [];
    return numbers.map(v => v.slice(0, 4) + "-" + v.slice(-4));
  }
  async function metrics(c, papers) {
    for (const p of papers) p.journalMean = null;
    if (!c.enabled.has("openalex")) return [];
    const {get, labelError} = Harvest.kit;
    const errors = new Set(), byID = new Map(), byISSN = new Map();
    const ids = new Set(), numbers = new Set();
    for (const p of papers) {
      const id = alexID(p.sourceID, "S");
      if (id) ids.add(id);
      else for (const number of issns(p.issn)) numbers.add(number);
    }
    // Two simultaneous requests at most, one request per 40 distinct journal
    // identifiers. Stop scheduling on a throttle or expired search deadline.
    const jobs = [];
    for (const [key, keys] of [["ids.openalex", [...ids]], ["issn", [...numbers]]]) {
      for (let i = 0; i < keys.length; i += 40) jobs.push(key + ":" + keys.slice(i, i + 40).join("|"));
    }
    let stopped = false;
    async function worker() {
      while (!stopped && jobs.length) {
        const filter = jobs.shift();
        try {
          const result = await get(c, sources, {
            filter, select:"id,issn,issn_l,type,summary_stats", per_page:100
          });
          for (const source of rows(result?.results)) {
            if (source?.type && source.type !== "journal") continue;
            const mean = source?.summary_stats?.["2yr_mean_citedness"];
            if (!Number.isFinite(mean) || mean < 0) continue;
            const id = alexID(source.id, "S");
            if (id) byID.set(id, mean);
            for (const value of issns([source.issn_l, source.issn])) byISSN.set(value, mean);
          }
        } catch (e) {
          errors.add("OpenAlex 期刊指标 · " + labelError(e));
          const code = e?.status || e?.xmlhttp?.status;
          if ([401, 403, 429].includes(code) || c.deadline <= Date.now() + 300) stopped = true;
        }
      }
    }
    await Promise.all([worker(), worker()]);
    for (const p of papers) {
      const id = alexID(p.sourceID, "S");
      if (id) p.journalMean = byID.get(id) ?? null;
      else {
        const number = issns(p.issn).find(v => byISSN.has(v));
        p.journalMean = byISSN.get(number) ?? null;
      }
    }
    return [...errors];
  }

  return {trace, metrics};
})();
