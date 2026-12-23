import { QUARTER_OPTIONS } from '../lib/fy'

/**
 * The quarter filter as four checkboxes in one box, Q1 to Q4 written above
 * each. It takes one filter box's place in the row and shrinks with it on
 * smaller screens. Hovering a quarter shows its months.
 */
export function QuarterChecks({ value, onChange }: {
  value: string[]
  onChange: (next: string[]) => void
}) {
  const toggle = (q: string, on: boolean) => onChange(on
    ? QUARTER_OPTIONS.map((o) => o.value).filter((v) => v === q || value.includes(v))
    : value.filter((v) => v !== q))
  return (
    <div className="field qchecks" role="group" aria-label="Quarter">
      <div className="qchecks__row">
        {QUARTER_OPTIONS.map((q) => (
          <span key={q.value} className="field__label" title={q.title}>{q.label}</span>
        ))}
      </div>
      <div className="qchecks__row qchecks__box">
        {QUARTER_OPTIONS.map((q) => (
          <label key={q.value} className="qchecks__cell" title={q.title}>
            <input
              type="checkbox"
              aria-label={q.label}
              checked={value.includes(q.value)}
              onChange={(e) => toggle(q.value, e.currentTarget.checked)}
            />
          </label>
        ))}
      </div>
    </div>
  )
}
