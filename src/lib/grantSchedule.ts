import { toISODate } from './format'
import { fiscalYear } from './fy'

/**
 * The money-splitting and reporting-template maths shared by every place a
 * grant gets created — the Won-wizard and the standalone Add grant form.
 *
 * Kept in one file rather than duplicated: a grant's tranche schedule is real
 * money, and this codebase has already shipped one FX bug from the same
 * calculation living in two places and drifting apart.
 */

/** Round to paisa/cents — the one rounding rule every split below uses. */
export const round2 = (n: number) => Math.round(n * 100) / 100

export function addMonths(d: Date, n: number) {
  const out = new Date(d)
  out.setMonth(out.getMonth() + n)
  return out
}

/** An instalment as the UI edits it — amount stays a string until submit. */
export type ScheduleRow = {
  due_date: string
  amount: string
  condition_note: string
  /** Why this row is here: the contract's words, and how a date was worked out. */
  source?: string
}

export type EvenInstalment = { due_date: string; amount: number; amountInr: number }

/**
 * Splits a grant's value into `count` evenly spaced instalments across its
 * term, in both the grant's own currency and INR. The last instalment absorbs
 * rounding in EACH column independently, so a foreign-currency schedule sums
 * exactly in both currencies rather than one column drifting by a paisa.
 */
export function evenSchedule(
  count: number, valueNative: number, valueInr: number, start: string, end: string,
): EvenInstalment[] {
  const from = new Date(start).getTime()
  const to = new Date(end).getTime()
  const gap = count > 1 ? (to - from) / (count - 1) : 0
  const each = round2(valueNative / count)
  const eachInr = round2(valueInr / count)
  return Array.from({ length: count }, (_, i) => {
    const last = i === count - 1
    return {
      due_date: toISODate(new Date(from + gap * i)),
      amount: last ? round2(valueNative - each * (count - 1)) : each,
      amountInr: last ? round2(valueInr - eachInr * (count - 1)) : eachInr,
    }
  })
}

export type MilestoneDraft = {
  milestone_type_id: string | null
  title: string
  due_date: string
  include: boolean
  /** Why this report is here: the contract's words, and how its date was worked out. */
  source?: string
}

export type MilestoneTemplate = {
  id: string
  capital_category: string
  milestone_type_id: string | null
  name: string
  recurrence: string
  offset_months: number
}

/* ---------- reporting periods ----------
   Every report is named for the period it covers (what it reports on), not
   when it is due: a progress report due 15 Oct covers Jul–Sep, so it is
   "Q2 FY 2024-25 (Jul–Sep)". Periods follow the Indian financial year:
   Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar; H1 Apr–Sep, H2 Oct–Mar. */

export type Frequency = 'monthly' | 'quarterly' | 'half_yearly' | 'annually' | 'once'

const STEP: Record<string, number> = { monthly: 1, quarterly: 3, half_yearly: 6, annually: 12, once: 0 }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** yyyy-mm-dd as a local date (no time-zone drift). */
function day(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** The start of the financial-year-aligned period of `step` months that holds `d`. */
function periodStartOn(d: Date, step: number): Date {
  if (step <= 1) return new Date(d.getFullYear(), d.getMonth(), 1)
  const fyMonth = (d.getMonth() + 9) % 12 // months since April
  const startFyMonth = fyMonth - (fyMonth % step)
  const month = (startFyMonth + 3) % 12
  const year = d.getMonth() < 3 && month >= 3 ? d.getFullYear() - 1 : d.getFullYear()
  return new Date(year, month, 1)
}

/** "Q2 FY 2024-25 (Jul–Sep)", "H1 FY 2024-25 (Apr–Sep)", "FY 2024-25", "Sep 2024". */
export function periodLabel(start: Date, step: number): string {
  const fy = fiscalYear(start) ?? ''
  const end = plusDays(addMonths(start, step), -1)
  const span = `${MON[start.getMonth()]}–${MON[end.getMonth()]}`
  const aligned = periodStartOn(start, step).getTime() === start.getTime()
  if (step === 1) return `${MON[start.getMonth()]} ${start.getFullYear()}`
  if (aligned && step === 3) return `Q${(((start.getMonth() + 9) % 12) / 3) + 1} ${fy} (${span})`
  if (aligned && step === 6) return `${start.getMonth() === 3 ? 'H1' : 'H2'} ${fy} (${span})`
  if (aligned && step === 12) return fy
  return `${MON[start.getMonth()]} ${start.getFullYear()}–${MON[end.getMonth()]} ${end.getFullYear()}`
}

/**
 * The period a report due on `due` covers: the last full period that ended on
 * or before it. A report due on a period's last day covers that period.
 */
export function coveredPeriod(due: string, step: number): string {
  const end = periodStartOn(plusDays(day(due), 1), step)
  return periodLabel(addMonths(end, -step), step)
}

/** Report names already carry a period ("Q1", "H2", "FY 2024-25", "Sep 2024")? */
const HAS_PERIOD = /\b(Q[1-4]|H[12])\b|FY\s?\d{2,4}|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}\b/i

/** Guess how often a report named only in a table recurs, from its name. */
function stepFromTitle(title: string): number {
  if (/annual|yearly|audit|utili[sz]ation|\bUC\b/i.test(title)) return 12
  if (/half[- ]?year|semi[- ]?annual|six[- ]?month/i.test(title)) return 6
  if (/month/i.test(title)) return 1
  return 3
}

/** Expands one template into the dates it falls due across the grant term. */
export function expandTemplate(t: MilestoneTemplate, start: string, end: string): MilestoneDraft[] {
  const step = STEP[t.recurrence] ?? 0
  const endAt = new Date(end)
  const first = addMonths(new Date(start), t.offset_months ?? 0)
  if (step === 0) {
    return [{
      milestone_type_id: t.milestone_type_id,
      title: t.name,
      due_date: toISODate(first > endAt ? endAt : first),
      include: true,
    }]
  }
  const out: MilestoneDraft[] = []
  let cursor = first
  let guard = 0
  while (cursor <= endAt && guard++ < 40) {
    const due = toISODate(cursor)
    out.push({
      milestone_type_id: t.milestone_type_id,
      title: `${t.name} · ${coveredPeriod(due, step)}`,
      due_date: due,
      include: true,
    })
    cursor = addMonths(cursor, step)
  }
  return out
}

/**
 * A reporting row read off a contract's table — no template type, so it
 * starts blank. Rows whose name carries no period get the one they cover.
 */
export function milestonesFromContractRows(
  rows: Array<{ title: string | null; due_date: string | null; source_quote?: string | null }>,
): MilestoneDraft[] {
  return rows
    .filter((r) => r.title || r.due_date)
    .map((r) => {
      const title = (r.title ?? '').trim()
      const due = r.due_date ?? ''
      const labelled = title && due && /^\d{4}-\d{2}-\d{2}$/.test(due) && !HAS_PERIOD.test(title)
        ? `${title} · ${coveredPeriod(due, stepFromTitle(title))}`
        : title
      const source = r.source_quote ? `“${r.source_quote.trim()}”` : undefined
      return { milestone_type_id: null, title: labelled, due_date: due, include: true, source }
    })
}

/** A reporting rule the contract states without dates ("quarterly, within 15 days"). */
export type ReportingRule = {
  report: string | null
  frequency: string | null
  days_after_period_end: number | null
  source_quote?: string | null
}

/**
 * Lays a contract's reporting rules out across the grant term: one row per
 * financial-year-aligned period that overlaps the term, due the stated number
 * of days after the period ends (on its last day when the contract gives no
 * number). A one-off report falls due at the end of the term.
 */
/** A report name's own words, without frequency words or filler. */
function nameWords(name: string): Set<string> {
  return new Set(name.toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(reports?|monthly|quarterly|half|yearly|annual(ly)?|the|a|an|and|of|with|along|on|for)$/.test(w)))
}

/**
 * The same report is often mentioned in two places of one contract
 * ("quarterly report", then "quarterly progress reports"), and the reader may
 * list it twice. Two rules with the same frequency are one report when one
 * name adds nothing the other lacks; the more descriptive name is kept.
 */
export function dedupeRules(rules: ReportingRule[]): ReportingRule[] {
  const kept: ReportingRule[] = []
  const inside = (x: Set<string>, y: Set<string>) => [...x].every((w) => y.has(w))
  for (const r of rules) {
    const words = nameWords(r.report ?? '')
    const twin = kept.findIndex((k) => {
      if (k.frequency !== r.frequency) return false
      const other = nameWords(k.report ?? '')
      return inside(words, other) || inside(other, words)
    })
    if (twin < 0) { kept.push(r); continue }
    // Keep whichever name says more, and any number of days either one states.
    const k = kept[twin]
    const richer = words.size > nameWords(k.report ?? '').size ? r : k
    kept[twin] = { ...richer, days_after_period_end: richer.days_after_period_end ?? k.days_after_period_end ?? r.days_after_period_end }
  }
  return kept
}

export function milestonesFromRules(rules: ReportingRule[], start: string, end: string): MilestoneDraft[] {
  if (!start || !end) return []
  const termStart = day(start)
  const termEnd = day(end)
  const out: MilestoneDraft[] = []
  for (const r of dedupeRules(rules)) {
    const name = (r.report ?? '').trim()
    const step = STEP[r.frequency ?? '']
    if (!name || step === undefined) continue
    const after = Math.max(0, Math.round(r.days_after_period_end ?? 0))
    // How the dates were worked out, said plainly next to the contract's words.
    const how = step === 0
      ? (after ? `due ${after} days after the term ends` : 'due when the term ends')
      : `one per ${{ 1: 'month', 3: 'quarter', 6: 'half-year', 12: 'financial year' }[step]} across the term, ${after ? `due ${after} days after each period ends` : 'due on the last day of each period (the contract gives no number of days)'}`
    const source = `${r.source_quote ? `“${r.source_quote.trim()}” — ` : ''}${how}`
    if (step === 0) {
      out.push({ milestone_type_id: null, title: name, due_date: toISODate(plusDays(termEnd, after)), include: true, source })
      continue
    }
    let p = periodStartOn(termStart, step)
    let guard = 0
    while (p <= termEnd && guard++ < 60) {
      const next = addMonths(p, step)
      const due = plusDays(plusDays(next, -1), after)
      out.push({ milestone_type_id: null, title: `${name} · ${periodLabel(p, step)}`, due_date: toISODate(due), include: true, source })
      p = next
    }
  }
  return out.sort((a, b) => a.due_date.localeCompare(b.due_date))
}
