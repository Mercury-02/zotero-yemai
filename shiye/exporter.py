"""In-memory export of plain-text drafts and their selected source passages."""

from __future__ import annotations

from html import escape
from html.parser import HTMLParser
from io import BytesIO
import re
from unicodedata import east_asian_width
from zipfile import ZipFile, ZIP_DEFLATED


_INVALID = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")
_CITATION = re.compile(r"\[([0-9]+)\]")
_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PKG = "http://schemas.openxmlformats.org/package/2006"
_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'


def _clean(value):
    value = "" if value is None else str(value)
    return _INVALID.sub("\ufffd", value.replace("\r\n", "\n").replace("\r", "\n"))


def _line(value):
    return _clean(value).replace("\n", " ").replace("\t", " ").strip()


def _sources(refs):
    """Use caller's citation numbers and order. Never put raw input in attributes."""
    result = {}
    for ref in refs:
        number = _line(ref["number"])
        if number in result or not re.fullmatch("[0-9]{1,24}", number):
            continue
        name = _line(ref.get("name")) or "未命名资料"
        location = _line(ref.get("location"))
        result[number] = (name, location, _clean(ref.get("text")))
    return result


def _paragraphs(body):
    for line in _clean(body).split("\n"):
        if line.startswith("##") and not line.startswith("###") and line[2:].strip():
            yield "Heading2", line[2:].lstrip()
        else:
            yield "Normal", line


def _inline(line, sources, plain, link):
    parts = []
    start = 0
    for match in _CITATION.finditer(line):
        number = match[1]
        if number not in sources:
            continue
        if start < match.start():
            parts.append(plain(line[start:match.start()]))
        parts.append(link(number))
        start = match.end()
    if start < len(line):
        parts.append(plain(line[start:]))
    return "".join(parts)


def _markdown(text):
    # Treat pasted Markdown, images, and HTML as literal content.
    text = escape(text, quote=False)
    text = re.sub(r"([\\*_~\x60\[\]|])", r"\\\1", text)
    text = re.sub(r"^(\s*)([#+=-])", r"\1\\\2", text)
    return re.sub(r"^(\s*[0-9]+)([.)])(?=\s)", r"\1\\\2", text)


def _md_link(number):
    return f"[[{number}]](#ref-{number})"


def render_markdown(title: str, body: str, refs: list[dict]) -> str:
    """Render CommonMark with fragment links and an excerpt for every source."""
    sources = _sources(refs)
    blocks = ["# " + _markdown(_line(title) or "未命名文稿")]
    for style, line in _paragraphs(body):
        prefix = "## " if style == "Heading2" else ""
        blocks.append(prefix + _inline(line, sources, _markdown, _md_link))
    if sources:
        blocks.append("## 引用来源")
        by_number={str(r.get("number")):r for r in refs}
        for number, (name, location, text) in sources.items():
            meta = by_number.get(number,{}).get("source") or {}
            desc = " · ".join(_line(meta.get(k)) for k in ("authors","date","title","journal","doi") if meta.get(k))
            label = f'<a id="ref-{number}"></a>**[{number}] {_markdown(desc or name)}**'
            if location:
                label += " · " + _markdown(location)
            key = str(meta.get('key',''))
            page = re.fullmatch(r"第\s*(\d+)\s*页", location)
            if re.fullmatch(r'[A-Z0-9]{8}',key) and page:
                label += f"　[打开 Zotero 原页](zotero://open-pdf/library/items/{key}?page={int(page[1])})"
            blocks.append(label)
            if text:
                blocks.append("  \n".join("> " + _markdown(s) for s in text.split("\n")))
    return "\n\n".join(blocks).rstrip("\n") + "\n"


def _run(text, properties=""):
    # A Word line break or tab belongs inside a run, outside w:t.
    content = f'<w:t xml:space="preserve">{escape(text, quote=False)}</w:t>'
    for char, tag in (("\t", "tab"), ("\n", "br")):
        content = content.replace(char, f'</w:t><w:{tag}/><w:t xml:space="preserve">')
    props = f"<w:rPr>{properties}</w:rPr>" if properties else ""
    return f"<w:r>{props}{content}</w:r>"


_BAD_STYLE = "引文格式与文稿不匹配，请核对引用或重新选择样式。"
_HTML_TAGS = {"b": "b", "strong": "b", "i": "i", "em": "i", "sup": "sup",
              "sub": "sub", "sc": "sc", "u": "u"}
_RUN_TAGS = {
    "b": "<w:b/>", "i": "<w:i/>", "sc": "<w:smallCaps/>",
    "u": '<w:u w:val="single"/>',
    "sup": '<w:vertAlign w:val="superscript"/>',
    "sub": '<w:vertAlign w:val="subscript"/>',
}
_IGNORE = {"style", "script", "object", "iframe", "svg", "noscript", "template", "head"}
_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link",
         "meta", "param", "source", "track", "wbr"}
_SPACE = re.compile(r"[^\S\r\n]*")
_LOCAL_PATH = re.compile(r"(?<![\w:/])(?:file:[\\/]|[a-z]:[\\/]|\\\\|/(?:users|home|tmp|private)/)", re.I)
_CSS_FLAGS = {
    "font-weight": ("b", ("bold", "bolder", "600", "700", "800", "900")),
    "font-style": ("i", ("italic", "oblique")),
    "font-variant": ("sc", ("small-caps",)),
    "text-decoration": ("u", ("underline",)),
}


def _check(condition):
    if not condition:
        raise ValueError(_BAD_STYLE)


def _flags(parent, tag, attrs):
    """Translate only CSL's inline emphasis. Never transfer arbitrary CSS or XML."""
    flags = set(parent)
    if tag in _HTML_TAGS:
        if tag in ("sup", "sub"):
            flags.difference_update(("sup", "sub"))
        flags.add(_HTML_TAGS[tag])
    if tag in ("span", "div", "i", "b", "em", "strong"):
        if "small-caps" in (attrs.get("class") or "").split():
            flags.add("sc")
        for declaration in (attrs.get("style") or "").lower().split(";"):
            prop, _, value = declaration.partition(":")
            prop, value = prop.strip(), value.strip()
            if prop == "vertical-align" and value in ("super", "sub", "baseline"):
                flags.difference_update(("sup", "sub"))
                if value != "baseline":
                    flags.add("sup" if value == "super" else "sub")
            elif prop in _CSS_FLAGS:
                key, options = _CSS_FLAGS[prop]
                if value in options:
                    flags.add(key)
                elif value in ("normal", "none", "400"):
                    flags.discard(key)
    return frozenset(flags)


class _CSLHTML(HTMLParser):
    """Read formatted text and the optional two-field split, never HTML itself."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = [("", frozenset(), False)]
        self.parts = []
        self.margin = False
        self.break_before = False

    def handle_starttag(self, tag, attrs):
        _, flags, hidden = self.stack[-1]
        if tag in _VOID:
            if tag == "br" and not hidden:
                self.break_before = True
            return
        _check(len(self.stack) < 80)
        attrs = dict(attrs)
        hidden = hidden or tag in _IGNORE
        self.stack.append((tag, _flags(flags, tag, attrs), hidden))
        if tag == "div" and not hidden:
            classes = (attrs.get("class") or "").split()
            if "csl-left-margin" in classes:
                self.margin = True
            elif "csl-right-inline" in classes and self.margin:
                self._separator("\t")
            elif "csl-block" in classes or "csl-indent" in classes:
                self.break_before = True

    def handle_endtag(self, tag):
        for pos in range(len(self.stack)-1, 0, -1):
            if self.stack[pos][0] == tag:
                del self.stack[pos:]
                return

    def _separator(self, sep):
        self.break_before = False
        while self.parts:
            text, flags = self.parts[-1]
            if text.rstrip():
                self.parts[-1] = (text.rstrip(), flags)
                self.parts.append((sep, frozenset()))
                break
            self.parts.pop()

    def handle_data(self, data):
        _, flags, hidden = self.stack[-1]
        if hidden:
            return
        data = re.sub(r"[ \t\n\r\f]+", " ", _clean(data))
        if self.break_before:
            self._separator("\n")
        if not self.parts or self.parts[-1][0].endswith((" ", "\t", "\n")):
            data = data.lstrip(" ")
        if data:
            self.parts.append((data, flags))


def _parse_html(value):
    _check(isinstance(value, str) and 0 < len(value) <= 128_000)
    parser = _CSLHTML()
    try:
        parser.feed(value)
        parser.close()
    except (AssertionError, ValueError) as exc:
        raise ValueError(_BAD_STYLE) from exc
    while parser.parts and not parser.parts[-1][0].strip():
        parser.parts.pop()
    _check(parser.parts)
    text, flags = parser.parts[-1]
    parser.parts[-1] = (text.rstrip(), flags)
    _check(not _LOCAL_PATH.search("".join(s for s, _ in parser.parts)))
    return parser.parts


def _rich(parts):
    return "".join(_run(text, "".join(xml for key, xml in _RUN_TAGS.items() if key in flags))
                   for text, flags in parts)


def _number(value):
    _check(type(value) in (int, str) and re.fullmatch(r"[1-9][0-9]{0,23}", str(value)))
    return str(value)


def _basic(ref):
    """Unstyled bibliography only. Excerpts and local lookup data stay in the app."""
    meta = ref.get("source")
    if not isinstance(meta, dict):
        meta = {}

    def field(value):
        if type(value) not in (str, int, float):
            return ""
        text = _line(value)
        return "" if _LOCAL_PATH.search(text) or text.startswith(("/", "\\", "../", "./")) else text

    raw_name = ref.get("name")
    name = field(re.split(r"[/\\]", raw_name)[-1]) if isinstance(raw_name, str) else ""
    name = re.sub(r"\.(pdf|docx?|txt|md|epub|html?)$", "", name, flags=re.I)
    title = field(meta.get("title")) or name or "未命名资料"
    data = [field(meta.get("authors")), field(meta.get("date")), title,
            field(meta.get("journal")), field(meta.get("doi"))]
    return " · ".join(v for v in data if v)


def _bibliography(refs, formatted):
    _check(isinstance(refs, (list, tuple)))
    by_number = {}
    for ref in refs:
        _check(isinstance(ref, dict))
        number = _number(ref.get("number"))
        _check(number not in by_number)
        by_number[number] = ref
    if formatted is None:
        empty = frozenset()
        entries = [(n, [(f"[{n}]", empty), ("\t", empty), (_basic(ref), empty)])
                   for n, ref in by_number.items()]
        return entries, {n: n for n in by_number}
    _check(isinstance(formatted, dict) and isinstance(formatted.get("citations"), list))
    rows = formatted.get("bibliography")
    _check(isinstance(rows, list) and len(rows) <= len(by_number))
    entries, mapping = [], {}
    for row in rows:
        _check(isinstance(row, dict))
        target = _number(row.get("target"))
        numbers = row.get("numbers", [target])
        _check(isinstance(numbers, list) and numbers and _number(numbers[0]) == target)
        for raw in numbers:
            number = _number(raw)
            _check(number in by_number and number not in mapping)
            mapping[number] = target
        entries.append((target, _parse_html(row.get("html"))))
    # One work may subsume several passages. Every cited passage must be covered
    # exactly once, including when the style reorders or combines references.
    _check(mapping.keys() == by_number.keys())
    return entries, mapping


def _word_link(target, content):
    return f'<w:hyperlink w:anchor="ref_{target}">{content}</w:hyperlink>'


def _clusters(line, mapping):
    start, end, numbers = 0, 0, []
    for m in _CITATION.finditer(line):
        if m[1] not in mapping:
            continue
        if numbers and not _SPACE.fullmatch(line[end:m.start()]):
            yield start, end, numbers
            numbers = []
        if not numbers:
            start = m.start()
        end = m.end()
        numbers.append(m[1])
    if numbers:
        yield start, end, numbers


def _citation_runs(numbers, mapping, citations):
    if citations is None:
        return "".join(_word_link(n, _run(f"[{n}]")) for n in numbers), False
    item = next(citations, None)
    _check(isinstance(item, dict) and isinstance(item.get("numbers"), list))
    _check([_number(n) for n in item["numbers"]] == numbers)
    target = _number(item.get("target"))
    _check(target == mapping[numbers[0]])
    parts = _parse_html(item.get("html"))
    raised = all("sup" in flags or not re.search(r"[^\W_]", text.strip("¹²³⁰⁴⁵⁶⁷⁸⁹"))
                 for text, flags in parts)
    return _word_link(target, _rich(parts)), raised


def _citation_line(line, mapping, citations):
    chunks = []
    cursor = 0
    for start, end, numbers in _clusters(line, mapping):
        label, raised = _citation_runs(numbers, mapping, citations)
        before = line[cursor:start]
        # Preserve intentional indentation. Attach superscripts to the preceding
        # word, and use one space for an inline citation following Western text.
        if before.strip():
            before = before.rstrip()
            previous = before[-1]
            if (not raised and east_asian_width(previous) not in "WF"
                    and (previous.isalnum() or previous in ".,:;!?)%]”’")):
                before += " "
        if before:
            chunks.append(_word_plain(before))
        chunks.append(label)
        cursor = _SPACE.match(line, end).end()
        if cursor < len(line) and line[cursor].isalnum() and east_asian_width(line[cursor]) not in "WF":
            chunks.append(_run(" "))
    if cursor < len(line):
        chunks.append(_word_plain(line[cursor:]))
    return "".join(chunks)


def _word_plain(text):
    # Let readers that wrap at run boundaries keep closing punctuation by a link.
    mark = re.match(r"[，、。；：！？）》」』】,.!?]+", text)
    if mark and mark.end() < len(text):
        return _run(mark[0]) + _run(text[mark.end():])
    return _run(text)


def _paragraph(style, runs, layout=""):
    return f'<w:p><w:pPr><w:pStyle w:val="{style}"/>{layout}</w:pPr>{runs}</w:p>'


def _spacing(value, minimum):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,2}(?:\.[0-9]{1,3})?", value):
        value = float(value)
    _check(type(value) in (float, int) and minimum <= value <= 12)
    return value


def _bibliography_paragraphs(entries, options):
    # CSL entry-spacing is expressed in lines, not points. Word stores automatic
    # line spacing in 240ths of a line, and paragraph spacing in 20ths of a point.
    line = _spacing(options.get("linespacing", 1), 1)
    gap = _spacing(options.get("entryspacing", 0.5), 0)
    align = options.get("secondFieldAlign")
    _check(align in (None, "", False, "flush", "margin"))
    hanging = options.get("hangingindent", False)
    _check(type(hanging) in (int, float, bool) and 0 <= hanging <= 12)
    spacing = (f'<w:spacing w:after="{round(220*gap)}" w:line="{round(240*line)}"'
               ' w:lineRule="auto"/>')
    # Use a shared tab stop so double- and triple-digit numbers align.
    labels = ["".join(s for s, _ in parts).partition("\t")[0] for _, parts in entries
              if any(s == "\t" for s, _ in parts)]
    length = max((sum(2 if east_asian_width(c) in "FW" else 1 for c in s) for s in labels),
                 default=0)
    width = min(1320, max(420, 130 * (length + 1)))
    for i, (number, parts) in enumerate(entries):
        tabs = indent = ""
        if any(s == "\t" for s, _ in parts):
            pos = 0 if align == "margin" else width
            tabs = f'<w:tabs><w:tab w:val="left" w:pos="{pos}"/></w:tabs>'
            indent = f'<w:ind w:left="{pos}" w:hanging="{width}"/>'
        elif hanging:
            indent = '<w:ind w:left="720" w:hanging="720"/>'
        runs = (f'<w:bookmarkStart w:id="{i}" w:name="ref_{number}"/>'
                + _rich(parts) + f'<w:bookmarkEnd w:id="{i}"/>')
        yield _paragraph("Source", runs, "<w:keepLines/>" + tabs + spacing + indent)


_STYLES = f"""<w:styles xmlns:w="{_W}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/><w:qFormat/>
    <w:pPr>
      <w:widowControl/><w:kinsoku/><w:overflowPunct/>
      <w:spacing w:after="110" w:line="340" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Cambria" w:hAnsi="Cambria" w:eastAsia="SimSun"/>
      <w:color w:val="auto"/><w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:after="280" w:line="296" w:lineRule="auto"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>
      <w:b/><w:color w:val="000000"/><w:sz w:val="44"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:basedOn w:val="Title"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:spacing w:before="280" w:after="130"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:sz w:val="30"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Source">
    <w:name w:val="Bibliography"/><w:basedOn w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/></w:rPr>
  </w:style>
</w:styles>"""

_PARTS = {
    "[Content_Types].xml": f"""<Types xmlns="{_PKG}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>""",
    "_rels/.rels": f"""<Relationships xmlns="{_PKG}/relationships">
      <Relationship Id="rId1" Type="{_REL}/officeDocument" Target="word/document.xml"/>
    </Relationships>""",
    "word/_rels/document.xml.rels": f"""<Relationships xmlns="{_PKG}/relationships">
      <Relationship Id="rId1" Type="{_REL}/styles" Target="styles.xml"/>
    </Relationships>""",
    "word/styles.xml": _STYLES,
}


def render_docx(title: str, body: str, refs: list[dict], formatted=None) -> bytes:
    """Create an editable Word draft with internal links and a bibliography only."""
    entries, mapping = _bibliography(refs, formatted)
    citations = iter(formatted["citations"]) if formatted is not None else None
    paragraphs = [_paragraph("Title", _run(_line(title) or "未命名文稿"))]
    for style, line in _paragraphs(body):
        paragraphs.append(_paragraph(style, _citation_line(line, mapping, citations)))
    if citations is not None:
        sentinel = object()
        _check(next(citations, sentinel) is sentinel)
    if entries:
        paragraphs.append(_paragraph("Heading2", _run("参考文献")))
        paragraphs.extend(_bibliography_paragraphs(entries, formatted or {}))
    document = f"""<w:document xmlns:w="{_W}"><w:body>
      {"".join(paragraphs)}
      <w:sectPr>
        <w:pgSz w:w="11906" w:h="16838"/>
        <w:pgMar w:top="1360" w:right="1560" w:bottom="1360" w:left="1560" w:header="640" w:footer="640" w:gutter="0"/>
      </w:sectPr>
    </w:body></w:document>"""
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for path, xml in _PARTS.items():
            archive.writestr(path, _XML + xml)
        archive.writestr("word/document.xml", _XML + document)
    return output.getvalue()
