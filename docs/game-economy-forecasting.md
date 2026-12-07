# Forecasting the Aion 2 market

Research note · 7 December 2026

**Recommendation.** Restore reliable capture first, then build an offline forecasting experiment. Compare a pooled autoregression with lagged predictors (ARX) against the last credible price and the current liquidity screen. Start with one- and three-day Server Market outcomes for liquid items. Treat estimated exit price and probability of a fill as separate questions. Keep World Market spreads on the watchlist until there is direct evidence of World prices and turnover.

## Lessons from other games

- **EVE Online.** CCP publishes money supply, production, and separate price indices alongside raw data. Its July 2026 report shows money supply and mineral prices declining while the module index continued rising. Aion 2 should likewise track sector prices separately from economy-wide activity. The comparable input is a price or turnover index where operator-level balance data are unavailable. [CCP Economic Council report](https://www.eveonline.com/news/view/monthly-economic-report-july-2026)
- **Old School RuneScape.** Scholten and colleagues studied volatility and inflation across 3,467 item-price series and used available volume data separately. Hogan-Hennessy and colleagues found that the Grand Exchange tax had little measurable effect on trade volume near the tax thresholds they studied, while the item sink raised luxury prices without reducing trade volume. Treat game updates as possible category-specific shifts and record both announcement and effective dates. Test any incremental forecasting value in Aion 2. [Price and volume study](https://arxiv.org/abs/1905.06721) · [Tax and item sink study](https://arxiv.org/abs/2210.07970)
- **Team Fortress 2.** Baumer and Kephart used a full log of barter transactions to construct price and activity measures. They found localized price bubbles associated with developer announcements. A spike can reflect genuine repricing or speculative demand. Preserve it for review, and make it earn influence through persistence and corroboration in independent markets. [Baumer and Kephart's study](https://escholarship.org/content/qt9vm4h78s/qt9vm4h78s_noSplash_dd8521c2a30f2580c47a94652f39f951.pdf)

## What the current Aion 2 data can support

The Hadala capture at **10:44 SGT on 7 December** contains **943 catalog items**, with no populated API units-sold or average-sale fields. Of 13 UTC dates with locally stored snapshot rows since 25 November, only **25 November and 7 December** contain positive prices. Including cached API histories, **zero items** have positive closes on three distinct dates in this period. Capture coverage is the immediate bottleneck. Track positive and fresh observations by item, market, and day before training. The regional benchmark uses server-market asks as a proxy and gives no direct observation of World Market exits. [Aion2.Exchange API](https://aion2.exchange/api/docs) · [Local collector](../aion2/collect.py) · [Regional benchmark](../aion2/compare.py) · [Trade inference](../aion2/trades.py)

A live spot check found a backfill path. The public Hadala history endpoint returned **57 positive six-hour price buckets** for Fine Orichalcum Ore over 14 days, with a quote on each UTC date from 25 November through 7 December. These are listing prices with listing counts. Start by testing backfill coverage for a fixed cohort of liquid materials and consumables, excluding the current incomplete bucket and recording the data source and retrieval timestamp. Coverage has been verified for one item. [Fine Orichalcum Ore history](https://aion2.exchange/api/items/610620014/prices?server=12510&range=14d&bucket=6h)

The existing three-day replay covers **8,964 overlapping windows across 547 items**. Median absolute log-price error was **0.145 for the history estimate** versus **0.134 for carrying the last price forward**. The replay reports a **+5.45%** median return for its buy signals, versus **+14.14%** when substituting median asks. Around **7.1%** of signals had no inferred sale, and the no-sale branch still constructs a hypothetical exit from a future ask. The replay also uses current demand and basket membership in places where historical availability needs to be reconstructed. Use these figures to diagnose the baseline. A live edge requires a point-in-time replay and better fill evidence. [Replay and benchmarks](../aion2/value.py) · [Economy basket](../aion2/economy.py)

## Minimum forecasting experiment

| Part | First version |
| --- | --- |
| Price target | Direct forecasts for the next 24 and 72 hours. Model the log ratio of the robust Server Market price proxy to a leave-one-server-out regional benchmark available at decision time. Convert the result back to Kina using that known benchmark. Estimate the median and a conservative lower quantile separately. |
| Baselines | Last eligible quote, trailing median or exponential smoothing, regional lower quartile, and the existing after-fee liquidity screen. Compare these with a pooled regularized ARX model across liquid items. Keep a separate result for the plain autoregressive model to measure what external inputs add. |
| Features | Lagged price gaps and volatility, listing depth and age when available, inferred movements across distinct days, time and reset effects, leave-one-item-out category inflation, cross-server price dispersion, and dated patch or event flags. Train with price and volume available at the time, using missingness and source-quality indicators. |
| Macro inputs | Track lagged price-basket inflation, inferred Kina turnover, and turnover after deflating by the basket. Report the estimated tax sink separately as turnover times the applicable fee. Balance stocks, net currency creation, and true velocity require operator telemetry. Spending can change with transaction activity even if the money stock stays flat. Keep overlapping features such as spending and estimated fee sink out of the same small model unless they prove incremental value. |
| Fill outcome | With confirmed fills, estimate the chance of selling within one and three days at a stated price and size. Start with a simple pooled logistic model by horizon. With snapshots only, track an explicitly labeled movement proxy and censor observation gaps. A follow-up window with reliable coverage and no observed movement is a different outcome from missing data. |

The regional gap is an input to test. Do not assume convergence, particularly across Server and World markets with different fees and unobserved World depth. Log price and lagged features make the first model interpretable and support straightforward rolling evaluation. Compare the price forecast and fill screen separately before combining them into a trading decision. [Hyndman and Athanasopoulos on dynamic regression](https://otexts.com/fpp3/dynamic-regression.html) · [Rolling forecasting origins](https://otexts.com/fpp3/tscv.html)

### Filter market noise before training

Keep raw observations and flag suspect samples using rules calibrated only on past data. Start with rolling medians and median absolute deviation in log-price space, a per-day observation cap, and rejection across long scrape gaps. Downweight isolated extreme prints and shallow quotes. Allow sustained shifts supported by independent servers, multiple days, or a known patch to establish a new baseline. Keep an explicit thin-data category. Record how often filters fire and what they exclude. A high print, missing listing, or burst cannot identify RMT from this feed. [Current strategy filters](../aion2/strategies.py) · [OSRS price and volume study](https://arxiv.org/abs/1905.06721)

### Decide whether the model earns a release

1. **Rebuild the replay.** Use rolling decision dates. Fit filters, scalers, baskets, item cohorts, and model cutoffs using only data available at each date. Purge training examples whose outcome windows overlap the evaluation period. Reconstruct the matching region and faction at each date. The legacy world-history helper pools every non-home server. Split at the World Market launch and assess later patches separately. Match baseline exposure, fees, order size, and capital limits. [Legacy helper](../aion2/value.py) · [Rolling forecasting origins](https://otexts.com/fpp3/tscv.html) · [Aion 2 World Market launch announcement](https://store.steampowered.com/news/app/3393110/view/675137971401261911)
2. **Score each objective.** Use log-price absolute error, quantile pinball loss, and coverage for price. Use Brier score and calibration for fill probabilities with confirmed outcomes. For trading, report after-fee P&L per attempted entry, actual fill fraction, capital-days, and inventory still open after 72 hours. Record zero realized P&L on unsold stock and show its marked inventory separately. Compare results by liquidity cohort and date blocks because the windows overlap. [M5 quantile evaluation](https://flora.insead.edu/fichiersti_wp/inseadwp2022/2022-21.pdf)
3. **Run it in shadow mode.** Timestamp each forecast, planned entry, exit, market, and evidence quality. Compare item lags alone with added regional and macro features. Collect a small set of manually verified trade outcomes. Promote a model only if it improves the matching baselines on multiple forward windows and does not hide inventory risk. Forecast World fills only after collecting direct World outcomes.

## First offline replay

`python -m aion2.forecast --fetch` backfills public six-hour history for the fixed 24-item Hadala
cohort in `aion2/forecast-cohort.json`. Run it without `--fetch` to replay the saved cohort. Outputs
are `reports/forecast-history.json`, `reports/forecast-coverage.json`, and `reports/forecast-replay.json`.
The original cohort was chosen by listing count on 7 December, so the retrospective test is
conditional on items active on that date. Use cohorts chosen at each historical decision date or frozen before a forward test
to assess selection bias. Daily prices require at least three eligible buckets and skip the
unfinished UTC day. The targets are daily listing prices. They do not simulate executions.

On 7 December the 24-item backfill produced 42 one-day test rows across two forward dates.
Median absolute log error was 0.0735 for the last quote, 0.0810 for the trailing median,
0.0998 for item lags, 0.0889 with matched-basket price indices, and 0.0899 after adding the
turnover proxy. The 72-hour replay had no eligible forward dates under the same training minimum.
Neither result supports making live buy recommendations from the model.

The first proxy sums a capped number of inferred listing movements at a representative price,
using one unit per movement. Its growth compares the same covered peers and subtracts the price
index change. Call it inferred cohort turnover. The feed leaves actual transaction sizes, cash
balances, and much of World Market activity unobserved.

Additional features to test separately include supply changes from events and resets, competing
listing depth and time at the current price, ingredient cost relative to output price, and
faction-market price dispersion. Review an open position against the item's own exit price and
liquidity. Rising aggregate prices or turnover alone give little evidence that a specific item
will clear its fee before your holding deadline.

## Phase 3 replay with regional prices

Run `python -m aion2.forecast --regional-history reports/forecast-regional-history.json` to include
the optional regional inputs. The read-only export contains the 24 cohort items' daily median,
25th percentile and 75th percentile from the nine other Asmodian Asia servers. It uses positive
prices, at least two listings per server, and at least five contributing servers per item and day.
The forecast consumes the previous day's archive row to avoid relying on same-day publication.
Historical archive publication timestamps are unavailable, so this remains a retrospective test.

The extended replay records each forward date separately. It calibrates a lower quote with
the 25th percentile of at least 20 out-of-sample residuals whose outcomes had already closed.
It scores pinball loss and coverage, and counts when the lower quote could clear the configured
fee and minimum return. The later daily quote is the diagnostic outcome. It gives no evidence
that an order at that price would have filled.

For the 26 November–6 December sample, the optional regional model had one-day median absolute
log error of 0.0935, compared with 0.0735 for the last quote. Conservative quote diagnostics had
21 rows on one date. The 72-hour horizon still had zero test dates. These results leave the
current live trading rules as the baseline.
