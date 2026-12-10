import { useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { priceSync } from '@/lib/recipe-price-store'

export function RecipePriceSync({ user }: { user: User | null | undefined }) {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function changeSession() {
    if (!priceSync) return
    setBusy(true)
    setMessage('')
    try {
      const result = user
        ? await priceSync.auth.signOut({ scope: 'local' })
        : await priceSync.auth.signInWithOtp({
          email: email.trim(),
          options: { emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).href },
        })
      if (result.error) throw result.error
      if (!user) setMessage('Check your email for the sign-in link.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign-in could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  if (!priceSync) return <span>Prices saved in this browser</span>
  if (user === undefined) return <span>Checking sign-in…</span>
  return <div className="recipe-sync">
    {user ? <div className="market-controls">
      <span>Syncing prices as {user.email ?? 'signed-in user'}</span>
      <button className="market-button" type="button" disabled={busy} onClick={() => void changeSession()}>Sign out</button>
    </div> : <details className="market-disclosure">
      <summary>Sign in to sync prices across devices</summary>
      <form className="market-controls" onSubmit={(event) => { event.preventDefault(); void changeSession() }}>
        <label className="market-search">Email <input type="email" required autoComplete="email"
          value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <button className="market-button" disabled={busy}>Send sign-in link</button>
      </form>
      {message && <p role="status">{message}</p>}
    </details>}
    {user && message && <p role="status">{message}</p>}
  </div>
}
