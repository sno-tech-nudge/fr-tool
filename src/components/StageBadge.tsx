import { usePipelineStages } from '../hooks/usePipelineStages'

/** How light a #rrggbb colour is, 0 (black) to 1 (white). */
function lightness(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return 0
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * A tag whose box is filled with the given colour (a stage's colour as set in
 * Configuration). The text keeps the usual tag colour; only on the darkest
 * colours, where that brown would vanish, it turns white.
 */
export function ColorBadge({ color, children }: { color: string | null | undefined; children: React.ReactNode }) {
  if (!color) return <span className="badge">{children}</span>
  const dark = lightness(color) < 0.45
  return (
    <span className="badge" style={{ background: color, ...(dark ? { color: '#ffffff' } : null) }}>
      {children}
    </span>
  )
}

/**
 * A deal's stage as a tag in the stage's own colour, as set in Configuration →
 * Pipeline stages (the same colours the board's columns use). Found by the
 * stage's id, or by its label where only the label is to hand.
 */
export function StageBadge({ stageId, label }: { stageId?: string | null; label?: string | null }) {
  const { stages } = usePipelineStages()
  const stage = stageId
    ? stages.find((s) => s.id === stageId)
    : stages.find((s) => s.label.toLowerCase() === (label ?? '').toLowerCase())
  return <ColorBadge color={stage?.color}>{stage?.label ?? label ?? '—'}</ColorBadge>
}
