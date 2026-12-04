import { supabase } from './supabase'
import { currentFiscalYear, fiscalQuarter, parseFyList } from './fy'

/**
 * Pipeline movement, as the team's quarterly review works it out:
 *   movement = value now x weight now - value at start x weight at start
 * The start is a saved copy of every deal (sql/phase5/pipeline_movement.sql);
 * the end is today while the period is still running.
 */

export type MovementRow = {
  key: string
  id: string | null
  name: string
  org: string | null
  stage_start: string | null
  stage_end: string | null
  w_start: number | null
  w_end: number | null
  v_start: number | null
  v_end: number | null
  category: string | null
  track: string | null
  owner: string | null
  in_start: boolean
  in_end: boolean
  movement: number
}

export type MovementResult = {
  start_date: string | null
  end_date: string | null
  live: boolean
  rows: MovementRow[]
}

export type Period = { from: string; to: string; label: string }

const QUARTER_START_MONTH: Record<string, number> = { Q1: 4, Q2: 7, Q3: 10, Q4: 1 }

const iso = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01`

/** One fiscal quarter as [first day, first day of the next quarter). */
function quarterRange(fyStart: number, q: string): { from: string; to: string } {
  const m = QUARTER_START_MONTH[q]
  const y = q === 'Q4' ? fyStart + 1 : fyStart
  const nm = m + 3 > 12 ? m + 3 - 12 : m + 3
  const ny = m + 3 > 12 ? y + 1 : y
  return { from: iso(y, m), to: iso(ny, nm) }
}

const fyStartYear = (label: string) => Number(/^FY (\d{4})/.exec(label)?.[1])

/**
 * The period the year and quarter filters describe. Nothing picked means this
 * quarter; a year alone means that whole year; quarters alone mean this year's;
 * several pick the span from the first to the last.
 */
export function movementPeriod(fy: string, quarter: string): Period {
  const years = parseFyList(fy).map(fyStartYear).filter(Number.isFinite)
  let quarters = parseFyList(quarter).filter((q) => q in QUARTER_START_MONTH)
  if (!years.length && !quarters.length) quarters = [fiscalQuarter(new Date()) ?? 'Q1']
  const ys = years.length ? years : [fyStartYear(currentFiscalYear())]
  const ranges = quarters.length
    ? ys.flatMap((y) => quarters.map((q) => quarterRange(y, q)))
    : ys.map((y) => ({ from: iso(y, 4), to: iso(y + 1, 4) }))
  const from = ranges.map((r) => r.from).sort()[0]
  const to = ranges.map((r) => r.to).sort().slice(-1)[0]
  return { from, to, label: `${shortDate(from)} to ${shortDate(dayBefore(to))}` }
}

export function dayBefore(d: string): string {
  const t = new Date(`${d}T00:00:00`)
  t.setDate(t.getDate() - 1)
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}

export function shortDate(d: string | null): string {
  if (!d) return '—'
  return new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export async function fetchMovement(args: {
  period: Period
  category?: string
  owner?: string
  test?: boolean
}): Promise<MovementResult> {
  const { data, error } = await supabase.rpc('fr_pipeline_movement', {
    p_from: args.period.from,
    p_to: args.period.to,
    p_capital_category: args.category || null,
    p_owner: args.owner || null,
    p_test: Boolean(args.test),
  })
  if (error) throw new Error(error.message)
  const r = data as MovementResult
  return { ...r, rows: (r.rows ?? []).map((x) => ({ ...x, movement: Number(x.movement) })) }
}

export const dealLabel = (r: MovementRow) => r.org || r.name
