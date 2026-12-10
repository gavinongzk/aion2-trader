import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, CircleMinus, Hammer } from 'lucide-react'
import { RecipePriceSync } from '@/components/recipe-price-sync'
import { count, type Comparison } from '@/lib/data'
import { recipePrices, recipes, recipeTotals, type Recipe } from '@/lib/recipe-book'
import { WORLD_FEE } from '@/lib/opportunities'
import { getLocalPrices, getSyncedPrices, priceStorageKey, saveSyncedPrice, usePriceAccount, type MaterialPrices } from '@/lib/recipe-price-store'

const amount = (value: number | null) => value == null ? '—' : count(value)
const decimal = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })

export function RecipeBook({ data }: { data: Comparison }) {
  const [selected, setSelected] = useState(recipes[0].name)
  const recipe = recipes.find((entry) => entry.name === selected) ?? recipes[0]
  const prices = useMemo(() => recipePrices(data), [data])
  const user = usePriceAccount()

  return <section className="market-panel" aria-labelledby="recipe-book-heading">
    <div className="market-panel-head recipe-head">
      <div className="recipe-title">
        <span className="market-brand-icon"><Hammer size={19} /></span>
        <div>
        <h2 id="recipe-book-heading">Recipe book</h2>
        <p>Material overrides apply to every recipe using that ingredient.</p>
        </div>
      </div>
      <select aria-label="Recipe" className="recipe-select" value={selected} onChange={(event) => setSelected(event.target.value)}>
        {recipes.map(({ name }) => <option key={name}>{name}</option>)}
      </select>
    </div>
    <div className="market-panel-foot"><RecipePriceSync user={user} /></div>
    {user === undefined ? <p className="market-panel-foot" role="status">Checking saved prices…</p>
      : <RecipePriceEditor key={`${data.home_id}:${user?.id ?? 'local'}`} userId={user?.id}
          server={data.home_id} recipe={recipe} prices={prices} />}
  </section>
}

function RecipePriceEditor({ userId, server, recipe, prices }: {
  userId: string | undefined
  server: number
  recipe: Recipe
  prices: ReturnType<typeof recipePrices>
}) {
  const [saved, setSaved] = useState<MaterialPrices | null>(() => userId ? null : getLocalPrices(server))
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)

  useEffect(() => {
    if (!userId) return
    let active = true
    getSyncedPrices(userId, server).then(
      (result) => { if (active) setSaved(result) },
      () => { if (active) setError('Could not load synced prices.') },
    )
    return () => { active = false }
  }, [userId, server, retry])

  async function save(material: string, value: number | null) {
    if (!saved || pending.current || (saved[material] ?? null) === value) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      const next = { ...saved }
      if (value == null) delete next[material]
      else next[material] = value
      if (userId) await saveSyncedPrice(userId, server, material, value)
      else localStorage.setItem(priceStorageKey(server), JSON.stringify(next))
      setSaved(next)
    } catch {
      setError('Price could not be saved. Enter it again to retry.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return <>
    {(error || !saved || saving) && <div className="market-panel-foot market-controls" role="status">
      <span>{error || (saving ? 'Saving material price…' : 'Loading synced prices…')}</span>
      {!saved && error && <button className="market-button" type="button" onClick={() => {
        setError('')
        setRetry(retry + 1)
      }}>Retry</button>}
    </div>}
    <RecipeCalculator key={recipe.name} recipe={recipe} prices={prices} overrides={saved ?? {}}
      canEdit={saved != null && !saving} saveOverride={save} />
  </>
}

function RecipeCalculator({ recipe, prices, overrides, canEdit, saveOverride }: {
  recipe: Recipe
  prices: ReturnType<typeof recipePrices>
  overrides: MaterialPrices
  canEdit: boolean
  saveOverride: (material: string, price: number | null) => Promise<void>
}) {
  const [plan, setPlan] = useState<Partial<Record<'batch' | 'success' | 'combo' | 'comboSuccess' | 'comboYield', string>>>({})
  const [edit, setEdit] = useState<{ name: string; text: string } | null>(null)
  const [listing, setListing] = useState('')
  const [world, setWorld] = useState(false)
  const batch = field(plan.batch, recipe.batch, 1, Number.MAX_SAFE_INTEGER, true)
  const success = field(plan.success, recipe.success * 100, 0, 100) / 100
  const combo = field(plan.combo, recipe.combo * 100, 0, 100) / 100
  const comboSuccess = field(plan.comboSuccess, recipe.comboSuccess * 100, 0, 100) / 100
  const comboYield = field(plan.comboYield, recipe.comboYield, 1, Number.MAX_SAFE_INTEGER, true)
  const marketSale = prices.market(recipe.name, world)
  const sale = listing === '' ? marketSale?.value ?? null : field(listing, 0, 1, Number.MAX_SAFE_INTEGER, true) || null
  const materials = recipe.ingredients.map((ingredient) => {
    const text = edit?.name === ingredient.name ? edit.text : undefined
    const quote = prices.ingredient(ingredient)
    const override = text == null ? overrides[ingredient.name] : text === '' ? undefined : Number(text)
    const invalid = override != null && !validOverride(override)
    const value = invalid ? null : override ?? quote.value
    const source = invalid ? 'Enter a valid price' : override != null ? 'Shared override' : quote.source
    return { ...ingredient, value: value != null && value >= 0 ? value : null, source }
  })
  const fee = recipe.registration + (world ? WORLD_FEE : recipe.serverTax)
  const totals = recipeTotals({ batch, success, combo, comboSuccess, comboYield },
    materials.map(({ value, quantity }) => value == null ? null : value * quantity), sale, fee)
  const missing = materials.filter(({ value }) => value == null)
  const manual = Boolean(listing) || materials.some(({ source }) => source === 'Shared override')
  const result = totals.profit == null ? null : Math.round(totals.profit)
  const { proceeds, remainingBudget } = totals
  const missingNames = missing.map(({ name }) => name).join(', ')
  const cap = missing.length === 1 && remainingBudget != null
    ? remainingBudget / (missing[0].quantity * batch) : null
  const verdict = totals.expected === 0 ? {
    tone: 'loss', label: 'Skip this batch', why: 'The current craft odds produce zero expected items.',
  } : result == null && remainingBudget != null && remainingBudget <= 0 ? {
    tone: 'loss', label: 'Skip at this price',
    why: `Known ingredients already cost ${amount(totals.knownBatchCost)} Kina against ${amount(proceeds)} Kina in expected proceeds. There is no profit even if ${missingNames} costs nothing.`,
  } : result == null && remainingBudget != null ? {
    tone: 'wait', label: 'Craft only below this cost',
    why: cap != null
      ? `Break-even for ${missingNames} is ${decimal.format(cap)} Kina each. Pay less to make a profit, or skip if it costs more.`
      : `Spend less than ${amount(remainingBudget)} Kina total on ${missingNames} for this batch to make a profit.`,
  } : result == null ? {
    tone: 'wait', label: 'Sale price needed',
    why: missing.length ? `Enter a sale price to see what you can afford to pay for ${missingNames}.` : 'Enter a sale price to compare it with the break-even price.',
  } : result === 0 ? {
    tone: 'wait', label: 'Break even', why: 'Expected sale proceeds after fees roughly equal the batch cost.',
  } : {
    tone: result > 0 ? 'gain' : 'loss',
    label: result > 0 ? 'Worth crafting' : 'Skip at this price',
    why: `Expected proceeds after fees are ${amount(proceeds)} Kina against a batch cost of ${amount(totals.batchCost)} Kina.`,
  }
  const VerdictIcon = verdict.tone === 'gain' ? CircleCheck : verdict.tone === 'loss' ? CircleMinus : CircleAlert

  return <>
    <div className="recipe-summary">
      <div className="craft-verdict" data-tone={verdict.tone} aria-live="polite">
        <div className="craft-verdict-copy">
          <span className="craft-verdict-icon"><VerdictIcon size={22} aria-hidden="true" /></span>
          <div>
            <h3>{verdict.label}{result != null && result !== 0 && <span className="craft-verdict-profit">
              {result > 0 ? '+' : '−'}{count(Math.abs(result))} Kina
            </span>}</h3>
            <p>{verdict.why}</p>
            {totals.expected > 0 && proceeds != null && <small>
              Assumes the expected output sells at {amount(sale)} Kina each{manual ? ' using your overrides' : ''}{world && !listing ? ' using a regional price estimate' : ''}.
            </small>}
          </div>
        </div>
      </div>
      <dl className="recipe-totals">
        <div><dt>Batch cost</dt><dd>{amount(totals.batchCost)}</dd></div>
        <div><dt>Expected output</dt><dd>{decimal.format(totals.expected)}</dd></div>
        <div><dt>Sale price per item</dt><dd>{amount(sale)}</dd></div>
        <div><dt>Break-even per item</dt><dd>{amount(totals.breakEven)}</dd></div>
      </dl>
    </div>
    <div className="market-panel-foot recipe-toolbar">
      <div className="market-controls">
        <label className="market-search recipe-field">Crafts
          <input type="number" min="1" step="1" value={plan.batch ?? recipe.batch}
            onChange={(event) => setPlan({ ...plan, batch: event.target.value })} />
        </label>
        <select aria-label="Recipe book sale market" value={world ? 'world' : 'server'} onChange={(event) => setWorld(event.target.value === 'world')}>
          <option value="server">Server Market</option><option value="world">World Market</option>
        </select>
        <label className="market-search recipe-field">Listing price override
          <input type="number" min="1" step="1" placeholder={marketSale ? String(marketSale.value) : 'Price needed'}
            value={listing} onChange={(event) => setListing(event.target.value)} />
        </label>
      </div>
      <details className="market-disclosure recipe-odds">
        <summary>Craft odds and fees</summary>
        <div className="market-controls">
      {([
        ['success', 'Base success %', recipe.success * 100, 0, 100],
        ['combo', 'Combo chance %', recipe.combo * 100, 0, 100],
        ['comboSuccess', 'Combo success %', recipe.comboSuccess * 100, 0, 100],
        ['comboYield', 'Combo yield', recipe.comboYield, 1, undefined],
      ] as const).map(([key, label, initial, min, max]) =>
        <label className="market-search recipe-field" key={key}>{label}
          <input type="number" min={min} max={max} step={max ? 'any' : 1}
            value={plan[key] ?? Number(initial.toFixed(8))} onChange={(event) => setPlan({ ...plan, [key]: event.target.value })} />
        </label>
      )}
        </div>
        <p>{(fee * 100).toFixed(0)}% total fee including registration · {amount(totals.costPerCraft)} Kina per craft · {amount(totals.perItem)} Kina per expected item</p>
      </details>
    </div>
    <div className="market-scroll" role="region" tabIndex={0} aria-label="Recipe ingredients">
      <table className="market-table">
        <thead><tr><th scope="col">Ingredient</th><th scope="col">Batch quantity</th><th scope="col">Unit cost</th>
          <th scope="col">Batch cost</th><th scope="col">Price override</th></tr></thead>
        <tbody>{materials.map(({ name, quantity, value, source }) => <tr key={name}>
          <th scope="row">{name}</th><td>{count(quantity * batch)}</td>
          <td>{amount(value)}<small>{source}</small></td>
          <td>{amount(value == null ? null : value * quantity * batch)}</td>
          <td><input className="recipe-price" type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="any" aria-label={`Override price for ${name}`}
            disabled={!canEdit} placeholder={value == null ? 'Enter price' : 'Automatic'}
            value={edit?.name === name ? edit.text : overrides[name] ?? ''}
            onChange={(event) => setEdit({ name, text: event.target.value })}
            onBlur={(event) => {
              if (edit?.name !== name) return
              const value = edit.text === '' ? null : Number(edit.text)
              setEdit(null)
              if (event.target.validity.valid && (value == null || validOverride(value))) void saveOverride(name, value)
            }}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} /></td>
        </tr>)}</tbody>
      </table>
    </div>
  </>
}

function validOverride(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

function field(text: string | undefined, fallback: number, min: number, max: number, integer = false) {
  if (text == null || text === '') return fallback
  const value = Number(text)
  return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isSafeInteger(value)) ? value : fallback
}
