"""Review a single verified document. Production CLI lives in portable.py."""
import sys
import os
if not getattr(sys,"frozen",False):
    _runtime=os.path.realpath(os.path.join(os.path.dirname(__file__),"runtime"))
    sys.path[:]=[os.path.join(sys.base_prefix,"Lib"),os.path.join(sys.base_prefix,"DLLs"),_runtime]

import contextlib
import ctypes
import datetime
import hashlib
import http.client
import ipaddress
import json
from pathlib import Path
import re
import socket
import ssl
import tempfile
from types import SimpleNamespace
from urllib.parse import quote, urlsplit
import layout
import pdfreader
import rubric

MODEL=rubric.MODEL
RESERVE=390000
MAX_PDF=18*1024**2
# The packaged entry point always selects a data root before doing any work.
# These defaults also support source-mode runs without a specified drive.
KEYFILE=Path(os.environ.get("LOCALAPPDATA") or Path.home()/"AppData"/"Local")/"JunResearch"/"Private"/"openai.dpapi"
ENDPOINTS={
    "openai":"https://api.openai.com/v1",
    "deepseek":"https://api.deepseek.com/v1",
    "qwen":"https://dashscope.aliyuncs.com/compatible-mode/v1",
}
MODEL_ID=re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}")


class Rejected(Exception):
    """The request was definitively not submitted or was declined."""
    def __init__(self, message, *, retryable=False):
        super().__init__(message)
        self.retryable=retryable


def public_ip(value):
    ip=ipaddress.ip_address(value)
    return (ip.is_global and not ip.is_multicast and not ip.is_reserved
            and not ip.is_unspecified and not ip.is_loopback and not ip.is_link_local
            and not getattr(ip,"ipv4_mapped",None) and not getattr(ip,"sixtofour",None))


def custom_base(base):
    error="自定义接口须使用公共 HTTPS 根地址，不含凭据、查询参数、片段或末尾斜杠。"
    if (not isinstance(base,str) or not re.fullmatch(r"https://[!-~]{1,500}",base)
            or any(c in base for c in "\\?#@%") or re.search(r"(?i)(?:^|[./])sk-|/api[_-]?key",base)
            or re.search(r"(?i)/(?:chat/completions|responses|models)$",base)
            or base.endswith(("/",":"))):
        raise Rejected(error)
    try:
        parsed=urlsplit(base)
        host,port=parsed.hostname,parsed.port
    except ValueError:
        raise Rejected(error) from None
    if not host or port==0 or (parsed.path and not all(
            re.fullmatch(r"[A-Za-z0-9._~-]+",part) and part not in (".","..")
            for part in parsed.path[1:].split("/"))):
        raise Rejected(error)
    try:
        ip=ipaddress.ip_address(host)
    except ValueError:
        if (len(host)>253 or "." not in host or host.rsplit(".",1)[-1].isdigit()
                or host.endswith((".localhost",".local",".internal",".home.arpa",".localdomain"))
                or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?",x)
                           for x in host.split("."))):
            raise Rejected(error)
    else:
        if not public_ip(ip):
            raise Rejected(error)
        host=f"[{ip}]" if ip.version==6 else str(ip)
    return "https://"+host+(f":{port}" if port and port!=443 else "")+parsed.path


def profile(raw):
    if not isinstance(raw,dict) or set(raw)!={"vendor","base","model","input","output","reserve"}:
        raise Rejected("请提供完整的解读模型配置。")
    vendor,base,model=raw["vendor"],raw["base"],raw["model"]
    if vendor=="custom":
        base=custom_base(base)
    elif not isinstance(vendor,str) or vendor not in ENDPOINTS or base!="":
        raise Rejected("解读服务或接口地址有误。")
    if (not isinstance(model,str) or not MODEL_ID.fullmatch(model)
            or re.search(r"(?i)(?:^|[/:])sk-",model)):
        raise Rejected("请填写有效的模型 ID，最长 150 个字符。")
    a,b,r=raw["input"],raw["output"],raw["reserve"]
    if (not all(type(x) is int and 1<=x<=1_000_000 for x in (a,b))
            or type(r) is not int or r!=a*400+b*20 or r>420_000_000):
        raise Rejected("输入和输出费率须为 1 至 1000000 的整数，单篇预留须等于输入费率 × 400 加输出费率 × 20，最高 420000000 微美元。")
    return dict(raw,base=base)


def endpoint(p):
    return ENDPOINTS.get(p["vendor"],p["base"])


def scope(p):
    return hashlib.sha256((p["vendor"]+"\n"+endpoint(p)).encode("ascii")).digest()


def key_path(p,lab=None):
    directory=lab/"provider-fixture" if lab else KEYFILE.parent/"review-providers"
    return directory/(scope(p).hex()+".dpapi")


def dpapi(data,entropy,protect):
    """Bind a new review credential to one service and exact normalized API root."""
    c=ctypes
    class Blob(c.Structure):
        _fields_=[("size",c.c_ulong),("ptr",c.c_void_p)]
    crypt=c.WinDLL("crypt32.dll",winmode=0x800)
    free=c.WinDLL("kernel32.dll",winmode=0x800).LocalFree
    free.argtypes=[c.c_void_p]
    free.restype=c.c_void_p
    fn=crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    ptr=c.POINTER(Blob)
    fn.argtypes=[ptr,c.c_void_p,ptr,c.c_void_p,c.c_void_p,c.c_ulong,ptr]
    fn.restype=c.c_int
    raw,salt=c.create_string_buffer(data),c.create_string_buffer(entropy)
    source=Blob(len(data),c.addressof(raw))
    extra=Blob(len(entropy),c.addressof(salt))
    target=Blob()
    try:
        if not fn(c.byref(source),None,c.byref(extra),None,None,1,c.byref(target)):
            raise ValueError("DPAPI")
        return c.string_at(target.ptr,target.size)
    finally:
        c.memset(raw,0,len(data))
        if target.ptr:
            c.memset(target.ptr,0,target.size)
            free(target.ptr)


def valid_key(key):
    if not isinstance(key,str) or not re.fullmatch(r"[!-~]{1,2048}",key):
        raise Rejected("密钥应为不含空格或换行的有效字符串。")
    return key


def stored(p,lab=None):
    path=key_path(p,lab)
    try:
        if lab is not None and path.resolve()!=path:
            raise ValueError()
        if path.exists():
            if not 1<=path.stat().st_size<=16384:
                raise ValueError()
            return valid_key(dpapi(path.read_bytes(),scope(p),False).decode("ascii")),False
        if lab is None and p["vendor"]=="openai" and KEYFILE.exists():
            return credential(),True
    except Exception:
        raise Rejected("无法解密所选服务的凭据，请重新保存密钥。") from None
    return "",False


def credential():
    c=ctypes
    class Blob(c.Structure):
        _fields_=[("size",c.c_ulong),("ptr",c.c_void_p)]
    crypt=c.WinDLL("crypt32.dll",winmode=0x800)
    kernel=c.WinDLL("kernel32.dll",winmode=0x800)
    fn=crypt.CryptUnprotectData
    fn.argtypes=[c.POINTER(Blob),c.c_void_p,c.c_void_p,c.c_void_p,c.c_void_p,c.c_ulong,c.POINTER(Blob)]
    fn.restype=c.c_int
    free=kernel.LocalFree
    free.argtypes=[c.c_void_p]
    free.restype=c.c_void_p
    data=KEYFILE.read_bytes()
    if not 1<=len(data)<=16384:
        raise ValueError()
    raw=c.create_string_buffer(data)
    source=Blob(len(data),c.addressof(raw))
    clear=Blob()
    if not fn(c.byref(source), None, None, None, None, 1, c.byref(clear)):
        raise ValueError()
    try:
        key=c.string_at(clear.ptr,clear.size).decode("utf8").strip()
        if not re.fullmatch(r"sk-[A-Za-z0-9_.-]{16,1024}",key):
            raise ValueError()
        return key
    finally:
        c.memset(clear.ptr,0,clear.size)
        free(clear.ptr)


# Distinct entropy prevents an independently saved translation key from
# being accepted as a review credential, or by another endpoint.
_TRANSLATION_SCOPE=hashlib.sha256(b"translation\nhttps://api.openai.com/v1").digest()


def translation_path(lab=None):
    directory=lab/"provider-fixture" if lab else KEYFILE.parent
    path=directory/"translation.dpapi"
    if lab is not None and path.resolve()!=path:
        raise Rejected("隔离测试目录无效。")
    return path


def translation_credential(lab=None):
    """Return (token, uses original key, uses dedicated key). Read only."""
    path=translation_path(lab)
    try:
        if path.exists():
            if not 1<=path.stat().st_size<=16384:
                raise ValueError()
            key=dpapi(path.read_bytes(),_TRANSLATION_SCOPE,False).decode("ascii")
            return valid_key(key),False,True
        if lab is None and KEYFILE.exists():
            return credential(),True,False
        # This endpoint is constant. A custom service can never supply the
        # key, even if the same OpenAI URL was typed in its address field.
        key,legacy=stored({"vendor":"openai","base":""},lab)
        return key,legacy,False
    except Exception:
        # Never fall back to a different account when decryption fails.
        raise Rejected("无法解密翻译凭据，请在设置与备份中重新保存翻译密钥。") from None


def translation_action(op,p,offered,lab):
    if p is not None or bool(offered)!=(op=="translation-save"):
        raise Rejected("翻译操作参数有误。")
    path=translation_path(lab)
    if op=="translation-save":
        atomic(path,dpapi(offered.encode("ascii"),_TRANSLATION_SCOPE,True))
    elif op=="translation-clear":
        path.unlink(missing_ok=True)
    key,legacy,dedicated=translation_credential(lab)
    return {"ok":True,"configured":bool(key),"legacy":legacy,"dedicated":dedicated}


def read_response(response):
    """Ignore partial token events. Only settle from a terminal response."""
    kind=response.getheader("Content-Type","").split(";")[0].strip().lower()
    limit=4*1024**2
    if kind=="application/json":
        raw=response.read(limit+1)
        if len(raw)>limit:raise ValueError("oversize")
        value=json.loads(raw)
        if not isinstance(value,dict):raise ValueError("bad JSON")
        return value
    if kind!="text/event-stream":raise ValueError("format")
    event=""
    buf=[]
    used=total=0
    while True:
        line=response.readline(limit+1)
        if not line or len(line)>limit:raise ValueError("unfinished stream")
        total+=len(line)
        if total>64*1024**2:raise ValueError("oversize event stream")
        line=line.rstrip(b"\r\n")
        if line.startswith(b":"):continue
        if line:
            key,sep,data=line.partition(b":")
            if not sep:continue
            if data.startswith(b" "):data=data[1:]
            if key==b"event":event=data.decode("utf8")
            if key==b"data":
                used+=len(data)+1
                if used>limit:raise ValueError("oversize event")
                buf.append(data)
            continue
        if not buf:
            event=""
            continue
        obj=json.loads(b"\n".join(buf))
        if not isinstance(obj,dict):raise ValueError("event")
        name=obj.get("type")
        if not isinstance(name,str) or (event and name!=event):raise ValueError("event type")
        if name in ("error","response.failed"):raise ValueError("stream failure")
        if name in ("response.completed","response.incomplete"):
            value=obj.get("response")
            if not isinstance(value,dict) or value.get("status",name[9:])!=name[9:]:
                raise ValueError("invalid terminal event")
            if name=="response.incomplete" and not value.get("usage"):raise ValueError("no receipt")
            return value
        buf=[]
        event=""
        used=0


def request(payload,*,translation=False,radar=False):
    check=payload is None
    body=None if check else json.dumps({**payload,"stream":True},ensure_ascii=False).encode("utf8")
    if radar:
        # Fixed OpenAI endpoint. Do not use the translation-only credential
        # or another provider, including custom OpenAI-compatible services.
        key,_=stored({"vendor":"openai","base":""})
        if not key:
            raise Rejected("未配置 OpenAI 解读密钥。")
    elif translation:
        key=translation_credential()[0]
        if not key:
            raise Rejected("请先在设置与备份中配置 OpenAI 翻译密钥。")
    else:
        try:
            key=credential()
        except Exception:
            raise Rejected("本机无法解密解读凭据，请核对当前 Windows 用户。") from None
    link=http.client.HTTPSConnection("api.openai.com",timeout=25,context=ssl.create_default_context())
    try:
        try:
            link.connect()
            link.sock.settimeout(35 if check else 600)
        except OSError:
            raise Rejected("本机无法连接解读服务，尚未提交请求。",retryable=True) from None
        link.request("GET" if check else "POST","/v1/models/gpt-5.4-mini" if check else "/v1/responses",
                     body=body,headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"})
        response=link.getresponse()
        if response.status in (400,401,402,403,404,413,422,429):
            raise Rejected("解读服务拒绝请求，HTTP "+str(response.status),retryable=response.status==429)
        if response.status!=200:
            raise ValueError()
        reply=read_response(response)
        if (translation or radar) and len(key)>=8 and key in json.dumps(reply,ensure_ascii=False):
            raise ValueError("invalid service response")
        return reply
    finally:
        link.close()


def public_socket(address,timeout,source_address=None):
    """Connect to the checked address directly. TLS still verifies the original hostname."""
    rows=socket.getaddrinfo(*address,type=socket.SOCK_STREAM)
    if not rows or not all(public_ip(row[4][0]) for row in rows):
        raise Rejected("自定义接口只能使用公网地址。")
    for family,kind,proto,_,target in rows:
        stream=socket.socket(family,kind,proto)
        try:
            stream.settimeout(timeout)
            if source_address:
                stream.bind(source_address)
            stream.connect(target)
            return stream
        except OSError:
            stream.close()
    raise OSError("connect")


def provider_request(p,payload=None,key=None):
    if key is None:
        key=stored(p)[0]
    if not key:
        raise Rejected("请先保存当前解读服务的密钥。")
    if key==p["model"] or len(key)>=8 and (key in p["base"] or key in p["model"]):
        raise Rejected("请将密钥从模型或接口地址中移除。")
    base=urlsplit(endpoint(p))
    openai=p["vendor"]=="openai"
    check=payload is None
    if check:
        suffix="/models/"+quote(p["model"],safe="") if openai else "/models"
        body=None
    else:
        suffix="/responses" if openai else "/chat/completions"
        body=json.dumps({**payload,"stream":openai},ensure_ascii=False).encode("utf8")
        if not openai and len(body)>390000:
            raise Rejected("提取的文字过长，未提交。请改用可直接读取 PDF 的模型。")
    link=http.client.HTTPSConnection(base.hostname,port=base.port,timeout=25,context=ssl.create_default_context())
    if p["vendor"]=="custom":
        link._create_connection=public_socket
    try:
        try:
            link.connect()
            link.sock.settimeout(35 if check else 600)
        except OSError:
            raise Rejected("无法连接所选服务，尚未提交请求。",retryable=True) from None
        link.request("GET" if check else "POST",base.path+suffix,body=body,
                     headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"})
        response=link.getresponse()
        if response.status in (400,401,402,403,404,413,422,429):
            raise Rejected("解读服务拒绝请求，HTTP "+str(response.status),retryable=response.status==429)
        # HTTPSConnection never follows a redirect. For paid POSTs, an unexpected
        # response is not proof that the server did not process the submission.
        if response.status!=200:
            raise ValueError("unconfirmed")
        reply=read_response(response)
        # Do not let an endpoint echo a bearer credential into the report or
        # actualModel. Preserve a verifiable token count even in that case.
        if not check and len(key)>=8 and key in json.dumps(reply,ensure_ascii=False):
            return {"usage":reply.get("usage"),"service_tier":reply.get("service_tier")}
        return reply
    finally:
        link.close()


def verify(p,key=None):
    if p is None:
        if request(None).get("id")!="gpt-5.4-mini":
            raise Rejected("模型核验失败。")
        return
    result=provider_request(p,key=key)
    if p["vendor"]=="openai":
        match=result.get("id")==p["model"]
    else:
        models=result.get("data")
        match=isinstance(models,list) and any(isinstance(x,dict) and x.get("id")==p["model"] for x in models)
    if not match:
        raise Rejected("服务未列出所选模型，请核对模型 ID 和账户权限。")


def provider_action(msg,lab=None):
    result={"ok":False,"configured":False,"legacy":False}
    try:
        if not isinstance(msg,dict) or set(msg)-{"op","profile","key"} or "profile" not in msg:
            raise Rejected("请核对服务配置。")
        op=msg.get("op")
        translation_ops=("translation-status","translation-save","translation-clear")
        if op not in ("status","save","verify","clear")+translation_ops:
            raise Rejected("不支持此操作。")
        p=profile(msg["profile"]) if msg["profile"] is not None else None
        offered=msg.get("key","")
        if offered!="":
            offered=valid_key(offered)
        if op in translation_ops:
            return translation_action(op,p,offered,lab)
        if p is None:
            if op not in ("status","verify") or offered:
                raise Rejected("原有 OpenAI 凭据只允许查看状态与核验。")
            if lab is None and KEYFILE.exists():
                credential()
                result.update(configured=True,legacy=True)
        else:
            if offered and (offered==p["model"] or len(offered)>=8 and
                            (offered in p["model"] or offered in p["base"])):
                raise Rejected("请将密钥从模型或接口地址中移除。")
            if op=="clear":
                key_path(p,lab).unlink(missing_ok=True)
            elif op=="save" and offered:
                atomic(key_path(p,lab),dpapi(offered.encode("ascii"),scope(p),True))
            try:
                current,legacy=stored(p,lab)
            except Rejected:
                if op!="verify" or not offered:
                    raise
                current,legacy="",False
            result.update(configured=bool(current),legacy=legacy)
            if op=="save" and not current:
                raise Rejected("请先填写当前服务的密钥。")
        if op=="verify":
            if lab is not None:
                raise Rejected("隔离测试不连接服务。")
            if not result["configured"] and not offered:
                raise Rejected("请先填写当前服务的密钥。")
            verify(p,offered or None)
        return dict(result,ok=True)
    except Rejected as exc:
        return dict(result,error=str(exc))
    except Exception:
        return dict(result,error="服务验证或密钥操作失败，请核对模型、连接和 Windows 用户。")


def provider_cli(argv):
    try:
        lab=None
        if argv:
            if len(argv)!=2 or argv[0]!="--lab-dir":
                raise ValueError()
            path=Path(argv[1])
            if not path.is_absolute() or path.drive.startswith("\\"):
                raise ValueError()
            lab=path.resolve(strict=True)
            if (not lab.is_dir() or not re.search(r"(?i)[\\/]hostlab[\\/]lab-[\w-]+[\\/]profile\Z",str(lab))
                    or (lab/"provider-fixture").resolve()!=lab/"provider-fixture"):
                raise ValueError()
        data=sys.stdin.buffer.read(16385)
        if len(data)>16384:
            raise ValueError()
        result=provider_action(json.loads(data.decode("utf-8-sig")),lab)
    except Exception:
        result={"ok":False,"configured":False,"legacy":False,"error":"服务参数或隔离测试目录无效。"}
    sys.stdout.buffer.write(json.dumps(result,ensure_ascii=False).encode("utf8")+b"\n")
    return 0


def charge(reply):
    usage=reply.get("usage") or {}
    a,b=usage.get("input_tokens"),usage.get("output_tokens")
    c=(usage.get("input_tokens_details") or {}).get("cached_tokens",0)
    if (reply.get("model")!=MODEL or reply.get("service_tier") not in ("default","standard",None)
            or not all(type(n) is int for n in (a,b,c)) or not (0<=c<=a<=400000 and a and 0<=b<=20000)):
        raise ValueError()
    return {"micro":(750*(a-c)+75*c+4500*b+999)//1000,"uncertain":False,"service_tier":"default",
            "usage":{"input_tokens":a,"output_tokens":b,"input_tokens_details":{"cached_tokens":c}}}


def profile_charge(reply,p):
    usage=reply.get("usage") or {}
    a=usage.get("input_tokens",usage.get("prompt_tokens"))
    b=usage.get("output_tokens",usage.get("completion_tokens"))
    if (type(a) is not int or type(b) is not int or not 1<=a<=400000 or not 0<=b<=20000
            or reply.get("service_tier") not in (None,"default","standard")):
        raise ValueError("usage")
    cost=(a*p["input"]+b*p["output"]+999)//1000
    return {"micro":cost,"uncertain":False,"service_tier":"default",
            "usage":{"input_tokens":a,"output_tokens":b,"input_tokens_details":{"cached_tokens":0}}}


def text_request(p,paper,pages,labels):
    blocks=[f"【PDF 第 {pg.number} 页】\n"+"\n".join(line.text for line in pg.lines) for pg in pages]
    doc=SimpleNamespace(kind="PDF 提取文字及图注",pdf=None,figures=labels,text="\n\n".join(blocks))
    # Reuse the same glossary, analysis requirements and strict local schema as
    # the PDF route. The PDF itself and extracted images stay on this machine.
    source=rubric.request_body(paper,doc)
    system=source["instructions"]+(
        "\n11. 本次只有 PDF 提取的文本和图注，没有页面图像。请按上述第 3 条的文字材料规则解读。"
        "只列出材料中有图注的已识别主图编号，未识别主图时 figure_analysis 填空数组。"
        "每个 visual_interpretation 仅转述原文或图注明示的信息，明确未核对图像。"
        "\n只返回一个符合以下 JSON Schema 的 JSON 对象，不要解释或加代码围栏。\n"
        +json.dumps(rubric.SCHEMA,ensure_ascii=False,separators=(",",":")))
    payload={"model":p["model"],"messages":[{"role":"system","content":system},
             {"role":"user","content":source["input"][0]["content"][0]["text"]}],
             "max_tokens":8192,"response_format":{"type":"json_object"}}
    if p["vendor"]=="qwen":
        payload["enable_thinking"]=False
    return doc,payload


def parse_chat(reply,doc,model):
    choice=reply["choices"][0]
    message=choice["message"]
    if choice.get("finish_reason")!="stop" or message.get("refusal"):
        raise ValueError("incomplete")
    content=message["content"].strip()
    fence=re.fullmatch(r"\x60{3}(?:json)?\s*(.*?)\s*\x60{3}",content,re.S|re.I)
    answer=fence[1] if fence else content
    wrapped={"model":model,"status":"completed","output":[{"type":"message",
             "content":[{"type":"output_text","text":answer}]}]}
    out,_=rubric.parse_review(wrapped,doc)
    allowed=set(doc.figures.split("、")) if doc.figures else set()
    seen=set()
    for fig in out["figure_analysis"]:
        label=fig["figure_name"]
        if label not in allowed or label in seen:
            raise ValueError("unsupported figure")
        seen.add(label)
        for part in fig["sub_figures"]:
            part["visual_interpretation"]="据正文与图注，未核对图像。"+part["visual_interpretation"]
    return out


def profile_id(p):
    return hashlib.sha256(json.dumps(p,sort_keys=True,separators=(",",":")).encode("utf8")).hexdigest()


def submit(args,data):
    p=args.get("profile")
    model=p["model"] if p else MODEL
    obj={"ok":False,"mode":args["mode"],"model":model,"micro":0,"uncertain":False,"figures":[],
         "reused":False,"digest":args["digest"],"day":args["day"]}
    if p:
        obj.update(vendor=p["vendor"],profileID=profile_id(p))
    fields=dict(args["paper"])
    topic=fields.pop("topic")
    name=fields.pop("topicName","") or rubric.TOPICS.get(topic)
    fields["topics"]=[{"id":topic,"name":rubric.md(name)}] if name else []
    paper=SimpleNamespace(**fields)
    try:
        pages,labels=pdfreader.inspect(data,paper)
        if not args.get("local") and len(pages)>65:
            raise ValueError("PDF 页数超过范围。")
        obj["labels"]=labels
        if args["mode"]=="check":
            verify(p)
            return dict(obj,ok=True),[]
        if args["mode"]!="review":
            raise ValueError()
        chat=p and p["vendor"]!="openai"
        if chat:
            doc,payload=text_request(p,paper,pages,labels)
        else:
            doc=SimpleNamespace(kind="PDF 全文",pdf=data,figures=labels,text="")
            payload=rubric.request_body(paper,doc)
            payload["model"]=model
        obj.update(uncertain=True,micro=p["reserve"] if p else RESERVE)
        reply=provider_request(p,payload) if p else request(payload)
        obj.update(profile_charge(reply,p) if p else charge(reply))
        if p and isinstance(reply.get("model"),str) and MODEL_ID.fullmatch(reply["model"]) and not reply["model"].lower().startswith("sk-"):
            obj["actualModel"]=reply["model"]
        out=parse_chat(reply,doc,model) if chat else rubric.parse_review(reply,doc)[0]
        plain=rubric.markdown(paper,doc,out,args["day"],model)
        obj.update(ok=True,title=out["chinese_title"],markdown=layout.linked_markdown(plain,"reading.pdf",{}),
                   mainFigures=len(out["figure_analysis"]),
                   panels=sum(len(f["sub_figures"]) for f in out["figure_analysis"]))
        return obj,(pages,plain)
    except Rejected as exc:
        obj.update(uncertain=False,micro=0,error=str(exc))
        if exc.retryable:
            obj["retryable"]=True
    except Exception:
        obj["error"]=("未确认解读用量，保留预扣并停止重复提交。" if obj["uncertain"] else
                      "未获得完整的解读，已记录返回用量。" if obj["micro"] else
                      "请核对 PDF 文件、题名、DOI、页数限制及本机服务配置。")
    return obj,[]


def illustrated(pdf,context,obj,root):
    pages,plain=context
    wanted={int(m[1]) for m in layout.HEADING.finditer(plain)}
    images={}
    size=0
    for n,page,full,png in pdfreader.extract(pdf,pages,wanted):
        size+=len(png)
        if size>80*1024**2:
            break
        if not 1<=n<=99 or not 1<=page<=180 or not png.startswith(layout.PNG):
            raise ValueError()
        name="figures/"+obj["digest"][:16]+"/Figure-%02d.png"%n
        atomic(root/name,png)
        images[n]={"path":name,"page":page,"full":bool(full)}
    return dict(obj,markdown=layout.linked_markdown(plain,"reading.pdf",images),
                figures=[{"number":n,"file":x["path"],"page":x["page"],"full":x["full"]} for n,x in images.items()])



def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, dict):
        data = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if isinstance(data, str):
        data = data.encode("utf-8")
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".review-")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def pdf_limit(job):
    local=job.get("verifiedLocal") is True and job.get("paper",{}).get("source")=="Zotero"
    return 49_999_999 if local else MAX_PDF


def package(job, pdf):
    mode = job.get("mode")
    if mode not in ("check", "review") or not pdf.startswith(b"%PDF-") or len(pdf) > pdf_limit(job):
        raise ValueError()
    day = datetime.date.fromisoformat(job["day"]).isoformat()
    source = job["paper"]
    def text(key,cap):
        val = source.get(key,"")
        return " ".join(val.split())[:cap] if isinstance(val,str) else ""
    authors = source.get("authors", "")
    if isinstance(authors, list):
        authors = ", ".join(x for x in authors[:100] if type(x) is str)
    topic = text("topic",20)
    title = text("title",600)
    if len(title)<5:
        raise ValueError()
    paper = dict(title=title, published=(text("date",10) or text("published",10)),
                 doi=text("doi",500),source=text("source",120) or "Zotero", journal=text("journal",200),
                 authors=authors[:500] if isinstance(authors,str) else "", preprint=source.get("preprint") is True,
                 topic=topic,topicName=text("topicName",160),abstract=text("abstract",16000),
                 url=text("url",1000) if text("url",1000).startswith("https://") else "")
    p=profile(job["profile"]) if job.get("profile") is not None else None
    return {"mode":mode,"day":day,"paper":paper,"profile":p,"local":pdf_limit(job)>MAX_PDF,"digest":hashlib.sha256(pdf).hexdigest()}


@contextlib.contextmanager
def locked(path):
    import msvcrt
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open("a+b") as handle:
        handle.seek(0)
        msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)


def run(job, pdf, cache):
    receipt={}
    try:
        return process(job,pdf,cache,receipt)
    except Exception:
        if not receipt:
            raise
        # The model may already have answered. Keep its verified cost even
        # when storing the receipt, removing the marker or unlocking fails.
        return dict(receipt,ok=False,retryable=False,error="解读记录未能完整写入，请核对缓存和费用。")


def scope_root(cache,p):
    return cache/"profiles"/profile_id(p) if p else cache


def unresolved_elsewhere(cache,selected,digest):
    # The same global lock covers the original cache and all new scopes.
    # Switching services must not accidentally retransmit an uncertain job.
    roots=[cache]
    if (cache/"profiles").exists():
        roots.extend(x for x in (cache/"profiles").iterdir() if re.fullmatch("[a-f0-9]{64}",x.name))
    for root in roots:
        if root==selected:
            continue
        record=root/digest/"response.json"
        if record.exists():
            try:
                old=load(record)
                if old.get("digest")!=digest or old.get("uncertain") is not False:
                    return True
            except Exception:
                return True
        elif (root/digest/"pending.json").exists():
            return True
    return False


def process(job,pdf,cache,receipt):
    args = package(job,pdf)
    if args["mode"]=="check":
        return submit(args,pdf)[0]
    digest=args["digest"]
    p=args["profile"]
    selected=scope_root(cache,p)
    work=selected/digest
    record=work/"response.json"
    pending=work/"pending.json"
    doi=re.sub(r"^https?://(?:dx\.)?doi\.org/","",args["paper"]["doi"].strip().lower())
    alias=cache/"doi"/(hashlib.sha256(doi.encode("utf8")).hexdigest()+".json") if doi else None
    failure={"ok":False,"mode":"review","error":"解读已有待核实的提交，未重复请求。","micro":p["reserve"] if p else RESERVE,
             "uncertain":True,"digest":digest,"reused":True}
    if p:
        failure.update(model=p["model"],vendor=p["vendor"],profileID=profile_id(p))
    with locked(cache/"review.lock"):
        if record.exists():
            prev=load(record)
            if (prev.get("digest")!=digest or prev.get("mode")!="review"
                    or prev.get("profileID")!=failure.get("profileID")):
                return failure
            receipt.update(prev,reused=True,jobDay=args["day"])
            if (prev.get("ok") or p and prev.get("micro")) and not prev.get("uncertain"):
                receipt["chargedMicro"]=0
            return receipt
        if pending.exists() or unresolved_elsewhere(cache,selected,digest):
            return failure
        if alias and alias.exists() and load(alias).get("digest") != digest:
            return dict(failure,error="同 DOI 已处理过其他版本，未重复请求。",
                        uncertain=False,micro=0,duplicate=True,retryable=False)
        atomic(pending,{"digest":digest,"day":args["day"]})
        add_alias=alias and not alias.exists()
        if add_alias:
            atomic(alias,{"digest":digest})
        receipt.update(failure,reused=False,error="解读结果尚未确认，已停止重复提交。")
        try:
            obj,context=submit(args,pdf)
        except Exception:
            return receipt
        receipt.clear()
        receipt.update(obj)
        if obj["ok"] or obj["uncertain"] or obj["micro"]:
            atomic(record,obj)
            if obj["ok"]:
                try:
                    obj=illustrated(pdf,context,obj,work)
                except Exception:
                    obj["warning"]="图版提取未完成，已保留原始解读。"
                receipt.update(obj)
                atomic(record,obj)
        else:
            if add_alias:
                alias.unlink(missing_ok=True)
        pending.unlink(missing_ok=True)
        return obj


def cache_root():
    archive=KEYFILE.parent.parent
    current=archive/"ReviewCache"
    previous=archive/"review-v1"
    if previous.is_dir() and not current.exists():
        return previous
    return current


def restore_cached(job,pdf,cache):
    args=package(job,pdf)
    if args["mode"]!="review":
        raise ValueError()
    with locked(cache/"review.lock"):
        p=args["profile"]
        obj=load(scope_root(cache,p)/args["digest"]/"response.json")
        if not (obj.get("ok") is True and obj.get("uncertain") is False and
                obj.get("mode")=="review" and obj.get("digest")==args["digest"] and
                obj.get("profileID")== (profile_id(p) if p else None) and
                obj.get("model")== (p["model"] if p else MODEL) and
                obj.get("day")==args["day"] and obj.get("micro")==
                (profile_charge(obj,p) if p else charge(obj))["micro"]):
            raise ValueError()
        return obj


def main(folder,restore=False):
    result={"ok":False,"uncertain":False,"micro":0,"error":"请核对请求文件和 PDF，本机原文应小于 50 MB。"}
    try:
        entry=load(folder/"request.json")
        result["mode"]=entry["mode"]
        pdfpath=folder/"reading.pdf"
        if pdfpath.stat().st_size>pdf_limit(entry):
            raise ValueError()
        pdf=pdfpath.read_bytes()
        cache=cache_root()
        result=restore_cached(entry,pdf,cache) if restore else run(entry,pdf,cache)
        if result["ok"] and entry["mode"]=="review":
            work=scope_root(cache,profile(entry["profile"]) if entry.get("profile") is not None else None)/result["digest"]
            for figure in result["figures"]:
                rel=figure["file"]
                if not re.fullmatch(r"figures/[0-9a-f]{16}/Figure-\d\d\.png",rel):
                    raise ValueError()
                atomic(folder/rel,(work/rel).read_bytes())
            atomic(folder/"reading.ai.md",result["markdown"])
    except Rejected as exc:
        if restore:
            return 1
        result.update(ok=False,error=str(exc))
    except Exception:
        if restore:
            return 1
        if result.get("ok"):
            result["error"]="生成完毕，归档未完成，请从缓存恢复。"
        result["ok"]=False
    atomic(folder/"result.json",result)
    return 0 if result["ok"] else 1


if __name__=="__main__":
    if sys.argv[1:2]==["--provider"]:
        sys.exit(provider_cli(sys.argv[2:]))
    if len(sys.argv) not in (2,3) or len(sys.argv)==3 and sys.argv[2]!="--restore":
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1]).resolve(strict=True),restore=len(sys.argv)==3))
