import { useTranslation } from 'react-i18next'
import { cn } from '@/shared/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/components/ui/tooltip'
import { integrationLevel, shippedContentFor } from '@/features/integrations/constants/integrationLevel'
import type { Integration } from '@/features/integrations/types'

// How each ingestion path parses what it receives, for the Basic explanation.
// Keyed by the log data type a card stores under.
const STANDARD_BY_DATA_TYPE: Record<string, string> = {
  syslog: 'syslog',
  'json-input': 'json',
  wineventlog: 'windows',
  linux: 'linux',
  aws: 'aws',
  azure: 'azure',
  google: 'gcp',
  netflow: 'netflow',
}

export function IntegrationLevelBadge({ integration, className }: { integration: Integration; className?: string }) {
  const { t } = useTranslation()
  const level = integrationLevel(integration)
  const advanced = level === 'advanced'
  const shipped = shippedContentFor(integration.dataType)

  let body: string
  if (advanced) {
    body = t('integrations.level.advancedBody')
  } else if (integration.systemOwner === false) {
    body = t('integrations.level.customBody')
  } else if (integration.technology) {
    const standard = STANDARD_BY_DATA_TYPE[integration.dataType ?? '']
    body = t('integrations.level.basicBody', { standard: t(`integrations.level.standard.${standard}`) })
  } else {
    // A catalog integration that ships no rules: its own filter, or none at all.
    body = t(shipped?.filter ? 'integrations.level.basicBuiltinFilter' : 'integrations.level.basicBuiltinRaw')
  }

  const includes: string[] = []
  if (advanced && shipped) {
    if (shipped.filter) includes.push(t('integrations.level.item.filter'))
    if (shipped.rules > 0) includes.push(t('integrations.level.item.rules', { count: shipped.rules }))
    if (shipped.dashboard) includes.push(t('integrations.level.item.dashboard'))
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-level={level}
          aria-label={t(advanced ? 'integrations.level.advancedTitle' : 'integrations.level.basicTitle')}
          className={cn(
            'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1',
            advanced
              ? 'bg-indigo-500/15 text-indigo-600 ring-indigo-500/30 dark:text-indigo-300'
              : 'bg-muted text-muted-foreground ring-border',
            className,
          )}
        >
          {t(advanced ? 'integrations.level.advanced' : 'integrations.level.basic')}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-xs whitespace-normal text-left leading-relaxed">
        <p className="font-semibold">
          {t(advanced ? 'integrations.level.advancedTitle' : 'integrations.level.basicTitle')}
        </p>
        <p className="mt-1">{body}</p>
        {includes.length > 0 && (
          <p className="mt-1 opacity-80">{t('integrations.level.includes', { items: includes.join(' · ') })}</p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
