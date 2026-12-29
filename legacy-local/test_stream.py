"""Offline receipt parser tests. Run with python -I -B test_stream.py."""
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

_saved_path = sys.path[:]
try:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import review
finally:
    sys.path[:] = _saved_path


class Response(io.BytesIO):
    """Only expose the HTTP body and content type, never a connection."""
    def __init__(self, data, content_type="text/event-stream"):
        super().__init__(data.encode("utf-8") if isinstance(data, str) else data)
        self.content_type = content_type

    def getheader(self, name, default=None):
        return self.content_type if name.lower() == "content-type" else default


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def event(kind, *, named=True, **fields):
    prefix = f"event: {kind}\n" if named else ""
    return prefix + "data: " + encode(dict(type=kind, **fields)) + "\n\n"


class StreamReceipts(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(review, "credential", side_effect=AssertionError("offline")))
        self.enterContext(patch("http.client.HTTPSConnection.connect", side_effect=AssertionError("offline")))
        self.receipt = {
            "id": "resp_offline",
            "object": "response",
            "status": "completed",
            "model": review.MODEL,
            "service_tier": "default",
            "usage": {"input_tokens": 1500, "output_tokens": 360,
                      "input_tokens_details": {"cached_tokens": 100}},
            "output": [{"type": "message", "content": [
                {"type": "output_text", "text": "图 1 · 叶脉 🌱\n第二行 β → C₄"}]}],
        }
        self.complete = event("response.completed", response=self.receipt)
        self.done = "data: [DONE]\n\n"

    def test_json_fallback_and_model_lookup(self):
        for body in (self.receipt, {"object": "model", "id": review.MODEL}):
            with self.subTest(kind=body["object"]):
                response = Response(encode(body), "application/json; charset=utf-8")
                self.assertEqual(review.read_response(response), body)

    def test_crlf_unicode_comments_and_done(self):
        pending = dict(self.receipt, status="in_progress", usage=None, output=[])
        body = (": keep-alive\n\n" + event("response.created", response=pending)
                + event("response.output_text.delta", delta="仅是增量 🌱")
                + self.complete + self.done)
        response = Response(body.replace("\n", "\r\n"), "text/event-stream; charset=utf-8")
        self.assertEqual(review.read_response(response), self.receipt)

    def test_data_only_terminal_event_without_done(self):
        body = event("response.completed", named=False, response=self.receipt)
        self.assertEqual(review.read_response(Response(body)), self.receipt)

    def test_multiline_event_resets_temporary_fields(self):
        body = ("event: response.created\ndata:{\"type\":\"response.created\"}\n\n"
                "id: 2\n: heartbeat\ndata: {\"type\":\"response.completed\",\n"
                "data:\"response\":" + encode(self.receipt) + "}\n\n")
        response = Response(body, "Text/Event-Stream; Charset=UTF-8")
        self.assertEqual(review.read_response(response), self.receipt)

    def test_large_unicode_output_preserved(self):
        self.receipt["output"][0]["content"][0]["text"] = "图注 α 与 β\n" * 7500
        body = event("response.completed", response=self.receipt)
        self.assertEqual(review.read_response(Response(body)), self.receipt)

    def test_incomplete_with_usage_is_chargeable(self):
        partial = dict(self.receipt, status="incomplete",
                       incomplete_details={"reason": "max_output_tokens"})
        body = event("response.incomplete", response=partial) + self.done
        result = review.read_response(Response(body))
        self.assertEqual(result, partial)
        self.assertEqual(review.charge(result)["micro"], 2678)

    def test_incomplete_without_usage(self):
        for usage in (None, {}):
            with self.subTest(usage=usage):
                obj = dict(self.receipt, status="incomplete", usage=usage)
                with self.assertRaises(ValueError):
                    review.read_response(Response(event("response.incomplete", response=obj)))

    def test_error_cannot_be_superseded_by_later_success(self):
        failed = dict(self.receipt, status="failed", error={"message": "failure"})
        for body in (event("response.failed", response=failed),
                     event("error", code="server_error", message="测试失败")):
            with self.subTest(error=body.splitlines()[0]), self.assertRaises(ValueError):
                review.read_response(Response(body + self.complete))

    def test_no_terminal_receipt(self):
        for body in ("", ": keepalive\n\n", self.done, event("response.in_progress"),
                     event("response.output_text.done", text="complete") + self.done,
                     event("response.created", response=self.receipt) + self.done):
            with self.subTest(body=body[:35]), self.assertRaises(ValueError):
                review.read_response(Response(body))

    def test_done_cannot_be_followed_by_a_replacement_receipt(self):
        with self.assertRaises(ValueError):
            review.read_response(Response(self.done + self.complete))

    def test_no_spoofed_terminal_events(self):
        fake = encode({"type": "response.completed", "response": self.receipt})
        for body in (event("response.completed.extra", response=self.receipt),
                     event("response.output_text.delta", delta=fake),
                     "event: response.completed\ndata: " + encode({"type": "delta",
                                                                   "response": self.receipt}) + "\n\n",
                     ": data: " + fake + "\n\n", "metadata: " + fake + "\n\n"):
            with self.subTest(body=body[:35]), self.assertRaises(ValueError):
                review.read_response(Response(body + self.done))

    def test_missing_or_non_object_terminal_response(self):
        for fields in ({}, {"response": None}, {"response": []}, {"response": "not an object"}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                review.read_response(Response(event("response.completed", **fields)))

    def test_declared_type_and_status_must_agree(self):
        for name, status in (("response.completed", "incomplete"),
                             ("response.completed", "failed"),
                             ("response.incomplete", "completed")):
            with self.subTest(name=name, status=status), self.assertRaises(ValueError):
                obj = dict(self.receipt, status=status)
                review.read_response(Response(event(name, response=obj)))

    def test_reject_non_objects_and_unknown_content_types(self):
        for value, kind in (("[]", "application/json"), ("data: null\n\n", "text/event-stream"),
                            (encode(self.receipt), "text/html"), (self.complete, "")):
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                review.read_response(Response(value, kind))

    def test_size_limits_apply_to_json_and_combined_data_lines(self):
        large = "x" * (2 * 1024 * 1024)
        body = ('data: {"type":"response.completed",\n'
                'data: "padding":"' + large + '",\n'
                'data: "more":"' + large + '",\n'
                'data: "response":' + encode(self.receipt) + '}\n\n')
        with self.assertRaises(ValueError):
            review.read_response(Response(body))
        with self.assertRaises(ValueError):
            review.read_response(Response(encode({"padding": large * 2}), "application/json"))

    def test_truncated_json_or_utf8(self):
        encoded = self.complete.encode("utf-8")
        offset = encoded.index("🌱".encode("utf-8"))
        for body in (encoded[:-1], encoded[:-8], encoded[:offset + 2], b"data: {bad json}\n\n",
                     b"data: {bad json}\n\n" + encoded):
            with self.subTest(size=len(body)), self.assertRaises(ValueError):
                review.read_response(Response(body))
        with self.assertRaises(ValueError):
            review.read_response(Response(encode(self.receipt)[:-2], "application/json"))


if __name__ == "__main__":
    unittest.main()
