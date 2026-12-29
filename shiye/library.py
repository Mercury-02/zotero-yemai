import sqlite3, threading, json, time, re, hashlib
from pathlib import Path
import demo, engine, reader
from citationruntime import style_id
import numpy as np

def dump(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(",",":"))

class Conflict(ValueError):
    pass

def take(d):
    out={k:d[k] for k in ('id','docId','location','name','text')}
    if isinstance(d.get('source'),dict):
        out['source']=source_fields(d['source'])
    return out

def source_fields(d):
    if not all(re.fullmatch(r'[A-Z0-9]{8}',str(d.get(k,''))) for k in ('key','itemKey')):
        raise ValueError("Zotero 条目键无效。")
    row={k:str(d.get(k,'') or '')[:n] for k,n in (
        ('title',1800),('authors',1800),('journal',320),('doi',260),('date',100),('url',600),
        ('key',8),('itemKey',8))}
    row['libraryID']=int(d['libraryID'])
    return row

def clean(d):
    title,body=str(d["title"]),str(d["body"])
    if len(title)>250 or len(body)>250000:
        raise ValueError("标题最多 250 字，正文最多 25 万字。")
    refs=[dict(take(x),number=int(x["number"])) for x in d["refs"]]
    if len(refs)>1200 or len(dump(refs))>1200000:
        raise ValueError("引用记录太多，请拆分为多篇草稿。")
    return title,body,refs

class Library:
    def __init__(self, folder):
        self.encoder = engine.Encoder()
        self.lock = threading.RLock()
        self.db = sqlite3.connect(Path(folder)/"library.sqlite3",check_same_thread=False,timeout=5)
        self.db.row_factory = sqlite3.Row
        self.cache = {}
        self.revision = 1
        self.db.executescript("""
        PRAGMA foreign_keys=ON;
        PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS doc(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,fp TEXT UNIQUE,demo INTEGER,added REAL);
        CREATE TABLE IF NOT EXISTS span(id INTEGER PRIMARY KEY AUTOINCREMENT,docId INTEGER REFERENCES doc(id) ON DELETE CASCADE,location TEXT,text TEXT,vec BLOB);
        CREATE INDEX IF NOT EXISTS span_doc ON span(docId);
        CREATE TABLE IF NOT EXISTS zotero_source(docId INTEGER PRIMARY KEY REFERENCES doc(id) ON DELETE CASCADE,
                            managed INTEGER NOT NULL, refs TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS draft(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,body TEXT,refs TEXT,ignored TEXT,excluded TEXT,demo INTEGER,updated REAL,rev INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY, v INTEGER);
        CREATE TABLE IF NOT EXISTS pending_embedding(spanId INTEGER PRIMARY KEY REFERENCES span(id) ON DELETE CASCADE);
        """)
        # Preserve existing titles, citations, revisions and update times on upgrade.
        if "style" not in {row[1] for row in self.db.execute("PRAGMA table_info(draft)")}:
            self.db.execute("ALTER TABLE draft ADD COLUMN style TEXT NOT NULL DEFAULT ''")
        if not self.db.execute("SELECT 1 FROM prefs WHERE k='init'").fetchone():
            with self.db:
                sample = []
                for i,(name,blocks) in enumerate(demo.SOURCES):
                    vecs = self.encoder.encode([t for _,t in blocks])
                    sample.append(self._insert(name,"sample"+str(i),1,blocks,vecs))
                row = self.detail(sample[1])["pieces"][1]
                self._new(demo.TITLE,demo.BODY,[dict(take(row),number=1)],1)
                self.db.execute("INSERT INTO prefs VALUES('init',1)")

        self._stop=threading.Event()
        self._worker=None
        self._blocked_until=0
        self._resume()

    def _resume(self):
        # Text and page numbers are durable before the slower ONNX pass.
        # Pending rows are transactional and survive an interrupted import.
        with self.lock:
            if self._stop.is_set() or self.background_busy() or time.monotonic()<self._blocked_until:
                return
            if not self.db.execute("SELECT 1 FROM pending_embedding LIMIT 1").fetchone():return
            self._worker=threading.Thread(target=self._enrich,daemon=True,name="Shiye-local-embeddings")
            self._worker.start()

    def background_busy(self):
        return self._worker is not None and self._worker.is_alive()

    def close_worker(self):
        self._stop.set()
        if self.background_busy():self._worker.join(timeout=4)

    def _enrich(self):
        try:
            while not self._stop.wait(.09):
                with self.lock:
                    batch=self.db.execute("""SELECT s.id,s.text FROM pending_embedding e
                        JOIN span s ON s.id=e.spanId JOIN zotero_source z ON z.docId=s.docId
                        WHERE z.refs!='[]' ORDER BY e.spanId LIMIT 64""").fetchall()
                    if not batch:
                        self._worker=None
                        return
                encoded=self.encoder.encode([r[1] for r in batch])
                if self._stop.is_set():return
                with self.lock,self.db:
                    self.db.executemany("UPDATE span SET vec=? WHERE id=?",
                                        ((v.tobytes(),r[0]) for r,v in zip(batch,encoded)))
                    self.db.executemany("DELETE FROM pending_embedding WHERE spanId=?",((r[0],) for r in batch))
                    self.cache.pop(0,None)
        except Exception:
            # No raw document contents in logs. Reopening the library retries
            # the pending rows. An encoder fault must not block text search.
            self._blocked_until=time.monotonic()+90
            if not self._stop.is_set():
                import sys
                if sys.stderr:print("Local semantic pass deferred",file=sys.stderr)

    def _insert(self,name,fp,example,pieces,vecs):
        i = self.db.execute("INSERT INTO doc(name,fp,demo,added) VALUES(?,?,?,?)",
                            (name,fp,example,time.time())).lastrowid
        self.db.executemany("INSERT INTO span(docId,location,text,vec) VALUES(?,?,?,?)",
                    ((i,label,t,vec.tobytes()) for (label,t),vec in zip(pieces,vecs)))
        self.cache.pop(example,None)
        self.revision+=1
        return i

    def add(self, name, data, progress, managed=False):
        name = re.split(r"[\\/]",name)[-1].strip()
        if not name or len(name)>255:
            raise ValueError("请使用不超过 255 字的文件名。")
        fp = hashlib.sha256(data).hexdigest()
        with self.lock:
            old = self.db.execute("SELECT id,name FROM doc WHERE fp=?",(fp,)).fetchone()
            if old:
                if managed:
                    return dict(old,fp=fp,duplicate=True)
                raise ValueError("相同内容已导入为「"+old["name"]+"」。")
        pieces = engine.split(reader.read_file(name,data))
        progress(0,len(pieces))
        # Use the actual model width for compatibility with earlier readers.
        deferred=managed and len(pieces)>10
        if deferred:
            width=self.encoder.session.get_outputs()[0].shape[-1]
            if not isinstance(width,int):width=len(self.encoder.query("paper"))
            vecs=np.zeros((len(pieces),width),dtype=np.float32)
        else:
            vecs = self.encoder.encode([t for label,t in pieces],progress=progress)
        with self.lock,self.db:
            if self.db.execute("SELECT COUNT(*) FROM span").fetchone()[0]+len(pieces)>350000:
                raise ValueError("已到本地索引容量上限（35 万段）。请检查资料库。")
            if self.db.execute("SELECT 1 FROM doc WHERE name=? AND demo=0",(name,)).fetchone():
                p = Path(name)
                for i in range(2,50001):
                    cand = f"{p.stem} ({i}){p.suffix}"
                    if not self.db.execute("SELECT 1 FROM doc WHERE name=? AND demo=0",(cand,)).fetchone():
                        name = cand
                        break
            ident = self._insert(name,fp,0,pieces,vecs)
            if managed:
                self.db.execute("INSERT INTO zotero_source VALUES(?,1,'[]')",(ident,))
                if deferred:
                    self.db.execute("INSERT INTO pending_embedding SELECT id FROM span WHERE docId=?",(ident,))
        return {"name":name,"id":ident,"count":len(pieces),"fp":fp}

    def catalog(self):
        """No active-draft changes. Detached automatic sources stay available for older draft excerpts."""
        with self.lock:
            return [dict(id=r[0],name=r[1],fp=r[2],managed=bool(r[3]),refs=json.loads(r[4] or '[]'))
                    for r in self.db.execute("""SELECT d.id,d.name,d.fp,z.managed,z.refs FROM doc d
                       LEFT JOIN zotero_source z ON z.docId=d.id WHERE d.demo=0""")]

    def associate(self, entries):
        if not isinstance(entries,list) or len(entries)>1000:
            raise ValueError("来源批次过大。")
        changed=0
        with self.lock,self.db:
            for entry in entries:
                ident=int(entry['id'])
                refs=dump([source_fields(e) for e in entry['refs']])
                old=self.db.execute("""SELECT d.fp,z.refs FROM doc d LEFT JOIN zotero_source z
                   ON z.docId=d.id WHERE d.id=? AND d.demo=0""",(ident,)).fetchone()
                if old is None or old['fp']!=entry['fp']:
                    raise Conflict("资料库已经更新，请重新同步。")
                if (old['refs'] or '[]')==refs:
                    continue
                self.db.execute("""INSERT INTO zotero_source VALUES(?,0,?)
                     ON CONFLICT(docId) DO UPDATE SET refs=excluded.refs""",(ident,refs))
                changed+=1
            if changed:
                self.cache.pop(0,None)
                self.revision+=1
        self._resume()
        return {'changed':changed}

    def documents(self):
        with self.lock:
            docs=[]
            for r in self.db.execute("""SELECT d.id,d.name,d.demo,d.added,
                 (SELECT count(*) FROM span s WHERE s.docId=d.id) AS count, z.managed,z.refs
                 FROM doc d LEFT JOIN zotero_source z ON z.docId=d.id
                 WHERE z.managed IS NOT 1 OR z.refs!='[]' ORDER BY d.demo,CASE WHEN d.demo=0 THEN -d.id ELSE d.id END"""):
                row=dict(r)
                refs=json.loads(row.pop('refs') or '[]')
                if refs:row['source']=refs[0]
                docs.append(row)
            return docs

    def detail(self,ident):
        with self.lock:
            files = self.db.execute("SELECT name,demo,id FROM doc WHERE id=?",(ident,)).fetchone()
            if not files:
                raise ValueError("这份资料已移除。已引用的摘录仍保存在草稿中。")
            z=self.db.execute("SELECT refs FROM zotero_source WHERE docId=?",(ident,)).fetchone()
            src=json.loads(z[0]) if z else []
            return {**dict(files),"source":src[0] if src else None,"pieces":[dict(row,name=files['name']) for row in self.db.execute(
            "SELECT id,location,text,docId FROM span WHERE docId=? ORDER BY id",(ident,))]}

    def remove_file(self,ident):
        with self.lock,self.db:
            self.db.execute("DELETE FROM doc WHERE id=? AND demo=0",(ident,))
            self.cache.pop(0,None)
            self.revision+=1
            self.encoder.query.cache_clear()

    def _new(self,title="",body="",refs=None,example=0):
        i = self.db.execute("INSERT INTO draft(title,body,refs,ignored,excluded,demo,updated) VALUES(?,?,?,'[]','[]',?,?)",
                       (title,body,dump(refs or []),example,time.time())).lastrowid
        return i

    def _active(self,ident):
        self.db.execute("INSERT OR REPLACE INTO prefs VALUES('active',?)",(ident,))

    def state(self,ident=0):
        with self.lock,self.db:
            drafts=[dict(r) for r in self.db.execute("SELECT id,title,demo,updated,rev FROM draft ORDER BY demo,updated DESC,id DESC")]
            if not drafts:
                return self.state(self._new())
            if not ident:
                p=self.db.execute("SELECT v FROM prefs WHERE k='active'").fetchone()
                ident=p[0] if p else 0
            if not any(d["id"]==ident for d in drafts):
                ident=drafts[0]["id"]
            self._active(ident)
            draft=dict(self.db.execute("SELECT * FROM draft WHERE id=?",(ident,)).fetchone())
            for key in ("refs","ignored","excluded"):
                draft[key]=json.loads(draft[key])
            return {"drafts":drafts,"draft":draft,"docs":self.documents(),"revision":self.revision}

    def create(self):
        with self.lock,self.db:
            return self.state(self._new())

    def save(self,d):
        title,body,refs = clean(d)
        ignored = dump([int(i) for i in d.get("ignored",[])])
        excluded = dump([int(i) for i in d.get("excluded",[])])
        with self.lock,self.db:
            changed=self.db.execute("""UPDATE draft SET title=?,body=?,refs=?,ignored=?,excluded=?,style=COALESCE(?,style),updated=?,rev=rev+1
                    WHERE id=? AND rev=?""",(title,body,dump(refs),ignored,excluded,style_id(d["style"]) if "style" in d else None,time.time(),d["id"],d["rev"])).rowcount
            if not changed:
                raise Conflict("草稿已被其他窗口修改或删除。可将当前版本另存为副本。")
            return {"rev":d["rev"]+1}

    def save_copy(self,d):
        # Keep snapshots tied to the same source and preserve every citation
        # number. An explicit recovery never updates the other editor's row.
        title,body,refs=clean(d)
        excluded=dump([int(i) for i in d.get("excluded",[])])
        ignored=dump([int(i) for i in d.get("ignored",[])])
        with self.lock,self.db:
            origin=self.db.execute("SELECT demo FROM draft WHERE id=?",(d["id"],)).fetchone()
            example=origin[0] if origin else 0
            name=(title.strip() or "未命名草稿")[:120]+" · 副本"
            key=self._new(name,body,refs,example)
            self.db.execute("UPDATE draft SET excluded=?,ignored=?,style=? WHERE id=?",(excluded,ignored,style_id(d.get("style","")),key))
            return self.state(key)

    def drop(self,ident,rev,active=0):
        # Reject booleans, strings and floats before SQLite can coerce them.
        if not all(type(v) is int and low<=v<=2**63-1 for v,low in ((ident,1),(rev,0),(active,0))):
            raise ValueError("草稿编号或版本无效。")
        with self.lock,self.db:
            if not self.db.execute("DELETE FROM draft WHERE id=? AND rev=? AND demo=0",(ident,rev)).rowcount:
                if self.db.execute("SELECT 1 FROM draft WHERE id=? AND demo=1",(ident,)).fetchone():
                    raise ValueError("示例草稿不能删除。")
                raise Conflict("草稿已被其他窗口修改或删除，请刷新后重试。")
            if not self.db.execute("SELECT 1 FROM draft WHERE demo=0").fetchone():
                self._new()
            # Prefer the initiating editor over another window's persisted
            # selection. A deleted or stale id falls back to the latest draft.
            return self.state(active)

    def _corpus(self,example):
        if example not in self.cache:
            rows=[]
            sources={r[0]:json.loads(r[1])[0] for r in self.db.execute(
                "SELECT docId,refs FROM zotero_source WHERE refs!='[]'")}
            n=self.db.execute("""SELECT count(*) FROM span s JOIN doc d ON d.id=s.docId
              LEFT JOIN zotero_source z ON z.docId=d.id WHERE d.demo=? AND
              (z.managed IS NOT 1 OR z.refs!='[]')""",(example,)).fetchone()[0]
            pending=set(r[0] for r in self.db.execute("SELECT spanId FROM pending_embedding")) if not example else set()
            matrix=np.empty((n,0),dtype=np.float32)
            for r in self.db.execute("""SELECT s.id,s.docId,d.name,s.location,s.text,s.vec FROM span s
                   JOIN doc d ON d.id=s.docId LEFT JOIN zotero_source z ON z.docId=d.id
                   WHERE d.demo=? AND (z.managed IS NOT 1 OR z.refs!='[]') ORDER BY s.id""",(example,)):
                row=dict(r)
                vec=np.frombuffer(row.pop("vec"),dtype=np.float32)
                if not rows:matrix=np.empty((n,len(vec)),dtype=np.float32)
                matrix[len(rows)]=vec
                if row['id'] in pending:row['lexicalOnly']=True
                if row['docId'] in sources: row['source']=sources[row['docId']]
                rows.append(row)
            self.cache[example]=(rows,matrix)
        return self.cache[example]

    def search(self,request):
        self._resume()
        q=str(request.get("query","")).strip()[:1100]
        manual=bool(request.get("manual"))
        if not q:
            return []
        excluded=set(request.get("excluded",[]))
        ignored=set() if manual else set(request.get("ignored",[]))
        with self.lock:
            rows,mat=self._corpus(int(bool(request.get("demo"))))
        scope=int(request.get("docId") or 0) if manual else 0
        if manual and request.get("literal"):
            # Stable corpus order, no embeddings, no copying a filtered matrix.
            term=q.lower()
            matches=[]
            for row in rows:
                if scope and row["docId"]!=scope or row["docId"] in excluded:
                    continue
                if term in row["text"].lower():
                    matches.append(row)
                    if len(matches)>=20:break
            return matches
        if excluded or ignored or scope:
            ix=[i for i,r in enumerate(rows) if (not scope or r["docId"]==scope)
                and r["docId"] not in excluded and r["id"] not in ignored]
            rows=[rows[i] for i in ix]
            mat=mat[ix]
        if not rows:
            return []
        return engine.rank(q,self.encoder.query(q),rows,mat,manual=manual)
