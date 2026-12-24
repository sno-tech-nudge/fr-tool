import { usePipelineStages } from '../../hooks/usePipelineStages'
import { RELATIONSHIP_STATUSES, labelOf } from '../../lib/enums'
import { ColorBadge } from '../StageBadge'

/**
 * A company's status, tinted with the colour of the pipeline stage it matches,
 * so companies read like deals. The colours come from Configuration →
 * Pipeline stages, so changing a stage's colour there changes these too.
 */
const STAGE_FOR_STATUS: Record<string, string> = {
  prospect: 'target',
  in_conversation: 'pitched',
  active_partner: 'closed_won',
  past_partner: 'proposal_sent',
  dormant: 'closed_lost',
}

export function RelationshipBadge({ status }: { status: string | null | undefined }) {
  const { stages } = usePipelineStages()
  const color = stages.find((s) => s.key === STAGE_FOR_STATUS[status ?? ''])?.color ?? null
  const label = labelOf(RELATIONSHIP_STATUSES, status)
  if (!color) return <span className="badge badge--outline">{label}</span>
  return <ColorBadge color={color}>{label}</ColorBadge>
}
