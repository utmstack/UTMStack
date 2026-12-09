import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth'
import { useBilling } from '@/features/billing/services/billing.context'
import { useSupportTenant } from '@/shared/lib/current-tenant'
import type { Step } from './types'

// Highlight the records and controls already rendered for this account.
const featureStops = [
  ['overviewKpis', '/home', 'overview', 'main a[href="/threat-management/alerts"]'],
  ['alertsList', '/threat-management/alerts', 'threatManagement', 'main tbody tr.cursor-pointer'],
  ['incidents', '/threat-management/incidents', 'threatManagement', 'main header'],
  ['liveOps', '/live-operations', 'threatManagement', 'main .lo-wall'],
  ['soarFlows', '/soar/flows', 'automation', 'main .grid'],
  ['firstLogs', '/log-explorer', 'logExplorer', 'main table'],
  ['firstDashboard', '/dashboards/list', 'dashboards', 'main button'],
  ['threatIntel', '/threat-intelligence', 'threatIntel', 'main header'],
  ['userAuditor', '/user-auditor', 'identity', 'main header'],
  ['compliance', '/compliance', 'compliance', 'main header'],
] as const

const configurationStops = [
  ['alertingRules', '/alerting-rules', 'detection', 'main header'],
  ['pipelines', '/pipelines', 'detection', 'main'],
  ['datasources', '/datasources', 'dataCollection', 'main header'],
] as const

export function useTourSteps(): Step[] {
  const { t } = useTranslation()
  const { isAdmin, isPlatformAdmin } = useAuth()
  const { license } = useBilling()
  const supportTenant = useSupportTenant()
  const stops: ReadonlyArray<readonly [string, string, string, string]> = [
    ...featureStops,
    ...(isAdmin ? configurationStops : []),
    ...(isPlatformAdmin && !supportTenant && license?.mssp
      ? [['tenants', '/tenants', 'multitenancy', 'main'] as const] : []),
  ]

  return [
    ...stops.map(([id, route, chapter, target]) => ({
      id, route, target,
      chapter: t(`onboarding.tour.chapters.${chapter}`),
      title: t(`onboarding.tour.steps.${id}.title`),
      body: t(`onboarding.tour.steps.${id}.body`),
    })),
    {
      id: 'connect',
      route: isAdmin ? '/integrations' : '/log-explorer',
      target: isAdmin ? 'main header' : 'main input',
      chapter: t('onboarding.tour.chapters.dataCollection'),
      title: t('onboarding.tour.steps.firstIntegration.title'),
      body: t(isAdmin ? 'onboarding.tour.steps.firstIntegration.body' : 'onboarding.firstVisit.askAdmin'),
    },
  ]
}
