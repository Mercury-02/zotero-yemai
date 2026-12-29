"""Read-only importer for the local 每周论文 Markdown collection.

Only a directory inventory and Markdown text are read. References must match a
regular media file found in the inventory. No URL fetch or PDF parsing occurs.
"""
from __future__ import annotations

import hashlib
import html
import os
import re
import stat
from urllib.parse import unquote


_IMAGES = frozenset((".png", ".jpg", ".jpeg", ".webp"))
_MEDIA = _IMAGES | {".pdf"}
_MAX_NOTE = 2 * 1024 * 1024
_MD_LINK = re.compile(r"!?\[([^\]\n]*)\]\(([^)\n]*)\)")
_SECTION = re.compile(r"^#{2,3}[ \t\u3000]+", re.M)
_PANEL = re.compile(r"^####[ \t\u3000]+", re.M)
_FIELD = re.compile(
    r"^(?:[-+*]\s*)?\*\*(为什么做|怎么做|结果解读|结论)\*\*[ \t\u3000]*[：:]?[ \t\u3000]*(.*)$", re.M
)
_FIGURE = re.compile(r"^(?:Figure|Fig[.]?|图)\s*([A-Za-z]*\d[\w.-]*)", re.I)
_IMAGE = re.compile(r"^!\[([^\]\n]*)\]\((.+)\)\s*$", re.M)
_META = re.compile(r"^\*\*(原标题|作者|兴趣主题|与你研究方向的联系)\*\*[ \t\u3000：:]*(.*)$", re.M)
_WEB = re.compile(
    r"\]\((https://(?:doi\.org|arxiv\.org|europepmc\.org|pubmed\.ncbi\.nlm\.nih\.gov)/[^\s<>\"']+)\)",
    re.I,
)
_TOPIC = re.compile(r"\b([TP]\d{2,})[ \t\u3000]+([^、，;\n；]+)")
_DATE = re.compile(r"(?<!\d)(?:19|20)\d{2}(?:-\d\d-\d\d)?(?!\d)")
_DOI = re.compile(r"10\.[0-9]{4,9}/[^\s<>\"']+", re.I)
_HTML_WS = re.compile(r"\s+")


def _clean(string):
    if "](" in string:
        string = _MD_LINK.sub(r"\1", string)
    string = string.replace("**", "").replace(chr(96), "")
    return _HTML_WS.sub(" ", html.unescape(string)).strip()


def _inventory(root, *, daily=False):
    """Don't follow arbitrary child links, including junctions on Windows."""
    root = os.path.realpath(os.path.abspath(os.fspath(root)))
    pending = [root]
    notes, media = [], {}
    while pending:
        directory = pending.pop()
        try:
            with os.scandir(directory) as listing:
                for item in listing:
                    try:
                        if daily and directory == root and item.name not in {"reading.md", "reading.pdf", "figures"}:
                            continue
                        if item.is_symlink():
                            continue
                        if os.name == "nt" and (
                            item.stat(follow_symlinks=False).st_file_attributes
                            & stat.FILE_ATTRIBUTE_REPARSE_POINT
                        ):
                            continue
                        if item.is_dir(follow_symlinks=False):
                            if not daily or directory != root or item.name == "figures":
                                pending.append(item.path)
                        elif item.is_file(follow_symlinks=False):
                            if daily and directory != root and os.path.splitext(item.name)[1].lower() not in _IMAGES:
                                continue
                            ext = os.path.splitext(item.name)[1].lower()
                            if ext == ".md":
                                size = item.stat(follow_symlinks=False).st_size
                                if size <= _MAX_NOTE:
                                    notes.append((item.path, size))
                            elif ext in _MEDIA and item.stat(follow_symlinks=False).st_size:
                                media[os.path.normcase(item.path)] = item.path
                    except OSError:
                        continue
        except OSError:
            if directory == root:
                raise
    return sorted(notes), media


def _local(md, ref, media, extensions):
    # A lookup in the inventory, never a filesystem probe based on Markdown.
    ref = unquote(ref.split("#", 1)[0].split("?", 1)[0].strip().strip("<>"))
    if not ref or ref[0] in "\\/" or ":" in ref or "\x00" in ref:
        return ""
    if os.path.splitext(ref)[1].lower() not in extensions:
        return ""
    key = os.path.normcase(os.path.normpath(os.path.join(os.path.dirname(md), ref)))
    return media.get(key, "")


def _identity(key):
    return hashlib.blake2b(key.casefold().encode("utf-8"), digest_size=8).hexdigest()


def _panel(section):
    label, _, body = section.partition("\n")
    parts = dict(_FIELD.findall(body))
    return {
        "label": _clean(label),
        "why": _clean(parts.get("为什么做", "")),
        "how": _clean(parts.get("怎么做", "")),
        "result": _clean(parts.get("结果解读", "")),
        "conclusion": _clean(parts.get("结论", "")),
    }


def _figure(section, md, media, paper_id, used):
    header, _, body = section.partition("\n")
    label = _FIGURE.match(header)
    if not label:
        return None
    lead, *blocks = _PANEL.split(body)
    image = _IMAGE.search(lead)
    if not image:
        return None
    file_path = _local(md, image[2], media, _IMAGES)
    if not file_path:
        return None
    number = label[1].rstrip(".")
    base = paper_id + "-" + re.sub(r"[^a-z0-9]+", "-", number.casefold()).strip("-")
    uid = base
    copy = 1
    while uid in used:
        copy += 1
        uid = f"{base}-{copy}"
    used.add(uid)
    page = re.search(r"#page=(\d{1,6})\b", lead, re.I) or re.search(
        r"PDF\s*第\s*(\d{1,6})\b", lead + header, re.I
    )
    lines = [_clean(line) for line in lead.splitlines()
             if line.strip() and not line.lstrip().startswith(("![", "[查看大图]", "[PDF "))]
    headline = re.split(r"[（(]PDF\s*第", header[label.end():], 1)[0].strip(" \t\u3000.：:—-")
    caption = _clean(headline) or next((line for line in lines if line), "")
    if len(caption) > 100:
        # Preserve complete text below, even if the display title is shortened.
        end = re.search(r"。|(?<=\w)\.(?=\s+[A-Z])", caption)
        if end and end.end() >= 10:
            caption = caption[:end.end()]
    panels = [_panel(block) for block in blocks if block.strip()]
    plain = [caption] if headline else []
    plain.extend(lines)
    for p in panels:
        plain.append(" ".join(v for v in p.values() if v))
    return {
        "id": uid, "label": "Figure " + number, "caption": caption, "image": file_path,
        "page": int(page[1]) if page else 0, "panels": panels, "text": "\n".join(plain),
        "fullPage": "所在原文页" in image[1],
    }


def _paper(md, source, media, ids):
    head, *sections = _SECTION.split(source)
    main = re.search(r"^#\s+(.+)$", head, re.M)
    if not main or ("**原标题**" not in head and "**兴趣主题**" not in head):
        return None
    title = _clean(main[1])
    meta = dict(_META.findall(head))
    en = _clean(meta.get("原标题", ""))
    topic_line = meta.get("兴趣主题", "")
    topics = _TOPIC.findall(topic_line)
    topic, topic_name = topics[0] if topics else ("", topic_line)
    citation = next((line for line in head.splitlines() if " · " in line and "](" in line), "")
    journal = _clean(citation.partition(" · ")[0])
    date = _DATE.search(citation.partition("](")[0])
    web = _WEB.search(citation)
    url = web[1] if web else ""
    doi = unquote(url.split("/", 3)[3]) if url.lower().startswith("https://doi.org/") else ""
    if not _DOI.fullmatch(doi):
        doi = ""
    key = doi or url or en or title
    uid = _identity(key)
    if uid in ids:
        uid = _identity(key + "\n" + os.path.basename(md))
        if uid in ids:
            uid = _identity(key + "\n" + md)
    ids.add(uid)
    link = re.search(r"^\[打开本地\s*PDF\s*全文\]\((.+)\)\s*$", head, re.M | re.I)
    pdf = (_local(md, link[1], media, {".pdf"}) if link
           else media.get(os.path.normcase(os.path.splitext(md)[0] + ".pdf"), ""))
    summary, relevance, figures, used = "", "", [], set()
    for section in sections:
        if section.startswith("核心发现"):
            body = section.partition("\n")[2]
            summary = _clean(body.partition("**与你研究方向的联系**")[0])
            relevance = _clean(dict(_META.findall(body)).get("与你研究方向的联系", ""))
        elif "![" in section:
            figure = _figure(section, md, media, uid, used)
            if figure:
                figures.append(figure)
    return {
        "id": uid, "title": title, "en": en, "authors": _clean(meta.get("作者", "")),
        "journal": journal, "date": date[0] if date else "", "doi": doi, "url": url,
        "topic": topic, "topicName": _clean(topic_name), "topics": [code for code, _ in topics],
        "preprint": "预印本" in citation or journal.casefold() in {"arxiv", "biorxiv", "medrxiv"},
        "summary": summary, "relevance": relevance, "md": md, "pdf": pdf, "figures": figures,
    }


def scan(root):
    """Return the reviewed articles in *root*, including those without images."""
    notes, media = _inventory(root)
    papers, ids = [], set()
    for md, size in notes:
        try:
            with open(md, "rb") as handle:
                data = handle.read(size + 1)
            if len(data) != size:
                continue
            source = data.decode("utf-8-sig").replace("\r\n", "\n")
            paper = _paper(md, source, media, ids)
            if paper:
                papers.append(paper)
        except (OSError, UnicodeError, ValueError):
            # Skip an unreadable or partially written note without losing the index.
            continue
    return papers


def scan_daily(root):
    """Only direct Zotero-key folders, each with one final report and its PDF."""
    with os.scandir(root) as folders:
        candidates = sorted((x for x in folders if re.fullmatch(r"[A-Z0-9]{8}", x.name)),
                            key=lambda x: x.name)
    for folder in candidates:
        try:
            if folder.is_symlink() or not folder.is_dir(follow_symlinks=False):
                continue
            if os.name == "nt" and (folder.stat(follow_symlinks=False).st_file_attributes
                                    & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                continue
            notes, media = _inventory(folder.path, daily=True)
            if len(notes) != 1:
                continue
            md, size = notes[0]
            pdf = media.get(os.path.normcase(os.path.join(os.path.dirname(md), "reading.pdf")))
            if not pdf:
                continue
            with open(md, "rb") as f:
                data = f.read(size + 1)
            if not size or len(data) != size:
                continue
            paper = _paper(md, data.decode("utf-8-sig").replace("\r\n", "\n"), media, set())
            if paper and paper["pdf"] == pdf:
                paper["dailyKey"] = folder.name
                yield paper
        except (OSError, UnicodeError, ValueError):
            continue
