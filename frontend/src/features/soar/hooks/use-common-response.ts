import { useQuery } from '@tanstack/react-query'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { useAuth } from '@/features/auth/services/auth.context'
import { datasourcesHttpService } from '@/features/datasources/services/datasources-http.service'
import type { Datasource } from '@/features/datasources/types/datasource.types'
import { soarFlowsService } from '../services/soar-flows.service'
import type { Flow } from '../types/soar.types'

export function useResponseCatalog(needsAgent: boolean) {
  const { tenantId } = useAuth()
  const instance = useCurrentInstanceId()
  const flows = useQuery({
    queryKey: ['soar', 'manual-responses', tenantId, instance],
    queryFn: async () => {
      const items: Flow[] = []
      for (let page = 0; ; page++) {
        const batch = await soarFlowsService.list({ page, size: 100 })
        items.push(...batch.data)
        if (!batch.data.length || items.length >= batch.total) return items
      }
    },
  })
  const agents = useQuery({
    queryKey: ['soar', 'response-agents', tenantId, instance],
    enabled: needsAgent,
    queryFn: async () => {
      const items: Datasource[] = []
      for (let page = 1; ; page++) {
        const batch = await datasourcesHttpService.list({ page, size: 100, kind: 'agent' })
        items.push(...batch.items)
        if (!batch.items.length || page >= batch.total_pages) return items
      }
    },
  })
  return { flows, agents }
}
