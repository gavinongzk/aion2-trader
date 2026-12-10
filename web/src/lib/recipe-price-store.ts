import { createClient, type User } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const priceSync = url && key ? createClient(url, key) : null

export function usePriceAccount() {
  const [user, setUser] = useState<User | null | undefined>(priceSync ? undefined : null)
  useEffect(() => {
    const listener = priceSync?.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null))
    return () => listener?.data.subscription.unsubscribe()
  }, [])
  return user
}

export type MaterialPrices = Record<string, number>

export async function getSyncedPrices(user: string, server: number): Promise<MaterialPrices> {
  if (!priceSync) throw new Error('Price sync is unavailable.')
  const { data, error } = await priceSync.from('recipe_material_prices')
    .select('material, unit_price').eq('user_id', user).eq('server_id', server)
  if (error) throw error
  return Object.fromEntries(data.map(({ material, unit_price }) => [material, Number(unit_price)]))
}

export async function saveSyncedPrice(user: string, server: number, material: string, price: number | null) {
  if (!priceSync) throw new Error('Price sync is unavailable.')
  const table = priceSync.from('recipe_material_prices')
  const { error } = price == null
    ? await table.delete().eq('user_id', user).eq('server_id', server).eq('material', material)
    : await table.upsert({ user_id: user, server_id: server, material, unit_price: price })
  if (error) throw error
}

export function priceStorageKey(server: number) {
  return `aion2.recipe-material-prices.${server}`
}

export function getLocalPrices(server: number): MaterialPrices {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(priceStorageKey(server)) ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, value]) =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER))
  } catch {
    return {}
  }
}
