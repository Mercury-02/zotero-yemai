"""Local text, caption anchors and PNG crops from a pinned PDFium build."""
import contextlib
import ctypes as c
import hashlib
from pathlib import Path
import re
import struct
import time
import unicodedata
import zlib

import layout

DLL_HASH = "8ce04d95762c702e1ca4ad22dc32cb3fbc196db80d77dfc9b5682059cb127eaa"


def library():
    path = Path(__file__).with_name("pdfium.dll")
    if hashlib.sha256(path.read_bytes()).hexdigest() != DLL_HASH:
        raise ValueError("PDF 引擎校验失败。")
    dll = c.CDLL(str(path), winmode=0x800)  # dependencies from System32 only
    p, i, d = c.c_void_p, c.c_int, c.c_double
    def bind(name,returns,*params):
        fn = getattr(dll,name)
        fn.argtypes = params
        fn.restype = returns
    bind("FPDF_InitLibrary", None)
    bind("FPDF_DestroyLibrary", None)
    bind("FPDF_LoadMemDocument",p,p,i,c.c_char_p)
    bind("FPDF_CloseDocument",None,p)
    bind("FPDF_GetPageCount",i,p)
    bind("FPDF_LoadPage",p,p,i)
    bind("FPDF_GetPageWidth",d,p)
    bind("FPDF_GetPageHeight",d,p)
    bind("FPDF_ClosePage",None,p)
    bind("FPDFText_LoadPage",p,p)
    bind("FPDFText_ClosePage",None,p)
    bind("FPDFText_CountChars",i,p)
    bind("FPDFText_GetUnicode",c.c_uint,p,i)
    bind("FPDFText_GetCharBox",i,p,i,*([c.POINTER(d)]*4))
    bind("FPDFBitmap_Create",p,i,i,i)
    bind("FPDFBitmap_Destroy",None,p)
    bind("FPDFBitmap_FillRect",i,p,i,i,i,i,c.c_ulong)
    bind("FPDFBitmap_GetBuffer",p,p)
    bind("FPDFBitmap_GetStride",i,p)
    bind("FPDF_RenderPageBitmap",None,p,p,i,i,i,i,i,i)
    bind("FPDFPage_CountObjects",i,p)
    bind("FPDFPage_GetObject",p,p,i)
    bind("FPDFPageObj_GetType",i,p)
    bind("FPDFPageObj_GetBounds",i,p,*([c.POINTER(c.c_float)]*4))
    return dll


def normal(s):
    plain=unicodedata.normalize("NFKD",s).lower()
    plain="".join(v for v in plain if not unicodedata.combining(v))
    return " ".join(re.findall(r"[a-z0-9]+",re.sub(r"(?<=\bc)[\s-]+(?=[34]\b)","",plain)))


def matches(paper,text):
    title,doi,body=normal(paper.title),normal(paper.doi),normal(text)
    if doi and doi in body:
        return True
    # Chinese titles often contain no latin tokens. Avoid accepting a match
    # solely because a short gene name occurs in an unrelated paper.
    if re.search(r"[\u3400-\u9fff]",paper.title):
        compact=lambda s:re.sub(r"[\W_]+","",unicodedata.normalize("NFKC",s).casefold())
        cn=compact(paper.title)
        return len(cn)>=5 and cn in compact(text)
    keys={k for k in title.split() if len(k)>3}
    return bool((title and title in body) or (keys and len(keys.intersection(body.split()))>=len(keys)*.65))


@contextlib.contextmanager
def open_pdf(data):
    if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-4096:]:
        raise ValueError("PDF 不完整。")
    pdf=library()
    pdf.FPDF_InitLibrary()
    doc=None
    try:
        doc=pdf.FPDF_LoadMemDocument(data,len(data),None)
        if not doc or not 1<=pdf.FPDF_GetPageCount(doc)<=180:
            raise ValueError("PDF 无法读取或页数超过 180 页。")
        yield pdf,doc
    finally:
        if doc:
            pdf.FPDF_CloseDocument(doc)
        pdf.FPDF_DestroyLibrary()


@contextlib.contextmanager
def opened(pdf,doc,n):
    page=pdf.FPDF_LoadPage(doc,n-1)
    if not page:
        raise ValueError("无法读取 PDF 页面。")
    try:
        yield page
    finally:
        pdf.FPDF_ClosePage(page)


def read_page(pdf,handle,n):
    width,height=pdf.FPDF_GetPageWidth(handle),pdf.FPDF_GetPageHeight(handle)
    if not (1<width<20000 and 1<height<20000):
        raise ValueError("PDF 尺寸异常。")
    text=pdf.FPDFText_LoadPage(handle)
    page=layout.Page(n,width,height,[])
    if not text:
        return page
    chars,boxes=[],[]
    def flush():
        if boxes and chars:
            s=" ".join("".join(chars).split())
            if s:
                left,top,right,bottom=zip(*boxes)
                page.lines.append(layout.Line(min(left),min(top),max(right),max(bottom),s))
        chars.clear()
        boxes.clear()
    vals=[c.c_double() for _ in range(4)]
    refs=[c.byref(v) for v in vals]
    try:
        for j in range(min(60000,pdf.FPDFText_CountChars(text))):
            code=pdf.FPDFText_GetUnicode(text,j)
            if code in (10,13):
                flush()
                continue
            if not 32<=code<=0x10ffff or 0xd800<=code<=0xdfff:
                continue
            ch=chr(code)
            if not ch.isspace() and pdf.FPDFText_GetCharBox(text,j,*refs):
                left,right,bottom,top=[v.value for v in vals]
                boxes.append((left,height-top,right,height-bottom))
            chars.append(ch)
        flush()
    finally:
        pdf.FPDFText_ClosePage(text)
    return page


def inspect(data,paper):
    pages=[]
    with open_pdf(data) as (pdf,doc):
        for n in range(1,pdf.FPDF_GetPageCount(doc)+1):
            with opened(pdf,doc,n) as handle:
                pages.append(read_page(pdf,handle,n))
    if not matches(paper," ".join(ln.text for pg in pages[:2] for ln in pg.lines)):
        raise ValueError("未能通过 PDF 前两页核实题名或 DOI。")
    ids={int(m[1]) for pg in pages for line in pg.lines if (m:=layout.CAPTION.match(line.text))}
    return pages,"、".join(f"Figure {n}" for n in sorted(ids) if n>0)


def raster(pdf,handle,page,cap,box=None):
    scale=min(300/72,cap/max(page.width,page.height))
    if box is None:
        box=(0,0,page.width,page.height)
    x,y,right,bottom=box
    w,h=int((right-x)*scale)+1,int((bottom-y)*scale)+1
    if not (1<=w<=cap+1 and 1<=h<=cap+1):
        raise ValueError("图版尺寸异常。")
    bmp=pdf.FPDFBitmap_Create(w,h,0)
    if not bmp:
        raise MemoryError()
    try:
        pdf.FPDFBitmap_FillRect(bmp,0,0,w,h,0xffffffff)
        pdf.FPDF_RenderPageBitmap(bmp,handle,-int(x*scale),-int(y*scale),
            int(page.width*scale),int(page.height*scale),0,0)
        stride=pdf.FPDFBitmap_GetStride(bmp)
        data=c.string_at(pdf.FPDFBitmap_GetBuffer(bmp),stride*h)
        if stride!=4*w:
            data=b"".join(data[k*stride:k*stride+4*w] for k in range(h))
        return w,h,scale,data
    finally:
        pdf.FPDFBitmap_Destroy(bmp)


def trim(pdf,handle,page,box):
    w,h,scale,pixels=raster(pdf,handle,page,900)
    # Scan the white page margin and ignore manuscript line numbers.
    labels=[ln for ln in page.lines if ln.right<.095*page.width and ln.text.isdigit()]
    x0=int(max(ln.right for ln in labels)*scale)+2 if len(labels)>=2 else 0
    start,end=max(0,int(box[1]*scale)),min(h,int(box[3]*scale))
    x,y,rx,ry=w,h,0,0
    ink=re.compile(rb"[\x00-\xe8]")
    for i in range(start,end):
        row=pixels[4*(i*w+x0):4*(i+1)*w]
        hit=ink.search(row)
        if hit:
            x=min(x,hit.start()//4+x0)
            rx=max(rx,w-ink.search(row[::-1]).start()//4)
            y=min(y,i)
            ry=i+1
    if rx-x<w*.21 or ry-y<h*.11:
        return None
    return max(0,x/scale-6),max(box[1],y/scale-6),min(page.width,rx/scale+6),min(box[3],ry/scale+6)


def render(pdf,handle,page,box):
    w,h,_,bgra=raster(pdf,handle,page,3400,box)
    if w<260 or h<120:
        raise ValueError("图版尺寸过小。")
    rgb=bytearray(w*h*3)
    rgb[::3],rgb[1::3],rgb[2::3]=bgra[2::4],bgra[1::4],bgra[::4]
    rows=b"".join(b"\0"+rgb[3*w*j:3*w*(j+1)] for j in range(h))
    def chunk(k,v):
        return struct.pack(">I",len(v))+k+v+struct.pack(">I",zlib.crc32(k+v))
    return (layout.PNG+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))+
            chunk(b"IDAT",zlib.compress(rows,5))+chunk(b"IEND",b""))


def plate(pdf,handle,page):
    coords=[c.c_float() for _ in range(4)]
    for k in range(min(2000,pdf.FPDFPage_CountObjects(handle))):
        item=pdf.FPDFPage_GetObject(handle,k)
        if (item and pdf.FPDFPageObj_GetType(item)==3 and
                pdf.FPDFPageObj_GetBounds(item,*(c.byref(x) for x in coords))):
            l,b,r,t=[x.value for x in coords]
            if r-l>page.width*.35 and t-b>page.height*.13:
                return True
    return False


def has_artwork(pdf,handle,page):
    """Do not present an isolated legend or a paragraph as a figure."""
    coords=[c.c_float() for _ in range(4)]
    paths=0
    for i in range(min(pdf.FPDFPage_CountObjects(handle),4000)):
        item=pdf.FPDFPage_GetObject(handle,i)
        if not item:continue
        kind=pdf.FPDFPageObj_GetType(item)
        if kind not in (2,3,4,5):continue
        if kind==2:
            paths+=1
            if paths>=20:return True
        if not pdf.FPDFPageObj_GetBounds(item,*(c.byref(v) for v in coords)):continue
        x,y,u,v=[z.value for z in coords]
        a,b=abs(u-x),abs(v-y)
        if min(a,b)<12 or a*b<1800:continue
        if kind!=2 or a<page.width*.96 or b<page.height*.96:return True
    return False


def extract(data,pages,wanted):
    if not wanted:
        return
    found=layout.anchors(pages,wanted)
    started=time.monotonic()
    with open_pdf(data) as (pdf,doc):
        # Manuscripts with all captions followed by separate plate pages.
        if 2<=len(wanted)<len(pages) and wanted==set(range(1,len(wanted)+1)):
            tail=pages[-len(wanted):]
            previous=" ".join(ln.text for pg in pages[max(0,len(pages)-len(tail)-4):-len(tail)] for ln in pg.lines)
            labels={int(m[1]) for m in re.finditer(layout.NUMBER+r"\s*[.:]",previous,re.I)}
            if (re.search(r"figure\s+(legends|captions)",previous,re.I) and wanted<=labels and
                    all(sum(len(l.text.strip()) for l in pg.lines)<360 for pg in tail)):
                plates={}
                for n,pg in enumerate(tail,1):
                    with opened(pdf,doc,pg.number) as h:
                        if plate(pdf,h,pg):
                            plates[n]=(pg,None)
                found=plates if set(plates)==wanted else {}
        for n in sorted(found):
            if time.monotonic()-started>300:
                break
            page,anchor=found[n]
            with opened(pdf,doc,page.number) as handle:
                if not has_artwork(pdf,handle,page):continue
                box=layout.figure_box(page,anchor) if anchor else (0,0,page.width,page.height)
                if box:
                    box=trim(pdf,handle,page,box)
                png=render(pdf,handle,page,box)
                if len(png)<=18*1024**2:
                    yield n,page.number,not bool(box),png
