import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowDown, ArrowLeft, ArrowUp, BarChart3, Download, Plus, Trash2, Type } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Button, EmptyState, Input, Select, Skeleton, Textarea, useToast } from '../ui'
import { useEmployees } from '../../hooks/useEmployees'
import { CAPITAL_CATEGORIES, GRANT_STATUSES } from '../../lib/enums'
import { QUARTER_OPTIONS, fiscalYearOptions } from '../../lib/fy'
import { downloadPagePdf } from '../../lib/export/pagePdf'
import { downloadSlidesPdf } from '../../lib/export/slidesPdf'
import { fileSlug, today } from '../../lib/export/workbook'
import {
  EMPTY_FILTERS, GRAPH_GROUPS, GraphBlock, filtersFor, graphLabel,
  type GraphFilters, type GraphSource, type GraphSpec,
} from './graphs'

type Report = { id: string; name: string; format: 'slides' | 'document' }
type Block = {
  id: string
  page: number
  position: number
  kind: 'text' | 'graph'
  title: string | null
  body: string | null
  spec: GraphSpec
}

/** Up to this many blocks share a slide; the next one starts a new slide. */
const PER_SLIDE = 4

const byOrder = (a: Block, b: Block) => a.page - b.page || a.position - b.position

export function ReportBuilder({ id }: { id: string }) {
  const toast = useToast()
  const [report, setReport] = useState<Report | null>(null)
  const [blocks, setBlocks] = useState<Block[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [page, setPage] = useState(1)
  const [exporting, setExporting] = useState(false)
  const canvasRef = useRef<HTMLDivElement>(null)
  const timers = useRef<Record<string, number>>({})

  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.from('fr_reports').select('id, name, format').eq('id', id).is('deleted_at', null).maybeSingle(),
      supabase.from('fr_report_blocks').select('id, page, position, kind, title, body, spec').eq('report_id', id),
    ]).then(([r, b]) => {
      if (!active) return
      if (!r.data) { setMissing(true); return }
      setReport(r.data as Report)
      const list = ((b.data ?? []) as Block[]).sort(byOrder)
      setBlocks(list)
      if (!list.length) setPicking(true)
    })
    return () => { active = false }
  }, [id])

  const sorted = useMemo(() => [...(blocks ?? [])].sort(byOrder), [blocks])
  const pages = useMemo(() => {
    const n = Math.max(page, ...sorted.map((b) => b.page), 1)
    return Array.from({ length: n }, (_, i) => i + 1)
  }, [sorted, page])
  const current = sorted.find((b) => b.id === selected) ?? null

  /* ---- saving ---- */

  const saveReport = useCallback(async (patch: Partial<Report>) => {
    setReport((r) => (r ? { ...r, ...patch } : r))
    const { error } = await supabase.from('fr_reports').update(patch).eq('id', id).select().single()
    if (error) toast.error(error.message)
  }, [id, toast])

  /** Shows at once; writes after a pause in typing. */
  function patchBlock(blockId: string, patch: Partial<Block>, wait = 600) {
    setBlocks((list) => (list ?? []).map((b) => (b.id === blockId ? { ...b, ...patch } : b)))
    window.clearTimeout(timers.current[blockId])
    timers.current[blockId] = window.setTimeout(() => {
      void supabase.from('fr_report_blocks').update(patch).eq('id', blockId).select().single()
        .then(({ error }) => { if (error) toast.error(error.message) })
    }, wait)
  }

  async function addBlock(kind: 'text' | 'graph', spec?: GraphSpec) {
    let target = page
    if (report?.format === 'slides' && sorted.filter((b) => b.page === target).length >= PER_SLIDE) {
      target = Math.max(...pages) + 1
    }
    if (report?.format === 'document') target = Math.max(1, ...sorted.map((b) => b.page))
    const position = Math.max(-1, ...sorted.filter((b) => b.page === target).map((b) => b.position)) + 1
    const row = {
      report_id: id, page: target, position, kind,
      title: kind === 'text' ? 'Heading' : null, body: kind === 'text' ? '' : null,
      spec: spec ?? {},
    }
    const { data, error } = await supabase.from('fr_report_blocks').insert(row)
      .select('id, page, position, kind, title, body, spec').single()
    if (error) { toast.error(error.message); return }
    setBlocks((list) => [...(list ?? []), data as Block])
    setPage(target)
    setSelected((data as Block).id)
    setPicking(false)
  }

  async function removeBlock(blockId: string) {
    window.clearTimeout(timers.current[blockId])
    const { error } = await supabase.from('fr_report_blocks').delete().eq('id', blockId)
    if (error) { toast.error(error.message); return }
    setBlocks((list) => (list ?? []).filter((b) => b.id !== blockId))
    setSelected(null)
  }

  /** Earlier / later: within its slide, or anywhere in a document. */
  function move(block: Block, dir: -1 | 1) {
    const pool = report?.format === 'slides' ? sorted.filter((b) => b.page === block.page) : sorted
    const i = pool.findIndex((b) => b.id === block.id)
    const other = pool[i + dir]
    if (!other) return
    patchBlock(block.id, { page: other.page, position: other.position }, 0)
    patchBlock(other.id, { page: block.page, position: block.position }, 0)
  }

  function moveToSlide(block: Block, target: number) {
    const position = Math.max(-1, ...sorted.filter((b) => b.page === target).map((b) => b.position)) + 1
    patchBlock(block.id, { page: target, position }, 0)
    setPage(target)
  }

  async function exportPdf() {
    if (!canvasRef.current || !report) return
    setExporting(true)
    setSelected(null)
    try {
      const name = `${fileSlug(report.name, today())}.pdf`
      // Let the selection outline clear before drawing.
      await new Promise((r) => setTimeout(r, 120))
      if (report.format === 'slides') {
        await downloadSlidesPdf(Array.from(canvasRef.current.querySelectorAll<HTMLElement>('.rbslide')), name)
      } else {
        await downloadPagePdf(canvasRef.current, name, `${report.name}  -  ${today()}`)
      }
      toast.success('PDF downloaded.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The export failed.')
    } finally {
      setExporting(false)
    }
  }

  if (missing) {
    return (
      <div className="page">
        <EmptyState title="Report not found" body="It may have been deleted." />
      </div>
    )
  }
  if (!report || !blocks) return <div className="page"><Skeleton height={420} /></div>

  const slides = report.format === 'slides'

  return (
    <div className="page rb">
      <div className="rb__bar">
        <Link to="/reports" className="backlink"><ArrowLeft size={14} /> Reports</Link>
        <input
          className="rb__name"
          aria-label="Report name"
          value={report.name}
          onChange={(e) => setReport({ ...report, name: e.currentTarget.value })}
          onBlur={(e) => void saveReport({ name: e.currentTarget.value.trim() || 'Untitled report' })}
        />
        <Select aria-label="Format" value={report.format}
          onChange={(e) => void saveReport({ format: e.currentTarget.value as Report['format'] })}>
          <option value="slides">Slides (16:9)</option>
          <option value="document">Document (A4)</option>
        </Select>
        <Button variant="secondary" size="sm" iconLeft={<BarChart3 size={14} />}
          onClick={() => { setPicking(true); setSelected(null) }}>Pick a graph</Button>
        <Button variant="secondary" size="sm" iconLeft={<Type size={14} />} onClick={() => void addBlock('text')}>Text</Button>
        {slides ? (
          <Button variant="secondary" size="sm" iconLeft={<Plus size={14} />}
            onClick={() => { setPage(Math.max(...pages) + 1); setSelected(null); setPicking(true) }}>New slide</Button>
        ) : null}
        <Button size="sm" iconLeft={<Download size={14} />} disabled={exporting} onClick={() => void exportPdf()}>
          {exporting ? 'Exporting…' : 'Export PDF'}
        </Button>
      </div>

      <div className="rb__body">
        <aside className="rb__panel">
          {current && !picking ? (
            <BlockPanel
              block={current}
              slides={slides}
              slideCount={pages.length}
              onPatch={(p) => patchBlock(current.id, p)}
              onMove={(d) => move(current, d)}
              onSlide={(n) => moveToSlide(current, n)}
              onRemove={() => void removeBlock(current.id)}
            />
          ) : (
            <div className="stack" style={{ gap: 'var(--space-3)' }}>
              <div className="rb__paneltitle">Pick a graph{slides ? ` for slide ${page}` : ''}</div>
              {GRAPH_GROUPS.map((g) => (
                <div key={g.source} className="stack" style={{ gap: 'var(--space-1)' }}>
                  <div className="tn-micro">{g.label}</div>
                  {g.items.map((it) => (
                    <button key={it.key} type="button" className="rb__pick"
                      onClick={() => void addBlock('graph', { source: g.source, key: it.key, filters: { ...EMPTY_FILTERS } })}>
                      {it.label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </aside>

        <div className="rb__canvas" ref={canvasRef}>
          {slides ? pages.map((p) => {
            const onSlide = sorted.filter((b) => b.page === p)
            return (
              <div key={p} className="rbslide" data-current={p === page} data-count={Math.min(onSlide.length, PER_SLIDE)}
                onClick={() => setPage(p)}>
                <div className="rbslide__grid">
                  {onSlide.length ? onSlide.map((b) => (
                    <BlockView key={b.id} block={b} selected={b.id === selected}
                      onSelect={() => { setSelected(b.id); setPicking(false); setPage(p) }} />
                  )) : <div className="rbslide__empty">Slide {p}</div>}
                </div>
                <span className="rbslide__num">{p}</span>
              </div>
            )
          }) : (
            <div className="rbdoc">
              {sorted.length ? sorted.map((b) => (
                <BlockView key={b.id} block={b} selected={b.id === selected}
                  onSelect={() => { setSelected(b.id); setPicking(false) }} />
              )) : <EmptyState title="Empty report" body="Pick a graph or add text to begin." />}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function BlockView({ block, selected, onSelect }: { block: Block; selected: boolean; onSelect: () => void }) {
  return (
    <div className="rbblock" data-kind={block.kind} data-selected={selected}
      onClick={(e) => { e.stopPropagation(); onSelect() }}>
      {block.kind === 'text' ? (
        <div className="rbtext">
          {block.title ? <div role="heading" aria-level={2} className="rbtext__title">{block.title}</div> : null}
          {block.body ? <div className="rbtext__body">{block.body}</div> : null}
        </div>
      ) : (
        // Clicks inside a graph select the block instead of opening deals.
        <div className="rbgraph"><GraphBlock spec={block.spec} /></div>
      )}
    </div>
  )
}

function BlockPanel({
  block, slides, slideCount, onPatch, onMove, onSlide, onRemove,
}: {
  block: Block
  slides: boolean
  slideCount: number
  onPatch: (p: Partial<Block>) => void
  onMove: (dir: -1 | 1) => void
  onSlide: (n: number) => void
  onRemove: () => void
}) {
  const { employees } = useEmployees()
  const spec = block.spec
  const f: GraphFilters = { ...EMPTY_FILTERS, ...(spec?.filters ?? {}) }
  const setF = (k: keyof GraphFilters, v: string) => onPatch({ spec: { ...spec, filters: { ...f, [k]: v } } })
  const has = (k: keyof GraphFilters) => block.kind === 'graph' && filtersFor(spec.source as GraphSource).includes(k)

  return (
    <div className="stack" style={{ gap: 'var(--space-3)' }}>
      <div className="rb__paneltitle">{block.kind === 'text' ? 'Text' : graphLabel(spec)}</div>

      {block.kind === 'text' ? (
        <>
          <Input label="Heading" value={block.title ?? ''} onChange={(e) => onPatch({ title: e.currentTarget.value })} />
          <Textarea label="Text" rows={7} value={block.body ?? ''} onChange={(e) => onPatch({ body: e.currentTarget.value })} />
        </>
      ) : (
        <>
          <Select label="Year" value={f.fy} onChange={(e) => setF('fy', e.currentTarget.value)}>
            <option value="">All years</option>
            {fiscalYearOptions().map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Select label="Quarter" value={f.quarter} onChange={(e) => setF('quarter', e.currentTarget.value)}>
            <option value="">Whole year</option>
            {QUARTER_OPTIONS.map((q) => <option key={q.value} value={q.value}>{q.label} · {q.title}</option>)}
          </Select>
          <Select label="Capital category" value={f.category} onChange={(e) => setF('category', e.currentTarget.value)}>
            <option value="">All</option>
            {CAPITAL_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
          {has('status') ? (
            <Select label="Grant status" value={f.status} onChange={(e) => setF('status', e.currentTarget.value)}>
              <option value="">All</option>
              {GRANT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          ) : null}
          {has('fcra') ? (
            <Select label="FCRA" value={f.fcra} onChange={(e) => setF('fcra', e.currentTarget.value)}>
              <option value="">All</option><option value="yes">FCRA only</option><option value="no">Domestic only</option>
            </Select>
          ) : null}
          <Select label="Owner" value={f.owner} onChange={(e) => setF('owner', e.currentTarget.value)}>
            <option value="">Anyone</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        </>
      )}

      <div className="row" style={{ gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <Button variant="secondary" size="sm" iconLeft={<ArrowUp size={14} />} onClick={() => onMove(-1)}>Earlier</Button>
        <Button variant="secondary" size="sm" iconLeft={<ArrowDown size={14} />} onClick={() => onMove(1)}>Later</Button>
      </div>
      {slides ? (
        <Select label="Slide" value={String(block.page)} onChange={(e) => onSlide(Number(e.currentTarget.value))}>
          {Array.from({ length: slideCount + 1 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{n > slideCount ? `${n} (new)` : n}</option>
          ))}
        </Select>
      ) : null}
      <Button variant="ghost" size="sm" iconLeft={<Trash2 size={14} />} onClick={onRemove}>Remove</Button>
    </div>
  )
}
