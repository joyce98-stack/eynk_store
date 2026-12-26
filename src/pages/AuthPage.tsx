import { useEffect, useState } from 'react'
import '../../frontend/css/style.css'

type CustomerProfile = { name: string; email: string; phone: string }
const profileKey = 'eynb-customer-profile'
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api'

function readProfile(): CustomerProfile {
  try {
    const value = JSON.parse(localStorage.getItem(profileKey) || '{}') as Partial<CustomerProfile>
    return { name: value.name || '', email: value.email || '', phone: value.phone || '' }
  } catch { return { name: '', email: '', phone: '' } }
}

export default function AuthPage() {
  const [profile, setProfile] = useState(readProfile)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!profile.email) return
    fetch(`${API_URL}/customers?email=${encodeURIComponent(profile.email)}`)
      .then(async response => {
        if (!response.ok) return
        const customer = await response.json() as CustomerProfile
        setProfile(customer)
        localStorage.setItem(profileKey, JSON.stringify(customer))
      })
      .catch(() => undefined)
  }, [])
  const update = (field: keyof CustomerProfile, value: string) => {
    setProfile(current => ({ ...current, [field]: value }))
    setSaved(false)
  }
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`${API_URL}/customers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save your details.')
      localStorage.setItem(profileKey, JSON.stringify(result))
      setProfile(result)
      setSaved(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your details. Please try again.')
    } finally { setSaving(false) }
  }

  return <main className="auth-page">
    <a className="brand auth-brand" href="/frontend/home.html"><span className="brand-mark">e<span>✳</span></span><span className="brand-name">eynb<span>store</span><small>GOOD THINGS FOR YOUR KITCHEN</small></span></a>
    <section className="auth-card">
      <span className="eyebrow">A LITTLE MORE PERSONAL</span>
      <h1>Your customer details</h1>
      <p>Save your contact details for a smoother checkout. We’ll ask for your delivery address when you place an order.</p>
      <form className="product-form" onSubmit={save}>
        <label>Full name<input className="form-control" required autoComplete="name" value={profile.name} onChange={event => update('name', event.target.value)} placeholder="Your name"/></label>
        <label>Email address<input className="form-control" required type="email" autoComplete="email" value={profile.email} onChange={event => update('email', event.target.value)} placeholder="you@example.com"/></label>
        <label>Phone number<input className="form-control" required type="tel" autoComplete="tel" value={profile.phone} onChange={event => update('phone', event.target.value)} placeholder="+254 7xx xxx xxx"/></label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="button button-dark form-submit" type="submit" disabled={saving}>{saving ? 'Saving your details…' : saved ? 'Details saved' : 'Save my details'}</button>
      </form>
      <a className="auth-back-link" href="/frontend/products.html">Continue browsing products →</a>
      <small className="auth-note">Your customer details are saved to the store database.</small>
    </section>
  </main>
}
