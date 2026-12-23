import { useState } from 'react'
import { Navigate, createFileRoute } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'
import { Button, Input, Skeleton } from '../components/ui'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { useIsMobile, useIsStandalone } from '../lib/pwa'

export const Route = createFileRoute('/login')({ component: LoginPage })

function LoginPage() {
  const { session, loading, signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Forgot password: the email first (checked for access), then a new password, set right here.
  const [mode, setMode] = useState<'signin' | 'forgot' | 'newpass' | 'noaccess'>('signin')
  const [newPassword, setNewPassword] = useState('')
  const [again, setAgain] = useState('')
  // Outside both shells, so no phone stylesheet reaches it: iOS zooms into
  // any field under 16px on focus.
  const isMobile = useIsMobile()
  const isStandalone = useIsStandalone()
  const fieldStyle = isMobile || isStandalone ? { fontSize: 16 } : undefined

  // An account marked by sql/phase5/own_passwords.sql must set its own password
  // before going any further; everyone else signed in goes straight to the tool.
  const mustSet = session?.user?.app_metadata?.must_set_password === true
  if (session && !mustSet) return <Navigate to="/" />

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error: err } = await signIn(email.trim(), password)
    setBusy(false)
    if (err) setError(err)
  }

  /** Step 1: is this email on the team? */
  async function checkEmail(e: React.FormEvent) {
    e.preventDefault()
    const address = email.trim()
    if (!address) { setError('Enter your email.'); return }
    setBusy(true)
    setError(null)
    const { data: allowed, error: checkErr } = await supabase.rpc('fr_email_has_access', { p_email: address })
    setBusy(false)
    if (checkErr) { setError(checkErr.message); return }
    setMode(allowed ? 'newpass' : 'noaccess')
  }

  /** Step 2: save the new password (fr-set-password Edge Function), then sign in with it. */
  async function saveNewPassword(e: React.FormEvent) {
    e.preventDefault()
    if (newPassword.length < 8) { setError('Use at least 8 characters.'); return }
    if (newPassword !== again) { setError('The two passwords do not match.'); return }
    setBusy(true)
    setError(null)
    const who = mustSet ? (session?.user?.email ?? '') : email.trim()
    const { error: fnErr } = await supabase.functions.invoke('fr-set-password', {
      body: { email: who, password: newPassword },
    })
    if (fnErr) {
      setBusy(false)
      let message = fnErr.message
      try { message = (await (fnErr as { context?: Response }).context?.json())?.error ?? message } catch { /* keep the plain message */ }
      if (message === 'no-access') { setMode('noaccess'); return }
      setError(message)
      return
    }
    // Signing in again picks up the cleared mark, so the tool opens.
    const { error: signInErr } = await signIn(who, newPassword)
    setBusy(false)
    if (signInErr) { setError(signInErr); return }
  }

  const requestAccess = `mailto:achintya.rao@thenudge.org?subject=${encodeURIComponent('Access to the fundraising tool')}&body=${encodeURIComponent(`Hi Achintya,\n\nPlease give me access to the fundraising tool. My email is ${email.trim()}.\n\nThanks`)}`
  const heading = (text: string) => (
    <div role="heading" aria-level={1} style={{
      fontFamily: 'var(--font-sans)', fontWeight: 'var(--weight-light)', fontSize: 'var(--text-xl)',
      lineHeight: 'var(--leading-tight)', color: 'var(--ink)',
    }}>
      {text}
    </div>
  )
  const back = (
    <button type="button" className="quietlink" onClick={() => { setMode('signin'); setError(null) }}>
      Back to sign in
    </button>
  )

  return (
    <div className="login">
      <div className="login__brand-panel">
        <img src="/design-system/logos/thenudge-wordmark-cream.png" alt="The/Nudge" />
        <span className="login__tag">Fundraising</span>
      </div>

      <div className="login__form-panel">
        {loading ? (
          <div className="login__form-inner">
            <Skeleton height={28} width="60%" />
            <Skeleton height={40} />
            <Skeleton height={40} />
          </div>
        ) : mustSet ? (
          <form className="login__form-inner" onSubmit={saveNewPassword}>
            <div className="login__warn" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>Set your own password to continue</span>
            </div>
            <p className="muted" style={{ margin: 0 }}>{session?.user?.email}</p>
            <Input
              label="New password"
              type="password"
              autoComplete="new-password"
              style={fieldStyle}
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.currentTarget.value)}
            />
            <Input
              label="Type it again"
              type="password"
              autoComplete="new-password"
              style={fieldStyle}
              required
              value={again}
              onChange={(e) => setAgain(e.currentTarget.value)}
              error={error}
            />
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</Button>
            <button type="button" className="quietlink" onClick={() => void supabase.auth.signOut()}>Sign out</button>
          </form>
        ) : mode === 'forgot' ? (
          <form className="login__form-inner" onSubmit={checkEmail}>
            {heading('Reset your password')}
            <Input
              label="Email"
              type="email"
              autoComplete="username"
              style={fieldStyle}
              required
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              error={error}
            />
            <Button type="submit" disabled={busy}>{busy ? 'Checking…' : 'Next'}</Button>
            {back}
          </form>
        ) : mode === 'newpass' ? (
          <form className="login__form-inner" onSubmit={saveNewPassword}>
            {heading('Set a new password')}
            <p className="muted" style={{ margin: 0 }}>{email.trim()}</p>
            <Input
              label="New password"
              type="password"
              autoComplete="new-password"
              style={fieldStyle}
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.currentTarget.value)}
            />
            <Input
              label="Type it again"
              type="password"
              autoComplete="new-password"
              style={fieldStyle}
              required
              value={again}
              onChange={(e) => setAgain(e.currentTarget.value)}
              error={error}
            />
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save and sign in'}</Button>
            {back}
          </form>
        ) : mode === 'noaccess' ? (
          <div className="login__form-inner">
            {heading('No access')}
            <p className="muted" style={{ margin: 0 }}>This account doesn't have access.</p>
            <a className="celllink" href={requestAccess}>Request access</a>
            {back}
          </div>
        ) : (
          <form className="login__form-inner" onSubmit={onSubmit}>
            <div role="heading" aria-level={1} style={{
              fontFamily: 'var(--font-sans)',
              fontWeight: 'var(--weight-light)',
              fontSize: 'var(--text-xl)',
              lineHeight: 'var(--leading-tight)',
              color: 'var(--ink)',
            }}>
              Sign in
            </div>

            <Input
              label="Email"
              type="email"
              autoComplete="username"
              style={fieldStyle}
              required
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              style={fieldStyle}
              required
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              error={error}
            />
            <button type="button" className="quietlink" style={{ alignSelf: 'flex-start', marginTop: 'calc(-1 * var(--space-2))' }} onClick={() => { setMode('forgot'); setError(null) }}>
              Forgot password?
            </button>
            <Button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          </form>
        )}
      </div>
    </div>
  )
}
