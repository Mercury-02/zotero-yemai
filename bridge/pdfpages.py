"""Select figure-caption pages from PDFs explicitly chosen in Zotero."""
import json, hashlib, os, re
from pathlib import Path
from contextlib import closing
from collections import Counter

LABEL=re.compile(r'^(?:Extended Data\s+|Supplementary\s+)?(?:Fig(?:ure)?\.?\s*[sS]?\d{1,3}|图\s*[sS]?\d{1,3})(?:[a-z])?(?=[ .:：。|｜、\u3000\-–—]|$)',re.I)
def identity(src):
    return hashlib.sha256(src.encode('utf-8')).hexdigest()[:20]
def referenced(data):
    root=data/'zotero-pages'
    if not root.is_dir():return
    for doc in sorted(root.glob("*/source.json")):
        try:
            p=json.loads(doc.read_text("utf-8"))
            pdf=Path(p['pdf'])
            if pdf.suffix.lower()!='.pdf' or not pdf.is_file():continue
            if list([pdf.stat().st_size,pdf.stat().st_mtime_ns])!=p['versionStamp']:continue
            p['figures']=[dict(f,image=str(doc.parent/f['image'])) for f in p['figures']
                       if re.fullmatch(r'\d+.png',f["image"]) and (doc.parent/f["image"]).is_file()]
            if p['figures']:yield p
        except (KeyError,ValueError,OSError,TypeError):continue
def has_artwork(page):
    """Reject captions on prose-only pages, even when they start a line."""
    w,h=page.get_size()
    paths=0
    for obj in page.get_objects(filter=[2,3,4,5],max_depth=1):
        try:
            x,y,u,v=obj.get_bounds()
        except Exception:
            return True
        a,b=abs(u-x),abs(v-y)
        if obj.type==2:
            paths+=1
            if paths>=20:return True
        if min(a,b)<12 or a*b<1800:continue
        if obj.type!=2 or a<.96*w or b<.96*h:return True
    return False

def capture(data,meta):
    import pypdfium2 as pdfium
    def val(k): return str(meta.get(k,'')).strip()[:1200]
    file=val('pdf')
    if not re.match(r'^[a-zA-Z]:[\\/]',file) or not file.lower().endswith('.pdf'):raise ValueError('请选择本机 PDF 附件。')
    pdf=Path(file).resolve(strict=True)
    if not re.match(r'^[a-zA-Z]:[\\/]',str(pdf)) or pdf.suffix.lower()!='.pdf' or not pdf.is_file():raise ValueError('仅支持本机 PDF。')
    stat=pdf.stat()
    if stat.st_size>128*1024*1024:raise ValueError('单篇 PDF 限 128 MB。')
    key=val('key')
    if not re.fullmatch('[A-Z0-9]{8}',key):raise ValueError('请从 Zotero 中选择 PDF 附件。')
    pid='z'+identity(str(meta.get('libraryID'))+':'+key)
    folder=data/'zotero-pages'/pid
    folder.mkdir(exist_ok=True,parents=True)
    doc=folder/'source.json'
    stamp=[stat.st_size,stat.st_mtime_ns]
    figures={}
    if doc.exists():
        try:
            existing=json.loads(doc.read_text('utf8'))
            if existing['versionStamp']==stamp:
                figures={f['page']:f for f in existing['figures'] if (folder/f['image']).is_file()}
        except (OSError,KeyError,ValueError):pass
    page_num=int(meta.get('page') or 0)
    with closing(pdfium.PdfDocument(str(pdf))) as book:
        if page_num<0 or page_num>len(book):raise ValueError('该附件共 %d 页，请核对 PDF 页码。'%len(book))
        for idx in ([page_num-1] if page_num else range(min(len(book),150))):
            if idx+1 in figures:continue
            with closing(book[idx]) as page:
                with closing(page.get_textpage()) as txt:
                    text=txt.get_text_bounded()[:32000].replace('\r','')
                cand=[]
                for row in text.splitlines():
                    row=row.strip()
                    m=LABEL.match(row)
                    if m:
                        rest=row[m.end():].strip()
                        if re.match(r'^(?:shows?|and|or|demonstrates?|was|were|is|are|presents?)\b',rest,re.I):continue
                        cand.append((m[0],row[:260]))
                if not page_num and (not cand or not has_artwork(page)):continue
                w,h=page.get_size()
                if min(w,h)<5 or max(w,h)>6000:continue
                dest=folder/(str(idx+1)+'.png')
                with closing(page.render(scale=min(2.4,2100/max(w,h)))) as bitmap:
                    bitmap.to_pil().save(dest,'PNG',compress_level=2)
                label=' / '.join(dict.fromkeys(x[0] for x in cand[:3])) or 'PDF '+str(idx+1)
                figures[idx+1]=dict(id=pid+'-'+str(idx+1),page=idx+1,label=label,caption=cand[0][1] if cand else 'PDF 第 %s 页'%page_num,
                       panels=[],text=text[:10000],image=dest.name,fullPage=True)
    if not figures:raise ValueError('前 150 页未发现同时包含图版和图注的页面。可以指定 PDF 页码收录单页。')
    out={k:val(k) for k in ('title','authors','journal','date','doi','url','key','itemKey')}
    out.update(id=pid,topic='P',topicName='Zotero 图页',topics=['P'],preprint=bool(meta.get('preprint')),
             fromZotero=True,versionStamp=stamp,md='',pdf=str(pdf),en=out["title"],summary='',relevance='',
             libraryID=int(meta.get('libraryID',0)),figures=[figures[k] for k in sorted(figures)],
             sourceNote='按 PDF 物理页收录。自动检出的图注和图号可能不完整，请对照原文。')
    raw=json.dumps(out,ensure_ascii=False).encode('utf8')
    tmp=doc.with_suffix('.writing')
    tmp.write_bytes(raw)
    try:os.replace(tmp,doc)
    except OSError as exc:
        if getattr(exc,'winerror',None)!=17:raise
        doc.write_bytes(raw)
        tmp.unlink(missing_ok=True)
    return {"paper":pid,"count":len(figures),"id":figures[page_num or min(figures)]['id']}
