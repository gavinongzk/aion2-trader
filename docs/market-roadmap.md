# Aion 2 Market Desk roadmap

The desk supports three decisions: buy what you need at a good price, sell at a profit after fees, and craft items people are likely to buy. Start with Hadala and a small cohort of liquid materials and consumables. Expand coverage when the data supports the same decisions elsewhere.

## Phase 0 — Current baseline

The app has personal buy targets, stock break-even prices, craft margin estimates, and a liquidity-screened strategy watchlist. The holding calculator shows the future sale price required to cover fees and can adjust a return for assumed basket inflation.

The first offline replay backfilled 24 items. The last quote beat every tested model across 42 one-day observations on two forward dates. The 72-hour test had no eligible forward dates. Keep the current screening rules as the baseline while gathering evidence for a forecasting model. [Research and first replay](game-economy-forecasting.md)

## Phase 1 — Reliable market history

**In progress.** The first 24 Hadala item IDs are frozen in [the cohort manifest](../aion2/forecast-cohort.json).
Run `python -m aion2.forecast --fetch` to backfill and inspect `reports/forecast-coverage.json`.
The refresh workflow is configured to preserve the six-hour cohort cache and refresh it once per UTC day.
Supabase's existing archive holds daily summaries. The phase-one coverage check uses the six-hour cache.

- Record market, faction, observation time, retrieval time, price, listing count, depth when available, and data source.
- Report coverage by item and day. Distinguish fresh listings, no listing, and unavailable data. Flag gaps and incomplete buckets.
- Keep Server Market quotes, direct World Market quotes if available, and regional Server Market proxies identifiable. Date the World Market launch, maintenance, rate changes, and major patches.

**Ready to continue when** a repeatable report shows which items have enough complete days for several independent 24- and 72-hour test windows. Put sparse items on the watchlist and retain their coverage history.

## Phase 2 — Fair value, liquidity, and inflation

**Implemented for the first cohort.** Strategies shows the latest matched daily price changes,
inferred cohort turnover, inflation-adjusted turnover change, and estimated fee sink. The offline
report keeps the daily series. Craft rows show available local turnover evidence and flag thin
or unknown demand. Direct World Market depth and verified sale outcomes remain gaps.

- Build a matched-item price index for the cohort and separate category indices. Keep item coverage visible and exclude the target item from its own category signal.
- Track inferred turnover in Kina and deflate it by the price index. Compare the same covered items over time. Keep tax sinks derived from turnover and the applicable fee visible as context. Actual money supply needs operator balance data.
- Use robust prices, depth, repeat listing movements across days, and polling-gap checks. Preserve anomalies for review. A spike can reflect a patch, thin supply, speculative demand, or manipulation.
- Apply the same evidence checks to craft outputs. Show input cost, break-even per output, competing supply, and output turnover. When demand is unclear, show the margin as an estimate and put the recipe on watch.

**Ready to continue when** every strategy or craft candidate exposes its price source, freshness, fee, available depth or turnover evidence, and reason to wait. Extreme prints and polling gaps must fail dedicated regression checks.

## Phase 3 — Forward replay for buy now and sell later

**In progress.** The offline report now shows per-date errors and a lower-quartile exit quote
calibrated on completed prior forward tests. The optional Supabase comparison tests prior-day
same-faction regional prices. The first sample gives two 24-hour test dates and zero 72-hour
test dates. Fee thresholds use later quotes for evaluation. Verified executions will come from
the shadow log.

- Compare the last eligible quote, trailing median or exponential smoothing, and the current strategy screen. Test a pooled autoregression with item lags, then add regional and category prices, turnover, and dated events in separate runs.
- Test additional features in order of availability: listing depth and time at price, supply changes at resets or events, ingredient cost versus output price, and faction-market price dispersion.
- Evaluate 24- and 72-hour forecasts using rolling dates and data available at each decision. Keep outcome windows out of training until they close. Compare median and conservative exit estimates, and report performance by liquidity and market regime.
- Score price error separately from trades. For trade replays keep fees, order size, exposure, and capital limits comparable. Track open inventory and time held, and distinguish inferred movements from verified fills.

**Ready to continue when** the replay compares like-for-like baselines across multiple forward periods and reports both improvements and failures. Retain the simpler rule wherever a model adds no repeatable benefit.

## Phase 4 — Shadow trading and hold rules

**Journal implemented locally.** Use `python -m aion2.shadow candidates` to get a key and a
strategy. Then use `python -m aion2.shadow track ITEM_KEY value` or `spread` to record the idea.
Add `--watch` to log a flagged or stale candidate. Add `--paid KINA` only when you already bought
one unit in game. The journal records the plan and schedules review at 24 and 72 hours.

Use `python -m aion2.shadow record POSITION_ID open --price KINA` to log a review, or record
`expired`, `withdrawn`, `sold --price KINA`, or `skipped` as appropriate. A sale requires a
recorded purchase and actual gross sale price. Optional `--inflation-percent` on a sale uses the
basket change over that holding period. An expired or withdrawn listing leaves the item in
inventory. Use `python -m aion2.shadow report` to see the event history, reviews and results.
The SQLite journal lives in `reports/shadow.sqlite3` and stays local.

- Record timestamped ideas with an entry cap, one-unit test size, fee, break-even, target exit, and a 24- and 72-hour review.
- Record manually verified listing outcomes where possible, including sold, expired, withdrawn, and still open. Test a separate fill probability model when enough confirmed examples exist.
- Compare candidates by realized after-fee profit, fill rate, inventory still open, capital-days, and inflation-adjusted return. Recheck live depth and sales evidence before holding longer.

**Ready to continue when** the shadow strategy improves over the existing screen on repeated forward periods with comparable risk and capital use. Keep cross-market opportunities as **Check World Market first** until direct price, depth, and fill evidence supports stronger guidance.

## Phase 5 — Release decision guidance

**Local guidance implemented.** Under **Strategies**, open an idea to see its exact maximum
entry, fee, break-even and minimum sale price for the target return. **Track on paper** adds it
to the local **Review queue** without recording an acquisition. The queue shows market, next
review, break-even, and exit target. Use **Record review** to save a live ask or market note
from the browser. Purchases and completed sales still require explicit CLI entries.
The market context displays replay coverage and warns on sparse
or stale basket inputs. Live actions still use the existing price and liquidity screen until
the forward and execution gates pass.

- Keep one action per row. **Buy if needed**, **Wait**, **Check World Market first**, **Test one unit**, **List above break-even**, or **Verify costs and demand**. Show what price or condition would change the action.
- Show the after-fee exit target, evidence quality, and next review for open positions. Retain stale-data and thin-market states. Release forecasts only for cohorts and horizons that meet the previous phase's criteria.
- Monitor drift after patches and market changes. Fall back to the rules and watchlist when capture quality, liquidity, or forward performance drops.

**Done when** each released recommendation can be traced to a recent quote, explicit cost and fee, and evidence for the exit. The app should give a clear wait action when those inputs are missing.
