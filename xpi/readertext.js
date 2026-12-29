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
        if (row && (left - row.right > size * 1.6 ||
            Math.abs(row.y - y) > Math.max(size, row.size) * .8)) flush(false);
        if (!row) row = { left, right, y, size, text: '' };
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

  function readingOrder(data) {
    const rows = lines(data.chars).sort((a, b) => b.y - a.y || a.left - b.left);
    const [, bottom, , top] = data.viewBox || [];
    if (!(top > bottom)) return rows;
    // Restrict running-matter detection to narrow edge bands. Preserve
    // short titles, numbered sections and DOI links in the article body.
    const edge = rows.filter(r => Math.min(r.y - bottom, top - r.y) < (top - bottom) * .045);
    const metadata = edge.filter(r =>
      /(?:www\.|https?:\/\/|doi\s*:|\b10\.\d{4,9}\/)/i.test(r.text) && r.text.length < 160);
    const hidden = new Set(edge.filter(r => /^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(r.text) ||
      metadata.some(m => Math.abs(m.y - r.y) < m.size * .6)));
    return rows.filter(r => !hidden.has(r));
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

  function join(prev, row) {
    if (prev.join || /[\u3400-\u9fff]$/.test(prev.text) && /^[\u3400-\u9fff]/.test(row.text)) return '';
    if (/[-\u2010\u2011]$/.test(prev.text)) return '';
    return ' ';
  }
  function paragraphsInBlock(rows) {
    const result = [];
    const margin = rows.reduce((max, r) => Math.max(max, r.right), -Infinity);
    let prev;
    for (const row of rows) {
      const dy = prev && prev.y - row.y;
      // Superscripts and inline font changes trigger spurious native
      // paragraph breaks on otherwise full, regularly spaced lines.
      const shortLine = prev && margin - prev.right > prev.size * 3;
      if (!prev || (prev.end && shortLine) || dy < row.size * .5 || dy > prev.size * 1.85 ||
          row.left > prev.left + 1.1 * row.size || row.size > prev.size * 1.25 ||
          prev.size > row.size * 1.25) {
        result.push(row.text);
      } else {
        // Prefer native ignorable flags. If a literal line-end hyphen
        // remains, keep compound identifiers such as H2B-YFP intact.
        if (/[a-z]{3,}-$/.test(prev.text) && /^[a-z]/.test(row.text))
          result[result.length - 1] = result.at(-1).slice(0, -1);
        result[result.length - 1] += join(prev, row) + row.text;
      }
      prev = row;
    }
    return result;
  }

  async function paragraphs(reader, pageIndex) {
    const { view, pdf } = await ready(reader, pageIndex);
    // getPageData passes parameters to a PDF worker via structured clone.
    // An object from the chrome sandbox would produce a DataCloneError.
    const data = view._pdfPages?.[pageIndex] ||
      await pdf.getPageData(Components.utils.cloneInto({ pageIndex }, view._iframeWindow));
    return columns(readingOrder(data)).flatMap(paragraphsInBlock);
  }

  async function gotoPage(reader, pageIndex) {
    await ready(reader, pageIndex);
    await reader.navigate({ pageIndex });
  }
  return { current, pageCount, paragraphs, gotoPage };
})();
