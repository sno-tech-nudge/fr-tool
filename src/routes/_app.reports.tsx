import { Outlet, createFileRoute } from '@tanstack/react-router'
import { EmptyState } from '../components/ui'
import { useAccess } from '../lib/accessContext'

/** Layout only — the list lives in .index.tsx so /reports/$id can render. */
export const Route = createFileRoute('/_app/reports')({ component: ReportsLayout })

function ReportsLayout() {
  const access = useAccess()
  // Super admins only for now; the menu hides it from everyone else too.
  if (access.erpRole !== 'super_admin') {
    return (
      <div className="page">
        <EmptyState title="Reports are not open yet" body="Ask a super admin if you need a report." />
      </div>
    )
  }
  return <Outlet />
}
