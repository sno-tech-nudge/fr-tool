import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Button, ConfirmDialog, useToast } from './ui'

type Kind = 'fr_organisations' | 'fr_contacts' | 'fr_opportunities' | 'fr_grants'
const NOUN: Record<Kind, string> = {
  fr_organisations: 'company', fr_contacts: 'contact', fr_opportunities: 'deal', fr_grants: 'grant',
}

/**
 * The delete button in an edit form's footer, with its confirmation. Deleting
 * marks the record deleted through fr_soft_delete (sql/phase5/soft_delete.sql),
 * which checks who may delete it; from then on it is gone from every screen.
 */
export function DeleteRecord({ table, id, onDeleted, disabled = false, label }: {
  table: Kind
  id: string
  onDeleted: () => void
  disabled?: boolean
  /** Shown beside the bin icon; without it the button is the icon alone. */
  label?: string
}) {
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const noun = NOUN[table]

  async function remove() {
    setBusy(true)
    const { error } = await supabase.rpc('fr_soft_delete', { p_table: table, p_id: id })
    setBusy(false)
    setConfirming(false)
    if (error) { toast.error(error.message); return }
    toast.success(`${noun[0].toUpperCase()}${noun.slice(1)} deleted.`)
    onDeleted()
  }

  return (
    <>
      {label ? (
        <Button variant="ghost" iconLeft={<Trash2 size={15} />} onClick={() => setConfirming(true)} disabled={disabled || busy}>
          {label}
        </Button>
      ) : (
        <Button variant="ghost" onClick={() => setConfirming(true)} disabled={disabled || busy} aria-label={`Delete ${noun}`} title={`Delete ${noun}`}>
          <Trash2 size={15} />
        </Button>
      )}
      {createPortal(
        <ConfirmDialog
          open={confirming}
          title={`Delete this ${noun}?`}
          body={`It disappears from every page, list and dashboard.`}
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
