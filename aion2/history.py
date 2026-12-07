"""Backfill and audit the fixed forecasting cohort from Aion2.Exchange."""

import json
import os
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .api import ApiError, Client
from .stats import parse_ts

COHORT = json.loads(Path(__file__).with_name("forecast-cohort.json").read_text())
BUCKET_HOURS = COHORT["bucket_hours"]


def write_json(path, value):
    """Publish complete JSON even if collection is interrupted."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{os.getpid()}.tmp")
    try:
        tmp.write_text(json.dumps(value, indent=2) + "\n")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def bucket_status(point):
    if not point or (point.get("samples") or 0) < 2:
        return "missing"
    if (point.get("close") or 0) > 0:
        return "priced"
    return "unlisted" if point.get("listings") == 0 else "missing"


def completed_points(series):
    end = parse_ts(series["range_end"]).date()
    return {parse_ts(p["ts"]): p for p in series["points"] if parse_ts(p["ts"]).date() < end}


def backfill(cfg, previous):
    if previous and previous.get("server") != COHORT["server"]:
        raise ValueError("Existing forecast history belongs to another server.")
    client = Client(cfg.base_url, COHORT["server"], max(1, cfg.delay_seconds), timeout=15, retries=1)
    old = {row["key"]: row for row in previous.get("series", [])}
    series, errors = [], []
    for item in COHORT["items"]:
        key = item["key"]
        saved = old.get(key)
        try:
            path = f"/items/{key}/prices"
            incoming = client.get(path, range="30d", bucket=f"{BUCKET_HOURS}h")
        except ApiError as exc:
            errors.append({"key": key, "error": str(exc)})
            if saved:
                series.append(saved)
            continue
        retrieved = datetime.now(timezone.utc).isoformat()
        points = completed_points(saved) if saved else {}
        for stamp, point in completed_points(incoming).items():
            if stamp not in points or bucket_status(points[stamp]) == "missing" and bucket_status(point) != "missing":
                points[stamp] = {**point, "retrieved_at": retrieved}
        end = max(parse_ts(v["range_end"]) for v in [incoming, saved] if v)
        series.append({**item, "range_end": end.isoformat(), "last_retrieved_at": retrieved,
                       "source": f"{cfg.base_url.rstrip('/')}{path}",
                       "points": [points[stamp] for stamp in sorted(points)]})
        print(f'{item["name"]}: {len(points)} completed buckets', flush=True)
    return {"server": COHORT["server"], "market": COHORT["market"], "region": COHORT["region"],
            "faction": COHORT["faction"], "bucket_hours": BUCKET_HOURS,
            "last_attempt_at": datetime.now(timezone.utc).isoformat(), "series": series, "errors": errors}


def coverage(data, start, today):
    """Classify expected UTC buckets and count usable label windows per item."""
    series = {row["key"]: row for row in data.get("series", [])}
    days = [start + timedelta(days=n) for n in range(max(0, (today - start).days))]
    output = []
    daily_totals = {d: Counter() for d in days}
    for item in COHORT["items"]:
        row = series.get(item["key"])
        points = completed_points(row) if row else {}
        counts = Counter()
        usable = set()
        for day in days:
            statuses = [
                bucket_status(points.get(datetime(day.year, day.month, day.day, hour, tzinfo=timezone.utc)))
                for hour in range(0, 24, BUCKET_HOURS)
            ]
            counts.update(statuses)
            daily_totals[day].update(statuses)
            if statuses.count("priced") >= 3:
                usable.add(day)
        horizons = {
            str(h): sum(all(day + timedelta(days=lag) in usable for lag in (-3, -1, h)) for day in usable)
            for h in (1, 3)
        }
        last_price = max((stamp for stamp, point in points.items() if bucket_status(point) == "priced"), default=None)
        output.append({**item, "buckets": {key: counts[key] for key in ("priced", "unlisted", "missing")},
                       "priced_days": len(usable), "label_windows": horizons,
                       "last_priced_bucket": last_price.isoformat() if last_price else None,
                       "last_retrieved_at": row.get("last_retrieved_at") if row else None})
    return {"server": COHORT["server"], "market": COHORT["market"], "region": COHORT["region"],
            "faction": COHORT["faction"], "from": start.isoformat(), "through": (today - timedelta(days=1)).isoformat(),
            "bucket_hours": BUCKET_HOURS, "items": output, "errors": data.get("errors", []),
            "daily_buckets": {day.isoformat(): {key: counts[key] for key in ("priced", "unlisted", "missing")}
                              for day, counts in daily_totals.items()}}
