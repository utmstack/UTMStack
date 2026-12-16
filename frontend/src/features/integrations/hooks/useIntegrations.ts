import { useMemo } from 'react'
import { useQuery, useMutation, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { createIntegrationsService } from '@/features/integrations/service/integrations.service'
import type {
  IntegrationResponse,
  IntegrationType,
  CreateIntegrationRequest,
  UpdateIntegrationRequest,
  DataTypeOption,
  ConfigGroupResponse,
} from '@/features/integrations/types'

const INTEGRATIONS_QUERY_KEYS = {
  all: ['integrations'] as const,
  list: (nameContains?: string, type?: IntegrationType) => [...INTEGRATIONS_QUERY_KEYS.all, 'list', nameContains ?? '', type ?? ''] as const,
  one: (id: string) => [...INTEGRATIONS_QUERY_KEYS.all, 'list', id] as const,
  dataTypes: () => [...INTEGRATIONS_QUERY_KEYS.all, 'data-types'] as const,
  typeCounts: () => [...INTEGRATIONS_QUERY_KEYS.all, 'type-counts'] as const,
  configGroups: (integration: string) =>
    [...INTEGRATIONS_QUERY_KEYS.all, 'config', integration] as const,
}

const INTEGRATIONS_PAGE_SIZE = 50

export interface UseIntegrationsResult {
  integrations: (nameContains?: string, type?: IntegrationType) => ReturnType<typeof useInfiniteQuery<{ items: IntegrationResponse[]; total: number; page: number }>>
  integration: (id: string) => ReturnType<typeof useQuery<IntegrationResponse>>
  dataTypes: ReturnType<typeof useQuery<DataTypeOption[]>>
  typeCounts: ReturnType<typeof useQuery<{ basic: number; advanced: number }>>
  configGroups: (integration: string) => ReturnType<typeof useQuery<ConfigGroupResponse[]>>

  // Mutations
  createIntegration: ReturnType<
    typeof useMutation<IntegrationResponse, Error, CreateIntegrationRequest>
  >
  updateIntegration: ReturnType<
    typeof useMutation<IntegrationResponse, Error, { id: string; data: UpdateIntegrationRequest }>
  >
  deleteIntegration: ReturnType<typeof useMutation<void, Error, string>>
  saveConfigGroup: ReturnType<
    typeof useMutation<void, Error, { integration: string; data: ConfigGroupResponse }>
  >
  deleteConfigGroup: ReturnType<
    typeof useMutation<void, Error, { integration: string; name: string }>
  >

  // Loading state (initial data gate for the page overlay)
  isLoading: boolean
}

export function useIntegrations(baseUrl?: string): UseIntegrationsResult {
  const queryClient = useQueryClient()
  const service = createIntegrationsService(baseUrl)
  const integrations = (nameContains?: string, type?: IntegrationType) =>
    useInfiniteQuery({
      queryKey: INTEGRATIONS_QUERY_KEYS.list(nameContains, type),
      initialPageParam: 0,
      queryFn: ({ pageParam }) => service.listIntegrations({ page: pageParam, size: INTEGRATIONS_PAGE_SIZE, nameContains, type }),
      // total rides in the response body ({data, total}, log-analyzer pattern),
      // so paging works even when the proxy strips the X-Total-Count header.
      // A short page also terminates, as a safety net.
      getNextPageParam: (last) =>
        last.items.length === 0 || last.items.length < INTEGRATIONS_PAGE_SIZE ||
        last.total <= 0
          ? undefined
          : last.page + 1,
    })

  const integration = (id: string) =>
    useQuery({
      queryKey: INTEGRATIONS_QUERY_KEYS.one(id),
      queryFn: () => service.getIntegration(id),
      enabled: !!id,
    })

  const dataTypes = useQuery({
    queryKey: INTEGRATIONS_QUERY_KEYS.dataTypes(),
    queryFn: () => service.getDataTypes(),
  })

  // The basic/advanced counts for the level selector, straight from the
  // backend — no client-side recompute of the loaded pages.
  const typeCounts = useQuery({
    queryKey: INTEGRATIONS_QUERY_KEYS.typeCounts(),
    queryFn: () => service.getTypeCounts(),
  })

  const configGroups = (name: string) =>
    useQuery({
      queryKey: INTEGRATIONS_QUERY_KEYS.configGroups(name),
      queryFn: () => service.listConfigGroups(name),
      enabled: !!name,
    })

  const createIntegration = useMutation({
    mutationFn: (data: CreateIntegrationRequest) => service.createIntegration(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.list() })
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.typeCounts() })
    },
  })

  const updateIntegration = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateIntegrationRequest }) =>
      service.updateIntegration(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.one(id) })
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.list() })
    },
  })

  const deleteIntegration = useMutation({
    mutationFn: (id: string) => service.deleteIntegration(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.list() })
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.typeCounts() })
    },
  })

  // A saved group is what makes an integration count as configured, and the
  // catalog cards read that state, so both caches have to be refreshed.
  const saveConfigGroup = useMutation({
    mutationFn: ({ integration: name, data }: { integration: string; data: ConfigGroupResponse }) =>
      service.saveConfigGroup(name, data),
    onSuccess: (_, { integration: name }) => {
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.configGroups(name) })
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.list() })
    },
  })

  const deleteConfigGroup = useMutation({
    mutationFn: ({ integration: name, name: groupName }: { integration: string; name: string }) =>
      service.deleteConfigGroup(name, groupName),
    onSuccess: (_, { integration: name }) => {
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.configGroups(name) })
      queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEYS.list() })
    },
  })

  const isLoading = useMemo(
    () =>
      dataTypes.isLoading ||
      createIntegration.isPending ||      updateIntegration.isPending ||
      deleteIntegration.isPending ||
      saveConfigGroup.isPending ||
      deleteConfigGroup.isPending,
    [
      dataTypes.isLoading,
      createIntegration.isPending,
      updateIntegration.isPending,
      deleteIntegration.isPending,
      saveConfigGroup.isPending,
      deleteConfigGroup.isPending,
    ]
  )

  return {
    integrations,
    integration,
    dataTypes,
    typeCounts,
    configGroups,

    createIntegration,
    updateIntegration,
    deleteIntegration,
    saveConfigGroup,
    deleteConfigGroup,

    isLoading,
  }
}
