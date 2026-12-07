"""Local shadow trading journal. Run python -m aion2.shadow --help."""

import argparse
import json
import math
import sqlite3
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import config
from .stats import parse_ts

SCHEMA = """
CREATE TABLE IF NOT EXISTS positions (
    id INTEGER PRIMARY KEY,
    server INTEGER NOT NULL,
    kind TEXT NOT NULL,
    item_key INTEGER NOT NULL,
    opened_at TEXT NOT NULL,
    market_as_of TEXT NOT NULL,
    idea TEXT NOT NULL,
    paid REAL,
    state TEXT NOT NULL DEFAULT 'open',
    closed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_position
ON positions (server, kind, item_key) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    position_id INTEGER NOT NULL REFERENCES positions(id),
    recorded_at TEXT NOT NULL,
    state TEXT NOT NULL,
    quote REAL,
    inflation REAL,
    note TEXT NOT NULL
);
"""


def connect(path):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript(SCHEMA)
    return conn


def positive(value):
    return value is not None and math.isfinite(value) and value > 0


def track(conn, snapshot, key, kind, now, paid=None, watch=False):
    idea = next((row for row in snapshot.get("strategies", [])
                 if row["kind"] == kind and row["key"] == key), None)
    if idea is None:
        raise ValueError("Item and strategy not found in the current strategy report.")
    stamp = snapshot.get("market_as_of")
    if not stamp:
        raise ValueError("Strategy snapshot has no market timestamp.")
    old = not timedelta() <= now - parse_ts(stamp) <= timedelta(hours=24)
    if not watch and (idea["flags"] or old):
        raise ValueError("Flagged or stale idea. Use --watch to record it as a watchlist observation.")
    if paid is not None and not positive(paid):
        raise ValueError("Entry price must be positive and finite.")
    with conn:
        row = conn.execute("""INSERT INTO positions (server, kind, item_key, opened_at, market_as_of, idea, paid)
                              VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id""",
                           (snapshot["home_id"], kind, key, now.isoformat(), stamp, json.dumps(idea), paid)).fetchone()
    return row["id"]


def record(conn, position_id, state, now, quote=None, inflation=None, note=""):
    if state not in {"open", "sold", "expired", "withdrawn", "skipped"}:
        raise ValueError("Unknown outcome.")
    if quote is not None and not positive(quote):
        raise ValueError("Quote must be positive and finite.")
    if inflation is not None and (state != "sold" or not math.isfinite(inflation) or inflation <= -1):
        raise ValueError("Inflation only applies to sales and must be greater than -100%.")
    with conn:
        # Acquire the write lock before checking the position so concurrent outcomes cannot both close it.
        conn.execute("BEGIN IMMEDIATE")
        trade = conn.execute("SELECT * FROM positions WHERE id=?", (position_id,)).fetchone()
        if trade is None or trade["closed_at"] is not None:
            raise ValueError("Open position not found.")
        prior = conn.execute("SELECT recorded_at FROM events WHERE position_id=? ORDER BY id DESC LIMIT 1",
                             (position_id,)).fetchone()
        if now < parse_ts(prior["recorded_at"] if prior else trade["opened_at"]):
            raise ValueError("Outcome cannot precede the latest journal entry.")
        if state == "sold" and (trade["paid"] is None or quote is None):
            raise ValueError("A sale requires a recorded purchase and actual gross sale price.")
        if state == "skipped" and trade["paid"] is not None:
            raise ValueError("An acquired unit remains inventory until a sale is recorded.")
        stamp = now.isoformat()
        conn.execute("INSERT INTO events (position_id, recorded_at, state, quote, inflation, note) VALUES (?, ?, ?, ?, ?, ?)",
                     (position_id, stamp, state, quote, inflation, note))
        conn.execute("UPDATE positions SET state=?, closed_at=? WHERE id=?",
                     (state, stamp if state in ("sold", "skipped") else None, position_id))


def summarize(positions):
    acquired = [row for row in positions if not row["paper"]]
    fills = sum(row["state"] == "sold" for row in acquired)
    return {
        "paper_positions": len(positions) - len(acquired), "acquired_units": len(acquired),
        "user_recorded_sales": fills, "sale_share_of_acquired": fills / len(acquired) if acquired else None,
        "open_inventory": len(acquired) - fills,
        "open_inventory_cost": sum(row["paid"] for row in acquired if row["state"] != "sold"),
        "realized_profit": sum(row["realized_profit"] or 0 for row in acquired),
        "capital_days": sum(row["capital_days"] for row in acquired),
    }


def report(conn, now):
    events = defaultdict(list)
    with conn:
        # Read both tables from the same snapshot while an outcome may be recorded.
        conn.execute("BEGIN")
        for event in conn.execute("SELECT * FROM events ORDER BY id"):
            events[event["position_id"]].append(dict(event))
        rows = conn.execute("SELECT * FROM positions ORDER BY id").fetchall()
    positions = []
    for row in rows:
        idea = json.loads(row["idea"])
        opened = parse_ts(row["opened_at"])
        end = parse_ts(row["closed_at"]) if row["closed_at"] else now
        paid = row["paid"]
        timeline = events[row["id"]]
        event = timeline[-1] if timeline else None
        sale = event["quote"] if row["state"] == "sold" else None
        net = sale * (1 - idea["fee"]) - paid if sale is not None else None
        inflation = event["inflation"] if sale is not None else None
        reviews = [opened + timedelta(hours=h) for h in (24, 72)]
        last_review = parse_ts(event["recorded_at"]) if event else opened
        next_review = next((stamp.isoformat() for stamp in reviews if stamp > last_review), None)
        positions.append({
            "id": row["id"], "server": row["server"], "kind": row["kind"], "key": row["item_key"],
            "name": idea["name"], "opened_at": row["opened_at"], "market_as_of": row["market_as_of"],
            "state": row["state"], "watch_flags": idea["flags"], "paper": paid is None, "quantity": 1,
            "stale_at_entry": opened - parse_ts(row["market_as_of"]) > timedelta(hours=24),
            "paid": paid, "quoted_entry": idea["entry"], "entry_cap": idea["buy_below"],
            "break_even": math.ceil((idea["entry"] if paid is None else paid) / (1 - idea["fee"])),
            "target_exit": idea["target"], "fee": idea["fee"], "gross_sale": sale, "realized_profit": net,
            "real_return": (1 + net / paid) / (1 + inflation) - 1 if inflation is not None else None,
            "capital_days": paid * max(0, (end - opened).total_seconds()) / 86400 if paid is not None else 0,
            "review_24h": reviews[0].isoformat(), "review_72h": reviews[1].isoformat(),
            "next_review": next_review if not row["closed_at"] else None,
            "review_overdue": bool(not row["closed_at"] and next_review and parse_ts(next_review) <= now),
            "events": timeline,
        })
    return {"positions": positions, "summary": summarize(positions),
            "by_strategy": {kind: summarize([row for row in positions if row["kind"] == kind])
                            for kind in ("value", "spread")}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="config.toml")
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("track", help="record one candidate from compare.json")
    add.add_argument("key", type=int)
    add.add_argument("kind", choices=["value", "spread"])
    add.add_argument("--paid", type=float, help="actual price paid for one unit; omit for paper tracking")
    add.add_argument("--watch", action="store_true", help="allow tracking a flagged or stale idea")
    add.add_argument("--snapshot", help="expected comparison generation timestamp")
    event = commands.add_parser("record", help="log an observed listing outcome or review")
    event.add_argument("id", type=int)
    event.add_argument("state", choices=["open", "sold", "expired", "withdrawn", "skipped"])
    event.add_argument("--price", type=float, help="actual gross sale price for sold; optional observed quote otherwise")
    event.add_argument("--inflation-percent", type=float, help="basket price change over the holding period")
    event.add_argument("--note", default="")
    commands.add_parser("candidates", help="show candidate IDs, limits, and watch flags from the latest report")
    commands.add_parser("report", help="show positions, review times and realized results as JSON")
    args = parser.parse_args()
    folder = Path(config.load(args.config).reports)
    folder.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    try:
        with closing(connect(folder / "shadow.sqlite3")) as conn:
            if args.command in {"track", "candidates"}:
                snapshot = json.loads((folder / "compare.json").read_text())
                if args.command == "track":
                    if args.snapshot and args.snapshot != snapshot["generated_at"]:
                        raise ValueError("The market snapshot changed. Reload the desk and try again.")
                    print(track(conn, snapshot, args.key, args.kind, now, args.paid, args.watch))
                else:
                    fields = ("key", "kind", "name", "entry", "buy_below", "target", "flags")
                    ideas = [{field: row[field] for field in fields} for row in snapshot.get("strategies", [])]
                    print(json.dumps({"market_as_of": snapshot.get("market_as_of"), "ideas": ideas}, indent=2))
            elif args.command == "record":
                inflation = args.inflation_percent / 100 if args.inflation_percent is not None else None
                record(conn, args.id, args.state, now, args.price, inflation, args.note)
                print(f"Recorded {args.state} for position {args.id}")
            else:
                print(json.dumps(report(conn, now), indent=2))
    except sqlite3.IntegrityError as exc:
        parser.error(f"Position could not be recorded: {exc}")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
