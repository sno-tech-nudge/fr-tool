import { useEffect, useState } from 'react'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { FileChartColumn, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAccess } from '../lib/accessContext'
import { Button, ConfirmDialog, EmptyState, TableSkeleton, useToast } from '../components/ui'
import { formatDate } from '../lib/format'

export const Route = createFileRoute('/_app/reports/')({ component: ReportsList })

type ReportRow = { id: string; name: string; format: string; updated_at: string }

function ReportsList() {
  const access = useAccess()
  const toast = useToast()
  const navigate = useNavigate()
  const [rows, setRows] = useState<ReportRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<ReportRow | null>(null)

  useEffect(() => {
    let active = true
    void supabase.from('fr_reports').select('id, name, format, updated_at')
      .is('deleted_at', null).order('updated_at', { ascending: false })
      .then(({ data, error }) => {
        if (!active) return
        if (error) toast.error(error.message)
        setRows((data ?? []) as ReportRow[])
      })
    return () => { active = false }
  }, [toast])

  async function create() {
    if (!access.employeeId) return
    setBusy(true)
    try {
      const id = await newBlankReport(access.employeeId)
      void navigate({ to: '/reports/$id', params: { id } })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the report.')
      setBusy(false)
    }
  }

  async function remove() {
    if (!deleting) return
    const { error } = await supabase.from('fr_reports')
      .update({ deleted_at: new Date().toISOString() }).eq('id', deleting.id).select().single()
    if (error) toast.error(error.message)
    else {
      setRows((r) => (r ?? []).filter((x) => x.id !== deleting.id))
      toast.success('Report deleted.')
    }
    setDeleting(null)
  }

  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">Reports</h1>
        <Button iconLeft={<Plus size={15} />} disabled={busy} onClick={() => void create()}>New report</Button>
      </div>

      <section className="card stack">
        <div className="tn-micro">Your reports</div>
        {rows === null ? <TableSkeleton rows={3} cols={3} /> : rows.length === 0 ? (
          <EmptyState title="No reports yet" body="Start one with New report." />
        ) : rows.map((r) => (
          <div key={r.id} className="reportrow">
            <FileChartColumn size={16} />
            <Link to="/reports/$id" params={{ id: r.id }} className="celllink reportrow__name">{r.name}</Link>
            <span className="muted">{r.format === 'slides' ? 'Slides' : 'Document'} · {formatDate(r.updated_at)}</span>
            <Button variant="ghost" size="sm" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>
              <Trash2 size={15} />
            </Button>
          </div>
        ))}
      </section>

      <ConfirmDialog
        open={!!deleting}
        title="Delete this report?"
        body={deleting ? `"${deleting.name}" will no longer appear in your reports.` : undefined}
        confirmLabel="Delete"
        destructive
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}

async function newBlankReport(employeeId: string): Promise<string> {
  const { data, error } = await supabase.from('fr_reports')
    .insert({ employee_id: employeeId, name: 'Untitled report' }).select('id').single()
  if (error) throw new Error(error.message)
  return (data as { id: string }).id
}
