import { useMemo } from 'react'
import { useInfiniteQuery, useQueries } from '@tanstack/react-query'
import type { ADUser } from '../types/ad-user.types'
import { activeAnomalyAccounts, anomalyAccount, anomalyHistoryPage } from '../services/account-anomalies'

export const ANOMALY_QUERIES = ['user-auditor', 'anomalies'] as const

export function useActiveAnomalies(users: ADUser[], pageSize: number, enabled: boolean) {
  const batches = useMemo(() => {
    const pages = []
    for (let i = 0; i < users.length; i += pageSize) {
      pages.push(users.slice(i, i + pageSize).map(anomalyAccount))
    }
    return pages
  }, [users, pageSize])
  const queries = useQueries({
    queries: enabled ? batches.map(accounts => ({
      queryKey: [...ANOMALY_QUERIES, 'active', accounts],
      queryFn: ({ signal }: { signal: AbortSignal }) => activeAnomalyAccounts(accounts, signal),
      retry: false,
    })) : [],
  })
  return {
    activeIds: new Set(queries.flatMap(q => q.data ?? [])),
    error: queries.some(q => q.isError),
  }
}

export function useAnomalyHistory(user: ADUser, enabled: boolean) {
  const account = anomalyAccount(user)
  return useInfiniteQuery({
    queryKey: [...ANOMALY_QUERIES, 'history', account],
    queryFn: ({ pageParam, signal }) => anomalyHistoryPage(account, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: last => last.nextPage,
    enabled,
    retry: false,
  })
}
