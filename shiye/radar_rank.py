"""Local E5 ranking of a radar result set against a caller-provided library.

The request lives next to the cache, in a Zotero profile directory. We keep
only passage vectors and their content hashes. A paper must still be present in
the current request to take part in ranking, even on a cache hit.
"""
from collections import OrderedDict
import hashlib
import json
import math
import os
from pathlib import Path
import re
import tempfile
import unicodedata

# engine configures CPU threading before importing NumPy.
from engine import Encoder
import numpy as np


MODEL = "multilingual-e5-small"
MAX_JOB_BYTES = 24 * 1024 * 1024
MAX_CANDIDATES, MAX_LIBRARY = 500, 2000
MAX_TOKENS = 144
DIM = 384
# Version the cache together with the model snapshot and text preprocessing.
MAGIC = b"YMR1:e5-small-761b726d:passage:144\n"
CACHE = "jr-radar-e5-v1.bin"
MAX_CACHE = 6000
RECORD = np.dtype([("hash", "V32"), ("vector", "<f2", DIM)])
JOB = re.compile(r"jr-radar-(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.json", re.I)
KEY = re.compile(r"[A-Z0-9]{8}")


def _text(value, limit):
    if not isinstance(value, str):
        return ""
    value = unicodedata.normalize("NFKC", value[:limit * 4])
    return " ".join(re.sub(r"<[^<>]{1,80}>", "", value).split())[:limit].strip()


def _identifiers(row):
    title = unicodedata.normalize("NFKD", _text(row.get("title"), 1200)).casefold()
    title = "".join(c for c in title if c.isalnum())
    doi = re.search(r"10\.\d{4,9}/[^\s?#]+", _text(row.get("doi"), 512).casefold())
    return ({"title:" + title} if title else set()) | (
        {"doi:" + doi.group().rstrip(".,;")} if doi else set())


def _passage(row):
    title = _text(row.get("title"), 256)
    abstract = _text(row.get("abstract"), 300)
    return " ".join((title, abstract)).strip()[:420]


def _library(records):
    # Collapse duplicate keys, DOIs and titles, retaining all aliases to exclude
    # a preprint or a duplicate copy of the candidate from its own neighbors.
    groups, by_alias = {}, {}
    for row in records:
        if not isinstance(row, dict):
            continue
        key = row.get("key")
        aliases = _identifiers(row)
        text = _passage(row)
        if not isinstance(key, str) or not KEY.fullmatch(key) or not aliases or not text:
            continue
        aliases.add("key:" + key)
        boost = row.get("boost", 0)
        if type(boost) not in (int, float) or not 0 <= boost <= 3:
            boost = 0
        primary = (float(boost), len(text), key, text)
        for other in {by_alias[a] for a in aliases if a in by_alias}:
            other_primary, other_aliases = groups.pop(other)
            primary = max(primary, other_primary)
            aliases.update(other_aliases)
        selected = primary[2]
        groups[selected] = primary, aliases
        for alias in aliases:
            by_alias[alias] = selected
    return [(key, text, boost, aliases)
            for (boost, _, key, text), aliases in groups.values()]


def _atomic(path, raw):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix="jr-radar-", suffix=".part",
                                     delete=False) as stream:
        part = Path(stream.name)
        try:
            stream.write(raw)
            stream.close()
            os.replace(part, path)
        finally:
            part.unlink(missing_ok=True)


def _load(path):
    cache = OrderedDict()
    try:
        with path.open("rb") as stream:
            if stream.read(len(MAGIC)) != MAGIC:
                return cache
            raw = stream.read(MAX_CACHE * RECORD.itemsize + 1)
        if len(raw) % RECORD.itemsize:
            return cache
        rows = np.frombuffer(raw, dtype=RECORD)
        values = rows["vector"].astype(np.float32)
        norms = np.linalg.norm(values, axis=1)
        valid = np.isfinite(norms) & (np.abs(norms - 1) < .002)
        for i in np.flatnonzero(valid):
            cache[bytes(rows["hash"][i])] = values[i]
    except OSError:
        pass
    return cache


def _save(path, cache):
    while len(cache) > MAX_CACHE:
        cache.popitem(last=False)
    rows = np.empty(len(cache), dtype=RECORD)
    for i, pair in enumerate(cache.items()):
        rows[i] = pair
    try:
        _atomic(path, MAGIC + rows.tobytes())
    except OSError:
        # Cache writes are optional. A locked cache must not discard results.
        pass


def _vectors(encoder, texts, cache_path):
    cache = _load(cache_path)
    ids = [hashlib.sha256(text.encode("utf-8")).digest() for text in texts]
    missing = {k: text for k, text in zip(ids, texts) if k not in cache}
    if missing:
        vectors = encoder.encode(list(missing.values()))
        if vectors.shape != (len(missing), DIM) or not np.isfinite(vectors).all():
            raise ValueError("Invalid E5 output")
        # Use the same precision for both cold and warm rankings.
        cache.update(zip(missing, vectors.astype("<f2").astype(np.float32)))
    for k in ids:
        cache.move_to_end(k)
    if missing:
        _save(cache_path, cache)
    matrix = np.stack([cache[k] for k in ids])
    return matrix / np.maximum(1.e-12, np.linalg.norm(matrix, axis=1, keepdims=True))


def _cos(value):
    return round(float(np.clip(value, -1, 1)), 6)


def rank(job, cache_path, *, encoder=None):
    if not isinstance(job, dict):
        raise ValueError("Invalid payload")
    items, records = job.get("items"), job.get("library")
    if (not isinstance(items, list) or len(items) > MAX_CANDIDATES
            or not isinstance(records, list) or len(records) > MAX_LIBRARY
            or any(not isinstance(row, dict) for row in items)):
        raise ValueError("Invalid result set")
    refs = _library(records)
    result = {"ok": True, "count": len(refs), "model": MODEL, "rows": []}
    if not items:
        return result
    if encoder is None:
        encoder = Encoder()
        encoder.tokenizer.enable_truncation(max_length=MAX_TOKENS)
    query = _text(job.get("query"), 760)
    passages = [_passage(row) for row in items]
    vectors = _vectors(encoder, passages + [r[1] for r in refs], cache_path)
    candidates, library = vectors[:len(items)], vectors[len(items):]
    queries = candidates @ encoder.query(query) if query else np.zeros(len(items))
    proximity = candidates @ library.T
    boosts = np.array([r[2] for r in refs], dtype=np.float32)
    exclude = {alias: i for i, ref in enumerate(refs) for alias in ref[3]}
    for i, item in enumerate(items):
        row = {"query": _cos(queries[i]) if passages[i] else 0, "personal": 0, "neighbors": []}
        result["rows"].append(row)
        if not refs or not passages[i]:
            continue
        # Favor a starred / actively read reference among near-ties, but
        # report unmodified cosine similarities, never an invented percentage.
        sims = proximity[i]
        priority = sims + .004 * boosts
        for alias in _identifiers(item):
            if alias in exclude:
                priority[exclude[alias]] = -np.inf
        top = [idx for idx in np.argsort(-priority, kind="stable")[:3]
               if math.isfinite(priority[idx])]
        if not top:
            continue
        weights = np.exp(28 * (sims[top] - max(sims[top]))) * (1 + .3 * boosts[top])
        center = weights @ library[top]
        row["personal"] = _cos(candidates[i] @ center / max(1.e-12, np.linalg.norm(center)))
        row["neighbors"] = [{"key": refs[idx][0], "score": _cos(sims[idx])} for idx in top]
    return result


def _linked(path):
    return path.is_symlink() or getattr(path, "is_junction", lambda: False)()


def run_job(filename):
    path = Path(filename)
    if (not path.is_absolute() or path.drive.startswith("\\") or ".." in path.parts
            or not JOB.fullmatch(path.name) or not path.is_file() or _linked(path)):
        return 2
    output = path.with_suffix(".result")
    cache = path.parent / CACHE
    if (output.exists() or _linked(output) or _linked(cache)
            or any(_linked(p) for p in path.parents)):
        return 2
    try:
        with path.open("rb") as source:
            raw = source.read(MAX_JOB_BYTES + 1)
        if len(raw) > MAX_JOB_BYTES:
            raise ValueError("Too much text")
        data = rank(json.loads(raw.decode("utf-8-sig")), cache)
    except Exception:
        # No tracebacks, keys, titles, private paths or other input in errors.
        data = {"ok": False, "error": "本机语义排序未能完成，请检查输入和拾页模型。"}
    _atomic(output, json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"))
    return 0 if data["ok"] else 1
