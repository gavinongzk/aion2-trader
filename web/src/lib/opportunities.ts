import type { CraftQuote, RegionalPrice, Valuation } from './data'

export const WORLD_FEE = 0.20

export function purchaseAction(item: Valuation, reference: number | null, target: number | null, oldMarket: boolean) {
  if (oldMarket) return 'Refresh prices'
  if (target == null || reference == null || item.now == null) return 'Check availability'
  if (item.now <= reference * 0.5) return 'Verify price · unusually large discount'
  if (item.label === 'Wait') return 'Wait if you can · price falling'
  return item.now <= target ? 'Buy if needed' : 'Wait for target'
}

export function personalBuy(item: Valuation, regional?: RegionalPrice) {
  const history = item.estimates.find((estimate) => estimate.source === 'history')
  const prior = item.history.slice(-8, -1).map(([, price]) => price).sort((a, b) => a - b)
  const middle = Math.floor(prior.length / 2)
  const median = prior.length ? (prior[middle] + prior[Math.floor((prior.length - 1) / 2)]) / 2 : null
  const reference = regional?.fair ?? history?.sold_at ?? median ?? history?.price ?? null
  const savings = item.now != null && reference != null && reference > 0 ? 1 - item.now / reference : null
  return {
    reference,
    savings,
    basis: regional ? `Regional asks · ${regional.servers} servers`
      : history?.sold_at != null ? 'Recent sales estimate' : median != null ? 'Prior daily median'
      : history ? 'Local price estimate' : 'No local price history',
    target: reference == null ? null : Math.floor(reference * 0.9),
  }
}

export function craftReturn(quote: CraftQuote, fee: number, marketOnly: boolean, world?: RegionalPrice | null) {
  const cost = marketOnly ? quote.market_cost : quote.cost
  const sale = world !== undefined ? world?.sale ?? null
    : quote.ask == null ? quote.recent_sale : Math.min(quote.ask, quote.recent_sale ?? quote.ask)
  const payout = sale != null && sale > 0 ? sale * (1 - fee) : null
  const net = payout != null && cost != null && cost > 0 && !quote.missing && !(marketOnly && quote.carried)
    ? payout - cost
    : null
  return {
    cost, sale, payout, net, roi: net == null || cost == null ? null : net / cost,
    basis: sale == null ? 'No output benchmark' : world ? `Regional lower quartile · ${world.servers} servers`
      : sale === quote.recent_sale ? 'Recent sales estimate' : 'Lowest listing',
  }
}
