import { Loader2, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/components/ui/button'
import type { Alert } from '../types/alert.types'

export function AlertAiGenerate({ alert, generating, error, onGenerate }: {
  alert: Alert
  generating: boolean
  error?: string
  onGenerate?: () => void
}) {
  const { t } = useTranslation()
  const target = [alert.target?.user, alert.target?.host, alert.target?.ip].filter(Boolean).join(' · ')
  return (
    <section className="space-y-3 rounded-lg border border-border bg-muted/20 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{t('alerts.ai.preliminary')}</h3>
        {onGenerate && (
          <Button size="sm" variant="outline" onClick={onGenerate} disabled={generating}>
            <Sparkles size={13} className="mr-1.5 text-fuchsia-500" /> {t('alerts.ai.generate')}
          </Button>
        )}
      </div>
      <p className="leading-relaxed">{alert.name || alert.id}{alert.technique && ` · ${alert.technique}`}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground">
        {target && <><dt>{t('alerts.party.source')}</dt><dd className="break-words">{target}</dd></>}
        {alert.dataSource && <><dt>{t('alerts.drawer.details.sensor')}</dt><dd>{alert.dataSource}</dd></>}
        <dt>{t('alerts.ai.attached')}</dt><dd>{alert.events?.length || (alert.lastEvent && Object.keys(alert.lastEvent).length ? 1 : 0)}</dd>
      </dl>
      <p className="whitespace-pre-line leading-relaxed">{alert.solution?.trim() || t('alerts.ai.review')}</p>
      {error && !generating && <p role="status" className="text-muted-foreground">
        {t(error === 'assessment-pending' ? 'alerts.ai.slow' : 'alerts.ai.failed')}
      </p>}
      {generating && <p role="status" className="flex items-center gap-1.5 text-muted-foreground">
        <Loader2 size={13} className="animate-spin" /> {t('alerts.ai.generating')}
      </p>}
    </section>
  )
}
