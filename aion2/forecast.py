"""Offline Hadala quote forecasting experiment. Run with python -m aion2.forecast."""

import argparse
import json
import math
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from statistics import median

from . import config, history, trades
from .stats import parse_ts, quantile


def daily_observations(series, start):
    """Daily medians and a one-unit-per-movement Kina proxy, using complete UTC days."""
    buckets = defaultdict(list)
    closes, counts = [], []
    for stamp, p in sorted(history.completed_points(series).items()):
        if history.bucket_status(p) != "priced":
            continue
        buckets[stamp.date()].append(p["close"])
        closes.append((stamp, p["close"]))
        counts.append((stamp, p.get("listings")))
    prices = {day: median(points) for day, points in buckets.items() if len(points) >= 3}
    observed = {stamp for stamp, n in counts if n is not None}
    adjacent = {b for (a, _), (b, _) in zip(closes, closes[1:])
                if a in observed and b in observed and timedelta() < b - a <= timedelta(hours=8)}
    flow = defaultdict(list)
    for stamp, price in trades.infer(closes, counts).sales:
        day = stamp.date()
        prior = [prices[day - timedelta(days=n)] for n in range(1, 8) if day - timedelta(days=n) in prices]
        if stamp in adjacent and len(prior) >= 3 and 0.5 * median(prior) <= price <= 1.5 * median(prior):
            flow[day].append(price)
    count_days = defaultdict(int)
    for stamp in observed:
        count_days[stamp.date()] += 1
    return {day: (price, min(3, len(flow[day])) * median(flow[day]) if flow[day] else 0.0,
                  count_days[day] >= 3) for day, price in prices.items() if day >= start}


def market_context(series, start, fee):
    """Chain matched daily prices. Deflate turnover using the same covered items."""
    daily = {row["key"]: daily_observations(row, start) for row in series}
    shared_days = sorted({day for points in daily.values() for day in points})
    output = {}
    for section, minimum in (("all", 5), ("materials", 3), ("consumables", 3)):
        keys = [row["key"] for row in series if section == "all" or row["section"] == section]
        index, rows = 100.0, []
        for day in shared_days:
            prior = day - timedelta(days=1)
            matched = [key for key in keys if day in daily[key] and prior in daily[key]]
            inflation = median(math.log(daily[key][day][0] / daily[key][prior][0]) for key in matched) if len(matched) >= minimum else None
            if inflation is not None:
                index *= math.exp(inflation)
            flow_keys = [key for key in matched if daily[key][day][2] and daily[key][prior][2]]
            nominal = sum(daily[key][day][1] for key in flow_keys)
            previous = sum(daily[key][prior][1] for key in flow_keys)
            flow_inflation = (median(math.log(daily[key][day][0] / daily[key][prior][0]) for key in flow_keys)
                              if len(flow_keys) >= minimum else None)
            real_change = nominal / previous / math.exp(flow_inflation) - 1 if flow_inflation is not None and previous > 0 else None
            rows.append({"day": day.isoformat(), "matched": len(matched), "turnover_items": len(flow_keys),
                         "index": index if inflation is not None else None,
                         "inflation": math.expm1(inflation) if inflation is not None else None,
                         "turnover": nominal if flow_inflation is not None else None,
                         "fee_proxy": nominal * fee if flow_inflation is not None else None,
                         "real_turnover_change": real_change})
        output[section] = rows
    return output


def examples(series, start, horizon, regional=None):
    daily = {row["key"]: daily_observations(row, start) for row in series}
    sections = {row["key"]: row["section"] for row in series}
    all_days = sorted({day for days in daily.values() for day in days})
    lag = timedelta(days=1)
    for day in all_days:
        previous, earlier, end = day - lag, day - 3 * lag, day + horizon * lag
        matched = {key: math.log(days[day][0] / days[previous][0]) for key, days in daily.items()
                   if day in days and previous in days}
        turnover_keys = [key for key in matched if daily[key][day][2] and daily[key][previous][2]]
        for key, move in matched.items():
            days = daily[key]
            if earlier not in days or end not in days:
                continue
            peers = [change for peer, change in matched.items() if peer != key]
            category = [change for peer, change in matched.items() if peer != key and sections[peer] == sections[key]]
            flow_peers = [peer for peer in turnover_keys if peer != key]
            if len(peers) < 5 or len(category) < 3:
                continue
            inflation = median(peers)
            category_move = median(category)
            flow_now = sum(daily[peer][day][1] for peer in flow_peers)
            flow_before = sum(daily[peer][previous][1] for peer in flow_peers)
            # Compare the same peers. A zero observation can be real, but a growth ratio needs two positive totals.
            flow_available = len(flow_peers) >= 5 and flow_now > 0 and flow_before > 0
            flow_inflation = median(matched[peer] for peer in flow_peers) if flow_available else 0.0
            real_turnover = math.log(flow_now / flow_before) - flow_inflation if flow_available else 0.0
            now = days[day][0]
            trailing = [days[day - n * lag][0] for n in range(4) if day - n * lag in days]
            item = [move, math.log(now / days[earlier][0])]
            macro = [inflation, category_move]
            features = [item, item + macro, item + macro + [real_turnover, float(flow_available)]]
            if regional is not None:
                ref = regional.get((key, previous))
                gap = [math.log(now / ref[0]), math.log(ref[2] / ref[1]), 1.0] if ref else [0.0, 0.0, 0.0]
                features.append(features[-1] + gap)
            yield day, end, math.log(days[end][0] / now), math.log(median(trailing) / now), features


def ridge_fit(features, targets, penalty=0.15):
    """Standardized ridge via coordinate descent, keeping the intercept unpenalized."""
    center = [sum(col) / len(col) for col in zip(*features)]
    scale = [max(1e-8, math.sqrt(sum((x - m) ** 2 for x in col) / len(col)))
             for m, col in zip(center, zip(*features))]
    columns = [[(x - m) / s for x in col] for m, s, col in zip(center, scale, zip(*features))]
    intercept = sum(targets) / len(targets)
    residual = [y - intercept for y in targets]
    weights = [0.0] * len(columns)
    for _ in range(40):
        for j, column in enumerate(columns):
            old = weights[j]
            square = sum(x * x for x in column)
            update = (sum(x * r for x, r in zip(column, residual)) + old * square) / (square + penalty * len(targets))
            weights[j] = update
            residual = [r - (update - old) * x for r, x in zip(residual, column)]
    return lambda row: intercept + sum(w * (x - m) / s for w, x, m, s in zip(weights, row, center, scale))


def replay(series, start, horizon, regional=None, fee=0.12, min_roi=0.10):
    rows = list(examples(series, start, horizon, regional))
    methods = ["last quote", "trailing median", "AR", "AR + price indices", "AR + price indices + turnover"]
    if regional is not None:
        methods.append("AR + price indices + turnover + regional")
    errors = {method: [] for method in methods}
    residuals = {method: [] for method in methods}
    lower_scores = {method: [] for method in methods}
    exit_floor = math.log((1 + min_roi) / (1 - fee))
    folds = []
    for day in sorted({row[0] for row in rows}):
        train = [row for row in rows if row[0] < day and row[1] <= day]
        test = [row for row in rows if row[0] == day]
        if len({row[0] for row in train}) < 5 or len(train) < 30:
            continue
        models = [ridge_fit(list(features), [row[2] for row in train]) for features in zip(*(row[4] for row in train))]
        fold_errors = {method: [] for method in methods}
        offset = {}
        for method, past in residuals.items():
            matured = [error for end, error in past if end <= day]
            if len(matured) >= 20:
                offset[method] = quantile(matured, 0.25)
        for row in test:
            predictions = [0.0, row[3], *(model(x) for x, model in zip(row[4], models))]
            for method, prediction in zip(methods, predictions):
                actual = row[2]
                residuals[method].append((row[1], actual - prediction))
                errors[method].append(abs(actual - prediction))
                fold_errors[method].append(abs(actual - prediction))
                if method in offset:
                    lower = prediction + offset[method]
                    loss = max(0.25 * (actual - lower), 0.75 * (lower - actual))
                    lower_scores[method].append((loss, actual >= lower, lower >= exit_floor, actual >= exit_floor))
        folds.append({"date": day.isoformat(), "train": len(train), "test": len(test),
                      "turnover_coverage": sum(bool(row[4][2][-1]) for row in test) / len(test),
                      "regional_coverage": sum(bool(row[4][-1][-1]) for row in test) / len(test) if regional is not None else None,
                      "median_abs_log_error": {name: median(values) for name, values in fold_errors.items()}})
    lower = {}
    for method, scores in lower_scores.items():
        signals = [quote_cleared for _, _, signaled, quote_cleared in scores if signaled]
        lower[method] = {
            "rows": len(scores),
            "mean_pinball_loss": sum(score[0] for score in scores) / len(scores) if scores else None,
            "share_at_or_above_lower": sum(score[1] for score in scores) / len(scores) if scores else None,
            "after_fee_signals": len(signals),
            "signals_clearing_quote_target": sum(signals),
        }
    return {"horizon_days": horizon, "folds": folds, "rows": len(errors["last quote"]),
            "median_abs_log_error": {name: median(values) if values else None for name, values in errors.items()},
            "lower_quartile_quote": lower}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="config.toml")
    parser.add_argument("--fetch", action="store_true", help="refresh the public history cache for the current cohort")
    parser.add_argument("--daily", action="store_true", help="fetch once per UTC day, then rebuild reports")
    parser.add_argument("--regional-history", type=Path, help="optional read-only Supabase regional benchmark export")
    parser.add_argument("--start", type=date.fromisoformat, default=date(2026, 11, 26),
                        help="first complete UTC day after World Market launch")
    args = parser.parse_args()
    cfg = config.load(args.config)
    folder = Path(cfg.reports)
    cache = folder / "forecast-history.json"
    data = json.loads(cache.read_text()) if cache.exists() else {}
    today = datetime.now(timezone.utc).date()
    last_attempt = data.get("last_attempt_at")
    if args.fetch or (args.daily and (not last_attempt or parse_ts(last_attempt).date() < today)):
        data = history.backfill(cfg, data)
        history.write_json(cache, data)
    if not data:
        parser.error(f"{cache} is missing. Run with --fetch first.")
    coverage = history.coverage(data, args.start, today)
    coverage_path = folder / "forecast-coverage.json"
    history.write_json(coverage_path, coverage)
    print(coverage_path)
    regional = None
    if args.regional_history:
        export = json.loads(args.regional_history.read_text())
        if export["server"] != data["server"]:
            parser.error("regional history belongs to another home server")
        regional = {(key, date.fromisoformat(day)): (mid, lo, hi)
                    for key, day, mid, lo, hi, servers in export["rows"] if servers >= 5 and 0 < lo <= mid <= hi}
    result = {"server": data["server"], "start": args.start.isoformat(),
              "regional_rows": len(regional) if regional is not None else None,
              "sale_fee": cfg.sales_fee, "target_roi": cfg.strategy.flip_min_roi,
              "outcome": "future daily quote, not an executed sale",
              "cohort": [{k: row[k] for k in ("key", "name", "section")} for row in data["series"]],
              "capture_errors": data.get("errors", []),
              "evaluation": [replay(data["series"], args.start, horizon, regional, cfg.sales_fee,
                                    cfg.strategy.flip_min_roi) for horizon in (1, 3)]}
    for row in result["evaluation"]:
        span = timedelta(days=row["horizon_days"])
        next_date = args.start
        independent = 0
        for fold in row["folds"]:
            decision = date.fromisoformat(fold["date"])
            if decision >= next_date:
                independent += 1
                next_date = decision + span
        key = str(row["horizon_days"])
        print(f'{key}-day label windows: {sum(item["label_windows"][key] > 0 for item in coverage["items"])} items')
        row["non_overlapping_forward_dates"] = independent
    output = folder / "forecast-replay.json"
    history.write_json(output, result)
    history.write_json(folder / "market-context.json", {
        "server": data["server"], "sections": market_context(data["series"], args.start, cfg.sales_fee),
        "replay": [{"days": row["horizon_days"], "forward_dates": row["non_overlapping_forward_dates"]}
                   for row in result["evaluation"]],
    })
    print(output)
    for row in result["evaluation"]:
        print(row["horizon_days"], "day horizon:", row["rows"], "test rows,", len(row["folds"]),
              "forward dates", row["median_abs_log_error"])


if __name__ == "__main__":
    main()
