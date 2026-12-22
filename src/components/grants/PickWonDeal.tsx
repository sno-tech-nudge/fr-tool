import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Button, Drawer, EmptyState, Skeleton } from '../ui'
import { SearchSelect } from '../SearchSelect'
import { usePipelineStages } from '../../hooks/usePipelineStages'
import type { WonOpportunity } from './GrantWizard'

type Candidate = WonOpportunity & { fr_organisations: { name: string } | null }

const COLS = 'id, name, organisation_id, capital_category, amount, currency, amount_inr, owner_user_id, '
  + 'pm_owner_user_id, expected_close_date, fr_organisations(name)'

/**
 * Add grant on the Grants page: first pick the won deal the grant belongs to,
 * then the usual grant form opens for it. Only Closed won deals without a
 * grant are offered; a deal that is not won yet gets its grant by moving it
 * to Closed won on its own page.
 */
export function PickWonDeal({ open, onClose, onPick, onDirect }: {
  open: boolean
  onClose: () => void
  onPick: (deal: WonOpportunity) => void
  /** A grant with no deal behind it: the grant form on its own, picking the company there. */
  onDirect: () => void
}) {
  const { stages } = usePipelineStages()
  const [deals, setDeals] = useState<Candidate[] | null>(null)
  const [picked, setPicked] = useState('')

  useEffect(() => {
    if (!open) return
    const won = stages.filter((s) => s.terminal_type === 'won').map((s) => s.id)
    if (!won.length) return
    let active = true
    setDeals(null)
    setPicked('')
    void (async () => {
      const [d, g] = await Promise.all([
        supabase.from('fr_opportunities').select(COLS).in('stage_id', won).is('deleted_at', null).order('name'),
        supabase.from('fr_grants').select('opportunity_id').is('deleted_at', null).not('opportunity_id', 'is', null),
      ])
      if (!active) return
      const hasGrant = new Set(((g.data ?? []) as Array<{ opportunity_id: string }>).map((x) => x.opportunity_id))
      setDeals(((d.data ?? []) as unknown as Candidate[]).filter((x) => !hasGrant.has(x.id)))
    })()
    return () => { active = false }
  }, [open, stages])

  const chosen = deals?.find((d) => d.id === picked) ?? null

  return (
    <Drawer
      open={open}
      title="Add grant"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="quietlink" onClick={onDirect}>Direct new grant</button>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!chosen} onClick={() => { if (chosen) onPick(chosen) }}>Continue</Button>
        </>
      }
    >
      {deals === null ? (
        <Skeleton height={60} />
      ) : deals.length === 0 ? (
        <EmptyState
          title="Every won deal already has a grant"
          body="To add a grant for another deal, move that deal to Closed won. The grant form opens then."
        />
      ) : (
        <div className="stack">
          <SearchSelect
            label="Which deal is this grant for?"
            value={picked}
            placeholder="Search won deals"
            options={deals.map((d) => ({ value: d.id, label: d.fr_organisations?.name ? `${d.name} · ${d.fr_organisations.name}` : d.name }))}
            onChange={setPicked}
          />
        </div>
      )}
    </Drawer>
  )
}
