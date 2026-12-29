"""Import the illustrated bilingual papers in the five reading-route folders.

The Markdown contains an English and a Chinese caption in the same source
block as its image. Table captions precede the image, figure captions follow
it. The page of the illustration is encoded in the image filename.
"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path
from urllib.parse import unquote


_NAMES = {"T01": "C4 光合作用演化", "T02": "植物顺式调控",
          "T03": "植物单细胞多组学", "T08": "基因组组装与进化"}
_TOPICS = {
    1: "T01 T02", 2: "T01", 3: "T01", 4: "T01 T08",
    5: "T01 T02 T03", 6: "T01 T02 T03", 7: "T01 T08", 8: "T01 T02",
    9: "T08", 10: "T08", 11: "T08", 12: "T08",
    13: "T03 T02", 14: "T03 T02", 15: "T03", 16: "T03", 17: "T03",
}

_IMAGE = re.compile(r"!\[([^\]\n]+)\]\(([^)\n]+)\)")
_CHINESE = re.compile(r"[\u4e00-\u9fff]")


def _digest(value):
    return hashlib.sha256(value).hexdigest()[:16]


def _inside(root, path):
    """Keep local references, including junction targets, within the root."""
    try:
        real = path.resolve(strict=True)
        return real if real.is_relative_to(root) else None
    except (ValueError, OSError, RuntimeError):
        return None


def _asset(root, base, raw, suffixes):
    raw = unquote(raw.strip().strip("<>")).replace("\\", "/")
    if not raw or ":" in raw or raw.startswith("/") or "\0" in raw:
        return ""
    path = Path(raw)
    if ".." in path.parts or path.suffix.lower() not in suffixes:
        return ""
    file = _inside(root, base / path)
    if file and file.is_file() and file.suffix.lower() in suffixes and file.stat().st_size:
        return str(file)
    return ""


def _read(root, path):
    file = _inside(root, path)
    if file and file.is_file() and file.suffix.lower() == ".md":
        return file.read_text(encoding="utf-8-sig")
    return ""


def _one(regex, text):
    match = re.search(regex, text, re.M)
    return match.group(1).strip() if match else ""


def _clean(text):
    text = re.sub(r"\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\*\*|__|\x60", "", text)
    return " ".join(text.split())


def _metadata(root, md, body, number):
    readme = _read(root, md.parent.parent / "README.md")
    source = _one(r"^>\s*Source PDF:\s*\x60([^\x60]+)\x60", body)
    pdf = _asset(root, md.parent.parent, source, {".pdf"})
    headings = re.findall(r"^#[ \t]+(.+)$", body, re.M)
    en = next((s for s in headings if not _CHINESE.search(s)), "")
    title = next((s for s in headings if _CHINESE.search(s)), en or md.stem)
    fields = dict(re.findall(r"^- \*\*([^*]+)\*\*[：:][ \t]*(.+)$", readme, re.M))
    doi = _one(r"(10\.\d{4,9}/[a-zA-Z0-9._;/:-]+)", fields.get("DOI", ""))
    relevance = _one(r"^## 为什么要读\s*\n+([^#]+)", readme)
    abstract = _one(r"^#{2,4} 摘要[ \t]*\n([^#]+)", body)
    summary = " ".join(s.strip() for s in abstract.splitlines()
                       if _CHINESE.search(s) and not s.startswith("关键词"))
    topics = _TOPICS[number].split()
    return dict(title=_clean(title), en=_clean(en), authors=_clean(fields.get("作者", "")),
                date=_one(r"(\d{4})", fields.get("年份", "")), doi=doi,
                journal=_clean(fields.get("期刊", "")), topic=topics[0], topics=topics,
                topicName=_NAMES[topics[0]], summary=_clean(summary),
                relevance=_clean(relevance), md=str(md), pdf=pdf, core=number)


def _caption(zh, label):
    short = re.sub(r"^(?:扩展数据)?[图表]\s*\d+\s*[.｜|：:．]?\s*", "", zh)
    short = short.partition("。")[0].strip() or label
    # Keep detailed panel references in the full bilingual legends.
    if len(short) > 60:
        short = re.sub(r"（[a-zA-Z](?:[、,，–—\- ]+[a-zA-Z])+）(?=[\u4e00-\u9fff])", " ", short)
        short = re.sub(r"（[a-zA-Z](?:[、,，–—\- ]+[a-zA-Z])+）", "", short)
    if len(short) > 60:
        lead = short.partition("：")[0].partition("，同时")[0].strip()
        if len(lead) >= 12:
            short = lead
    return short


def _figures(root, md, body):
    for block in re.split(r"<!--.*?-->", body, flags=re.S):
        match = _IMAGE.search(block)
        if not match:
            continue
        label, src = match.groups()
        image = _asset(root, md.parent, src, {".png", ".jpg", ".jpeg", ".webp"})
        if not image:
            continue
        label = re.sub(r"^Fig\.\s*", "Figure ", label.strip())
        lines = [_clean(s) for s in re.findall(r"^\*\*(.+?)\*\*[ \t]*$", block, re.M)]
        zh = next((s for s in lines if _CHINESE.search(s)), "")
        en = next((s for s in lines if not _CHINESE.search(s)), "")
        page = _one(r"-p(\d+)\.", src)
        yield dict(label=label, caption=_caption(zh, label), image=image, page=int(page or 0),
                   panels=[], text=zh, english=en, fullPage=False)


def _paper(root, md, number):
    body = _read(root, md)
    if not body:
        return None
    figures = list(_figures(root, md, body))
    if not figures:
        return None
    info = _metadata(root, md, body, number)
    doi = info["doi"]
    info["url"] = "https://doi.org/" + doi if doi else ""
    info["preprint"] = bool(re.search("biorxiv|medrxiv|arxiv|预印本", info["journal"], re.I))
    if info["preprint"]:
        info.setdefault("sourceNote", "图源为本地预印本，图号和页码可能与期刊版不同。")
    key = (doi or info["en"] or info["title"]).casefold()
    info["id"] = "c" + _digest(key.encode())
    for fig in figures:
        fig["id"] = "f" + _digest((info["id"] + "/" + fig["label"]).encode())
    info["figures"] = figures
    return info


def scan(root):
    """Return one record per numbered reading, ignoring previous build folders."""
    if not root:
        return []
    try:
        root = Path(root).resolve(strict=True)
        if not root.is_dir():
            return []
        candidates = sorted(root.glob("0[1-5]_*/*/*/*中英对照.md"), reverse=True)
    except (ValueError, RuntimeError, OSError):
        return []
    records = {}
    for candidate in candidates:
        match = re.match(r"^(\d{2})_", candidate.name)
        if not match:
            continue
        number = int(match[1])
        if number not in _TOPICS or number in records:
            continue
        try:
            md = _inside(root, candidate)
            paper = md and _paper(root, md, number)
            if paper:
                records[number] = paper
        except (OSError, UnicodeError, ValueError, RuntimeError):
            continue
    return [records[n] for n in sorted(records)]
