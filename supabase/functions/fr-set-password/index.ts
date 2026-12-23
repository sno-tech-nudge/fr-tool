// Supabase Edge Function: fr-set-password
//
// "Forgot password?" on the sign-in page. Takes an email and a new password;
// if the email belongs to someone with access to the tool (an active
// employee who is a super admin, the fundraising manager or on the FR team),
// their sign-in password is set to the new one. Someone on the team with no
// sign-in yet gets one created.
//
// It also clears the "must set your own password" mark (app_metadata
// must_set_password, set by sql/phase5/own_passwords.sql), so the sign-in page
// stops asking. No email confirmation, by the owner's choice (Dec 2026): anyone who types a
// team member's email can set that person's password. Replace with Supabase's
// emailed reset link when the tool moves into Nucleus.
//
// Deploy with "Verify JWT" OFF: it is called before anyone is signed in.
// Uses the project's own SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY secrets.
//
// Edge Functions are edited in the Supabase dashboard; this file is the source
// to paste there.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const MIN_LENGTH = 8

const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Use POST' })

  let email = ''
  let password = ''
  try {
    const body = await req.json()
    email = String(body?.email ?? '').trim().toLowerCase()
    password = String(body?.password ?? '')
  } catch {
    return json(400, { error: 'Send an email and a password.' })
  }
  if (!email || !email.includes('@')) return json(400, { error: 'Enter your email.' })
  if (password.length < MIN_LENGTH) return json(400, { error: `Use at least ${MIN_LENGTH} characters.` })

  // Same rule as the sign-in check (fr_email_has_access).
  const { data: allowed, error: checkErr } = await admin.rpc('fr_email_has_access', { p_email: email })
  if (checkErr) return json(500, { error: checkErr.message })
  if (!allowed) return json(403, { error: 'no-access' })

  const { data: userId, error: idErr } = await admin.rpc('fr_auth_user_id', { p_email: email })
  if (idErr) return json(500, { error: idErr.message })

  if (userId) {
    const { error } = await admin.auth.admin.updateUserById(userId as string, {
      password,
      app_metadata: { must_set_password: false },
    })
    if (error) return json(500, { error: error.message })
    return json(200, { ok: true })
  }

  // On the team but never given a sign-in: create one with this password.
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) return json(500, { error: error.message })
  return json(200, { ok: true, created: true })
})
