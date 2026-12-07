import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from aion2 import strategies
from aion2.config import Config


class TradeScreen(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 7, tzinfo=timezone.utc)
        days = [self.now - timedelta(days=n) for n in (4, 3, 2, 1)]
        valid = [(day + timedelta(hours=hour), 100) for day in days[:3] for hour in range(1, 5)]
        manipulated = (days[3] + timedelta(hours=1), 50_000)
        gap_event = (self.now, 100)
        events = [*valid, manipulated, gap_event]
        points = sorted({(stamp - timedelta(hours=1), 100) for stamp, _ in events[:-1]} |
                        {(stamp, 100) for stamp, _ in events})
        self.profile = SimpleNamespace(name="Test ore", closes=points,
                                       listing_counts=[(stamp, 4) for stamp, _ in points],
                                       trades=SimpleNamespace(sales=events))

    def test_turnover_excludes_price_spikes_and_polling_gaps_and_caps_bursts(self):
        actual = strategies.liquidity(self.profile, 100, self.now)
        self.assertEqual(actual, {"active_days": 3, "events": 9, "outliers": 1, "exit": 100, "passes": True})

    def test_fees_and_conservative_exit_are_applied_to_both_strategies(self):
        cfg = Config(sales_fee=0.12)
        quote = {1: {"fair": 100, "sale": 95, "servers": 8}}
        buys = [{"item_key": 1, "price": 60, "captured_at": self.now.isoformat()}]
        rows = {row["kind"]: row for row in strategies.screen({1: self.profile}, {1: {"growth": -0.04}},
                                                              quote, buys, cfg, self.now)}
        self.assertEqual(rows["spread"]["profit"], 16)
        self.assertEqual(rows["spread"]["flags"], [])
        self.assertEqual(rows["value"]["profit"], 28)
        self.assertEqual(len(rows["value"]["flags"]), 1)
        self.assertAlmostEqual(rows["spread"]["buy_below"], 76 / 1.1)

    def test_thin_margin_is_watchlisted_and_stale_entry_is_excluded(self):
        self.profile.trades.sales = []
        quote = {1: {"fair": 100, "sale": 95, "servers": 8}}
        buy = {"item_key": 1, "price": 60, "captured_at": self.now.isoformat()}
        args = ({1: self.profile}, {}, quote)
        rows = strategies.screen(*args, [buy], Config(), self.now)
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(row["flags"] for row in rows))
        buy["captured_at"] = (self.now - timedelta(days=2)).isoformat()
        self.assertEqual(strategies.screen(*args, [buy], Config(), self.now), [])
