"""All fixtures are synthesized. No real credentials or network access."""
import ctypes as c
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parent))
import review
real_request=review.request


def sample():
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


def fixture(schema):
    if schema["type"]=="object":
        return {k:fixture(v) for k,v in schema["properties"].items()}
    if schema["type"]=="array":
        return [fixture(schema["items"])]
    return "Synthetic"


class CaptionTest(unittest.TestCase):
    def test_caption_only(self):
        data=sample()
        rectangle=b"0.3 0.4 0.7 rg 55 215 300 180 re f"
        plain=data.replace(rectangle,b" "*len(rectangle))
        self.assertNotEqual(plain,data)
        paper=SimpleNamespace(title="Sample article for local reading and figure extraction",doi="")
        pages,_=review.pdfreader.inspect(plain,paper)
        self.assertEqual(list(review.pdfreader.extract(plain,pages,{1})),[])


class LocalReview(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.cache=self.root/"cache"
        self.article=self.root/"article"
        self.job={"day":"2026-12-28","mode":"review","paper":{
            "title":"Sample article for local reading and figure extraction","topic":"T01","doi":"10.1000/abc"}}
        self.pdf=sample()
        self.obj=fixture(review.rubric.SCHEMA)
        self.obj["figure_analysis"][0]["figure_name"]="Figure 1"
        self.reply={"model":review.MODEL,"status":"completed","usage":{"input_tokens":1500,"output_tokens":360,
            "input_tokens_details":{"cached_tokens":100}},"output":[{"type":"message","content":[
            {"type":"output_text","text":json.dumps(self.obj)}]}]}
        self.http=self.enterContext(patch.object(review,"request",return_value=self.reply))
        self.enterContext(patch.object(review,"KEYFILE",self.root/"fixture.dpapi"))
        self.enterContext(patch.object(review,"cache_root",return_value=self.cache))
        self.enterContext(patch("http.client.HTTPSConnection.connect",side_effect=AssertionError("offline")))

    def run_it(self,data=None):
        return review.run(self.job,self.pdf if data is None else data,self.cache)

    def test_extract(self):
        out=self.run_it()
        self.assertTrue(out["ok"])
        self.assertEqual(out["micro"],2678)
        self.assertEqual(out["panels"],1)
        self.assertEqual(out["mainFigures"],1)
        self.assertEqual(out["labels"],"Figure 1")
        self.assertEqual(len(out["figures"]),1)
        info=out["figures"][0]
        self.assertEqual(info["page"],1)
        img=(self.cache/out["digest"]/info["file"]).read_bytes()
        self.assertTrue(img.startswith(review.layout.PNG))
        self.assertGreater(min(struct.unpack(">II",img[16:24])),400)
        self.assertIn("reading.pdf#page=1",out["markdown"])
        self.assertTrue(self.run_it()["reused"])
        self.http.assert_called_once()

    def test_rubric(self):
        self.run_it()
        body=self.http.call_args.args[0]
        self.assertEqual(body["text"]["format"]["schema"],review.rubric.SCHEMA)
        self.assertTrue(body["text"]["format"]["strict"])
        self.assertIn(review.rubric.PROMPT,body["instructions"])
        self.assertIn("Figure 1",body["instructions"])
        self.assertEqual(body["max_output_tokens"],20000)
        self.assertFalse(body["store"])
        self.assertEqual(body["input"][0]["content"][1]["type"],"input_file")

    def test_check_free(self):
        self.job["mode"]="check"
        self.http.return_value={"id":"gpt-5.4-mini"}
        out=self.run_it()
        self.assertTrue(out["ok"])
        self.assertEqual(out["micro"],0)
        self.assertFalse(self.cache.exists())
        self.http.assert_called_once_with(None)

    def test_wrong_file(self):
        self.job["paper"]["title"]="A completely different paper about dinosaurs"
        self.assertFalse(self.run_it()["ok"])
        self.http.assert_not_called()

    def test_alias(self):
        self.assertTrue(self.run_it()["ok"])
        self.job["paper"]["doi"]="https://doi.org/10.1000/ABC"
        out=self.run_it(self.pdf+b"\n")
        self.assertFalse(out["ok"])
        self.assertEqual([out[k] for k in ("uncertain","micro","duplicate","retryable")],[False,0,True,False])
        self.http.assert_called_once()

    def test_lock(self):
        path=self.cache/"review.lock"
        source=("import sys,pathlib;sys.path.insert(0,sys.argv[1]);import review\n"
                "try:\n with review.locked(pathlib.Path(sys.argv[2])): sys.exit(4)\nexcept OSError: sys.exit(0)\n")
        with review.locked(path):
            child=subprocess.run([sys.executable,"-I","-S","-B","-c",source,str(Path(__file__).resolve().parent),str(path)])
            self.assertEqual(child.returncode,0)
        with review.locked(path):
            pass

    def test_no_replay(self):
        self.http.side_effect=TimeoutError()
        self.assertTrue(self.run_it()["uncertain"])
        self.assertFalse(self.run_it()["ok"])
        self.http.assert_called_once()

    def test_unknown_usage(self):
        self.reply["usage"]["input_tokens"]=400001
        self.assertTrue(self.run_it()["uncertain"])
        self.assertFalse(self.run_it()["ok"])
        self.http.assert_called_once()

    def test_invalid_response_paid(self):
        self.reply["output"]=[]
        out=self.run_it()
        self.assertFalse(out["ok"])
        self.assertFalse(out["uncertain"])
        self.assertEqual(out["micro"],2678)
        self.assertFalse(self.run_it()["ok"])
        self.http.assert_called_once()

    def test_render_failure(self):
        with patch.object(review.pdfreader,"extract",side_effect=ValueError()):
            out=self.run_it()
        self.assertTrue(out["ok"])
        self.assertIn("warning",out)
        self.assertTrue(self.run_it()["reused"])
        self.http.assert_called_once()

    def test_declined(self):
        self.http.side_effect=[review.Rejected("No request"),self.reply]
        self.assertEqual(self.run_it()["micro"],0)
        self.assertTrue(self.run_it()["ok"])
        self.assertEqual(self.http.call_count,2)

    def test_restore_only(self):
        review.atomic(self.article/"request.json",self.job)
        review.atomic(self.article/"reading.pdf",self.pdf)
        with patch.object(review,"submit") as submit:
            self.assertEqual(review.main(self.article,restore=True),1)
            self.assertFalse((self.article/"result.json").exists())
            submit.assert_not_called()
        obj=self.run_it()
        with patch.object(review,"submit") as submit:
            for job,pdf in ((dict(self.job,day="2026-12-29"),self.pdf),(self.job,self.pdf+b"\n")):
                review.atomic(self.article/"request.json",job)
                review.atomic(self.article/"reading.pdf",pdf)
                self.assertEqual(review.main(self.article,restore=True),1)
                self.assertFalse((self.article/"result.json").exists())
            review.atomic(self.article/"reading.pdf",self.pdf)
            self.assertEqual(review.main(self.article,restore=True),0)
            self.assertEqual(review.load(self.article/"result.json"),obj)
            self.assertTrue((self.article/obj["figures"][0]["file"]).exists())
            submit.assert_not_called()

    def test_retry_policy(self):
        with patch.object(review,"credential",return_value="fixture"), \
             patch.object(review.http.client,"HTTPSConnection") as con:
            self.http.side_effect=real_request
            client=con.return_value
            client.connect.side_effect=TimeoutError()
            self.assertTrue(self.run_it()["retryable"])
            client.connect.side_effect=None
            for status in (400,401,402,403,404,413,422,429):
                client.getresponse.return_value.status=status
                out=self.run_it()
                self.assertEqual(out.get("retryable",False),status==429)
                self.assertFalse(out["uncertain"])
                self.assertEqual(out["micro"],0)
            client.request.side_effect=TimeoutError()
            out=self.run_it()
            self.assertFalse(out.get("retryable",False))
            self.assertTrue(out["uncertain"])
            self.assertEqual(out["micro"],review.RESERVE)

    def test_same_day_and_cross_day(self):
        first=self.run_it()
        for day in ("2026-12-28","2026-12-29"):
            self.job["day"]=day
            again=self.run_it()
            self.assertTrue(again["reused"])
            self.assertEqual(again["jobDay"],day)
            self.assertEqual(again["chargedMicro"],0)
            for k in ("day","micro","usage"):
                self.assertEqual(again[k],first[k])
        self.http.assert_called_once()

    def test_cache_write_error(self):
        review.atomic(self.article/"request.json",self.job)
        review.atomic(self.article/"reading.pdf",self.pdf)
        store=review.atomic
        def broken(path,data):
            if path.name=="response.json":
                raise OSError()
            store(path,data)
        with patch.object(review,"atomic",side_effect=broken):
            self.assertEqual(review.main(self.article),1)
        obj=review.load(self.article/"result.json")
        self.assertFalse(obj["ok"])
        self.assertFalse(obj["uncertain"])
        self.assertEqual(obj["micro"],2678)
        self.assertEqual(obj["usage"]["input_tokens"],1500)
        self.assertFalse(obj.get("retryable"))
        self.assertFalse(self.run_it()["ok"])
        self.http.assert_called_once()

    def test_unknown_usage_and_disk_failure(self):
        self.http.side_effect=TimeoutError()
        store=review.atomic
        def broken(path,data):
            if path.name=="response.json":
                raise OSError()
            store(path,data)
        with patch.object(review,"atomic",side_effect=broken):
            obj=self.run_it()
        self.assertTrue(obj["uncertain"])
        self.assertEqual(obj["micro"],review.RESERVE)
        self.assertFalse(obj.get("retryable",False))
        self.http.assert_called_once()

    def test_pending_unlink_error(self):
        original=Path.unlink
        def broken(path,*args,**kwargs):
            if path.name=="pending.json":
                raise OSError()
            original(path,*args,**kwargs)
        with patch.object(Path,"unlink",broken):
            out=self.run_it()
        self.assertFalse(out["ok"])
        self.assertEqual(out["micro"],2678)
        self.assertFalse(out["uncertain"])
        self.assertEqual(self.run_it()["chargedMicro"],0)
        self.http.assert_called_once()

    def test_archive(self):
        review.atomic(self.article/"request.json",self.job)
        review.atomic(self.article/"reading.pdf",self.pdf)
        review.atomic(self.article/"reading.md","existing draft")
        self.assertEqual(review.main(self.article),0)
        self.assertEqual(review.main(self.article),0)
        self.assertEqual((self.article/"reading.md").read_text(),"existing draft")
        obj=review.load(self.article/"result.json")
        self.assertTrue(obj["reused"])
        self.assertTrue((self.article/obj["figures"][0]["file"]).exists())
        self.assertEqual((self.article/"reading.ai.md").read_text("utf8"),obj["markdown"])
        self.http.assert_called_once()

    def test_isolated_path(self):
        self.assertFalse(any("site-packages" in x.lower() for x in sys.path))
        self.assertEqual(Path(review.pdfreader.__file__).parent.resolve(),Path(review._runtime).resolve())

    def test_bad_input(self):
        self.assertRaises(ValueError,self.run_it,b"Not a PDF")
        self.job["mode"]="other"
        self.assertRaises(ValueError,self.run_it)
        self.http.assert_not_called()

    def test_dpapi_roundtrip(self):
        class Blob(c.Structure):
            _fields_=[("size",c.c_ulong),("ptr",c.c_void_p)]
        fn=c.WinDLL("crypt32.dll",winmode=0x800).CryptProtectData
        fn.argtypes=[c.POINTER(Blob),c.c_void_p,c.c_void_p,c.c_void_p,c.c_void_p,c.c_ulong,c.POINTER(Blob)]
        fn.restype=c.c_int
        free=c.WinDLL("kernel32.dll",winmode=0x800).LocalFree
        free.argtypes=[c.c_void_p]
        free.restype=c.c_void_p
        expected="sk-"+"fixture"*5
        raw=c.create_string_buffer(expected.encode("ascii"))
        src=Blob(len(expected),c.addressof(raw))
        blob=Blob()
        self.assertTrue(fn(c.byref(src),None,None,None,None,1,c.byref(blob)))
        try:
            review.KEYFILE.write_bytes(c.string_at(blob.ptr,blob.size))
        finally:
            free(blob.ptr)
        self.assertEqual(review.credential(),expected)
        self.http.assert_not_called()


if __name__=="__main__":
    unittest.main()
