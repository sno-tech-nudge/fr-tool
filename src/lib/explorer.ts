// Explorer (TEST — removable, see sql/phase6/explorer_drop.sql)
// Company suggestions come from the tool itself and from Wikidata (free, no
// key, nothing personal sent); the people search is the fr-explorer function.
import { supabase } from './supabase'
import { sanitizeSearch } from './query'

export type Candidate = {
  key: string
  name: string
  description: string | null
  website: string | null
  wikidataId: string | null
  /** Set when the company is already in the tool. */
  organisationId: string | null
  owner: string | null
}

export type ExplorerPerson = {
  /** Gemini's order, most useful first. */
  i: number
  name: string
  /** 2–3 words on what they do. */
  role: string | null
  source_url: string | null
  year: string | null
  /** The source page exists. */
  source_checked: boolean
}

export type ExplorerFacts = {
  foundation: string | null
  focus: string[]
  csr_url: string | null
}

export type ExplorerEvent =
  | { type: 'facts'; facts: ExplorerFacts }
  | { type: 'person'; person: ExplorerPerson }
  | { type: 'done'; cached: boolean; searched_at: string }
  | { type: 'error'; error: string }

/** Companies already in the tool, so nobody cold-approaches an existing donor. */
export async function searchOwn(q: string): Promise<Candidate[]> {
  const term = sanitizeSearch(q)
  if (term.length < 2) return []
  const { data } = await supabase.from('fr_organisations')
    .select('id, name, website_domain, relationship_owner_name')
    .is('deleted_at', null).ilike('name', `%${term}%`).order('name').limit(5)
  return ((data ?? []) as Array<{ id: string; name: string; website_domain: string | null; relationship_owner_name: string | null }>)
    .map((o) => ({
      key: `org:${o.id}`, name: o.name, description: null,
      website: o.website_domain ? `https://${o.website_domain}` : null,
      wikidataId: null, organisationId: o.id, owner: o.relationship_owner_name,
    }))
}

const WD = 'https://www.wikidata.org/w/api.php?format=json&origin=*'
/** Descriptions that are never a company, even with business data attached. */
const NOT_COMPANY = /\b(category|disambiguation|novel|album|song|film|video game|moon|element|season|overview|missile|asteroid|genus|species|family name|given name|supercomputer|spacecraft|rocket|franchise|sports team|airport|association|constitution|legislation|act of|station|university|college|school|hospital|temple|river|district|village|city|town|constituency|election|political party|stadium|museum|festival|award|journal|newspaper|magazine|protein|gene|branch|institute|atm|dispute|lawsuit|case|offering|ipo|scandal|controversy|incident|event|war|product|model|software|website|platform|institution|search engine|marketplace)\b/i
/**
 * Data only businesses carry on Wikidata: industry, legal form, stock
 * exchange, ticker, employees, revenue, total assets, LEI, CEO,
 * headquarters. A description that merely says "company" (a dispute
 * "between the AI company and…") is not enough, and neither is having a
 * parent company (products such as Google Search have one too).
 */
const BUSINESS_PROPS = ['P452', 'P1454', 'P414', 'P249', 'P1128', 'P2139', 'P2403', 'P1278', 'P169', 'P159']

async function wdSearch(q: string, filter: string): Promise<string[]> {
  const r = await fetch(`${WD}&action=query&list=search&srlimit=12&srsearch=${encodeURIComponent(`${q} ${filter}`)}`)
  if (!r.ok) return []
  const j = await r.json() as { query?: { search?: Array<{ title: string }> } }
  return (j.query?.search ?? []).map((s) => s.title)
}

/** Companies only (no places, Acts, branches or works), Indian ones first. */
export async function searchWikidata(q: string): Promise<Candidate[]> {
  const term = q.trim()
  if (term.length < 2) return []
  const [india, anywhere, plain] = await Promise.all([
    wdSearch(term, 'haswbstatement:P17=Q668'),
    wdSearch(term, 'haswbstatement:P452|P1454'),
    wdSearch(term, 'company'),
  ])
  const ids = [...new Set([...india, ...anywhere, ...plain])].slice(0, 40)
  if (ids.length === 0) return []
  const r = await fetch(`${WD}&action=wbgetentities&props=labels|aliases|descriptions|claims&languages=en&languagefallback=1&ids=${ids.join('|')}`)
  if (!r.ok) return []
  type Entity = {
    labels?: Record<string, { value: string }>
    aliases?: Record<string, Array<{ value: string }>>
    descriptions?: Record<string, { value: string }>
    claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>
  }
  const j = await r.json() as { entities?: Record<string, Entity> }
  const out: Array<Candidate & { rank: number }> = []
  const typed = term.toLowerCase()
  ids.forEach((id, order) => {
    const e = j.entities?.[id]
    if (!e) return
    const label = e.labels?.en?.value ?? Object.values(e.labels ?? {})[0]?.value
    const description = e.descriptions?.en?.value ?? null
    const site = e.claims?.P856?.[0]?.mainsnak?.datavalue?.value
    // Strict: the company's own name (or one of its other names, e.g.
    // "Advanced Micro Devices" for AMD) must contain what was typed, so a
    // company that only mentions it in its description is out; and it must
    // carry business data, not just say "company" somewhere.
    const names = [label, ...(e.aliases?.en ?? []).map((a) => a.value)].filter(Boolean).map((n) => n!.toLowerCase())
    if (!label || !names.some((n) => n.includes(typed))) return
    if (!BUSINESS_PROPS.some((p) => e.claims?.[p])) return
    if (NOT_COMPANY.test(description ?? '') || /\bbranch\b/i.test(label)) return
    const country = e.claims?.P17?.map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id) ?? []
    const indian = country.includes('Q668') || /\bindia/i.test(description ?? '')
    const name = label.toLowerCase()
    // Indian companies first (CSR in India), then the exact name, then names
    // starting with it; entries with no description sink.
    const match = names.includes(typed) ? 0 : name.startsWith(typed) ? 100 : 200
    out.push({
      key: `wd:${id}`, name: label, description,
      website: typeof site === 'string' ? site : null,
      wikidataId: id, organisationId: null, owner: null,
      rank: (indian ? 0 : 400) + match + (description ? 0 : 150) + order,
    })
  })
  return out.sort((a, b) => a.rank - b.rank).slice(0, 8).map(({ rank: _r, ...c }) => c)
}

/**
 * Streams a company's CSR facts and people as the search finds them.
 * supabase.functions.invoke waits for the whole answer, so this reads the
 * function's response line by line instead. Resolves when the stream ends.
 */
export async function streamPeople(
  company: { name: string; website: string | null; description: string | null; wikidataId: string | null },
  refresh: boolean,
  onEvent: (e: ExplorerEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/fr-explorer`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      Authorization: `Bearer ${session?.access_token ?? ''}`,
    },
    body: JSON.stringify({
      company: { name: company.name, website: company.website, description: company.description, wikidata_id: company.wikidataId },
      refresh,
    }),
  })
  if (!res.ok || !res.body) {
    let msg = `The search could not be reached (HTTP ${res.status}).`
    try { const b = await res.json() as { error?: string }; if (b?.error) msg = b.error } catch { /* not JSON */ }
    throw new Error(msg)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const emit = (line: string) => {
    if (!line.trim()) return
    try { onEvent(JSON.parse(line) as ExplorerEvent) } catch { /* partial or junk line */ }
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      emit(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
    }
  }
  emit(buf)
}

export type RecentLookup = {
  key: string
  name: string
  website: string | null
  description: string | null
  wikidataId: string | null
  people: number
  searchedAt: string
}

/**
 * Companies already searched whose saved result is still fresh (30 days),
 * newest first, one per company. Opening one reads the saved result, so it
 * is instant and does not use a search.
 */
export async function recentLookups(limit = 10): Promise<RecentLookup[]> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const { data } = await supabase.from('fr_explorer_lookups')
    .select('query_key, company, result, created_at')
    .like('query_key', 'v2|%')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1000)
  const seen = new Set<string>()
  const out: RecentLookup[] = []
  for (const r of (data ?? []) as Array<{
    query_key: string
    company: { name?: string; website?: string | null; description?: string | null; wikidata_id?: string | null }
    result: { people?: unknown[] } | null
    created_at: string
  }>) {
    // One line per company: the same company can be saved under its Wikidata
    // ID and under its name; the newest wins.
    const name = r.company?.name?.trim().toLowerCase()
    if (!name || seen.has(r.query_key) || seen.has(name)) continue
    seen.add(r.query_key)
    seen.add(name)
    out.push({
      key: r.query_key,
      name: r.company.name ?? name,
      website: r.company.website ?? null,
      description: r.company.description ?? null,
      wikidataId: r.company.wikidata_id ?? null,
      people: r.result?.people?.length ?? 0,
      searchedAt: r.created_at,
    })
    if (out.length >= limit) break
  }
  return out
}

/** Opens in the user's own browser, signed in or not; always a valid page. */
export function linkedinSearch(person: string, company: string): string {
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${person} ${company}`)}`
}

export const siteLabel = (u: string | null) => {
  if (!u) return ''
  try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u }
}
