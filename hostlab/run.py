"""Zotero local XPI harness. Everything is under a fresh disposable profile."""
from __future__ import annotations
import psutil,argparse,json,os,re,shutil,subprocess,sys,tempfile,time,zipfile
from pathlib import Path
HERE=Path(__file__).resolve().parent
LAB_ROOT=Path(os.getenv("JUN_TEST_DIRECTORY") or HERE).resolve(strict=True)
if LAB_ROOT.name!='hostlab' or not LAB_ROOT.is_dir():
    raise ValueError('Use a dedicated hostlab directory')
APP=Path(os.environ.get('ZOTERO_EXE') or shutil.which('zotero.exe') or
         (Path(os.environ.get("ProgramFiles", "."))/"Zotero"/"zotero.exe"))

def isolated_env(env):
    """The test driver needs Python. The application under test must not."""
    for key in list(env):
        if key.upper().startswith(("PYTHON","_PYI_","VEIN_")) or key.upper() in ("VIRTUAL_ENV","CONDA_PREFIX","JUN_TEST_DIRECTORY"):
            env.pop(key,None)
    env["PATH"]=str(APP.parent)
    for exe in ("python.exe","pythonw.exe","py.exe"):
        if (APP.parent/exe).exists():
            raise RuntimeError("Host contains a Python launcher")
    return env

def package(path,manifest,code,files):
    with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('manifest.json',json.dumps(manifest,ensure_ascii=False))
        z.writestr('bootstrap.js',code)
        for name,src in files.items(): z.write(Path(src).resolve(),name)

def main():
    p=argparse.ArgumentParser()
    p.add_argument('xpi',type=Path,nargs='?')
    p.add_argument('--module',action='append',default=[])
    p.add_argument('--script',type=Path)
    p.add_argument('--entry',default='test')
    p.add_argument('--timeout',type=int,default=40)
    p.add_argument('--preplaced',action='store_true')
    p.add_argument('--default-sideload',action='store_true')
    p.add_argument('--existing-profile',choices=['copy','staged','manager','native'],help='Seed a clean, empty lab and then retest with default sideload settings')
    p.add_argument('--prepare-only',action='store_true',help=argparse.SUPPRESS)
    p.add_argument('--online',action='store_true')
    p.add_argument('--data',default='{}')
    opts=p.parse_args()
    if opts.existing_profile and ((not opts.xpi and opts.existing_profile!='native') or opts.default_sideload or opts.preplaced):
        p.error('--existing-profile takes a test XPI, without --preplaced/--default-sideload')
    base=Path(tempfile.mkdtemp(prefix='lab-',dir=LAB_ROOT))
    print("Lab",base,flush=True)
    profile=base/'profile'
    data=base/'data'
    addondir=profile/'extensions'
    for d in (profile,data,addondir,base/'tmp',base/'home',base/'local',base/'roaming'):
        d.mkdir(parents=True,exist_ok=True)
    prefs={
        "extensions.zotero.useDataDir":True,
        "extensions.zotero.dataDir":str(data),
        "extensions.zotero.httpServer.enabled":False,
        "extensions.zotero.httpServer.port":24989,
        "extensions.zotero.integration.port":50719,
        "extensions.zotero.firstRun2":False,
        "extensions.zotero.firstRunGuidance":False,
        "extensions.zotero.sync.autoSync":False,
        "extensions.zotero.sync.storage.enabled":False,
        "extensions.zotero.sync.storage.groups.enabled":False,
        "extensions.zotero.sync.fulltext.enabled":False,
        "extensions.zotero.sync.reminder.setUp.enabled":False,
        "extensions.zotero.automaticScraperUpdates":False,
        "extensions.zoteroWinWordIntegration.skipInstallation":True,
        "extensions.zoteroOpenOfficeIntegration.skipInstallation":True,
        "extensions.zoteroMacWordIntegration.skipInstallation":True,
        "extensions.update.enabled":False,
        "extensions.update.autoUpdateDefault":False,
        "extensions.logging.enabled":True, "devtools.console.stdout.content":True, "devtools.console.stdout.chrome":True,
        "browser.shell.checkDefaultBrowser":False,
        "intl.locale.requested":'zh-CN',
        "app.update.enabled":False,
        "app.update.auto":False,
        "toolkit.telemetry.enabled":False,
        "browser.dom.window.dump.enabled":True,
        "network.proxy.type":0 if opts.online else 1,
        "network.proxy.http":"127.0.0.1","network.proxy.http_port":1,
        "network.proxy.ssl":"127.0.0.1","network.proxy.ssl_port":1,
        "network.proxy.no_proxies_on":"localhost, 127.0.0.1",
    }
    # Development profile is dedicated to the local runner only.
    if not opts.default_sideload:prefs['extensions.autoDisableScopes']=0
    (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k,v in prefs.items()),encoding='utf8')
    runner_id='runner@lab.local'
    runner_manifest={'manifest_version':2,'name':'Local Zotero Smoke Runner','author':'Local Developer','description':'Run Zotero smoke checks','version':'1.0.0','applications':{'zotero':{'id':runner_id,'update_url':'https://updates.invalid/test.json','strict_min_version':'7.0','strict_max_version':'10.0.*'}}}
    payload={'profile':str(profile),'data':str(data),'preplaced':opts.preplaced,'entry':opts.entry,'script':bool(opts.script),'args':json.loads(opts.data)}
    if opts.xpi:
        with zipfile.ZipFile(opts.xpi) as z:
            manifest=json.loads(z.read('manifest.json').decode('utf-8-sig'))
        aid=manifest['applications']['zotero']['id']
        if not re.fullmatch(r'[-.a-zA-Z0-9_@]+',aid):raise ValueError("Invalid test ID")
        dest=(addondir if opts.preplaced else base)/(aid+'.xpi')
        shutil.copyfile(opts.xpi,dest)
        payload['pluginID']=aid
        payload['plugin']=str(dest)
    files={f'module{n}.js':src for n,src in enumerate(opts.module)}
    payload['modules']=list(files)
    if opts.script:files['hooks.js']=opts.script
    code=(HERE/'runner.js').read_text('utf8').replace('__OPTIONS__',json.dumps(payload))
    package(addondir/(runner_id+'.xpi'),runner_manifest,code,files)
    env=dict(os.environ,MOZ_HEADLESS='1',MOZ_NO_REMOTE='1',MOZ_CRASHREPORTER_DISABLE='1',
             LOCALAPPDATA=str(base/'local'),APPDATA=str(base/'roaming'),
             TEMP=str(base/'tmp'),TMP=str(base/'tmp'))
    isolated_env(env)
    cmd=[str(APP),'-wait-for-browser','-no-remote','-new-instance','-profile',str(profile),'-datadir',str(data),'-ZoteroDebugText','-ZoteroSkipBundledFiles']
    log=base/'app.log'
    startupinfo=subprocess.STARTUPINFO()
    startupinfo.dwFlags|=subprocess.STARTF_USESHOWWINDOW
    startupinfo.wShowWindow=subprocess.SW_HIDE
    if opts.existing_profile:
        payload['seed']=True
        payload['preplaced']=opts.existing_profile in ('copy','staged')
        code=(HERE/'runner.js').read_text('utf8').replace('__OPTIONS__',json.dumps(payload))
        package(addondir/(runner_id+'.xpi'),runner_manifest,code,files)
        with (base/'seed.log').open('wb') as stream:
            subprocess.run(cmd,cwd=base,env=env,stdout=stream,stderr=stream,creationflags=subprocess.CREATE_NO_WINDOW,startupinfo=startupinfo,timeout=opts.timeout)
        seedfile=profile/'result.json'
        seed=json.loads(seedfile.read_text('utf8'))
        print('Seed with default settings',seed['stage'],seed['autoDisableScopes'],flush=True)
        assert seed['stage']=='seeded' and seed['autoDisableScopes']>0
        seedfile.rename(profile/'seed.json')
        del prefs['extensions.autoDisableScopes']
        (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k,v in prefs.items()),encoding='utf8')
        if payload['preplaced']:
            location=(addondir/'staged' if opts.existing_profile=='staged' else addondir)
            location.mkdir(exist_ok=True)
            shutil.copyfile(opts.xpi,location/(aid+'.xpi'))
    if opts.prepare_only:return 0
    with log.open('wb') as stream:
        child=subprocess.Popen(cmd,cwd=base,env=env,stdout=stream,stderr=stream,creationflags=subprocess.CREATE_NO_WINDOW,startupinfo=startupinfo)
        deadline=time.monotonic()+opts.timeout
        resultfile=profile/'result.json'
        report={}
        while time.monotonic()<deadline:
            if resultfile.exists():
                try:report=json.loads(resultfile.read_text('utf8'))
                except (OSError,ValueError):pass
            if report.get('stage') in ('success','error'):
                try:child.wait(timeout=6)
                except subprocess.TimeoutExpired:pass
                break
            time.sleep(.25)
        if report.get('stage') not in ('success','error'):
            for proc in psutil.process_iter(['pid','name']):
                if proc.info['name'].lower()!='zotero.exe':continue
                try:argv=proc.cmdline()
                except psutil.Error:continue
                if str(profile) in argv and str(data) in argv:
                    print('Stopping lab only',proc.pid)
                    proc.terminate()
        if child.poll() is None:
            print('Stopping test process only',child.pid,flush=True)
            child.terminate()
            child.wait(timeout=12)
        if resultfile.exists():report=json.loads(resultfile.read_text('utf8'))
        print('Exit',child.returncode,'Files',len(list(profile.iterdir())),len(list(data.iterdir())))
        print(json.dumps(report,ensure_ascii=False,indent=2))
    if report.get('stage')!='success':
        out=log.read_bytes().decode('utf8','replace').splitlines()
        print('\n'.join(x[:400] for x in out if any(w in x.lower() for w in ['error','runner@lab','test','addon','exception']))[-3200:])
        return 1
if __name__=='__main__':raise SystemExit(main())
