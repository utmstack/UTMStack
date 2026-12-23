import { ExternalLink, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { cn } from '@/shared/lib/utils'
import { useBackdropDismiss } from '@/shared/hooks/useBackdropDismiss'
import { useDateFormat } from '@/shared/lib/datetime'
import { SEV_BADGE, TS, flagEmoji, sevKey } from '@/features/alerts/lib/alert-meta'
import { ReportToThreatWindsButton } from '@/features/threat-intel/components/ReportToThreatWindsButton'
import {
  isPublicIP,
  isReportableDomain,
  type ReportPrefillContext,
} from '@/features/threat-intel/lib/report-prefill'
import type { AlertRaw, Side } from '../types/adversary.types'

export interface AdversaryDetail {
  label: string
  side: Side
  alerts: AlertRaw[]
  targets: string[]
}

function buildAlertFilter(side: Side): { field: string; operator: string; value: string } | null {
  if (side.ip) return { field: 'adversary.ip', operator: 'IS', value: side.ip }
  if (side.host) return { field: 'adversary.host', operator: 'IS', value: side.host }
  if (side.domain) return { field: 'adversary.domain', operator: 'IS', value: side.domain }
  if (side.user) return { field: 'adversary.user', operator: 'IS', value: side.user }
  return null
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </>
  )
}

export function AdversaryDrawer({
  entry,
  onClose,
}: {
  entry: AdversaryDetail
  onClose: () => void
}) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const backdrop = useBackdropDismiss(onClose)

  const { side, alerts, targets } = entry
  const firstAlert = alerts[0]
  const reportContext: ReportPrefillContext = {
    alertName: firstAlert?.name,
    technique: firstAlert?.technique,
    category: firstAlert?.category,
  }
  const alertFilter = buildAlertFilter(side)
  const geo = side.geolocation

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/40 backdrop-blur-sm"
      {...backdrop}
    >
      <div className="flex w-full max-w-[42em] flex-col overflow-hidden border-l border-border bg-card shadow-xl">
        <header className="border-b border-border px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center rounded-md bg-red-500/15 px-1.5 py-0.5 font-medium uppercase tracking-wide text-red-600 ring-1 ring-inset ring-red-500/30 dark:text-red-300">
                  {t('adversaries.col.adversary')}
                </span>
                <span>· {t('incidents.drawer.alertsCount', { count: alerts.length })}</span>
              </div>
              <h2 className="mt-1 break-all font-mono text-lg font-semibold">
                {geo?.countryCode ? `${flagEmoji(geo.countryCode)} ` : ''}
                {entry.label}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <ReportToThreatWindsButton side={side} context={reportContext} />
            {alertFilter && (
              <Link
                to="/threat-management/alerts"
                state={{ socaiFilters: [alertFilter], socaiTime: '30d' }}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ExternalLink size={12} /> {t('incidents.alerts.openInAlerts')}
              </Link>
            )}
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto bg-muted/10 p-6">
          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('adversaries.drawer.identification')}
            </h3>
            <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-xs">
              {side.ip && (
                <DetailRow label={t('adversaries.field.ip')}>
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <span>{side.ip}</span>
                    {isPublicIP(side.ip) && (
                      <ReportToThreatWindsButton
                        variant="icon"
                        candidate={{ type: 'ip', value: side.ip.trim() }}
                        context={reportContext}
                      />
                    )}
                  </span>
                </DetailRow>
              )}
              {side.host && (
                <DetailRow label={t('adversaries.field.host')}>
                  <span className="font-mono">{side.host}</span>
                </DetailRow>
              )}
              {side.domain && (
                <DetailRow label={t('adversaries.field.domain')}>
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <span>{side.domain}</span>
                    {isReportableDomain(side.domain) && (
                      <ReportToThreatWindsButton
                        variant="icon"
                        candidate={{ type: 'domain', value: side.domain.trim() }}
                        context={reportContext}
                      />
                    )}
                  </span>
                </DetailRow>
              )}
              {side.user && (
                <DetailRow label={t('adversaries.field.user')}>
                  <span className="font-mono">{side.user}</span>
                </DetailRow>
              )}
              {side.port != null && (
                <DetailRow label={t('adversaries.field.port')}>
                  <span className="font-mono">{side.port}</span>
                </DetailRow>
              )}
              {side.mac && (
                <DetailRow label={t('adversaries.field.mac')}>
                  <span className="font-mono">{side.mac}</span>
                </DetailRow>
              )}
            </dl>
          </section>

          {geo && (geo.country || geo.city || geo.asn != null || geo.aso) && (
            <section className="rounded-lg border border-border bg-card p-4">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t('adversaries.drawer.geolocation')}
              </h3>
              <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-xs">
                {geo.country && (
                  <DetailRow label={t('adversaries.drawer.country')}>
                    {flagEmoji(geo.countryCode)} {geo.country}
                  </DetailRow>
                )}
                {geo.city && (
                  <DetailRow label={t('adversaries.drawer.city')}>{geo.city}</DetailRow>
                )}
                {geo.asn != null && (
                  <DetailRow label={t('adversaries.field.asn')}>
                    <span className="font-mono">{geo.asn}</span>
                  </DetailRow>
                )}
                {geo.aso && (
                  <DetailRow label={t('adversaries.field.aso')}>{geo.aso}</DetailRow>
                )}
              </dl>
            </section>
          )}

          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('adversaries.drawer.targets')}
            </h3>
            {targets.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('adversaries.drawer.noTargets')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {targets.map((target) => (
                  <span
                    key={target}
                    className="rounded-md border border-border bg-muted/40 px-2 py-0.5 font-mono text-[11px]"
                  >
                    {target}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('adversaries.drawer.recentAlerts')}
            </h3>
            {alerts.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('adversaries.drawer.noAlerts')}</p>
            ) : (
              <ul className="divide-y divide-border/60 text-xs">
                {alerts.slice(0, 20).map((a, idx) => {
                  const sk = sevKey({ id: a.id ?? '', severity: a.severity })
                  return (
                    <li key={a.id ?? `${a.name}-${idx}`} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={cn('inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ring-1 ring-inset', SEV_BADGE[sk])}>
                            {t(`alerts.severity.${sk}`)}
                          </span>
                          <span className="truncate font-medium">{a.name || '—'}</span>
                        </div>
                        {a.technique && (
                          <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                            {a.technique}
                          </p>
                        )}
                      </div>
                      {a[TS] && (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {df.formatDateTime(a[TS])}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
