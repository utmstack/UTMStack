import type { TFunction } from 'i18next'
import { Link } from 'react-router-dom'
import { CircleAlert, Clock, Fingerprint, UserPlus, UserX, type LucideIcon } from 'lucide-react'
import { ALL_TIME } from '@/shared/components/ui/time-range-picker'
import { parseUtcTimestamp } from '@/shared/lib/datetime'
import { STATUS_BY_VALUE } from '@/features/alerts/types/alert.types'
import type { ADUser } from '../types/ad-user.types'
import { absTimestamp, relativeTime } from '../helpers/user-auditor-display'
import type { AnomalyHistoryEntry } from '../services/account-anomalies'
import { useAnomalyHistory } from '../hooks/use-account-anomalies'

interface TimelineEvent {
  key: string
  icon: LucideIcon
  label: string
  ts?: string
  tone: string
  alert?: AnomalyHistoryEntry
}

export function Timeline({ user, canReadAnomalies, t }: { user: ADUser; canReadAnomalies: boolean; t: TFunction }) {
  const history = useAnomalyHistory(user, canReadAnomalies)
  const events: TimelineEvent[] = [
    { key: 'created', icon: UserPlus, label: t('userAuditor.drawer.created'), ts: user.accountCreatedAt, tone: 'text-sky-500' },
    { key: 'logon', icon: Fingerprint, label: t('userAuditor.drawer.lastLogon'), ts: user.lastLogon, tone: 'text-emerald-500' },
    { key: 'seen', icon: Clock, label: t('userAuditor.drawer.lastSeen'), ts: user.lastSeen, tone: 'text-muted-foreground' },
    { key: 'deleted', icon: UserX, label: t('userAuditor.drawer.deleted'), ts: user.accountDeletedAt, tone: 'text-red-500' },
  ].filter(e => e.ts)

  const alerts = new Map<string, AnomalyHistoryEntry>()
  if (canReadAnomalies) {
    for (const page of history.data?.pages ?? []) {
      for (const alert of page.alerts) alerts.set(alert.id, alert)
    }
  }
  for (const alert of alerts.values()) {
    const time = parseUtcTimestamp(alert['@timestamp'])
    if (Number.isFinite(time)) {
      events.push({ key: alert.id, icon: CircleAlert, label: alert.name ?? '', ts: new Date(time).toISOString(), tone: 'text-red-600', alert })
    }
  }
  events.sort((a, b) => parseUtcTimestamp(b.ts) - parseUtcTimestamp(a.ts))

  return (
    <div className="space-y-3">
      {events.length > 0 ? (
        <ol className="relative space-y-4 border-l border-border pl-5 ml-2">
          {events.map(e => (
            <li key={e.key} className="relative">
              <span className="absolute -left-[30px] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-card ring-1 ring-border">
                <e.icon size={11} className={e.tone} />
              </span>
              <div className="flex items-baseline justify-between gap-3">
                {e.alert ? (
                  <Link to="/threat-management/alerts"
                    state={{ dashboardSearch: { filters: [{ field: 'id', operator: 'IS', value: e.alert.id }], range: ALL_TIME } }}
                    className="text-xs font-medium text-primary underline">
                    {e.label}
                  </Link>
                ) : <span className="text-xs font-medium">{e.label}</span>}
                <span className="font-mono text-[11px] text-muted-foreground">{relativeTime(e.ts, t)}</span>
              </div>
              <div className="font-mono text-[11px] text-muted-foreground">{absTimestamp(e.ts!)}</div>
              {e.alert?.description && <p className="mt-1 break-words text-xs">{e.alert.description}</p>}
              {e.alert?.status && (
                <span className="text-[11px] text-muted-foreground">
                  {STATUS_BY_VALUE[e.alert.status] ? t(`alerts.status.${STATUS_BY_VALUE[e.alert.status]}`) : e.alert.status}
                </span>
              )}
            </li>
          ))}
        </ol>
      ) : (!canReadAnomalies || (history.isSuccess && !history.hasNextPage)) && (
        <div className="text-xs text-muted-foreground">{t('userAuditor.drawer.noLifecycle')}</div>
      )}
      {canReadAnomalies && (
        <div className="space-y-1 text-xs text-muted-foreground">
          {history.isFetching && <p role="status">{t('userAuditor.anomalies.loading')}</p>}
          {history.isError && (
            <p role="status">
              {t('userAuditor.anomalies.unavailable')}{' '}
              <button className="text-primary underline" onClick={() => history.isFetchNextPageError ? history.fetchNextPage() : history.refetch()}>
                {t('userAuditor.retry')}
              </button>
            </p>
          )}
          {history.hasNextPage && !history.isError && (
            <button className="text-primary underline" disabled={history.isFetching} onClick={() => history.fetchNextPage()}>
              {t('userAuditor.anomalies.loadMore')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
