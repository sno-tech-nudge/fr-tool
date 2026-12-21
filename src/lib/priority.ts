/** Deal priority, set by the owner (sql/phase5/deal_priority.sql). Blank until picked. */
export const PRIORITIES = ['P0', 'P1', 'P2'] as const
export type Priority = typeof PRIORITIES[number]

/** Red, amber, green: P0 is the most urgent. */
export function priorityTone(p: string | null | undefined): 'red' | 'amber' | 'green' | null {
  return p === 'P0' ? 'red' : p === 'P1' ? 'amber' : p === 'P2' ? 'green' : null
}

/** For sorting: P0 first, blank last. */
export function priorityRank(p: string | null | undefined): number {
  const i = PRIORITIES.indexOf(p as Priority)
  return i < 0 ? PRIORITIES.length : i
}
