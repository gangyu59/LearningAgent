"""一键同步接口（用假脚本，不连任何机器）。"""
import asyncio
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from fastapi import HTTPException  # noqa: E402
from server import routes_sync as rs  # noqa: E402


class Req:
    def __init__(self, ct="application/json"):
        self.headers = {"content-type": ct}


class SyncRouteTest(unittest.TestCase):
    def setUp(self):
        self.old = rs.ROOT, rs.CONF, rs.LAST
        d = Path(tempfile.mkdtemp())
        (d / "deploy").mkdir()
        rs.ROOT, rs.CONF, rs.LAST = d, d / "deploy" / "deploy.conf", d / "data" / "last_sync.txt"
        rs.CONF.write_text("")
        self.d = d

    def tearDown(self):
        rs.ROOT, rs.CONF, rs.LAST = self.old

    def script(self, name, body):
        (self.d / "deploy" / name).write_text(body)

    def run_sync(self, ct="application/json"):
        return asyncio.run(rs.sync_now(rs.SyncIn(confirm=True), Req(ct)))

    def test_runs_both_steps_in_order(self):
        self.script("deploy.sh", "echo code")
        self.script("sync-data.sh", "echo data")
        r = self.run_sync()
        self.assertTrue(r["ok"])
        self.assertLess(r["log"].index("code"), r["log"].index("data"))
        self.assertIsNotNone(rs.status()["last"])

    def test_stops_when_deploy_fails(self):
        self.script("deploy.sh", "echo boom; exit 1")
        self.script("sync-data.sh", "touch ran")
        r = self.run_sync()
        self.assertFalse(r["ok"])
        self.assertIn("boom", r["log"])
        self.assertFalse((self.d / "ran").exists())
        self.assertIsNone(rs.status()["last"])

    def test_refused_without_config_or_json(self):
        with self.assertRaises(HTTPException):
            self.run_sync("text/plain")
        rs.CONF.unlink()
        self.assertFalse(rs.status()["available"])
        with self.assertRaises(HTTPException):
            self.run_sync()


if __name__ == "__main__":
    unittest.main()
