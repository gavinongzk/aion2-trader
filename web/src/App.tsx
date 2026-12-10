import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, ChevronRight, Clock3, ExternalLink, Hammer, RefreshCw, Search, Server, ShoppingBag, Store, TrendingUp, Waypoints } from 'lucide-react'

import { HoldingsTable } from '@/components/holdings-table'
import { RecipeBook } from '@/components/recipe-book'
import { TooltipProvider } from '@/components/ui/tooltip'
import { count, kina, loadComparison, refreshComparison, sectionLabel, type Comparison, type StrategyIdea } from '@/lib/data'
import { WORLD_FEE, craftReturn, personalBuy, purchaseAction } from '@/lib/opportunities'
import './market.css'

const ItemDetail = lazy(() => import('@/components/item-detail').then((module) => ({ default: module.ItemDetail })))

const modes = {
  buy: { name: 'Buy for use', icon: ShoppingBag, title: 'Market listings', note: 'Compare current asks with your target prices.' },
  sell: { name: 'Sell for profit', icon: TrendingUp, title: 'Resale desk', note: 'Value your holdings and compare resale opportunities after fees.' },
  craft: { name: 'Craft for profit', icon: Hammer, title: 'Crafting', note: 'Check whether your recipe is worth making at current prices.' },
  strategies: { name: 'Strategies', icon: Waypoints, title: 'Trading strategies', note: 'Screen discounted buys and cross-market spreads for turnover and profit.' },
} as const
type Mode = keyof typeof modes

const units = (value: number | null | undefined) => value == null ? '—' : kina(value)
const percent = (value: number | null) => value == null ? '—' : `${(value * 100).toFixed(1)}%`
const delta = (value: number | null) => value == null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${kina(Math.abs(value))}`
const date = (value: string) => new Date(value).toLocaleString('en-SG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Singapore' })
const stale = (value: string) => Date.now() - Date.parse(value) > 24 * 60 * 60 * 1000
const tone = (value: number | null) => value == null || value === 0 ? undefined : value > 0 ? 'positive' : 'negative'

export default function App() {
  const [data, setData] = useState<Comparison | null>(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(true)
  const [mode, setMode] = useState<Mode>('buy')
  const [selected, setSelected] = useState<number | null>(null)
  const requestPending = useRef(false)

  const load = useCallback(async (refresh = false) => {
    if (requestPending.current) return
    requestPending.current = true
    setRefreshing(true)
    try {
      setData(await (refresh ? refreshComparison() : loadComparison()))
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      requestPending.current = false
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0)
    let collectedAt = Date.now()
    const snapshots = window.setInterval(() => {
      if (requestPending.current) return
      const collect = import.meta.env.DEV && Date.now() - collectedAt >= 3_600_000
      if (collect) collectedAt = Date.now()
      void load(collect)
    }, 60_000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(snapshots)
    }
  }, [load])

  const home = data?.servers.find((server) => server.id === data.home_id)
  const stamp = data?.market_as_of ?? data?.generated_at
  const item = data?.buy.find((entry) => entry.key === selected)
  const details = selected != null && item && data
  const oldMarket = !stamp || stale(stamp)

  return (
    <TooltipProvider delayDuration={100}>
      <div className="market">
        <header className="market-header">
          <div className="market-brand"><span className="market-brand-icon"><Store size={19} /></span><span>Aion 2 <strong>Market Desk</strong></span></div>
          <div className="market-meta">
            {stamp && <span className={oldMarket ? 'market-feed market-stale' : 'market-feed'}><Clock3 size={14} />
              {oldMarket ? 'Stale snapshot' : 'Snapshot'} · {date(stamp)} SGT
            </span>}
            {home && <span className="market-server"><Server size={15} /><strong>{home.name}</strong><span>{data?.region} · {home.faction}</span></span>}
            {import.meta.env.DEV && (
              <button className="market-button" onClick={() => void load(true)} disabled={refreshing}>
                <RefreshCw size={15} /> {refreshing ? 'Refreshing…' : 'Refresh prices'}
              </button>
            )}
          </div>
        </header>
        <div className="market-shell">
          <nav className="market-nav" aria-label="Trading workflow">
            {(Object.keys(modes) as Mode[]).map((key) => {
              const { icon: Icon, name } = modes[key]
              return <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)}><Icon size={18} />{name}</button>
            })}
          </nav>
        <main className="market-main">
          <div className="market-intro">
            <div>
              <h1>{modes[mode].title}</h1>
              <p>{modes[mode].note}</p>
            </div>
          </div>
          {error && <div className="market-alert" role="alert">
            <p>{data ? 'Refresh failed. Showing the last loaded snapshot.' : 'Could not load market data.'} {error}</p>
            {!data && <button className="market-button" onClick={() => void load()} disabled={refreshing}>Retry</button>}
          </div>}
          {!data && !error && <p role="status">Loading market data…</p>}
          {data && mode === 'buy' && <>
            {home && <dl className="market-kpis">
              <div><dt>Listed items</dt><dd>{count(home.items)}</dd></div>
              <div><dt>Active listings</dt><dd>{count(home.listings)}</dd></div>
              <div><dt>Servers compared</dt><dd>{count(data.servers.length)}</dd></div>
            </dl>}
            <BuyDesk data={data} select={setSelected} oldMarket={oldMarket} />
          </>}
          {data && mode === 'sell' && <SellDesk data={data} select={setSelected} oldMarket={oldMarket} />}
          {data && mode === 'craft' && <>
            <RecipeBook data={data} />
            <CraftDesk data={data} oldMarket={oldMarket} />
          </>}
          {data && mode === 'strategies' && <StrategyDesk data={data} oldMarket={oldMarket} />}
          <footer className="market-footer">
            <span>Prices in Kina{data ? ` · Server fee ${percent(data.model.fee)} · World fee ${percent(WORLD_FEE)}` : ''}</span>
            <div>
              <a href="https://aion2.exchange/" target="_blank" rel="noreferrer">Aion2.Exchange <ExternalLink size={13} /></a>
              <a href="https://questlog.gg/aion-2/en/auction-house?server=2510" target="_blank" rel="noreferrer">Questlog auction house (2510) <ExternalLink size={13} /></a>
            </div>
          </footer>
        </main>
        </div>
      </div>
      {details && <Suspense fallback={<p className="market-loading" role="status">Loading item details…</p>}>
        <ItemDetail valuation={item} item={data.items.find((entry) => entry.key === item.key)}
          servers={new Map(data.servers.map((server) => [server.id, server]))}
          homeId={data.home_id} fee={data.model.fee} regional={data.regional?.[item.key]} onClose={() => setSelected(null)} />
      </Suspense>}
    </TooltipProvider>
  )
}

function SearchBox({ value, setValue, label }: { value: string; setValue: (value: string) => void; label: string }) {
  return <label className="market-search"><Search size={17} /><input type="search" aria-label={label}
    placeholder={label} value={value} onChange={(event) => setValue(event.target.value)} /></label>
}

function SaleMarket({ world, setWorld }: { world: boolean; setWorld: (value: boolean) => void }) {
  return <select aria-label="Sale market" value={world ? 'world' : 'server'} onChange={(event) => setWorld(event.target.value === 'world')}>
    <option value="world">World Market · 20% fee</option><option value="server">Server Market</option>
  </select>
}

function BuyDesk({ data, select, oldMarket }: { data: Comparison; select: (key: number) => void; oldMarket: boolean }) {
  const [query, setQuery] = useState('')
  const [section, setSection] = useState('')
  const [filter, setFilter] = useState('listed')
  const sections = [...new Set(data.buy.map((item) => item.section ?? 'other'))].sort()
  const rows = data.buy.map((item) => ({ item, ...personalBuy(item, data.regional?.[item.key]) }))
    .filter(({ item, target }) => (!section || (item.section ?? 'other') === section)
      && item.name.toLowerCase().includes(query.trim().toLowerCase())
      && (filter === 'all' || (item.now != null && (filter === 'listed' || (target != null && item.now <= target)))))
    .sort((a, b) => (b.savings ?? -Infinity) - (a.savings ?? -Infinity) || a.item.name.localeCompare(b.item.name))

  return <section className="market-panel" aria-labelledby="buy-heading">
    <div className="market-panel-head">
      <div><h2 id="buy-heading">Purchase prices</h2><p>Check the live listing against your buy target. The target is 10% below fair value.</p></div>
      <div className="market-controls">
        <SearchBox value={query} setValue={setQuery} label="Search items" />
        <select aria-label="Item category" value={section} onChange={(event) => setSection(event.target.value)}>
          <option value="">All categories</option>
          {sections.map((key) => <option key={key} value={key}>{sectionLabel(key)}</option>)}
        </select>
        <select aria-label="Purchase filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="listed">Currently listed</option><option value="deals">10%+ below reference</option><option value="all">All valued items</option>
        </select>
      </div>
    </div>
    <div className="market-scroll" role="region" aria-label="Purchase prices" tabIndex={0}>
      <table className="market-table">
        <thead><tr><th scope="col">Item and action</th><th scope="col">Server ask</th><th scope="col">Fair value</th><th scope="col">Savings</th></tr></thead>
        <tbody>{rows.map(({ item, reference, savings, basis, target }) => <tr key={item.key}>
          <td><button className="market-item" onClick={() => select(item.key)}>{item.name}<ChevronRight size={15} /></button>
            <div className="market-decision">{purchaseAction(item, reference, target, oldMarket)}</div>
            {target != null && <small>Buy at or below {count(target)} Kina</small>}
            <small>{sectionLabel(item.section)}</small></td>
          <td>{units(item.now)}</td><td>{units(reference)}<small>{basis}</small></td>
          <td className={tone(savings)}>{savings != null && savings > 0 && <ArrowDownRight size={15} />}{percent(savings)}</td>
        </tr>)}
        {!rows.length && <tr><td colSpan={4} className="market-empty">No matching prices. Try a different category or purchase filter.</td></tr>}</tbody>
      </table>
    </div>
    <div className="market-panel-foot" aria-live="polite">{count(rows.length)} {rows.length === 1 ? 'item' : 'items'}</div>
  </section>
}

const resaleStatuses = {
  all: 'All items',
  pass: 'Passes screen',
  watch: 'Watch',
  low: 'Below target return',
  missing: 'Insufficient evidence',
  unlisted: 'No listing',
  stale: 'Stale snapshot',
} as const
type ResaleStatus = Exclude<keyof typeof resaleStatuses, 'all'>
type ResaleItem = NonNullable<Comparison['resale_items']>[number]

function resaleStatus(row: StrategyIdea, oldMarket: boolean): ResaleStatus {
  if (oldMarket) return 'stale'
  if (row.below_margin) return 'low'
  return row.flags.length ? 'watch' : 'pass'
}

function SellDesk({ data, select, oldMarket }: { data: Comparison; select: (key: number) => void; oldMarket: boolean }) {
  const [view, setView] = useState<'holdings' | 'flips'>('holdings')
  const [query, setQuery] = useState('')
  const [world, setWorld] = useState(true)
  const [status, setStatus] = useState<keyof typeof resaleStatuses>('all')
  const fee = world ? WORLD_FEE : data.model.fee
  const regional = data.regional ?? {}
  const evaluated = (data.resale ?? data.strategies ?? []).filter((entry) => entry.kind === (world ? 'spread' : 'value'))
  const keys = new Set(evaluated.map((row) => row.key))
  const matches = (name: string, rowStatus: ResaleStatus) =>
    (status === 'all' || status === rowStatus) && name.toLowerCase().includes(query.trim().toLowerCase())
  const rows = evaluated.filter((row) => matches(row.name, resaleStatus(row, oldMarket)))
  const others = (data.resale_items ?? data.buy).filter((item) => !keys.has(item.key))
    .map((item) => ({ ...item, status: (item.now == null ? 'unlisted' : oldMarket ? 'stale' : 'missing') as ResaleStatus }))
    .filter((item) => matches(item.name, item.status))
    .sort((a, b) => a.name.localeCompare(b.name))
  const total = rows.length + others.length
  return <section className="market-panel">
    <div className="market-panel-head">
      <div className="market-switch" aria-label="Selling view" role="group">
        <button aria-pressed={view === 'holdings'} onClick={() => setView('holdings')}>My stock</button>
        <button aria-pressed={view === 'flips'} onClick={() => setView('flips')}>Buy to resell</button>
      </div>
      <div className="market-controls">
        {view === 'flips' && <SearchBox value={query} setValue={setQuery} label="Search resale ideas" />}
        {view === 'flips' && <select aria-label="Resale status" value={status}
          onChange={(event) => setStatus(event.target.value as keyof typeof resaleStatuses)}>
          {Object.entries(resaleStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>}
        <SaleMarket world={world} setWorld={setWorld} />
      </div>
    </div>
    <div hidden={view !== 'holdings'} className="market-holdings">
      <p className="mb-3 text-sm text-muted-foreground">Enter what you own and what you paid. Check the live sale price against your break-even price before listing.</p>
      <HoldingsTable items={data.buy} fee={fee} regional={world ? regional : undefined} onSelect={(item) => select(item.key)} />
    </div>
    {view === 'flips' && <>
      <p className="market-panel-foot" aria-live="polite">{count(total)} {total === 1 ? 'item' : 'items'}</p>
      <StrategyTable rows={rows} others={others} oldMarket={oldMarket} empty="No items match these filters." />
    </>}
    {world && <p className="market-panel-foot">{view === 'flips'
      ? 'The screen caps the regional sale estimate with turnover evidence. Check the World listing price and depth in game.'
      : 'Stock estimates use the lower quartile of regional server asks, less the 20% fee.'}</p>}
  </section>
}

function StrategyDesk({ data, oldMarket }: { data: Comparison; oldMarket: boolean }) {
  const [kind, setKind] = useState<StrategyIdea['kind']>('spread')
  const [query, setQuery] = useState('')
  const [showWatch, setShowWatch] = useState(false)
  const [journal, setJournal] = useState<JournalPosition[] | null>(null)
  const [journalMessage, setJournalMessage] = useState('')
  const [pending, setPending] = useState(false)
  async function loadJournal(signal?: AbortSignal) {
    const response = await fetch(`${import.meta.env.BASE_URL}shadow-journal`, { signal, cache: 'no-store' })
    if (!response.ok) throw new Error('Could not load the local journal.')
    const report: { positions: JournalPosition[] } = await response.json()
    if (!signal?.aborted) setJournal(report.positions)
  }
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const request = new AbortController()
    void loadJournal(request.signal).catch((error: Error) => {
      if (!request.signal.aborted) setJournalMessage(error.message)
    })
    return () => request.abort()
  }, [])

  async function trackPaper(row: StrategyIdea) {
    setPending(true)
    setJournalMessage('')
    try {
      const params = new URLSearchParams({ key: String(row.key), kind: row.kind, snapshot: data.generated_at })
      const response = await fetch(`${import.meta.env.BASE_URL}shadow-journal?${params}`, { method: 'POST' })
      if (!response.ok) throw new Error(await response.text() || 'Could not track this idea.')
      const id: number = await response.json()
      await loadJournal()
      setJournalMessage(`Paper position ${id} added. No purchase recorded.`)
    } catch (error) {
      setJournalMessage(error instanceof Error ? error.message : 'Could not track this idea.')
    } finally {
      setPending(false)
    }
  }
  const ideas = data.strategies?.filter((row) => row.kind === kind && row.name.toLowerCase().includes(query.trim().toLowerCase()))
  const watchCount = ideas?.filter((row) => row.flags.length > 0).length ?? 0
  return <section className="market-panel">
    <div className="market-panel-head">
      <div className="market-switch" role="group" aria-label="Strategy">
        <button aria-pressed={kind === 'spread'} onClick={() => setKind('spread')}>Server → World</button>
        <button aria-pressed={kind === 'value'} onClick={() => setKind('value')}>Value entries</button>
      </div>
      <div className="market-controls">
        <SearchBox value={query} setValue={setQuery} label="Search strategies" />
        <label className="market-check"><input type="checkbox" checked={showWatch}
          onChange={(event) => setShowWatch(event.target.checked)} /> Include watchlist ({watchCount})</label>
      </div>
    </div>
    <StrategyTable rows={ideas?.filter((row) => showWatch || !row.flags.length)} oldMarket={oldMarket}
      track={import.meta.env.DEV && journal != null ? (row) => {
        const tracked = journal.some((position) => position.server === data.home_id && position.key === row.key
          && position.kind === row.kind && !['skipped', 'sold'].includes(position.state))
        return <button className="market-button mt-2" disabled={pending || tracked}
          onClick={() => void trackPaper(row)}>{tracked ? 'In journal' : 'Track on paper'}</button>
      } : undefined} />
    <div className="market-panel-foot">
      <p>{kind === 'spread' ? 'Check the World Market sale price and competing listings first. Then check the Server Market entry price.'
        : 'Check the current ask and competing listings. Test one unit if the projected sale still clears your return target.'}</p>
      <p>Review open positions after 24 hours and again by 72 hours. Recheck break-even, current listings, and turnover before holding longer.</p>
      <p>Eligible ideas need at least five in-range inferred listing movements across three days in the last week. Prices outside 50–150% of regional fair value are excluded. World turnover is unavailable.</p>
      <p>Live actions use price and liquidity rules. Forecasts are evaluated offline.</p>
    </div>
    {import.meta.env.DEV && <div className="market-panel-foot">
      <div className="market-controls">
        <h2 className="text-base font-semibold">Review queue</h2>
        <button className="market-button" onClick={() => {
          setJournalMessage('')
          void loadJournal().catch((error: Error) => setJournalMessage(error.message))
        }}>Reload journal</button>
      </div>
      {journalMessage && <p role="status">{journalMessage}</p>}
      <ReviewQueue positions={journal?.filter((row) => row.server === data.home_id)} reload={loadJournal} />
    </div>}
    <MarketContext server={data.home_id} />
    <HoldScenario fee={kind === 'spread' ? WORLD_FEE : data.model.fee} />
  </section>
}

interface JournalPosition {
  id: number
  key: number
  server: number
  kind: StrategyIdea['kind']
  name: string
  state: string
  paper: boolean
  break_even: number
  target_exit: number
  next_review: string | null
  review_overdue: boolean
}

function ReviewQueue({ positions, reload }: { positions?: JournalPosition[]; reload: () => Promise<void> }) {
  const active = positions?.filter((row) => row.state !== 'sold' && row.state !== 'skipped') ?? []
  if (!active.length) return <p className="mt-2">{positions ? 'Open a strategy row and select Track on paper to start observing it.' : 'Journal data unavailable.'}</p>
  return <ul className="mt-3 grid gap-3">
    {active.map((row) => <li key={row.id}>
      <div className="font-semibold">{row.name} · {row.paper ? 'Paper' : 'Owned'} · {row.kind === 'spread' ? 'World Market' : 'Server Market'}</div>
      <div>{row.review_overdue ? 'Review due now · ' : ''}
        {row.next_review ? `Next review ${date(row.next_review)} SGT` : 'Review whether to keep holding'}
        {' · '}Break-even {count(row.break_even)} · Target {units(row.target_exit)} Kina</div>
      <ReviewForm id={row.id} reload={reload} />
    </li>)}
  </ul>
}

function ReviewForm({ id, reload }: { id: number; reload: () => Promise<void> }) {
  const [price, setPrice] = useState('')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    setMessage('')
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}shadow-journal?review=${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ price: price === '' ? null : Number(price), note }),
      })
      if (!response.ok) throw new Error(await response.text() || 'Could not save review.')
      setPrice('')
      setNote('')
      setMessage('Review saved.')
      try { await reload() } catch { setMessage('Review saved. Reload the journal to see the updated schedule.') }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save review.')
    } finally {
      setSaving(false)
    }
  }
  return <details className="market-disclosure mt-2">
    <summary>Record review</summary>
    <form className="market-controls mt-2" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <label className="market-search">Live ask <input type="number" min="1" step="1" value={price}
        onChange={(event) => setPrice(event.target.value)} /></label>
      <label className="market-search">Market note <input maxLength={500} value={note}
        onChange={(event) => setNote(event.target.value)} /></label>
      <button className="market-button" type="submit" disabled={saving || (!price && !note.trim())}>Save review</button>
    </form>
    {message && <p role="status">{message}</p>}
  </details>
}

interface MarketDay {
  day: string
  matched: number
  turnover_items: number
  inflation: number | null
  turnover: number | null
  fee_proxy: number | null
  real_turnover_change: number | null
}

function MarketContext({ server }: { server: number }) {
  const [market, setMarket] = useState<{
    server: number
    sections: Record<string, MarketDay[]>
    replay?: { days: number; forward_dates: number }[]
  } | null>(null)
  useEffect(() => {
    const request = new AbortController()
    fetch(`${import.meta.env.BASE_URL}market-context.json`, { signal: request.signal })
      .then((response) => response.ok ? response.json() : null)
      .then(setMarket, () => {})
    return () => request.abort()
  }, [])
  if (market?.server !== server) return null
  const latest = market.sections.all.at(-1)
  if (!latest) return null
  return <details className="market-panel-foot market-disclosure">
    <summary>Inflation and turnover</summary>
    <p>Day ending {latest.day} UTC. Changes use items priced on both days.</p>
    {(latest.inflation == null || Date.now() - Date.parse(`${latest.day}T00:00:00Z`) > 3 * 86_400_000) &&
      <p className="market-stale">Recent basket coverage is thin or stale. Check current item prices and depth in game.</p>}
    <ul>
      <li>Basket price change {percent(latest.inflation)} · {latest.matched} matched items</li>
      {['materials', 'consumables'].map((section) => {
        const day = market.sections[section].find((row) => row.day === latest.day)
        return <li key={section}>{sectionLabel(section)} {percent(day?.inflation ?? null)} · {day?.matched ?? 0} matched items</li>
      })}
      <li>Inferred turnover {units(latest.turnover)} Kina · {latest.turnover_items} matched items with counts</li>
      <li>Inflation-adjusted turnover change {percent(latest.real_turnover_change)}</li>
      <li>Estimated fee sink on inferred turnover {units(latest.fee_proxy)} Kina</li>
    </ul>
    <p>Turnover estimates use inferred listing movements. Before holding longer, recheck the item’s own price, competing supply, and recent moves.</p>
    {market.replay && <p>Forecast replay · {market.replay.map((row) => `${row.days * 24}h: ${row.forward_dates} independent test dates`).join(' · ')}. Live guidance uses the price and liquidity screen.</p>}
  </details>
}

function HoldScenario({ fee }: { fee: number }) {
  const [entryText, setEntryText] = useState('')
  const [exitText, setExitText] = useState('')
  const [inflationText, setInflationText] = useState('')
  const entry = Number(entryText)
  const exit = Number(exitText)
  const validEntry = Number.isFinite(entry) && entry > 0
  const validExit = Number.isFinite(exit) && exit > 0
  const breakEven = validEntry ? Math.ceil(entry / (1 - fee)) : null
  const profit = validEntry && validExit ? exit * (1 - fee) - entry : null
  const inflation = Number(inflationText) / 100
  const realReturn = profit != null && inflationText.trim() && Number.isFinite(inflation) && inflation > -1
    ? (1 + profit / entry) / (1 + inflation) - 1 : null
  return <details className="market-panel-foot market-disclosure">
    <summary>Check a buy-now, sell-later scenario</summary>
    <p>Enter your buy price and an assumed future sale price per unit. Add basket inflation over the same holding period to see the change in purchasing power.</p>
    <div className="market-controls mt-3">
      <label className="market-search">Buy price <input type="number" min="1" step="1" value={entryText} onChange={(event) => setEntryText(event.target.value)} /></label>
      <label className="market-search">Future sale price <input type="number" min="1" step="1" value={exitText} onChange={(event) => setExitText(event.target.value)} /></label>
      <label className="market-search">Basket inflation (%) <input type="number" min="-99" step="any" value={inflationText} onChange={(event) => setInflationText(event.target.value)} /></label>
    </div>
    <p aria-live="polite">{breakEven == null ? `Sale fee ${percent(fee)}` : `Break-even sale ${count(breakEven)} Kina · ${percent(breakEven / entry - 1)} above entry`}
      {profit != null && ` · If sold: ${delta(profit)} Kina (${percent(profit / entry)})`}
      {realReturn != null && ` · Inflation-adjusted return ${percent(realReturn)}`}</p>
  </details>
}

function StrategyTable({ rows, oldMarket, track, empty, others = [] }: {
  rows: StrategyIdea[] | undefined
  oldMarket: boolean
  track?: (row: StrategyIdea) => React.ReactNode
  empty?: string
  others?: (ResaleItem & { status: ResaleStatus })[]
}) {
  return <div className="market-scroll" role="region" aria-label="Screened opportunities" tabIndex={0}>
    <table className="market-table">
      <thead><tr><th scope="col">Item and next action</th><th scope="col">Server ask</th><th scope="col">Max entry</th><th scope="col">Est. exit</th><th scope="col">Net profit / ROI</th><th scope="col">Local turnover</th></tr></thead>
      <tbody>{rows?.map((row) => {
        const status = resaleStatus(row, oldMarket)
        return <tr key={row.key}>
        <td><details className="market-disclosure"><summary>{row.name}</summary>
          <p>Regional fair value {kina(row.fair)} Kina from fresh server asks across {row.servers} same-faction servers. Exit fee {percent(row.fee)}.</p>
          <p>Max entry {count(Math.floor(row.buy_below))} Kina. At the quoted entry, break even at {count(Math.ceil(row.entry / (1 - row.fee)))} Kina. The minimum sale price for the return target is {count(Math.ceil(row.target * row.entry / row.buy_below))} Kina.</p>
          <p>{row.liquidity.outliers} price outliers excluded. Listing movements can include withdrawals.</p>
          {track?.(row)}
        </details><span className={`market-screen-status ${status === 'pass' ? 'positive' : 'market-stale'}`}>
          {resaleStatuses[status]}
        </span><div className="market-decision">{oldMarket ? 'Refresh prices' : status !== 'pass' ? 'Wait' : row.kind === 'spread' ? 'Check World Market first' : 'Check price for one-unit test'}</div>
          {row.flags.length ? <small>{row.flags.join(' · ')}</small> : <small>Max entry {count(Math.floor(row.buy_below))} Kina</small>}</td>
        <td>{units(row.entry)}</td><td>{units(row.buy_below)}</td><td>{units(row.target)}</td>
        <td className={status === 'pass' ? 'positive' : 'market-unverified'}>{delta(row.profit)}<small>{status === 'watch' ? 'Unverified' : percent(row.roi)}</small></td>
        <td>{row.liquidity.events} inferred<small>{row.liquidity.active_days} active days / 7</small></td>
      </tr>})}
      {others.map((item) => <tr key={item.key}>
        <td><strong>{item.name}</strong><br /><span className="market-screen-status market-unverified">{resaleStatuses[item.status]}</span>
          <small>{item.status === 'missing' ? 'Fresh entry price or exit benchmark unavailable' : item.status === 'stale' ? 'Refresh prices' : 'Wait for a server listing'}</small></td>
        <td>{units(item.now)}</td><td>—</td><td>—</td><td>—</td><td>—</td>
      </tr>)}
      {!rows?.length && !others.length && <tr><td colSpan={6} className="market-empty">{rows
        ? empty ?? 'No trade to take from this screen. Open the strategy watchlist to see why candidates are on hold.'
        : 'Strategy results will appear with the next rebuilt snapshot.'}</td></tr>}</tbody>
    </table>
  </div>
}

function CraftDesk({ data, oldMarket }: { data: Comparison; oldMarket: boolean }) {
  const [query, setQuery] = useState('')
  const [marketOnly, setMarketOnly] = useState(true)
  const [profitOnly, setProfitOnly] = useState(false)
  const [world, setWorld] = useState(true)
  const rows = data.crafts?.map((quote) => ({ quote, ...craftReturn(quote, world ? WORLD_FEE : data.model.fee,
    marketOnly, world ? data.regional?.[quote.key] ?? null : undefined) }))
    .filter(({ quote, net }) => quote.name.toLowerCase().includes(query.trim().toLowerCase())
      && (!profitOnly || (net != null && net > 0)))
    .sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity) || a.quote.name.localeCompare(b.quote.name))

  return <section className="market-panel" aria-labelledby="craft-heading">
    <div className="market-panel-head">
      <div><h2 id="craft-heading">Recipe margins</h2><p>Check full ingredient cost and output demand in game. Start with one batch if the margin still holds.</p></div>
      <div className="market-controls">
        <SearchBox value={query} setValue={setQuery} label="Search recipes" />
        <SaleMarket world={world} setWorld={setWorld} />
        <select aria-label="Ingredient sourcing" value={marketOnly ? 'market' : 'optimized'} onChange={(event) => setMarketOnly(event.target.value === 'market')}>
          <option value="market">Buy ingredients</option><option value="optimized">Optimized sourcing</option>
        </select>
        <label className="market-check"><input type="checkbox" checked={profitOnly} onChange={(event) => setProfitOnly(event.target.checked)} /> Profit only</label>
      </div>
    </div>
    <div className="market-scroll" role="region" aria-label="Recipe margins" tabIndex={0}>
      <table className="market-table">
        <thead><tr><th scope="col">Recipe</th><th scope="col">Verdict</th><th scope="col">Input cost</th><th scope="col">Sale estimate</th><th scope="col">After fee</th><th scope="col">Est. net profit</th></tr></thead>
        <tbody>{rows?.map(({ quote, cost, sale, payout, net, roi, basis }) => {
          const status = oldMarket || stale(quote.as_of) ? ['wait', 'Refresh prices', 'Market or recipe quote is stale']
            : net == null ? ['wait', 'Need prices', sale == null ? 'Output price unavailable' : 'Complete current input costs needed']
            : net < 0 ? ['loss', 'Skip', 'Proceeds fall short of input cost']
            : net === 0 ? ['wait', 'Break even', 'Proceeds cover costs with no profit']
            : quote.carried ? ['wait', 'Verify costs', 'Some ingredient quotes are older']
            : !quote.liquidity?.passes ? ['wait', 'Watch', 'Profit possible, turnover unverified']
            : world ? ['wait', 'Verify demand', 'Profit based on a regional sale estimate']
            : ['gain', 'Worth crafting', 'Estimated proceeds exceed costs']
          return <tr key={quote.key}>
          <td>
            <details className="market-disclosure"><summary>{quote.name}</summary>
              <p>Recipe quote · {date(quote.as_of)} SGT</p>
              {quote.profile && <p>{quote.profile}</p>}
              {quote.materials.length ? <ul>{quote.materials.map((material, index) => <li key={index}>
                {material.name}{material.qty != null ? ` × ${material.qty.toFixed(2)} expected` : ''}
                {material.cost != null ? ` · ${kina(material.cost)} Kina` : ''}{material.method ? ` · ${material.method}` : ''}
              </li>)}</ul> : <p>Ingredient breakdown unavailable.</p>}
              {quote.materials.length > 0 && <p>Cached ingredient costs use optimized sourcing and may come from an earlier poll.</p>}
              {cost != null && cost > 0 && <p>Break-even sale price per output is {count(Math.ceil(cost / (1 - (world ? WORLD_FEE : data.model.fee))))} Kina.</p>}
              <p>{quote.liquidity
                ? `${quote.liquidity.events} in-range local movements on ${quote.liquidity.active_days} days in the past week. ${quote.liquidity.outliers} price outliers excluded.`
                : 'Local turnover evidence unavailable for this output.'}
                {world && ' Check World Market depth in game.'}</p>
            </details>
            <small>{[quote.category, stale(quote.as_of) && 'Stale quote', quote.missing && 'Missing inputs',
              quote.carried && 'Older input prices'].filter(Boolean).join(' · ')}</small>
          </td>
          <td className="craft-table-verdict"><span className="craft-badge" data-tone={status[0]}>{status[1]}</span><small>{status[2]}</small></td>
          <td>{units(cost)}</td><td>{units(sale)}<small>{basis}</small></td><td>{units(payout)}</td>
          <td className={tone(net)}>{net != null && net > 0 && <ArrowUpRight size={15} />}{delta(net)}<small>{percent(roi)} return</small></td>
        </tr>})}
        {!rows?.length && <tr><td colSpan={6} className="market-empty">
          {data.crafts ? 'No matching recipe quotes. Try clearing the filters.' : 'Recipe quotes will appear with the next rebuilt market snapshot.'}
        </td></tr>}</tbody>
      </table>
    </div>
    <div className="market-panel-foot">
      {world && <p>World sale targets use the lower quartile of regional server asks. Net profit deducts the 20% fee and craft cost.</p>}
      <a href="https://questlog.gg/aion-2/en/crafting" target="_blank" rel="noreferrer">Browse recipes on Questlog <ExternalLink size={13} /></a>
    </div>
  </section>
}
