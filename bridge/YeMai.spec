# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
base = Path(SPECPATH)
from PyInstaller.utils.hooks import collect_all
pd, pb, ph = collect_all("pypdfium2_raw")
pd2,pb2,ph2=collect_all("pypdfium2")
datas=[(str(base / "web"), "web")]
if (base/"notices").is_dir():
    datas.append((str(base / "notices"),"notices"))
a = Analysis([str(base/"vein.py")],pathex=[str(base)],binaries=pb+pb2,datas=datas+pd+pd2,
    hiddenimports=ph+ph2+["cv2","numpy","PIL.PngImagePlugin","PIL.JpegImagePlugin","PIL.WebPImagePlugin"],
    excludes=["tkinter","matplotlib","pandas","scipy","IPython","sklearn","PyQt5","PySide6","PyQt6","pytest",
              "notebook","torch","torchvision","jinja2","cryptography","OpenSSL","yaml","lxml","pydoc","setuptools","pkg_resources","distutils","wx","PIL.ImageQt","PIL.ImageTk","tensorflow","numba","astropy"],
    hookspath=[], hooksconfig={}, runtime_hooks=[],noarchive=False,optimize=1)
# Video encoding is not used. Keep the OpenCV image/feature binding.
a.binaries=[t for t in a.binaries if 'opencv_videoio_ffmpeg' not in t[0].lower()]
pyz = PYZ(a.pure)
exe = EXE(pyz,a.scripts,a.binaries,a.datas,[],name='YeMai',debug=False,bootloader_ignore_signals=False,
          strip=False,upx=False,console=False,disable_windowed_traceback=False,argv_emulation=False,
          icon=str(base/"web"/"vein.ico"),version=str(base/"version.txt"))
