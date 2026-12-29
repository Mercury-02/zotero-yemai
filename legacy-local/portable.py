"""CLI for the bundled, standalone Windows review, translation and search worker."""
import json
import os
from pathlib import Path
import ssl
import sys
from types import SimpleNamespace

if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
import radar_expand
import translate
import review


def _sample_pdf():
    content=(b"BT /F1 13 Tf 30 456 Td (Sample article for local reading and figure extraction) Tj ET\n"
             b"0.3 0.4 0.7 rg 55 215 300 180 re f\n"
             b"BT /F1 11 Tf 30 186 Td (Figure 1. Synthetic panel for the offline PDF fixture.) Tj ET\n")
    objects=[
      b"<< /Type /Catalog /Pages 2 0 R >>",
      b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      b"<< /Length %d >>\nstream\n"%len(content)+content+b"endstream"]
    data=b"%PDF-1.4\n"
    offsets=[]
    for n,value in enumerate(objects,1):
        offsets.append(len(data))
        data+=b"%d 0 obj\n"%n+value+b"\nendobj\n"
    start=len(data)
    data+=b"xref\n0 6\n0000000000 65535 f \n"
    data+=b"".join(b"%010d 00000 n \n"%k for k in offsets)
    return data+b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"%start


def self_test():
    # Only use a fixed, generated single-page document. This command cannot
    # read a user job, look up a credential, perform an API call or pay a bill.
    pdf = _sample_pdf()
    paper = SimpleNamespace(title="Sample article for local reading and figure extraction",
                            doi="", journal="", published="", preprint=False, abstract="", topics=[])
    pages, labels = review.pdfreader.inspect(pdf, paper)
    figures = list(review.pdfreader.extract(pdf, pages, {1}))
    if (len(pages) != 1 or labels != "Figure 1" or len(figures) != 1
            or not figures[0][3].startswith(review.layout.PNG)):
        raise ValueError("PDF self-test failed")
    doc = SimpleNamespace(kind="PDF", pdf=pdf, text="", figures=labels)
    payload = review.rubric.request_body(paper, doc)
    simulated = {"status": "completed", "output": [
        {"type": "message", "content": [{"type": "output_text", "text": "示例"}]}]}
    if (not review.rubric.PROMPT.strip() or not payload["text"]["format"]["strict"]
            or translate.answer_text(simulated) != "示例"
            or ssl.create_default_context().verify_mode != ssl.CERT_REQUIRED):
        raise ValueError("Runtime self-test failed")
    return {"ok": True, "frozen": bool(getattr(sys, "frozen", False)), "pages": len(pages),
            "figures": len(figures), "review": True, "translation": True, "tls": True}


def emit(data):
    sys.stdout.buffer.write(json.dumps(data, ensure_ascii=False).encode("utf-8") + b"\n")


def local_path(value):
    if not isinstance(value, str):
        raise ValueError("Invalid path")
    path = Path(value)
    if not path.is_absolute() or path.drive.startswith("\\") or "\0" in value:
        raise ValueError("Expected a local absolute path")
    return path


def realpaths():
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError("Oversized request")
    paths = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(paths, list) or len(paths) > 32:
        raise ValueError("Invalid path list")
    emit([os.path.realpath(local_path(path)) for path in paths])


def main(argv):
    if len(argv) < 3 or argv[0] != "--root":
        return 2
    root = local_path(argv[1])
    review.KEYFILE = root / "Private" / "openai.dpapi"
    mode, rest = argv[2], argv[3:]
    if mode == "--provider":
        return review.provider_cli(rest)
    if mode == "--review" and rest and rest[1:] in ([], ["--restore"]):
        return review.main(local_path(rest[0]).resolve(strict=True), restore=len(rest) == 2)
    if mode == "--translate" and len(rest) == 1:
        return translate.main(local_path(rest[0]))
    if mode == "--radar-expand" and len(rest) == 1:
        return radar_expand.main(local_path(rest[0]))
    if mode == "--realpaths" and not rest:
        realpaths()
        return 0
    if mode == "--self-test" and not rest:
        emit(self_test())
        return 0
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception:
        # Never print user input, credential bytes or filesystem paths.
        emit({"ok": False, "error": "本机组件无法完成请求，请检查插件和资料目录。"})
        sys.exit(1)
