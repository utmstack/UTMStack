import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/features/auth'
import { logExplorerHttpService } from '@/features/log-explorer/services/log-explorer-http.service'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { useSupportTenant } from '@/shared/lib/current-tenant'

// Both subqueries use the tenant-scoped Log Explorer datasets. They stop at
// the first record and return flags, without transferring any customer logs.
const presenceSql = `SELECT EXISTS (SELECT 1 FROM logs LIMIT 1) AS hasLogs,
                            EXISTS (SELECT 1 FROM alerts LIMIT 1) AS hasAlerts`

export function useEmptyTelemetry() {
  const { tenantId, user } = useAuth()
  const instance = useCurrentInstanceId()
  const support = useSupportTenant()
  const scope = JSON.stringify([instance, support?.id ?? tenantId ?? user?.id])
  const key = `utm-telemetry-seen:${scope}`
  const query = useQuery({
    queryKey: ['onboarding', 'empty-telemetry', scope, user?.id],
    enabled: !!user,
    queryFn: async () => {
      // Once this workspace has had telemetry, retention cannot bring the
      // first-run preview back on this browser.
      try {
        if (localStorage.getItem(key) === '1') return false
      } catch { /* Read the store directly when browser storage is blocked. */ }

      const { data } = await logExplorerHttpService.searchSql(presenceSql, 1, 1)
      const flags = [data[0]?.hasLogs, data[0]?.hasAlerts]
      if (flags.some((v) => v === 1 || v === '1' || v === true)) {
        try { localStorage.setItem(key, '1') } catch { /* The query also remembers the result. */ }
        return false
      }
      if (flags.every((v) => v === 0 || v === '0' || v === false)) return true
      throw new Error('Unable to determine whether this workspace has telemetry')
    },
    refetchInterval: (q) => q.state.data === false ? false : 10_000,
    retry: false,
  })
  return query.isSuccess && query.isFetchedAfterMount && query.data === true
}
