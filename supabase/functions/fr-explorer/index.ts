// Supabase Edge Function: fr-explorer   (TEST — removable, see sql/phase6/explorer_drop.sql)
//
// Finds the people who run CSR at one company with a single Gemini call that
// uses Google Search, and streams them to the app as they are found.
//   * the company is picked in the app first (free), so this runs once,
//     on a confirmed name + website
//   * a company searched in the last CACHE_DAYS comes back from
//     fr_explorer_lookups without a new search; { refresh: true } searches again
//   * each person gets DAILY_CAP searches a day
//   * nothing is written anywhere except fr_explorer_lookups
//
// Speed and cost:
//   * short answer: at most MAX_PEOPLE people, 5 short fields each, JSON Lines
//     (one object per line) so each person can be sent the moment it is written
//   * low thinking: finding names on pages needs little reasoning
//   * the fixed instructions come first and the company last, so the start of
//     the prompt is the same on every call (Gemini can reuse it from its cache)
//   * every search saves its timings and token counts in fr_explorer_lookups.stats
//
// Each person's source page is fetched here: a dead or invented link is marked
// unchecked and the app shows it without a link.
//
// Edge Functions are edited in the Supabase dashboard; this file is the source
// to paste there.
//
// POST body: { company: { name, website?, description?, wikidata_id? }, refresh?: boolean }
// Response: JSON Lines, one event per line:
//   { type: 'facts', facts } · { type: 'person', person } ·
//   { type: 'done', cached, searched_at } · { type: 'error', error }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.8-flash'
const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''

const DAILY_CAP = Number(Deno.env.get('EXPLORER_DAILY_CAP') ?? 20)
const THINKING = Deno.env.get('EXPLORER_THINKING') ?? 'low'
const CACHE_DAYS = 30
const KEEP_DAYS = 90
const MAX_PEOPLE = 8
/** Bump when the saved result's shape changes, so old results are not reused. */
const CACHE_VERSION = 'v2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const admin = createClient(SUPABASE_URL, SERVICE_KEY)

type Company = { name: string; website?: string | null; description?: string | null; wikidata_id?: string | null }
type Person = {
  /** Gemini's order, most useful first. */
  i: number
  name: string
  /** 2–3 words on what they do. */
  role: string | null
  source_url: string | null
  year: string | null
  /** The source page exists (fetched by this function). */
  source_checked: boolean
}
type Facts = { foundation: string | null; focus: string[]; csr_url: string | null }
type Send = (event: Record<string, unknown>) => void

const host = (u: string | null | undefined): string => {
  if (!u) return ''
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase() }
  catch { return '' }
}
// One saved result per Wikidata company, so "Infosys" and "Infosys Limited"
// share it; companies picked from the tool or typed in go by name + website.
const keyOf = (c: Company) => c.wikidata_id
  ? `${CACHE_VERSION}|wd:${c.wikidata_id}`
  : `${CACHE_VERSION}|${c.name.trim().toLowerCase()}|${host(c.website)}`
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const url = (v: unknown): string | null => {
  const s = str(v, 600)
  return s && /^https?:\/\/[^\s]+$/i.test(s) ? s : null
}

// Fixed instructions first, the company last.
const RULES = `You find CSR contacts in India for a nonprofit's fundraising team.

Always search Google before answering, even if you think you know: people change roles, so never answer from memory. Search for the company's head of CSR in India and for its CSR foundation's team.

Find the people who run CSR at the company given at the end: the head of CSR, CSR managers, and the heads of the company's CSR foundation or trust. Also find the CSR foundation's name and focus areas.

Rules:
- Only people named on a page you found, at this exact company, in a current CSR or CSR-foundation role. Never guess.
- Leave out former staff, board directors and other executives.
- Prefer pages from the last two years; skip old directories of CSR heads.
- At most ${MAX_PEOPLE} people, most useful first.

Answer in JSON Lines: one JSON object per line, nothing else, no code fence. Leave out any field you did not find.
First one facts line, then one line per person:
{"t":"facts","foundation":"Example Foundation","focus":["education","health"],"csr_url":"https://…"}
{"t":"p","name":"Full Name","role":"Heads CSR","src":"https://…","yr":"2025"}
role: 2–3 words on what they do. src: the page naming them. yr: that page's year. focus: at most 4 short items.`

const prompt = (c: Company) =>
  `${RULES}\n\nCompany: ${c.name}${c.website ? `\nWebsite: ${c.website}` : ''}${c.description ? `\nDescription: ${c.description}` : ''}`

/** Whether a page exists. Blocked or rate-limited pages count as existing. */
async function pageExists(u: string): Promise<boolean> {
  const once = async (method: 'HEAD' | 'GET') => {
    const r = await fetch(u, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
      headers: { 'User-Agent': 'Mozilla/5.0 (fr-explorer)', ...(method === 'GET' ? { Range: 'bytes=0-0' } : {}) },
    })
    await r.body?.cancel()
    return r.status
  }
  try {
    let status = await once('HEAD')
    if (status === 405 || status === 501) status = await once('GET')
    return status !== 404 && status !== 410 && status < 500
  } catch (e) {
    // A slow answer is a site holding back automated requests (amd.com
    // does), not a dead page; no such site, or a refused connection, is.
    const name = (e as { name?: string }).name
    return name === 'TimeoutError' || name === 'AbortError'
  }
}

function cleanFacts(r: Record<string, unknown>): Facts {
  return {
    foundation: str(r.foundation),
    focus: Array.isArray(r.focus) ? r.focus.map((x) => str(x, 60)).filter((x): x is string => !!x).slice(0, 4) : [],
    csr_url: url(r.csr_url),
  }
}

/** Runs the search, sending facts and people as they arrive; saves the result. */
async function search(company: Company, key: string, employeeId: string, send: Send) {
  const t0 = Date.now()
  const stats: Record<string, unknown> = { thinking: THINKING, model: MODEL }
  let facts: Facts = { foundation: null, focus: [], csr_url: null }
  const people: Person[] = []
  const seen = new Set<string>()
  const checks = new Map<string, Promise<boolean>>()
  const pending: Promise<void>[] = []
  let usage: Record<string, number> = {}
  let queries = 0
  const grounding = { metadata: false, chunks: 0, entry_point: false }

  const onLine = (line: string) => {
    const s = line.trim().replace(/^```(json)?$/i, '').trim()
    if (!s.startsWith('{')) return
    let r: Record<string, unknown>
    try { r = JSON.parse(s) } catch { return }
    if (r.t === 'facts') {
      facts = cleanFacts(r)
      send({ type: 'facts', facts })
      return
    }
    if (r.t !== 'p') return
    const name = str(r.name, 100)
    if (!name || seen.has(name.toLowerCase()) || seen.size >= MAX_PEOPLE) return
    seen.add(name.toLowerCase())
    const person: Person = {
      i: seen.size, name, role: str(r.role, 40), source_url: url(r.src), year: str(r.yr, 10), source_checked: false,
    }
    // Pages shared by several people are fetched once.
    const src = person.source_url
    if (src && !checks.has(src)) checks.set(src, pageExists(src))
    pending.push((src ? checks.get(src)! : Promise.resolve(false)).then((ok) => {
      person.source_checked = ok
      people.push(person)
      if (stats.ms_first_person == null) stats.ms_first_person = Date.now() - t0
      send({ type: 'person', person })
    }))
  }

  const call = (withThinking: boolean) => fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt(company) }] }],
        tools: [{ googleSearch: {} }],
        generationConfig: withThinking ? { thinkingConfig: { thinkingLevel: THINKING } } : {},
      }),
    },
  )
  let res = await call(true)
  // A model that does not take this thinking setting: search without it.
  if (res.status === 400) {
    console.error('gemini 400 with thinking', (await res.text()).slice(0, 300))
    stats.thinking = 'default'
    res = await call(false)
  }
  if (!res.ok || !res.body) {
    const detail = res.body ? (await res.text()).slice(0, 300) : ''
    console.error('gemini', res.status, detail)
    send({ type: 'error', error: res.status === 429 ? 'The search service is busy. Try again in a minute.' : `Search failed (HTTP ${res.status}).` })
    return
  }

  // Gemini streams server-sent events; each carries a piece of the answer.
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let sse = ''
  let text = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    sse += dec.decode(value, { stream: true })
    let nl: number
    while ((nl = sse.indexOf('\n')) >= 0) {
      const line = sse.slice(0, nl).trim()
      sse = sse.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      let ev: Record<string, any>
      try { ev = JSON.parse(line.slice(5)) } catch { continue }
      const cand = ev.candidates?.[0]
      for (const p of cand?.content?.parts ?? []) if (typeof p.text === 'string' && !p.thought) text += p.text
      if (ev.usageMetadata) usage = ev.usageMetadata
      const gm = cand?.groundingMetadata
      const q = gm?.webSearchQueries
      if (Array.isArray(q)) queries = Math.max(queries, q.length)
      // Proof that Google Search ran: any of these appear only when it did.
      if (gm) {
        grounding.metadata = true
        if (Array.isArray(gm.groundingChunks)) grounding.chunks = Math.max(grounding.chunks, gm.groundingChunks.length)
        if (gm.searchEntryPoint) grounding.entry_point = true
      }
      let cut: number
      while ((cut = text.indexOf('\n')) >= 0) {
        onLine(text.slice(0, cut))
        text = text.slice(cut + 1)
      }
    }
  }
  onLine(text)
  stats.ms_gemini = Date.now() - t0
  await Promise.all(pending)
  stats.ms_total = Date.now() - t0
  stats.queries = queries
  stats.grounding = grounding
  stats.tokens = {
    prompt: usage.promptTokenCount ?? null,
    search: usage.toolUsePromptTokenCount ?? null,
    thinking: usage.thoughtsTokenCount ?? null,
    output: usage.candidatesTokenCount ?? null,
    cached: usage.cachedContentTokenCount ?? null,
    total: usage.totalTokenCount ?? null,
  }
  console.log('explorer', company.name, JSON.stringify(stats))

  people.sort((a, b) => a.i - b.i)
  const { data: row, error } = await admin.from('fr_explorer_lookups')
    .insert({ query_key: key, company, result: { facts, people }, sources: [], stats, searched_by: employeeId })
    .select('created_at').single()
  if (error) console.error('save', error.message)

  // Old lookups go, so people's details do not pile up.
  await admin.from('fr_explorer_lookups').delete()
    .lt('created_at', new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString())

  send({ type: 'done', cached: false, searched_at: row?.created_at ?? new Date().toISOString() })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'POST only.' })
  if (!GEMINI_KEY) return json(500, { error: 'GEMINI_API_KEY is not set on this function.' })

  let body: { company?: Company; refresh?: boolean }
  try { body = await req.json() } catch { return json(400, { error: 'Expected a JSON body.' }) }
  const company = body.company
  if (!company || !str(company.name)) return json(400, { error: 'Pick a company first.' })
  company.name = company.name.trim().slice(0, 200)
  company.wikidata_id = /^Q\d{1,12}$/.test(String(company.wikidata_id ?? '')) ? company.wikidata_id : null

  // ---- who is asking: anyone on the fundraising team ----
  const authorization = req.headers.get('Authorization') ?? ''
  const asUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authorization } } })
  const { data: u } = await asUser.auth.getUser()
  const email = u.user?.email
  if (!email) return json(401, { error: 'Sign in again.' })
  const { data: allowed, error: authErr } = await asUser.rpc('is_fr_authorised')
  if (authErr) return json(401, { error: 'Could not verify who you are. Sign in again.' })
  if (allowed !== true) return json(403, { error: 'You do not have access to this module.' })
  const { data: me } = await admin.from('employees').select('id, erp_role, is_active')
    .ilike('email', email).maybeSingle()
  if (!me?.is_active) return json(403, { error: 'You do not have access to this module.' })

  const key = keyOf(company)
  const enc = new TextEncoder()
  const stream = (work: (send: Send) => Promise<void>) => new ReadableStream({
    async start(controller) {
      // If the page goes away mid-search, the search still finishes and is saved.
      const send: Send = (e) => { try { controller.enqueue(enc.encode(JSON.stringify(e) + '\n')) } catch { /* closed */ } }
      try { await work(send) } catch (e) {
        console.error('explorer', e)
        send({ type: 'error', error: 'The search stopped unexpectedly. Try again.' })
      }
      try { controller.close() } catch { /* closed */ }
    },
  })
  const streamed = (s: ReadableStream) =>
    new Response(s, { headers: { ...CORS, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } })

  // ---- saved result, unless asked to search again ----
  if (!body.refresh) {
    const since = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString()
    const { data: hit } = await admin.from('fr_explorer_lookups').select('result, created_at')
      .eq('query_key', key).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (hit) {
      return streamed(stream(async (send) => {
        send({ type: 'facts', facts: hit.result.facts })
        for (const person of hit.result.people ?? []) send({ type: 'person', person })
        send({ type: 'done', cached: true, searched_at: hit.created_at })
      }))
    }
  }

  const dayAgo = new Date(Date.now() - 86_400_000).toISOString()
  const { count: used } = await admin.from('fr_explorer_lookups').select('id', { count: 'exact', head: true })
    .eq('searched_by', me.id).gte('created_at', dayAgo)
  if ((used ?? 0) >= DAILY_CAP) return json(429, { error: `You have used today's ${DAILY_CAP} searches. Saved results still open.` })

  return streamed(stream((send) => search(company, key, me.id, send)))
})
