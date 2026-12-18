import { ApiError, createApiClient } from '@/shared/lib/api-client'
import type { MaintenanceWindow, MaintenanceWindowInput } from '../types/update-window.types'

const api = createApiClient()

export { ApiError as UpdateWindowHttpError }

export const updateWindowHttpService = {
  list: () => api.get<MaintenanceWindow[]>('/maintenance-windows'),
  upsert: (window: MaintenanceWindowInput[], tenantId?: string) =>
    api.post<MaintenanceWindow[]>('/maintenance-windows', {
      tenant_id: tenantId,
      window_dto: window.map((w) => ({
        weekday: w.weekday,
        start_time: w.startTime,
        end_time: w.endTime,
      })),
    }),
  remove: (id: string) => api.delete<void>(`/maintenance-windows/${id}`),
}
