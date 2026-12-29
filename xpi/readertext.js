/* Extract text in the active native PDF view. All page indices are zero-based. */
var ReaderText = (() => {
  function active(reader) {
    const inner = reader?._internalReader;
    return inner?._lastView || inner?._primaryView;
  }
  function viewer(reader) { return active(reader)?._iframeWindow?.PDFViewerApplication; }
  function current(reader) {
    return Math.max(0, (viewer(reader)?.pdfViewer?.currentPageNumber || 1) - 1);
  }
  function pageCount(reader) { return viewer(reader)?.pdfDocument?.numPages || 0; }

  async function ready(reader, index) {
    await reader._initPromise;
    const view = active(reader);
    await view?.initializedPromise;
    const pdf = view?._iframeWindow?.PDFViewerApplication?.pdfDocument;
    if (!pdf) throw Error('PDF 尚未加载完成，请稍后重试。');
    if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages)
      throw RangeError('页码超出当前 PDF 范围。');
    return { view, pdf };
  }

  // The native worker sometimes joins two columns on the same baseline.
  // Split wide gaps before trusting its line/paragraph boundaries.
  function lines(chars) {
    const rows = [];
    let row;
    function flush(end) {
      if (row) {
        row.text = row.text.replace(/\0/g, '').replace(/[\ufb00-\ufb06]/g, s => s.normalize('NFKC'))
          .replace(/\s+/g, ' ').trim();
        row.end = end;
        if (row.text) rows.push(row);
        row = null;
      }
    }
    for (const c of chars) {
      const [left, bottom, right, top] = c.rect;
      const size = c.fontSize || (top - bottom) || 10;
      const y = c.baseline ?? bottom;
      // Zotero marks line-end dashes as ignorable, even in identifiers.
      if ((!c.ignorable || c.c === '-') && c.c !== '\u00ad') {
        if (row && (left - row.right > size * 1.6 || row.left - left > size * 1.3 ||
            Math.abs(row.y - y) > Math.max(size, row.size) * .8)) flush(false);
        if (!row) row = { left, right, y, size, text: '', glyphs: [] };
        if (c.c.trim()) row.glyphs.push(c);
        row.right = Math.max(right, row.right);
        row.text += c.c + (c.spaceAfter ? ' ' : '');
      } else if (row && c.c === '\u00ad') {
        row.join = true;
      }
      if (c.lineBreakAfter || c.paragraphBreakAfter) flush(!!c.paragraphBreakAfter);
    }
    flush(true);
    return rows;
  }

  // Keep the glyph geometry until the gutter has been verified. A row can
  // include its number, or the worker can return the number alone.
  function candidate(row, side) {
    const chars = row.glyphs;
    let i = side < 0 ? 0 : chars.length - 1;
    let digits = '', left, right;
    while (chars[i] && /^\d+$/.test(chars[i].c)) {
      const g = chars[i];
      if (digits && (side < 0 ? g.rect[0] - right : left - g.rect[2]) > row.size * .4) break;
      digits = side < 0 ? digits + g.c : g.c + digits;
      if (digits.length > 5) return;
      left = Math.min(left ?? Infinity, g.rect[0]);
      right = Math.max(right ?? -Infinity, g.rect[2]);
      i -= side;
    }
    if (!digits || /^0\d/.test(digits) || /^(?:1[5-9]|20|21)\d\d$/.test(digits)) return;
    const n = Number(digits), next = chars[i];
    if (next) {
      // Ordinary spaces in prose, counts, section numbers and citations do
      // not form a gutter. Require an actual gap in PDF coordinates.
      const gap = side < 0 ? next.rect[0] - right : left - next.rect[2];
      if (gap < row.size * .78) return;
    }
    return { row, side, n, left, right, next };
  }

  function markGutters(rows, box) {
    const labels = [], hidden = new Set();
    if (rows.length < 4 || rows.length > 2500) return {labels, hidden};
    const lo = box?.[0] ?? Math.min(...rows.map(r => r.left));
    const hi = box?.[2] ?? Math.max(...rows.map(r => r.right));
    const band = (hi - lo) * .25;
    for (const side of [-1, 1]) {
      const runs = [];
      for (const row of rows) {
        if (side < 0 ? row.left > lo + band : row.right < hi - band) continue;
        const tag = candidate(row, side);
        if (!tag) continue;
        const match = runs.find(run => {
          const prev = run.at(-1), dy = prev.row.y - row.y;
          const delta = tag.n - prev.n, size = Math.max(7, row.size, prev.row.size);
          return delta >= 1 && delta <= 2 && dy > size * .55 && dy < size * 4.5 * delta &&
            Math.min(Math.abs(tag.left - run[0].left), Math.abs(tag.right - run[0].right)) < size * .45;
        });
        if (match) match.push(tag);
        else runs.push([tag]);
      }
      for (const run of runs) {
        if (run.length < 4 || run.at(-1).n - run[0].n > run.length * 1.25) continue;
        // There must also be text beside the number column. This protects
        // isolated page numbers, tables and axes of plots.
        for (const t of run) {
          if (t.next) t.body = t.row;
          else {
            const same = rows.filter(r => r !== t.row && Math.abs(r.y - t.row.y) < t.row.size * .55 &&
              (side < 0 ? r.left - t.right : t.left - r.right) > t.row.size * .65);
            t.body = side < 0 ? same[0] : same.at(-1);
          }
        }
        const paired = run.filter(t => t.body && /\p{L}/u.test(t.body.text));
        if (paired.length < Math.max(3, run.length * .42)) continue;
        const prose = paired.filter(t => t.body.text.length > 35);
        if (prose.length < 2 && run.length < 8) continue;
        // A column of consecutive, fully punctuated list entries is not
        // enough evidence to erase reference numbers or numbered steps.
        if (paired.length === run.length && paired.every(t => /[.。;；!?]$/.test(t.body.text))) {
          for (const t of paired) {
            if (!t.next) {
              t.body.text = side < 0 ? t.row.text + ' ' + t.body.text : t.body.text + ' ' + t.row.text;
              hidden.add(t.row);
            }
            t.body.entry = true;
          }
          continue;
        }
        for (const t of run) {
          if (t.next) {
            if (side < 0) {
              t.row.left = t.next.rect[0];
              t.row.text = t.row.text.slice(String(t.n).length).trimStart();
            } else {
              t.row.right = t.next.rect[2];
              t.row.text = t.row.text.slice(0, -String(t.n).length).trimEnd();
            }
          } else hidden.add(t.row);
          if (t.body) t.body.number = t.n;
          labels.push({n:t.n, side, body:t.body});
        }
      }
    }
    return {labels, hidden};
  }

  function readingOrder(data) {
    const rows = lines(data.chars).sort((a, b) => b.y - a.y || a.left - b.left);
    const {labels, hidden} = markGutters(rows, data.viewBox);
    const [left, bottom, right, top] = data.viewBox || [];
    if (top > bottom) {
      const height = top - bottom;
      const distance = r => Math.min(r.y - bottom, top - r.y);
      const metadata = rows.filter(r => distance(r) < height * .045 &&
        /(?:www\.|https?:\/\/|doi\s*:|\b10\.\d{4,9}\/)/i.test(r.text) && r.text.length < 160);
      const banner = rows.filter(r => distance(r) < height * .11 &&
        /(?:\b(?:bio|med)rxiv preprint\b|copyright holder for this preprint|not certified by peer review|license to display the preprint)/i.test(r.text));
      for (const r of rows) {
        const centered = Math.abs((r.left + r.right - left - right) / 2) < (right - left) * .08;
        if (r.number !== undefined) continue;
        if ((distance(r) < height * .045 || (labels.length && centered && distance(r) < height * .10)) &&
            /^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(r.text)) hidden.add(r);
        if (metadata.some(m => Math.abs(m.y - r.y) < m.size * .6)) hidden.add(r);
        // Only remove recognizable preprint banners near the page edge.
        if (banner.some(m => Math.abs(m.y-r.y) < m.size * .65 ||
            (Math.abs(m.y-r.y) < m.size * 3.6 && r.size <= m.size * 1.1 &&
            /(?:CC[- ]BY|version posted|license|peer review|preprint|perpetuity|all rights reserved|reuse allowed|doi\s*:)/i.test(r.text)))) hidden.add(r);
      }
    }
    return {rows:rows.filter(r => !hidden.has(r)),labels};
  }

  // Find a repeated right-column margin with text to its left. A line that
  // spans the gutter (e.g. a wide caption) breaks the page into new blocks.
  function columns(rows) {
    if (rows.length < 4 || rows.length > 2500) return [rows];
    const left = Math.min(...rows.map(r => r.left));
    const width = Math.max(...rows.map(r => r.right)) - left;
    const candidates = rows.filter(r => r.left - left > width * .38 && r.left - left < width * .72);
    let best = 1, split;
    for (const r of candidates) {
      const n = candidates.filter(c => Math.abs(c.left - r.left) < r.size).length;
      if (n > best && rows.filter(c => c.right < r.left && c.left < left + width * .25).length >= 2) {
        best = n;
        split = r.left - r.size;
      }
    }
    if (!split) return [rows];
    const blocks = [];
    let a = [], b = [], wide = [];
    for (const r of rows) {
      if (r.left < split && r.right > split) {
        if (a.length || b.length) { blocks.push(a, b); a = []; b = []; }
        wide.push(r);
      } else {
        if (wide.length) { blocks.push(wide); wide = []; }
        (r.left >= split ? b : a).push(r);
      }
    }
    blocks.push(a, b, wide);
    return blocks;
  }

  function connect(head, tail, soft = false) {
    if (!head || !tail) return head || tail;
    if (soft || /[\u3400-\u9fff]$/.test(head) && /^[\u3400-\u9fff]/.test(tail)) return head + tail;
    if (!/[-\u2010\u2011]$/.test(head)) return head + ' ' + tail;
    // Preserve compound words, prefixes and scientific identifiers. Only
    // remove the ASCII dash of a probable typesetting break within a word.
    const compound = /(?:[\p{L}\d]+[-\u2010\u2011]\p{L}+|\b(?:cis|trans|non|pre|post|anti|pro|co|self|single|double|multi|cross|inter|intra|high|low|long|short|cell|type|gene|tissue|species|time|large|small|well|wild|leaf|root|site|light|stress|dose|stage|condition|genome|sequence|protein|RNA|DNA))[-\u2010\u2011]$/iu;
    if (/[a-z]{3,}-$/.test(head) && /^[a-z]/.test(tail) && !compound.test(head) &&
        !/^(?:specific|dependent|independent|related|associated|derived|like|based|mediated|induced|wide|scale|positive|negative)\b/i.test(tail))
      head = head.slice(0,-1);
    return head + tail;
  }

  // Break very long manuscript paragraphs only at sentence boundaries.
  // Never give the translator half a sentence solely to fit the sidebar.
  function chunks(text) {
    if (text.length < 760) return [text];
    const out = [];
    let start = 0;
    for (const hit of text.matchAll(/[.!?。！？]["”’)]*(?:\s+(?=[A-Z“"(\d])|(?=[\u3400-\u9fff]))/gu)) {
      const end = hit.index + hit[0].length;
      if (end - start < 350 || text.length - end < 140) continue;
      if (/\b(?:figs?|eqs?|dr|prof|vs|no|al|[A-Z])\.$/i.test(text.slice(0,end).trimEnd())) continue;
      out.push(text.slice(start,end).trim());
      start = end;
    }
    out.push(text.slice(start).trim());
    return out;
  }

  function paragraphsInBlock(rows) {
    const result = [];
    const margin = rows.reduce((max, r) => Math.max(max, r.right), -Infinity);
    // The native paragraph flag may be set on *every* double-spaced line.
    // Learn the line spacing from full-width prose, never from blank rows.
    const gaps = [];
    for (let i = 1; i < rows.length; ++i) {
      const prev = rows[i-1], dy = (prev.y - rows[i].y) / prev.size;
      if (prev.text.length > 35 && dy >= .85 && dy <= 3.2 && Math.abs(prev.left - rows[i].left) < prev.size)
        gaps.push(dy);
    }
    gaps.sort((a,b) => a-b);
    const rhythm = gaps.length >= 3 ? gaps[Math.floor(gaps.length / 2)] : 0;
    const hanging = rows.filter((r,i) => i && r.number !== undefined && r.left > rows[i-1].left + r.size).length >= 4 &&
      rows.filter(r => /\b(?:19|20)\d\d\w?\b/.test(r.text)).length >= 3;
    let prev;
    for (const row of rows) {
      const numbered = prev?.number !== undefined && row.number !== undefined;
      const dy = prev && (prev.y - row.y) / prev.size;
      const shortLine = prev && margin - prev.right > prev.size * 3;
      const heading = prev && /^(?:abstract|summary|key\s*words?|highlights|introduction|results|discussion|conclusions?|references|figure legends|materials and methods|methods|acknowledg[e]?ments?|funding|author contributions?|conflict(?:s)? of interest|accession numbers|abbreviations|running title|authors list|corresponding author)\s*[:.]?$/i.test(prev.text);
      const indent = prev && (row.left - prev.left) / row.size;
      const split = !prev || row.entry || heading || (numbered && row.number !== prev.number + 1) ||
        (shortLine && (prev.end || (numbered && /[.!?。！？:：]$/.test(prev.text)))) ||
        dy < .5 || dy > (numbered ? 3.4 : Math.max(1.85, rhythm * 1.25)) ||
        (hanging ? indent < -1.1 : indent > 1.1) || row.size > prev.size * 1.25 ||
        prev.size > row.size * 1.25 || (numbered && /^(?:Supplementary\s+)?(?:Table|Figure)\s+\w*\d+[.:]\s/i.test(row.text));
      row.start = split;
      if (split) result.push(row.text);
      else result[result.length - 1] = connect(result.at(-1), row.text, prev.join);
      prev = row;
    }
    return rows.some(r => r.number !== undefined) ? result.flatMap(chunks) : result;
  }

  async function layout(reader, pageIndex) {
    const { view, pdf } = await ready(reader, pageIndex);
    // The PDF worker needs an object cloned into the reader's compartment.
    const data = view._pdfPages?.[pageIndex] ||
      await pdf.getPageData(Components.utils.cloneInto({ pageIndex }, view._iframeWindow));
    const {rows, labels} = readingOrder(data);
    const texts = columns(rows).flatMap(paragraphsInBlock);
    return {texts, labels};
  }
  async function paragraphs(reader, pageIndex) {
    return (await layout(reader, pageIndex)).texts;
  }

  // Clean only the supplied selection. PDF text outside that selection
  // provides evidence for line numbers, never additional text to translate.
  async function selection(reader, pageIndex, text) {
    const raw = text.trim();
    if (!raw) return [];
    let page;
    try { page = await layout(reader, pageIndex); } catch { return [raw]; }
    if (!page.labels.length) return [raw];
    const source = raw.replace(/[\ufb00-\ufb06]/g, s => s.normalize('NFKC')).replace(/\s+/g,' ').trim();
    const markers = new Map(page.labels.map(label => [label.n, label]));
    if (/^\d+$/.test(source) && markers.has(Number(source)) && !markers.get(Number(source)).body) return [];
    const matches = [];
    for (const token of source.matchAll(/(?:^|(?<=[\s\-\u2010\u2011]))\d{1,5}(?=\s|$)/g)) {
      const label = markers.get(Number(token[0]));
      if (!label || token[0] !== String(label.n)) continue;
      const start = token.index, end = start + token[0].length;
      const after = source.slice(end).trimStart(), before = source.slice(0,start).trimEnd();
      const body = label.body?.text;
      if (body) {
        const preceding = label.side > 0;
        const piece = preceding ? before : after;
        const size = Math.min(20, piece.length, body.length);
        if (!size) {
          const neighbor = markers.get(label.n + (preceding ? 1 : -1))?.body?.text;
          if (!neighbor || (preceding ? !after.startsWith(neighbor.slice(0,18)) : !before.endsWith(neighbor.slice(-18)))) continue;
        } else if (preceding ? !piece.endsWith(body.slice(-size)) : !piece.startsWith(body.slice(0,size))) continue;
      }
      matches.push({label,start,end});
    }
    const hits = new Set(matches.filter(m => m.label.body).map(m => m.label.n));
    const parts = [];
    let cursor = 0, prev;
    function append(piece) {
      if (!piece) return;
      if (!parts.length || prev?.body?.start || !prev?.body) parts.push(piece);
      else parts[parts.length - 1] = connect(parts.at(-1), piece);
    }
    for (const {label,start,end} of matches) {
      if (!label.body && !hits.has(label.n-1) && !hits.has(label.n+1)) continue;
      append(source.slice(cursor,start).trim());
      cursor = end;
      prev = label.side < 0 ? label : markers.get(label.n+1);
    }
    append(source.slice(cursor).trim());
    if (!cursor) return [raw];
    return parts.flatMap(chunks);
  }

  async function gotoPage(reader, pageIndex) {
    await ready(reader, pageIndex);
    await reader.navigate({ pageIndex });
  }
  return { current, pageCount, paragraphs, gotoPage, selection };
})();
