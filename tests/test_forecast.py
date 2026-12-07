import unittest
from datetime import date, datetime, timedelta, timezone

from aion2 import forecast, history as archive


def history(key, section, start, days):
    return {
        "key": key, "section": section,
        "range_end": (start + timedelta(days=days)).isoformat(),
        "points": [
            {"ts": (start + timedelta(days=d, hours=h)).isoformat(),
             "close": 100 + key + d, "samples": 4, "listings": 20}
            for d in range(days + 1) for h in (0, 6, 12, 18)
        ],
    }


class ForecastTests(unittest.TestCase):
    def test_market_context_matches_items_and_excludes_partial_day(self):
        start = datetime(2026, 11, 26, tzinfo=timezone.utc)
        cohort = [history(key, "materials", start, 3) for key in range(6)]
        cohort[0]["points"] = cohort[0]["points"][4:]
        latest = forecast.market_context(cohort, start.date(), 0.12)["all"]
        self.assertEqual(latest[1]["matched"], 5)
        self.assertAlmostEqual(latest[1]["inflation"], 1 / 103)
        self.assertEqual(latest[1]["fee_proxy"], 0)
        self.assertIsNone(latest[1]["real_turnover_change"])
        self.assertEqual(latest[-1]["day"], "2026-11-28")

    def test_coverage_distinguishes_unlisted_and_missing_buckets(self):
        start = datetime(2026, 11, 26, tzinfo=timezone.utc)
        key = archive.COHORT["items"][0]["key"]
        row = history(key, "materials", start, 2)
        row["points"][0].update(close=None, listings=0)
        row["points"][1].update(close=None, listings=None)
        output = archive.coverage({"series": [row]}, start.date(), (start + timedelta(days=2)).date())
        self.assertEqual(output["items"][0]["buckets"], {"priced": 6, "unlisted": 1, "missing": 1})
        self.assertEqual(output["items"][0]["priced_days"], 1)
        self.assertEqual(output["items"][1]["buckets"]["missing"], 8)

    def test_daily_prices_exclude_partial_day_and_sparse_days(self):
        start = datetime(2026, 11, 26, tzinfo=timezone.utc)
        row = history(1, "materials", start, 2)
        row["points"][0]["samples"] = 1
        row["points"][1]["samples"] = 1
        self.assertEqual(forecast.daily_observations(row, start.date()),
                         {date(2026, 11, 27): (102, 0, True)})

    def test_replay_requires_completed_labels_for_three_day_training(self):
        start = datetime(2026, 11, 26, tzinfo=timezone.utc)
        series = [history(key, "materials", start, 16) for key in range(8)]
        output = forecast.replay(series, start.date(), 3)
        # First features on day 3. Five train dates (3 through 7) have finished outcomes on day 10.
        self.assertEqual(output["folds"][0]["date"], (start.date() + timedelta(days=10)).isoformat())
        self.assertEqual(output["folds"][0]["train"], 40)
        self.assertEqual(output["rows"], 24)
        self.assertIsNotNone(output["median_abs_log_error"]["AR"])

    def test_lower_quote_waits_for_completed_out_of_sample_residuals(self):
        start = datetime(2026, 11, 26, tzinfo=timezone.utc)
        series = [history(key, "materials", start, 18) for key in range(20)]
        output = forecast.replay(series, start.date(), 3)
        self.assertEqual(len(output["folds"]), 5)
        self.assertEqual(output["lower_quartile_quote"]["last quote"]["rows"], 40)
        self.assertEqual(output["lower_quartile_quote"]["last quote"]["after_fee_signals"], 0)

    def test_ridge_predicts_constant_target_regardless_of_scale(self):
        model = forecast.ridge_fit([[1, 1000], [2, 10], [3, 5]], [7, 7, 7])
        self.assertAlmostEqual(model([100, 0]), 7)
