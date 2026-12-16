import { useEffect } from 'react'

/**
 * Phone-only touch-ups that need a little behaviour, not just CSS. Runs only
 * while PwaShell is mounted, so the desktop shell never sees any of it, and
 * undoes every change on unmount. Shared components are not edited: this
 * reads the DOM they render and adds classes/attributes the phone CSS keys on.
 *
 * 1. Long-named buttons with an icon show only the icon; pressing and holding
 *    any icon-only button shows its name.
 * 2. Filter bars fold behind a Filters button; the search box stays out.
 * 3. Rows with a ⋮ menu open it on a press and hold of the name.
 */

/** Labels longer than this many characters fold to their icon. */
const LONG_LABEL = 10
/**
 * Buttons that are always an icon on a phone, whatever the length of the name:
 * Customise and Columns anywhere, and every "Add …" button in a page header
 * (Add deal, Add grant) — a plus, like Add contact and Add company. An
 * empty-state button of the same name keeps its text.
 */
function alwaysIcon(b: HTMLElement, label: string) {
  return label === 'Customise' || label === 'Columns' || label === 'Export PDF'
    || (/^Add /.test(label) && !!b.closest('.page__head'))
}
const ICON_CLASS = 'fr-pwa-iconbtn'
const TOGGLE_CLASS = 'fr-pwa-filtertoggle'
const HOLD_MS = 450

const FILTER_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg>'

function foldButtons() {
  document.querySelectorAll<HTMLElement>(`.btn:not(.${TOGGLE_CLASS})`).forEach((b) => {
    const label = b.querySelector(':scope > span')?.textContent?.trim() ?? ''
    const fold = !!b.querySelector(':scope > svg') && (label.length > LONG_LABEL || alwaysIcon(b, label))
    if (fold) {
      if (!b.classList.contains(ICON_CLASS)) b.classList.add(ICON_CLASS)
      // Name it for screen readers, unless the page already did.
      if (b.dataset.frLabel !== label && (!b.hasAttribute('aria-label') || b.dataset.frLabel !== undefined)) {
        b.setAttribute('aria-label', label)
        b.dataset.frLabel = label
      }
    } else if (b.classList.contains(ICON_CLASS)) {
      unfold(b)
    }
  })
}

function unfold(b: HTMLElement) {
  b.classList.remove(ICON_CLASS)
  if (b.dataset.frLabel !== undefined) {
    b.removeAttribute('aria-label')
    delete b.dataset.frLabel
  }
}

function wireFilterBars() {
  // .filterbar: list pages (search + dropdowns). .filterpanel: dashboards (pill groups).
  document.querySelectorAll<HTMLElement>('.fr-pwa__main :is(.filterbar, .filterpanel)').forEach((bar) => {
    if (bar.querySelector(`:scope > .${TOGGLE_CLASS}`)) return
    if (!bar.querySelector(':scope > :is(.field, .filtergroup)')) return
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `btn btn--secondary ${TOGGLE_CLASS}`
    btn.setAttribute('aria-expanded', 'false')
    btn.setAttribute('aria-label', 'Filters')
    btn.innerHTML = FILTER_ICON
    btn.addEventListener('click', () => {
      const open = bar.toggleAttribute('data-fr-open')
      btn.setAttribute('aria-expanded', String(open))
    })
    // Appended last: React only ever inserts or removes its own nodes, and
    // CSS `order` puts the button beside the search box whatever the DOM order.
    bar.appendChild(btn)
  })
}

/** Record overviews go two fields to a row; a long value keeps the full width. */
const WIDE_CLASS = 'fr-pwa-wide'
const WIDE_VALUE = 28
function markWideDetails() {
  document.querySelectorAll<HTMLElement>('.fr-pwa__main .detaillist__row').forEach((row) => {
    const wide = (row.querySelector('dd')?.textContent?.trim().length ?? 0) > WIDE_VALUE
    if (row.classList.contains(WIDE_CLASS) !== wide) row.classList.toggle(WIDE_CLASS, wide)
  })
}

/**
 * Chart axis labels made of two words ("No date" on Pipeline by fiscal year)
 * run into their neighbour on a phone, where every label has to fit in a
 * narrow slot. They are stacked on two lines instead. The chart's own tspan
 * keeps the first word, so React still owns the node; the rest are extra
 * tspans, removed again on unmount or if the chart re-draws the label.
 */
const SPLIT_ATTR = 'data-fr-split'
function splitAxisLabels() {
  document.querySelectorAll<SVGTextElement>('.fr-pwa__main .recharts-xAxis-tick-labels text.recharts-cartesian-axis-tick-value').forEach((t) => {
    const spans = t.querySelectorAll(':scope > tspan')
    const done = t.getAttribute(SPLIT_ATTR)
    if (done !== null) {
      const [first] = done.split(' ')
      if (spans.length > 1 && spans[0].textContent === first) return
      unsplit(t) // the chart redrew the label: start again from what it wrote
    }
    const first = t.querySelector(':scope > tspan')
    const text = first?.textContent ?? ''
    if (!first || t.querySelectorAll(':scope > tspan').length !== 1 || !/^\S+ \S+/.test(text)) return
    const [head, ...rest] = text.split(' ')
    t.setAttribute(SPLIT_ATTR, text)
    first.textContent = head
    const x = first.getAttribute('x')
    rest.forEach((word) => {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
      if (x !== null) line.setAttribute('x', x)
      line.setAttribute('dy', '1.05em')
      line.textContent = word
      t.appendChild(line)
    })
  })
}

function unsplit(t: Element) {
  const original = t.getAttribute(SPLIT_ATTR)
  const spans = t.querySelectorAll(':scope > tspan')
  for (let i = 1; i < spans.length; i++) spans[i].remove()
  if (original !== null && spans[0]) spans[0].textContent = original
  t.removeAttribute(SPLIT_ATTR)
}

/** Explorer's people table (Name, Role, LinkedIn, Found in) is laid out as stacked rows on a phone. */
const PEOPLE_CLASS = 'fr-pwa-people'
function markExplorerTables() {
  document.querySelectorAll<HTMLTableElement>('.fr-pwa__main .tablewrap > .table').forEach((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent?.trim()).join('|')
    const people = heads === 'Name|Role|LinkedIn|Found in'
    if (t.classList.contains(PEOPLE_CLASS) !== people) t.classList.toggle(PEOPLE_CLASS, people)
  })
}

/** Configuration lists lead with an Order number; on a phone it is dropped. */
const NOORDER_CLASS = 'fr-pwa-noorder'
function markOrderTables() {
  document.querySelectorAll<HTMLTableElement>('.fr-pwa__main .tablewrap > .table').forEach((t) => {
    const first = t.querySelector('thead th')?.textContent?.trim()
    const noorder = first === 'Order'
    if (t.classList.contains(NOORDER_CLASS) !== noorder) t.classList.toggle(NOORDER_CLASS, noorder)
  })
}

export function usePwaEnhancements() {
  useEffect(() => {
    let frame = 0
    // The row whose menu was opened by a hold; lit while its menu is open.
    let pressedRow: HTMLElement | null = null
    const syncPressed = () => {
      if (pressedRow && !document.querySelector('.rowmenu__panel')) {
        pressedRow.classList.remove('fr-pwa-pressed')
        pressedRow = null
      }
    }
    // Report builder: the page is drawn shrunk (CSS zoom), and so would be the
    // element buttons and resize handles inside it — a few pixels on a phone.
    // The page gets --fr-unzoom (1 ÷ its zoom) so the phone CSS can keep them
    // at finger size. Watched on the page's style, which is where zoom changes.
    let zoomedPage: HTMLElement | null = null
    const syncZoom = () => {
      if (!zoomedPage) return
      const unzoom = String(1 / (parseFloat(zoomedPage.style.zoom) || 1))
      if (zoomedPage.style.getPropertyValue('--fr-unzoom') !== unzoom) zoomedPage.style.setProperty('--fr-unzoom', unzoom)
    }
    const zoomWatch = new MutationObserver(syncZoom)
    const watchZoom = () => {
      const page = document.querySelector<HTMLElement>('.fr-pwa__main .rb__stage .rbpage')
      if (page === zoomedPage) return
      zoomWatch.disconnect()
      zoomedPage = page
      if (page) { zoomWatch.observe(page, { attributes: true, attributeFilter: ['style'] }); syncZoom() }
    }
    const run = () => {
      frame = 0
      syncPressed()
      foldButtons()
      wireFilterBars()
      markWideDetails()
      markOrderTables()
      splitAxisLabels()
      markExplorerTables()
      watchZoom()
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(run) }
    run()
    const observer = new MutationObserver(() => { syncPressed(); schedule() })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] })

    /* ---------- press and hold ----------
       On a button that shows only an icon: shows its name.
       On the name cell of a row that has a ⋮ menu (Contacts): opens that menu,
       since the ⋮ column is hidden on a phone. A plain tap still opens the row. */
    let timer = 0
    let tip: HTMLDivElement | null = null
    let swallowClick = false
    let held = false

    /** A button or link with a name but no visible text: an icon on its own. */
    const iconOnly = (el: Element | null): HTMLElement | null => {
      const b = el?.closest?.('button, a') as HTMLElement | null
      if (!b || !b.closest('.fr-pwa')) return null
      if (b.classList.contains(ICON_CLASS)) return b
      const name = b.getAttribute('aria-label')
      return name && !(b.textContent ?? '').trim() ? b : null
    }
    /** The name cell of a row with a ⋮ menu, and that menu's button. */
    const menuCell = (el: Element | null) => {
      const td = el?.closest?.('.fr-pwa__main .table tbody td:first-child') as HTMLElement | null
      const btn = td?.parentElement?.querySelector<HTMLButtonElement>('.rowmenu__btn') ?? null
      return td && btn ? { td, btn } : null
    }
    const unpress = () => { pressedRow?.classList.remove('fr-pwa-pressed'); pressedRow = null }

    const openRowMenu = (td: HTMLElement, btn: HTMLButtonElement, x: number) => {
      btn.click() // the menu opens itself, placed against its hidden button...
      const row = td.parentElement as HTMLElement
      unpress()
      row.classList.add('fr-pwa-pressed')
      pressedRow = row
      // ...then is moved next to the finger, inside the screen. The click is
      // handled synchronously, so the menu is already on the page here.
      const place = () => {
        const panel = document.querySelector<HTMLElement>('.rowmenu__panel')
        if (!panel) return false
        const r = td.getBoundingClientRect()
        const w = panel.offsetWidth
        const h = panel.offsetHeight
        const left = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8)
        const below = r.bottom + 4
        const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : below
        panel.style.right = 'auto'
        panel.style.left = `${left}px`
        panel.style.top = `${top}px`
        return true
      }
      if (!place()) window.setTimeout(() => { if (!place()) unpress() }, 0)
    }

    const hideTip = () => { tip?.remove(); tip = null }
    const showTip = (b: HTMLElement) => {
      hideTip()
      const label = b.dataset.frLabel ?? b.getAttribute('aria-label') ?? ''
      if (!label) return
      tip = document.createElement('div')
      tip.className = 'fr-pwa-tip'
      tip.textContent = label
      document.body.appendChild(tip)
      const r = b.getBoundingClientRect()
      const w = tip.offsetWidth
      const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8)
      tip.style.left = `${left}px`
      tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 8)}px`
    }

    const onStart = (e: TouchEvent) => {
      const target = e.target as Element | null
      window.clearTimeout(timer)
      swallowClick = false
      held = false
      const b = iconOnly(target)
      const cell = b ? null : menuCell(target)
      if (!b && !cell) return
      const x = e.touches[0]?.clientX ?? 0
      timer = window.setTimeout(() => {
        held = true
        if (b) { swallowClick = true; showTip(b) } else if (cell) openRowMenu(cell.td, cell.btn, x)
        swallowClick = true
      }, HOLD_MS)
    }
    const onEnd = (e: TouchEvent) => {
      window.clearTimeout(timer)
      if (tip) window.setTimeout(hideTip, 1200)
      // A hold is not also a tap: no click, so the row does not open and the
      // menu that just opened is not closed by the finger lifting.
      if (held && e.cancelable) e.preventDefault()
      // With the lift cancelled no click follows, so stop waiting for one:
      // the next real tap (a menu choice) must go through.
      if (held) window.setTimeout(() => { swallowClick = false }, 350)
      held = false
    }
    const onMove = () => window.clearTimeout(timer)
    const onClick = (e: MouseEvent) => {
      if (!swallowClick) return
      swallowClick = false
      e.preventDefault()
      e.stopPropagation()
    }
    const onMenu = (e: Event) => {
      const t = e.target as Element | null
      if (iconOnly(t) || menuCell(t)) e.preventDefault()
    }

    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchend', onEnd)
    document.addEventListener('touchcancel', onEnd)
    document.addEventListener('touchmove', onMove, { passive: true })
    document.addEventListener('click', onClick, true)
    document.addEventListener('contextmenu', onMenu)

    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer.disconnect()
      zoomWatch.disconnect()
      zoomedPage?.style.removeProperty('--fr-unzoom')
      window.clearTimeout(timer)
      hideTip()
      unpress()
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('contextmenu', onMenu)
      document.querySelectorAll<HTMLElement>(`.${ICON_CLASS}`).forEach(unfold)
      document.querySelectorAll(`.${TOGGLE_CLASS}`).forEach((t) => t.remove())
      document.querySelectorAll('[data-fr-open]').forEach((f) => f.removeAttribute('data-fr-open'))
      document.querySelectorAll(`.${WIDE_CLASS}`).forEach((r) => r.classList.remove(WIDE_CLASS))
      document.querySelectorAll(`.${NOORDER_CLASS}`).forEach((t) => t.classList.remove(NOORDER_CLASS))
      document.querySelectorAll(`[${SPLIT_ATTR}]`).forEach(unsplit)
      document.querySelectorAll(`.${PEOPLE_CLASS}`).forEach((t) => t.classList.remove(PEOPLE_CLASS))
    }
  }, [])
}
