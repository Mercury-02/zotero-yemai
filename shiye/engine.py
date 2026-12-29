"""Multilingual E5, sparse lexical matches and explicit unit comparisons."""
from pathlib import Path
import os, re, threading, math
from functools import lru_cache
os.environ["TOKENIZERS_PARALLELISM"] = "false"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

MODEL = Path(__file__).resolve().parent / "model"
MAX_PIECES = 5500

def split(blocks):
    """Avoid paraphrasing a source. Each excerpt is a substring of an extracted unit."""
    pieces = []
    for label, text in blocks:
        src = text.strip()
        start = 0
        while start < len(src):
            end = min(start + 360, len(src))
            if end < len(src):
                upto = src[start:end]
                cuts = [m.end() for m in re.finditer(r"[。？！!?\n]|[.](?=\s)", upto)]
                if not cuts or cuts[-1] < 135:
                    cuts = [m.end() for m in re.finditer(r"[\s，,、]", upto)]
                if cuts and cuts[-1] >= 135:
                    end = start + cuts[-1]
            piece = src[start:end].strip()
            if piece:
                pieces.append((label, piece))
            start = end
            if len(pieces) > MAX_PIECES:
                raise ValueError("单份资料切分后超过 5,500 段，请拆分后导入。")
    if not pieces:
        raise ValueError("没有找到可用的文本。")
    return pieces

class Encoder:
    def __init__(self):
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = min(4, max(1, (os.cpu_count() or 4)//2))
        opt.inter_op_num_threads = 1
        opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(MODEL/"model_quantized.onnx"), opt,
                                            providers=["CPUExecutionProvider"])
        self.tokenizer = Tokenizer.from_file(str(MODEL/"tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        self.lock = threading.Lock()

    def encode(self, contents, prefix="passage: ", progress=None):
        results = []
        # Length buckets reduce work spent on padding.
        order = sorted(range(len(contents)),key=lambda i:len(contents[i]))
        for start in range(0, len(contents), 10):
            batch = order[start:start+10]
            with self.lock:
                out = self.tokenizer.encode_batch([prefix+contents[i] for i in batch])
                ids = np.array([x.ids for x in out],dtype=np.int64)
                mask = np.array([x.attention_mask for x in out],dtype=np.int64)
                states, = self.session.run(None, {"input_ids":ids, "attention_mask":mask,
                                                   "token_type_ids":np.zeros_like(ids)})
            sums = (states * mask[:,:,None].astype(np.float32)).sum(axis=1)
            vecs = sums / np.maximum(1.e-12, np.linalg.norm(sums,axis=1, keepdims=True))
            results.extend(zip(batch,vecs))
            if progress:
                progress(start+len(batch),len(contents))
        return np.array([v for i,v in sorted(results,key=lambda r:r[0])],dtype=np.float32)

    @lru_cache(maxsize=32)
    def query(self, text):
        return self.encode([text],"query: ")[0]

def terms(s):
    words = set()
    for part in re.findall(r"[a-zA-Z][a-zA-Z0-9-]+|[\u3400-\u9fff]+",s.lower()):
        if part[0] <= "z":
            if part not in {"of","for","the","in","and","on","an","are","to","is","as","or","with","how","that","by","from","at","this","do","what"}:
                words.add(part)
        else:
            words.update(part[n:n+2] for n in range(len(part)-1))
    return words

units = re.compile(r"(?<![\d.])([-−]?\d+(?:,\d{3})*(?:\.\d+)?)[ \u3000]*"
    r"(个百分点|小时|分钟|个月|千米|毫米|厘米|公斤|千克|平方公里|平方米|公顷|万元|亿元|万人|万只|美金|美元|英里|摄氏度|年|天|日|周|月|人|只|组|位|户|例|次|份|家|项|种|元|秒|米|克|度|[%％℃]|°C|days?\b|hours?\b|minutes?\b|years?\b|months?\b|weeks?\b|kg\b|km\b|cm\b|mm\b|mg\b|m\b|g\b|ms\b|MB\b|GB\b)", re.I)
alias = {"days":"天","day":"天","hours":"小时","hour":"小时","minutes":"分钟","minute":"分钟",
         "week":"周","weeks":"周","month":"个月","months":"个月","years":"年","year":"年",
         "％":"%","°c":"℃","摄氏度":"℃","公斤":"千克","kg":"千克","cm":"厘米","km":"千米","mm":"毫米","m":"米","g":"克"}

def numbers(t):
    result = {}
    for m in units.finditer(t):
        u = m.group(2).lower()
        u = alias.get(u,u)
        n = float(m.group(1).replace(",","").replace("−","-"))
        result.setdefault(u,[]).append((n,m.group()))
    return result

def compare(q, passage):
    a,b = numbers(q),numbers(passage)
    for key, values in a.items():
        if len(values)==1 and len(b.get(key,[]))==1 and values[0][0]!=b[key][0][0]:
            return {"draft":values[0][1],"source":b[key][0][1],"unit":key}
    return None

def rank(query, vec, rows, matrix, manual=False, debug=False):
    if not rows:
        return []
    sims = matrix @ vec
    tokens = terms(query)
    # Scale the floor just slightly with the size of the reference set.
    floor = 0.805 + min(0.035, 0.008*math.log10(max(1,len(rows)/10)))
    signal = min(.86, max(floor, float(np.median(sims)) + .038)) if len(rows)>7 else floor
    ranks = []
    for i,row in enumerate(rows):
        cos = float(sims[i])
        pending=row.get('lexicalOnly',False)
        if not (debug or manual or pending) and cos<.70:
            continue
        folded=row["text"].lower()
        common = [k for k in tokens if k in folded]
        # Bound temporary candidate data for large corpora while retaining
        # literal matches, even ones with a weak semantic similarity.
        if len(rows)>10000 and cos<.74 and not common and query.lower() not in folded:
            continue
        lexical = len(common)/max(1,len(tokens))
        score = cos + .105*lexical + .006*min(6,len(common))
        # Before the semantic pass, only literal evidence may be suggested.
        if pending:
            exact=query.lower() in folded
            if not exact and (not common or (not manual and (len(common)<2 or lexical<.6))):continue
            score=.74+.135*lexical+.006*min(6,len(common))+(.08 if exact else 0)
        if not (manual or debug or pending) and not common and cos < .882:
            continue
        if not (debug or manual or pending) and (score<signal or cos<.77 and len(common)<2):
            continue
        if manual and query.lower() in folded:
            score += .21
        r = {**row,"matching":sorted(common,key=lambda k:(-len(k),k))[:14]}
        if not manual and (len(common)>=2 or (lexical>.3 and common) or cos>=.865):
            delta = compare(query,row["text"])
            if delta:
                r["difference"] = delta
        if debug:
            r["debug"] = [round(cos,4),round(score,4),len(common),round(signal,3)]
        ranks.append((score,r))
    if not ranks:
        return []
    ranks.sort(key=lambda x:-x[0])
    best = ranks[0][0]
    if debug:
        return [r for s,r in ranks]
    found, seen, counts = [], set(), {}
    for s,r in ranks:
        if not manual and s < min(best-.105, signal+.035):
            continue
        if r["text"] in seen or (not manual and counts.get(r["docId"],0)>=2):
            continue
        seen.add(r["text"])
        counts[r["docId"]] = counts.get(r["docId"],0)+1
        found.append(r)
        if len(found) >= (20 if manual else 3):
            break
    return found
