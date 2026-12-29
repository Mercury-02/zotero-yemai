"""Windows. Exercise the packaged Leaf homepage and its offline fallback.

python hostlab/native-start.py JunResearch.xpi --boots 2
Uses the normal offline hostlab/run.py harness and new local test data only.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import sys
import time
from zipfile import ZipFile
import zlib

import psutil
import run

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / 'tests' / 'native-start.js'
ADDON = 'jun-research@local.zotero'


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def png():
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))
    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>2I5B', 24, 16, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress((b'\x00' + b'\x20\x66\x43' * 24) * 16))
            + chunk(b'IEND', b''))


def prepare(cfg):
    result = subprocess.run([sys.executable, '-X', 'utf8', str(HERE / 'run.py'),
                             '--prepare-only', '--script', str(SCRIPT), '--data', json.dumps(cfg)],
                            capture_output=True, text=True, encoding='utf8', check=True)
    base = Path(result.stdout.splitlines()[0].removeprefix('Lab ')).resolve(strict=True)
    assert base.parent == run.LAB_ROOT and base.name.startswith('lab-')
    print('Lab', base, flush=True)
    return base


def fixture(base, scenario):
    leaf = base / 'local' / 'YeMai'
    leaf.mkdir()
    # The real web engine rebuilds its library from disk on every launch.
    # Neither an index-only fixture nor the user's default roots are suitable.
    source = base / 'sample-papers'
    source.mkdir()
    (leaf / 'library.json').write_text(json.dumps(
        dict(roots=[str(source), ''], rev=4, boards=[], history=[], marks={}, stars=[])), 'utf8')
    papers = []
    if scenario == 'image':
        image = source / 'test-figure.png'
        image.write_bytes(png())
        md = source / 'atlas.md'
        md.write_text(
            '# Synthetic Atlas\n\n**原标题** Synthetic Atlas\n\n**作者** Lab\n\n'
            '**兴趣主题** T01 Synthetic\n\n## 核心发现\n\nSynthetic diagram\n\n'
            '## Figure 1 MarkerPlotToken\n\n![Figure 1](test-figure.png)\n\n'
            'Synthetic figure, PDF 第 1 页\n', 'utf8')
        uid = hashlib.blake2b(b'synthetic atlas', digest_size=8).hexdigest()
        figure = dict(id=uid+'-1', label='Figure 1', page=1, caption='MarkerPlotToken',
                      image=str(image), text='Synthetic figure', panels=[], fullPage=False)
        papers.append(dict(id=uid, title='Synthetic Atlas', en='Synthetic Atlas',
                           authors='Lab', summary='Synthetic diagram', date='', journal='',
                           topic='T01', topicName='Synthetic', topics=['T01'], preprint=False,
                           relevance='', doi='', url='', pdf='', md=str(md), figures=[figure]))
    if scenario != 'noindex':
        index = dict(schema=1, papers=papers, warnings=[])
        (leaf / 'zotero-index-v1.json').write_text(json.dumps(index), 'utf8')
    return leaf


def place_addon(base, src, broken):
    out = base / (ADDON + '.xpi')
    assert not out.exists()
    if not broken:
        shutil.copyfile(src, out)
        assert digest(src) == digest(out)
        return
    # Keep the original engine checksums but remove every executable payload.
    # Attempted extraction always fails validation before a process could run.
    with ZipFile(src) as z, ZipFile(out, 'x') as w:
        modified = 0
        for name in z.namelist():
            if name.startswith('engines/'):
                w.writestr(name, b'')
                modified += 1
            else:
                w.writestr(name, z.read(name))
        assert modified >= 2 or not any(n.endswith('.exe') for n in z.namelist())


def launch(base, phase, cfg):
    profile = base / 'profile'
    data = base / 'data'
    result = profile / 'result.json'
    assert not result.exists()
    stream = base / f'{phase}.log'
    cmd = [str(run.APP), '-wait-for-browser', '-no-remote', '-new-instance',
           '-profile', str(profile), '-datadir', str(data), '-ZoteroDebugText', '-ZoteroSkipBundledFiles']
    env = dict(os.environ, MOZ_HEADLESS='1', MOZ_NO_REMOTE='1', MOZ_CRASHREPORTER_DISABLE='1',
               LOCALAPPDATA=str(base/'local'), APPDATA=str(base/'roaming'),
               TEMP=str(base/'tmp'), TMP=str(base/'tmp'),
               VEIN_DATA_DIR=str(base/'local'/'YeMai'), VEIN_DAILY_DIR=str(base/'Papers'))
    run.isolated_env(env)
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = subprocess.SW_HIDE
    processes = set()
    t0 = time.monotonic()
    with stream.open('xb') as logfile:
        with subprocess.Popen(cmd, cwd=base, env=env, stdout=logfile, stderr=logfile,
                              creationflags=subprocess.CREATE_NO_WINDOW, startupinfo=si) as p:
            while p.poll() is None:
                if time.monotonic() - t0 > 100:
                    p.terminate()  # Only the child process started for this isolated profile.
                    raise TimeoutError(phase)
                try:
                    for child in psutil.Process(p.pid).children(recursive=True):
                        name = child.name().lower()
                        if name in {'yemai.exe', 'shiye.exe'}:
                            processes.add(name)
                except psutil.Error:
                    pass
                time.sleep(.045)
    info = json.loads(result.read_text('utf8'))
    result.rename(profile / f'{phase}.json')
    assert Path(info['profile']) == profile and Path(info['dataDir']) == data
    exes = sorted((base/'local'/'JunResearch').rglob('*.exe'))
    summary = dict(phase=phase, elapsed=round(time.monotonic()-t0, 3), version=info.get('version'),
                   stage=info['stage'], exit=p.returncode, result=info.get('returned'),
                   errors=info.get('errors', []), checks=info.get('tests', []),
                   homeAfterUI=info.get('homeAfterUI'), helpers=sorted(processes),
                   leafRemote=info.get('leafRemote', False), figureCount=info.get('figureCount'),
                   extracted=[f.name for f in exes], recoveryMessage=info.get('recoveryMessage'),
                   handledEngineError=info.get('handledEngineError', False))
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    if p.returncode or info['stage'] != 'success':
        raise AssertionError(str(info.get('error', 'exit failure'))+' '+str(info.get('stack',''))[:300])
    assert not summary['errors']
    assert processes <= {'yemai.exe'}, 'Unexpected standalone helper'
    if cfg['scenario'] == 'noindex':
        assert not processes, 'A deliberately disabled helper should never run'
        assert all(f.stat().st_size == 0 for f in exes)
    if phase == 'seed':
        assert info['returned']['seed']
    else:
        assert info['returned']['auto'] and info['returned']['case'] == cfg['scenario']
        assert info['returned']['version'] == cfg['version']
        assert {'tab daily', 'intake progress', 'native report list'} <= set(summary['checks'])
        if cfg['scenario'] == 'noindex':
            assert summary['recoveryMessage'] and not summary['leafRemote']
        else:
            assert summary['leafRemote'] and 'yemai.exe' in processes
            assert any(f.name.lower().endswith('yemai.exe') and f.stat().st_size for f in exes)
            index = json.loads((base / 'local' / 'YeMai' / 'zotero-index-v1.json').read_text('utf8'))
            assert index['schema'] == 1
            figures = [f for p in index['papers'] for f in p['figures']]
            assert summary['figureCount'] == len(figures) == int(cfg['scenario'] == 'image')
            if figures:
                assert figures[0]['caption'] == 'MarkerPlotToken'
                assert Path(figures[0]['image']) == base / 'sample-papers' / 'test-figure.png'
    return summary


def exercise(src, cfg, boots):
    base = prepare(cfg)
    leaf = fixture(base, cfg['scenario'])
    place_addon(base, src, cfg['scenario']=='noindex')
    launch(base, 'seed', cfg)
    if cfg['scenario'] == 'rebuild':
        (leaf / 'zotero-index-v1.json').rename(leaf / 'test-only-seed-index.json')
    marker = leaf / 'session.json'
    checks = []
    with socket.socket() as sock:
        # Reserve a port without listening. A stale session can never reach a real service.
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(('127.0.0.1', 0))
        stale = json.dumps(dict(port=sock.getsockname()[1], prefix='/only-for-native-bootstrap-test/'))
        for i in range(boots):
            if i == 1:
                marker.write_text(stale, 'utf8')
            checks.append(launch(base, f'boot-{i+1}', cfg))
            if marker.exists():
                assert i >= 1 and marker.read_text('utf8') == stale, 'Standalone marker was changed'
    report = dict(**cfg, sourceSHA256=digest(src), tests=checks)
    (base/'summary.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), 'utf8')
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('xpi', type=Path)
    p.add_argument('--boots', type=int, default=2)
    p.add_argument('--case', choices=['image', 'empty', 'noindex', 'rebuild'], action='append',
                   help='Rebuild removes the index. Noindex also disables the packaged engines.')
    p.add_argument('--reader', action='store_true', help='Seed a previously selected PDF tab in every case')
    p.add_argument('--summary', type=Path, help='New summary JSON inside hostlab; existing files are never overwritten')
    args = p.parse_args()
    assert 2 <= args.boots <= 10
    src = args.xpi.resolve(strict=True)
    with ZipFile(src) as z:
        manifest = json.loads(z.read('manifest.json'))
        assert manifest['applications']['zotero']['id'] == ADDON
    summary = []
    for scenario in args.case or ['image','empty','noindex']:
        cfg = dict(scenario=scenario, version=manifest['version'], reader=args.reader or scenario=='image')
        summary.append(exercise(src, cfg, args.boots))
    if args.summary:
        dest = (HERE / args.summary).resolve()
        assert dest.parent == HERE and dest.suffix == '.json'
        with dest.open('x', encoding='utf8') as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)
    print('PASS', len(summary)*args.boots, 'isolated homepage and fallback launches', flush=True)


if __name__ == '__main__':
    main()
