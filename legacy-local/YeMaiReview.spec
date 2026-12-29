# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path

base = Path(SPECPATH)
runtime = base / "runtime"
# The runtime modules are top-level modules in the frozen archive. The
# prompt and PDFium sit beside them so Path(__file__).with_name(...) works.
# Preserve DLL bytes exactly for the SHA-256 check before each use.
a = Analysis(
    [str(base / "portable.py")],
    pathex=[str(base), str(runtime)],
    binaries=[],
    datas=[(str(runtime / name), ".") for name in ("pdfium.dll", "review_prompt.txt")],
    hiddenimports=["_ssl", "_hashlib", "encodings.idna", "encodings.utf_8_sig"],
    excludes=["tkinter", "numpy", "PIL", "torch", "pytest", "scipy", "matplotlib",
              "setuptools", "IPython", "onnxruntime", "pypdfium2", "pypdfium2_raw"],
    hookspath=[], hooksconfig={}, runtime_hooks=[], noarchive=False, optimize=0,
)
pyz = PYZ(a.pure)
# Console mode supplies binary stdin/stdout pipes to the hidden Gecko
# subprocess. Never pass API credentials as command-line arguments.
exe = EXE(
    pyz, a.scripts, a.binaries, a.datas, [], name="YeMaiReview", debug=False,
    strip=False, upx=False, console=True, bootloader_ignore_signals=False,
)
