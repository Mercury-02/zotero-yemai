# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_data_files
from PyInstaller.utils.hooks import collect_dynamic_libs

# Do not publish a writer that can open drafts but cannot read library PDFs.
from importlib.util import find_spec
for name in ('pypdfium2', 'pypdfium2_raw'):
    if find_spec(name) is None:
        raise RuntimeError(f'Missing {name}. Install shiye/requirements.txt before building.')

datas = [('model', 'model'), ('web', 'web'), ('licenses', 'licenses')]
binaries = []
datas += collect_data_files('pypdfium2')
datas += collect_data_files('pypdfium2_raw')
binaries += collect_dynamic_libs('pypdfium2_raw')
binaries += collect_dynamic_libs('onnxruntime')


a = Analysis(
    ['app.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['huggingface_hub', 'matplotlib', 'pytest', 'IPython', 'scipy', 'tkinter', 'pandas', 'torch', 'PIL', 'onnx', 'sympy', 'sphinx'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='Shiye',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=['assets\\shiye.ico'],
)
