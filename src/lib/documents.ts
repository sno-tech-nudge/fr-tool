import { supabase } from './supabase'

/**
 * Files people upload — business cards and signed agreements — and the OCR
 * pass over them.
 *
 * The bucket is private: nothing is ever served by a public URL. Reading a
 * file means minting a short-lived signed URL, so a link pasted into a chat
 * stops working rather than leaking a donor contract indefinitely.
 *
 * Extraction itself runs in the `fr-extract` Edge Function, because the Gemini
 * key must never reach the browser bundle.
 */

export const DOCS_BUCKET = 'fr-documents'

/** Gemini takes the file inline, and base64 inflates it by a third. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_CONTRACT_BYTES = 12 * 1024 * 1024

export const CONTRACT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']

export type ContactCardFields = {
  full_name: string | null
  designation: string | null
  organisation_name: string | null
  email: string | null
  phone: string | null
  linkedin_url: string | null
  website: string | null
  address: string | null
}

export type ContractTranche = {
  sequence_no: number | null
  due_date: string | null
  amount: number | null
  condition_note: string | null
  /** The document's own words for this payment. */
  source_quote?: string | null
}

export type ContractMilestone = {
  title: string | null
  due_date: string | null
  source_quote?: string | null
}

/** Where a value came from: the document's own words, and the page. */
export type ContractEvidence = { field: string; quote: string | null; page: number | null }

export type ContractFields = {
  agreement_number: string | null
  total_value: number | null
  currency: string | null
  signed_date: string | null
  start_date: string | null
  end_date: string | null
  is_foreign_contribution: boolean | null
  programs: string[]
  tranches: ContractTranche[]
  /** The reporting/communication timeline — e.g. an Annexure of report names and due dates. */
  reporting_milestones: ContractMilestone[]
  /** Reporting stated as a rule without dates ("quarterly, within 15 days of quarter end"). */
  reporting_rules?: Array<{
    report: string | null; frequency: string | null; days_after_period_end: number | null; source_quote?: string | null
  }>
  /** A short quote behind each header value, for the person checking it. */
  evidence?: ContractEvidence[]

  /** True when the agreement mentions social media publicity, even if subject to approval. */
  social_media_mention: boolean | null
  /** Bulleted plain-text digest of the terms that matter, boilerplate left out. */
  summary: string | null
}

function extensionOf(file: File): string {
  const named = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() : ''
  if (named && /^[a-z0-9]{1,5}$/.test(named)) return named
  return file.type === 'application/pdf' ? 'pdf' : 'bin'
}

export function readableSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Returns the storage path, which is what gets stored on the record. */
export async function uploadDocument(
  folder: 'contact-cards' | 'contracts', file: File,
): Promise<string> {
  const path = `${folder}/${crypto.randomUUID()}.${extensionOf(file)}`
  const { error } = await supabase.storage.from(DOCS_BUCKET).upload(path, file, {
    contentType: file.type || undefined,
    upsert: false,
  })
  if (error) throw new Error(error.message)
  return path
}

/** Abandoned uploads are cleaned up rather than left behind in the bucket. */
export async function removeDocument(path: string): Promise<void> {
  await supabase.storage.from(DOCS_BUCKET).remove([path])
}

export async function documentUrl(path: string, download = false): Promise<string> {
  const { data, error } = await supabase.storage
    .from(DOCS_BUCKET)
    .createSignedUrl(path, 600, download ? { download: true } : undefined)
  if (error || !data) throw new Error(error?.message ?? 'Could not open that file.')
  return data.signedUrl
}

/** supabase-js buries the function's own message inside a Response. */
async function describeFunctionError(error: unknown): Promise<string> {
  const context = (error as { context?: Response }).context
  if (context && typeof context.json === 'function') {
    try {
      const body = await context.json() as { error?: string }
      if (body?.error) return body.error
    } catch { /* not JSON — fall through */ }
  }
  return error instanceof Error ? error.message : 'The extraction service could not be reached.'
}

async function invokeExtract<T>(kind: 'contact_card' | 'contract', path: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('fr-extract', { body: { kind, path } })
  if (error) throw new Error(await describeFunctionError(error))
  const payload = data as { ok?: boolean; error?: string; fields?: T } | null
  if (!payload?.ok || !payload.fields) {
    throw new Error(payload?.error ?? 'Nothing could be read from that file.')
  }
  return payload.fields
}

export const extractContactCard = (path: string) =>
  invokeExtract<ContactCardFields>('contact_card', path)

export const extractContract = (path: string) =>
  invokeExtract<ContractFields>('contract', path)

/**
 * Reads a contract as a stream: `onPartial` gets whatever is complete so far
 * (every few hundred milliseconds), and the promise resolves with the full
 * result. supabase.functions.invoke waits for the whole answer, so this reads
 * the function's response line by line instead.
 */
export async function extractContractStream(
  path: string,
  onPartial: (fields: Partial<ContractFields>) => void,
): Promise<ContractFields> {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/fr-extract`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      Authorization: `Bearer ${session?.access_token ?? ''}`,
    },
    body: JSON.stringify({ kind: 'contract', path, stream: true }),
  })
  if (!res.ok || !res.body) {
    let msg = `The extraction service could not be reached (HTTP ${res.status}).`
    try { const b = await res.json() as { error?: string }; if (b?.error) msg = b.error } catch { /* not JSON */ }
    throw new Error(msg)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let final: ContractFields | null = null
  let failure: string | null = null
  const handle = (line: string) => {
    if (!line.trim()) return
    let e: { type?: string; fields?: unknown; error?: string }
    try { e = JSON.parse(line) } catch { return }
    if (e.type === 'partial' && e.fields) onPartial(e.fields as Partial<ContractFields>)
    else if (e.type === 'done' && e.fields) final = e.fields as ContractFields
    else if (e.type === 'error') failure = e.error ?? 'Nothing could be read from that file.'
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, nl)); buf = buf.slice(nl + 1) }
  }
  handle(buf)
  if (failure) throw new Error(failure)
  if (!final) throw new Error('The reading stopped before it finished. Try again.')
  return final
}
