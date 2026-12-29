"""Offline tests for the bundled E5 ranker. Run python -B tests/test_radar_rank.py."""
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "shiye"))
import radar_rank as rr
import numpy as np


def vector(cosine):
    result = np.zeros(rr.DIM, dtype=np.float32)
    result[:2] = cosine, math.sqrt(1 - cosine ** 2)
    return result


class FakeEncoder:
    def __init__(self):
        self.batches = []
        self.parts = {"Candidate": 1, "Local near": .9, "Starred": .895,
                      "Local far": .54, "Different": .42}

    def encode(self, texts):
        self.batches.append(texts)
        return np.stack([vector(self.parts.get(s, .64)) for s in texts])

    def query(self, text):
        return vector(.8)


class RadarRanking(unittest.TestCase):
    def setUp(self):
        self.local = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="拾页 雷达 ")))
        self.cache = self.local / rr.CACHE
        self.encoder = FakeEncoder()
        self.job = {"query": "Example", "items": [{"title": "Candidate", "doi": "10.1234/abc"}],
                    "library": [{"key": "ABC00001", "title": "Local near"},
                                {"key": "ABC00002", "title": "Starred", "boost": 3},
                                {"key": "ABC00003", "title": "Local far"},
                                {"key": "ABC00004", "title": "Different"}]}

    def result(self):
        return rr.rank(self.job, self.cache, encoder=self.encoder)

    def test_consistent_row_order_and_priority(self):
        self.job["items"].append({"title": "Different"})
        result = self.result()
        first, second = result["rows"]
        self.assertEqual(result["count"], 4)
        self.assertAlmostEqual(first["query"], .8, places=4)
        self.assertNotEqual(first["query"], second["query"])
        self.assertLessEqual(len(first["neighbors"]), 3)
        self.assertEqual(first["neighbors"][0]["key"], "ABC00002")
        self.assertAlmostEqual(first["neighbors"][0]["score"], .895, places=3)
        self.assertNotIn("ABC00004", [r["key"] for r in second["neighbors"]])
        self.job["library"][1]["boost"] = 0
        self.assertEqual(self.result()["rows"][0]["neighbors"][0]["key"], "ABC00001")

    def test_excludes_transitive_duplicates(self):
        self.job["library"].extend([
            {"key": "ABC00005", "title": "Another title", "doi": "https://doi.org/10.1234/ABC."},
            {"key": "ABC00006", "title": "ANOTHER Title!", "doi": "10.1234/other", "boost": 3},
            {"key": "ABC00007", "title": "CANDIDATE!"},
            {"key": "ABC00008", "title": "Different", "boost": 1},
        ])
        result = self.result()
        self.assertEqual(result["count"], 6)
        self.assertFalse({"ABC00005", "ABC00006", "ABC00007"} &
                         {r["key"] for r in result["rows"][0]["neighbors"]})

    def test_cache_never_freezes_profile_or_saves_titles(self):
        first = self.result()
        self.assertEqual(self.result(), first)
        self.assertEqual(len(self.encoder.batches), 1)
        for literal in [b"Example", b"ABC00002", b"Candidate", b"Starred"]:
            self.assertNotIn(literal, self.cache.read_bytes())
        self.job["library"] = self.job["library"][:1]
        result = self.result()
        self.assertEqual(result["count"], 1)
        self.assertEqual(len(self.encoder.batches), 1)
        self.assertEqual([x["key"] for x in result["rows"][0]["neighbors"]], ["ABC00001"])
        self.job["library"][0]["abstract"] = "New abstract"
        self.result()
        self.assertEqual(self.encoder.batches[-1], ["Local near New abstract"])
        self.cache.write_bytes(b"stale")
        self.result()
        self.assertEqual(len(self.encoder.batches[-1]), 2)

    def test_no_neighbors_and_empty_query(self):
        self.job.update(query="", library=[{"key": "ABCD1234", "title": "Candidate"}])
        self.assertEqual(self.result()["rows"][0], {"query": 0, "personal": 0, "neighbors": []})
        self.job["library"] = []
        self.assertEqual(self.result()["count"], 0)
        self.job["items"] = []
        self.assertEqual(self.result()["rows"], [])

    def test_file_boundaries_and_sizes(self):
        with self.assertRaises(ValueError):
            rr.rank({"items": [{}] * (rr.MAX_CANDIDATES + 1), "library": []},
                    self.cache, encoder=self.encoder)
        bad = self.local / "other.json"
        bad.write_text("{}", encoding="utf8")
        self.assertEqual(rr.run_job(str(bad)), 2)
        self.assertFalse(bad.with_suffix(".result").exists())
        request = self.local / f"jr-radar-{uuid.uuid4().hex}.json"
        request.write_text("{private fixture", encoding="utf8")
        self.assertEqual(rr.run_job(str(request)), 1)
        out = request.with_suffix(".result")
        self.assertFalse(json.loads(out.read_text("utf8"))["ok"])
        self.assertNotIn("fixture", out.read_text("utf8"))
        self.assertEqual(rr.run_job(str(request)), 2)

    def test_real_cli_with_bundled_model(self):
        job = {"query": "城市交通中的自行车道", "items": [
                {"title": "Cycling and safety of bike lanes in large urban centers"},
                {"title": "Deciduous forests and seasonal temperature patterns"}],
               "library": [{"key": "RD010001", "title": "Cycling and bike lanes on urban streets"},
                           {"key": "RD010002", "title": "Regional differences in iron production"}]}
        request = self.local / f"jr-radar-{uuid.uuid4()}.json"
        request.write_text(json.dumps(job, ensure_ascii=False), encoding="utf8")
        subprocess.run([sys.executable, "-B", str(ROOT / "shiye/app.py"), "--radar-rank",
                        str(request)], cwd=self.local, check=True, capture_output=True, timeout=60)
        data = json.loads(request.with_suffix(".result").read_text("utf8"))
        self.assertTrue(data["ok"])
        self.assertEqual(data["count"], 2)
        first, second = data["rows"]
        self.assertGreater(first["query"], second["query"])
        self.assertEqual(first["neighbors"][0]["key"], "RD010001")
        self.assertEqual(set(self.local.iterdir()), {request, request.with_suffix(".result"), self.cache})
        self.assertEqual(data, rr.rank(job, self.cache))


if __name__ == "__main__":
    unittest.main()
