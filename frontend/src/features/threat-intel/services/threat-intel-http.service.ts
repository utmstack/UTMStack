import { createApiClient } from '@/shared/lib/api-client'
import type {
  EntityDetail,
  EntityRelation,
  ThreatFeed,
  ChatRequest,
  ChatResponse,
  UsageInfo,
  TiResult,
  AdvancedSearchRequest,
  AdvancedSearchResponse,
  EntityLookupRequest,
  EntityLookupResponse,
} from '../domain/threat-intel.types'
import { isNotConfigured } from './ti-errors'

const api = createApiClient()
const BASE = '/threat-intel'

async function wrap<T>(fn: () => Promise<T>): Promise<TiResult<T>> {
  try {
    return { kind: 'ok', value: await fn() }
  } catch (e) {
    if (isNotConfigured(e)) return { kind: 'not-configured' }
    throw e
  }
}

export const threatIntelHttpService = {
  searchAdvanced: (body: AdvancedSearchRequest, params?: { limit?: number; page?: number }) => {
    const qs = new URLSearchParams()
    if (params?.limit !== undefined) qs.set('limit', String(params.limit))
    if (params?.page !== undefined) qs.set('page', String(params.page))
    const query = qs.toString()
    const path = `${BASE}/search/advanced${query ? `?${query}` : ''}`
    return wrap(() => api.post<AdvancedSearchResponse>(path, body))
  },
  entity: (id: string) =>
    wrap(() => api.get<EntityDetail>(`${BASE}/entity/${encodeURIComponent(id)}`)),
  relations: (id: string) =>
    wrap(() => api.get<EntityRelation[]>(`${BASE}/entity/${encodeURIComponent(id)}/relations`)),
  feeds: () => wrap(() => api.get<ThreatFeed[]>(`${BASE}/feeds`)),
  chat: (body: ChatRequest) => wrap(() => api.post<ChatResponse>(`${BASE}/ai/chat`, body)),
  // Whether the instance is registered with ThreatWinds. Open to any tenant —
  // unlike the counters below, which are the operator's.
  status: () => api.get<{ configured: boolean }>(`${BASE}/status`),
  // ThreatWinds feeds — platform-only: the switches decide what enters and
  // what leaves the install.
  feedsStatus: () => api.get<{ feeds_enabled: boolean; feeds_contribution_enabled: boolean }>(`${BASE}/feeds/contribution`),
  setFeedsStatus: (s: { feeds_enabled: boolean; feeds_contribution_enabled: boolean }) =>
    api.put<{ feeds_enabled: boolean; feeds_contribution_enabled: boolean }>(`${BASE}/feeds/contribution`, s),
  // Feeds matcher allowlist. The PUT replaces the whole list (never patches);
  // the value is comma-separated entries, the response is the normalized list.
  feedsAllowlist: () => api.get<{ allowlist: string[] }>(`${BASE}/feeds/allowlist`),
  setFeedsAllowlist: (value: string) => api.put<{ allowlist: string[] }>(`${BASE}/feeds/allowlist`, { value }),
  usage: () => wrap(() => api.get<UsageInfo>(`${BASE}/usage`)),
  entityLookup: (body: EntityLookupRequest) =>
    wrap(() => api.post<EntityLookupResponse>(`${BASE}/entity/lookup`, body)),
}
