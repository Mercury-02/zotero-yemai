"""Download the pinned, verified model for development builds only."""
import hashlib, pathlib, shutil, urllib.request
base = pathlib.Path(__file__).resolve().parent
url = "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/"
dest = base / "model"
dest.mkdir(exist_ok=True)
def check(f, expected):
    with f.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()==expected
for line in (base / "licenses/E5/SHA256.txt").read_text(encoding="utf-8-sig").splitlines():
    if not line.strip():continue
    sha, filename=line.split()
    path=dest/filename
    if path.is_file() and check(path,sha):
        print("OK",filename)
        continue
    src = ("onnx/" if filename.endswith(".onnx") else "")+filename
    partial=path.with_suffix(".part")
    print("Downloading", filename, flush=True)
    with urllib.request.urlopen(url+src+"?download=true",timeout=180) as response,partial.open("wb") as f:
        shutil.copyfileobj(response,f)
    if not check(partial,sha):
        raise RuntimeError("Checksum mismatch: "+filename)
    partial.replace(path)
