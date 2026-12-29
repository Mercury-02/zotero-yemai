"""Build a self-contained PowerPoint file from a collection of local figures.

The presentation includes an editable citation with a DOI link, the complete
figure, and speaker notes. No source file paths are saved in the deck.
Only Pillow and the standard library are required, including on machines
without Office installed. Dimensions are in 72-point inches.
"""
from __future__ import annotations

import io
import os
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

from PIL import Image, ImageFont, ImageOps


_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
_NS = f'xmlns:p="{_P}" xmlns:a="{_A}" xmlns:r="{_R}"'
_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
_GROUP = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/>'
          '<p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>')
_MAP = ('<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" '
        'accent1="accent1" accent2="accent2" accent3="accent3" '
        'accent4="accent4" accent5="accent5" accent6="accent6" '
        'hlink="hlink" folHlink="folHlink"/>')
_COLORS = dict(dk1='172C27', lt1='FFFFFF', dk2='143E32', lt2='F7F6EF',
               accent1='175743', accent2='C45726', accent3='639B79',
               accent4='DBAB57', accent5='67928B', accent6='346057',
               hlink='12604E', folHlink='536E61')
_INK, _PAPER, _GREEN, _MUTED, _RUST = '173C32', 'F7F6EF', '175743', '52685F', 'B84B1E'
_FONT = 'Microsoft YaHei'


def _clean(value):
    return re.sub(r'[\x00-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF\uFFFE\uFFFF]', '',
                  str(value or '')).strip()


def _x(value):
    return escape(_clean(value), {'"': '&quot;'})


def _emu(points):
    return round(points * 12700)


def _transform(x, y, w, h):
    return (f'<a:xfrm><a:off x="{_emu(x)}" y="{_emu(y)}"/>'
            f'<a:ext cx="{_emu(w)}" cy="{_emu(h)}"/></a:xfrm>'
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>')


def _fill(rgb):
    return f'<a:solidFill><a:srgbClr val="{rgb}"/></a:solidFill>'


@lru_cache(maxsize=2)
def _font(bold):
    windows = os.environ.get('WINDIR') or os.environ.get('SystemRoot')
    if not windows:
        return None
    path = Path(windows) / 'Fonts'
    try:
        return ImageFont.truetype(str(path / ('msyhbd.ttc' if bold else 'msyh.ttc')), 100)
    except OSError:
        return None


@lru_cache(maxsize=4096)
def _width(c, bold):
    if unicodedata.east_asian_width(c) in 'FW':
        return 1.0
    font = _font(bold)
    if font:
        return font.getlength(c) / 100
    return 0.72 if c.isascii() else 1.0


def _wrap(text, w, size, limit, bold=False):
    """Wrap before exporting so that arbitrary-length notes cannot cover citations."""
    text = ' '.join(text.split())
    budget = w / size * 0.95
    lines = []
    while text and len(lines) < limit:
        total, n = 0, 0
        while n < len(text) and total + _width(text[n], bold) <= budget:
            total += _width(text[n], bold)
            n += 1
        if n == len(text):
            lines.append(text)
            break
        if len(lines) == limit - 1:
            while n > 1 and total + 1.2 > budget:
                n -= 1
                total -= _width(text[n], bold)
            lines.append(text[:max(1, n)].rstrip(' ，,。；') + '…')
            break
        cut = n
        while (cut and text[cut - 1].isascii() and text[cut - 1].isalnum()
               and text[cut].isascii() and text[cut].isalnum()):
            cut -= 1
        if cut < n * 0.55:
            cut = n
        while cut > 1 and (text[cut] in '，。；、：）》】.,;)' or text[cut-1] in '（《【('):
            cut -= 1
        cut = max(1, cut)
        lines.append(text[:cut].strip())
        text = text[cut:].strip()
    return lines


def _citation(d):
    authors = d['authors']
    if ';' in authors or '；' in authors:
        lead = re.split('[;；]', authors)[0].split(',')[0]
    else:
        lead = re.split('[，,、]', authors)[0]
    if lead and lead != authors and 'et al' not in lead:
        lead += ' et al.'
    journal = re.split(r'\s+[:：]\s+', d['journal'])[0]
    return ' · '.join(filter(None, (lead, d['date'][:4], journal)))


def _locator(d):
    panel = d['panel']
    page = f"PDF 第 {d['page']} 页" if d['page'] not in ('', '0') else ''
    detail = f'面板 {panel}' if panel and panel != '整图' else ''
    return ' · '.join(filter(None, (d['label'], page, detail)))


class _Slide:
    def __init__(self, d, seq, ratio):
        self.d = d
        self.parts = []
        self.seq = seq
        self.ratio = ratio

    def box(self, name, x, y, w, h, rgb):
        self.parts.append(
            f'<p:sp><p:nvSpPr><p:cNvPr id="{len(self.parts)+2}" name="{_x(name)}"/>'
            '<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>'
            f'{_transform(x, y, w, h)}{_fill(rgb)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>')

    def text(self, name, value, x, y, w, size, limit=1, color=_INK,
             bold=False, link=False, right=False, pitch=None):
        if not value:
            return y
        lines = _wrap(value, w, size, limit, bold)
        pitch = pitch or size * 1.41
        h = len(lines)*pitch + 3
        align = 'r' if right else 'l'
        inset = 4 if right else 0  # PowerPoint includes the paragraph mark in its bounding box.
        hl = '<a:hlinkClick r:id="rId4"/>' if link else ''
        paras = ''.join(
            f'<a:p><a:pPr algn="{align}"><a:lnSpc><a:spcPts val="{round(pitch*100)}"/>'
            '</a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef>'
            '<a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>'
            f'<a:r><a:rPr lang="zh-CN" sz="{round(size*100)}" b="{int(bold)}">'
            f'{_fill(color)}<a:latin typeface="{_FONT}"/><a:ea typeface="{_FONT}"/>'
            f'{hl}</a:rPr><a:t>{_x(line)}</a:t></a:r></a:p>' for line in lines)
        self.parts.append(
            f'<p:sp><p:nvSpPr><p:cNvPr id="{len(self.parts)+2}" name="{_x(name)}"/>'
            '<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>'
            f'{_transform(x, y, w+inset, h)}<a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>'
            f'<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="{_emu(inset)}" bIns="0" '
            f'anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>{paras}</p:txBody></p:sp>')
        return y + h

    def picture(self, x, y, w, h):
        self.box('图版底色', x, y, w, h, 'FFFFFF')
        iw = min(w-12, (h-12)*self.ratio)
        ih = iw / self.ratio
        pos = _transform(x+(w-iw)/2, y+(h-ih)/2, iw, ih)
        self.parts.append(
            f'<p:pic><p:nvPicPr><p:cNvPr id="{len(self.parts)+2}" '
            f'name="{_x(self.d["label"])}" descr="{_x(self.d["caption"][:400])}"/>'
            '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
            '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch>'
            f'</p:blipFill><p:spPr>{pos}</p:spPr></p:pic>')

    def refs(self, x, y, w):
        d = self.d
        citation = _citation(d)
        size = 11.5 if len(_wrap(citation, w, 11.5, 2, True)) == 1 else 10.5
        self.text('文献', citation, x, y, w, size, 1, _GREEN, True)
        paper = d['en'] or d['title']
        size = 11 if len(_wrap(paper, w, 11, 3)) <= 2 else 10.5
        self.text('论文标题', paper, x, y+21, w, size, 2, _MUTED)
        if d['doi']:
            doi = 'doi.org/'+d['doi']
            if len(_wrap(doi, w, 10.5, 2)) > 1:
                doi = d['doi']
            self.text('DOI', doi, x, y+57, w, 10.5, 1, _GREEN, link=True)

    def render(self):
        d = self.d
        title = d['caption'] or d['title'] or d['en'] or d['label']
        lead = re.split(r'(?<=。)|(?<=\.)\s+(?=\([A-Z])', title, maxsplit=1)[0]
        if 6 < len(lead) < len(title):
            title = lead
        title = title.rstrip('。') or title
        locator = _locator(d)
        if d['preprint']:
            locator = '预印本   /   ' + locator
        detail = '面板解读' if d['panel'] and d['panel'] != '整图' else '图版解读'
        blocks = [('我的笔记', d['note']), (detail, d['result'])]
        blocks = [(k,v) for k,v in blocks if v]
        if not blocks and d['title'] and d['title'] != title:
            blocks = [('研究论文', d['title'])]
        if self.ratio < 1.78:
            frame_w = max(446, min(638, self.ratio * 496 + 12))
            x, w = 16 + frame_w + 28, 960 - frame_w - 72
            self.picture(16, 16, frame_w, 508)
            self.text('专题名', d['collection'], x, 24, w-62, 11.5, 1, _GREEN, True)
            self.text('顺序', self.seq, x+w-60, 24, 60, 11, 1, _MUTED, right=True)
            self.box('分隔线', x, 53, w, 0.8, 'C6D3C9')
            self.text('图号与页码', locator, x, 71, w, 12, 1, _RUST, True)
            font = 23 if w > 365 else 20
            while font > 18 and len(_wrap(title, w, font, 5, True)) > 4:
                font -= 1
            y = self.text('图题', title, x, 98, w, font, 4, _INK, True, pitch=font*1.32)
            y += 20
            for i, (kind, value) in enumerate(blocks):
                size = 15 if w > 365 else 13.5
                n = len(blocks)-i
                room = (409-y-15*(n-1)) / n
                count = max(1, int((room-25) / (size * 1.41)))
                self.text(kind+'标记', kind, x, y, w, 11.5, 1, _RUST if kind=='我的笔记' else _GREEN, True)
                y = self.text(kind, value, x, y+22, w, size, count, _INK) + 15
            self.box('来源线', x, 420, w, 0.8, 'C6D3C9')
            self.refs(x, 436, w)
        else:
            self.text('专题名', d['collection'], 25, 10, 419, 11.5, 1, _GREEN, True)
            self.text('图号与页码', locator, 447, 10, 412, 11.5, 1, _RUST, True, right=True)
            self.text('顺序', self.seq, 865, 10, 70, 11, 1, _MUTED, right=True)
            font, height = 21, 73
            if len(_wrap(title, 910, font, 2, True)) > 1:
                font = 18
                if len(_wrap(title, 910, font, 2, True)) > 1:
                    height = 94
            self.text('图题', title, 25, 32, 910, font, 2, _INK, True)
            self.picture(16, height, 928, 427-height)
            if blocks:
                kind, value = blocks[0]
                self.text('摘要标签', kind, 25, 439, 500, 11.5, 1, _RUST if kind=='我的笔记' else _GREEN, True)
                self.text(kind, value, 25, 461, 500, 13.5, 3)
                self.refs(552, 439, 383)
            else:
                self.refs(25, 439, 910)
        return (f'<p:sld {_NS}><p:cSld><p:bg><p:bgPr>{_fill(_PAPER)}'
                f'<a:effectLst/></p:bgPr></p:bg><p:spTree>{_GROUP}{"".join(self.parts)}'
                '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')


def _notes(d):
    parts = [d['collection'], d['title'], d['en'], d['authors'],
             ' · '.join(filter(None, (d['journal'], d['date'], '预印本' if d['preprint'] else ''))),
             'https://doi.org/'+d['doi'] if d['doi'] else '',
             _locator(d), d['caption']]
    if d['result']:
        parts.extend(['【本地解读，引用前请核对原文】', d['result']])
    if d['note']:
        parts.extend(['【我的笔记】', d['note']])
    paras = ''.join('<a:p><a:r><a:rPr lang="zh-CN" sz="1200"/>'
                    f'<a:t>{_x(line)}</a:t></a:r></a:p>'
                    for part in parts for line in part.splitlines())
    return (f'<p:notes {_NS}><p:cSld><p:spTree>{_GROUP}'
            '<p:sp><p:nvSpPr><p:cNvPr id="2" name="幻灯片"/>'
            '<p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
            '<p:sp><p:nvSpPr><p:cNvPr id="3" name="演讲者备注"/><p:cNvSpPr/>'
            '<p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>'
            f'<p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp>'
            '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>')


def _theme():
    colors = ''.join(f'<a:{key}><a:srgbClr val="{value}"/></a:{key}>' for key,value in _COLORS.items())
    fonts = ''.join(f'<a:{key}><a:latin typeface="{_FONT}"/><a:ea typeface="{_FONT}"/>'
                    f'<a:cs typeface="Arial"/></a:{key}>' for key in ['majorFont','minorFont'])
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    lines = ''.join(f'<a:ln w="{n}">{fill}<a:prstDash val="solid"/></a:ln>' for n in [6350,12700,19050])
    effects = '<a:effectStyle><a:effectLst/></a:effectStyle>'*3
    return (f'<a:theme xmlns:a="{_A}" name="叶脉"><a:themeElements>'
            f'<a:clrScheme name="叶脉">{colors}</a:clrScheme><a:fontScheme name="雅黑">{fonts}</a:fontScheme>'
            f'<a:fmtScheme name="叶脉"><a:fillStyleLst>{fill*3}</a:fillStyleLst>'
            f'<a:lnStyleLst>{lines}</a:lnStyleLst><a:effectStyleLst>{effects}</a:effectStyleLst>'
            f'<a:bgFillStyleLst>{fill*3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>')


def _static(z, count):
    slide_ids = ''.join(f'<p:sldId id="{255+i}" r:id="rId{i+2}"/>' for i in range(1, count+1))
    _put(z, 'ppt/presentation.xml',
         f'<p:presentation {_NS} autoCompressPictures="0"><p:sldMasterIdLst>'
         '<p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
         '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>'
         f'<p:sldIdLst>{slide_ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/>'
         '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
    _rels(z, '', [('officeDocument','ppt/presentation.xml')])
    _rels(z, 'ppt/presentation.xml', [
        ('slideMaster', 'slideMasters/slideMaster1.xml'),
        ('notesMaster', 'notesMasters/notesMaster1.xml'),
        *(('slide',f'slides/slide{i}.xml') for i in range(1, count+1)),
        ('theme', 'theme/theme1.xml')])
    cs = f'<p:cSld><p:spTree>{_GROUP}</p:spTree></p:cSld>'
    _put(z, 'ppt/slideMasters/slideMaster1.xml', f'<p:sldMaster {_NS}>{cs}{_MAP}'
         '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
         '</p:sldMaster>')
    _rels(z, 'ppt/slideMasters/slideMaster1.xml', [
        ('slideLayout', '../slideLayouts/slideLayout1.xml'), ('theme', '../theme/theme1.xml')])
    _put(z, 'ppt/slideLayouts/slideLayout1.xml',
         f'<p:sldLayout {_NS} type="blank" preserve="1">{cs}</p:sldLayout>')
    _rels(z, 'ppt/slideLayouts/slideLayout1.xml', [('slideMaster','../slideMasters/slideMaster1.xml')])
    notes_shapes = ''
    for i, (kind, y, h) in enumerate([('sldImg',42,303), ('body',370,312)]):
        notes_shapes += (f'<p:sp><p:nvSpPr><p:cNvPr id="{i+2}" name="{kind}"/><p:cNvSpPr/>'
                         f'<p:nvPr><p:ph type="{kind}" idx="{i}"/></p:nvPr></p:nvSpPr>'
                         f'<p:spPr>{_transform(36,y,468,h)}</p:spPr></p:sp>')
    _put(z, 'ppt/notesMasters/notesMaster1.xml',
         f'<p:notesMaster {_NS}><p:cSld><p:spTree>{_GROUP}{notes_shapes}'
         f'</p:spTree></p:cSld>{_MAP}</p:notesMaster>')
    # PowerPoint expects the notes master to own a separate theme part.
    _rels(z, 'ppt/notesMasters/notesMaster1.xml', [('theme', '../theme/theme2.xml')])
    _put(z, 'ppt/theme/theme1.xml', _theme())
    _put(z, 'ppt/theme/theme2.xml', _theme())
    types = {'presentation':'presentation.main', 'slideMasters/slideMaster1':'slideMaster',
             'slideLayouts/slideLayout1':'slideLayout', 'notesMasters/notesMaster1':'notesMaster'}
    for i in range(1, count+1):
        types[f'slides/slide{i}'] = 'slide'
        types[f'notesSlides/notesSlide{i}'] = 'notesSlide'
    overrides = ''.join(f'<Override PartName="/ppt/{file}.xml" ContentType="application/vnd.'
                        f'openxmlformats-officedocument.presentationml.{kind}+xml"/>'
                        for file,kind in types.items())
    _put(z, '[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="xml" ContentType="application/xml"/>'
         '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>'
         '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
         '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
         f'{overrides}</Types>')


def _put(z, name, data):
    z.writestr(name, (_XML+data).encode('utf-8'))


def _rels(z, name, pairs):
    folder, _, filename = name.rpartition('/')
    path = (folder+'/' if folder else '')+'_rels/'+filename+'.rels'
    rels = []
    for i,(kind,target) in enumerate(pairs,1):
        mode = ' TargetMode="External"' if kind == 'hyperlink' else ''
        rels.append(f'<Relationship Id="rId{i}" Type="{_R}/{kind}" Target="{_x(target)}"{mode}/>')
    _put(z, path, '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
         + ''.join(rels) + '</Relationships>')


def _embed(z, file, i):
    with Image.open(file) as im:
        if im.format in ('JPEG','PNG') and im.getexif().get(274, 1) == 1:
            ext = 'jpg' if im.format == 'JPEG' else 'png'
            uri = f'media/figure{i}.{ext}'
            ratio = im.width / im.height
            z.write(file, 'ppt/'+uri, compress_type=ZIP_STORED)
        else:
            uri = f'media/figure{i}.png'
            im = ImageOps.exif_transpose(im)
            ratio = im.width / im.height
            b = io.BytesIO()
            im.convert('RGBA').save(b, format='PNG')
            z.writestr('ppt/'+uri, b.getvalue(), compress_type=ZIP_STORED)
    return '../'+uri, ratio


def build_pptx(title, items):
    """Return one 16:9 slide per selection, in order, with full sources in the notes."""
    items = list(items)
    if not items:
        raise ValueError('请先选择一幅图。')
    out = io.BytesIO()
    embedded = {}
    fields = 'title en authors journal date doi label caption page note panel result'.split()
    with ZipFile(out, 'w', ZIP_DEFLATED, compresslevel=5) as z:
        _static(z, len(items))
        for i, item in enumerate(items,1):
            d = {key:_clean(item.get(key)) for key in fields}
            d['collection'] = _clean(title) or '叶脉'
            d['preprint'] = bool(item.get('preprint'))
            d['doi'] = re.sub(r'^https?://(?:dx\.)?doi\.org/', '', d['doi'], flags=re.I)
            if not re.fullmatch(r'10\.\d{4,9}/\S+', d['doi']):
                d['doi'] = ''
            file = Path(item['image'])
            if file not in embedded:
                embedded[file] = _embed(z, file, i)
            target, ratio = embedded[file]
            slide = _Slide(d, f'{i:02d} / {len(items):02d}', ratio).render()
            _put(z, f'ppt/slides/slide{i}.xml', slide)
            _put(z, f'ppt/notesSlides/notesSlide{i}.xml', _notes(d))
            rels = [('slideLayout', '../slideLayouts/slideLayout1.xml'), ('image', target),
                    ('notesSlide', f'../notesSlides/notesSlide{i}.xml')]
            if d['doi']:
                rels.append(('hyperlink','https://doi.org/'+quote(d['doi'], safe='/.:;-_()')))
            _rels(z, f'ppt/slides/slide{i}.xml', rels)
            _rels(z, f'ppt/notesSlides/notesSlide{i}.xml', [
                ('notesMaster','../notesMasters/notesMaster1.xml'), ('slide',f'../slides/slide{i}.xml')])
    return out.getvalue()
