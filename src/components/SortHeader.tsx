import { ArrowDown, ArrowUp } from 'lucide-react'

/**
 * A table header you click to sort: ascending, then descending, then back to
 * the list's own order. The choice lives in the URL as `column` or `-column`
 * (descending), so a sorted view is shareable and the database can do the
 * sorting across every page of results.
 */
export function nextSort(current: string, col: string): string {
  if (current === col) return `-${col}`
  if (current === `-${col}`) return ''
  return col
}

export function parseSort(value: string): { col: string; ascending: boolean } | null {
  if (!value) return null
  return value.startsWith('-') ? { col: value.slice(1), ascending: false } : { col: value, ascending: true }
}

export function SortTh({ label, col, sort, onSort, width }: {
  label: string
  col: string
  sort: string
  onSort: (next: string) => void
  width?: string
}) {
  const active = parseSort(sort)?.col === col ? parseSort(sort) : null
  return (
    <th style={width ? { width } : undefined} aria-sort={active ? (active.ascending ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sortth" onClick={() => onSort(nextSort(sort, col))}>
        {label}
        {active ? (active.ascending ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
      </button>
    </th>
  )
}
