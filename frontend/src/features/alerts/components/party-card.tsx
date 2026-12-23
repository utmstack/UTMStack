import { useTranslation } from 'react-i18next'
import { cn } from '@/shared/lib/utils'
import { ReportToThreatWindsButton } from '@/features/threat-intel/components/ReportToThreatWindsButton'
import {
  isPublicIP,
  isReportableDomain,
  isReportableUrl,
  type ReportPrefillContext,
} from '@/features/threat-intel/lib/report-prefill'
import { flagEmoji } from '../lib/alert-meta'
import type { Side } from '../types/alert.types'
import { Row } from './row'

export function PartyCard({
  title,
  ep,
  accent,
  reportContext,
}: {
  title: string
  ep?: Side
  accent?: boolean
  reportContext?: ReportPrefillContext
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('rounded-lg border bg-card p-4', accent ? 'border-red-500/30' : 'border-border')}>
      <h4 className="mb-3 text-sm font-semibold">{title}</h4>
      {!ep ? (
        <p className="text-xs text-muted-foreground">{t('alerts.party.noData')}</p>
      ) : (
        <dl className="grid grid-cols-[80px_1fr] gap-y-2 text-xs">
          {ep.ip && (
            <Row k={t('alerts.party.ip')}>
              <span className="inline-flex items-center gap-1.5 font-mono">
                <span>{ep.ip}</span>
                {isPublicIP(ep.ip) && (
                  <ReportToThreatWindsButton
                    variant="icon"
                    candidate={{ type: 'ip', value: ep.ip.trim() }}
                    context={reportContext}
                  />
                )}
              </span>
            </Row>
          )}
          {ep.host && <Row k={t('alerts.party.host')}><span className="font-mono">{ep.host}</span></Row>}
          {ep.user && <Row k={t('alerts.party.user')}><span className="font-mono">{ep.user}</span></Row>}
          {ep.domain && (
            <Row k={t('alerts.party.domain')}>
              <span className="inline-flex items-center gap-1.5 font-mono">
                <span className="break-all">{ep.domain}</span>
                {isReportableDomain(ep.domain) && (
                  <ReportToThreatWindsButton
                    variant="icon"
                    candidate={{ type: 'domain', value: ep.domain.trim() }}
                    context={reportContext}
                  />
                )}
              </span>
            </Row>
          )}
          {ep.url && (
            <Row k={t('threatIntel.entityTypes.url')}>
              <span className="inline-flex items-center gap-1.5 font-mono">
                <span className="break-all">{ep.url}</span>
                {isReportableUrl(ep.url) && (
                  <ReportToThreatWindsButton
                    variant="icon"
                    candidate={{ type: 'url', value: ep.url.trim() }}
                    context={reportContext}
                  />
                )}
              </span>
            </Row>
          )}
          {ep.geolocation?.country && (
            <Row k={t('alerts.party.country')}>
              {flagEmoji(ep.geolocation.countryCode)} {ep.geolocation.country}
              {ep.geolocation.city ? ` · ${ep.geolocation.city}` : ''}
            </Row>
          )}
        </dl>
      )}
    </div>
  )
}
