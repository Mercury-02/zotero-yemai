"""Offline tests for review.py. Run python -I -S -B test_providers.py.

Only generated PDF data, temporary DPAPI keys and mocked service responses.
The CLI subprocess is restricted to its throwaway hostlab profile.
"""
import io
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from test_local import fixture, sample
import review


def config(vendor="deepseek",model="sample-model",base=""):
    return dict(vendor=vendor,model=model,base=base,input=750,output=4500,reserve=390000)


class Reply(io.BytesIO):
    def __init__(self,value,status=200):
        super().__init__(json.dumps(value,ensure_ascii=False).encode())
        self.status=status

    def getheader(self,name,default):
        return "application/json; charset=utf-8" if name=="Content-Type" else default


class Providers(unittest.TestCase):
    def setUp(self):
        self.temp=self.enterContext(tempfile.TemporaryDirectory(dir=HERE.parents[1]))
        self.root=Path(self.temp)
        self.cache=self.root/"cache"
        self.enterContext(patch.object(review,"KEYFILE",self.root/"private"/"openai.dpapi"))
        self.enterContext(patch.object(review,"cache_root",return_value=self.cache))
        self.enterContext(patch.object(socket,"getaddrinfo",side_effect=AssertionError("offline only")))
        self.http=self.enterContext(patch("http.client.HTTPSConnection"))
        self.conn=self.http.return_value
        self.pdf=sample()
        self.doc=fixture(review.rubric.SCHEMA)
        self.doc["figure_analysis"][0]["figure_name"]="Figure 1"
        self.job=dict(day="2026-12-30",mode="review",paper={
            "title":"Sample article for local reading and figure extraction",
            "doi":"10.1234/test","topic":"custom","topicName":"临时研究主题"})
        self.key="sk-"+"local-synthetic-key-123456"
        self.profile=config()

    def act(self,op,p,**extra):
        result=review.provider_action(dict(op=op,profile=p,**extra))
        for key in (self.key,extra.get("key")):
            if key:self.assertNotIn(key,json.dumps(result))
        return result

    def save(self,p,key=None):
        result=self.act("save",p,key=key or self.key)
        self.assertEqual(result,dict(ok=True,configured=True,legacy=False))

    def ai(self,p=None,**kwargs):
        return review.run(dict(self.job,profile=p,**kwargs),self.pdf,self.cache)

    def answer(self):
        return {"model":"mock-snapshot-2026","usage":{"prompt_tokens":1500,"completion_tokens":360,
                "prompt_tokens_details":{"cached_tokens":600}},
                "choices":[{"finish_reason":"stop","message":{"content":json.dumps(self.doc)}}]}

    def responses(self):
        return dict(model=review.MODEL,status="completed",usage={"input_tokens":1500,"output_tokens":360,
                    "input_tokens_details":{"cached_tokens":100}},
                    output=[dict(type="message",content=[dict(type="output_text",text=json.dumps(self.doc))])])

    def legacy(self):
        # Use the old raw DPAPI format in a temporary folder, never a real key.
        review.KEYFILE.parent.mkdir(parents=True,exist_ok=True)
        review.KEYFILE.write_bytes(review.dpapi(self.key.encode(),b"",True))

    def test_original_key_is_read_only_and_never_sent_to_another_service(self):
        self.legacy()
        original=review.KEYFILE.read_bytes()
        for op in ("save","clear"):
            self.assertFalse(self.act(op,None)["ok"])
        self.assertTrue(self.act("status",None)["legacy"])
        ai=config("openai")
        self.assertTrue(self.act("status",ai)["legacy"])
        for p in (config(),config("qwen"),config("custom",base=review.ENDPOINTS["openai"])):
            self.assertFalse(self.act("status",p)["configured"])
            self.assertFalse(self.act("verify",p)["ok"])
        self.http.assert_not_called()
        self.save(ai,"another-synthetic-secret")
        self.assertFalse(self.act("status",ai)["legacy"])
        self.conn.getresponse.return_value=Reply({"id":"gpt-5.4-mini"})
        self.assertTrue(self.act("verify",None)["ok"])
        self.assertEqual(self.conn.request.call_args.kwargs["headers"]["Authorization"],"Bearer "+self.key)
        self.assertTrue(self.act("clear",ai)["legacy"])
        self.assertEqual(review.KEYFILE.read_bytes(),original)

    def test_url_vendor_and_model_isolation(self):
        a=config("custom",base="https://Example.com:443/api")
        b=config("custom",base="https://example.com/v1")
        c=dict(a,base="https://example.com/api",model="other-model")
        self.save(a)
        self.assertTrue(self.act("status",c)["configured"])
        self.assertFalse(self.act("status",b)["configured"])
        self.assertFalse(self.act("status",config())["configured"])
        old=review.key_path(review.profile(a)).read_bytes()
        self.assertNotIn(self.key.encode(),old)
        review.key_path(b).write_bytes(old)  # A copied blob must not work under a new endpoint.
        self.assertFalse(self.act("status",b)["ok"])
        self.assertTrue(self.act("clear",b)["ok"])
        self.assertTrue(self.act("status",a)["configured"])
        self.assertFalse(self.act("clear",a)["configured"])
        self.http.assert_not_called()

    def test_validation(self):
        p=self.profile
        for invalid in [
                dict(p,vendor="unknown"),dict(p,base="https://example.com"),
                dict(p,input=True),dict(p,reserve=0),dict(p,output=0),
                dict(p,input=1_000_001),dict(p,reserve=420000001),
                dict(p,model="bad model"),dict(p,model="x"*151),dict(p,model=self.key),
                dict(p,model="user/sk-123"),dict(p,model=""),dict(p,key=self.key),{}]:
            self.assertFalse(self.act("save",invalid,key=self.key)["ok"])
        for base in ["https://localhost/v1","https://127.0.0.1","http://example.com/v1",
                     "https://[::1]/api","https://example.com/#data","https://host.local/api",
                     "https://example.com?key=TEST","https://host.example/v1/","https://a:b@example.com/v1",
                     "https://host.example:99999","https://example.com/../api","https://example.com/%2f",
                     "https://host.example/sk-012345678","https://host.example/\nheader"]:
            self.assertFalse(self.act("save",config("custom",base=base),key=self.key)["ok"],base)
        self.assertFalse(self.act("save",p,key="injected\nheader")["ok"])
        self.assertEqual(review.profile(dict(p,input=1_000_000,output=1_000_000,reserve=420000000))["reserve"],420000000)
        self.assertFalse(self.act("save",p,key=p["model"])["ok"])
        self.http.assert_not_called()

    def test_dns_public_only_no_reresolution(self):
        resolved=lambda x:(socket.AF_INET,socket.SOCK_STREAM,6,"",(x,443))
        with patch.object(socket,"socket") as sock,patch.object(socket,"getaddrinfo") as lookup:
            lookup.return_value=[resolved("8.8.8.8"),resolved("192.168.1.1")]
            with self.assertRaises(review.Rejected):
                review.public_socket(("example.com",443),10)
            sock.assert_not_called()
            lookup.return_value=[resolved("8.8.8.8")]
            review.public_socket(("example.com",443),10)
            sock.return_value.connect.assert_called_once_with(("8.8.8.8",443))

    def test_cli_lab_isolation(self):
        lab=self.root/"hostlab"/"lab-provider-test"/"profile"
        lab.mkdir(parents=True)
        def cli(op,p,folder=lab,**extra):
            req=json.dumps(dict(op=op,profile=p,**extra)).encode()
            res=subprocess.run([sys.executable,"-I","-S","-B",str(HERE/"review.py"),
                                "--provider","--lab-dir",str(folder)],input=req,capture_output=True,timeout=15)
            self.assertEqual(res.returncode,0)
            self.assertNotIn(self.key.encode(),res.stdout+res.stderr)
            return json.loads(res.stdout)
        self.assertFalse(cli("save",config(),folder=self.root,key=self.key)["ok"])
        self.assertFalse(cli("status",None)["configured"])
        self.assertTrue(cli("save",config(),key=self.key)["ok"])
        self.assertTrue(cli("status",config())["configured"])
        self.assertIn("隔离测试",cli("verify",config())["error"])
        self.assertFalse(cli("clear",config())["configured"])
        self.assertFalse(cli("status",config())["configured"])

    def test_verify_never_uploads_or_persists(self):
        for vendor,base in (("openai",""),("deepseek",""),("qwen",""),("custom","https://host.example/api")):
            p=config(vendor,base=base)
            data={"id":p["model"]} if vendor=="openai" else {"data":[{"id":p["model"]}]}
            self.conn.getresponse.return_value=Reply(data)
            self.assertTrue(self.act("verify",p,key=self.key)["ok"])
            method,path=self.conn.request.call_args.args
            self.assertEqual(method,"GET")
            self.assertIsNone(self.conn.request.call_args.kwargs["body"])
            self.assertTrue(path.endswith("/models/sample-model" if vendor=="openai" else "/models"))
            self.assertFalse(self.act("status",p)["configured"])
        self.conn.getresponse.return_value=Reply({"data":[]})
        self.assertFalse(self.act("verify",p,key=self.key)["ok"])
        self.conn.getresponse.return_value=Reply({"data":[{"id":p["model"]}]},302)
        n=self.conn.request.call_count
        self.assertFalse(self.act("verify",p,key=self.key)["ok"])
        self.assertEqual(self.conn.request.call_count,n+1)

    def test_responses_new_model_and_original_pricing(self):
        self.legacy()
        self.conn.getresponse.return_value=Reply(self.responses())
        self.assertEqual(self.ai()["micro"],2678)
        p=config("openai",model="different-model")
        self.conn.getresponse.return_value=Reply(self.responses())
        out=self.ai(p)
        self.assertTrue(out["ok"])
        self.assertEqual((out["model"],out["actualModel"],out["micro"]),(p["model"],review.MODEL,2745))
        self.assertEqual(self.conn.request.call_args.args,("POST","/v1/responses"))
        body=json.loads(self.conn.request.call_args.kwargs["body"])
        self.assertTrue(body["stream"])
        self.assertEqual(body["model"],p["model"])
        self.assertEqual(body["input"][0]["content"][-1]["type"],"input_file")
        self.assertEqual(self.ai()["chargedMicro"],0)
        self.assertEqual(self.ai(p)["chargedMicro"],0)
        self.assertEqual(self.conn.request.call_count,2)

    def test_text_only_figure_and_receipt(self):
        for vendor,base,path in (("deepseek","","/v1/chat/completions"),("qwen","","/compatible-mode/v1/chat/completions"),
                         ("custom","https://example.com/compatible/v2","/compatible/v2/chat/completions")):
            p=config(vendor,base=base)
            self.save(p)
            self.conn.getresponse.return_value=Reply(self.answer())
            out=self.ai(p)
            self.assertTrue(out["ok"],out.get("error"))
            self.assertEqual(out["micro"],2745)
            self.assertEqual(out["usage"]["input_tokens_details"]["cached_tokens"],0)
            self.assertEqual(out["mainFigures"],1)
            self.assertEqual(out["figures"][0]["page"],1)
            self.assertIn("未读取图像",out["markdown"])
            self.assertIn("临时研究主题",out["markdown"])
            self.assertIn("reading.pdf#page=1",out["markdown"])
            self.assertEqual(self.conn.request.call_args.args,("POST",path))
            body=self.conn.request.call_args.kwargs["body"].decode()
            self.assertNotIn("base64",body)
            self.assertNotIn("input_file",body)
            self.assertNotIn(self.key,body)
            self.assertIn("Figure 1. Synthetic panel",body)
            self.assertIn("没有页面图像",body)
            self.assertEqual(json.loads(body)["response_format"],{"type":"json_object"})
            self.assertEqual(review.restore_cached(dict(self.job,profile=p),self.pdf,self.cache),out)
            self.assertEqual(self.ai(p)["chargedMicro"],0)
        self.assertEqual(self.conn.request.call_count,3)
        with self.assertRaises(FileNotFoundError):
            review.restore_cached(dict(self.job,profile=dict(p,model="other")),self.pdf,self.cache)
        folder=self.root/"article"
        review.atomic(folder/"request.json",dict(self.job,profile=p))
        review.atomic(folder/"reading.pdf",self.pdf)
        self.assertEqual(review.main(folder,restore=True),0)
        self.assertTrue((folder/out["figures"][0]["file"]).is_file())
        self.assertTrue((folder/"reading.ai.md").is_file())

    def test_missing_usage_and_cross_profile_pending(self):
        self.save(self.profile)
        bad=self.answer()
        del bad["usage"]
        self.conn.getresponse.return_value=Reply(bad)
        out=self.ai(self.profile)
        self.assertTrue(out["uncertain"])
        self.assertEqual(out["micro"],self.profile["reserve"])
        for p in (None,config("openai"),self.profile,config("qwen")):
            self.assertTrue(self.ai(p)["uncertain"])
        self.assertEqual(self.conn.request.call_count,1)

    def test_paid_malformed_output_is_not_retried(self):
        p=self.profile
        self.save(p)
        for i,invalid in enumerate(("schema","figure","duplicate","truncated")):
            reply=self.answer()
            obj=json.loads(reply["choices"][0]["message"]["content"])
            if invalid=="schema":del obj["peer_review"]
            if invalid=="figure":obj["figure_analysis"][0]["figure_name"]="Figure 6"
            if invalid=="duplicate":obj["figure_analysis"]*=2
            if invalid=="truncated":reply["choices"][0]["finish_reason"]="length"
            reply["choices"][0]["message"]["content"]=json.dumps(obj)
            self.conn.getresponse.return_value=Reply(reply)
            profile=dict(p,model="fake-"+str(i))
            out=self.ai(profile)
            self.assertFalse(out["ok"])
            self.assertFalse(out["uncertain"])
            self.assertEqual(out["micro"],2745)
            self.assertEqual(self.ai(profile)["chargedMicro"],0)
        self.assertEqual(self.conn.request.call_count,4)

    def test_echoed_key_not_archived(self):
        self.save(self.profile)
        self.doc["findings"]=self.key
        self.conn.getresponse.return_value=Reply(self.answer())
        out=self.ai(self.profile)
        self.assertFalse(out["ok"])
        self.assertEqual(out["micro"],2745)
        for path in self.cache.rglob("*.json"):
            self.assertNotIn(self.key.encode(),path.read_bytes())

    def test_old_pending_and_limits(self):
        self.save(self.profile)
        digest=review.package(self.job,self.pdf)["digest"]
        review.atomic(self.cache/digest/"pending.json",{"digest":digest})
        self.assertTrue(self.ai(self.profile)["uncertain"])
        self.http.assert_not_called()
        for a,b in [(400001,1),(10,20001),(0,2),(True,100),(100,-1)]:
            with self.assertRaises(ValueError):
                review.profile_charge({"usage":{"prompt_tokens":a,"completion_tokens":b}},self.profile)
        self.assertEqual(review.profile_charge({"usage":{"prompt_tokens":1,"completion_tokens":1}},
                                               self.profile)["micro"],6)
        with self.assertRaises(review.Rejected):
            review.provider_request(self.profile,{"messages":["字"*130000]})
        self.http.assert_not_called()

    def test_check_reject_and_unconfirmed_retry(self):
        p=dict(self.profile,input=2500,output=7500,reserve=1150000)
        self.save(p)
        self.conn.getresponse.return_value=Reply({"data":[{"id":p["model"]}]})
        self.assertTrue(self.ai(p,mode="check")["ok"])
        self.assertIsNone(self.conn.request.call_args.kwargs["body"])
        self.conn.getresponse.return_value=Reply({"error":{"message":self.key}},429)
        declined=self.ai(p)
        self.assertTrue(declined["retryable"])
        self.assertEqual(declined["micro"],0)
        self.assertNotIn(self.key,str(declined))
        self.conn.getresponse.return_value=Reply({},307)
        pending=self.ai(p)
        self.assertTrue(pending["uncertain"])
        self.assertEqual(pending["micro"],1150000)
        self.assertTrue(self.ai(p)["reused"])
        self.assertEqual(self.conn.request.call_count,3)


if __name__=="__main__":
    unittest.main()
