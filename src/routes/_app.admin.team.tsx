import { Navigate, createFileRoute } from '@tanstack/react-router'

// Team roles now live on the People page.
export const Route = createFileRoute('/_app/admin/team')({
  component: () => <Navigate to="/admin/people" replace />,
})
