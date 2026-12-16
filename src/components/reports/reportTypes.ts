import type { GraphSpec } from './graphs'

export type ReportFormat = 'slides' | 'document'
export type Report = { id: string; name: string; format: ReportFormat; page_count: number }

export type BlockKind = 'title' | 'text' | 'image' | 'graph'
/** w: width as a % of the page (25 to 100). h: height in px, or none for natural height. */
export type BlockLayout = { w?: number; h?: number | null }

export type Block = {
  id: string
  page: number
  position: number
  kind: BlockKind
  title: string | null
  body: string | null
  spec: GraphSpec
  layout: BlockLayout
  image_path: string | null
}

export const BLOCK_COLS = 'id, page, position, kind, title, body, spec, layout, image_path'

export const byOrder = (a: Block, b: Block) => a.page - b.page || a.position - b.position

/** Widths an element snaps to while it is resized: a quarter, a third, a half… of the page. */
export const WIDTHS = [25, 33.33, 50, 66.67, 75, 100]
export const WIDTH_LABEL: Record<string, string> = {
  '25': 'Quarter', '33.33': 'Third', '50': 'Half', '66.67': 'Two thirds', '75': 'Three quarters', '100': 'Full width',
}

export const widthOf = (b: Pick<Block, 'layout'>) => b.layout?.w ?? 100

export function snapWidth(pct: number): number {
  return WIDTHS.reduce((best, w) => (Math.abs(w - pct) < Math.abs(best - pct) ? w : best), 100)
}
