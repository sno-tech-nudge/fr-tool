import { useEffect, useId, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabase'

/** Tags already used on contacts, for suggestions (counted in the database). */
export function useContactTags(): string[] {
  const [tags, setTags] = useState<string[]>([])
  useEffect(() => {
    void supabase.from('fr_contact_tag_names').select('name').order('name')
      .then(({ data }) => setTags(((data ?? []) as Array<{ name: string }>).map((r) => r.name)))
  }, [])
  return tags
}

/** Clean a list of tags: trimmed, single-spaced, no duplicates (any case). */
export function cleanTags(tags: string[]): string[] {
  const out: string[] = []
  for (const raw of tags) {
    const t = raw.trim().replace(/\s+/g, ' ').slice(0, 40)
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t)
  }
  return out.slice(0, 20)
}

/** Tags as chips; type and press Enter (or a comma) to add, × to remove. */
export function TagsField({
  label, value, onChange, suggestions,
}: {
  label: string
  value: string[]
  onChange: (tags: string[]) => void
  suggestions: string[]
}) {
  const id = useId()
  const listId = useId()
  const [text, setText] = useState('')

  const add = (raw: string) => {
    if (raw.trim()) onChange(cleanTags([...value, raw]))
    setText('')
  }

  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label}</label>
      <div className="tagsfield">
        {value.map((t) => (
          <span key={t} className="tagchip">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((v) => v !== t))}>
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          list={listId}
          className="tagsfield__input"
          // Not a login field: stops the browser offering saved emails here.
          autoComplete="off"
          value={text}
          onChange={(e) => {
            const v = e.currentTarget.value
            if (v.endsWith(',')) add(v.slice(0, -1))
            else setText(v)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(text) }
            else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => add(text)}
        />
        <datalist id={listId}>
          {suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()))
            .map((s) => <option key={s} value={s} />)}
        </datalist>
      </div>
    </div>
  )
}
