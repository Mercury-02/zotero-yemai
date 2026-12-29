"""Shiye. All inference, storage and HTTP endpoints are local to this computer."""
import sys

# A radar job never opens the writer, its database or the local HTTP service.
# Dispatch before the normal application's exception dialog is registered.
if __name__ == "__main__" and "--radar-rank" in sys.argv[1:]:
    if len(sys.argv) != 3 or sys.argv[1] != "--radar-rank":
        sys.exit(2)
    try:
        from radar_rank import run_job
        sys.exit(run_job(sys.argv[2]))
    except Exception:
        sys.exit(1)

import os, argparse, json, threading, secrets, socket, time, re, traceback
import urllib.parse, webbrowser
import citationruntime
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT=Path(__file__).resolve().parent
WEB=ROOT/"web"
TOKEN=secrets.token_urlsafe(32)
JOBS={}
WORKING=threading.Lock()
WORD_MIME="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
# An embedded web view cannot download files. A one-use handle lets Zotero fetch
# the exact rendered snapshot without putting a title, path or draft in its URL.
WORD_LOCK=threading.Lock()
WORD_JOBS={}

def prepare_word(title,content):
    now=time.monotonic()
    ticket=secrets.token_hex(16)
    with WORD_LOCK:
        for key,(expires,_,_) in list(WORD_JOBS.items()):
            if expires<=now:
                del WORD_JOBS[key]
        if len(WORD_JOBS)>=4:
            WORD_JOBS.pop(next(iter(WORD_JOBS)))
        WORD_JOBS[ticket]=(now+60,title,content)
    return {"ticket":ticket}

def take_word(ticket):
    if not isinstance(ticket,str) or not re.fullmatch('[a-f0-9]{32}',ticket):
        raise ValueError('导出请求无效。')
    with WORD_LOCK:
        job=WORD_JOBS.pop(ticket,None)
    if not job or job[0]<=time.monotonic():
        raise ValueError('导出已过期，请重新导出。')
    return job[1],job[2]
def background_busy():
    return hasattr(LIB,'background_busy') and LIB.background_busy()
LAST=time.monotonic()
LAST_WINDOW=0.0
MIME={"html":"text/html; charset=utf-8","png":"image/png","svg":"image/svg+xml",
      "js":"text/javascript; charset=utf-8","css":"text/css; charset=utf-8"}

def log_problem():
    try:
        with (FOLDER/"diagnostic.log").open("a",encoding="utf-8") as out:
            traceback.print_exc(file=out)
    except Exception:
        pass

def task(key,name,raw,managed):
    try:
        def progress(i,n):
            JOBS[key]={"done":False,"current":i,"total":n}
        doc=LIB.add(name,raw,progress,managed)
        JOBS[key]={"done":True,"document":doc}
    except ValueError as e:
        JOBS[key]={"done":True,"error":str(e)}
    except Exception:
        log_problem()
        JOBS[key]={"done":True,"error":"无法完成索引，请检查文件是否完整。"}
    finally:
        WORKING.release()

class LocalServer(ThreadingHTTPServer):
    allow_reuse_address=False
    daemon_threads=True
    def get_request(self):
        connection,addr=super().get_request()
        connection.settimeout(180)
        return connection,addr
    def handle_error(self,request,client_address):
        if not isinstance(sys.exc_info()[1], (ConnectionError,TimeoutError)):
            log_problem()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def respond(self,content,mime="application/json; charset=utf-8",code=200,*,word_title=None):
        if not isinstance(content,bytes):
            content=json.dumps(content,ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type",mime)
        if word_title is not None:
            self.send_header("X-Shiye-Title",urllib.parse.quote(word_title,safe="",errors="replace"))
        self.send_header("Content-Length",str(len(content)))
        self.send_header("Content-Security-Policy","default-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cache-Control","no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.end_headers()
        self.wfile.write(content)

    def error(self,msg,code=400):
        self.respond({"error":msg},code=code)

    def valid(self):
        return self.headers.get("Host")==HOST and self.headers.get("Origin",URL)==URL

    def do_GET(self):
        if not self.valid():
            return self.error("此请求不可用。",403)
        path=self.path.split("?")[0]
        if path in ("/","/index.html"):
            b=(WEB/"index.html").read_bytes().replace(b"__SHIYE_TOKEN__",TOKEN.encode("ascii"))
            return self.respond(b,MIME["html"])
        if path=="/citeproc.js":
            try:
                return self.respond(CSL.processor(),MIME['js'])
            except (ValueError,KeyError,OSError):
                return self.error(citationruntime.MISSING,503)
        if path in ("/style.css","/app.js","/references.js","/icons.js","/marsh.png","/mark.svg"):
            return self.respond((WEB/path[1:]).read_bytes(),MIME[path.rsplit(".",1)[1]])
        return self.error("没有这个页面。",404)

    def do_POST(self):
        global LAST,LAST_WINDOW
        if not self.valid() or self.headers.get('X-Shiye')!=TOKEN:
            return self.error("连接已失效，请刷新。",403)
        LAST=time.monotonic()
        try:
            n=int(self.headers.get("Content-Length","0"))
            if not (0<=n<=(192*1024*1024 if self.path=="/api/import" else 8500000)):
                return self.error("文件或文稿过大。",413)
            buf=self.rfile.read(n)
            if len(buf)!=n:
                return self.error("接收不完整。")
            if self.path=="/api/import":
                name=urllib.parse.unquote(self.headers.get("X-Name",""))
                if not WORKING.acquire(blocking=False):
                    return self.error("有资料正在处理，请稍后再试。",409)
                while len(JOBS)>150:
                    del JOBS[next(iter(JOBS))]
                key=secrets.token_hex(12)
                JOBS[key]={"done":False,"current":0,"total":0}
                managed=self.headers.get('X-Zotero-Sync')=='1'
                threading.Thread(target=task,args=(key,name,buf,managed),daemon=True).start()
                return self.respond({"job":key})
            d=json.loads(buf or b"{}")
            if not isinstance(d,dict):
                return self.error("请求格式不正确。")
            action=self.path
            if action in ("/api/state", "/api/ping", "/api/new", "/api/save"):
                LAST_WINDOW=LAST
            if action=="/api/styles":
                result=CSL.styles()
            elif action=="/api/style-data":
                result=CSL.details(d)
            elif action=="/api/style-languages":
                result=CSL.languages()
            elif action=="/api/ping":
                result={"ok":True,"revision":LIB.revision}
            elif action=="/api/catalog":
                result={"docs":LIB.catalog(),"importing":WORKING.locked()}
            elif action=="/api/associate":
                result=LIB.associate(d['entries'])
            elif action=="/api/documents":
                result={"revision":LIB.revision,"docs":LIB.documents()}
            elif action=="/api/state":
                result=LIB.state(d.get("id",0))
            elif action=="/api/new":
                result=LIB.create()
            elif action=="/api/save-copy":
                result=LIB.save_copy(d)
            elif action=="/api/save":
                result=LIB.save(d)
            elif action=="/api/drop":
                result=LIB.drop(d["id"],d["rev"],d.get("active",0))
            elif action=="/api/search":
                result=LIB.search(d)
            elif action=="/api/detail":
                result=LIB.detail(d["id"])
            elif action=="/api/remove":
                LIB.remove_file(d["id"])
                result={"ok":True}
            elif action=="/api/progress":
                result=JOBS[d["job"]]
            elif action=="/api/word-file":
                title,data=take_word(d.get("ticket"))
                return self.respond(data,WORD_MIME,word_title=title)
            elif action in ("/api/export","/api/word-ticket"):
                title,body,refs=library.clean(d)
                present=set(re.findall(r"\[(\d+)\]",body))
                refs=sorted((r for r in refs if str(r['number']) in present),key=lambda r:r['number'])
                if action=="/api/word-ticket":
                    return self.respond(prepare_word(title,exporter.render_docx(title,body,refs,d.get("formatted"))))
                if d["format"]=="docx":
                    return self.respond(exporter.render_docx(title,body,refs,d.get("formatted")),WORD_MIME)
                return self.respond(exporter.render_markdown(title,body,refs).encode("utf-8"),"text/markdown; charset=utf-8")
            elif action=="/api/exit":
                if d.get("background") and (WORKING.locked() or background_busy() or
                                            (LAST_WINDOW and LAST-LAST_WINDOW<90)):
                    return self.respond({"ok":True,"inUse":True})
                if WORKING.locked():
                    raise ValueError("资料仍在处理中，请完成后再退出。")
                threading.Thread(target=self.server.shutdown,daemon=True).start()
                result={"ok":True}
            else:
                return self.error("未知操作。",404)
            self.respond(result)
        except library.Conflict as e:
            self.error(str(e),409)
        except (LookupError,TypeError,json.JSONDecodeError,UnicodeError):
            self.error("数据不完整，刷新后再试。")
        except ValueError as e:
            self.error(str(e))
        except (ConnectionError,TimeoutError):
            pass
        except Exception:
            log_problem()
            self.error("本地服务出错，请查看数据目录下的 diagnostic.log。",500)

def run():
    global FOLDER,LIB,HOST,URL,LAST,library,exporter,CSL
    parser=argparse.ArgumentParser()
    parser.add_argument("--data-dir",type=Path)
    parser.add_argument("--zotero-dir",type=Path)
    parser.add_argument("--port",type=int,default=0)
    parser.add_argument("--no-browser",action="store_true")
    args=parser.parse_args()
    FOLDER=args.data_dir or Path(os.environ.get("LOCALAPPDATA",str(ROOT)))/"Shiye"
    FOLDER.mkdir(parents=True,exist_ok=True)
    CSL=citationruntime.Runtime(FOLDER,args.zotero_dir)
    # A file lock avoids two independent indexing caches for the same database.
    guard=(FOLDER/"session.lock").open("a+b")
    info=FOLDER/"session.url.txt"
    if sys.platform=="win32":
        import msvcrt
        guard.seek(0)
        try:
            msvcrt.locking(guard.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:
            for _ in range(50):
                if info.exists():
                    previous=info.read_text(encoding="ascii").strip()
                    if re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}",previous):
                        if not args.no_browser:
                            webbrowser.open(previous)
                        return
                time.sleep(.2)
            raise RuntimeError("另一个拾页窗口正在启动，请稍后再试。")
    info.unlink(missing_ok=True)
    import library,exporter
    LIB=library.Library(FOLDER)
    with LocalServer(("127.0.0.1",args.port),Handler) as http:
        HOST=f"127.0.0.1:{http.server_port}"
        URL=f"http://{HOST}"
        info.write_text(URL,encoding="ascii")
        LAST=time.monotonic()
        def watchdog():
            while True:
                time.sleep(15)
                if not WORKING.locked() and time.monotonic()-LAST>240 and not background_busy():
                    http.shutdown()
                    return
        # Expire idle Zotero sessions even if its host exited during an import.
        threading.Thread(target=watchdog,daemon=True).start()
        if not args.no_browser:
            if not webbrowser.open(URL):
                raise RuntimeError("请在系统设置中指定默认浏览器后重新打开拾页。")
        elif sys.stdout:
            print(URL,flush=True)
        try:
            http.serve_forever(poll_interval=.25)
        finally:
            try:
                if hasattr(LIB,'close_worker'):
                    LIB.close_worker()
            finally:
                info.unlink(missing_ok=True)
    guard.close()

if __name__=="__main__":
    try:
        run()
    except Exception as e:
        log_problem()
        if sys.stderr:
            traceback.print_exc()
        elif sys.platform=="win32" and '--no-browser' not in sys.argv:
            import ctypes
            ctypes.windll.user32.MessageBoxW(0,"启动失败。\n"+str(e)+"\n详情见数据目录的 diagnostic.log。","拾页",16)
        sys.exit(1)
