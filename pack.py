from pathlib import Path
import hashlib, zipfile, json, sys
here=Path(__file__).resolve().parent
release=Path(sys.argv[1]) if len(sys.argv)>1 else here/'test.xpi'
with zipfile.ZipFile(release,'w',compression=zipfile.ZIP_STORED) as z:
    engines={}
    for name in ('YeMai','Shiye'):
        exe=here/'engines'/(name+'.exe')
        engines[name]={'hash':hashlib.sha256(exe.read_bytes()).hexdigest(),'size':exe.stat().st_size}
        z.write(exe,'engines/'+exe.name)
    local=here/'legacy-local'
    parts=[]
    for rel in ('review.py','translate.py','runtime/layout.py','runtime/rubric.py','runtime/pdfreader.py','runtime/review_prompt.txt','runtime/pdfium.dll'):
        f=local/rel
        parts.append({'name':rel,'hash':hashlib.sha256(f.read_bytes()).hexdigest(),'size':f.stat().st_size})
        z.write(f,'engines/review/'+rel,compress_type=zipfile.ZIP_DEFLATED)
    for f in sorted((local/'pdfium-licenses').rglob('*')):
        if not f.is_file() or f.suffix.lower() not in {'.txt','.md','.ijg'}:continue
        z.write(f,'licenses/'+f.relative_to(local).as_posix(),compress_type=zipfile.ZIP_DEFLATED)
    engines['review']={'parts':parts,'hash':hashlib.sha256(json.dumps(parts,sort_keys=True).encode()).hexdigest()}
    z.writestr('bundle.js','var JunFiles = '+json.dumps(engines)+';')
    for f in sorted((here/'xpi').iterdir()):
        if f.suffix in {'.js','.xhtml','.css','.svg','.json'}:
            z.write(f,f.name,compress_type=zipfile.ZIP_DEFLATED)
print(release, release.stat().st_size, hashlib.sha256(release.read_bytes()).hexdigest())
