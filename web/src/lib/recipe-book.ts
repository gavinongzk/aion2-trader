import type { Comparison } from './data'
import book from './recipe-book.json' with { type: 'json' }

export const recipes = book.recipes
export type Recipe = (typeof recipes)[number]
type Ingredient = Recipe['ingredients'][number]

const normalize = (name: string) => name.normalize('NFKC').trim().replace(/[’‘]/g, "'").toLowerCase()
const positive = (value: number | null | undefined): value is number => value != null && value > 0 && Number.isFinite(value)

export function recipePrices(data: Comparison, now = Date.now()) {
  type CatalogItem = NonNullable<Comparison['resale_items']>[number]
  const items: CatalogItem[] = data.resale_items ?? data.buy
  const catalog = new Map<string, Pick<CatalogItem, 'key' | 'now'> | null>()
  const byKey = new Map<number, { now: number | null; stale: boolean }>()
  const cutoff = now - 86_400_000
  for (const item of items) {
    const name = normalize(item.name)
    const stamp = item.captured_at === undefined ? data.market_as_of ?? data.generated_at : item.captured_at
    const stale = !stamp || !(Date.parse(stamp) >= cutoff)
    byKey.set(item.key, { now: item.now, stale })
    const previous = catalog.get(name)
    if (catalog.has(name) && previous?.key !== item.key) {
      catalog.set(name, null)
    } else {
      catalog.set(name, { key: item.key, now: stale ? null : item.now })
    }
  }

  function market(name: string, world: boolean) {
    const item = catalog.get(normalize(name))
    if (!item) return null
    const value = world && Date.parse(data.generated_at) >= cutoff ? data.regional?.[item.key]?.sale : world ? null : item.now
    return positive(value) ? { value, source: world ? 'Regional estimate' : 'Server ask' } : null
  }

  function ingredient({ name, itemKey }: Ingredient) {
    const key = itemKey ?? catalog.get(normalize(name))?.key
    const item = key == null ? undefined : byKey.get(key)
    if (!item) return { value: null, source: 'No Exchange match' }
    if (!positive(item.now)) return { value: null, source: 'No current listing' }
    if (item.stale) return { value: null, source: 'Exchange quote is stale' }
    return { value: item.now, source: 'Aion2 Exchange · server ask' }
  }

  return { market, ingredient }
}

export function recipeTotals(settings: Pick<Recipe, 'success' | 'combo' | 'comboSuccess' | 'comboYield' | 'batch'>,
  materials: (number | null)[], sale: number | null, fee: number) {
  const yieldPerCraft = settings.success * (1 - settings.combo + settings.combo * settings.comboSuccess * settings.comboYield)
  const expected = yieldPerCraft * settings.batch
  const knownCraftCost = materials.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
  const knownBatchCost = knownCraftCost * settings.batch
  const proceeds = sale != null || expected === 0 ? expected * (sale ?? 0) * (1 - fee) : null
  const remainingBudget = proceeds == null ? null : proceeds - knownBatchCost
  const costPerCraft = materials.every((cost) => cost != null) ? knownCraftCost : null
  const batchCost = costPerCraft == null ? null : costPerCraft * settings.batch
  const perItem = costPerCraft != null && yieldPerCraft > 0 ? costPerCraft / yieldPerCraft : null
  const breakEven = perItem != null && fee < 1 ? Math.ceil(perItem / (1 - fee)) : null
  const profit = batchCost == null ? null : remainingBudget
  return { expected, costPerCraft, batchCost, perItem, breakEven, profit, knownBatchCost, proceeds, remainingBudget }
}
