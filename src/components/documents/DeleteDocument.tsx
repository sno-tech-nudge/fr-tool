import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAccess } from '../../lib/accessContext'
import { Button, ConfirmDialog, useToast } from '../ui'

/**
 * The bin icon on a document row, with its confirmation. The file is marked
 * deleted (it stays in storage until the nightly clean-up); only the deal's
 * owners may do it, which the database checks: for anyone else no row changes.
 */
export function DeleteDocument({ doc, onDeleted }: {
  doc: { id: string; name: string; milestone_id?: string | null }
  onDeleted: (id: string) => void
}) {
  const toast = useToast()
  const access = useAccess()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  async function remove() {
    setBusy(true)
    const { data, error } = await supabase.from('fr_documents')
      .update({ deleted_at: new Date().toISOString(), updated_by: access.employeeId })
      .eq('id', doc.id)
      .select('id')
    setBusy(false)
    setConfirming(false)
    if (error) { toast.error(error.message); return }
    if (!data?.length) { toast.error("Only this deal's owners can delete its documents."); return }
    toast.success('Document deleted.')
    onDeleted(doc.id)
  }

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        data-write
        onClick={() => setConfirming(true)}
        disabled={busy}
        aria-label={`Delete ${doc.name}`}
        title="Delete"
      >
        <Trash2 size={14} />
      </Button>
      {createPortal(
        <ConfirmDialog
          open={confirming}
          title={`Delete ${doc.name}?`}
          body={doc.milestone_id
            ? 'It will be removed from the tool, and from the report it is attached to.'
            : 'It will be removed from the tool.'}
          confirmLabel="Delete"
          destructive
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />,
        document.body,
      )}
    </>
  )
}
