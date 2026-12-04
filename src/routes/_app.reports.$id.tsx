import { createFileRoute } from '@tanstack/react-router'
import { ReportBuilder } from '../components/reports/ReportBuilder'

export const Route = createFileRoute('/_app/reports/$id')({ component: ReportPage })

function ReportPage() {
  const { id } = Route.useParams()
  // Keyed so opening another report starts clean.
  return <ReportBuilder key={id} id={id} />
}
