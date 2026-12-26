import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../App'
import '../../frontend/css/style.css'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api'
const CLIENT_URL = import.meta.env.VITE_CLIENT_URL || 'http://localhost:5173'

function AdminPortal() {
  const [authorized, setAuthorized] = useState(false)
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  const verify = async (candidate: string) => {
    setChecking(true)
    setError('')
    try {
      const response = await fetch(`${API_URL}/admin/verify`, { method: 'POST', headers: { 'X-Admin-Key': candidate } })
      if (!response.ok) throw new Error('Admin key was not accepted.')
      sessionStorage.setItem('eynb-admin-key', candidate)
      setAuthorized(true)
    } catch (cause) {
      sessionStorage.removeItem('eynb-admin-key')
      setError(cause instanceof Error ? cause.message : 'Could not verify admin access.')
    } finally { setChecking(false) }
  }

  useEffect(() => {
    const existingKey = sessionStorage.getItem('eynb-admin-key')
    if (existingKey) void verify(existingKey)
  }, [])

  if (authorized) return <App initialPage="admin" />
  return <main className="auth-page"><a className="brand auth-brand" href={`${CLIENT_URL}/frontend/home.html`}><span className="brand-mark">e<span>✳</span></span><span className="brand-name">eynb<span>store</span><small>ADMIN PORTAL</small></span></a><section className="auth-card"><span className="eyebrow">PRIVATE STORE WORKSPACE</span><h1>Admin access</h1><p>Enter the store admin key to open products, orders, and delivery management.</p><form className="product-form" onSubmit={event => { event.preventDefault(); void verify(key) }}><label>Admin key<input className="form-control" required type="password" autoComplete="current-password" value={key} onChange={event => setKey(event.target.value)} placeholder="Enter admin key"/></label>{error && <p className="auth-error" role="alert">{error}</p>}<button className="button button-dark form-submit" disabled={checking}>{checking ? 'Checking access…' : 'Open admin portal'}</button></form></section></main>
}

createRoot(document.getElementById('root')!).render(<StrictMode><AdminPortal /></StrictMode>)
