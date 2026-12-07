import sqlite3
import unittest
from datetime import datetime, timedelta, timezone

from aion2 import shadow


class ShadowJournal(unittest.TestCase):
    def setUp(self):
        self.conn = shadow.connect(":memory:")
        self.addCleanup(self.conn.close)
        self.now = datetime(2026, 12, 7, tzinfo=timezone.utc)
        self.snapshot = {"home_id": 12510, "market_as_of": self.now.isoformat(), "strategies": [{
            "kind": "spread", "key": 100, "name": "Ore", "entry": 100,
            "buy_below": 110, "target": 150, "fee": 0.2, "flags": [],
        }]}

    def test_expiry_preserves_inventory_then_sale_books_only_actual_profit(self):
        pid = shadow.track(self.conn, self.snapshot, 100, "spread", self.now, paid=100)
        day = self.now + timedelta(days=1)
        shadow.record(self.conn, pid, "expired", day, quote=155)
        result = shadow.report(self.conn, day)
        self.assertEqual(result["summary"]["open_inventory_cost"], 100)
        self.assertEqual(result["summary"]["realized_profit"], 0)
        self.assertEqual(result["positions"][0]["next_review"], (self.now + timedelta(days=3)).isoformat())
        shadow.record(self.conn, pid, "sold", self.now + timedelta(days=2), quote=150, inflation=0.1)
        result = shadow.report(self.conn, self.now + timedelta(days=4))
        self.assertAlmostEqual(result["summary"]["realized_profit"], 20)
        self.assertEqual(result["summary"]["capital_days"], 200)
        self.assertEqual(result["summary"]["user_recorded_sales"], 1)
        self.assertEqual(result["summary"]["open_inventory"], 0)
        self.assertAlmostEqual(result["positions"][0]["real_return"], 1.2 / 1.1 - 1)
        self.assertEqual([event["state"] for event in result["positions"][0]["events"]], ["expired", "sold"])
        with self.assertRaises(ValueError):
            shadow.record(self.conn, pid, "sold", self.now + timedelta(days=3), quote=180)

    def test_watchlist_paper_entries_never_count_as_realized_sales(self):
        self.snapshot["strategies"][0]["flags"] = ["Thin turnover"]
        with self.assertRaises(ValueError):
            shadow.track(self.conn, self.snapshot, 100, "spread", self.now)
        pid = shadow.track(self.conn, self.snapshot, 100, "spread", self.now, watch=True)
        with self.assertRaises(sqlite3.IntegrityError):
            shadow.track(self.conn, self.snapshot, 100, "spread", self.now, watch=True)
        with self.assertRaises(ValueError):
            shadow.record(self.conn, pid, "sold", self.now, quote=500)
        result = shadow.report(self.conn, self.now + timedelta(days=1))
        self.assertTrue(result["positions"][0]["review_overdue"])
        self.assertEqual(result["summary"]["paper_positions"], 1)
        self.assertEqual(result["summary"]["acquired_units"], 0)
