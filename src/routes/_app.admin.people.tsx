import { createFileRoute } from '@tanstack/react-router'
import { People } from '../components/admin/People'
import { useAccess } from '../lib/accessContext'

export const Route = createFileRoute('/_app/admin/people')({ component: PeopleRoute })

function PeopleRoute() {
  const access = useAccess()

  // Managers set team roles; only super admins add people or change roles.
  // The database enforces both.
  if (!access.isManager) {
    return (
      <div className="card">
        <p className="empty__title">Managers only</p>
      </div>
    )
  }

  return <People />
}
