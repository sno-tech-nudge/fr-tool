import { QUARTER_OPTIONS } from '../lib/fy'

type CheckOption = { value: string; label: string; title?: string }

/**
 * A filter as checkboxes in one box, each option's name written above its
 * box. Takes one filter box's place in the row and shrinks with it on smaller
 * screens. Nothing ticked means everything.
 */
export function BoxChecks({ label, options, value, onChange, buttons = false, compact = false }: {
  /** For screen readers; the options' names are what shows. */
  label: string
  options: CheckOption[]
  value: string[]
  onChange: (next: string[]) => void
  /** Named buttons in the box (highlighted when on) instead of checkboxes; the filter's name sits above. */
  buttons?: boolean
  /** Narrower than a normal filter box (two short buttons need less room). */
  compact?: boolean
}) {
  const columns = { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
  // Ticked options keep the options' own order.
  const toggle = (v: string, on: boolean) => onChange(on
    ? options.map((o) => o.value).filter((x) => x === v || value.includes(x))
    : value.filter((x) => x !== v))
  if (buttons) {
    return (
      <div className={compact ? 'field qchecks qchecks--compact' : 'field qchecks'} role="group" aria-label={label}>
        <span className="field__label">{label}</span>
        <div className="qchecks__row qchecks__box qchecks__box--buttons" style={columns}>
          {options.map((o) => {
            const on = value.includes(o.value)
            return (
              <button key={o.value} type="button" className="qchecks__btn" data-on={on || undefined} aria-pressed={on} title={o.title}
                onClick={() => toggle(o.value, !on)}>
                {o.label}
              </button>
            )
          })}
        </div>
      </div>
    )
  }
  return (
    <div className="field qchecks" role="group" aria-label={label}>
      <div className="qchecks__row" style={columns}>
        {options.map((o) => (
          <span key={o.value} className="field__label" title={o.title}>{o.label}</span>
        ))}
      </div>
      <div className="qchecks__row qchecks__box" style={columns}>
        {options.map((o) => (
          <label key={o.value} className="qchecks__cell" title={o.title}>
            <input
              type="checkbox"
              aria-label={o.label}
              checked={value.includes(o.value)}
              onChange={(e) => toggle(o.value, e.currentTarget.checked)}
            />
          </label>
        ))}
      </div>
    </div>
  )
}

/** The quarter filter: Q1 to Q4, hovering a quarter shows its months. */
export function QuarterChecks({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  return <BoxChecks label="Quarter" options={QUARTER_OPTIONS} value={value} onChange={onChange} />
}
