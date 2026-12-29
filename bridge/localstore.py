"""Directory-scoped Windows leases and atomic replacement of persistent files."""
import contextlib
import ctypes
import errno
import msvcrt
import os
from pathlib import Path
import secrets
import tempfile
import time


@contextlib.contextmanager
def lease(path,timeout=5.0):
    # The directory actually seen by this process decides the lock namespace.
    # Windows releases a byte-range lock even after an unclean process exit.
    with path.open("a+b") as stream:
        end=time.monotonic()+timeout
        stream.seek(0)
        while True:
            try:
                msvcrt.locking(stream.fileno(),msvcrt.LK_NBLCK,1)
                break
            except OSError as exc:
                if exc.errno not in (errno.EACCES,errno.EDEADLK,errno.EAGAIN):raise
                if time.monotonic()>=end:raise TimeoutError("本地资料正在由另一个窗口更新。") from exc
                time.sleep(.08)
        try:
            yield
        finally:
            stream.seek(0)
            msvcrt.locking(stream.fileno(),msvcrt.LK_UNLCK,1)


@contextlib.contextmanager
def _exclusive(path):
    # Some redirected Windows profiles reject all rename/link operations,
    # including moves between siblings. Deny readers access to partial writes.
    kernel=ctypes.WinDLL("kernel32",use_last_error=True)
    create=kernel.CreateFileW
    create.argtypes=(ctypes.c_wchar_p,ctypes.c_uint32,ctypes.c_uint32,ctypes.c_void_p,
                     ctypes.c_uint32,ctypes.c_uint32,ctypes.c_void_p)
    create.restype=ctypes.c_void_p
    handle=create(str(path),0xC0000000,0,None,4,0x80,None) # OPEN_ALWAYS, no truncation
    if handle==ctypes.c_void_p(-1).value:raise ctypes.WinError(ctypes.get_last_error())
    try:
        fd=msvcrt.open_osfhandle(handle,os.O_RDWR|os.O_BINARY)
    except BaseException:
        kernel.CloseHandle.argtypes=(ctypes.c_void_p,)
        kernel.CloseHandle(handle)
        raise
    with os.fdopen(fd,"r+b") as stream:
        yield stream


def _overwrite(stream,payload):
    stream.seek(0)
    if stream.write(payload)!=len(payload):raise IOError("本地写入不完整。")
    stream.truncate()
    stream.flush()
    os.fsync(stream.fileno())
    stream.seek(0)
    if stream.read()!=payload:raise IOError("本地回读校验未通过。")


def _copy_safely(tmp,dest,payload):
    if tmp.read_bytes()!=payload:raise IOError("临时文件内容不完整。")
    with lease(dest.parent/'zotero-publish.lock',timeout=12):
        backup=dest.with_name(dest.name+'.recovery-'+secrets.token_hex(8))
        existed=dest.exists()
        previous=None
        restored=False
        try:
            with _exclusive(dest) as stream:
                previous=stream.read()
                if existed:
                    with backup.open('xb') as save:
                        save.write(previous)
                        save.flush()
                        os.fsync(save.fileno())
                    if backup.read_bytes()!=previous:raise IOError("旧文件备份校验失败。")
                try:
                    _overwrite(stream,payload)
                except BaseException:
                    if existed:
                        _overwrite(stream,previous)
                        restored=True
                    raise
            # Verify the resulting file through the same path used by Zotero.
            if dest.read_bytes()!=payload:
                if existed:
                    with _exclusive(dest) as stream:_overwrite(stream,previous)
                    restored=dest.read_bytes()==previous
                raise IOError("本地文件发布校验失败。")
        except BaseException:
            if restored:
                with contextlib.suppress(OSError):backup.unlink()
            if not existed and previous==b'':
                with contextlib.suppress(OSError):dest.unlink()
            raise
        else:
            if existed:
                with contextlib.suppress(OSError):backup.unlink()


def put(dest,payload):
    """Publish only complete data. Reader handles may briefly prevent rename."""
    out=tempfile.NamedTemporaryFile(dir=dest.parent,prefix=dest.name+".",suffix=".tmp",delete=False)
    tmp=Path(out.name)
    try:
        with out:
            out.write(payload)
            out.flush()
            os.fsync(out.fileno())
        if tmp.stat().st_size!=len(payload):raise IOError("本地文件写入不完整。")
        for attempt in range(14):
            try:
                try:os.replace(tmp,dest)
                except OSError as exc:
                    if exc.errno!=errno.EXDEV and getattr(exc,'winerror',None)!=17:raise
                    _copy_safely(tmp,dest,payload)
                return
            except PermissionError:
                if attempt>=13:raise
                time.sleep(.05)
    finally:
        with contextlib.suppress(OSError):tmp.unlink()
