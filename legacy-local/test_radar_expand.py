"""No network. Exercise query-only payloads, billing and the actual CLI boundary."""
import json
from pathlib import Path
import socket
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
import portable
import radar_expand as radar
import review


def sample():
    return {"english": "plant leaf traits", "groups": [
        {"label": "植物", "terms": ["plant", "Plant", "plants"]},
        {"label": "叶片性状", "terms": ["leaf traits", "foliar traits"]},
    ]}


def receipt(data=None):
    result = sample() if data is None else data
    return {
        "status": "completed", "model": review.MODEL,
        "usage": {"input_tokens": 300, "output_tokens": 150},
        "output": [{"type": "message", "content": [
            {"type": "output_text", "text": json.dumps(result, ensure_ascii=False)}
        ]}],
    }


class Expansion(unittest.TestCase):
    def setUp(self):
        self.temp = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(socket, "getaddrinfo", side_effect=AssertionError("offline")))
        self.http = self.enterContext(patch("http.client.HTTPSConnection", side_effect=AssertionError("offline")))
        self.enterContext(patch.object(review, "KEYFILE", self.temp / "Private" / "openai.dpapi"))
        self.job = {"query": " 植物  叶片性状 ", "topic": "植物学"}

    def test_query_only(self):
        with patch.object(review, "request", return_value=receipt()) as request:
            result = radar.expand(self.job)
        self.assertTrue(result["ok"])
        self.assertEqual(result["micro"], 900)
        self.assertEqual(result["groups"][0]["terms"], ["plant", "plants"])
        request.assert_called_once()
        self.assertEqual(request.call_args.kwargs, {"radar": True})
        body = request.call_args.args[0]
        self.assertEqual(json.loads(body["input"]), {"query": "植物 叶片性状", "topic": "植物学"})
        self.assertFalse(body["store"])
        self.assertTrue(body["text"]["format"]["strict"])
        self.assertEqual(body["model"], review.MODEL)
        self.assertLessEqual(body["max_output_tokens"], 1800)

    def test_untrusted_input(self):
        private = "sk-" + uuid4().hex
        with patch.object(review, "request") as request:
            for job in [None, [], {"query": "q"}, {**self.job, "library": []},
                        {**self.job, "topic": "t" * 81},
                        *({**self.job, "query": x} for x in
                          ["", " ", "a" * 513, private, "ab\0cd", "API_key=abc", r"C:\Users\test",
                           "https://untrusted.example/article", "a@b.example", 42])]:
                result = radar.expand(job)
                self.assertFalse(result["ok"])
                self.assertEqual(result["micro"], 0)
                self.assertNotIn(private, json.dumps(result))
            request.assert_not_called()

    def test_reject_bad_or_unfinished_but_keep_usage(self):
        variants = [
            {**sample(), "groups": []},
            {**sample(), "groups": [{"label": "tag", "terms": ["a"]}] * 7},
            {**sample(), "english": "plant\n<b>tags</b>"},
            {**sample(), "extra": "ignored?"},
            *({**sample(), "groups": [{"label": "tag", "terms": x}]} for x in
              [[], [None], ["x"] * 7, ["a" * 81], ["sk-" + uuid4().hex],
               ["plant OR animal"], ["<tag>"], ['"quoted"'], ["https://invalid.example"]]),
        ]
        for response in [{**receipt(), "status": "incomplete"}, *map(receipt, variants)]:
            with patch.object(review, "request", return_value=response) as request:
                result = radar.expand(self.job)
                self.assertFalse(result["ok"])
                self.assertEqual(result["micro"], 900)
                self.assertNotIn("groups", result)
                self.assertNotIn("sk-", json.dumps(result))
                request.assert_called_once()

    def test_missing_usage_cannot_trigger_another_charge(self):
        response = receipt()
        response.pop("usage")
        with patch.object(review, "request", return_value=response) as request:
            result = radar.expand(self.job)
            self.assertTrue(result["ok"])
            self.assertIsNone(result["micro"])
            request.assert_called_once()

    def test_ambiguous_failure_is_distinct_from_rejection(self):
        private = "sk-" + uuid4().hex
        for failure, cost in [(OSError(private), None), (review.Rejected("HTTP 429"), 0)]:
            with patch.object(review, "request", side_effect=failure) as request:
                result = radar.expand(self.job)
                self.assertFalse(result["ok"])
                self.assertEqual(result["micro"], cost)
                self.assertNotIn(private, json.dumps(result))
                request.assert_called_once()

    def test_official_review_key_precedes_legacy_and_excludes_translation(self):
        p = {"vendor": "openai", "base": ""}
        path = review.key_path(p)
        key = uuid4().hex
        review.atomic(path, review.dpapi(key.encode("ascii"), review.scope(p), True))
        review.KEYFILE.write_bytes(b"legacy placeholder")
        with patch.object(review, "credential", return_value="older") as old, \
                patch.object(review, "translation_credential") as translation, \
                patch("http.client.HTTPSConnection") as client, \
                patch.object(review, "read_response", return_value=receipt()):
            conn = client.return_value
            conn.getresponse.return_value.status = 200
            self.assertTrue(radar.expand(self.job)["ok"])
            self.assertEqual(client.call_args.args[0], "api.openai.com")
            self.assertEqual(conn.request.call_args.kwargs["headers"]["Authorization"], "Bearer "+key)
            old.assert_not_called()
            path.write_bytes(b"unreadable")
            self.assertFalse(radar.expand(self.job)["ok"])
            self.assertEqual(conn.request.call_count, 1)
            old.assert_not_called()
            path.unlink()
            self.assertTrue(radar.expand(self.job)["ok"])
            old.assert_called_once()
            translation.assert_not_called()

    def test_missing_key_stays_local(self):
        with patch.object(review, "translation_credential") as unused:
            result = radar.expand(self.job)
            self.assertFalse(result["ok"])
            self.assertEqual(result["micro"], 0)
            self.http.assert_not_called()
            unused.assert_not_called()

    def test_cli_paths_and_duplicate_receipt(self):
        root = self.temp / "离线资料夹"
        root.mkdir()
        args = ["--root", str(root), "--radar-expand"]
        file = root / f"jr-radar-{uuid4()}.json"
        with patch.object(review, "request", return_value=receipt()) as request:
            file.write_text(json.dumps(self.job, ensure_ascii=False), encoding="utf-8")
            self.assertEqual(portable.main([*args, str(file)]), 0)
            out = file.with_suffix(".result")
            result = json.loads(out.read_text("utf8"))
            self.assertTrue(result["ok"])
            self.assertEqual(result["groups"][0]["label"], "植物")
            self.assertEqual(portable.main([*args, str(file)]), 2)
            self.assertEqual(portable.main([*args, str(root / "another.json")]), 2)
            self.assertEqual(json.loads(out.read_text("utf8")), result)
            self.assertFalse((root / "Private").exists())
            request.assert_called_once()

    def test_invalid_job_file(self):
        with patch.object(review, "request") as request:
            for raw in (b"{" + b" " * 8200, b"{}", b"\xff", b"not json"):
                file = self.temp / f"jr-radar-{uuid4().hex}.json"
                file.write_bytes(raw)
                self.assertEqual(radar.main(file), 0)
                result = json.loads(file.with_suffix(".result").read_text("utf8"))
                self.assertFalse(result["ok"])
                self.assertEqual(result["micro"], 0)
            request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
