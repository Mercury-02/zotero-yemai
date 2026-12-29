"""叶脉 · Windows 本地图版库。只读发现图源，托管离线 UI。"""
import contextlib
import ctypes
import errno
import functools
import gzip
import io
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import socket
import sys
import tempfile
import threading
import time
import traceback
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlsplit, quote
from PIL import Image
import ingest
import core
import deck
import pdfpages
import localstore
headless = "--zotero" in sys.argv
pdf_lock = threading.Lock()

ROOT = Path(__file__).resolve().parent
DEFAULT = ["", ""]
DATA = Path(os.environ.get("VEIN_DATA_DIR") or Path(os.environ.get("LOCALAPPDATA",str(ROOT)))/"YeMai")
TEST = "--test" in sys.argv
_isolated = TEST or bool(os.environ.get("VEIN_DATA_DIR")) or "hostlab" in DATA.parts
DAILY = None
PREFIX = "/" + secrets.token_urlsafe(26) + "/"
lock = threading.RLock()
update_lock = threading.Lock()
visual_lock = threading.Lock()
visual_gen = 0
visual_index = None
visual_state = {"stage":"idle","done":0,"total":0}
lastping = time.monotonic()
done=threading.Event()
active_windows=0
version = "1.1.0"
statefile = DATA/"library.json"
snapshot_file=DATA/"zotero-index-v1.json"
snapshot_lock=DATA/"zotero-index-v1.lock"
shared_session=DATA/"session.json"
alive=shared_session
static = {"":"index.html","app.js":"app.js","style.css":"style.css","herb.svg":"herb.svg","brand.svg":"brand.svg","favicon.ico":"vein.ico"}
MIME = {"ico":"image/x-icon","svg":"image/svg+xml","html":"text/html; charset=utf-8","css":"text/css; charset=utf-8",
        "js":"text/javascript; charset=utf-8","jpg":"image/jpeg","jpeg":"image/jpeg","png":"image/png","webp":"image/webp","pdf":"application/pdf","json":"application/json; charset=utf-8","md":"text/markdown; charset=utf-8",
        "pptx":"application/vnd.openxmlformats-officedocument.presentationml.presentation"}
def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',',':')).encode('utf-8')

def publish(tmp,path):
    """Some redirected Windows folders reject even same-dir rename with EXDEV."""
    try:
        os.replace(tmp,path)
    except OSError as exc:
        if exc.errno!=errno.EXDEV and getattr(exc,'winerror',None)!=17:
            raise
        payload=tmp.read_bytes()
        with path.open('wb') as target:
            target.write(payload)
            target.flush()
            os.fsync(target.fileno())
        if path.read_bytes()!=payload:
            raise OSError('文件未能完整写入，已保留待恢复副本。')
        with contextlib.suppress(OSError):tmp.unlink()

def atomic(path,obj):
    if path==statefile and path.exists():
        old=path.read_bytes()
        json.loads(old)
        localstore.put(DATA/"library.bak",old)
    localstore.put(path,dump(obj))
def readstate(readonly=False):
    initial={'rev':0, 'stars':[], 'boards':[
                {'id':'identity','name':'C₄ 细胞身份与调控','ids':[
                 'f083bc2008242a5cb','f979bd54d22365963','f9fb15e81b5f5f00c',
                 'fa1cb9bcb5caa52e8','f3c19a69cd2a30d5a','f23631388f15040c0']},
                {'id':'talk','name':'下次组会','ids':[]}],
             'marks':{},'history':[], 'roots':DEFAULT}
    pending=statefile.with_suffix('.writing')
    if not statefile.exists() and not pending.exists(): return initial
    try:
        return initial | json.loads(statefile.read_text('utf8'))
    except Exception:
        # Don't overwrite a damaged library or replace a good backup with it.
        for src in [pending,DATA/"library.bak"]:
            try:
                good=json.loads(src.read_text("utf8"))
                if isinstance(good,dict) and "rev" in good:break
            except (OSError,ValueError):pass
        else:raise OSError('本地笔记文件无法读取，请核对 library.json 和 library.bak。')
        if not readonly and statefile.exists():
            publish(statefile,DATA/("damaged-%d.json"%time.time()))
        return initial|good
def assert_valid(test,msg="参数有误"):
    if not test: raise ValueError(msg)
def latest_state():
    global state
    with lock:
        current=readstate(readonly=True)
        if current.get("rev",-1)>=state.get("rev",0):state=current
        return state

@contextlib.contextmanager
def guarded_state():
    with lock,localstore.lease(DATA/'zotero-boards.lock'):
        # An existing standalone app predates disk revision checks. Let its
        # active session finish rather than overwrite an unsaved board.
        if alive!=shared_session and shared_session.is_file():
            try:shared=json.loads(shared_session.read_text("utf8"))
            except (ValueError,OSError):shared={}
            if not isinstance(shared,dict) or shared.get('coordinated')!=1:
                if active_url(shared_session):
                    raise ValueError('独立版叶脉正在使用图板。请先在独立版保存并关闭，再刷新图板。')
        latest_state()
        yield

def update(data):
    global state
    with guarded_state():
        assert_valid(data.get("rev")==state.get("rev"),"资料已在另一窗口改动。请重新加载，避免覆盖。")
        new={**state, **{k:data[k] for k in ('boards','stars','marks','history') if k in data},'rev':state['rev']+1}
        def valid_id(i): return isinstance(i,str) and bool(re.fullmatch('[0-9a-zA-Z_-]{1,90}',i))
        # The reader sends one small note update instead of serializing every
        # board and note. Use the same revision lock and validation as full saves.
        if 'noteUpdate' in data:
            delta=data['noteUpdate']
            assert_valid(set(data)=={'rev','noteUpdate'} and isinstance(delta,dict)
                         and valid_id(delta.get('id')) and isinstance(delta.get('note'),str))
            key=delta['id']
            new['marks']={**state['marks'],key:{**state['marks'].get(key,{}),'note':delta['note']}}
        def ids(lst): return isinstance(lst,list) and all(valid_id(k) for k in lst)
        assert_valid(ids(new['stars']) and ids(new['history']))
        assert_valid(isinstance(new['boards'],list) and all(isinstance(b,dict) and valid_id(b.get("id")) and
             isinstance(b.get('name'),str) and 0<len(b['name'])<=70 and ids(b.get("ids")) for b in new['boards']))
        assert_valid(isinstance(new['marks'],dict) and all(valid_id(k) and isinstance(v,dict) and
                      isinstance(v.get("note",""),str) and isinstance(v.get('panel',''),str) and
                      len(v.get("note",""))<=9000 for k,v in new['marks'].items()))
        for m in new['marks'].values():
            c=m.get('crop')
            if c:
                assert_valid(isinstance(c,list) and len(c)==4 and all(isinstance(n,(float,int)) and math.isfinite(n) and 0<=n<=1 for n in c) and c[2]>c[0] and c[3]>c[1])
        atomic(statefile,new)
        state=new
        return {'rev':new['rev']}

def daily_directory(args, isolated):
    """Use the same archive for snapshot and live views, including old libraries."""
    if "--zotero" not in args:
        return None
    if "--papers" in args:
        index = args.index("--papers") + 1
        if args.count("--papers") != 1 or index >= len(args) or not Path(args[index]).is_absolute():
            raise ValueError("论文归档目录需为绝对路径。")
        return Path(args[index])
    if "VEIN_DAILY_DIR" in os.environ:
        path = os.environ["VEIN_DAILY_DIR"]
        return Path(path) if path else None
    local = os.environ.get("LOCALAPPDATA")
    if local and not isolated:
        return Path(local) / "JunResearch" / "Papers"
    return None


def load_library(roots):
    papers=[]
    extra=[]
    seen=set()
    failures=[]
    for num,(name,loader) in enumerate([("每周论文",ingest),("核心文献",core)]):
        if not roots[num]: continue
        if not Path(roots[num]).is_dir():
            failures.append(name+"目录不存在")
            continue
        try:
            for p in loader.scan(Path(roots[num])):
                if p['id'] in seen: continue
                if not p.get('figures'):
                    extra.append(p)
                    continue
                seen.add(p['id'])
                papers.append(p)
        except Exception as e:
            failures.append(name+"读取失败")
            traceback.print_exc()
    if DAILY and DAILY.is_dir():
        try:
            seen.update(p['id'] for p in extra)
            for p in ingest.scan_daily(DAILY):
                if p['id'] in seen: continue
                seen.add(p['id'])
                (papers if p['figures'] else extra).append(p)
        except OSError:
            failures.append("每日选读目录暂时无法读取")
    papers.extend(pdfpages.referenced(DATA))
    byid={}
    public=[]
    for p in papers:
        pp={k:v for k,v in p.items() if k not in ('md','pdf','figures')}
        pp['pdf']=bool(p.get('pdf'))
        pp["figures"]=[]
        for f in p['figures']:
            if f['id'] in byid: continue
            byid[f['id']]=(p,f)
            ff={k:v for k,v in f.items() if k!='image'}
            pp['figures'].append(ff)
        public.append(pp)
    obj={'papers':public,'warnings':failures, 'scanned':time.strftime("%H:%M"), 'version':version, 'dataDir':str(DATA)}
    def local(p):
        fields=('id','title','en','authors','journal','date','doi','url','topic','topicName','topics',
                'preprint','summary','relevance','md','pdf','dailyKey','sourceNote','core','key','itemKey',
                'fromZotero','versionStamp','libraryID')
        x={k:p[k] for k in fields if k in p}
        x['figures']=[]
        for f in p['figures']:
            item={k:f[k] for k in ('id','label','caption','page','text','fullPage') if k in f}
            item['image']=os.path.abspath(f['image'])
            item['panels']=[{k:panel[k] for k in ('label','why','how','result','conclusion') if k in panel}
                            for panel in f.get('panels',[])]
            x['figures'].append(item)
        return x
    return byid,gzip.compress(dump(obj),compresslevel=2),gzip.compress(dump(dict(papers=[local(p) for p in papers+extra],warnings=failures)),compresslevel=1)

def publish_snapshot(fresh,started):
    idx=json.loads(gzip.decompress(fresh[2]))
    idx.update(schema=1,generatedAt=int(time.time()*1000),version=version,scanStarted=int(started*1000))
    with localstore.lease(snapshot_lock,timeout=12):
        try:prior=json.loads(snapshot_file.read_bytes())
        except (OSError,ValueError):prior=None
        if isinstance(prior,dict) and prior.get('schema')==1 and isinstance(prior.get('papers'),list):
            # A later concurrent scan won the race. Do not roll the index back.
            when=prior.get('scanStarted')
            if isinstance(when,int) and idx['scanStarted']<when<=idx['generatedAt']:return
            old=prior['papers']
            if old and (not idx['papers'] or
                        (not fresh[0] and any(p.get('figures') for p in old if isinstance(p,dict))) or
                        (idx['warnings'] and len(idx['papers'])<len(old))):
                raise ValueError('未能完整读取图库，已保留上次索引。')
        localstore.put(snapshot_file,dump(idx))

def sync_snapshot(fresh,started):
    if not headless:return
    try:publish_snapshot(fresh,started)
    except (OSError,ValueError):
        # A read-only profile must still be able to open the viewer.
        traceback.print_exc()

def refresh(data):
    global library,state,visual_index,visual_state,visual_gen
    with update_lock:
        previous=latest_state()
        roots=data.get('roots',previous['roots'])
        assert_valid(isinstance(roots,list) and len(roots)==2)
        if roots!=previous["roots"]:
            for path in roots:
                if not path: continue
                assert_valid(isinstance(path,str) and re.match(r"^[A-Za-z]:[\\/]",path) and len(Path(path).parts)>1 and Path(path).is_dir(),"请填写存在的本地资料文件夹。")
            assert_valid(any(roots),"请至少保留一个资料目录。")
        started=time.time()
        fresh=load_library(roots)
        if not fresh[0] and library[0]:
            raise ValueError('未识别到图版，已保留当前图库。请核对目录和文件格式。')
        with lock:
            if roots!=previous["roots"]:
                with guarded_state():
                    assert_valid(state['roots']==previous['roots'],'其他窗口已修改资料目录，请重新加载。')
                    new=dict(state,roots=roots,rev=state["rev"]+1)
                    atomic(statefile,new)
                    state=new
            library=fresh
            visual_gen+=1
            visual_index=None
            visual_state={"stage":"idle","done":0,"total":len(fresh[0])}
            thumbnail.cache_clear()
        sync_snapshot(fresh,started)
        return {"count":len(fresh[0])}

def build_index(gen,images):
    global visual_index,visual_state
    def progress(done,total):
        global visual_state
        with lock:
            if gen!=visual_gen:raise InterruptedError()
            visual_state={"stage":"building","done":int(done),"total":int(total)}
    try:
        with visual_lock:
            import visual
            cache=DATA/"features"
            cache.mkdir(exist_ok=True)
            index=visual.build(images,cache,progress)
        with lock:
            if gen==visual_gen:
                visual_index=index
                visual_state={"stage":"ready","done":len(images),"total":len(images)}
    except Exception as exc:
        traceback.print_exc()
        with lock:
            if gen==visual_gen:
                visual_state={"stage":"failed","message":"图像索引未完成。"+str(exc)[:160]}

def prep_visual():
    global visual_state
    with lock:
        if visual_state.get("stage") in ("idle","failed"):
            jobs=[(k,f['image']) for k,(p,f) in library[0].items()]
            assert_valid(jobs,"本地还没有图版。请先设置资料目录。")
            visual_state={"stage":"building","done":0,"total":len(jobs)}
            threading.Thread(target=build_index,args=(visual_gen,jobs),daemon=True).start()
        return visual_state

def rgb(im):
    if im.mode in ('RGBA','LA','P') and ('A' in im.mode or 'transparency' in im.info):
        color=Image.new('RGB',im.size,'white')
        alpha=im.convert("RGBA")
        color.paste(alpha,mask=alpha.getchannel('A'))
        return color
    return im.convert("RGB") if im.mode!="RGB" else im
@functools.lru_cache(maxsize=240)
def thumbnail(path,mtime):
    with Image.open(path) as im:
        im.thumbnail((750,530),Image.Resampling.LANCZOS,reducing_gap=2.0)
        buf=io.BytesIO()
        rgb(im).save(buf,"JPEG",quality=88,subsampling=0)
        return buf.getvalue()
def crop_image(path,crop):
    with Image.open(path) as im:
        w,h=im.size
        x,y,x2,y2=(round(v*t) for v,t in zip(crop,[w,h,w,h]))
        assert_valid(x2>x and y2>y,"选区太小，请重新框选。")
        return im.crop((x,y,x2,y2))
def export_item(data,out_type):
    figures=library[0]
    name=str(data.get('name') or "叶脉图集")[:70]
    ids=data.get('ids',[])
    assert_valid(ids and len(ids)<=80, "每次可导出 1 至 80 张图版。")
    assert_valid(all(i in figures for i in ids),"部分图源已失效，请刷新后重试。")
    marks=state['marks']
    items=[]
    lines=["# "+name,"","图注和解读来自本地资料，引用请核对原文。",""]
    with tempfile.TemporaryDirectory(dir=DATA) as scratch:
        for index,i in enumerate(ids):
            p,f=figures[i]
            m=marks.get(i,{})
            it={**p, **f, 'panel':m.get('panel',''),'note':m.get('note','')}
            panel=next((a for a in f['panels'] if a['label']==it['panel']),{})
            it['result']=panel.get('result') or panel.get('conclusion') or ""
            if m.get("crop"):
                it['label']+=" · 局部"
                if out_type=='pptx':
                    path=Path(scratch)/(str(index)+'.png')
                    crop_image(f['image'],m['crop']).save(path)
                    it['image']=str(path)
            items.append(it)
            if out_type=="md":
                label=it["label"]+" "+it["panel"]
                lines+=[f"## {index+1}. {label} · {f['caption']}", '',
                        f"**{p['title']}**", "", p['en'], "",p["authors"],"",
                        " · ".join(str(x) for x in [p.get("journal"), p.get("date"),"预印本" if p.get("preprint") else "",f"PDF 第 {f['page']} 页" if f['page'] else ''] if x),""]
                if p.get('doi'): lines+=["[DOI "+p["doi"]+"](https://doi.org/"+quote(p["doi"],safe='/._-')+")",""]
                if p.get('pdf'): lines+=["[本地 PDF]("+Path(p["pdf"]).as_uri()+("#page="+str(f["page"]) if f["page"] else '')+")",""]
                lines+=["![完整图版]("+Path(f['image']).as_uri()+")",""]
                if m.get('crop'): lines+=["已标记局部。此处引用完整图版。",""]
                if it['result']:lines+=["**面板解读**　"+it['result'],""]
                if it["note"]:lines+=["**我的笔记**","",it['note'],""]
        content=deck.build_pptx(name,items) if out_type=='pptx' else '\n'.join(lines).encode("utf8")
        return content, re.sub(r'[<>:"/\\|?*\x00-\x1f]','_',name)+"."+out_type

class Server(ThreadingHTTPServer):
    request_queue_size=48
    def handle_error(self,*args):
        pass
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def reply(self,body=b'',fmt='json',status=200,*,name='',cached=False,compressed=False,extra=None):
        self.send_response(status)
        self.send_header("Content-Type",MIME.get(fmt,"application/octet-stream"))
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","private, max-age=1200" if cached else "no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Frame-Options","SAMEORIGIN")
        if fmt!='pdf':self.send_header("Content-Security-Policy","default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'; object-src 'none'")
        if name:self.send_header("Content-Disposition","attachment; filename*=UTF-8''"+quote(name,safe=''))
        if compressed:self.send_header("Content-Encoding","gzip")
        if extra:
            for k,v in extra.items():self.send_header(k,v)
        self.end_headers()
        if body:self.wfile.write(body)
    def route(self):
        global lastping,active_windows
        raw=urlsplit(self.path).path
        base="127.0.0.1:"+str(self.server.server_port)
        if not raw.startswith(PREFIX) or self.headers.get('Host')!=base or self.headers.get("Origin","http://"+base)!="http://"+base:
            return self.reply(status=403)
        path=raw[len(PREFIX):]
        lastping=time.monotonic()
        if self.command=="GET":
            if path=="api/active":
                self.send_response(200)
                self.send_header("Content-Type","text/event-stream")
                self.send_header("Cache-Control","no-store")
                self.end_headers()
                with lock:
                    active_windows+=1
                try:
                    self.connection.settimeout(18)
                    self.wfile.write(b"data: ready\n\n")
                    while not done.is_set():
                        try:
                            if not self.connection.recv(1):break
                        except socket.timeout:
                            self.wfile.write(b": ping\n\n")
                finally:
                    with lock:
                        active_windows-=1
                        lastping=time.monotonic()
                return
            if path in static:
                filename=static[path]
                return self.reply((ROOT/'web'/filename).read_bytes(),filename.rsplit('.',1)[1])
            if path=='api/ping':return self.reply(dump({'ok':True,'zotero':1}))
            if path=='api/zotero':return self.reply(library[2],compressed=True)
            if path=='api/progress':return self.reply(dump(visual_state))
            if path=='api/state':return self.reply(dump(latest_state()))
            if path=='api/library':return self.reply(library[1],compressed=True)
            op,_,key=path.partition('/')
            if op=='pdf':key=key.removesuffix('.pdf')
            if op in ('thumb','image','pdf','clip') and key in library[0]:
                p,f=library[0][key]
                if op=='pdf' and not p.get('pdf'):return self.reply(status=404)
                target=Path(p['pdf'] if op=='pdf' else f["image"])
                ext=target.suffix.lower().lstrip('.')
                if (op=='pdf' and ext!='pdf') or (op!='pdf' and ext not in ('png','jpg','jpeg','webp')):return self.reply(status=404)
                if op=='thumb':return self.reply(thumbnail(str(target),target.stat().st_mtime_ns),'jpg',cached=True)
                if op=='clip':
                    mark=state['marks'].get(key,{})
                    # Embedded Gecko hands off image saves and clipboard writes
                    # to Zotero. Supply a real PNG even for uncropped JPEG/WebP.
                    crop=mark.get("crop")
                    if crop or (headless and ext!="png"):
                        buf=io.BytesIO()
                        with (crop_image(target,crop) if crop else Image.open(target)) as image:
                            if image.mode in ('CMYK','YCbCr'):image=image.convert("RGB")
                            image.save(buf,'PNG')
                        return self.reply(buf.getvalue(),"png")
                if op=='pdf':
                    length=target.stat().st_size
                    r=re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range",""))
                    if r and (r[1] or r[2]):
                        start=int(r[1]) if r[1] else max(0,length-int(r[2]))
                        end=min(int(r[2]),length-1) if r[1] and r[2] else length-1
                        if start>end:return self.reply(status=416,extra={"Content-Range":f"bytes */{length}"})
                        with target.open("rb") as fp:
                            fp.seek(start)
                            return self.reply(fp.read(end-start+1),ext,206,extra={"Accept-Ranges":"bytes","Content-Range":f"bytes {start}-{end}/{length}"})
                    return self.reply(target.read_bytes(),ext,extra={"Accept-Ranges":"bytes"})
                return self.reply(target.read_bytes(),ext,cached=op=="image")
        elif self.command=="POST":
            n=int(self.headers.get("Content-Length","0"))
            if path=='api/match':
                assert_valid(0<n<=16*1024**2 and self.headers.get("Content-Type") in ('image/jpeg','image/png','image/webp'),"请使用 16 MB 以内的 PNG、JPEG 或 WebP 截图。")
                index=visual_index
                assert_valid(index is not None,"图像索引正在更新，请稍后重试。")
                raw=self.rfile.read(n)
                try:
                    with Image.open(io.BytesIO(raw),formats=['PNG','JPEG','WEBP']) as im:
                        assert_valid(im.width*im.height <= 32000000 and min(im.size)>=24)
                except Exception:
                    raise ValueError("截图无法读取、过小或超过 3200 万像素。")
                import visual
                with visual_lock:
                    hits=visual.search(index,raw)
                return self.reply(dump({"hits":hits}))
            assert_valid(0<=n<=12*1024**2 and self.headers.get('Content-Type','').startswith('application/json'))
            data=json.loads(self.rfile.read(n) or b'{}')
            assert_valid(isinstance(data,dict))
            if TEST and path=="api/stop":
                self.reply(b'{}')
                done.set()
                return
            if path=="api/visual":return self.reply(dump(prep_visual()))
            if path=='api/zotero-add':
                with pdf_lock,localstore.lease(DATA/'zotero-capture.lock',timeout=50):
                    got=pdfpages.capture(DATA,data)
                    refresh({})
                    return self.reply(dump(got))
            if path=="api/state":return self.reply(dump(update(data)))
            if path=="api/refresh":return self.reply(dump(refresh(data)))
            if path in ("api/pptx","api/md"):
                fmt=path.rsplit("/",1)[-1]
                payload,filename=export_item(data,fmt)
                return self.reply(payload,fmt,name=filename)
            if path=="api/reveal":
                item=library[0].get(data.get("id"))
                assert_valid(item is not None)
                target=Path((item[0]['md'] or item[0]['pdf']) if data.get("kind")=="md" else item[1]["image"])
                assert_valid(target.is_file(),"源文件已移动。请刷新图库。")
                if not TEST: subprocess.Popen(["explorer.exe", "/select,",str(target)])
                return self.reply(b'{}')
        self.reply(status=404)
    def do_GET(self):
        try:self.route()
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
        except FileNotFoundError:self.reply(dump({"error":"找不到本地文件。请检查资料目录并刷新。"}),status=404)
        except (ValueError,KeyError,TypeError) as e:self.reply(dump({"error":str(e)[:200] or '请检查所选内容。'}),status=400)
        except Exception as e:
            traceback.print_exc()
            self.reply(dump({"error":"操作未完成。"+str(e)[:160]}),status=500)
    do_POST=do_GET

def open_window(url):
    import webbrowser
    for base in ('ProgramFiles(x86)','ProgramFiles','LOCALAPPDATA'):
        if not os.environ.get(base):
            continue
        for browser in ('Microsoft/Edge/Application/msedge.exe','Google/Chrome/Application/chrome.exe'):
            file=Path(os.environ[base])/browser
            if file.is_file():
                try:
                    subprocess.Popen([str(file),'--app='+url,'--window-size=1480,960','--no-first-run'])
                    return
                except OSError: pass
    if not webbrowser.open(url): os.startfile(url)
def active_url(marker=None):
    import http.client
    try:
        info=json.loads((marker or alive).read_text('utf8'))
        port=info['port']
        if type(port) is not int or not 1024<=port<=65535:return
        if not re.fullmatch(r"/[A-Za-z0-9_-]{20,64}/",info["prefix"]):return
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1',port,timeout=.35)) as client:
            client.request('GET',info['prefix']+'api/ping')
            response=client.getresponse()
            if response.status==200 and json.loads(response.read(512)).get('ok'):
                return 'http://127.0.0.1:'+str(port)+info['prefix']
    except (OSError,TypeError,ValueError,KeyError,AttributeError,http.client.HTTPException):
        pass

@contextlib.contextmanager
def single_instance():
    # A legacy executable (even an error dialog) can hold an unowned handle
    # indefinitely. Windows ownership, not the handle's existence, is the lock.
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    create=kernel.CreateMutexW
    create.argtypes=(ctypes.c_void_p,ctypes.c_int,ctypes.c_wchar_p)
    create.restype=ctypes.c_void_p
    wait=kernel.WaitForSingleObject
    wait.argtypes=(ctypes.c_void_p,ctypes.c_uint32)
    wait.restype=ctypes.c_uint32
    kernel.ReleaseMutex.argtypes=(ctypes.c_void_p,)
    kernel.CloseHandle.argtypes=(ctypes.c_void_p,)
    ctypes.set_last_error(0)
    handle=create(None,False,'Local\\YeMai_v1_'+str(DATA).replace('\\','-').replace(':','-'))
    existing=ctypes.get_last_error()==183
    if not handle:raise ctypes.WinError(ctypes.get_last_error())
    owned=False
    try:
        deadline=time.monotonic()+17
        while True:
            result=wait(handle,120)
            if result in (0,0x80): # WAIT_OBJECT_0 or WAIT_ABANDONED
                owned=True
                break
            if result!=0x102:raise ctypes.WinError(ctypes.get_last_error())
            url=active_url()
            if url:
                yield url
                return
            if time.monotonic()>=deadline:raise TimeoutError('图库仍在启动，请稍后刷新。')
        # Older versions only created a handle. Allow their startup scan
        # to publish a usable marker before replacing a stale session.
        until=time.monotonic()+(4 if existing and result==0 else 0)
        while True:
            url=active_url()
            if url or time.monotonic()>=until:break
            time.sleep(.18)
        yield url
    finally:
        if owned:kernel.ReleaseMutex(handle)
        kernel.CloseHandle(handle)

def repair_session(expected):
    try:info=json.loads(alive.read_text("utf8"))
    except (OSError,ValueError):info=None
    if info==expected:return
    # Never take the marker of another live service, including a legacy one.
    if info and active_url():return
    atomic(alive,expected)

def serve():
    global state,library,lastping
    state=readstate(readonly=True)
    started=time.time()
    library=load_library(state['roots'])
    sync_snapshot(library,started)
    server=Server(('127.0.0.1',0),Handler)
    url=f'http://127.0.0.1:{server.server_port}{PREFIX}'
    expected={'port':server.server_port,'prefix':PREFIX,'pid':os.getpid(),'coordinated':1}
    atomic(alive,expected)
    if TEST:
        print(url,flush=True)
        print("indexed",len(library[0]),flush=True)
    elif not headless:open_window(url)
    lastping=time.monotonic()
    heartbeat=lastping
    server.timeout=2
    idle_limit=105 if alive!=shared_session else (360 if headless else 100)
    try:
        while not done.is_set() and (TEST or active_windows or pdf_lock.locked() or update_lock.locked()
                or visual_state.get('stage')=='building' or time.monotonic()-lastping<idle_limit):
            server.handle_request()
            if time.monotonic()-heartbeat>1.5:
                heartbeat=time.monotonic()
                with contextlib.suppress(OSError):repair_session(expected)
    finally:
        server.server_close()
        with contextlib.suppress(OSError,ValueError,AttributeError):
            if json.loads(alive.read_text('utf8')).get('prefix')==PREFIX:alive.unlink()

def serve_zotero():
    # A named mutex can be shared by unrelated virtualised profiles. Keep
    # a separate lease next to the session file actually visible to Zotero.
    if active_url():return
    with localstore.lease(alive.with_suffix('.lock'),timeout=0):
        if not active_url():serve()

def main():
    global alive, DAILY
    DAILY = daily_directory(sys.argv[1:], _isolated)
    DATA.mkdir(parents=True,exist_ok=True)
    if headless and '--snapshot' in sys.argv:
        # No server, no session lease, no board writes or repair side effects.
        started=time.time()
        return publish_snapshot(load_library(readstate(readonly=True)['roots']),started)
    if headless and "--session-id" in sys.argv:
        name=sys.argv[sys.argv.index("--session-id")+1]
        if not re.fullmatch(r"[A-Za-z0-9_-]{8,48}",name):
            raise ValueError("无效的会话标识。")
        alive=DATA/("zotero-session-"+name+".json")
    if headless:
        try:return serve_zotero()
        except TimeoutError:
            # The owning process repairs missing markers during its heartbeat.
            # The client also probes for it while this duplicate exits.
            for attempt in range(42):
                if active_url():return
                time.sleep(.2)
            return serve_zotero()
    if TEST:return serve()
    with single_instance() as url:
        if not url:return serve()
        if not headless:open_window(url)

if __name__=="__main__":
    if sys.stdout is None:sys.stdout=open(os.devnull,'w')
    if sys.stderr is None:sys.stderr=open(os.devnull,'w')
    try:main()
    except Exception as e:
        if TEST and not headless:raise
        if headless:
            # A modal error box leaves the helper orphaned after Zotero closes.
            # Only write the error class and code. The workbench reports the failure.
            with contextlib.suppress(OSError):
                (DATA/('snapshot-error.txt' if '--snapshot' in sys.argv else 'startup-error.txt')).write_text(
                    f"{time.strftime('%Y-%m-%d %H:%M:%S')} {type(e).__name__} "
                    f"{getattr(e,'winerror',None) or getattr(e,'errno',None) or ''}\n",encoding='utf8')
            sys.exit(1)
        ctypes.windll.user32.MessageBoxW(0, "启动失败，请检查本地资料和目录权限。\n"+str(e)[:240], "叶脉", 16)
