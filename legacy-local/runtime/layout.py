"""Figure layout and report links adapted from the original article reviewer."""
from dataclasses import dataclass
from urllib.parse import quote
import re


NUMBER = r"(?:figure|fig\.?|图)\s*(\d{1,2})(?!\d)"
HEADING = re.compile(r"^###\s+(?:【\s*)?" + NUMBER + r"[^\n]*$", re.M | re.I)
CAPTION = re.compile(r"^\s*(?:\d{1,4}\s+)?" + NUMBER + r"(?:\s*(?:[.:：|｜–—\-]|$)|\s+(?=(?-i:[A-Z0-9(])))", re.I)
PNG = b"\x89PNG\r\n\x1a\n"


@dataclass
class Line:
    left: float
    top: float
    right: float
    bottom: float
    text: str


@dataclass
class Page:
    number: int
    width: float
    height: float
    lines: list


def anchors(pages, wanted):
    """Skip body references such as 'Figure 2 shows' and unresolved duplicate captions."""
    candidates = {}
    for p in pages:
        for line in p.lines:
            m = CAPTION.match(line.text)
            if not m or int(m[1]) not in wanted or line.top < p.height * .025:
                continue
            n = int(m[1])
            before = [v.bottom for v in p.lines if v.bottom < line.top and len(v.text) > 47
                      and v.left < line.right and v.right > line.left]
            gap = line.top - max(before, default=0)
            score = min(gap/p.height, .4) + .15 * (len(line.text) > 14)
            candidates.setdefault(n, []).append((score, p, line))
    found = {}
    for n, items in candidates.items():
        items.sort(key=lambda x: -x[0])
        if len(items) > 1 and items[0][0] - items[1][0] < .09:
            continue
        found[n] = items[0][1:]
    return found


def figure_box(page, anchor):
    """Find the band between the preceding prose and the legend, in PDF points."""
    w, h = page.width, page.height
    above = [v for v in page.lines if v.bottom < anchor.top and
             (len(v.text) >= 48 or re.search(r"figure legends|alt text|图注", v.text, re.I))]
    # Include short final lines of a preceding paragraph, but not single panel letters.
    prose_end = max((v.bottom for v in above), default=0)
    for v in sorted(page.lines, key=lambda v: v.top):
        if (prose_end - 2 <= v.top < prose_end + 9 and v.bottom < anchor.top
                and len(v.text) >= 16 and v.text.rstrip().endswith((".", "。"))):
            prose_end = max(prose_end, v.bottom)
    top = prose_end + .1 if prose_end else h * .04
    bottom = anchor.top + .25
    if bottom-top < h * .145 or anchor.right-anchor.left < w * .47:
        return None
    return (0, top, w, bottom)


def linked_markdown(original, pdf_name, figures):
    link = quote(pdf_name, safe="-_.")
    parts = original.split("\n\n", 1)
    doclink = f"[打开本地 PDF 全文]({link})"
    text = parts[0] + "\n\n" + doclink + "\n\n" + (parts[1] if len(parts)>1 else "")
    inserted = set()

    def add(m):
        n = int(m[1])
        if n not in figures or n in inserted:
            return m[0]
        inserted.add(n)
        f = figures[n]
        label = ("所在原文页" if f["full"] else "原图")
        image = f"![Figure {n} {label}]({f['path']})"
        refs = f"[查看大图]({f['path']}) · [PDF 第 {f['page']} 页]({link}#page={f['page']})"
        return m[0] + "\n\n" + image + "\n\n" + refs

    return HEADING.sub(add, text)


