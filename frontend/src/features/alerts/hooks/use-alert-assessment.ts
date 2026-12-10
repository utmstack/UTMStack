import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/services/auth.context'
import { useSupportTenant } from '@/shared/lib/current-tenant'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { hasAiSummary, waitForAiSummary } from '../lib/ai-analysis'
import { alertsHttpService as svc } from '../services/alerts-http.service'
import type { Alert } from '../types/alert.types'

/** Read the persisted result for this drawer. The backend owns configuration, cost and deduplication. */
export function useAlertAssessment(alert: Alert | null) {
  const { tenantId, hasPermission } = useAuth()
  const supportTenant = useSupportTenant()
  const instance = useCurrentInstanceId()
  const id = alert?.id
  const at = alert?.['@timestamp']
  return useQuery({
    queryKey: ['alert-assessment', tenantId, supportTenant?.id, instance, id, at],
    enabled: !!id && !hasAiSummary(alert) && hasPermission('socai.read'),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      if (!id) return null
      const ensure = () => svc.ensureAssessment(id, at, signal)
      const read = () => svc.getById(id, at, signal)
      const isCancelled = () => signal.aborted
      let { status } = await ensure()
      if (status === 'ingesting') {
        const fresh = await waitForAiSummary(read, { timeoutMs: 95_000, isCancelled })
        if (fresh || signal.aborted) return fresh
        status = (await ensure()).status
      }
      if (status === 'disabled' || signal.aborted) return null
      if (status === 'ready') {
        const fresh = await read()
        if (hasAiSummary(fresh)) return fresh
      }
      const fresh = await waitForAiSummary(read, { isCancelled })
      if (!fresh && !signal.aborted) throw new Error('assessment-pending')
      return fresh
    },
  })
}
