// Supabase Edge Function: fr-storage-cleanup
//
// Deletes uploads nothing points to. A contract or business card is uploaded
// before its grant or contact is saved; if the person closes the tab or the
// browser mid-way, the wizard never gets to remove it, and the file sits in
// storage for ever. Run nightly by pg_cron (sql/phase5/storage_cleanup.sql).
//
// Only two folders are touched — the ones uploads land in before a record
// exists:
//   contracts/      kept when any grant's agreement_document_path names it
//   contact-cards/  kept when any contact's card_image_path names it
// Any fr_documents.file_path also keeps a file. Deleted (soft-deleted)
// records still keep their files: only files no row of any kind names go.
// Files younger than MIN_AGE_HOURS are always kept (someone may be mid-way).
//
// Called with header x-cleanup-token = the CLEANUP_TOKEN secret (a token that
// can only do this, rather than the service key). Body: { dry_run?: boolean }
// — a dry run lists what would go and deletes nothing.
//
// Edge Functions are edited in the Supabase dashboard; this file is the source
// to paste there.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const BUCKET = 'fr-documents'
const FOLDERS = ['contracts', 'contact-cards']
const MIN_AGE_HOURS = 24
const TOKEN = Deno.env.get('CLEANUP_TOKEN') ?? ''

const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** PostgREST caps reads at 1,000 rows, the service role included. */
async function allPaths(table: string, column: string): Promise<string[]> {
  const out: string[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select(column).not(column, 'is', null).range(from, from + 999)
    if (error) throw new Error(`${table}.${column}: ${error.message}`)
    out.push(...((data ?? []) as unknown as Record<string, string>[]).map((r) => r[column]))
    if (!data || data.length < 1000) return out
  }
}

/** Every file in a folder (storage lists 1,000 at a time). */
async function filesIn(folder: string) {
  const out: Array<{ path: string; created: string }> = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(BUCKET).list(folder, { limit: 1000, offset })
    if (error) throw new Error(`list ${folder}: ${error.message}`)
    for (const f of data ?? []) {
      // f.id is null for sub-folders; dot-files are storage's folder placeholders.
      if (f.id && !f.name.startsWith('.')) out.push({ path: `${folder}/${f.name}`, created: f.created_at ?? '' })
    }
    if (!data || data.length < 1000) return out
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' })
  if (!TOKEN || req.headers.get('x-cleanup-token') !== TOKEN) return json(401, { error: 'Bad cleanup token' })
  let body: { dry_run?: boolean } = {}
  try { body = await req.json() } catch { /* empty body = a real run */ }

  try {
    const kept = new Set([
      ...await allPaths('fr_grants', 'agreement_document_path'),
      ...await allPaths('fr_contacts', 'card_image_path'),
      ...await allPaths('fr_documents', 'file_path'),
    ])
    const cutoff = Date.now() - MIN_AGE_HOURS * 3_600_000
    const orphans: string[] = []
    let scanned = 0
    for (const folder of FOLDERS) {
      for (const f of await filesIn(folder)) {
        scanned++
        const old = f.created && new Date(f.created).getTime() < cutoff
        if (old && !kept.has(f.path)) orphans.push(f.path)
      }
    }

    let deleted = 0
    if (!body.dry_run) {
      for (let i = 0; i < orphans.length; i += 100) {
        const batch = orphans.slice(i, i + 100)
        const { error } = await admin.storage.from(BUCKET).remove(batch)
        if (error) throw new Error(`remove: ${error.message}`)
        deleted += batch.length
      }
    }
    console.log('storage cleanup', JSON.stringify({ scanned, orphans: orphans.length, deleted, dry_run: !!body.dry_run }))
    return json(200, { ok: true, scanned, orphans: orphans.length, deleted, dry_run: !!body.dry_run, sample: orphans.slice(0, 20) })
  } catch (e) {
    console.error('storage cleanup', e)
    return json(500, { ok: false, error: e instanceof Error ? e.message : String(e) })
  }
})
