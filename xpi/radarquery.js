/* Query syntax and local evidence matching for the interactive literature radar.
 * This module is pure: no network, settings, library reads or API credentials.
 */
var RadarQuery = (() => {
  "use strict";
  const han = /\p{Script=Han}/u;
  const word = /[\p{L}\p{N}]/u;
  const unique = xs => [...new Set(xs.filter(Boolean))];
  function normalize(value, keepStar = false) {
    return String(value ?? "").normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
      .replace(/\bc[\s\p{Pd}]+([34])(?!\d)/gu, "c$1")
      .replace(keepStar ? /[^\p{L}\p{N}*]+/gu : /[^\p{L}\p{N}]+/gu, " ")
      .replace(/(\p{Script=Han}+)/gu, " $1 ").replace(/\s+/g, " ").trim();
  }

  // Longest matching Chinese terms make unspaced questions usable offline.
  // The first English term is the direct translation. Broader alternatives
  // are reserved for smart mode. Unrecognized scientific names are retained.
  const terms = [
    ["C4植物", "C4 plants", "C4 photosynthesis", "C4 grasses", "C4"],
    ["C3植物", "C3 plants", "C3 photosynthesis", "C3"],
    ["C4光合作用|C4光合", "C4 photosynthesis", "C4 photosynthetic", "C4 plants", "C4"],
    ["维管束鞘细胞|维管束鞘|束鞘细胞|束鞘", "bundle sheath", "bundle sheath cells", "bundle sheath cell"],
    ["叶肉细胞|叶肉", "mesophyll", "mesophyll cells"],
    ["光合作用|光合", "photosynthesis", "photosynthetic"],
    ["细胞类型特异性基因表达|细胞特异性基因表达|特异性基因表达|细胞特异性表达|特异性表达",
      "cell specific gene expression", "cell type specific expression", "cell specific expression", "gene expression", "cell type specificity"],
    ["细胞类型特异性|细胞特异性", "cell type specificity", "cell specific", "cell type specific"],
    ["基因表达", "gene expression", "transcriptional regulation", "gene regulation"],
    ["顺式调控元件|顺式作用元件|顺式元件", "cis regulatory element", "cis element", "cis regulation", "cis regulatory", "promoter", "enhancer"],
    ["顺式调控", "cis regulatory", "cis regulation", "cis element", "promoter", "enhancer"],
    ["启动子", "promoter", "promoter region"], ["增强子", "enhancer"],
    ["染色质可及性|染色质开放性", "chromatin accessibility", "open chromatin"],
    ["转录因子", "transcription factor"], ["转录调控", "transcriptional regulation", "transcription regulation"],
    ["空间转录组学|空间转录组", "spatial transcriptomics", "spatial transcriptome"],
    ["单细胞转录组学|单细胞转录组", "single cell transcriptomics", "single cell RNA sequencing", "scRNA seq"],
    ["单细胞", "single cell", "single cell transcriptomics", "scRNA seq"],
    ["单核", "single nucleus", "snRNA seq"], ["多组学", "multiomics", "multi omics", "multiome"],
    ["基因组组装", "genome assembly", "genome assemblies"], ["组装", "assembly"],
    ["基因组", "genome", "genomic"], ["趋同演化|趋同进化", "convergent evolution"],
    ["演化|进化", "evolution", "evolutionary"], ["共线性", "synteny", "collinearity"],
    ["光保护", "photoprotection", "photoprotective"], ["黄酮醇", "flavonol"], ["黄酮", "flavonoid"],
    ["叶绿体", "chloroplast"], ["叶绿素", "chlorophyll"], ["叶片", "leaf", "leaves"],
    ["虚拟细胞", "virtual cell"], ["大语言模型", "large language model", "LLM"],
    ["深度学习", "deep learning"], ["机器学习", "machine learning"], ["人工智能", "artificial intelligence", "AI"],
    ["木薯", "cassava", "Manihot esculenta"], ["水稻", "rice", "Oryza sativa"],
    ["玉米", "maize", "Zea mays"], ["拟南芥", "Arabidopsis", "Arabidopsis thaliana"],
    ["高粱", "sorghum", "Sorghum bicolor"], ["禾本科", "Poaceae", "grasses"],
    ["小麦", "wheat", "Triticum aestivum"], ["大豆", "soybean", "Glycine max"],
    ["番茄", "tomato", "Solanum lycopersicum"], ["植物", "plant", "plants"]
  ];
  const direct = new Map(), concepts = new Map();
  for (const [aliases, ...translations] of terms) {
    const en = unique(translations.map(t => normalize(t)));
    const zh = aliases.split("|").map(t => normalize(t));
    for (const key of zh) direct.set(key, en[0]);
    for (const key of [...zh, en[0]]) concepts.set(key, [...en, ...zh]);
  }
  const keys = [...concepts.keys()].sort((a, b) => b.length - a.length);
  const filler = /^(?:研究进展|相关研究|最新研究|研究现状|研究|机制|关于|论文|文献|及其|及|和|与|的|如何|有哪些|在|中)/u;
  const stops = new Set(["of", "the", "a", "an", "to", "for", "in", "on", "and", "with", "by", "from"]);

  function atom(aliases, plural = false) {
    const labels = unique(aliases.map(t => normalize(t, true)));
    if (!labels.length || labels.some(t => !word.test(t))) throw Error("关键词需要包含文字或数字。");
    const checks = labels.map(key => {
      const pieces = key.split(" ");
      if (pieces.some(p => !word.test(p) || p.split("*").length > 2))
        throw Error("每个词最多使用一个 *，例如 photo*。");
      const start = han.test(key[0]) ? "" : " ";
      const end = han.test(key.at(-1)) ? "" : " ";
      const optionalS = plural && /[a-z]$/.test(key) && !key.endsWith("s") && !key.includes("*");
      if (!key.includes("*") && !optionalS) {
        const needle = start + key + end;
        return text => text.includes(needle);
      }
      // Only normalized letters, numbers, spaces and a single star per word
      // reach this regex. A star never spans whitespace or punctuation.
      const re = new RegExp(start + key.replaceAll("*", "[\\p{L}\\p{N}]*") + (optionalS ? "s?" : "") + end, "u");
      return text => re.test(text);
    });
    return {kind:"term", labels, test:text => checks.some(check => check(text))};
  }
  function literal(key, plural = false) {
    return atom([direct.get(key) || key, key], plural);
  }
  function segment(input, smart) {
    let rest = normalize(input, true);
    const result = [], seen = new Set();
    function push(key, aliases) {
      if (!seen.has(key)) {
        result.push(smart ? atom(aliases, true) : literal(key));
        seen.add(key);
      }
    }
    while (rest) {
      const key = keys.find(k => (smart || han.test(k)) && rest.startsWith(k) &&
        (han.test(k.at(-1)) || rest.length === k.length || rest[k.length] === " "));
      if (key) {
        push(key, concepts.get(key));
        rest = rest.slice(key.length).trimStart();
        continue;
      }
      if (smart && filler.test(rest)) {
        rest = rest.replace(filler, "").trimStart();
        continue;
      }
      // Keep unknown words together. Stop before another known Han phrase.
      let n = rest.indexOf(" ");
      if (n < 0) n = rest.length;
      if (han.test(rest[0])) {
        for (let i = 1; i < n; i++) {
          if (keys.some(k => han.test(k[0]) && rest.startsWith(k, i))) {
            n = i;
            break;
          }
        }
      }
      let raw = rest.slice(0, n);
      if (smart && han.test(raw)) raw = raw.replace(/(?:及其|及|与|和|的|在|中)$/u, "");
      if (raw && (!smart || !stops.has(raw))) push(raw, [raw]);
      rest = rest.slice(n).trimStart();
    }
    if (!result.length && normalize(input, true)) return [literal(normalize(input, true))];
    return result;
  }

  function combine(kind, children) {
    if (!children.length) throw Error("请填写有效的检索词。");
    if (children.length === 1) return children[0];
    return {kind, children:children.flatMap(c => c.kind === kind ? c.children : [c])};
  }
  function negate(child) {
    return child.kind === "not" ? child.child : {kind:"not", child};
  }
  function matches(node, text) {
    if (node.kind === "not") return !matches(node.child, text);
    if (node.kind === "term") return node.test(text);
    return node.kind === "and" ? node.children.every(c => matches(c, text))
      : node.children.some(c => matches(c, text));
  }
  function fraction(node, text, negative = false) {
    if (node.kind === "not") return fraction(node.child, text, !negative);
    if (node.kind === "term") return negative ? null : Number(node.test(text));
    const values = node.children.map(c => fraction(c, text, negative)).filter(x => x !== null);
    if (!values.length) return null;
    return (node.kind === "or") !== negative ? Math.max(...values) : values.reduce((a, b) => a + b, 0) / values.length;
  }
  function positives(node, negative = false) {
    if (node.kind === "not") return positives(node.child, !negative);
    if (node.kind === "term") {
      if (negative) return [];
      const en = node.labels.filter(k => !han.test(k));
      return [en.length ? en : node.labels.slice()];
    }
    const groups = node.children.flatMap(c => positives(c, negative));
    return (node.kind === "or") !== negative && groups.length ? [unique(groups.flat())] : groups;
  }
  function render(node, prefix, suffix) {
    if (node.kind === "not") return "NOT " + render(node.child, prefix, suffix);
    const join = (items, logic) => items.length === 1 ? items[0] : "(" + items.join(" " + logic + " ") + ")";
    if (node.kind === "term") {
      const labels = node.labels.map(k => prefix + (k.includes("*") && !k.includes(" ") ? k : '"'+k+'"') + suffix);
      return join(labels, "OR");
    }
    const parts = node.children.map(c => render(c, prefix, suffix));
    if (node.kind === "and" && suffix === "[tiab]") {
      // In PubMed NOT is binary. Place excluded terms after all inclusions.
      const include = parts.filter(p => !p.startsWith("NOT "));
      const exclude = parts.filter(p => p.startsWith("NOT "));
      if (include.length && exclude.length) return "(" + join(include, "AND") + " " + exclude.join(" ") + ")";
    }
    return join(parts, node.kind.toUpperCase());
  }
  function compile(root, partial = false) {
    const clauses = positives(root);
    if (!clauses.length) throw Error("请至少提供一个不带 NOT 的正向关键词。");
    const coverage = text => fraction(root, " " + normalize(text) + " ") ?? 0;
    return {
      clauses,
      aliases:partial?(root.children||[root]).map(node=>node.labels||[]):[],
      match:text => partial ? coverage(text) >= 0.5 : matches(root, " " + normalize(text) + " "),
      coverage, titleScore:coverage,
      expression:(prefix = "", suffix = "") => render(root, prefix, suffix)
    };
  }

  function inputString(value) {
    if (typeof value !== "string" || !value.trim()) throw Error("请填写检索词。");
    if (value.length > 600) throw Error("检索式过长，请缩短到 600 字符以内。");
    return value.normalize("NFKC").replace(/[“”„「」]/gu, '"').trim();
  }
  function tokenize(text) {
    const tokens = [];
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (/[\s,;、]/u.test(ch)) {i++;continue}
      if (ch === "(" || ch === ")") {tokens.push({kind:ch});i++;continue}
      if (ch === '"') {
        const end = text.indexOf('"', i + 1);
        if (end < 0) throw Error("短语缺少结束双引号。");
        const key = normalize(text.slice(i + 1, end), true);
        if (!key) throw Error("双引号内需要填写短语。");
        tokens.push(literal(key));
        i = end + 1;
        continue;
      }
      let end = i + 1;
      while (end < text.length && !/[\s,;、()"]/u.test(text[end])) end++;
      const word = text.slice(i, end);
      if (/^(?:and|or|not)$/i.test(word)) tokens.push({kind:word.toLowerCase()});
      else if (han.test(word)) tokens.push({kind:"operand", value:combine("and", segment(word, false))});
      else tokens.push(atom([word]));
      i = end;
    }
    if (tokens.length > 120) throw Error("检索条件过多，请精简到 120 项以内。");
    return tokens;
  }
  function parse(value) {
    const tokens = tokenize(inputString(value));
    let pos = 0;
    const peek = () => tokens[pos]?.kind;
    const take = kind => peek() === kind ? tokens[pos++] : null;
    function unary(depth) {
      if (depth > 14) throw Error("括号或 NOT 嵌套过多，请简化检索式。");
      if (take("not")) return negate(unary(depth + 1));
      if (take("(")) {
        if (peek() === ")") throw Error("括号内不能为空。");
        const inside = either(depth + 1);
        if (!take(")")) throw Error("检索式缺少右括号。");
        return inside;
      }
      const token = tokens[pos];
      if (!token || ["and", "or", ")"].includes(token.kind))
        throw Error("运算符前后缺少检索词，或括号不匹配。");
      pos++;
      return token.value || token;
    }
    function sequence(depth) {
      const children = [unary(depth)];
      while (peek() && peek() !== "or" && peek() !== ")") {
        take("and"); // Consecutive terms imply AND.
        children.push(unary(depth));
      }
      return combine("and", children);
    }
    function either(depth) {
      const children = [sequence(depth)];
      while (take("or")) children.push(sequence(depth));
      return combine("or", children);
    }
    const root = either(0);
    if (pos !== tokens.length) throw Error("检索式中有多余的右括号。");
    return compile(root);
  }

  function smart(value, plan) {
    const text = inputString(value);
    // Explicit operators and exact phrases are never weakened by expansion.
    if (/["*()]|\b(?:and|or|not)\b/i.test(text))
      return parse(text);
    const groups = [];
    const seen = new Set();
    if (Array.isArray(plan?.groups)) {
      for (const group of plan.groups.slice(0, 12)) {
        if (!Array.isArray(group?.terms)) continue;
        const aliases = unique(group.terms.filter(t => typeof t === "string" && t.length <= 120)
          .map(t => normalize(t))).slice(0, 12);
        if (!aliases.length) continue;
        const signature = aliases.slice().sort().join("|");
        if (seen.has(signature)) continue;
        seen.add(signature);
        if (typeof group.label === "string" && han.test(group.label) && group.label.length <= 60) aliases.push(group.label);
        groups.push(atom(aliases, true));
      }
    }
    return compile(combine("and", groups.length ? groups : segment(text, true)), true);
  }

  function topic(row) {
    const raw = Array.isArray(row?.terms) ? row.terms : String(row?.terms || "").split(/[,，、;；\r\n]+/u);
    const normalized = unique(raw.map(t => normalize(t, true)));
    if (!normalized.length) throw Error("所选主题尚无关键词，请先设置主题。");
    return compile(combine("or", normalized.map(key => literal(key, true))));
  }

  return {parse, smart, topic, normalize:value => normalize(value)};
})();
