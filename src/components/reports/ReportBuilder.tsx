import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  DndContext, DragOverlay, MeasuringStrategy, PointerSensor, pointerWithin, useSensor, useSensors, type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { ArrowLeft, BarChart3, Download, FilePlus2, Heading1, ImagePlus, Type, ZoomIn, ZoomOut } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ConfirmDialog, EmptyState, Select, Skeleton, Button, useToast } from '../ui'
import { useEmployees } from '../../hooks/useEmployees'
import { CAPITAL_CATEGORIES, GRANT_STATUSES } from '../../lib/enums'
import { QUARTER_OPTIONS, fiscalYearOptions } from '../../lib/fy'
import { DOCS_BUCKET } from '../../lib/documents'
import { downloadSlidesPdf } from '../../lib/export/slidesPdf'
import { fileSlug, today } from '../../lib/export/workbook'
import { EMPTY_FILTERS, filtersFor, graphLabel, type GraphFilters, type GraphSource, type GraphSpec } from './graphs'
import { GraphPicker } from './GraphPicker'
import { PageStrip } from './PageStrip'
import { ReportElement, StaticElement } from './ReportElement'
import { BLOCK_COLS, byOrder, type Block, type BlockKind, type BlockLayout, type Report } from './reportTypes'

const MAX_IMAGE_MB = 10
/** Each page is laid out at one size (a 16:9 slide, or A4 at 96 dpi) and shrunk to fit the screen. */
const DESIGN: Record<Report['format'], [number, number]> = { slides: [1280, 720], document: [794, 1123] }
/** Room kept below the page for the slim page strip. */
const STRIP_ROOM = 64
/** Never larger than this on screen, however wide the window: a slide shows at most 800 px wide. */
const MAX_SCALE = 0.625
/** Zoom steps, as a multiple of the size that fits the screen. */
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const KIND_NAME: Record<BlockKind, string> = { title: 'Title', text: 'Text', image: 'Image', graph: 'Graph' }

export function ReportBuilder({ id }: { id: string }) {
  const toast = useToast()
  const [report, setReport] = useState<Report | null>(null)
  const [blocks, setBlocks] = useState<Block[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [picking, setPicking] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const [deletingPage, setDeletingPage] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [full, setFull] = useState(false)
  // fitScale fits the page on screen; the zoom buttons multiply it.
  const [fitScale, setFitScale] = useState(0.6)
  const [zoomStep, setZoomStep] = useState(ZOOMS.indexOf(1))
  const scale = fitScale * ZOOMS[zoomStep]
  const [viewH, setViewH] = useState(480)
  const stageRef = useRef<HTMLDivElement>(null)
  const timers = useRef<Record<string, number>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const exportRef = useRef<HTMLDivElement>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.from('fr_reports').select('id, name, format, page_count').eq('id', id).is('deleted_at', null).maybeSingle(),
      supabase.from('fr_report_blocks').select(BLOCK_COLS).eq('report_id', id),
    ]).then(([r, b]) => {
      if (!active) return
      if (r.error || b.error) { toast.error((r.error ?? b.error)!.message); return }
      if (!r.data) { setMissing(true); return }
      setReport(r.data as Report)
      setBlocks(((b.data ?? []) as Block[]).map((x) => ({ ...x, layout: x.layout ?? {} })).sort(byOrder))
    })
    return () => { active = false }
  }, [id, toast])

  const sorted = useMemo(() => [...(blocks ?? [])].sort(byOrder), [blocks])
  const pageCount = Math.max(report?.page_count ?? 1, ...sorted.map((b) => b.page), 1)
  const onPage = sorted.filter((b) => b.page === page)
  const current = sorted.find((b) => b.id === selected) ?? null

  // Pictures are private: each gets a link that works for an hour.
  useEffect(() => {
    const paths = sorted.filter((b) => b.image_path && !urls[b.image_path]).map((b) => b.image_path as string)
    if (!paths.length) return
    void supabase.storage.from(DOCS_BUCKET).createSignedUrls(paths, 3600).then(({ data }) => {
      const next: Record<string, string> = {}
      for (const d of data ?? []) if (d.path && d.signedUrl) next[d.path] = d.signedUrl
      setUrls((u) => ({ ...u, ...next }))
    })
  }, [sorted, urls])

  // A page has a fixed size; say so when its elements no longer fit.
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const check = () => setFull(el.scrollHeight > el.clientHeight + 2)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    for (const child of Array.from(el.children)) ro.observe(child)
    return () => ro.disconnect()
  }, [onPage.length, page, report?.format, blocks])

  // Shrink the page to fit both the width and the height left on screen.
  const format = report?.format
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || !format) return
    const fit = () => {
      const [W, H] = DESIGN[format]
      const availH = window.innerHeight - stage.getBoundingClientRect().top - STRIP_ROOM - 16
      setViewH(Math.max(240, availH))
      setFitScale(Math.min(MAX_SCALE, stage.clientWidth / W, Math.max(240, availH) / H))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(stage)
    window.addEventListener('resize', fit)
    return () => { ro.disconnect(); window.removeEventListener('resize', fit) }
  }, [format])

  /* ---- saving ---- */

  const saveReport = useCallback(async (patch: Partial<Report>) => {
    setReport((r) => (r ? { ...r, ...patch } : r))
    const { error } = await supabase.from('fr_reports').update(patch).eq('id', id).select().single()
    if (error) toast.error(error.message)
  }, [id, toast])

  /** Shows at once; writes after a pause in typing. */
  const patchBlock = useCallback((blockId: string, patch: Partial<Block>, wait = 600) => {
    setBlocks((list) => (list ?? []).map((b) => (b.id === blockId ? { ...b, ...patch } : b)))
    window.clearTimeout(timers.current[blockId])
    timers.current[blockId] = window.setTimeout(() => {
      void supabase.from('fr_report_blocks').update(patch).eq('id', blockId).select('id').single()
        .then(({ error }) => { if (error) toast.error(error.message) })
    }, wait)
  }, [toast])

  async function addBlock(kind: BlockKind, extra: Partial<Block> = {}) {
    const position = Math.max(-1, ...onPage.map((b) => b.position)) + 1
    const layout: BlockLayout = { w: kind === 'image' ? 50 : 100 }
    const row = { report_id: id, page, position, kind, title: null, body: kind === 'text' ? '' : null, spec: {}, layout, ...extra }
    const { data, error } = await supabase.from('fr_report_blocks').insert(row).select(BLOCK_COLS).single()
    if (error) { toast.error(error.message); return }
    setBlocks((list) => [...(list ?? []), { ...(data as Block), layout: (data as Block).layout ?? {} }])
    setSelected((data as Block).id)
    setPicking(false)
  }

  async function addImage(file: File) {
    if (!file.type.startsWith('image/')) { toast.error('Pick a picture file (PNG, JPG, GIF or WebP).'); return }
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) { toast.error(`Pictures can be up to ${MAX_IMAGE_MB} MB.`); return }
    const ext = (file.name.split('.').pop() ?? 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
    const path = `reports/${id}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from(DOCS_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
    if (error) { toast.error(error.message); return }
    await addBlock('image', { image_path: path, title: file.name.replace(/\.[^.]+$/, '') })
  }

  async function removeBlock(block: Block) {
    window.clearTimeout(timers.current[block.id])
    const { error } = await supabase.from('fr_report_blocks').delete().eq('id', block.id)
    if (error) { toast.error(error.message); return }
    if (block.image_path) void supabase.storage.from(DOCS_BUCKET).remove([block.image_path])
    setBlocks((list) => (list ?? []).filter((b) => b.id !== block.id))
    setSelected(null)
  }

  /* ---- pages ---- */

  function addPage() {
    void saveReport({ page_count: pageCount + 1 })
    setPage(pageCount + 1)
    setSelected(null)
  }

  async function deletePage(n: number) {
    const gone = sorted.filter((b) => b.page === n)
    if (gone.length) {
      const { error } = await supabase.from('fr_report_blocks').delete().in('id', gone.map((b) => b.id))
      if (error) { toast.error(error.message); return }
      const files = gone.map((b) => b.image_path).filter((p): p is string => Boolean(p))
      if (files.length) void supabase.storage.from(DOCS_BUCKET).remove(files)
    }
    // Later pages move up one.
    const later = sorted.filter((b) => b.page > n)
    await Promise.all(later.map((b) => supabase.from('fr_report_blocks').update({ page: b.page - 1 }).eq('id', b.id)))
    setBlocks((list) => (list ?? []).filter((b) => b.page !== n).map((b) => (b.page > n ? { ...b, page: b.page - 1 } : b)))
    void saveReport({ page_count: Math.max(1, pageCount - 1) })
    setPage((p) => (p > n ? p - 1 : p === n ? Math.max(1, n - 1) : p))
    setSelected(null)
    setDeletingPage(null)
  }

  /* ---- drag: reorder on the page, or move to another page ---- */

  function onDragEnd(e: DragEndEvent) {
    setDragging(null)
    const block = sorted.find((b) => b.id === e.active.id)
    const over = e.over ? String(e.over.id) : ''
    if (!block || !over) return
    if (over.startsWith('p:')) {
      const target = Number(over.slice(2))
      if (target === block.page) return
      const position = Math.max(-1, ...sorted.filter((b) => b.page === target).map((b) => b.position)) + 1
      patchBlock(block.id, { page: target, position }, 0)
      setPage(target)
      toast.success(`Moved to page ${target}.`)
      return
    }
    const target = sorted.find((b) => b.id === over.slice(2))
    if (!target || target.id === block.id || target.page !== block.page) return
    const list = sorted.filter((b) => b.page === block.page && b.id !== block.id)
    const from = sorted.filter((b) => b.page === block.page).findIndex((b) => b.id === block.id)
    const to = sorted.filter((b) => b.page === block.page).findIndex((b) => b.id === target.id)
    // Dropped on an element: it takes that element's place (before it going up, after it going down).
    list.splice(list.findIndex((b) => b.id === target.id) + (from < to ? 1 : 0), 0, block)
    list.forEach((b, i) => { if (b.position !== i) patchBlock(b.id, { position: i }, 0) })
  }

  /* ---- export: every page drawn off screen, then one PDF page each ---- */

  async function exportPdf() {
    if (!report) return
    setSelected(null)
    setExporting(true)
    try {
      // Graphs load their own data: wait until none is still loading.
      const started = Date.now()
      await new Promise((r) => setTimeout(r, 300))
      while (Date.now() - started < 20000) {
        const root = exportRef.current
        const busy = root?.querySelector('.skeleton, .rbel__imgwait')
        if (root && !busy) break
        await new Promise((r) => setTimeout(r, 300))
      }
      await new Promise((r) => setTimeout(r, 400))
      const pages = Array.from(exportRef.current?.querySelectorAll<HTMLElement>('.rbpage') ?? [])
      await downloadSlidesPdf(pages, `${fileSlug(report.name, today())}.pdf`, report.format === 'slides' ? 'slides' : 'a4')
      toast.success('PDF downloaded.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The export failed.')
    } finally {
      setExporting(false)
    }
  }

  if (missing) return <div className="page"><EmptyState title="Report not found" body="It may have been deleted." /></div>
  if (!report || !blocks) return <div className="page"><Skeleton height={420} /></div>

  const draggingBlock = sorted.find((b) => b.id === dragging)

  return (
    <div className="page rb">
      <div className="rb__bar">
        <Link to="/reports" className="backlink"><ArrowLeft size={14} /> Reports</Link>
        <input className="rb__name" aria-label="Report name" value={report.name}
          onChange={(e) => setReport({ ...report, name: e.currentTarget.value })}
          onBlur={(e) => void saveReport({ name: e.currentTarget.value.trim() || 'Untitled report' })} />
        <div className="rb__zoom" role="group" aria-label="Zoom">
          <button type="button" className="rb__zoombtn" aria-label="Zoom out" title="Zoom out" disabled={zoomStep === 0}
            onClick={() => setZoomStep((z) => Math.max(0, z - 1))}><ZoomOut size={16} /></button>
          <button type="button" className="rb__zoomval tn-num" title="Fit to screen" onClick={() => setZoomStep(ZOOMS.indexOf(1))}>
            {Math.round(scale * 100)}%
          </button>
          <button type="button" className="rb__zoombtn" aria-label="Zoom in" title="Zoom in" disabled={zoomStep === ZOOMS.length - 1}
            onClick={() => setZoomStep((z) => Math.min(ZOOMS.length - 1, z + 1))}><ZoomIn size={16} /></button>
        </div>
        <Select aria-label="Page size" className="select--action" value={report.format}
          onChange={(e) => void saveReport({ format: e.currentTarget.value as Report['format'] })}>
          <option value="slides">Slides (16:9)</option>
          <option value="document">Document (A4)</option>
        </Select>
        <Button size="sm" iconLeft={<Download size={14} />} disabled={exporting} onClick={() => void exportPdf()}>
          {exporting ? 'Exporting…' : 'Export PDF'}
        </Button>
      </div>

      <DndContext sensors={sensors} collisionDetection={pointerWithin} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }} onDragStart={(e: DragStartEvent) => setDragging(String(e.active.id))}
        onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <div className="rb__body">
          <aside className="rb__panel">
            <div className="rb__tools">
              <button type="button" className="rb__tool" onClick={() => void addBlock('title')}><Heading1 size={16} />Title</button>
              <button type="button" className="rb__tool" onClick={() => void addBlock('text')}><Type size={16} />Text</button>
              <button type="button" className="rb__tool" onClick={() => fileRef.current?.click()}><ImagePlus size={16} />Image</button>
              <button type="button" className="rb__tool" onClick={() => { setSelected(null); setPicking(true) }}><BarChart3 size={16} />Graph</button>
              <button type="button" className="rb__tool rb__tool--wide" onClick={addPage}><FilePlus2 size={16} />New page</button>
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
              onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void addImage(f) }} />
            {current?.kind === 'graph' ? (
              <GraphSettings block={current} onPatch={(p) => patchBlock(current.id, p)} />
            ) : null}
          </aside>

          <div className="rb__stage" ref={stageRef}>
            {/* Zoomed in past the screen, the page scrolls here; the tools and page strip stay put. */}
            <div className="rbpage__scroll" style={{ maxHeight: viewH }}>
            <div className="rbpage" data-format={report.format} onClick={() => setSelected(null)}
              style={{ width: DESIGN[report.format][0], height: DESIGN[report.format][1], zoom: scale }}>
              <div className="rbpage__body" ref={bodyRef}>
                {onPage.length ? onPage.map((b) => (
                  <ReportElement key={b.id} block={b} selected={b.id === selected}
                    imageUrl={b.image_path ? urls[b.image_path] : undefined}
                    scale={scale}
                    onSelect={() => setSelected(b.id)}
                    onPatch={(p, wait) => patchBlock(b.id, p, wait)}
                    onRemove={() => void removeBlock(b)} />
                )) : <div className="rbpage__empty">Page {page} is empty</div>}
              </div>
            </div>
            </div>
            {full ? <div className="rbpage__full">This page is full.</div> : null}
            <PageStrip count={pageCount} current={page} format={report.format} blocks={sorted} expanded={Boolean(dragging)}
              onGo={(n) => { setPage(n); setSelected(null) }} onAdd={addPage} onDelete={setDeletingPage} />
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {draggingBlock ? <div className="rbdragchip">{draggingBlock.kind === 'graph' ? graphLabel(draggingBlock.spec) : KIND_NAME[draggingBlock.kind]}</div> : null}
        </DragOverlay>
      </DndContext>

      <GraphPicker open={picking} onClose={() => setPicking(false)} onPick={(spec: GraphSpec) => void addBlock('graph', { spec })} />

      <ConfirmDialog
        open={deletingPage !== null}
        title={`Delete page ${deletingPage ?? ''}?`}
        body={(() => {
          const n = sorted.filter((b) => b.page === deletingPage).length
          return n ? `Its ${n} element${n === 1 ? '' : 's'} will be deleted too.` : 'The page is empty.'
        })()}
        confirmLabel="Delete page"
        destructive
        onConfirm={() => { if (deletingPage !== null) void deletePage(deletingPage) }}
        onCancel={() => setDeletingPage(null)}
      />

      {exporting ? (
        <div className="rbexport" ref={exportRef} aria-hidden="true">
          {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
            <div key={n} className="rbpage" data-format={report.format} style={{ width: DESIGN[report.format][0], height: DESIGN[report.format][1] }}>
              <div className="rbpage__body">
                {sorted.filter((b) => b.page === n).map((b) => (
                  <StaticElement key={b.id} block={b} imageUrl={b.image_path ? urls[b.image_path] : undefined} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** A graph's own filters: each graph on a page can show a different year, category or owner. */
function GraphSettings({ block, onPatch }: { block: Block; onPatch: (p: Partial<Block>) => void }) {
  const { employees } = useEmployees()
  const spec = block.spec
  const f: GraphFilters = { ...EMPTY_FILTERS, ...(spec?.filters ?? {}) }
  const setF = (k: keyof GraphFilters, v: string) => onPatch({ spec: { ...spec, filters: { ...f, [k]: v } } })
  const has = (k: keyof GraphFilters) => filtersFor(spec.source as GraphSource).includes(k)

  return (
    <div className="stack rb__settings">
      <div className="rb__paneltitle">{graphLabel(spec)}</div>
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
    </div>
  )
}
