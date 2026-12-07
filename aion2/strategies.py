"""Conservative trade screens from server asks and inferred listing turnover."""

from collections import defaultdict
from datetime import timedelta
from statistics import median

from .stats import parse_ts, quantile

WORLD_FEE = 0.20
LOOKBACK_DAYS = 7
MAX_OBSERVATION_GAP = timedelta(hours=8)
MIN_ACTIVE_DAYS = 3
MIN_EVENTS = 5
MAX_EVENTS_PER_DAY = 3


def liquidity(profile, fair, as_of):
    """Count repeat listing movements inside a broad regional price band.

    A listing can be withdrawn. Count observations, not units sold, and cap
    each day's contribution so a burst cannot dominate the turnover signal.
    """
    start = as_of - timedelta(days=LOOKBACK_DAYS)
    counts = dict(profile.listing_counts)
    observed = [stamp for stamp, price in profile.closes
                if price > 0 and counts.get(stamp) is not None and start <= stamp <= as_of]
    adjacent = {right for left, right in zip(observed, observed[1:])
                if timedelta() < right - left <= MAX_OBSERVATION_GAP}
    prices_by_day = defaultdict(list)
    outliers = 0
    for stamp, price in profile.trades.sales:
        if stamp not in adjacent:
            continue
        if not fair * 0.5 <= price <= fair * 1.5:
            outliers += 1
            continue
        prices_by_day[stamp.date()].append(price)
    days = len(prices_by_day)
    events = sum(min(len(prices), MAX_EVENTS_PER_DAY) for prices in prices_by_day.values())
    exit_price = quantile([median(prices) for prices in prices_by_day.values()], 0.25)
    return {"active_days": days, "events": events, "outliers": outliers, "exit": exit_price,
            "passes": days >= MIN_ACTIVE_DAYS and events >= MIN_EVENTS}


def screen(profiles, valuations, regional, item_rows, cfg, now, *, include_below_margin=False):
    """Rank one-unit value entries and server-to-World spreads after fees."""
    results = []
    for row in item_rows:
        key = row["item_key"]
        benchmark = regional.get(key)
        profile = profiles.get(key)
        ask = row["price"]
        stamp = row["captured_at"]
        if not benchmark or not profile or not ask or ask <= 0 or not stamp:
            continue
        as_of = parse_ts(stamp)
        if as_of < now - timedelta(hours=24):
            continue
        fair = benchmark["fair"]
        evidence = liquidity(profile, fair, as_of)
        trend = valuations.get(key, {})
        historical_exit = evidence["exit"]
        for kind, estimate, fee in (
            ("value", min(fair, historical_exit) if historical_exit is not None else fair, cfg.sales_fee),
            ("spread", min(benchmark["sale"], historical_exit) if historical_exit is not None else benchmark["sale"],
             WORLD_FEE),
        ):
            payout = estimate * (1 - fee)
            profit = payout - ask
            roi = profit / ask
            below_margin = roi < cfg.strategy.flip_min_roi
            if below_margin and not include_below_margin:
                continue
            flags = []
            if not evidence["passes"]:
                flags.append("Thin or unverified local turnover")
            if ask < fair * 0.5:
                flags.append("Entry below half of regional fair value")
            if kind == "value" and (trend.get("growth") or 0) <= -0.03:
                flags.append("Local price falling at least 3% per day")
            results.append({
                "kind": kind, "key": key, "name": profile.name, "entry": ask,
                "fair": fair, "target": estimate, "fee": fee, "profit": profit, "roi": roi,
                "buy_below": payout / (1 + cfg.strategy.flip_min_roi), "servers": benchmark["servers"],
                "liquidity": evidence, "flags": flags,
                "below_margin": below_margin,
            })
    return sorted(results, key=lambda row: (row["below_margin"], bool(row["flags"]), -row["profit"], row["key"]))
