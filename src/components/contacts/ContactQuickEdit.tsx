import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Button, Drawer, useToast } from '../ui'
import { SearchSelect } from '../SearchSelect'
import { useEmployees } from '../../hooks/useEmployees'
import { useAccess } from '../../lib/accessContext'
import { TagsField, cleanTags, useContactTags } from './TagsField'
import type { Contact } from './ContactForm'

/**
 * One field at a time from a contact row's ⋮ menu: the owner, or the tags.
 * Saves with .select().single() and hands the saved row back.
 */
export function ContactQuickEdit({
  contact, mode, ownerNames, onClose, onSaved,
}: {
  contact: Contact | null
  mode: 'owner' | 'tags' | null
  /** Owner names already on contacts (people without an account included). */
  ownerNames: string[]
  onClose: () => void
  onSaved: (contact: Contact) => void
}) {
  const toast = useToast()
  const access = useAccess()
  const { employees } = useEmployees()
  const tagSuggestions = useContactTags()
  const [owner, setOwner] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const open = !!contact && !!mode

  useEffect(() => {
    if (!contact) return
    setOwner(contact.relationship_owner_name ?? '')
    setTags(contact.tags ?? [])
  }, [contact, mode])

  async function save() {
    if (!contact || !mode) return
    const patch = mode === 'owner'
      ? { relationship_owner_name: owner.trim() || null }
      : { tags: cleanTags(tags) }
    setBusy(true)
    const { data, error } = await supabase.from('fr_contacts')
      .update({ ...patch, updated_by: access.employeeId })
      .eq('id', contact.id).select().single()
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(mode === 'owner' ? 'Owner changed.' : 'Tags saved.')
    onSaved(data as Contact)
    onClose()
  }

  // Team members first, then other owners' names, no repeats.
  const names = [
    ...employees.map((e) => e.name),
    ...ownerNames.filter((n) => !employees.some((e) => e.name.toLowerCase() === n.toLowerCase())),
  ]

  return (
    <Drawer
      open={open}
      title={mode === 'owner' ? `Change owner · ${contact?.full_name ?? ''}` : `Tags · ${contact?.full_name ?? ''}`}
      onClose={onClose}
      width={420}
      footer={
        <>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      {mode === 'owner' ? (
        <SearchSelect
          label="Relationship owner"
          freeText
          value={owner}
          options={names.map((n) => ({ value: n, label: n }))}
          onChange={setOwner}
        />
      ) : mode === 'tags' ? (
        <TagsField label="Tags" value={tags} onChange={setTags} suggestions={tagSuggestions} />
      ) : null}
    </Drawer>
  )
}
