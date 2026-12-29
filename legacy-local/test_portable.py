"""Offline portability checks. YEMAI_REVIEW_EXE can select a packed executable."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import portable
import review
import translate


def model(vendor="openai", base=""):
    return dict(vendor=vendor, base=base, model="test", input=1, output=1, reserve=420)


def secret():
    return "sk-" + uuid4().hex


class Portable(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(temp).resolve() / "叶脉 offline"
        self.root.mkdir()
        private = self.root / "Private"
        self.enterContext(patch.object(review, "KEYFILE", private / "openai.dpapi"))
        self.enterContext(patch.object(socket, "getaddrinfo", side_effect=AssertionError("offline")))
        self.http = self.enterContext(patch("http.client.HTTPSConnection"))
        self.old, self.service, self.dedicated = secret(), secret(), secret()

    def provider(self, op, profile=None, **args):
        result = review.provider_action(dict(op=op, profile=profile, **args))
        for key in (self.old, self.service, self.dedicated):
            self.assertNotIn(key, json.dumps(result))
        return result

    def save(self, profile):
        self.assertTrue(self.provider("save", profile, key=self.service)["ok"])

    def put_original(self):
        review.atomic(review.KEYFILE, review.dpapi(self.old.encode(), b"", True))

    def check_translation(self, expected):
        self.assertEqual(self.provider("translation-status"), dict(
            ok=True, configured=bool(expected), dedicated=(expected == self.dedicated),
            legacy=(expected == self.old)))
        self.assertEqual(review.translation_credential()[0], expected)

    def test_translation_precedence_and_non_overwrite(self):
        self.check_translation("")
        self.save(model())
        self.check_translation(self.service)
        self.put_original()
        paths = (review.KEYFILE, review.key_path(model()))
        previous = [p.read_bytes() for p in paths]
        self.check_translation(self.old)
        self.assertTrue(self.provider("translation-save", key=self.dedicated)["dedicated"])
        self.check_translation(self.dedicated)
        self.assertNotIn(self.dedicated.encode(), review.translation_path().read_bytes())
        self.assertTrue(self.provider("translation-clear")["legacy"])
        self.check_translation(self.old)
        self.assertFalse(review.translation_path().exists())
        self.assertEqual([p.read_bytes() for p in paths], previous)
        self.http.assert_not_called()

    def test_other_vendors_are_never_used_for_translation(self):
        for p in (model("deepseek"), model("qwen"), model("custom", review.ENDPOINTS["openai"])):
            self.save(p)
            self.check_translation("")
        with self.assertRaises(review.Rejected):
            translate.translate({"text": "Example", "langto": "zh-CN"})
        self.http.assert_not_called()

    def test_non_interchangeable_sealed_keys(self):
        self.save(model())
        review.atomic(review.translation_path(), review.key_path(model()).read_bytes())
        self.assertFalse(self.provider("translation-status")["ok"])
        with self.assertRaises(review.Rejected):
            translate.translate({"text": "Example", "langto": "zh-CN"})
        self.http.assert_not_called()
        self.assertTrue(self.provider("translation-clear")["configured"])
        self.check_translation(self.service)

    def test_invalid_translation_action(self):
        for op in ("translation-status", "translation-save", "translation-clear"):
            self.assertFalse(self.provider(op, model(), key=self.dedicated)["ok"])
        self.assertFalse(self.provider("translation-save")["ok"])
        self.assertFalse(self.provider("translation-save", key="bad\nkey")["ok"])
        self.assertFalse(self.provider("translation-status", key=self.dedicated)["ok"])
        self.assertFalse(self.provider("translation-clear", key=self.dedicated)["ok"])
        self.assertFalse(review.KEYFILE.parent.exists())

    def test_translation_calls_use_dedicated_key_for_both_formats(self):
        self.put_original()
        self.save(model())
        self.provider("translation-save", key=self.dedicated)
        conn = self.http.return_value
        conn.getresponse.return_value.status = 200

        def reply(text):
            return dict(status="completed", model=review.MODEL,
                        usage=dict(input_tokens=12, output_tokens=4),
                        output=[dict(type="message", content=[dict(type="output_text", text=text)])])

        with patch.object(review, "read_response",
                          side_effect=[reply("示例"), reply('{"p0":"示例"}'), {}]):
            out = translate.translate({"text": "Example", "langto": "zh-CN"})
            self.assertEqual(out["translation"], "示例")
            out = translate.translate({"paragraphs": ["Example"], "langto": "zh-CN"})
            self.assertEqual(out["translations"], ["示例"])
            review.request(None)
        called = conn.request.call_args_list
        self.assertEqual([c.kwargs["headers"]["Authorization"] for c in called],
                         ["Bearer " + x for x in (self.dedicated, self.dedicated, self.old)])
        self.assertEqual([c.args[0] for c in self.http.call_args_list], ["api.openai.com"] * 3)
        self.assertTrue(all(self.dedicated.encode() not in c.kwargs["body"] for c in called[:2]))

    def test_preserves_cache_on_upgrade(self):
        self.assertEqual(review.cache_root(), self.root / "ReviewCache")
        (self.root / "review-v1").mkdir()
        self.assertEqual(review.cache_root(), self.root / "review-v1")
        (self.root / "ReviewCache").mkdir()
        self.assertEqual(review.cache_root(), self.root / "ReviewCache")

    def cli(self, *args, data=None, code=0):
        exe = os.environ.get("YEMAI_REVIEW_EXE")
        cmd = ([str(Path(exe).resolve(strict=True))] if exe else
               [sys.executable, "-I", "-S", "-B", "-X", "utf8", str(HERE / "portable.py")])
        env = dict(os.environ, PATH=str(Path(os.environ["SystemRoot"]) / "System32"),
                   LOCALAPPDATA=str(self.root), PYTHONHOME=str(self.root / "missing-interpreter"),
                   PYTHONPATH=str(self.root / "missing-packages"))
        value = b"" if data is None else json.dumps(data, ensure_ascii=False).encode()
        result = subprocess.run([*cmd, "--root", str(self.root), *args],
                                input=value, env=env, cwd=self.root, capture_output=True, timeout=60)
        for key in (self.old, self.service, self.dedicated):
            self.assertNotIn(key.encode(), result.stdout + result.stderr)
        self.assertEqual(result.returncode, code, result.stderr[:500])
        return json.loads(result.stdout) if result.stdout else None

    def test_cli_self_test_and_realpaths(self):
        result = self.cli("--self-test")
        self.assertTrue(result["ok"] and result["review"] and result["translation"] and result["tls"])
        self.assertEqual(result["frozen"], bool(os.environ.get("YEMAI_REVIEW_EXE")))
        self.assertEqual((result["pages"], result["figures"]), (1, 1))
        values = [self.root, self.root / "不存在" / ".." / "待归档"]
        self.assertEqual(self.cli("--realpaths", data=list(map(str, values))),
                         [os.path.realpath(p) for p in values])
        self.assertFalse(review.KEYFILE.parent.exists())

    def test_cli_isolated_lab(self):
        self.put_original()
        lab = self.root / "hostlab" / "lab-test" / "profile"
        lab.mkdir(parents=True)
        args = ("--provider", "--lab-dir", str(lab))
        query = dict(op="translation-status", profile=None)
        self.assertFalse(self.cli(*args, data=query)["configured"])
        self.assertFalse((lab / "provider-fixture").exists())
        self.assertTrue(self.cli(*args, data=dict(query, op="translation-save",
                                                    key=self.dedicated))["dedicated"])
        self.assertTrue(review.translation_path(lab).is_file())
        self.assertFalse(review.translation_path().exists())
        self.assertFalse(self.cli(*args, data=dict(query, op="translation-clear"))["configured"])
        self.assertTrue(self.cli("--provider", data=query)["legacy"])
        self.assertEqual(review.credential(), self.old)

    def test_cli_missing_key_and_restore(self):
        job = self.root / "jr-translate-offline.json"
        job.write_text(json.dumps({"text": "Example", "langto": "zh-CN"}), encoding="utf8")
        self.cli("--translate", str(job))
        result = json.loads(job.with_suffix(".result").read_text("utf8"))
        self.assertIn("翻译密钥", result["error"])
        folder = self.root / "论文"
        folder.mkdir()
        (folder / "reading.pdf").write_bytes(portable._sample_pdf())
        paper = {"title": "Sample article for local reading and figure extraction"}
        review.atomic(folder / "request.json", {"mode": "review", "day": "2026-01-01", "paper": paper})
        self.cli("--review", str(folder), "--restore", code=1)
        self.assertFalse((folder / "result.json").exists())
        self.cli("--review", str(folder), code=1)
        result = json.loads((folder / "result.json").read_text("utf8"))
        self.assertFalse(result["ok"] or result["uncertain"] or result["micro"])
        self.assertIn("凭据", result["error"])


if __name__ == "__main__":
    unittest.main()
