import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { EmptyState, TableSkeleton } from '../ui'
import { CAPITAL_CATEGORIES, labelOf } from '../../lib/enums'
import { dayBefore, dealLabel, fetchMovement, movementPeriod, shortDate, type MovementResult, type MovementRow } from '../../lib/movement'
import type { SheetSpec } from '../../lib/export/workbook'
import type { DashboardFilters } from '../../routes/_app.dashboards'
import { isHniCompany } from '../../lib/hni'

const CRORE = 1e7
const cr = (v: number | null) => (Number(v ?? 0) / CRORE).toFixed(2)
const pct = (w: number | null) => (w == null ? '—' : `${w}%`)

function signedCr(v: number): string {
  const r = Math.round((v / CRORE) * 100) / 100
  if (r === 0) return '0.00'
  return `${r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}`
}

/**
 * The review deck's "pipeline movement" table: each deal's value and weight at
 * the start of the period and now (or at its end), and the change in weighted
 * value. Grouped by capital category with a total on top. Nothing picked means
 * this quarter; the year and quarter filters change the period.
 */
export function MovementTable({
  filters, sheetsRef,
}: {
  filters: DashboardFilters
  sheetsRef: { current: (() => SheetSpec[]) | null }
}) {
  const period = useMemo(() => movementPeriod(filters.fy, filters.quarter), [filters.fy, filters.quarter])
  // ?movement=test reads the deck's AMJ numbers saved as test snapshots.
  const test = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('movement') === 'test'
  const [result, setResult] = useState<MovementResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setResult(null)
    setError(null)
    fetchMovement({ period, category: filters.category, owner: filters.owner, test })
      .then((r) => { if (active) setResult(r) })
      .catch((e: Error) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [period, filters.category, filters.owner, test])

  // HNI companies are left out unless the filter says Show; totals are summed from these rows.
  const rows = result ? (filters.hni === 'show' ? result.rows : result.rows.filter((r) => !isHniCompany(r.org))) : null
  const groups = useMemo(() => CAPITAL_CATEGORIES
    .map((c) => ({ key: c.value, label: c.label, rows: (rows ?? []).filter((r) => r.category === c.value) }))
    .filter((g) => g.rows.length), [rows])
  const total = (rows ?? []).reduce((s, r) => s + r.movement, 0)
  const live = result?.live ?? true
  const now = live ? 'QTD' : 'Q end'
  const span = result?.start_date
    ? `${shortDate(result.start_date)} to ${live ? 'today' : shortDate(result.end_date ? dayBefore(result.end_date) : null)}`
    : period.label

  useEffect(() => {
    sheetsRef.current = () => (rows ? [movementSheet(rows, span)] : [])
    return () => { sheetsRef.current = null }
  }, [rows, span, sheetsRef])

  return (
    <section className="card stack" data-widget="movement">
      <div>
        <div className="tn-micro">Pipeline movement</div>
        <p className="chartsub tn-num">{span}{test ? ' · test data' : ''}</p>
      </div>
      {error ? <EmptyState title="Could not load pipeline movement" body={error} />
        : !rows ? <TableSkeleton rows={6} cols={7} />
          : !result?.start_date ? (
            <EmptyState title="No starting point for this period" body="Movement starts from the copy of the pipeline saved at the start of each quarter." />
          ) : !groups.length ? <EmptyState title="Nothing to show" body="No deals match these filters." /> : (
            <div className="tablewrap mvtable__scroll">
              <table className="table table--dense">
                <thead>
                  <tr>
                    <th>Donor</th>
                    <th style={{ width: 64 }}>Type</th>
                    <th style={{ width: 104, textAlign: 'right' }}>Value Q start (₹ Cr)</th>
                    <th style={{ width: 92, textAlign: 'right' }}>Weightage Q start</th>
                    <th style={{ width: 104, textAlign: 'right' }}>Value {now} (₹ Cr)</th>
                    <th style={{ width: 92, textAlign: 'right' }}>Weightage {now}</th>
                    <th style={{ width: 112, textAlign: 'right' }}>Movement {now} (₹ Cr)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="mvtable__total">
                    <td colSpan={6}>Total (₹ Cr)</td>
                    <td className="tn-num" style={{ textAlign: 'right' }}>{signedCr(total)}</td>
                  </tr>
                </tbody>
                {groups.map((g) => (
                  <tbody key={g.key}>
                    <tr className="mvtable__group">
                      <td colSpan={6}>{g.label} (₹ Cr)</td>
                      <td className="tn-num" style={{ textAlign: 'right' }}>{signedCr(g.rows.reduce((s, r) => s + r.movement, 0))}</td>
                    </tr>
                    {g.rows.map((r) => <Row key={r.key} r={r} />)}
                  </tbody>
                ))}
              </table>
            </div>
          )}
    </section>
  )
}

function Row({ r }: { r: MovementRow }) {
  return (
    <tr>
      <td>
        {r.id ? <Link to="/opportunities/$id" params={{ id: r.id }} className="celllink">{dealLabel(r)}</Link> : dealLabel(r)}
      </td>
      <td className="muted">{r.track ?? '—'}</td>
      <td className="tn-num" style={{ textAlign: 'right' }}>{r.in_start ? cr(r.v_start) : '0.00'}</td>
      <td className="tn-num muted" style={{ textAlign: 'right' }}>{r.in_start ? pct(r.w_start) : '0%'}</td>
      <td className="tn-num" style={{ textAlign: 'right' }}>{r.in_end ? cr(r.v_end) : '0.00'}</td>
      <td className="tn-num muted" style={{ textAlign: 'right' }}>{r.in_end ? pct(r.w_end) : '0%'}</td>
      <td className="tn-num" style={{ textAlign: 'right', color: r.movement < 0 ? 'var(--rag-red)' : undefined }}>
        {signedCr(r.movement)}
      </td>
    </tr>
  )
}

function movementSheet(rows: MovementRow[], span: string): SheetSpec {
  return {
    name: 'Pipeline movement',
    columns: [
      { header: 'Donor', width: 28 }, { header: 'Deal', width: 34 }, { header: 'Capital category', width: 16 },
      { header: 'Type', width: 8 }, { header: 'Owner', width: 20 },
      { header: 'Value at start (INR)', kind: 'inr', width: 18 }, { header: 'Weightage at start', kind: 'pct', width: 16 },
      { header: 'Value now (INR)', kind: 'inr', width: 18 }, { header: 'Weightage now', kind: 'pct', width: 14 },
      { header: `Movement (INR) · ${span}`, kind: 'inr', width: 30 },
    ],
    rows: rows.map((x) => [
      x.org ?? '', x.name, x.category ? labelOf(CAPITAL_CATEGORIES, x.category) : '', x.track ?? '', x.owner ?? '',
      x.in_start ? Number(x.v_start ?? 0) : 0, x.in_start ? x.w_start : 0,
      x.in_end ? Number(x.v_end ?? 0) : 0, x.in_end ? x.w_end : 0,
      Math.round(x.movement),
    ]),
  }
}
