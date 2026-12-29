"""Serve the installed Zotero CSL processor locally, without remote style or item lookups."""
import json
import os
import re
import threading
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile

SLUG = re.compile(r"[a-z0-9][a-z0-9_.-]{0,149}")
KEY = re.compile(r"[1-9][0-9]*/[A-Z0-9]{8}")
PREFERRED = ("nature", "molecular-plant", "china-national-standard-gb-t-7714-2015-numeric", "apa", "ieee")
MISSING = "未找到 Zotero 的引用组件。请从 Zotero 重新打开拾页。"

def style_id(value):
    if not isinstance(value, str) or value and not SLUG.fullmatch(value):
        raise ValueError("参考文献格式无效，请重新选择。")
    return value


def archive_path(zotero):
    # The host passes its own executable directory. A standalone writer
    # can still discover a standard installation without a running host.
    candidates = [Path(zotero)] if zotero else [
        Path(os.environ[k])/'Zotero' for k in ('PROGRAMFILES','PROGRAMFILES(X86)') if os.environ.get(k)
    ]
    for folder in candidates:
        if not folder.is_absolute():
            continue
        path = folder / 'app' / 'omni.ja'
        if (folder/'zotero.exe').is_file() and path.is_file():
            return path


def builtins(z):
    # A stand-alone writer may be launched before the first plugin session.
    for path in z.namelist():
        if not path.startswith('styles/') or not path.endswith('.csl'):
            continue
        xml=z.read(path).decode('utf-8-sig')
        node=ET.fromstring(xml)
        if node.get("class")!="in-text" or node.find('{*}bibliography') is None:
            continue
        info=node.find('{*}info')
        fmt=info.find('{*}category[@citation-format]')
        yield dict(id=Path(path).stem, title=info.findtext('{*}title'), xml=xml, locale="",
                   format=fmt.get('citation-format') if fmt is not None else '')


class Runtime:
    def __init__(self, directory, zotero=None):
        self.path=archive_path(zotero)
        self.cache=directory/'writer-csl.json'
        self.lock=threading.Lock()
        self.rev=None
        self.data=None
        self._languages=None
        self._journals=None

    def _archive(self):
        if not self.path:
            raise ValueError(MISSING)
        try:
            return ZipFile(self.path)
        except (OSError,BadZipFile) as e:
            raise ValueError(MISSING) from e

    def processor(self):
        with self._archive() as z:
            return z.read('chrome/content/zotero/xpcom/citeproc.js')

    def _load(self):
        with self.lock:
            try:
                info=self.cache.stat()
                stamp=(info.st_mtime_ns, info.st_size)
            except OSError:
                stamp=None
            if self.data and self.rev==stamp:
                return self.data
            styles,items=[],{}
            if stamp and stamp[1]<=96*1024*1024:
                try:
                    raw=json.loads(self.cache.read_text(encoding='utf-8-sig'))
                    if raw.get('schema')==1:
                        styles=raw['styles']
                        items=raw['items']
                except (OSError,ValueError,KeyError,AttributeError):
                    pass
            if not styles or not isinstance(styles,list):
                with self._archive() as z:
                    styles=list(builtins(z))
            rows={s['id']:s for s in styles if isinstance(s,dict) and isinstance(s.get('id'),str)
                  and SLUG.fullmatch(s['id']) and s.get('title') and isinstance(s.get('xml'),str)}
            self.data=(rows,items if isinstance(items,dict) else {})
            self.rev=stamp
            return self.data

    def styles(self):
        styles,_=self._load()
        def order(s):
            k=s['id']
            return (PREFERRED.index(k) if k in PREFERRED else len(PREFERRED),s['title'].casefold())
        return [{k:s.get(k,'') for k in ('id','title','format')} for s in sorted(styles.values(),key=order)]

    def languages(self):
        with self.lock:
            if self._languages is None:
                with self._archive() as z:
                    self._languages={Path(p).stem[8:]:z.read(p).decode('utf-8-sig') for p in z.namelist()
                         if p.startswith('chrome/content/zotero/locale/csl/locales-') and p.endswith('.xml')}
            return self._languages

    def _abbreviate(self, record):
        journal=record.get('container-title')
        if not journal or not isinstance(journal,str) or record.get('container-title-short') or record.get('journalAbbreviation'):
            return record
        if self._journals is None:
            with self.lock:
                try:
                    with self._archive() as z:
                        self._journals=json.loads(z.read('resource/schema/abbreviations.json'))['default']['container-title']
                except (KeyError,ValueError):
                    self._journals={}
        short=self._journals.get(journal.lower())
        if isinstance(short,str) and short:
            return {**record,'container-title-short':short,'journalAbbreviation':short}
        return record

    def details(self, request):
        styles,items=self._load()
        chosen=styles.get(style_id(request.get('id')))
        if not chosen:
            raise ValueError('所选样式已不可用，请重新打开拾页或选择其他格式。')
        keys=request.get('keys',[])
        if not isinstance(keys,list) or len(keys)>1200 or not all(isinstance(k,str) and KEY.fullmatch(k) for k in keys):
            raise ValueError('引用的条目编号无效。')
        return {'xml':chosen['xml'],'locale':chosen.get('locale',''),
                'items':{k:self._abbreviate(items[k]) for k in set(keys) if k in items and isinstance(items[k],dict)}}

