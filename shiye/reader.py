"""Offline, in-memory extraction for the writing assistant. No files are opened by name."""

import io
import posixpath
import re
import threading
import xml.etree.ElementTree as ET
import zipfile
import zlib
from contextlib import closing

MAX_BYTES = 192 * 1024 * 1024
MAX_CHARS = 1_000_000
MAX_BLOCKS = 25_000
MAX_PAGES = 600
_PDF_LOCK = threading.Lock()  # PDFium cannot be called concurrently across documents.
_TOO_LONG = "单个文件最多提取 100 万个字符，请拆分后导入。"


class _ReadError(ValueError):
    """User-facing validation errors, distinct from parser errors."""


class _Result:
    def __init__(self):
        self.blocks = []
        self.total = 0

    def add(self, text, label=None):
        text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
        if not text or not text.strip("\u200b\ufeff \t\n"):
            return
        self.total += len(text)
        if self.total > MAX_CHARS:
            raise _ReadError(_TOO_LONG)
        if len(self.blocks) >= MAX_BLOCKS:
            raise _ReadError("单个文件最多可导入 25,000 个段落，请拆分后再试。")
        self.blocks.append((label or f"第 {len(self.blocks) + 1} 段", text))


def _decode(data):
    # A BOM takes precedence. For UTF-16 with ASCII, zero bytes indicate endianness.
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        encodings = ("utf-16",)
    elif data.startswith(b"\xef\xbb\xbf"):
        encodings = ("utf-8-sig",)
    elif b"\x00" in data and len(data) % 2 == 0:
        even, odd = data[::2].count(0), data[1::2].count(0)
        encodings = ("utf-16-le",) if odd > even else ("utf-16-be",)
    else:
        encodings = ("utf-8",)
        # A short BOM-less Chinese paragraph may have no zero bytes. Prefer a
        # complete CJK reading over mixed garbage, but never override valid UTF-8.
        if len(data) >= 4 and len(data) % 2 == 0:
            encodings += ("utf-16-le", "utf-16-be")
        encodings += ("gb18030",)
    for encoding in encodings:
        try:
            text = data.decode(encoding)
        except UnicodeDecodeError:
            continue
        if re.search(r"[\x00-\x08\x0e-\x1f\x7f]", text):
            continue
        if len(encodings) > 1 and encoding.startswith("utf-16"):
            if not re.fullmatch(r"[\u3000-\u303f\u4e00-\u9fff\uff01-\uff5e]+", text):
                continue
        return text
    raise _ReadError("无法识别文本编码，请将纯文本另存为 UTF-8、GB18030 或带字节序标记的 UTF-16。")


def _plain(data, markdown, result):
    if len(data) > MAX_CHARS * 4 + 4:
        raise _ReadError(_TOO_LONG)
    text = _decode(data)
    if len(text) > MAX_CHARS:
        raise _ReadError(_TOO_LONG)
    group = []
    for line in io.StringIO(text, newline=None):
        if not markdown:
            result.add(line)
        elif line.strip():
            group.append(line)
        elif group:
            result.add("".join(group))
            group.clear()
    if group:
        result.add("".join(group))


def _pdf(data, result):
    try:
        import pypdfium2 as pdfium
    except (ImportError, OSError) as exc:
        raise _ReadError("PDF 读取组件不可用，请检查应用文件是否完整。") from exc
    try:
        with _PDF_LOCK, closing(pdfium.PdfDocument(data)) as document:
            if len(document) > MAX_PAGES:
                raise _ReadError(f"单个 PDF 最多支持 {MAX_PAGES} 页，请拆分后再试。")
            for index in range(len(document)):
                with closing(document[index]) as page, closing(page.get_textpage()) as layer:
                    if layer.count_chars() > MAX_CHARS:
                        raise _ReadError(_TOO_LONG)
                    text = layer.get_text_bounded().replace("\x00", "")
                    result.add(text, f"第 {index + 1} 页")
    except pdfium.PdfiumError as exc:
        if getattr(exc, "err_code", None) == pdfium.raw.FPDF_ERR_PASSWORD:
            raise _ReadError("这个 PDF 需要密码，请先另存为未加密的文件。") from exc
        raise _ReadError("无法读取 PDF，请检查文件是否损坏，或重新导出。") from exc
    if not result.blocks:
        raise _ReadError("PDF 没有可提取的文字，可能是扫描件或空白页。请先用 OCR 识别文字。")


class _BoundedTree(ET.TreeBuilder):
    def __init__(self):
        super().__init__()
        self.depth = self.count = 0

    def doctype(self, *args):
        raise _ReadError("文档包含不支持的 XML 声明，请用 Office 重新另存。")

    def start(self, tag, attrs):
        self.depth += 1
        self.count += 1
        if self.depth > 96 or self.count > 250_000:
            raise _ReadError("文档结构过于复杂，请拆分或另存为纯文本。")
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)


class _Parts:
    """Parse only requested OOXML parts. Never unpack media or follow external links."""

    def __init__(self, package):
        self.package = package
        self.remaining = 48 * 1024 * 1024
        self.names = set(package.namelist())
        if len(package.filelist) > 8192 or len(self.names) != len(package.filelist):
            raise _ReadError("压缩包内的文档组件过多或存在重名，请重新另存。")

    def xml(self, name):
        item = self.package.getinfo(name)
        if item.flag_bits & 1:
            raise _ReadError("文档已加密，请先另存为未加密的文件。")
        if item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise _ReadError("无法识别文档的压缩方式，请用 Office 重新另存。")
        limit = min(16 * 1024 * 1024, self.remaining)
        if item.file_size > limit:
            raise _ReadError("文档解压后的正文过大，请拆分后再试。")
        with self.package.open(item) as stream:
            raw = stream.read(limit + 1)
        if len(raw) > limit or len(raw) != item.file_size:
            raise _ReadError("文档的解压大小异常，请重新另存。")
        self.remaining -= len(raw)
        return ET.fromstring(raw, parser=ET.XMLParser(target=_BoundedTree()))


def _tag(node):
    # Standard and Strict OOXML namespaces use the same local names.
    return node.tag.rsplit("}", 1)[-1]


def _children(node):
    if _tag(node) == "AlternateContent":
        # Office stores both modern and compatibility copies of a shape.
        return node[:1]
    return (n for n in node if _tag(n) not in ("del", "moveFrom") and not _tag(n).endswith("Pr"))


def _inline(node):
    tag = _tag(node)
    if tag == "t":
        return node.text or ""
    if tag in ("br", "cr"):
        return "\n"
    if tag == "tab":
        return "\t"
    if tag == "noBreakHyphen":
        return "\u2011"
    return "".join(_inline(n) + ("\n" if _tag(n) == "p" else "") for n in _children(node))


def _blocks(node):
    """Keep runs together. Preserve table rows and cells, including blank cells."""
    tag = _tag(node)
    if tag == "p":
        yield _inline(node)
    elif tag in ("tbl", "tr", "tc"):
        # Recurse through optional content controls surrounding cells and rows.
        separator = "\t" if tag == "tr" else "\n"
        yield separator.join(text for child in _children(node) for text in _blocks(child))
    else:
        for child in _children(node):
            yield from _blocks(child)


def _slide_order(parts):
    # A reordered deck often has XML file numbers unrelated to visible slide numbers.
    order_file = "ppt/presentation.xml"
    rel_file = "ppt/_rels/presentation.xml.rels"
    slide_file = re.compile(r"ppt/slides/slide([0-9]{1,9})\.xml")
    if order_file not in parts.names or rel_file not in parts.names:
        slides = [f for f in parts.names if slide_file.fullmatch(f)]
        return sorted(slides, key=lambda f: int(slide_file.fullmatch(f)[1]))
    links = {}
    for rel in parts.xml(rel_file):
        if rel.get("TargetMode") == "External":
            continue
        path = posixpath.normpath(posixpath.join("/ppt", rel.get("Target", ""))).lstrip("/")
        if slide_file.fullmatch(path):
            links[rel.get("Id")] = path
    slides = []
    for item in parts.xml(order_file).findall("./{*}sldIdLst/{*}sldId"):
        rid = next((v for k, v in item.attrib.items() if k.endswith("}id")), None)
        if rid not in links:
            raise _ReadError("演示文稿中的幻灯片引用不完整，请用 PowerPoint 重新另存。")
        slides.append(links[rid])
    return slides


def _office(data, slides, result):
    if data.startswith(b"\xd0\xcf\x11\xe0"):
        raise _ReadError("文件已加密或使用旧版 Office 格式，请另存为未加密的 DOCX 或 PPTX。")
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        parts = _Parts(package)
        if not slides:
            for paragraph in _blocks(parts.xml("word/document.xml")):
                result.add(paragraph)
            return
        order = _slide_order(parts)
        if len(order) > MAX_PAGES:
            raise _ReadError(f"单个演示文稿最多支持 {MAX_PAGES} 张幻灯片，请拆分后再试。")
        for i, name in enumerate(order, 1):
            result.add("\n".join(_blocks(parts.xml(name))), f"第 {i} 张幻灯片")


def read_file(name: str, data: bytes) -> list[tuple[str, str]]:
    """Return (source position, original text) pairs, or fail without a partial result."""
    ext = name.rpartition(".")[2].lower() if "." in name else ""
    if ext not in ("txt", "md", "markdown", "pdf", "docx", "pptx"):
        raise _ReadError("暂不支持这个文件格式，请选择 TXT、Markdown、PDF、DOCX 或 PPTX。")
    if not data:
        raise _ReadError("文件为空，请选择包含文字的文件。")
    if len(data) > MAX_BYTES:
        raise _ReadError("单个文件不能超过 192 MB，请拆分或压缩后再试。")
    result = _Result()
    try:
        if ext == "pdf":
            _pdf(data, result)
        elif ext in ("docx", "pptx"):
            _office(data, ext == "pptx", result)
        else:
            _plain(data, ext != "txt", result)
    except _ReadError:
        raise
    except (ET.ParseError, zipfile.BadZipFile, zlib.error, OSError, RuntimeError,
            LookupError, ValueError, EOFError, OverflowError) as exc:
        raise _ReadError(f"无法读取 {ext.upper()}，请检查文件格式或重新另存。") from exc
    if not result.blocks:
        raise _ReadError("没有找到可提取的文字。若文档只包含图片，请先用 OCR 识别文字。")
    return result.blocks
