import { useState } from 'react'
import { Link, Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { PanelLeft, PanelTop } from 'lucide-react'
import { PICKLIST_SPECS } from '../components/admin/picklistSpecs'
import { useAccess } from '../lib/accessContext'
import { isPhoneDevice } from '../lib/pwa'

export const Route = createFileRoute('/_app/admin')({ component: AdminLayout })

type Section = { key: string; label: string; to: string; slug?: string; group: string; show: boolean }
type NavLayout = 'top' | 'side'

const LAYOUT_KEY = 'fr.configNav'
/** Picklist slug → the side menu's group. */
const GROUP_OF: Record<string, string> = {
  'pipeline-stages': 'Pipeline', 'loss-reasons': 'Pipeline', 'capital-categories': 'Pipeline',
  programs: 'Products', 'product-heads': 'Products',
  'bank-accounts': 'Money', currencies: 'Money', 'fx-rates': 'Money',
  'milestone-types': 'Reporting', 'milestone-templates': 'Reporting',
  settings: 'System',
}
const GROUP_ORDER = ['Pipeline', 'Products', 'Money', 'Reporting', 'Team', 'System']

/**
 * Admin shell. Renders an <Outlet/> only — the default view lives in
 * _app.admin.index.tsx. The sections show as tabs along the top or as a
 * grouped menu down the side; two icon buttons switch between them (saved on
 * this device). Phones always get the tabs.
 */
function AdminLayout() {
  const access = useAccess()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const phone = isPhoneDevice()
  const [layout, setLayoutState] = useState<NavLayout>(() =>
    (localStorage.getItem(LAYOUT_KEY) as NavLayout | null) ?? 'side')
  const setLayout = (l: NavLayout) => { setLayoutState(l); localStorage.setItem(LAYOUT_KEY, l) }
  const side = layout === 'side' && !phone

  // Everyone sets their own notification switches, so that one page is open to
  // the whole team. The rest of Configuration is reference data and is not.
  const onNotifications = pathname === '/admin/notifications'

  if (!access.isManager && !onNotifications) {
    return (
      <div className="page">
        <div className="card">
          <p className="empty__title">Managers only</p>
          <p className="empty__body">
            Reference data can only be changed by an FR manager.
          </p>
        </div>
      </div>
    )
  }

  const superAdmin = access.erpRole === 'super_admin'
  const sections: Section[] = [
    ...PICKLIST_SPECS.filter((s) => !s.hideInMenu).map((s) => ({
      key: s.slug, label: s.tab, to: '/admin/$slug', slug: s.slug,
      group: GROUP_OF[s.slug] ?? 'System', show: access.isManager,
    })),
    { key: 'team', label: 'Team members', to: '/admin/team', group: 'Team', show: access.isManager },
    { key: 'notifications', label: 'Notifications', to: '/admin/notifications', group: 'Team', show: true },
    // Nucleus-wide roles, not fundraising's — super admins only.
    { key: 'people', label: 'People', to: '/admin/people', group: 'Team', show: superAdmin },
    { key: 'health', label: 'Health rules', to: '/admin/health', group: 'System', show: superAdmin },
    { key: 'feedback', label: 'Feedback', to: '/admin/feedback', group: 'System', show: superAdmin },
    // Temporary, until everyone from Zoho is in the tool.
    { key: 'zoho-owners', label: 'Zoho owners', to: '/admin/zoho-owners', group: 'System', show: superAdmin },
  ].filter((s) => s.show)

  const isActive = (s: Section) => pathname === (s.slug ? `/admin/${s.slug}` : s.to)
  const link = (s: Section, className: string) => (
    <Link
      key={s.key}
      to={s.to}
      params={s.slug ? { slug: s.slug } : undefined}
      className={className}
      data-active={isActive(s)}
    >
      {s.label}
    </Link>
  )

  return (
    <div className={side ? 'page stack configpage--side' : 'page stack'}>
      <div className="confighead">
        <h1 className="page__title">Configuration</h1>
        {phone ? null : (
          <div className="confighead__switch" role="group" aria-label="Menu position">
            <button
              type="button"
              className="iconswitch"
              aria-label="Menu at the top"
              title="Menu at the top"
              aria-pressed={!side}
              onClick={() => setLayout('top')}
            >
              <PanelTop size={16} />
            </button>
            <button
              type="button"
              className="iconswitch"
              aria-label="Menu at the side"
              title="Menu at the side"
              aria-pressed={side}
              onClick={() => setLayout('side')}
            >
              <PanelLeft size={16} />
            </button>
          </div>
        )}
      </div>

      {side ? (
        <div className="configlayout">
          <nav className="confignav" aria-label="Configuration sections">
            {GROUP_ORDER.map((g) => {
              const items = sections.filter((s) => s.group === g)
              if (items.length === 0) return null
              return (
                <div key={g} className="confignav__group">
                  <div className="tn-micro confignav__title">{g}</div>
                  {items.map((s) => link(s, 'confignav__link'))}
                </div>
              )
            })}
          </nav>
          <div className="configlayout__content">
            <Outlet />
          </div>
        </div>
      ) : (
        <>
          <nav className="tabs tabs--sticky" aria-label="Configuration sections">
            {sections.map((s) => link(s, 'tab'))}
          </nav>
          <Outlet />
        </>
      )}
    </div>
  )
}
