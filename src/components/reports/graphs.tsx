import { LEADERSHIP_WIDGETS, LeadershipDashboard } from '../dashboards/LeadershipDashboard'
import { MONEY_WIDGETS, MoneyDashboard } from '../dashboards/MoneyDashboard'

/**
 * Every graph and table a report can pick, from Dashboards and Reports. A
 * report block stores { source, key, filters } and draws the same card live,
 * with only that one card shown.
 */
export type GraphSource = 'leadership' | 'money'

export type GraphFilters = {
  fy: string
  quarter: string
  category: string
  owner: string
  status: string
  fcra: string
}

export type GraphSpec = { source: GraphSource; key: string; filters: GraphFilters }

export const EMPTY_FILTERS: GraphFilters = { fy: '', quarter: '', category: '', owner: '', status: '', fcra: '' }

export const GRAPH_GROUPS: Array<{ source: GraphSource; label: string; items: Array<{ key: string; label: string }> }> = [
  { source: 'leadership', label: 'Leadership', items: LEADERSHIP_WIDGETS },
  { source: 'money', label: 'Grants and money', items: MONEY_WIDGETS },
]

export function graphLabel(spec: Partial<GraphSpec>): string {
  return GRAPH_GROUPS.find((g) => g.source === spec.source)?.items.find((i) => i.key === spec.key)?.label ?? 'Graph'
}

/** Which filters a graph understands. */
export function filtersFor(source: GraphSource): Array<keyof GraphFilters> {
  if (source === 'money') return ['fy', 'quarter', 'category', 'owner', 'status', 'fcra']
  return ['fy', 'quarter', 'category', 'owner']
}

export function GraphBlock({ spec }: { spec: GraphSpec }) {
  // Report graphs leave HNI companies out, like the dashboards do by default.
  const f = { ...EMPTY_FILTERS, ...spec.filters, hni: '' }
  const only = (k: string) => k === spec.key
  if (spec.source === 'money') return <MoneyDashboard filters={f} shown={only} />
  return <LeadershipDashboard filters={f} shown={only} />
}
