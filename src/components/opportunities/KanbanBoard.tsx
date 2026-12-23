import { createContext, useContext, useMemo, useState } from 'react'
import {
  DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { Link } from '@tanstack/react-router'
import { formatMoney } from '../../lib/format'
import type { Stage } from '../../hooks/usePipelineStages'
import type { Opportunity } from './OpportunityForm'

export type BoardCard = Opportunity & {
  fr_organisations: { id: string; name: string } | null
}

/* ---------- card ---------- */

/** With Weighted amount on, every figure on the board is amount × win %. */
const WeightedContext = createContext(false)
export const dealValue = (c: { amount_inr: number | null; probability_pct: number | null }, weighted: boolean): number | null =>
  c.amount_inr == null ? null : weighted ? (c.amount_inr * (c.probability_pct ?? 0)) / 100 : c.amount_inr

function Card({ card, dragging = false }: { card: BoardCard; dragging?: boolean }) {
  const weighted = useContext(WeightedContext)
  return (
    <article className={`kcard${dragging ? ' kcard--dragging' : ''}`}>
      <div className="kcard__head">
        <Link
          to="/opportunities/$id"
          params={{ id: card.id }}
          className="kcard__name"
          onClick={(e) => e.stopPropagation()}
        >
          {card.name}
        </Link>
      </div>
      {/* The company name shows in full; amount and NBD/PM sit beside or under it. */}
      <div className="kcard__foot">
        <span className="kcard__org">{card.fr_organisations?.name ?? '—'}</span>
        <span className="tn-num kcard__amount">{formatMoney(dealValue(card, weighted))}</span>
        {card.deal_category ? <span className="kcard__tag" data-cat={card.deal_category}>{card.deal_category}</span> : null}
      </div>
    </article>
  )
}

function DraggableCard({ card }: { card: BoardCard }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id })
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={{ opacity: isDragging ? 0.4 : 1, cursor: 'grab', touchAction: 'none' }}
    >
      <Card card={card} />
    </div>
  )
}

/* ---------- column ---------- */

function Column({
  stage, cards,
}: {
  stage: Stage
  cards: BoardCard[]
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id })
  const weighted = useContext(WeightedContext)
  const total = cards.reduce((sum, c) => sum + (dealValue(c, weighted) ?? 0), 0)

  return (
    <section className="kcol" ref={setNodeRef} data-over={isOver} style={stage.color ? ({ '--stage': stage.color } as React.CSSProperties) : undefined}>
      <header className="kcol__head">
        <span className="kcol__swatch" style={{ background: stage.color ?? 'var(--brown-500)' }} aria-hidden="true" />
        <span className="kcol__label">{stage.label}</span>
        <span className="kcol__count tn-num">{cards.length}</span>
      </header>
      <div className="kcol__total tn-num">{formatMoney(total)}</div>
      <div className="kcol__body">
        {cards.map((c) => <DraggableCard key={c.id} card={c} />)}
        {cards.length === 0 ? <p className="kcol__empty">—</p> : null}
      </div>
    </section>
  )
}

/* ---------- board ---------- */

export function KanbanBoard({
  stages, cards, onMove, sortByAmount = false, weighted = false,
}: {
  stages: Stage[]
  cards: BoardCard[]
  /** Each stage lists its biggest deals first. */
  sortByAmount?: boolean
  /** Show (and sort by) amount × win % instead of the full amount. */
  weighted?: boolean
  /** Called with the card and its target stage; the page owns validation. */
  onMove: (card: BoardCard, toStage: Stage) => void
}) {
  const [activeId, setActiveId] = useState<string | null>(null)

  // A small activation distance keeps a click on the card's link from being
  // swallowed as the start of a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  const byStage = useMemo(() => {
    const map = new Map<string, BoardCard[]>()
    for (const s of stages) map.set(s.id, [])
    for (const c of cards) map.get(c.stage_id)?.push(c)
    if (sortByAmount) for (const list of map.values()) list.sort((a, b) => (dealValue(b, weighted) ?? -1) - (dealValue(a, weighted) ?? -1))
    return map
  }, [stages, cards, sortByAmount, weighted])

  const activeCard = activeId ? cards.find((c) => c.id === activeId) ?? null : null

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id))
  }

  function onDragEnd(e: DragEndEvent) {
    setActiveId(null)
    const { active, over } = e
    if (!over) return
    const card = cards.find((c) => c.id === String(active.id))
    const toStage = stages.find((s) => s.id === String(over.id))
    if (!card || !toStage || card.stage_id === toStage.id) return
    onMove(card, toStage)
  }

  return (
    <WeightedContext.Provider value={weighted}>
    <DndContext
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <div className="kboard">
        {stages.map((s) => (
          <Column key={s.id} stage={s} cards={byStage.get(s.id) ?? []} />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {activeCard ? <Card card={activeCard} dragging /> : null}
      </DragOverlay>
    </DndContext>
    </WeightedContext.Provider>
  )
}
