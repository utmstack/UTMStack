import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowRight, ChartNoAxesColumn, KeyRound, ShieldAlert, UserRoundPlus } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useVisualizations } from '@/features/dashboard/hooks/useVisualizations'
import { useEmptyTelemetry } from '../services/use-empty-telemetry'

const examples = [
  { name: 'adminGroup', os: 'Windows', severity: 'high', icon: UserRoundPlus },
  { name: 'failedLogins', os: 'Linux', severity: 'medium', icon: KeyRound },
  { name: 'auditChange', os: 'Windows', severity: 'medium', icon: ShieldAlert },
] as const

function ExampleChart() {
  const { t } = useTranslation()
  const widgets = useVisualizations({ page: 0, size: 1 })
  if (!widgets.isSuccess || !widgets.isFetchedAfterMount) return null
  if (!Array.isArray(widgets.data.data) || widgets.data.total !== 0 || widgets.data.data.length > 0) return null

  return (
    <figure className="rounded-lg border border-border bg-muted/25 p-4 md:w-56">
      <figcaption className="flex items-center gap-2 text-sm font-semibold">
        <ChartNoAxesColumn size={16} className="shrink-0 text-primary" />
        {t('onboarding.examples.chart')}
      </figcaption>
      <div className="mt-4 space-y-3">
        {(['high', 'medium', 'low'] as const).map((severity) => {
          const count = examples.filter((row) => row.severity === severity).length
          return (
            <div key={severity} className="grid grid-cols-[minmax(3.5rem,auto)_1fr_auto] items-center gap-2 text-xs">
              <span>{t(`alerts.severity.${severity}`)}</span>
              <span aria-hidden className="h-2 overflow-hidden rounded bg-muted">
                <span className="block h-full rounded bg-primary/70" style={{ width: `${100 * count / examples.length}%` }} />
              </span>
              <span className="tabular-nums">{count}</span>
            </div>
          )
        })}
      </div>
    </figure>
  )
}

export function ExampleAlerts({ overview = false, fallback = null }: { overview?: boolean; fallback?: ReactNode }) {
  const { t } = useTranslation()
  const { isAdmin } = useAuth()
  const empty = useEmptyTelemetry()
  if (!empty) return fallback

  return (
    <section aria-label={t('onboarding.examples.title')} className={overview ? 'col-span-full min-w-0 rounded-xl border border-border bg-card p-3 sm:p-5' : 'whitespace-normal p-5 text-left'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <ShieldAlert size={18} className="text-primary" /> {t('onboarding.examples.title')}
        </h2>
        {isAdmin && <Link to="/integrations" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          {t('onboarding.firstVisit.connect')} <ArrowRight size={14} />
        </Link>}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{t('onboarding.examples.notice')}</p>
      {!isAdmin && <p className="mt-1 text-sm text-muted-foreground">{t('onboarding.firstVisit.askAdmin')}</p>}
      <div className="mt-4 flex flex-col gap-4 md:flex-row">
        <ul className="min-w-0 flex-1 divide-y divide-border rounded-lg border border-border px-3">
          {examples.map(({ name, os, severity, icon: Icon }) => (
            <li key={name} className="flex flex-wrap items-center gap-2 py-2.5 sm:flex-nowrap sm:gap-3">
              <Icon aria-hidden size={16} className="shrink-0 text-muted-foreground" />
              <div className="min-w-16 flex-1 break-words">
                <div className="text-sm font-medium text-foreground">{t(`onboarding.examples.${name}`)}</div>
                <div className="text-xs text-muted-foreground">{os}</div>
              </div>
              <span className={`rounded px-2 py-0.5 text-xs font-medium ${severity === 'high' ? 'bg-red-500/10 text-red-700 dark:text-red-300' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                {t(`alerts.severity.${severity}`)}
              </span>
            </li>
          ))}
        </ul>
        {overview && <ExampleChart />}
      </div>
    </section>
  )
}
