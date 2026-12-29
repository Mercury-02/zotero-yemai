"""Local screenshot retrieval using binary visual features and geometry."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import math
import os
from pathlib import Path
import sqlite3
import threading
from PIL import Image


def _dependencies():
    global cv2, np
    if 'cv2' not in globals():
        import cv2
        import numpy as np
        cv2.setNumThreads(1)


def _decode(buffer):
    try:
        with Image.open(io.BytesIO(buffer), formats=("PNG", "JPEG", "WEBP")) as source:
            if min(source.size) < 20 or source.width * source.height > 48_000_000:
                raise ValueError("请使用边长至少 20 像素、总像素不超过 4800 万的截图。")
            if "A" in source.getbands() or "transparency" in source.info:
                rgba = source.convert("RGBA")
                mono = Image.new("L", source.size, 255)
                mono.paste(rgba.convert("L"), mask=rgba.getchannel("A"))
                return np.asarray(mono)
        gray = cv2.imdecode(np.frombuffer(buffer, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
        if gray is None:
            raise ValueError("图片损坏，无法读取。")
        return gray
    except (cv2.error, Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise ValueError("请选择有效的 PNG、JPEG 或 WebP 图片。") from exc


def _scale(gray, edge):
    ratio = edge / max(gray.shape)
    size = tuple(max(1, round(n*ratio)) for n in gray.shape[::-1])
    return cv2.resize(gray, size, interpolation=cv2.INTER_AREA if ratio < 1 else cv2.INTER_LINEAR)


def _fingerprint(gray):
    # Low-frequency information for near-identical full frames. No raw pixels.
    tiny = cv2.resize(gray, (48, 48), interpolation=cv2.INTER_AREA).astype(np.float32)
    dct = cv2.dct(tiny)[:16, :16].flatten()[1:]
    norm = math.sqrt(float(dct @ dct))
    return np.rint(dct * (5000 / max(norm, 0.01))).astype("<i2")


def _features(gray, limit=480):
    # Use Harris ranking to avoid a severe overrun on text and dot plots.
    orb = cv2.ORB_create(nfeatures=limit, edgeThreshold=17, fastThreshold=15,
                         nlevels=5, scaleFactor=1.23)
    points, desc = orb.detectAndCompute(gray, None)
    if desc is None:
        return np.empty((0, 2), np.float32), np.empty((0, 32), np.uint8)
    return cv2.KeyPoint_convert(points), desc


def _extract(path):
    try:
        with open(path, "rb") as stream:
            if os.fstat(stream.fileno()).st_size > 64 * 1024 * 1024:
                return None
            gray = _decode(stream.read())
        small = _scale(gray, 840)
        fp = _fingerprint(small)
        points, desc = _features(small)
        xy = np.rint(points * 8).astype("<u2")
        return (*small.shape, fp.tobytes(), xy.tobytes(), desc.tobytes())
    except (cv2.error, OSError, ValueError, OverflowError, SyntaxError):
        return None


def build(figures, cache_dir, progress):
    """Index pairs of (figure ID, absolute path), reusing unchanged features."""
    _dependencies()
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(exist_ok=True, parents=True)
    db = sqlite3.connect(cache_dir / "features-v1.sqlite", timeout=15)
    rows, pending, live = {}, [], set()
    total = len(figures)
    try:
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("""CREATE TABLE IF NOT EXISTS feature (
            id TEXT PRIMARY KEY, stamp TEXT, h INTEGER, w INTEGER,
            fp BLOB, xy BLOB, desc BLOB)""")
        for fid, path in figures:
            try:
                info = os.stat(path)
            except OSError:
                continue
            identity = hashlib.sha256(os.fsencode(path)).hexdigest()[:16]
            stamp = f"{identity}:{info.st_mtime_ns}:{info.st_size}"
            live.add(fid)
            item = db.execute("SELECT h,w,fp,xy,desc FROM feature WHERE id=? AND stamp=?",
                              (fid, stamp)).fetchone()
            if item and len(item[2]) == 510 and len(item[3]) % 4 == 0 and len(item[4]) == len(item[3])*8:
                rows[fid] = item
            else:
                pending.append((fid, stamp, path))
        done = total - len(pending)
        if progress:
            progress(done, total)
        with ThreadPoolExecutor(max_workers=min(4, max(1, (os.cpu_count() or 2)//2))) as pool:
            # Keep only a short batch in flight so closing or changing the
            # library during a first build can interrupt it promptly.
            for start in range(0, len(pending), 24):
                batch = pending[start:start+24]
                paths = (path for _, _, path in batch)
                for (fid, stamp, path), item in zip(batch, pool.map(_extract, paths)):
                    if item is not None:
                        rows[fid] = item
                        db.execute("INSERT OR REPLACE INTO feature VALUES(?,?,?,?,?,?,?)",
                                   (fid, stamp, *item))
                    done += 1
                    if progress and (done % 8 == 0 or done == total):
                        progress(done, total)
                db.commit()
        stale = [(fid,) for fid, in db.execute("SELECT id FROM feature") if fid not in live]
        db.executemany("DELETE FROM feature WHERE id=?", stale)
        db.commit()
    finally:
        db.close()
    ids = [fid for fid, _ in figures if fid in rows]
    return _Index(ids, rows)


class _Index:
    def __init__(self, ids, rows):
        self.ids = ids
        self.lock = threading.Lock()
        self.points, self.desc = [], []
        self.shapes = np.empty((len(ids), 2), np.float32)
        self.fp = np.empty((len(ids), 255), np.float32)
        self.matcher = None
        for k, fid in enumerate(ids):
            h, w, fp, xy, desc = rows[fid]
            self.shapes[k] = h, w
            self.fp[k] = np.frombuffer(fp, "<i2") / 5000.
            self.points.append(np.frombuffer(xy, "<u2").reshape(-1, 2).astype(np.float32) / 8)
            self.desc.append(np.frombuffer(desc, np.uint8).reshape(-1, 32))
        counts = [len(d) for d in self.desc]
        if sum(counts) >= 4:
            self.owner = np.repeat(np.arange(len(ids), dtype=np.int32), counts)
            self.bank = np.concatenate(self.desc)
            self.matcher = cv2.flann_Index(self.bank, dict(algorithm=6, table_number=5,
                                                          key_size=17, multi_probe_level=0))


def _query_features(gray):
    locations, descriptors = [], []
    for edge, limit in ((840, 450), (470, 330), (260, 220), (155, 120)):
        small = _scale(gray, edge)
        if min(small.shape) < 38:
            continue
        pts, desc = _features(small, limit)
        locations.append(pts * (840.0 / edge))
        descriptors.append(desc)
    if not descriptors:
        return np.empty((0, 2), np.float32), np.empty((0, 32), np.uint8)
    return np.concatenate(locations), np.concatenate(descriptors)


def _shortlist(ix, desc):
    if ix.matcher is None or len(desc) < 5:
        return []
    with ix.lock:
        ids, distances = ix.matcher.knnSearch(desc, min(6, len(ix.bank)))
    keep = (ids >= 0) & (distances <= 68)
    # More distinctive descriptors contribute more to the candidate shortlist.
    owners = ix.owner[ids[keep]]
    weights = ((70.0 - distances[keep])/30.)**2
    votes = np.bincount(owners, weights=weights, minlength=len(ix.ids))
    return [int(i) for i in votes.argsort()[::-1][:20] if votes[i] >= 1.0]


def _upright(best, points, xy):
    """Seek a single shared scale and translation on sparse screenshot crops.

    Distant pairs supply transform hypotheses. Require a broad area of support
    to stop a single axis, page number or line of text producing a match.
    """
    if len(best) < 7:
        return 0, 0, 0
    src = points[[m.queryIdx for m in best.values()]]
    dst = xy[list(best)]
    i, j = np.triu_indices(len(src), k=1)
    a, b = src[i]-src[j], dst[i]-dst[j]
    denom = np.sum(a*a, axis=1).clip(1)
    scales = np.sum(a*b, axis=1) / denom
    err = np.sum((a * scales[:, None] - b)**2, axis=1)
    keep = (denom > 120**2) & (scales > .1) & (scales < 1.6) & (err < 16)
    if not np.any(keep):
        return 0, 0, 0
    anchors = i[keep][:300]
    ratios = scales[keep][:300, None, None]
    res = (src[None]-src[anchors, None])*ratios - (dst[None]-dst[anchors, None])
    matches = np.sum(res**2, axis=2) < 18
    mask = matches[np.argmax(matches.sum(axis=1))]
    n = int(mask.sum())
    hits = src[mask]
    if n < 7 or cv2.contourArea(cv2.convexHull(hits)) < 14000:
        return 0, 0, 0
    cells = len(set(map(tuple, (hits/70).astype(np.int32))))
    if cells < 5:
        return 0, 0, 0
    return (2 if n >= 10 else 1), n*.45, n


def _verify(ix, idx, points, desc):
    """Reject repeated texture, common axis marks and accidental word matches."""
    if len(ix.desc[idx]) < 6 or len(desc) < 6:
        return 0, 0, 0
    pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(desc, ix.desc[idx], k=2)
    broad = {}
    for a, b in pairs:
        if a.distance < 68 and a.distance < b.distance * .90:
            previous = broad.get(a.trainIdx)
            if previous is None or a.distance < previous.distance:
                broad[a.trainIdx] = a
    best = {key:m for key, m in broad.items()
            if m.distance <= 63 and m.distance < pairs[m.queryIdx][1].distance*.82}
    if len(best) < 5:
        return _upright(broad, points, ix.points[idx])
    src = points[[m.queryIdx for m in best.values()]]
    dst = ix.points[idx][list(best)]
    affine, mask = cv2.estimateAffinePartial2D(
        src, dst, method=cv2.RANSAC, ransacReprojThreshold=4.8,
        maxIters=650, confidence=0.995, refineIters=5)
    if affine is None or not (0.065 < affine[0, 0] < 2.5) or abs(affine[1, 0]) > affine[0, 0]*0.17:
        return _upright(broad, points, ix.points[idx])
    inside = mask.ravel().astype(bool)
    count = int(inside.sum())
    if count < 5:
        return _upright(broad, points, ix.points[idx])
    hits = src[inside]
    cells = len(set(map(tuple, (hits/70).astype(np.int32))))
    hull = cv2.contourArea(cv2.convexHull(hits))
    purity = count / len(best)
    if cells < 3 or hull < 4800:
        return _upright(broad, points, ix.points[idx])
    if count >= 12 and cells >= 5 and hull > 7000 and purity >= .30:
        level = 3
    elif count >= 7 and purity >= .16 and cells >= 4:
        level = 2
    elif purity >= .1:
        level = 1
    else:
        return _upright(broad, points, ix.points[idx])
    return level, count * (0.5 + 0.5*purity) * min(1., cells/10), count


def search(index, image_bytes):
    """Rank a pasted screenshot. No query data is persisted."""
    _dependencies()
    if not image_bytes or len(image_bytes) > 64 * 1024 * 1024:
        raise ValueError("图片为空或超过 64 MB。")
    gray = _decode(image_bytes)
    if not index.ids:
        return []
    frame = _scale(gray, 840)
    if float(frame.std()) < 2:
        return []
    fp = _fingerprint(frame).astype(np.float32) / 5000.
    sim = np.sum(index.fp * fp, axis=1)
    ratio = np.abs(np.log(index.shapes[:, 0] / index.shapes[:, 1] * gray.shape[1] / gray.shape[0]))
    near = np.flatnonzero((sim > .88) & (ratio < .1))
    identical = np.flatnonzero((sim > .989) & (ratio < .025))
    if len(identical):
        return [{"id":index.ids[i], "strength":"strong"}
                for i in sorted(identical, key=lambda i: -sim[i])[:12]]
    points, desc = _query_features(gray)
    candidates = list(dict.fromkeys([*near, *_shortlist(index, desc)]))
    scored = []
    for n, idx in enumerate(candidates):
        if n >= len(near) + 8 and any(level == 3 for level, *_ in scored):
            break
        level, score, count = _verify(index, idx, points, desc)
        if ratio[idx] <= .03 and sim[idx] > .986:
            level = 3
            score += 200*float(sim[idx])
        elif ratio[idx] < .06 and sim[idx] > .953:
            level = max(level, 2)
            score += 12
        elif ratio[idx] < .1 and sim[idx] > .88:
            level = max(level, 1)
            score += 4
        if level:
            scored.append((level, score, index.ids[idx]))
    scored.sort(reverse=True)
    labels = {1:"weak", 2:"possible", 3:"strong"}
    return [{"id":fid, "strength":labels[level]} for level, _, fid in scored[:12]]
